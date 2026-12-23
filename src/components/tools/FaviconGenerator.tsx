"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import JSZip from "jszip";
import { AlertTriangle, ArrowRight, Check, Crop, Download, Globe, IdCard, Info, Layers, LayoutGrid, Loader2, Mail, Phone, Printer, ShieldCheck, Type, Upload, Wifi, X } from "lucide-react";
import { loadSample } from "@/lib/samples";
import { trackQrEvent } from "@/lib/analytics";
import { PresetPicker } from "@/components/tools/PresetPicker";
import { type Preset } from "@/lib/presets";
import { InteractiveCropper } from "./InteractiveCropper";

import { fitToTarget } from "@/lib/fit-size";
import {
  cornerRadii,
  drawModule,
  drawQr,
  getQrContrastRatio,
  isQrForegroundLighter,
  type QrCorner,
  type QrFrame,
  type QrShape,
} from "@/lib/qr-render";

import { QrCollage } from "./QrCollage";
import { exportBrandedQrPng, getQrCardDetails, wrapBrandedQrSvg } from "@/lib/qr-card";
import { buildQrPayload, validateQrLogoFile } from "@/lib/qr-payload";
import { DEFAULT_PHONE_COUNTRY, type CountryCode } from "@/lib/qr-phone";
import { PhoneCountryInput } from "./PhoneCountryInput";
import {
  Btn,
  CopyBtn,
  Dropzone,
  DownloadBtn,
  ErrorNote,
  Field,
  Panel,
  baseName,
  canvasBlob,
  download,
  extFor,
  fmtBytes,
  inputCls,
  loadImage,
  rangeCls,
} from "./ui";
import {
  createIco,
  validateFaviconFile,
  generateFaviconHtmlSnippet,
  generateSafariPinnedTabSvg,
  generateWebManifest,
  FAVICON_SIZES,
} from "@/lib/favicon";
import {
  decodeImage,
  correctImageOrientation,
  canvasToBlob,
  downloadBlob,
  compressSingleImage,
  compressBatch,
  isCompressedItem,
  createZipArchive,
  calculateSavings,
  resolveUniqueFilenames,
  convertBatch,
  createConvertedZipArchive,
  getExtensionForFormat,
  isConvertedItem,
  SUPPORTED_CONVERTER_OUTPUT_FORMATS,
  SUPPORTED_IMAGE_MIME_TYPES,
  validateDimensions,
  resolveDimensionChange,
  createDefaultCropRect,
  applyCropAndResize,
  validateIndiaDocument,
  resizeBatch,
  createResizedZipArchive,
  INDIA_DOCUMENT_PRESETS,
  PREDEFINED_CROP_ASPECTS,
  isResizedItem,
  type CompressionFormat,
  type CompressedItem,
  type BatchItemInput,
  type PngOptimizationLevel,
  type ConversionFormat,
  type ConvertedItem,
  type CropAspectKey,
  type CropRect,
  type IndiaDocumentSpec,
  type ResizedItem,
  type SupportedCanvasOutputType,
} from "@/lib/image";

interface ProcessedItem extends CompressedItem {
  originalUrl: string;
  compressedUrl: string;
  savedBytes: number;
  percentReduction: number;
  isSmaller: boolean;
}

interface FileItem {
  id: string;
  file: File;
  format: CompressionFormat;
  quality: number;
  pngLevel: PngOptimizationLevel;
  busy: boolean;
  originalUrl: string;
  compressedUrl?: string;
  output?: ProcessedItem;
  error?: string;
}

function disambiguateItems(items: FileItem[]): FileItem[] {
  const successItems = items.filter((it): it is FileItem & { output: ProcessedItem } => Boolean(it.output));
  if (successItems.length <= 1) return items;

  const names = successItems.map((it) => `${baseName(it.file.name)}-compressed.${extFor(it.output.format)}`);
  const uniqueNames = resolveUniqueFilenames(names);

  const nameMap = new Map<string, string>();
  successItems.forEach((it, idx) => {
    nameMap.set(it.id, uniqueNames[idx]);
  });

  return items.map((it) => {
    if (it.output && nameMap.has(it.id)) {
      return {
        ...it,
        output: {
          ...it.output,
          name: nameMap.get(it.id)!,
        },
      };
    }
    return it;
  });
}

