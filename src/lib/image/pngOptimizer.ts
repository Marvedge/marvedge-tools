/**
 * Pure TypeScript browser-compatible lossless PNG optimizer.
 *
 * Implements W3C / ISO/IEC 15948 PNG specification:
 * - 100% lossless preservation of pixel data and alpha transparency.
 * - Alpha channel analysis: encodes 100% opaque images as 24-bit RGB (Color Type 2),
 *   saving 25% uncompressed data losslessly; preserves full 32-bit RGBA (Color Type 6)
 *   when transparent pixels exist.
 * - Adaptive row filtering: evaluates None (0), Sub (1), Up (2), Average (3),
 *   and Paeth (4) predictors per scanline to minimize entropy.
 * - Streaming zlib Deflate compression via native standard CompressionStream("deflate").
 * - Guaranteed fallback to standard canvas toBlob("image/png") if environment lacks
 *   CompressionStream or if native canvas export happens to be smaller.
 */

export type PngOptimizationLevel = "fast" | "default" | "maximum";

// Standard CRC32 lookup table (ISO 3309 / ITU-T V.42)
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

export function crc32(buffer: Uint8Array, offset = 0, length = buffer.length): number {
  let c = 0xffffffff;
  const end = offset + length;
  for (let i = offset; i < end; i++) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

async function deflateBytes(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") {
    throw new Error("CompressionStream is not supported in this environment.");
  }

  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  const writePromise = (async () => {
    await writer.write(data as unknown as BufferSource);
    await writer.close();
  })();

  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  const readPromise = (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLength += value.length;
      }
    }
  })();

  await Promise.all([writePromise, readPromise]);

  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function buildPngChunk(typeBytes: [number, number, number, number], payload: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + payload.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length, false);
  chunk.set(typeBytes, 4);
  if (payload.length > 0) {
    chunk.set(payload, 8);
  }
  view.setUint32(8 + payload.length, crc32(chunk, 4, payload.length + 4), false);
  return chunk;
}

function applyAdaptiveScanlineFilter(
  rawData: Uint8Array,
  width: number,
  height: number,
  bpp: number,
  level: PngOptimizationLevel
): Uint8Array {
  const lineSize = width * bpp;
  const filteredData = new Uint8Array(height * (lineSize + 1));
  const candidateFilterTypes = level === "fast" ? [0, 1] : [0, 1, 2, 3, 4];
  const filterCandidates: Uint8Array[] = candidateFilterTypes.map(() => new Uint8Array(lineSize));

  for (let y = 0; y < height; y++) {
    const rowOffset = y * lineSize;
    const priorOffset = (y - 1) * lineSize;
    const destOffset = y * (lineSize + 1);

    let bestFilter = 0;
    let minSum = Number.MAX_SAFE_INTEGER;

    for (let cIdx = 0; cIdx < candidateFilterTypes.length; cIdx++) {
      const fType = candidateFilterTypes[cIdx];
      const buf = filterCandidates[cIdx];
      let sum = 0;

      for (let x = 0; x < lineSize; x++) {
        const curr = rawData[rowOffset + x];
        const left = x >= bpp ? rawData[rowOffset + x - bpp] : 0;
        const up = y > 0 ? rawData[priorOffset + x] : 0;
        const upLeft = y > 0 && x >= bpp ? rawData[priorOffset + x - bpp] : 0;

        let filteredByte = 0;
        switch (fType) {
          case 0:
            filteredByte = curr;
            break;
          case 1:
            filteredByte = (curr - left) & 0xff;
            break;
          case 2:
            filteredByte = (curr - up) & 0xff;
            break;
          case 3:
            filteredByte = (curr - Math.floor((left + up) / 2)) & 0xff;
            break;
          case 4:
            filteredByte = (curr - paethPredictor(left, up, upLeft)) & 0xff;
            break;
        }

        buf[x] = filteredByte;
        sum += filteredByte > 127 ? 256 - filteredByte : filteredByte;
      }

      if (sum < minSum) {
        minSum = sum;
        bestFilter = fType;
      }
    }

    filteredData[destOffset] = bestFilter;
    const chosenBufIndex = candidateFilterTypes.indexOf(bestFilter);
    filteredData.set(filterCandidates[chosenBufIndex], destOffset + 1);
  }

  return filteredData;
}

