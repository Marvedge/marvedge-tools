import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PDF_MEMORY_CONFIG,
  PdfJobController,
  createSplitZipArchive,
  evaluatePdfProcessingBudget,
  extractPdfPages,
  hasPdfMagicSignature,
  inspectPdfBatch,
  inspectPdfFile,
  mergePdfPages,
  parsePageRangeExpression,
  parseSplitRangeGroups,
  probePdfWithPdfJs,
  renderPdfThumbnails,
  revokeThumbnailUrls,
  splitPdfByRanges,
  validatePdfBatchLimits,
  validatePdfFileSize,
  type PdfJsLoader,
  type PdfJsModuleLike,
} from "../index";

/** Builds a real valid multi-page PDF with distinct page dimensions via pdf-lib. */
async function makeRealPdfFile(
  name: string,
  specs: Array<{ width: number; height: number; text: string }>
): Promise<File> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const s of specs) {
    const page = doc.addPage([s.width, s.height]);
    page.drawText(s.text, { x: 40, y: s.height - 60, size: 16, font, color: rgb(0, 0, 0) });
  }
  const bytes = await doc.save();
  return new File([bytes as Uint8Array<ArrayBuffer>], name, { type: "application/pdf" });
}

/** Pure JS RC4 stream cipher (avoids OpenSSL 3 legacy provider dependency in Node). */
function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 0xff;
    const tmp = s[i]!;
    s[i] = s[j]!;
    s[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  let a = 0;
  let b = 0;
  for (let k = 0; k < data.length; k++) {
    a = (a + 1) & 0xff;
    b = (b + s[a]!) & 0xff;
    const tmp = s[a]!;
    s[a] = s[b]!;
    s[b] = tmp;
    out[k] = data[k]! ^ s[(s[a]! + s[b]!) & 0xff]!;
  }
  return out;
}

const PDF_PADDING = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function padPassword32(pwd: string): Uint8Array {
  const raw = Buffer.from(pwd, "latin1");
  const out = new Uint8Array(32);
  const copyLen = Math.min(raw.length, 32);
  out.set(raw.subarray(0, copyLen), 0);
  if (copyLen < 32) {
    out.set(PDF_PADDING.subarray(0, 32 - copyLen), copyLen);
  }
  return out;
}

/**
 * Generates a standards-compliant PDF 1.4 RC4-40 encrypted PDF (Algorithm 2/3/4/5)
 * recognizable by both pdf-lib (`isEncrypted = true`) and pdfjs-dist password decryption.
 */
