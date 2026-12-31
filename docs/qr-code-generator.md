# QR Code Generator, Printer and Collage

## 1. Overview

Route: `/qr-code-generator`

Browser-based QR generation with 24 content categories, advanced customization, four export formats, printable sheets and QR collages.

## 2. Supported Categories

| Category | Content |
|---|---|
| Website | HTTP or HTTPS URL |
| List of Links | Single URL or public landing page |
| vCard | Contact information |
| Business | Contact details or business page |
| Phone | International phone number |
| Email | Recipient, subject and message |
| SMS | Phone number and message |
| Facebook | Facebook URL |
| Instagram | Instagram URL |
| Social Media | Single URL or public landing page |
| WhatsApp | International number and message |
| Video | Public video URL |
| Images | Public image URL |
| MP3 | Public audio URL |
| PDF | Public document URL |
| Menu | Public menu URL |
| Coupon | Coupon details or URL |
| Review | Public review URL |
| Forms | Public form URL |
| WiFi | Network credentials and security |
| Location | Latitude and longitude |
| Event | Calendar event |
| Apps | Public application URL |
| Plain Text | Direct text |

Category-specific input values are retained during the current session.

## 3. Validation

- Required fields and supported URL protocols.
- International phone validation using existing country selectors.
- Email, WiFi, geographic coordinates and event dates.
- QR encoding capacity and logo file validation.
- Invalid content and failed renders prevent downloads.

Media categories require existing accessible URLs. Multiple clickable links require an existing landing page.

## 4. Customization

- Solid foreground and background colors.
- Linear and radial gradients with rotation controls.
- Independent inner and outer finder colors.
- Eight module shapes and four corner styles.
- Four frame options.
- Transparent backgrounds and contrast warnings.
- Quiet-zone margins from 4 to 16 modules.
- Logo sizing from 8% to 22%.
- Error correction levels L, M, Q and H.
- Automatic H error correction when a logo is present.
- Live preview and adjustable preview size.

## 5. Export Formats

| Format | Description |
|---|---|
| PNG | Raster image |
| SVG | Vector QR artwork with embedded raster logo |
| JPEG | Opaque raster image |
| PDF | Raster QR image on a white PDF page |

SVG supports advanced customized designs.

Resolution presets: 256, 512, 1024, 2048 and 4096 pixels.

Final dimensions depend on frames, margins and branding, with a maximum output dimension of 4096 pixels.

Branded presentation is the default. Standalone presentation is optional.

Transparency is supported for standalone PNG and SVG. JPEG, PDF and branded exports use opaque backgrounds.

Custom filenames and JPEG quality are supported.

The live preview remains branded even when standalone export is selected.

## 6. Printing

Existing paper configuration, layout fitting, density-aware sizing recommendations and branding are preserved.

Print mode inherits applicable advanced QR design settings and uses an opaque background.

Invalid content, rendering failures and layouts that do not fit prevent printing.

## 7. Collage

- Up to 24 QR items.
- Individual content, captions and foreground colors.
- Configurable columns, cell size, spacing and borders.
- Inherited advanced design settings.
- PNG export and Marvedge branding.
- Maximum canvas dimensions of 4096 by 4096 pixels.

Invalid items and oversized layouts prevent export.

Print and collage settings survive mode switching during the current session.

## 8. Architecture

| File | Responsibility |
|---|---|
| QrCodeGenerator.tsx | Generator UI and printing |
| QrContentForm.tsx | Category-specific forms |
| QrCollage.tsx | Collage rendering |
| qr-types.ts | Typed content definitions |
| qr-config.ts | Category configuration |
| qr-advanced-payload.ts | Payload generation |
| qr-advanced-render.ts | Canvas rendering |
| qr-svg.ts | SVG rendering |
| qr-export.ts | Export generation |
| qr-advanced-card.ts | Branded composition |
| qr-layout.ts | Layout and geometry limits |
| analytics.ts | QR analytics event typing |

Existing shared QR utilities remain available for compatibility.

No new database migration or external hosting dependency is required.

## 9. Verification

Automated tests cover payloads, phone validation, rendering, export formats, QR decoding, branding, layout geometry and lifecycle contracts.

Repository verification commands:

- pnpm typecheck
- pnpm lint
- pnpm run test:links
- pnpm test
- pnpm build

Manual verification should cover all categories, customization controls, downloads, print layouts, collage, responsive behavior and representative physical-device scans.

## 10. Known Limitations

- No new media hosting or dynamic landing-page service.
- Public URL availability is not guaranteed.
- Multiple clickable links require an existing landing page.
- PDF export contains raster artwork.
- Transparent QR codes require a suitable background.
- Dense or highly decorative designs may reduce scan reliability.
- Large branded exports may reduce artwork size to fit output limits.
- State is session-local.
- PDF tests verify generation and parsing, not rendered-page decoding.
- Collage decoding tests use individual cropped QR regions.
- Lifecycle source contracts do not replace browser interaction tests.

## 11. Privacy and Usage

QR content can be read by anyone who scans or decodes it.

Avoid distributing sensitive credentials or confidential information without authorization.

Verify final QR codes before printing or distribution.
