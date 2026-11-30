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
- **Official Compliance Specifications**:
  - Aadhaar: 350x450 px, 20–100 KB, JPEG
  - PAN Card (Form 49A Photo): 213x213 px, 10–30 KB, JPEG, 300 DPI target
  - PAN Card (Signature): 400x200 px (2:1), 10–20 KB, JPEG
  - Indian Passport (Passport Seva): 413x531 px (35x45 mm), 20–100 KB, JPEG
  - Driving Licence / Sarathi (Parivahan): 420x525 px, 10–20 KB, JPEG
  - SSC Photo (Staff Selection Commission): 200x230 px, 20–50 KB, JPEG
  - SSC Signature: 140x60 px, 10–20 KB, JPEG
  - UPSC ORA Photo: 350x350 px (1:1), 20–300 KB, JPEG
  - UPSC ORA Signature: 350x350 px (1:1), 20–300 KB, JPEG
  - IBPS PO / Clerk Photo: 200x230 px, 20–50 KB, JPEG
  - IBPS Signature: 140x60 px, 10–20 KB, JPEG
  - GATE Photo: 480x640 px, 20–200 KB, JPEG
  - GATE Signature: 160x560 px, 10–100 KB, JPEG
  - NTA NEET / JEE Photo: 400x500 px, 10–200 KB, JPEG
  - NTA NEET / JEE Signature: 350x150 px, 4–30 KB, JPEG
  - RRB Railway Recruitment Photo: 240x320 px, 20–50 KB, JPEG
- **Real-Time Compliance Badge**: Displays `Compliant with Official Specs` when dimensions match, file size falls within strict KB bounds, and format is JPEG. If size exceeds bounds, an alert guides the user with the target KB optimizer.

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
