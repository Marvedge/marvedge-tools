# T-00031 — Technical Research, Architecture Decisions & Image Resizer Implementation

## 1. Overview & Scope

Task **T-00031** implements the complete, production-grade **Image Resizer and Cropper** tool for the Marvedge Tools platform (`/image-resizer` route).

The tool addresses the full spectrum of image resizing, framing, and cropping use cases:
1. **Custom Dimensions & Proportional Scaling**: Bidirectional aspect ratio locking with strict canvas safety bounds (1px to 16,384px).
2. **Interactive Visual Cropper**: Pointer-based crop bounding box with 8 resize handles (4 corners, 4 edges), center translation, rule-of-thirds grid, and live dimension badge.
3. **Verified Platform Presets**: Direct integration of verified international social media, passport, and display presets (`src/lib/presets.ts`).
4. **India Document Photo & Signature Mode**: First-class workflow tailored for official Indian government applications and national competitive examinations (Aadhaar, PAN Form 49A, Passport Seva, Driving Licence/Sarathi, SSC, UPSC ORA, IBPS, GATE, NTA NEET/JEE, RRB). Real-time validation checks dimensions, file size bounds (KB), and JPEG format compliance.
5. **Fault-Tolerant Batch Resizing**: Parallel multi-image resizing with per-file status cards, individual downloads, sequential duplicate filename disambiguation (`photo-400x300.jpg`, `photo-400x300 (2).jpg`), and DEFLATE-compressed ZIP export.
6. **Orientation Preservation**: Automatic EXIF orientation normalization via shared helpers (`decodeImage`, `correctImageOrientation`) preventing double-rotation.

---

## 2. Architecture & Data Flow

```
+-----------------------------------------------------------------------------------------+
|                                    Input File / Blob                                    |
+-----------------------------------------------------------------------------------------+
                                             |
                                             v
                      +---------------------------------------------+
                      |         decodeImage(file, options)          |
                      |  - Magic byte format sniffing               |
                      |  - Memory leak protection via safe decode   |
                      |  - Rejects corrupted or non-image files     |
                      +---------------------------------------------+
                                             |
                                             v Returns ImageBitmap
                      +---------------------------------------------+
                      |      correctImageOrientation(bitmap)        |
                      |  - Corrects EXIF rotation to natural pixels |
                      |  - Materializes oriented canvas             |
                      |  - Closes ImageBitmap immediately           |
                      +---------------------------------------------+
                                             |
                                             v Returns HTMLCanvasElement
                      +-------------------------------------------------------+
                      |                 Mode Selection                        |
                      |  +--------------------+-----------------------------+ |
                      |  | 1. Single & Crop   | 2. India Govt ID & Exams    | |
                      |  +--------------------+-----------------------------+ |
                      |  | 3. Batch Resizer (Multi-file processing)         | |
                      |  +--------------------------------------------------+ |
                      +-------------------------------------------------------+
                                             |
                                             v
                      +---------------------------------------------+
                      |          applyCropAndResize(canvas, ...)    |
                      |  - Clamps crop rect to image boundaries     |
                      |  - High-quality 2D scaling (smoothing: high)|
                      |  - Fit modes: cover / contain / stretch     |
                      +---------------------------------------------+
                                             |
                                             v
                      +---------------------------------------------+
                      |         canvasToBlob(canvas, options)       |
                      |  - Format selection (JPEG, PNG, WebP)       |
                      |  - White background flattening for JPEG     |
                      |  - Alpha channel preservation for PNG/WebP  |
                      +---------------------------------------------+
                                             |
                                             v
                      +---------------------------------------------+
                      |        Download / Export Dispatcher         |
                      |  - Single: downloadBlob (sanitized name)    |
                      |  - Batch: individual cards or JSZip archive |
                      +---------------------------------------------+
```

---

## 3. Key Technical Decisions & Mechanics

### A. Custom Dimension Safety & Validation
- **Canvas Dimension Bounds**: Browser canvas allocations are constrained by memory and hardware GPU limits (typically 16,384px in Chromium/Safari/Firefox). The validator rejects values `<= 0` or `> 16,384px`, rounding floats to positive integers.
- **Aspect Ratio Locking**:
  - Maintains `aspectRatio = originalWidth / originalHeight` as a high-precision float.
  - When width changes: `newHeight = Math.round(newWidth / aspectRatio)`.
  - When height changes: `newWidth = Math.round(newHeight * aspectRatio)`.
  - When unlocked, width and height can be tuned independently for non-uniform scaling or stretching.

