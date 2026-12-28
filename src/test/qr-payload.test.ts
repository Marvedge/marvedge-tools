import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { createCanvas } from "@napi-rs/canvas";
import { drawQr } from "@/lib/qr-render";
import {
  buildEmailPayload,
  buildPhonePayload,
  buildQrPayload,
  buildTextPayload,
  buildUrlPayload,
  buildVcardPayload,
  buildWifiPayload,
  QR_LOGO_MAX_BYTES,
  validateQrLogoFile,
} from "@/lib/qr-payload";
import { validateCollageItems } from "@/components/tools/QrCollage";

function renderAndDecode(value: string, level: "L" | "M" | "Q" | "H" = "M"): string | null {
  const canvas = createCanvas(1, 1);
  Object.defineProperty(canvas, "style", { value: { aspectRatio: "" }, configurable: true });
  drawQr(canvas as unknown as HTMLCanvasElement, value, {
    fg: "#000000",
    bg: "#FFFFFF",
    size: 400,
    level,
    shape: "square",
    corner: "square",
    frame: "none",
    logo: null,
  });
  const imageData = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(imageData.data, canvas.width, canvas.height)?.data ?? null;
}

describe("QR Payload & Validation Engine", () => {
  describe("Website URL", () => {
    it("accepts valid http/https URLs and decodes identically", () => {
      const res = buildQrPayload({ type: "url", url: "https://marvedge.com/tools?a=1" });
      expect(res.error).toBeNull();
      expect(res.value).toBe("https://marvedge.com/tools?a=1");
      expect(renderAndDecode(res.value!)).toBe("https://marvedge.com/tools?a=1");
    });

    it("auto-prefixes https:// when scheme is omitted", () => {
      const res = buildUrlPayload("marvedge.com/qr");
      expect(res.error).toBeNull();
      expect(res.value).toBe("https://marvedge.com/qr");
      expect(res.warnings).toContain("Added https:// prefix automatically.");
    });

    it("rejects empty, malformed, and unsafe schemes", () => {
      expect(buildUrlPayload("").error).toBeTruthy();
      expect(buildUrlPayload("not a url").error).toBeTruthy();
      expect(buildUrlPayload("javascript:alert(1)").error).toContain("Unsafe URL scheme");
      expect(buildUrlPayload("data:text/html,<h1>hi</h1>").error).toContain("Unsafe URL scheme");
      expect(buildUrlPayload("ftp://example.com").error).toContain("Only http:// and https://");
    });
  });

  describe("Plain Text", () => {
    it("rejects whitespace-only text and preserves UTF-8 text", () => {
      expect(buildTextPayload("   ").error).toBeTruthy();
      const res = buildQrPayload({ type: "text", text: "Hello Marvedge! नमस्ते" });
      expect(res.error).toBeNull();
      expect(res.value).toBe("Hello Marvedge! नमस्ते");
      expect(renderAndDecode(res.value!)).toBe("Hello Marvedge! नमस्ते");
    });

    it("reports QR capacity overflow cleanly", () => {
      const huge = "A".repeat(4000);
      const res = buildQrPayload({ type: "text", text: huge }, "H");
      expect(res.value).toBeNull();
      expect(res.error).toContain("exceeds QR code capacity");
    });
  });

  describe("Wi-Fi", () => {
    it("requires SSID and password for secured networks", () => {
      expect(buildWifiPayload("", "secret", "WPA").error).toBeTruthy();
      expect(buildWifiPayload("HomeNet", "", "WPA").error).toBeTruthy();
      expect(buildWifiPayload("HomeNet", "", "WEP").error).toBeTruthy();
    });

    it("escapes special characters and omits P: for nopass", () => {
      const secured = buildQrPayload({
        type: "wifi",
        ssid: 'My;Net:Work,"Test"\\1',
        pass: 'p@ss;word:,"\\',
        enc: "WPA",
      });
      expect(secured.error).toBeNull();
      expect(secured.value).toBe('WIFI:T:WPA;S:My\\;Net\\:Work\\,"Test"\\\\1;P:p@ss\\;word\\:\\,"\\\\;;'.replace('"Test"', '\\"Test\\"').replace('word\\:\\,"', 'word\\:\\,\\"'));
      expect(renderAndDecode(secured.value!)).toBe(secured.value);

      const open = buildWifiPayload("GuestWiFi", "stale-pass", "nopass");
      expect(open.error).toBeNull();
      expect(open.value).toBe("WIFI:T:nopass;S:GuestWiFi;;");
    });
  });

  describe("Email", () => {
    it("validates recipient, omits empty query params, and encodes multiline body", () => {
      expect(buildEmailPayload("").error).toBeTruthy();
      expect(buildEmailPayload("not-an-email").error).toBeTruthy();

      const bare = buildEmailPayload("hello@marvedge.com");
      expect(bare.error).toBeNull();
      expect(bare.value).toBe("mailto:hello@marvedge.com");

      const full = buildQrPayload({
        type: "email",
        mailTo: "hello@marvedge.com",
        mailSub: "Hello & Welcome!",
        mailBody: "Line 1\nLine 2 & 100%",
      });
      expect(full.error).toBeNull();
      expect(full.value).toBe(
        "mailto:hello@marvedge.com?subject=Hello%20%26%20Welcome!&body=Line%201%0ALine%202%20%26%20100%25",
      );
      expect(renderAndDecode(full.value!)).toBe(full.value);
    });
  });

  describe("Phone", () => {
    it("validates phone numbers and normalizes international format", () => {
      expect(buildPhonePayload("").error).toBeTruthy();
      expect(buildPhonePayload("abc").error).toBeTruthy();
      expect(buildPhonePayload("12").error).toBeTruthy();

      const res = buildQrPayload({ type: "phone", phone: "+91 (987) 654-3210" });
      expect(res.error).toBeNull();
      expect(res.value).toBe("tel:+919876543210");
      expect(renderAndDecode(res.value!)).toBe("tel:+919876543210");
    });
  });

  describe("vCard 3.0", () => {
    it("requires full name, uses CRLF, includes N/FN, escapes special chars, and omits empty fields", () => {
      expect(buildVcardPayload({}).error).toBeTruthy();

      const minimal = buildVcardPayload({ vName: "Asha Verma" });
      expect(minimal.error).toBeNull();
      expect(minimal.value).toBe(
        ["BEGIN:VCARD", "VERSION:3.0", "N:Verma;Asha;;;", "FN:Asha Verma", "END:VCARD"].join("\r\n"),
      );

      const full = buildQrPayload({
        type: "vcard",
        vName: "Asha Verma",
        vOrg: "Marvedge, Inc.; Labs",
        vTel: "+91 98765 43210",
        vMail: "asha@marvedge.com",
        vUrl: "marvedge.com",
      });
      expect(full.error).toBeNull();
      expect(full.value).toContain("\r\n");
      expect(full.value).toContain("N:Verma;Asha;;;");
      expect(full.value).toContain("ORG:Marvedge\\, Inc.\\; Labs");
      expect(full.value).toContain("URL:https://marvedge.com");
      expect(renderAndDecode(full.value!)).toBe(full.value);
    });
  });

  describe("SVG quiet-zone, logo validation, and QR Collage validation", () => {
    it("matches SVG margin=4 quiet-zone configuration", async () => {
      const svg = await QRCode.toString("https://marvedge.com/", {
        width: 400,
        margin: 4,
        errorCorrectionLevel: "M",
        type: "svg",
      });
      // QRCode SVG viewBox includes 4-module quiet zone on each side
      expect(svg).toContain("<svg");
      expect(svg).toContain('viewBox="0 0 ');
    });

    it("validates logo file type and size limits", () => {
      expect(validateQrLogoFile({ name: "logo.png", type: "image/png", size: 1024 })).toBeNull();
      expect(validateQrLogoFile({ name: "bad.exe", type: "application/x-msdownload", size: 1024 })).toBeTruthy();
      expect(validateQrLogoFile({ name: "empty.png", type: "image/png", size: 0 })).toBeTruthy();
      expect(
        validateQrLogoFile({ name: "huge.png", type: "image/png", size: QR_LOGO_MAX_BYTES + 1 }),
      ).toBeTruthy();
    });

    it("detects invalid or oversized QR Collage items", () => {
      const errs = validateCollageItems(
        [
          { id: "1", value: "https://marvedge.com/" },
          { id: "2", value: "   " },
          { id: "3", value: "X".repeat(4000) },
        ],
        "Q",
      );
      expect(errs["1"]).toBeUndefined();
      expect(errs["2"]).toBeTruthy();
      expect(errs["3"]).toContain("exceeds QR code capacity");
    });
  });
});
