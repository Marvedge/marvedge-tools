# T-00032 — Image Format Converter: Technical Decisions

- **Branch**: `feature/t-00032-image-format-converter` (branched from `origin/master` commit `ef5fbe1`)
- **Route**: `/image-format-converter`
- **Primary Files**:
  - [src/lib/image/convertImage.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/image/convertImage.ts)
  - [src/lib/image/compressImage.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/image/compressImage.ts) (`resolveUniqueFilenames` collision hardening)
  - [src/lib/image/index.ts](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/lib/image/index.ts)
  - [src/components/tools/ImageTools.tsx](file:///c:/Users/Lenovo/OneDrive/Documents/3rd%20year/marvedge-tools/src/components/tools/ImageTools.tsx) (`FormatConverter`)

## 1. Reuse of Shared Client-Side Image Pipeline
Instead of keeping an inline loop in `FormatConverter` that silently aborted the entire batch on the first invalid file, format conversion is encapsulated in `src/lib/image/convertImage.ts` and reuses the shared pipeline from `src/lib/image/`:
- `decodeImage(file)` validates non-empty blobs, inspects magic bytes against declared MIME types, rejects SVG/HTML/unknown headers, and decodes using `createImageBitmap(file, { imageOrientation: "from-image" })`.
- `correctImageOrientation(bitmap)` copies the decoded bitmap to a 2D canvas with `{ alpha: true }` so EXIF orientation metadata is baked into upright pixel coordinates.
- `canvasToBlob(canvas, { type, quality, backgroundColor })` enforces explicit transparency semantics and throws if a browser silently falls back to a different output MIME type (e.g., returning `image/png` when `image/webp` is unsupported).
- `downloadBlob(blob, name)` sanitizes filenames (path separators, control characters, Windows reserved names, length limits) and triggers browser download with URL cleanup.
- `bitmap.close()` runs in a `finally` block per file to prevent canvas/bitmap memory exhaustion on larger batches.

## 2. Format & Transparency Policy
- **Output targets (`SUPPORTED_CONVERTER_OUTPUT_FORMATS`)**: `image/png`, `image/jpeg`, `image/webp`.
- **Upload input filter (`SUPPORTED_IMAGE_MIME_TYPES`)**: `image/jpeg`, `image/png`, `image/webp`, `image/avif`, `image/bmp` (decoded client-side where browser `createImageBitmap` supports the input codec). SVG and animated/unsupported formats are intentionally excluded cleanly.
- **Transparency rules**:
  - `PNG -> WebP`, `PNG -> PNG`, and `WebP -> PNG` pass `backgroundColor: null` so existing alpha channels are preserved.
  - `PNG -> JPG` and `WebP -> JPG` pass `backgroundColor: "#ffffff"` so transparent pixels composite deterministically onto opaque white instead of black or encoding failure.
  - `JPG -> PNG` and `JPG -> WebP` convert valid opaque RGB pixels cleanly; UI messaging explicitly states *"Preserves existing transparency (opaque inputs remain opaque)."* and never claims to restore alpha that was lost in a JPG source.

## 3. Per-File Fault Isolation & Batch State Management
- `convertBatch` catches per-file decode/encode errors and returns discriminated union items (`ConvertedItem | ConversionFailure`) identified by `isConvertedItem` / `isConversionFailure`.
- Corrupted, empty, or unsupported files (e.g., `.svg`, malformed headers, 0-byte blobs) mark only their individual card with an explicit error message while allowing valid files in the same batch to succeed and download individually or via ZIP.
- Switching output target format via `handleFormatChange` revokes existing converted object URLs and resets completed outputs back to `"pending"` so users cannot accidentally download stale files from the previously selected format.
- Object URLs (`originalUrl` and `convertedUrl`) are tracked via `itemsRef` and revoked deterministically on file replacement, `"Clear"`, conversion re-run, and component unmount.

## 4. Collision-Safe Output Filenames (Case & Suffix Aware)
During hardening, two edge cases in `resolveUniqueFilenames` (`src/lib/image/compressImage.ts`) were fixed and shared with `convertBatch`:
1. **Generated-suffix collision**: Input `["photo.png", "photo.png", "photo (2).png"]` previously generated duplicate `"photo (2).png"` entries because generated names were not checked against already-claimed names.
2. **Case-insensitive filesystem / ZIP collision**: Input `["Photo.png", "photo.png", "PHOTO.PNG"]` previously stayed distinct by exact string equality, risking silent overwrite on Windows/macOS extracts and case-insensitive tools.

`resolveUniqueFilenames` now tracks all emitted filenames case-insensitively (`usedLower`) and probes incremental `(2)`, `(3)`, ... suffixes until a genuinely unused name is found.

## 5. Known Limitations
- **Client-side codec dependency**: Output formats are intentionally scoped to `PNG`, `JPG`, and `WebP`; AVIF encoding, ICO, BMP output, and SVG vector conversion are not enabled.
- **Fixed lossy quality & background matte**: Output lossy quality defaults to `0.92` and JPEG alpha flattening defaults to `#ffffff`; no custom quality slider or custom matte color picker is exposed in `FormatConverter`.
- **Single-frame decode**: Animated WebP/AVIF inputs flatten to their first decoded frame.
- **Pre-existing repo note**: On `origin/master` (`ef5fbe1`), `proxy.ts` applies `upgrade-insecure-requests` and `'strict-dynamic'` nonce CSP when `NODE_ENV === "production"`, which affects static prerendered pages served over plain HTTP (`next start`); browser testing was run against `next dev` (`NODE_ENV=development`) over HTTP localhost, and TLS deployment handles `upgrade-insecure-requests` in production.