### B. Interactive Cropping Engine (`InteractiveCropper.tsx`)
- **Pointer Events**: Employs Pointer Events (`onPointerDown`, `onPointerMove`, `onPointerUp`) with `setPointerCapture` to support mouse, stylus, and touch gestures seamlessly without pointer drift or missed release events.
- **Handles**: 8 handles:
  - Corners: `nw`, `ne`, `se`, `sw` (adjusts width and height simultaneously; locks aspect ratio if an aspect ratio preset is selected).
  - Edges: `n`, `s`, `e`, `w` (adjusts single boundary; locked aspect ratio scales symmetrically or clamps to ratio).
- **Coordinate Transformation**: Tracks crop in native canvas pixel coordinates while displaying on a responsive CSS-scaled container. Conversion:
  $$\text{displayX} = \text{canvasX} \times \frac{\text{containerWidth}}{\text{canvasWidth}}$$
  $$\text{displayY} = \text{canvasY} \times \frac{\text{containerHeight}}{\text{canvasHeight}}$$
- **Rule of Thirds Overlay**: Semi-transparent grid lines divide the crop box into thirds for compositional alignment.

### C. India Document Photo & Signature Engine
All specifications were audited on **2026-12-01** against authoritative official portals (`gov.in`, `nic.in`, `ac.in`, `ibps.in`, `proteantech.in`). Specifications that could not be verified directly against an authoritative primary portal are explicitly marked as **Unverified**, **Live Capture**, or **Print Reference**—the UI does not claim `"Official Portal Compliance: Verified"` for those presets.

| Preset ID | Document / Exam | Dimensions | File Size / Format | Verification Status | Authoritative Source URL | Verified Date |
|---|---|---|---|---|---|---|
| `in-aadhaar` | Aadhaar photo | 413×531 px ref (3.5×4.5 cm at 300 DPI) | JPEG ref | **Live Capture** (UIDAI does not accept online photo uploads; captured live at Aadhaar Seva Kendra) | `https://uidai.gov.in/en/aadhaar-seva-kendra` | 2026-12-01 |
| `in-pan` | PAN card photo (Protean Form 49A / DSC) | 197×276 px (2.5×3.5 cm at 200 DPI) | ≤ 20 KB, Color JPEG | **Verified** (Note: Browser Canvas exports default 72/96 DPI metadata) | `https://tin.tin.proteantech.in/pan/form49Adsc.html` | 2026-12-01 |
| `in-pan-sig` | PAN signature (Protean Form 49A / DSC) | 354×157 px (4.5×2.0 cm at 200 DPI) | ≤ 10 KB, Color JPEG | **Verified** (Browser Canvas defaults 72/96 DPI metadata) | `https://tin.tin.proteantech.in/pan/form49Adsc.html` | 2026-12-01 |
| `in-voter` | Voter ID / Form 6 | 413×531 px ref (3.5×4.5 cm) | JPEG ref | **Unverified** (Exact pixel/KB bounds not confirmed from official ECI doc) | `https://voters.eci.gov.in` | 2026-12-01 |
| `in-passport` | Indian passport | 413×531 px ref (35×45 mm at 300 DPI) | JPEG ref | **Physical Print Ref** (35×45 mm print verified; digital upload pixel/KB bounds unverified) | `https://passportindia.gov.in/AppOnlineProject/pdf/GUIDELINES%20FOR%20CAPTURING%20PHOTOGRAPHS%20FOR%20MINORS_v2.1.pdf` | 2026-12-01 |
| `in-sarathi-photo` | Driving licence (Sarathi) photo | 420×525 px ref | 10–20 KB ref, JPEG | **Unverified** (Could not verify directly on `parivahan.gov.in`) | `https://sarathi.parivahan.gov.in` | 2026-12-01 |
| `in-sarathi-sig` | Sarathi signature | 256×64 px ref | 10–20 KB ref, JPEG | **Unverified** (Could not verify directly on `parivahan.gov.in`) | `https://sarathi.parivahan.gov.in` | 2026-12-01 |
| `in-visa` | Indian visa photo | Square: 350×350 to 1000×1000 px (default 600×600) | 10–300 KB (e-Visa up to 1 MB), JPEG | **Verified** | `https://indianvisaonline.gov.in/visa/VSS_IMAGE.pdf` | 2026-12-01 |
| `in-ssc-photo` | SSC photograph | 413×531 px ref (3.5×4.5 cm) | 20–50 KB legacy ref, JPEG | **Live Capture** (Current SSC OTR uses webcam/app live capture; legacy/scribe ref) | `https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Notice_of_STENO-LDC_2026.pdf` | 2026-12-01 |
| `in-ssc-sig` | SSC signature | 709×236 px ref (6.0×2.0 cm at 300 DPI) | 10–20 KB, JPEG | **Physical Print Ref** (6.0×2.0 cm & 10–20 KB JPEG verified; pixel size is 300 DPI ref) | `https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Notice_of_STENO-LDC_2026.pdf` | 2026-12-01 |
| `in-upsc-photo` | UPSC ORA / OTR photo | 350×350 to 1000×1000 px (default 500×500) | 20–300 KB, JPG/JPEG | **Verified** | `https://upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf` | 2026-12-01 |
| `in-upsc-sig` | UPSC ORA / OTR signature | 350×350 to 1000×1000 px (default 500×500) | 20–300 KB, JPG/JPEG | **Verified** | `https://upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf` | 2026-12-01 |
| `in-ibps-photo` | IBPS / banking photo | 200×230 px preferred (4.5×3.5 cm) | 20–50 KB, JPG/JPEG | **Verified** (Recent cycles also require live camera photo capture) | `https://www.ibps.in` | 2026-12-01 |
| `in-ibps-sig` | IBPS / banking signature | 140×60 px preferred | 10–20 KB, JPEG | **Verified** | `https://www.ibps.in` | 2026-12-01 |
| `in-gate-photo` | GATE photo (GOAPS) | 200×260 to 530×690 px (default 413×531) | 5–600 KB, JPEG/JPG | **Verified** | `https://gate2025.iitr.ac.in/photograph-and-signature.html` | 2026-12-01 |
| `in-gate-sig` | GATE signature (GOAPS) | 250×80 to 580×180 px (default 580×180) | 3–300 KB, JPEG/JPG | **Verified** | `https://gate2025.iitr.ac.in/photograph-and-signature.html` | 2026-12-01 |
| `in-jee-photo` | NTA JEE / NEET photo | 413×531 px ref (3.5×4.5 cm) | 10–200 KB, JPG/JPEG | **Physical Print Ref** (10–200 KB & 3.5×4.5 cm verified; exact pixel size unmandated) | `https://nta.ac.in/Download/Notice/Notice_20250116172121.pdf` | 2026-12-01 |
| `in-jee-sig` | NTA JEE / NEET signature | 350×150 px ref (3.5×1.5 cm) | 4–30 KB (NEET) / up to 100 KB (JEE), JPG | **Physical Print Ref** (Check active exam bulletin) | `https://nta.ac.in` | 2026-12-01 |
| `in-rrb-sig` | RRB signature | 140×60 px ref | 30–49 KB ref, JPEG | **Unverified** (Could not retrieve official CEN PDF directly from `rrbapply.gov.in`) | `https://www.rrbapply.gov.in` | 2026-12-01 |

