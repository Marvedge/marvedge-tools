import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import { createCanvas } from "@napi-rs/canvas";
import { drawQr } from "@/lib/qr-render";
import { buildQrPayload } from "@/lib/qr-payload";
import {
  DEFAULT_PHONE_COUNTRY,
  filterPhoneCountries,
  getAllPhoneCountries,
  validateAndFormatPhone,
} from "@/lib/qr-phone";
import { getQrCardDetails, wrapBrandedQrSvg } from "@/lib/qr-card";

function renderAndDecode(value: string): string | null {
  const canvas = createCanvas(1, 1);
  Object.defineProperty(canvas, "style", { value: { aspectRatio: "" }, configurable: true });
  drawQr(canvas as unknown as HTMLCanvasElement, value, {
    fg: "#000000",
    bg: "#FFFFFF",
    size: 400,
    level: "M",
    shape: "square",
    corner: "square",
    frame: "none",
    logo: null,
  });
  const imageData = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(imageData.data, canvas.width, canvas.height)?.data ?? null;
}

describe("Country-Wise Phone Validation & vCard Contact Integrity", () => {
  it("loads all libphonenumber-js countries with flags and calling codes and supports search", () => {
    expect(DEFAULT_PHONE_COUNTRY).toBe("IN");
    const all = getAllPhoneCountries();
    expect(all.length).toBeGreaterThanOrEqual(240);

    const india = filterPhoneCountries(all, "+91").find((c) => c.code === "IN");
    expect(india).toMatchObject({ code: "IN", name: "India", dialPrefix: "+91", flag: "🇮🇳" });

    const germany = filterPhoneCountries(all, "germany").find((c) => c.code === "DE");
    expect(germany).toMatchObject({ code: "DE", dialPrefix: "+49", flag: "🇩🇪" });
  });

  it("validates India 10-digit numbers and rejects 9-digit, 11-digit, and huge inputs", () => {
    const valid = validateAndFormatPhone("9113123082", "IN", { required: true });
    expect(valid.valid).toBe(true);
    expect(valid.e164).toBe("+919113123082");

    expect(validateAndFormatPhone("911312308", "IN", { required: true }).valid).toBe(false);
    expect(validateAndFormatPhone("91131230821", "IN", { required: true }).valid).toBe(false);
    expect(validateAndFormatPhone("9".repeat(30), "IN", { required: true }).valid).toBe(false);
  });

  it("supports variable-length plans and leading zeros for US, UK, and Germany", () => {
    const usValid = validateAndFormatPhone("2025550125", "US", { required: true });
    expect(usValid.valid).toBe(true);
    expect(usValid.e164).toBe("+12025550125");
    expect(validateAndFormatPhone("12345", "US", { required: true }).valid).toBe(false);

    const ukValid = validateAndFormatPhone("02079460958", "GB", { required: true });
    expect(ukValid.valid).toBe(true);
    expect(ukValid.e164).toBe("+442079460958");

    const deLandline = validateAndFormatPhone("030123456", "DE", { required: true });
    expect(deLandline.valid).toBe(true);
    expect(deLandline.e164).toBe("+4930123456");

    const deMobile = validateAndFormatPhone("015112345678", "DE", { required: true });
    expect(deMobile.valid).toBe(true);
    expect(deMobile.e164).toBe("+4915112345678");
  });

  it("handles explicit international prefixes without duplicating calling codes", () => {
    const res = buildQrPayload({
      type: "phone",
      phone: "+44 20 7946 0958",
      phoneCountry: "IN",
    });
    expect(res.error).toBeNull();
    expect(res.value).toBe("tel:+442079460958");
    expect(renderAndDecode(res.value!)).toBe("tel:+442079460958");
  });

  it("encodes and decodes full vCard 3.0 with website (www.marvedge.com -> https://www.marvedge.com) and India phone", () => {
    const res = buildQrPayload({
      type: "vcard",
      vName: "Jitendra Verma",
      vOrg: "Marvedge",
      vTel: "9113123082",
      vMail: "hvjitendra@gmail.com",
      vUrl: "www.marvedge.com",
      phoneCountry: "IN",
    });
    expect(res.error).toBeNull();
    const expected = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Verma;Jitendra;;;",
      "FN:Jitendra Verma",
      "ORG:Marvedge",
      "TEL;TYPE=CELL:+919113123082",
      "EMAIL;TYPE=INTERNET:hvjitendra@gmail.com",
      "URL:https://www.marvedge.com",
      "END:VCARD",
    ].join("\r\n");
    expect(res.value).toBe(expected);
    expect(renderAndDecode(res.value!)).toBe(expected);
  });

  it("omits empty optional vCard phone/website and rejects invalid vCard phone", () => {
    const minimal = buildQrPayload({
      type: "vcard",
      vName: "Jitendra Verma",
      vTel: "",
      vUrl: "",
      phoneCountry: "IN",
    });
    expect(minimal.error).toBeNull();
    expect(minimal.value).not.toContain("TEL");
    expect(minimal.value).not.toContain("URL");

    const badPhone = buildQrPayload({
      type: "vcard",
      vName: "Jitendra Verma",
      vTel: "12345",
      phoneCountry: "IN",
    });
    expect(badPhone.value).toBeNull();
    expect(badPhone.error).toContain("India (+91)");
  });

  it("prevents invalid phone display and wraps long unspaced text safely in SVG card export", () => {
    const badMeta = getQrCardDetails({
      type: "phone",
      text: "",
      ssid: "",
      mailTo: "",
      mailSub: "",
      phone: "9".repeat(40),
      phoneCountry: "IN",
      vName: "",
      vOrg: "",
      vTel: "",
      vMail: "",
    });
    expect(badMeta.detail).toBe("Invalid phone number");

    const longMeta = getQrCardDetails({
      type: "vcard",
      text: "",
      ssid: "",
      mailTo: "",
      mailSub: "",
      phone: "",
      phoneCountry: "IN",
      vName: "SuperLongUnspacedNameWithoutAnyBreaksAtAllForTestingOverflow1234567890",
      vOrg: "Marvedge International Technologies & Engineering Solutions Pvt Ltd",
      vTel: "9113123082",
      vMail: "very.long.email.address.for.testing@subdomain.marvedge.com",
      vUrl: "https://www.marvedge.com/very/long/path/without/spaces/that/should/wrap",
    });
    const svg = wrapBrandedQrSvg('<svg viewBox="0 0 100 100"><rect width="100" height="100"/></svg>', longMeta, 400);
    expect(svg).toContain("<tspan");
    expect(svg).toContain("marvedge.com ↗");
  });
});

describe("Phone QR regression: India +91 9113123082", () => {
  it("encodes India +91 9113123082 cleanly as tel:+919113123082 without extra digits", () => {
    const res = buildQrPayload({ type: "phone", phone: "9113123082", phoneCountry: "IN" });
    expect(res.error).toBeNull();
    expect(res.value).toBe("tel:+919113123082");
  });
});

describe("Global country-wise Phone QR encoding (libphonenumber-js/max)", () => {
  it("normalizes UK (+44) trunk prefix 0, US (+1) formatted, and UAE (+971) numbers to E.164 tel: URIs", () => {
    expect(buildQrPayload({ type: "phone", phone: "07911 123456", phoneCountry: "GB" }).value).toBe("tel:+447911123456");
    expect(buildQrPayload({ type: "phone", phone: "(202) 555-0143", phoneCountry: "US" }).value).toBe("tel:+12025550143");
    expect(buildQrPayload({ type: "phone", phone: "050 123 4567", phoneCountry: "AE" }).value).toBe("tel:+971501234567");
  });
});
