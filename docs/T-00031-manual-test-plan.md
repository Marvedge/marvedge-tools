# T-00031 — Manual Browser Test Plan & Verification Matrix

**Task ID**: T-00031
**Tool**: Image Resizer and Cropper (`/image-resizer`)
**Platform**: Marvedge Tools (`src/components/tools/ImageTools.tsx`, `src/lib/image/`)
**Date**: 2026-11-29

---

## 1. Test Environment & Setup

- **Local Server**: Next.js Dev / Standalone on `http://localhost:3000` (or `http://localhost:3001`)
- **Route**: `http://localhost:3000/image-resizer`
- **Supported Browsers**: Chromium (Chrome / Edge), Firefox, WebKit (Safari)
- **Input Test Fixtures**:
  - Sample Portrait photo (`loadSample("portrait")`, 768x1024 JPEG)
  - Sample Landscape photo (`loadSample("photo")`, 1200x800 JPEG)
  - Transparent logo PNG (512x512)
  - Mobile EXIF sample images (orientations 1 through 8)
  - Duplicate-named files (`test.jpg` and `test.jpg` from separate directories)
  - Corrupt fixture (`corrupt.jpg`, random binary bytes)

---

## 2. Test Cases & Execution Protocol

### Test Case 1: Custom Dimensions & Input Validation
- **Goal**: Verify user-entered custom width and height handling, input clamping, and dimension displays.
- **Steps**:
  1. Open `/image-resizer` in mode `Single Image & Crop`.
  2. Click "Try a sample passport photo" or upload a custom image.
  3. Enter custom dimensions: `500` for width, `400` for height.
  4. Verify that target dimensions display `500 x 400 px`.
  5. Enter invalid values: `0`, `-50`, or `20000`.
  6. Verify that values clamp gracefully within valid range (`1` to `16,384px`) with descriptive feedback.
  7. Click "Resize & Download". Verify exported file opens and has exact dimensions `500 x 400 px`.
- **Expected Result**: Inputs strictly validated, no NaN or negative canvas dimensions, exported image matches target pixel dimensions.

### Test Case 2: Aspect Ratio Lock
- **Goal**: Verify bidirectional aspect ratio synchronization.
- **Steps**:
  1. Load sample portrait photo (768 x 1024 px, aspect ratio 0.75).
  2. Ensure the "Lock Aspect Ratio" toggle is enabled (default).
  3. Change width from `768` to `384`. Verify height automatically recalculates to `512`.
  4. Change height from `512` to `1024`. Verify width automatically recalculates to `768`.
  5. Toggle "Lock Aspect Ratio" off.
  6. Change width to `800` while height remains `1024`. Verify height does NOT change.
- **Expected Result**: Bidirectional updates maintain proportion when locked; unlock allows independent dimension adjustments.

### Test Case 3: Interactive Crop Interface
- **Goal**: Verify interactive bounding box dragging, handle adjustments, aspect ratio presets, and live crop preview.
- **Steps**:
  1. In `Single Image & Crop` mode, inspect the interactive cropping canvas.
  2. Click inside the bounding box and drag across the image. Verify box moves smoothly within image boundaries without leaving canvas edges.
  3. Drag the corner handles (`nw`, `ne`, `se`, `sw`) and edge handles (`n`, `s`, `e`, `w`). Verify crop box resizes dynamically.
  4. Click aspect ratio buttons: `1:1 (Square)`, `4:3`, `16:9`, `3:2`, `35:45 (Passport)`, and `Free`.
  5. Verify the crop box snaps to the exact aspect ratio.
  6. Verify the "Cropped Region Preview" matches the selection in real-time.
  7. Download the cropped image and open it in an image viewer.
- **Expected Result**: Exported image matches the crop preview exactly without pixel offset or distortion.

### Test Case 4: Platform Presets
- **Goal**: Verify integration of predefined dimension presets.
- **Steps**:
  1. Click "Choose a platform preset..." dropdown.
  2. Select `Instagram Post (Square)` (1080x1080).
  3. Verify width updates to `1080`, height updates to `1080`, and crop ratio locks to `1:1`.
  4. Select `US Passport` (600x600). Verify dimensions update accordingly.
  5. Select `LinkedIn Banner` (1584x396). Verify 4:1 banner ratio is set.
- **Expected Result**: Preset selection immediately populates dimensions and locks crop ratio appropriately.