- **Strict Validation Rules**:
  - **Exact Byte Limits**: File size is checked against exact byte thresholds (`minKb * 1024` and `maxKb * 1024`), preventing rounded KB boundary errors (e.g., `20500` bytes > `20480` bytes fails `≤ 20 KB`).
  - **Actual Exported Dimensions**: Validates `out.width × out.height` returned by the optimizer (not nominal `w × h`), catching cases where target-KB optimization downscaled pixel dimensions.
  - **Strict Format Check**: Selecting PNG for a JPEG-only specification logs a validation error (`officialComplianceVerified = false`), never showing a false green verified badge.
  - **Compliance Badge**: Shows `"Official Portal Compliance: Verified"` **only** when `verificationStatus === "verified"` and all dimension, byte-size, and format checks pass. Live-capture, physical-print-ref, and unverified presets display clear warning states.

### D. Fault-Tolerant Batch Processing & ZIP Export
- **Fault Isolation**: Processes files in a resilient `try...catch` loop. If an unreadable or corrupt file is uploaded alongside valid files, the invalid file reports a clear error badge while valid files complete successfully.
- **Duplicate Name Disambiguation**: Resolves collisions with natural sequential counters:
  `photo-400x300.jpg`, `photo-400x300 (2).jpg`, `photo-400x300 (3).jpg`.
- **Archive Generation**: Combines processed blobs into a ZIP file using `jszip` with DEFLATE compression (level 6).

---

## 4. Automated Testing Strategy

Vitest unit tests (`src/lib/image/__tests__/resizeImage.test.ts`) verify:
1. `validateDimensions`: Positive integers, floating point rounding, zero and negative rejection, max limit rejection.
2. `calculateAspectRatioDimensions`: Width-driven and height-driven recalculation with aspect preservation.
3. `createDefaultCropRect`: Centered default crop calculation for landscape, portrait, and square sources.
4. `clampCropRect`: Clamping coordinates within image bounds without inversion or zero dimensions.
5. `applyCropAndResize`: Render output with `cover`, `contain`, `stretch` fit modes.
6. `resolveUniqueFilenames`: Disambiguation of identical names.
7. `validateIndiaDocument`: Strict validation against min/max KB limits and dimensions for Aadhaar, PAN, SSC, and UPSC.
8. `resizeSingleImage`: Single image processing pipeline.
9. `resizeBatch`: Batch processing with fault isolation for corrupt/unsupported files.
10. `createResizedZipArchive`: ZIP file creation and MIME verification.