function buildEncryptedPdfBytes(userPassword: string, ownerPassword = "owner"): Uint8Array {
  const fileId = Buffer.from("0123456789abcdef0123456789abcdef", "hex");
  const paddedOwner = padPassword32(ownerPassword);
  const ownerDigest = crypto.createHash("md5").update(paddedOwner).digest().subarray(0, 5);
  const O = Buffer.from(rc4(ownerDigest, padPassword32(userPassword)));

  const P = -4; // 0xFFFFFFFC little-endian
  const pBuf = Buffer.alloc(4);
  pBuf.writeInt32LE(P, 0);

  const encKey = crypto
    .createHash("md5")
    .update(padPassword32(userPassword))
    .update(O)
    .update(pBuf)
    .update(fileId)
    .digest()
    .subarray(0, 5);

  const U = Buffer.from(rc4(encKey, PDF_PADDING));

  const toPdfHex = (b: Uint8Array) => `<${Buffer.from(b).toString("hex")}>`;

  // Encrypt single object stream (obj 4: page content stream)
  const objKey = crypto
    .createHash("md5")
    .update(encKey)
    .update(Buffer.from([4, 0, 0, 0, 0]))
    .digest()
    .subarray(0, 10);
  const plainStream = Buffer.from("BT /F1 18 Tf 50 700 Td (Secret) Tj ET");
  const encStream = rc4(objKey, plainStream);

  const objects: Array<{ id: number; body: Buffer }> = [
    { id: 1, body: Buffer.from("<< /Type /Catalog /Pages 2 0 R >>") },
    { id: 2, body: Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>") },
    {
      id: 3,
      body: Buffer.from(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>"
      ),
    },
    {
      id: 4,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${encStream.length} >>\nstream\n`),
        Buffer.from(encStream),
        Buffer.from("\nendstream"),
      ]),
    },
    { id: 5, body: Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>") },
    {
      id: 6,
      body: Buffer.from(
        `<< /Filter /Standard /V 1 /R 2 /O ${toPdfHex(O)} /U ${toPdfHex(U)} /P ${P} >>`
      ),
    },
  ];

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [0];
  let cursor = chunks[0]!.length;

  for (const o of objects) {
    offsets[o.id] = cursor;
    const part = Buffer.concat([
      Buffer.from(`${o.id} 0 obj\n`),
      o.body,
      Buffer.from("\nendobj\n"),
    ]);
    chunks.push(part);
    cursor += part.length;
  }

  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [${toPdfHex(fileId)} ${toPdfHex(fileId)}] >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(Buffer.from(xrefLines.join("") + trailer));
  return new Uint8Array(Buffer.concat(chunks));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("T-00033 PDF Merger & Splitter Engine", () => {
  describe("PDF merging & page-level reordering", () => {
    it("merges multiple valid PDFs preserving page dimensions, orientations, and custom page order", async () => {
      const fileA = await makeRealPdfFile("report.pdf", [
        { width: 595, height: 842, text: "A-1" },
        { width: 842, height: 595, text: "A-2" },
      ]);
      const fileB = await makeRealPdfFile("invoice.pdf", [
        { width: 400, height: 300, text: "B-1" },
      ]);

      const [docA, docB] = await inspectPdfBatch([fileA, fileB]);
      expect(docA?.status).toBe("ready");
      expect(docB?.status).toBe("ready");
      expect(docA?.pagesMeta[0]?.orientation).toBe("portrait");
      expect(docA?.pagesMeta[1]?.orientation).toBe("landscape");

      // Reorder individual pages across documents: [B-1 (400x300), A-2 (842x595), A-1 (595x842)]
      const merged = await mergePdfPages([docA!, docB!], [
        { docId: docB!.id, pageIndex: 0 },
        { docId: docA!.id, pageIndex: 1 },
        { docId: docA!.id, pageIndex: 0 },
      ]);

      expect(merged.pageCount).toBe(3);
      expect(hasPdfMagicSignature(merged.bytes)).toBe(true);

      const reloaded = await PDFDocument.load(merged.bytes);
      expect(reloaded.getPageCount()).toBe(3);
      expect(reloaded.getPage(0).getSize()).toEqual({ width: 400, height: 300 });
      expect(reloaded.getPage(1).getSize()).toEqual({ width: 842, height: 595 });
      expect(reloaded.getPage(2).getSize()).toEqual({ width: 595, height: 842 });
    });

    it("rejects empty merge selections cleanly", async () => {
      await expect(mergePdfPages([], [])).rejects.toThrow("Select at least one page");
    });

    it("handles duplicate filenames in a batch without crashing or collision", async () => {
      const f1 = await makeRealPdfFile("doc.pdf", [{ width: 595, height: 842, text: "First" }]);
      const f2 = await makeRealPdfFile("doc.pdf", [{ width: 595, height: 842, text: "Second" }]);
      const docs = await inspectPdfBatch([f1, f2]);
      expect(docs).toHaveLength(2);
      expect(docs[0]?.id).not.toBe(docs[1]?.id);

      const merged = await mergePdfPages(docs, [
        { docId: docs[0]!.id, pageIndex: 0 },
        { docId: docs[1]!.id, pageIndex: 0 },
      ]);
      expect(merged.pageCount).toBe(2);
    });
  });

  describe("Page range parser & multi-output splitting", () => {
    it("parses single page, continuous range, and multiple mixed ranges", () => {
      const single = parsePageRangeExpression("4", 10);
      expect(single.valid && single.pageNumbers).toEqual([4]);

      const continuous = parsePageRangeExpression("2-5", 10);
      expect(continuous.valid && continuous.pageNumbers).toEqual([2, 3, 4, 5]);

      const multi = parsePageRangeExpression("1-3, 7, 9-10", 10);
      expect(multi.valid && multi.pageNumbers).toEqual([1, 2, 3, 7, 9, 10]);
      expect(multi.valid && multi.zeroBasedIndices).toEqual([0, 1, 2, 6, 8, 9]);
    });

    it("rejects empty, invalid, reversed, and out-of-range expressions without ignoring errors", () => {
      expect(parsePageRangeExpression("", 5).valid).toBe(false);
      expect(parsePageRangeExpression("   ", 5).valid).toBe(false);
      expect(parsePageRangeExpression("abc", 5).valid).toBe(false);
      expect(parsePageRangeExpression("0", 5).valid).toBe(false);
      expect(parsePageRangeExpression("-3", 5).valid).toBe(false);
      expect(parsePageRangeExpression("3-", 5).valid).toBe(false);
      expect(parsePageRangeExpression("5-2", 5).valid).toBe(false);
      expect(parsePageRangeExpression("1, 6", 5).valid).toBe(false);
      expect(parsePageRangeExpression("1-7", 5).valid).toBe(false);
    });

    it("handles duplicate page selections consistently in declaration order", () => {
      const res = parsePageRangeExpression("1-3, 2, 1, 5", 6);
      expect(res.valid).toBe(true);
      if (res.valid) {
        expect(res.pageNumbers).toEqual([1, 2, 3, 5]);
        expect(res.duplicatesRemoved).toEqual([2, 1]);
      }
    });

    it("extracts pages, splits into multiple PDFs, and packs non-colliding ZIP archive", async () => {
      const file = await makeRealPdfFile("handbook.pdf", [
        { width: 595, height: 842, text: "P1" },
        { width: 842, height: 595, text: "P2" },
        { width: 595, height: 842, text: "P3" },
        { width: 595, height: 842, text: "P4" },
      ]);
      const doc = await inspectPdfFile(file);

      const extracted = await extractPdfPages(doc, [0, 3]);
      expect(extracted.pageCount).toBe(2);
      const reloadedExtract = await PDFDocument.load(extracted.bytes);
      expect(reloadedExtract.getPageCount()).toBe(2);

      // Include identical group expression intentionally to verify collision-safe ZIP names
      const groups = parseSplitRangeGroups("1-2, 1-2, 3-4", doc.pageCount);
      expect(groups.valid).toBe(true);
      if (!groups.valid) return;

      const splitOuts = await splitPdfByRanges(doc, groups.groups);
      expect(splitOuts.map((s) => s.name)).toEqual([
        "handbook-pages-1-2.pdf",
        "handbook-pages-1-2 (2).pdf",
        "handbook-pages-3-4.pdf",
      ]);

      const zipBlob = await createSplitZipArchive(splitOuts);
      const loadedZip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
      expect(Object.keys(loadedZip.files).sort()).toEqual([
        "handbook-pages-1-2 (2).pdf",
        "handbook-pages-1-2.pdf",
        "handbook-pages-3-4.pdf",
      ]);

      const p12Bytes = await loadedZip.file("handbook-pages-1-2.pdf")!.async("uint8array");
      expect(hasPdfMagicSignature(p12Bytes)).toBe(true);
      const p12Pdf = await PDFDocument.load(p12Bytes);
      expect(p12Pdf.getPageCount()).toBe(2);
      expect(p12Pdf.getPage(1).getSize()).toEqual({ width: 842, height: 595 });
    });
  });

  describe("Thumbnails & page render failure isolation", () => {
    it("renders thumbnails, isolates single-page render errors, cleans canvases, and revokes URLs", async () => {
      const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      let urlId = 0;
      vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:thumb-${++urlId}`);

      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
        () =>
          ({
            fillStyle: "",
            fillRect: vi.fn(),
          }) as unknown as CanvasRenderingContext2D
      );
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
        cb(new Blob(["jpeg"], { type: "image/jpeg" }));
      });

      const cleanupMock = vi.fn();
      const destroyMock = vi.fn();

      const fakeLoader: PdfJsLoader = async () => ({
        getDocument: () => ({
          promise: Promise.resolve({
            numPages: 2,
            getPage: async (pageNumber) => ({
              getViewport: ({ scale }) => ({ width: 595 * scale, height: 842 * scale }),
              render: () => ({
                promise:
                  pageNumber === 2
                    ? Promise.reject(new Error("Corrupted font operator on page 2"))
                    : Promise.resolve(),
              }),
              cleanup: cleanupMock,
            }),
            destroy: destroyMock,
          }),
        }),
      });

      const thumbs = await renderPdfThumbnails(new Uint8Array([1, 2, 3]), {
        pdfjsLoader: fakeLoader,
      });

      expect(thumbs).toHaveLength(2);
      expect(thumbs[0]?.url).toBe("blob:thumb-1");
      expect(thumbs[0]?.error).toBeUndefined();
      expect(thumbs[1]?.url).toBeNull();
      expect(thumbs[1]?.error).toContain("Corrupted font operator");
      expect(cleanupMock).toHaveBeenCalledTimes(2);
      expect(destroyMock).toHaveBeenCalledTimes(1);

      revokeThumbnailUrls(thumbs);
      expect(revokeSpy).toHaveBeenCalledWith("blob:thumb-1");
    });

    it("supports aborting thumbnail generation cleanly without leaking URLs", async () => {
      const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      const abortController = new AbortController();
      abortController.abort();

      const thumbs = await renderPdfThumbnails(new Uint8Array([1, 2, 3]), {
        signal: abortController.signal,
      });
      expect(thumbs).toEqual([]);
      expect(revokeSpy).not.toHaveBeenCalled();
    });
  });

  describe("Corrupted & password-protected PDFs", () => {
    it("rejects empty, non-PDF spoofed extension, corrupted, and truncated PDFs while isolating batches", async () => {
      const validFile = await makeRealPdfFile("valid.pdf", [
        { width: 595, height: 842, text: "OK" },
      ]);
      const emptyFile = new File([], "empty.pdf", { type: "application/pdf" });
      const fakePngAsPdf = new File(
        [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
        "photo.pdf",
        { type: "application/pdf" }
      );
      const corruptFile = new File([Buffer.from("%PDF-1.4\nnot-valid-xref")], "corrupt.pdf", {
        type: "application/pdf",
      });
      const validBytes = new Uint8Array(await validFile.arrayBuffer());
      const truncatedFile = new File([validBytes.subarray(0, 48)], "truncated.pdf", {
        type: "application/pdf",
      });

      const batch = await inspectPdfBatch([
        emptyFile,
        fakePngAsPdf,
        corruptFile,
        truncatedFile,
        validFile,
      ]);

      expect(batch).toHaveLength(5);
      expect(batch[0]?.status).toBe("error");
      expect(batch[0]?.error).toContain("empty");
      expect(batch[1]?.status).toBe("error");
      expect(batch[1]?.error).toContain("missing %PDF-");
      expect(batch[2]?.status).toBe("error");
      expect(batch[2]?.error).toMatch(/corrupted|malformed page tree/);
      expect(batch[3]?.status).toBe("error");
      expect(batch[3]?.error).toMatch(/corrupted|malformed page tree/);
      expect(batch[4]?.status).toBe("ready");
      expect(batch[4]?.canModify).toBe(true);
    });

    it("authenticates real RC4-encrypted PDF bytes against real pdfjs-dist legacy parser", async () => {
      const encryptedBytes = buildEncryptedPdfBytes("secret-123");
      const realLegacyLoader: PdfJsLoader = async () =>
        (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJsModuleLike;

      const missingPwd = await probePdfWithPdfJs(encryptedBytes, undefined, realLegacyLoader);
      expect(missingPwd.status).toBe("needs_password");

      const wrongPwd = await probePdfWithPdfJs(encryptedBytes, "bad-pass", realLegacyLoader);
      expect(wrongPwd.status).toBe("incorrect_password");

      const rightPwd = await probePdfWithPdfJs(encryptedBytes, "secret-123", realLegacyLoader);
      expect(rightPwd.status).toBe("unlocked");
      expect(rightPwd.pageCount).toBe(1);
    });

    it("detects encrypted PDFs, rejects wrong passwords, authenticates preview on correct password, and refuses lossless unencrypted claim", async () => {
      const encryptedBytes = buildEncryptedPdfBytes("secret-123");
      const encryptedFile = new File([encryptedBytes as Uint8Array<ArrayBuffer>], "protected.pdf", {
        type: "application/pdf",
      });

      const mockAuthLoader: PdfJsLoader = async () => ({
        PasswordResponses: { NEED_PASSWORD: 1, INCORRECT_PASSWORD: 2 },
        getDocument: ({ password }) => ({
          promise: !password
            ? Promise.reject(Object.assign(new Error("No password given"), { name: "PasswordException", code: 1 }))
            : password !== "secret-123"
              ? Promise.reject(Object.assign(new Error("Incorrect password"), { name: "PasswordException", code: 2 }))
              : Promise.resolve({
                  numPages: 1,
                  getPage: async () => ({
                    getViewport: () => ({ width: 595, height: 842 }),
                    render: () => ({ promise: Promise.resolve() }),
                  }),
                  destroy: vi.fn(),
                }),
        }),
      });

      const lockedRes = await inspectPdfFile(encryptedFile, { pdfjsLoader: mockAuthLoader });
      expect(lockedRes.isEncrypted).toBe(true);
      expect(lockedRes.canModify).toBe(false);
      expect(lockedRes.status).toBe("needs_password");

      const wrongPwdRes = await inspectPdfFile(encryptedFile, {
        password: "wrong",
        pdfjsLoader: mockAuthLoader,
      });
      expect(wrongPwdRes.status).toBe("incorrect_password");
      expect(wrongPwdRes.canModify).toBe(false);
      expect(wrongPwdRes.error).toContain("Incorrect password");

      const unlockedRes = await inspectPdfFile(encryptedFile, {
        password: "secret-123",
        pdfjsLoader: mockAuthLoader,
      });
      expect(unlockedRes.status).toBe("encrypted_preview_only");
      expect(unlockedRes.pageCount).toBe(1);
      expect(unlockedRes.canModify).toBe(false);

      await expect(mergePdfPages([unlockedRes], [{ docId: unlockedRes.id, pageIndex: 0 }])).rejects.toThrow();
    });
  });

  describe("Memory guards & concurrency controller", () => {
    it("enforces file size, batch byte/page limits, and thumbnail caps", () => {
      const overDesktop = validatePdfFileSize(
        { name: "huge.pdf", size: (PDF_MEMORY_CONFIG.DESKTOP_MAX_FILE_MB + 1) * 1024 * 1024 },
        false
      );
      expect(overDesktop.valid).toBe(false);

      const overMobile = validatePdfFileSize(
        { name: "mobile-too-big.pdf", size: (PDF_MEMORY_CONFIG.MOBILE_MAX_FILE_MB + 1) * 1024 * 1024 },
        true
      );
      expect(overMobile.valid).toBe(false);

      const warningSize = validatePdfFileSize(
        { name: "large.pdf", size: (PDF_MEMORY_CONFIG.LARGE_FILE_WARNING_MB + 2) * 1024 * 1024 },
        false
      );
      expect(warningSize.valid).toBe(true);
      expect(warningSize.warning).toBeTruthy();

      const tooManyPages = validatePdfBatchLimits(
        5 * 1024 * 1024,
        PDF_MEMORY_CONFIG.DESKTOP_MAX_TOTAL_PAGES - 5,
        1024,
        10,
        false
      );
      expect(tooManyPages.valid).toBe(false);

      const budget = evaluatePdfProcessingBudget({
        totalBytes: 10 * 1024 * 1024,
        totalPages: PDF_MEMORY_CONFIG.MAX_THUMBNAIL_PAGES_AUTO + 20,
        isMobile: false,
      });
      expect(budget.isSafe).toBe(true);
      expect(budget.skipEagerThumbnails).toBe(true);
    });

    it("serializes active jobs and supports clean cancellation/recovery", () => {
      const controller = new PdfJobController();
      const signal = controller.start("merge");
      expect(controller.isBusy()).toBe(true);
      expect(() => controller.start("split")).toThrow("already in progress");

      controller.cancel();
      expect(signal.aborted).toBe(true);

      controller.finish();
      expect(controller.isBusy()).toBe(false);
    });
  });

  describe("Safari & older browser compatibility", () => {
    it("reads PDF bytes via FileReader fallback when File.prototype.arrayBuffer is unavailable", async () => {
      const pdfFile = await makeRealPdfFile("fallback.pdf", [
        { width: 595, height: 842, text: "Page 1" },
        { width: 842, height: 595, text: "Page 2" },
      ]);
      const rawBytes = new Uint8Array(await pdfFile.arrayBuffer());
      const legacyFile = new File([rawBytes], "legacy-safari.pdf", { type: "application/pdf" });
      Object.defineProperty(legacyFile, "arrayBuffer", {
        value: undefined,
        configurable: true,
      });

      const inspected = await inspectPdfFile(legacyFile);
      expect(inspected.status).toBe("ready");
      expect(inspected.pageCount).toBe(2);
      expect(inspected.canModify).toBe(true);
    });

    it("uses the legacy pdfjs-dist worker and entry point for older Safari compatibility", () => {
      const thumbnailsSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/lib/pdf/thumbnails.ts"),
        "utf8"
      );
      expect(thumbnailsSrc).toContain("pdfjs-dist/legacy/build/pdf.mjs");

      const publicWorkerPath = path.resolve(process.cwd(), "public/pdf.worker.min.mjs");
      const legacyWorkerPath = path.resolve(
        process.cwd(),
        "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs"
      );
      expect(fs.existsSync(publicWorkerPath)).toBe(true);
      expect(fs.existsSync(legacyWorkerPath)).toBe(true);
      const normalizeEol = (content: string) => content.replace(/\r\n/g, "\n");
      const publicWorkerSrc = normalizeEol(fs.readFileSync(publicWorkerPath, "utf8"));
      const legacyWorkerSrc = normalizeEol(fs.readFileSync(legacyWorkerPath, "utf8"));
      expect(publicWorkerSrc).toBe(legacyWorkerSrc);
    });
  });
});