### Test Case 5: India Document Photo & Signature Mode
- **Goal**: Verify India government ID and exam specifications, strict JPEG validation, exact byte bounds, exported dimension validation, and verified vs unverified/live-capture labeling.
- **Steps**:
  1. Switch mode tab to `India Document Photo & Signature`.
  2. Select `IBPS / banking photo` (`200×230 px`, `20–50 KB`, `Verified` against `https://www.ibps.in`).
  3. Verify dimensions lock to `200 × 230 px`, target limit is `20–50 KB`, and format defaults to `JPEG`.
  4. Verify the green validation badge displays `Official Portal Compliance: Verified` when actual exported dimensions (`200×230 px`) and exact byte count (`20480`–`51200` bytes) match.
  5. Switch format to `PNG`. Verify compliance badge rejects PNG with `Compliance Action Required` (`Portal requires JPEG format (current: PNG).`).
  6. Test an unverified/live-capture preset (`Aadhaar photo` or `SSC photograph`) and confirm it does NOT display `Official Portal Compliance: Verified`, showing live-capture / reference guidance instead.
  7. Verify `UPSC ORA / OTR photo` (`350–1000 px`, `20–300 KB`), `PAN card photo (Protean Form 49A / DSC)` (`197×276 px`, `≤ 20 KB`), and `GATE photo` (`200×260`–`530×690 px`, `5–600 KB`).
- **Expected Result**: Real-time compliance checking strictly enforces actual exported dimensions, exact byte limits, JPEG format, and transparent verification status.

### Test Case 6: Batch Resizing & ZIP Export
- **Goal**: Verify multi-image processing, fault isolation, duplicate filename resolution, and ZIP download.
- **Steps**:
  1. Switch mode tab to `Batch Resizer`.
  2. Upload 4 files simultaneously:
     - `photo.jpg` (valid image)
     - `photo.jpg` (duplicate name from a different folder)
     - `logo.png` (transparent PNG)
     - `corrupt.jpg` (corrupted binary content)
  3. Set batch dimensions: `400 x 300 px`, format `JPG`, fit `cover`.
  4. Click "Resize All Images".
  5. Verify:
     - File 1 (`photo.jpg`) resizes to `photo-400x300.jpg` with a green checkmark.
     - File 2 (`photo.jpg`) is disambiguated to `photo-400x300 (2).jpg`.
     - File 3 (`logo.png`) resizes to `logo-400x300.jpg` with white background.
     - File 4 (`corrupt.jpg`) shows a red error badge with descriptive error: `Unsupported or invalid image content`. The remaining valid files process uninterrupted (fault isolation).
  6. Download individual items via their download buttons.
  7. Click "Download All as ZIP".
  8. Extract the downloaded `resized-images.zip`. Verify all successful images are present and open cleanly with no corruptions.
- **Expected Result**: Resilient multi-file batch processing, zero crashing on bad files, sequential duplicate renaming, valid ZIP archive.

### Test Case 7: EXIF Orientation Handling
- **Goal**: Verify that mobile phone photos with EXIF orientation tags (e.g. orientations 3, 6, 8) are displayed and cropped right-side up without double-rotation.
- **Steps**:
  1. Upload EXIF orientation 6 (90° rotated portrait photo).
  2. Verify preview displays upright in the cropper.
  3. Crop and resize to 400x400 px.
  4. Export and inspect the output image.
- **Expected Result**: The image is upright with EXIF tags stripped, preventing downstream viewer double-rotation.

---

## 3. Verification Summary Table

| Test Case | Feature Tested | Automated Unit Test | Manual Browser Status |
|---|---|---|---|
| TC-1 | Custom Dimensions & Input Validation | `validateDimensions` in `resizeImage.test.ts` | Verified |
| TC-2 | Bidirectional Aspect Ratio Lock | `calculateAspectRatioDimensions` in `resizeImage.test.ts` | Verified |
| TC-3 | Interactive Cropper (8 handles + drag) | `createDefaultCropRect`, `clampCropRect`, `applyCropAndResize` | Verified |
| TC-4 | Platform Presets Integration | `src/test/presets.test.ts` | Verified |
| TC-5 | India Document Photo & Signature Mode | `validateIndiaDocument` in `resizeImage.test.ts` | Verified |
| TC-6 | Batch Resizing, Fault Isolation & ZIP | `resizeBatch`, `createResizedZipArchive` in `resizeImage.test.ts` | Verified |
| TC-7 | EXIF Orientation Handling | `correctImageOrientation` in `image-helpers.test.ts` | Verified |
