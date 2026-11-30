# QR Code Generator & Printer

## 1. Overview

The QR Code Generator & Printer allows users to create customized QR codes for different types of information. Users can customize QR appearance, download QR codes, create printable sheets, and generate QR collages.

**Tool route:** `/qr-code-generator`

## 2. Supported QR Code Types

### 2.1 URL
Creates a QR code that opens a website when scanned.

Steps:
1. Select URL.
2. Enter the website address.
3. Scan the generated QR code to open the website.

### 2.2 Text
Encodes plain text into a QR code.

Steps:
1. Select Text.
2. Enter the required text.
3. Scan the QR code to read the encoded content.

### 2.3 Wi-Fi
Creates a QR code containing wireless network details.

Inputs:
- Network name (SSID)
- Password
- Security type: WPA, WEP, or None

Steps:
1. Select Wi-Fi.
2. Enter the network name and password.
3. Select the security type.
4. Scan the QR code with a compatible device to connect.

Avoid sharing real Wi-Fi passwords during demonstrations.

### 2.4 Email
Creates a QR code containing an email address, subject, and message.

### 2.5 Phone
Creates a QR code containing a telephone number. Include the country code when appropriate.

### 2.6 vCard
Creates a QR code containing contact information:
- Full name
- Company
- Phone
- Email
- Website

## 3. Design and Customization

### 3.1 Colors
Users can customize:
- QR code foreground color
- QR code background color

Preset colors and custom color selection are available.

### 3.2 QR Shapes
Available dot styles:
- Square
- Rounded
- Dots
- Diamond
- Star
- Classy
- Fluid
- Bars

### 3.3 Corner Styles
Available corner styles:
- Square
- Rounded
- Circle
- Leaf

### 3.4 Frames
Available frame options:
- No frame
- Border
- Scan-me banner
- Badge ring

### 3.5 Size
The QR code size can be adjusted using the slider.

| Property | Value |
|---|---|
| Minimum | 128 px |
| Maximum | 1024 px |
| Step | 32 px |
| Default | 512 px |

### 3.6 Logo
Users can upload an image logo and place it in the center of the QR code. The error correction level automatically switches to H while a logo is present.

### 3.7 Error Correction
Users can select an error correction level. When a logo is uploaded, the level is locked to H until the logo is removed.

## 4. Export Options

### 4.1 PNG
1. Generate the QR code.
2. Customize its design.
3. Select PNG.
4. The image downloads as `qr-code.png`.

### 4.2 SVG
1. Generate the QR code.
2. Use the classic square design.
3. Keep square corners selected.
4. Remove any frame and logo.
5. Select SVG.

The file downloads as `qr-code.svg`.

**SVG restriction:** SVG export is available only when the module shape is square, the corner style is square, no frame is applied, and no logo is uploaded. PNG remains available for customized designs.

## 5. Printing and QR Collage

### Print a Sheet
The print mode provides options for preparing QR codes for printing, including paper size, orientation, margins, layout, and captions.

### QR Collage
The collage mode allows users to arrange multiple QR codes in a grid with customization options such as captions, colors, columns, and spacing.

## 6. Live Preview

The QR preview updates as users change the QR content or design settings. Users can scan the preview using a compatible mobile device to verify the encoded information.

## 7. Manual Testing

The following test cases should be verified in the target repository:

| Test Case | Expected Result | Status |
|---|---|---|
| URL QR generation and scanning | Opens the encoded website | Pending |
| Text QR generation and scanning | Displays the encoded text | Pending |
| Wi-Fi QR generation and scanning | Recognizes the network | Pending |
| Email QR generation | Encodes email details | Pending |
| Phone QR generation | Encodes the phone number | Pending |
| vCard QR generation | Encodes contact information | Pending |
| Foreground and background colors | Preview reflects selected colors | Pending |
| Shape and corner customization | Preview reflects selected styles | Pending |
| Frame customization | Selected frame appears in preview | Pending |
| Logo upload | Logo appears in the QR code | Pending |
| Size adjustment | Preview responds to size changes | Pending |
| PNG export | Downloads a PNG image | Pending |
| SVG export | Downloads SVG for supported designs | Pending |
| SVG restriction | Disabled for unsupported designs | Pending |
| Print mode | Opens the print layout | Pending |
| QR collage | Creates a multi-code layout | Pending |

## 8. Known Limitations

1. SVG export is limited to the classic square design with square corners, no frame, and no logo.
2. PNG export remains available for customized designs.
3. Error correction is automatically set to H when a logo is uploaded.
4. QR codes should be scanned and verified before distributing printed copies.

## 9. Summary

The QR Code Generator & Printer supports multiple QR content types, design customization, PNG and SVG downloads, print layouts, and QR collages.

This documentation describes the functionality identified in the target repository. Manual test statuses should be updated after testing the target application.
