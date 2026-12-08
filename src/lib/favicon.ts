/**
 * Marvedge Micro-SaaS — Favicon & ICO Packaging Core
 *
 * Provides utilities for standard favicon generation, validation,
 * HTML snippet rendering, Web Manifest generation, and proper binary ICO packaging.
 */

export const FAVICON_SIZES = [16, 32, 48, 180, 192, 512] as const;
export type FaviconSize = (typeof FAVICON_SIZES)[number];

export const ICO_CONTAINED_SIZES = [16, 32, 48] as const;

export const MAX_FAVICON_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

export interface IcoImageEntry {
  width: number;
  height: number;
  /** Binary PNG image data */
  pngBuffer: ArrayBuffer | Uint8Array;
}

/**
 * Validates an uploaded file for favicon generation.
 * Rejects empty files (0 bytes), files exceeding 25MB, or non-image MIME types.
 */
export function validateFaviconFile(file: {
  size: number;
  type?: string;
  name?: string;
}): { valid: boolean; error?: string } {
  if (!file || typeof file.size !== "number") {
    return { valid: false, error: "Please select a valid image file." };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: "The selected file is empty (0 bytes). Please upload a valid image.",
    };
  }

  if (file.size > MAX_FAVICON_FILE_BYTES) {
    return {
      valid: false,
      error: "This image is larger than 25MB. Please upload a smaller image file.",
    };
  }

  const name = (file.name || "").toLowerCase();
  const type = (file.type || "").toLowerCase();

  const isImageMime = type.startsWith("image/");
  const isImageExt =
    name.endsWith(".png") ||
    name.endsWith(".jpg") ||
    name.endsWith(".jpeg") ||
    name.endsWith(".webp") ||
    name.endsWith(".svg") ||
    name.endsWith(".gif") ||
    name.endsWith(".ico") ||
    name.endsWith(".bmp");

  if (type && !isImageMime && !isImageExt) {
    return {
      valid: false,
      error: "Unsupported file format. Please upload a PNG, JPG, WebP, or SVG image.",
    };
  }

  if (!type && !isImageExt) {
    return {
      valid: false,
      error: "Unsupported file format. Please upload a PNG, JPG, WebP, or SVG image.",
    };
  }

  return { valid: true };
}

/**
 * Packs multiple PNG images into a valid, standards-compliant multi-resolution ICO binary.
 *
 * ICO Specification Structure:
 * - 6-byte ICONDIR header:
 *   - 2 bytes: Reserved (always 0)
 *   - 2 bytes: Type (1 = Icon .ICO)
 *   - 2 bytes: Image count
 * - 16-byte ICONDIRENTRY array (one per image):
 *   - 1 byte: Width (0 for 256+)
 *   - 1 byte: Height (0 for 256+)
 *   - 1 byte: Color count (0 for 32bpp)
 *   - 1 byte: Reserved (0)
 *   - 2 bytes: Color planes (1)
 *   - 2 bytes: Bits per pixel (32 for RGBA PNG)
 *   - 4 bytes: Image size in bytes (dwBytesInRes)
 *   - 4 bytes: Absolute offset of image data from beginning of file (dwImageOffset)
 * - Followed by contiguous raw PNG byte buffers at the recorded offsets.
 */
export function createIco(images: IcoImageEntry[]): Uint8Array {
  if (!images || images.length === 0) {
    throw new Error("At least one image entry is required to generate an ICO binary.");
  }

  const count = images.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  const dirSize = count * dirEntrySize;

  const normalized = images.map((img) => {
    const data =
      img.pngBuffer instanceof Uint8Array
        ? img.pngBuffer
        : new Uint8Array(img.pngBuffer);
    return {
      width: Math.round(img.width),
      height: Math.round(img.height),
      data,
    };
  });

  const payloadSize = normalized.reduce((acc, curr) => acc + curr.data.byteLength, 0);
  const totalSize = headerSize + dirSize + payloadSize;

  const buffer = new Uint8Array(totalSize);
  const view = new DataView(buffer.buffer);

  // 1. Write ICONDIR Header
  view.setUint16(0, 0, true); // idReserved = 0
  view.setUint16(2, 1, true); // idType = 1 (.ICO)
  view.setUint16(4, count, true); // idCount

  // 2. Write ICONDIRENTRY records
  let currentOffset = headerSize + dirSize;

  for (let i = 0; i < count; i++) {
    const img = normalized[i]!;
    const entryOffset = headerSize + i * dirEntrySize;

    // bWidth and bHeight: 0 represents 256 or larger in ICO specification
    const wByte = img.width >= 256 ? 0 : img.width;
    const hByte = img.height >= 256 ? 0 : img.height;

    buffer[entryOffset + 0] = wByte; // bWidth
    buffer[entryOffset + 1] = hByte; // bHeight
    buffer[entryOffset + 2] = 0; // bColorCount (0 if >= 8bpp)
    buffer[entryOffset + 3] = 0; // bReserved (always 0)
    view.setUint16(entryOffset + 4, 1, true); // wPlanes (1)
    view.setUint16(entryOffset + 6, 32, true); // wBitCount (32 bpp)
    view.setUint32(entryOffset + 8, img.data.byteLength, true); // dwBytesInRes
    view.setUint32(entryOffset + 12, currentOffset, true); // dwImageOffset

    // 3. Write image payload
    buffer.set(img.data, currentOffset);
    currentOffset += img.data.byteLength;
  }

  return buffer;
}

/**
 * Generates ready-to-paste standard HTML favicon header markup.
 */
export function generateFaviconHtmlSnippet(): string {
  return [
    `<link rel="icon" href="/favicon.ico" sizes="any">`,
    `<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">`,
    `<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">`,
    `<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">`,
    `<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png">`,
    `<link rel="icon" type="image/png" sizes="512x512" href="/favicon-512x512.png">`,
    `<link rel="manifest" href="/site.webmanifest">`,
  ].join("\n");
}

/**
 * Generates a standard PWA site.webmanifest JSON string referencing the generated favicons.
 */
export function generateWebManifest(siteName = "My Website"): string {
  return JSON.stringify(
    {
      name: siteName,
      short_name: siteName,
      icons: [
        {
          src: "/favicon-192x192.png",
          sizes: "192x192",
          type: "image/png",
        },
        {
          src: "/favicon-512x512.png",
          sizes: "512x512",
          type: "image/png",
        },
      ],
      theme_color: "#ffffff",
      background_color: "#ffffff",
      display: "standalone",
    },
    null,
    2,
  );
}