/* ---------- Image Compressor ---------- */
export function FaviconGenerator() {
  const [icons, setIcons] = useState<{ s: number; blob: Blob; url: string }[]>([]);
  const [radius, setRadius] = useState(20);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [fileName, setFileName] = useState("favicon");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressStatus, setProgressStatus] = useState("");
  const [sampling, setSampling] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const cleanupUrls = (list: { url: string }[]) => {
    list.forEach((i) => {
      try {
        URL.revokeObjectURL(i.url);
      } catch {
        // safe teardown
      }
    });
  };

  // Revoke blob URLs on component unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      cleanupUrls(icons);
    };
  }, [icons]);

  const handleFile = async (f?: File) => {
    if (!f) return;
    setErr(null);
    setProgress(0);
    setProgressStatus("");
    const check = validateFaviconFile(f);
    if (!check.valid) {
      return setErr(check.error ?? "Invalid file.");
    }
    try {
      const loaded = await loadImage(f);
      if (!loaded.naturalWidth || !loaded.naturalHeight) {
        return setErr("Could not read image dimensions. Please try another image.");
      }
      setFileName(baseName(f.name) || "favicon");
      setImg((prev) => {
        if (prev?.src?.startsWith("blob:")) {
          try {
            URL.revokeObjectURL(prev.src);
          } catch {
            // Safe teardown
          }
        }
        return loaded;
      });
    } catch {
      setErr("Could not decode the selected image file. It may be corrupted or unsupported.");
    }
  };

  useEffect(() => {
    if (!img) return;
    let cancelled = false;

    Promise.all(
      FAVICON_SIZES.map(async (s) => {
        const c = document.createElement("canvas");
        c.width = s;
        c.height = s;
        const ctx = c.getContext("2d");
        if (!ctx) throw new Error("Could not acquire 2D canvas context.");
        const r = (radius / 100) * s * 0.5;
        if (r > 0) {
          ctx.beginPath();
          ctx.roundRect(0, 0, s, s, r);
          ctx.clip();
        }
        const m = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(
          img,
          (img.naturalWidth - m) / 2,
          (img.naturalHeight - m) / 2,
          m,
          m,
          0,
          0,
          s,
          s,
        );
        const blob = await canvasBlob(c, "image/png");
        return { s, blob, url: URL.createObjectURL(blob) };
      }),
    )
      .then((newIcons) => {
        if (cancelled) {
          cleanupUrls(newIcons);
          return;
        }
        setIcons((prev) => {
          cleanupUrls(prev);
          return newIcons;
        });
        setErr(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : "Failed to generate favicon icons.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [img, radius]);

  const zip = async () => {
    if (!icons.length) return;
    setBusy(true);
    setErr(null);
    setProgress(10);
    setProgressStatus("Preparing your brand mark...");
    const paint = () =>
      typeof requestAnimationFrame === "function"
        ? new Promise<void>((r) => requestAnimationFrame(() => r()))
        : Promise.resolve();
    try {
      await paint();
      const z = new JSZip();

      // 1. Package individual PNG icons
      icons.forEach((i) => {
        const name = i.s === 180 ? "apple-touch-icon.png" : `favicon-${i.s}x${i.s}.png`;
        z.file(name, i.blob);
      });

      setProgress(25);
      setProgressStatus("Sculpting crisp icon sizes...");
      await paint();
      const icoSizes = [16, 32, 48];
      const icoSources = await Promise.all(
        icoSizes.map(async (size) => {
          const match = icons.find((i) => i.s === size);
          if (!match) throw new Error(`Missing ${size}×${size} icon needed for favicon.ico.`);
          const buffer = await match.blob.arrayBuffer();
          return {
            width: size,
            height: size,
            pngBuffer: buffer,
          };
        }),
      );

      const icoBinary = createIco(icoSources);
      z.file("favicon.ico", icoBinary);

      // 3. Package Safari pinned-tab SVG, web manifest & HTML snippet
      setProgress(45);
      setProgressStatus("Assembling multi-size ICO & manifest...");
      await paint();
      let pinnedTabSvg = generateSafariPinnedTabSvg(null);
      if (img) {
        const maskCanvas = document.createElement("canvas");
        maskCanvas.width = 32;
        maskCanvas.height = 32;
        const maskCtx = maskCanvas.getContext("2d");
        if (maskCtx) {
          const m = Math.min(img.naturalWidth, img.naturalHeight);
          maskCtx.drawImage(
            img,
            (img.naturalWidth - m) / 2,
            (img.naturalHeight - m) / 2,
            m,
            m,
            0,
            0,
            32,
            32,
          );
          pinnedTabSvg = generateSafariPinnedTabSvg(maskCtx.getImageData(0, 0, 32, 32));
        }
      }
      z.file("safari-pinned-tab.svg", pinnedTabSvg);
      z.file("site.webmanifest", generateWebManifest(fileName));
      z.file("snippet.html", generateFaviconHtmlSnippet());

      setProgress(65);
      setProgressStatus("Polishing your icon pack...");
      await paint();
      const zipBlob = await z.generateAsync({ type: "blob" }, (metadata) => {
        const mapped = Math.min(94, Math.max(65, Math.round(65 + (metadata.percent / 100) * 29)));
        setProgress(mapped);
      });

      setProgress(96);
      setProgressStatus("Verifying your ZIP bundle...");
      await paint();
      if (!zipBlob || zipBlob.size === 0) {
        throw new Error("The generated icon pack ZIP was empty. Please try uploading your logo again.");
      }

      setProgress(100);
      setProgressStatus("Your icons are ready to download!");
      download(zipBlob, `${fileName}-favicons.zip`);
    } catch (e: unknown) {
      setProgress(0);
      setProgressStatus("");
      setErr(e instanceof Error ? e.message : "Failed to package favicon ZIP archive.");
    } finally {
      setBusy(false);
    }
  };

  const htmlSnippet = generateFaviconHtmlSnippet();

  return (
    <Panel>
      <Dropzone
        accept="image/*"
        label="Drop your logo (square works best)"
        onFiles={([f]) => handleFile(f)}
        sample={{
          label: "Try a sample logo",
          busy: sampling,
          onPick: async () => {
            setSampling(true);
            setErr(null);
            try {
              const f = await loadSample("logo");
              await handleFile(f);
            } catch {
              setErr("Could not load sample logo.");
            } finally {
              setSampling(false);
            }
          },
        }}
      />
      <ErrorNote msg={err} />
      {icons.length > 0 && (
        <>
          <div className="flex items-center gap-3 rounded-t-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-sm">
            <img
              src={icons[0]?.url}
              alt="Browser tab favicon preview"
              width={16}
              height={16}
              className="h-4 w-4 rounded-xs"
            />
            <span className="font-medium text-[#000000]">Your Site — Home</span>
            <span className="ml-auto text-xs text-[#4A4740]">tab preview</span>
          </div>
          <div className="flex flex-wrap items-end gap-6 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-5">
            {icons.map((i) => (
              <div key={i.s} className="flex flex-col items-center gap-1.5">
                <img
                  src={i.url}
                  alt={`${i.s} by ${i.s} favicon preview`}
                  width={Math.min(i.s, 96)}
                  height={Math.min(i.s, 96)}
                  style={{ width: Math.min(i.s, 96), height: Math.min(i.s, 96) }}
                  className="rounded-xs shadow-xs"
                />
                <span className="text-xs tabular-nums text-[#4A4740]">{i.s}px</span>
              </div>
            ))}
          </div>

          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#000000]">
                HTML Head Code (<span className="text-[#4A4740]">copy &amp; paste into &lt;head&gt;</span>)
              </span>
              <CopyBtn text={htmlSnippet} />
            </div>
            <pre className="overflow-x-auto rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-3 text-xs font-mono text-[#000000]">
              <code>{htmlSnippet}</code>
            </pre>
          </div>

          {/* Real-time packaging progress bar */}
          {(busy || progress === 100) && (
            <div
              role="progressbar"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Favicon pack generation progress"
              className="grid w-full gap-2 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 shadow-xs"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-[#000000]">
                <span className="flex items-center gap-2 text-[#4A4740]">
                  <span
                    className={`inline-block h-2 w-2 rounded-full bg-[#000000] ${
                      busy ? "animate-pulse" : ""
                    }`}
                  />
                  {progressStatus || (busy ? "Assembling multi-size ICO & manifest..." : "Your icons are ready to download!")}
                </span>
                <span className="tabular-nums font-bold text-[#000000]">{progress}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#D6CCB5] bg-[#FFFFFF]">
                <div
                  className="h-full rounded-full bg-[#000000] transition-all duration-200 ease-out"
                  style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-4">
            <Field label={`Corner rounding ${radius}%`}>
              <input
                type="range"
                min={0}
                max={100}
                value={radius}
                onChange={(e) => setRadius(+e.target.value)}
                className={rangeCls}
                aria-label={`Corner rounding: ${radius}%`}
              />
            </Field>
            <DownloadBtn onClick={zip}>
              {busy ? "Packaging icon pack…" : "Download icon pack (with .ICO)"}
            </DownloadBtn>
          </div>
        </>
      )}
    </Panel>
  );
}

/* ---------- PDF Merger & Splitter ---------- */
export { PdfTool } from "./PdfTool";