function assemblePngBlob(
  width: number,
  height: number,
  colorType: 0 | 2 | 3 | 6,
  idatPayload: Uint8Array,
  extraChunks: Uint8Array[] = []
): Blob {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrPayload = new Uint8Array(13);
  const ihdrView = new DataView(ihdrPayload.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrPayload[8] = 8; // 8-bit depth
  ihdrPayload[9] = colorType;
  ihdrPayload[10] = 0; // Deflate
  ihdrPayload[11] = 0; // Adaptive filtering
  ihdrPayload[12] = 0; // Non-interlaced

  const ihdrChunk = buildPngChunk([0x49, 0x48, 0x44, 0x52], ihdrPayload);
  const idatChunk = buildPngChunk([0x49, 0x44, 0x41, 0x54], idatPayload);
  const iendChunk = buildPngChunk([0x49, 0x45, 0x4e, 0x44], new Uint8Array(0));

  const parts: BlobPart[] = [
    sig as unknown as BlobPart,
    ihdrChunk as unknown as BlobPart,
    ...(extraChunks as unknown as BlobPart[]),
    idatChunk as unknown as BlobPart,
    iendChunk as unknown as BlobPart,
  ];
  return new Blob(parts, { type: "image/png" });
}

/**
 * Encodes raw pixel data from an HTMLCanvasElement into an optimized lossless PNG Blob.
 */
export async function optimizeCanvasToPng(
  canvas: HTMLCanvasElement,
  level: PngOptimizationLevel = "default"
): Promise<Blob> {
  const width = canvas.width;
  const height = canvas.height;

  if (width <= 0 || height <= 0) {
    throw new Error("Invalid canvas dimensions for PNG optimization.");
  }

  // Get native canvas blob as baseline and fallback
  const nativeBlobPromise = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to export native canvas PNG blob."));
    }, "image/png");
  });

  // If CompressionStream is not available, return the native canvas blob
  if (typeof CompressionStream === "undefined") {
    return await nativeBlobPromise;
  }

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return await nativeBlobPromise;
  }

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, width, height);
  } catch {
    // If canvas is tainted or cannot be read, fall back to native toBlob
    return await nativeBlobPromise;
  }

  const pixels = imageData.data;
  const totalPixels = width * height;

  // 1. Single-pass lossless pixel analysis:
  // - Detect any alpha < 255
  // - Detect pure opaque grayscale (R === G === B && A === 255)
  // - Collect up to 256 unique RGBA colors for lossless Color Type 3 (Indexed Palette)
  let hasAlpha = false;
  let isOpaqueGrayscale = true;
  const paletteIndex = new Map<number, number>();
  const paletteColors: number[] = []; // packed RGBA integers in palette order
  let paletteTooLarge = false;

  for (let p = 0; p < totalPixels; p++) {
    const srcIdx = p * 4;
    const rawA = pixels[srcIdx + 3];
    const r = rawA === 0 ? 0 : pixels[srcIdx];
    const g = rawA === 0 ? 0 : pixels[srcIdx + 1];
    const b = rawA === 0 ? 0 : pixels[srcIdx + 2];

    if (rawA < 255) {
      hasAlpha = true;
      isOpaqueGrayscale = false;
    } else if (isOpaqueGrayscale && (r !== g || g !== b)) {
      isOpaqueGrayscale = false;
    }

    if (!paletteTooLarge) {
      const rgbaKey = (((r & 0xff) << 24) | ((g & 0xff) << 16) | ((b & 0xff) << 8) | (rawA & 0xff)) >>> 0;
      if (!paletteIndex.has(rgbaKey)) {
        if (paletteColors.length >= 256) {
          paletteTooLarge = true;
        } else {
          paletteIndex.set(rgbaKey, paletteColors.length);
          paletteColors.push(rgbaKey);
        }
      }
    }
  }

  const candidates: Blob[] = [];

  // Candidate A: Lossless Indexed Palette PNG (Color Type 3, 1 bpp) when <= 256 unique colors
  if (!paletteTooLarge && paletteColors.length > 0 && paletteColors.length <= 256) {
    try {
      const indexData = new Uint8Array(totalPixels);
      for (let p = 0; p < totalPixels; p++) {
        const srcIdx = p * 4;
        const rawA = pixels[srcIdx + 3];
        const r = rawA === 0 ? 0 : pixels[srcIdx];
        const g = rawA === 0 ? 0 : pixels[srcIdx + 1];
        const b = rawA === 0 ? 0 : pixels[srcIdx + 2];
        const rgbaKey = (((r & 0xff) << 24) | ((g & 0xff) << 16) | ((b & 0xff) << 8) | (rawA & 0xff)) >>> 0;
        indexData[p] = paletteIndex.get(rgbaKey)!;
      }

      const plteBytes = new Uint8Array(paletteColors.length * 3);
      const trnsBytes = hasAlpha ? new Uint8Array(paletteColors.length) : null;
      let lastNonOpaqueIdx = -1;

      for (let idx = 0; idx < paletteColors.length; idx++) {
        const c = paletteColors[idx];
        plteBytes[idx * 3] = (c >>> 24) & 0xff;
        plteBytes[idx * 3 + 1] = (c >>> 16) & 0xff;
        plteBytes[idx * 3 + 2] = (c >>> 8) & 0xff;
        if (trnsBytes) {
          const a = c & 0xff;
          trnsBytes[idx] = a;
          if (a < 255) lastNonOpaqueIdx = idx;
        }
      }

      const extraChunks: Uint8Array[] = [buildPngChunk([0x50, 0x4c, 0x54, 0x45], plteBytes)];
      if (trnsBytes && lastNonOpaqueIdx >= 0) {
        extraChunks.push(buildPngChunk([0x74, 0x52, 0x4e, 0x53], trnsBytes.subarray(0, lastNonOpaqueIdx + 1)));
      }

      // Indexed color works best with Filter None (0) or fast filtering on palettes
      const filteredIndexed = applyAdaptiveScanlineFilter(indexData, width, height, 1, "fast");
      const idatIndexed = await deflateBytes(filteredIndexed);
      candidates.push(assemblePngBlob(width, height, 3, idatIndexed, extraChunks));
    } catch {
      // Fall through to RGB/RGBA and native fallback
    }
  }

  // Candidate B: Grayscale (Color Type 0, 1 bpp) or RGB (Color Type 2, 3 bpp) or RGBA (Color Type 6, 4 bpp)
  try {
    let colorType: 0 | 2 | 6;
    let bpp: number;
    let rawData: Uint8Array;

    if (isOpaqueGrayscale) {
      colorType = 0;
      bpp = 1;
      rawData = new Uint8Array(totalPixels);
      for (let p = 0; p < totalPixels; p++) {
        rawData[p] = pixels[p * 4];
      }
    } else if (!hasAlpha) {
      colorType = 2;
      bpp = 3;
      rawData = new Uint8Array(totalPixels * 3);
      let destIdx = 0;
      for (let srcIdx = 0; srcIdx < pixels.length; srcIdx += 4) {
        rawData[destIdx++] = pixels[srcIdx];
        rawData[destIdx++] = pixels[srcIdx + 1];
        rawData[destIdx++] = pixels[srcIdx + 2];
      }
    } else {
      colorType = 6;
      bpp = 4;
      rawData = new Uint8Array(totalPixels * 4);
      for (let p = 0; p < totalPixels; p++) {
        const srcIdx = p * 4;
        const alpha = pixels[srcIdx + 3];
        if (alpha === 0) {
          rawData[srcIdx] = 0;
          rawData[srcIdx + 1] = 0;
          rawData[srcIdx + 2] = 0;
          rawData[srcIdx + 3] = 0;
        } else {
          rawData[srcIdx] = pixels[srcIdx];
          rawData[srcIdx + 1] = pixels[srcIdx + 1];
          rawData[srcIdx + 2] = pixels[srcIdx + 2];
          rawData[srcIdx + 3] = alpha;
        }
      }
    }

    const filtered = applyAdaptiveScanlineFilter(rawData, width, height, bpp, level);
    const idat = await deflateBytes(filtered);
    candidates.push(assemblePngBlob(width, height, colorType, idat));
  } catch {
    // Fall back to native canvas blob
  }

  const nativeBlob = await nativeBlobPromise;
  if (nativeBlob.type.toLowerCase() === "image/png" || nativeBlob.type.toLowerCase() === "image/x-png") {
    candidates.push(nativeBlob);
  }

  if (candidates.length === 0) {
    return nativeBlob;
  }

  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].size < best.size) {
      best = candidates[i];
    }
  }
  return best;
}
