import QRCode from "qrcode";
import {
  DEFAULT_PHONE_COUNTRY,
  validateAndFormatPhone,
  type CountryCode,
} from "./qr-phone";

export type QrPayloadType = "url" | "text" | "wifi" | "email" | "phone" | "vcard";
export type QrErrorCorrectionLevel = "L" | "M" | "Q" | "H";
export type QrWifiEncryption = "WPA" | "WEP" | "nopass";

export interface QrPayloadInput {
  type: QrPayloadType;
  url?: string;
  text?: string;
  ssid?: string;
  pass?: string;
  enc?: QrWifiEncryption | string;
  mailTo?: string;
  mailSub?: string;
  mailBody?: string;
  phone?: string;
  phoneCountry?: CountryCode;
  vName?: string;
  vOrg?: string;
  vTel?: string;
  vMail?: string;
  vUrl?: string;
}

export interface QrPayloadResult {
  value: string | null;
  error: string | null;
  warnings?: string[];
}

export const QR_LOGO_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const QR_LOGO_ALLOWED_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "image/gif",
]);

const UNSAFE_URL_SCHEMES = ["javascript:", "data:", "vbscript:", "file:", "about:", "blob:"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Escapes special Wi-Fi QR characters: \, ;, ,, :, " */
export function escapeWifiField(raw: string): string {
  return raw.replace(/([\\;,:"])/g, "\\$1");
}

/** Escapes vCard 3.0 property values per RFC 2426 (\, ;, ,, newlines). */
export function escapeVcardValue(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Builds structured N: property (Family;Given;Additional;Prefix;Suffix) from full name. */
export function buildVcardStructuredName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return ";;;;";
  if (parts.length === 1) return `;${escapeVcardValue(parts[0])};;;`;
  const family = escapeVcardValue(parts[parts.length - 1]);
  const given = escapeVcardValue(parts[0]);
  const additional = parts.length > 2 ? escapeVcardValue(parts.slice(1, -1).join(" ")) : "";
  return `${family};${given};${additional};;`;
}

export function buildUrlPayload(rawUrl: string): QrPayloadResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { value: null, error: "Enter a website URL to generate a QR code." };
  }

  const lower = trimmed.toLowerCase();
  for (const scheme of UNSAFE_URL_SCHEMES) {
    if (lower.startsWith(scheme)) {
      return {
        value: null,
        error: `Unsafe URL scheme (${scheme.replace(":", "")}) is not allowed. Use http:// or https://.`,
      };
    }
  }

  if (/\s/.test(trimmed)) {
    return { value: null, error: "Website URL cannot contain spaces." };
  }

  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (hasExplicitScheme && !/^https?:\/\//i.test(trimmed)) {
    return { value: null, error: "Only http:// and https:// website URLs are supported." };
  }

  const normalized = hasExplicitScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(normalized);
    if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
      return { value: null, error: "Enter a valid website URL (e.g. https://marvedge.com)." };
    }
    const warnings = hasExplicitScheme ? undefined : ["Added https:// prefix automatically."];
    return { value: normalized, error: null, warnings };
  } catch {
    return { value: null, error: "Enter a valid website URL (e.g. https://marvedge.com)." };
  }
}

export function buildTextPayload(rawText: string): QrPayloadResult {
  if (!rawText.trim()) {
    return { value: null, error: "Enter text to generate a QR code." };
  }
  return { value: rawText, error: null };
}

export function buildWifiPayload(ssid: string, pass: string, enc: string = "WPA"): QrPayloadResult {
  const cleanSsid = ssid.trim();
  if (!cleanSsid) {
    return { value: null, error: "Enter a Wi-Fi network name (SSID)." };
  }

  const normalizedEnc: QrWifiEncryption =
    enc === "WEP" ? "WEP" : enc === "nopass" ? "nopass" : "WPA";

  if (normalizedEnc !== "nopass" && !pass) {
    return {
      value: null,
      error: "Enter the Wi-Fi password, or select None for an open network.",
    };
  }

  const escapedSsid = escapeWifiField(cleanSsid);
  if (normalizedEnc === "nopass") {
    return { value: `WIFI:T:nopass;S:${escapedSsid};;`, error: null };
  }

  const escapedPass = escapeWifiField(pass);
  return {
    value: `WIFI:T:${normalizedEnc};S:${escapedSsid};P:${escapedPass};;`,
    error: null,
  };
}

export function buildEmailPayload(mailTo: string, mailSub = "", mailBody = ""): QrPayloadResult {
  const recipient = mailTo.trim();
  if (!recipient) {
    return { value: null, error: "Enter a recipient email address." };
  }
  if (!EMAIL_RE.test(recipient)) {
    return { value: null, error: "Enter a valid email address (e.g. hello@example.com)." };
  }

  const params: string[] = [];
  if (mailSub.trim()) {
    params.push(`subject=${encodeURIComponent(mailSub)}`);
  }
  if (mailBody.trim()) {
    params.push(`body=${encodeURIComponent(mailBody)}`);
  }

  const query = params.length > 0 ? `?${params.join("&")}` : "";
  return { value: `mailto:${recipient}${query}`, error: null };
}

export function buildPhonePayload(
  rawPhone: string,
  country: CountryCode = DEFAULT_PHONE_COUNTRY,
): QrPayloadResult {
  const checked = validateAndFormatPhone(rawPhone, country, { required: true });
  if (!checked.valid || !checked.e164) {
    return { value: null, error: checked.error ?? "Enter a valid phone number." };
  }
  return { value: `tel:${checked.e164}`, error: null };
}

export function buildVcardPayload(fields: {
  vName?: string;
  vOrg?: string;
  vTel?: string;
  vMail?: string;
  vUrl?: string;
  phoneCountry?: CountryCode;
}): QrPayloadResult {
  const name = (fields.vName ?? "").trim();
  if (!name) {
    return { value: null, error: "Enter a full name for the vCard." };
  }

  const org = (fields.vOrg ?? "").trim();
  const tel = (fields.vTel ?? "").trim();
  const mail = (fields.vMail ?? "").trim();
  const url = (fields.vUrl ?? "").trim();

  let normalizedTel: string | null = null;
  if (tel) {
    const telCheck = validateAndFormatPhone(
      tel,
      fields.phoneCountry ?? DEFAULT_PHONE_COUNTRY,
      { required: false },
    );
    if (!telCheck.valid) {
      return { value: null, error: telCheck.error ?? "Enter a valid phone number." };
    }
    normalizedTel = telCheck.e164;
  }

  if (mail && !EMAIL_RE.test(mail)) {
    return { value: null, error: "Enter a valid vCard email address." };
  }

  let normalizedUrl = url;
  if (url) {
    const urlCheck = buildUrlPayload(url);
    if (urlCheck.error || !urlCheck.value) {
      return { value: null, error: urlCheck.error ?? "Enter a valid vCard website URL." };
    }
    normalizedUrl = urlCheck.value.replace(/[\r\n]/g, "");
  }

  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${buildVcardStructuredName(name)}`,
    `FN:${escapeVcardValue(name)}`,
    org ? `ORG:${escapeVcardValue(org)}` : "",
    normalizedTel ? `TEL;TYPE=CELL:${normalizedTel}` : "",
    mail ? `EMAIL;TYPE=INTERNET:${escapeVcardValue(mail)}` : "",
    normalizedUrl ? `URL:${normalizedUrl}` : "",
    "END:VCARD",
  ].filter(Boolean);

  return { value: lines.join("\r\n"), error: null };
}

/**
 * Validates that a payload fits within QR code capacity at the requested error correction level.
 */
export function validateQrCapacity(
  value: string,
  level: QrErrorCorrectionLevel = "M",
): string | null {
  try {
    QRCode.create(value, { errorCorrectionLevel: level });
    return null;
  } catch {
    return `Content exceeds QR code capacity at error correction level ${level}. Shorten the content or choose a lower level.`;
  }
}

/**
 * Builds and validates a QR payload for any of the 6 supported types, including capacity verification.
 */
export function buildQrPayload(
  input: QrPayloadInput,
  level: QrErrorCorrectionLevel = "M",
): QrPayloadResult {
  let result: QrPayloadResult;
  switch (input.type) {
    case "url":
      result = buildUrlPayload(input.url ?? "");
      break;
    case "text":
      result = buildTextPayload(input.text ?? "");
      break;
    case "wifi":
      result = buildWifiPayload(input.ssid ?? "", input.pass ?? "", input.enc ?? "WPA");
      break;
    case "email":
      result = buildEmailPayload(input.mailTo ?? "", input.mailSub ?? "", input.mailBody ?? "");
      break;
    case "phone":
      result = buildPhonePayload(input.phone ?? "", input.phoneCountry ?? DEFAULT_PHONE_COUNTRY);
      break;
    case "vcard":
      result = buildVcardPayload({
        vName: input.vName,
        vOrg: input.vOrg,
        vTel: input.vTel,
        vMail: input.vMail,
        vUrl: input.vUrl,
        phoneCountry: input.phoneCountry ?? DEFAULT_PHONE_COUNTRY,
      });
      break;
  }

  if (result.error || !result.value) {
    return result;
  }

  const capacityError = validateQrCapacity(result.value, level);
  if (capacityError) {
    return { value: null, error: capacityError };
  }

  return result;
}

/**
 * Validates an uploaded logo file before decoding.
 */
export function validateQrLogoFile(file: Pick<File, "type" | "size" | "name">): string | null {
  const mime = (file.type || "").toLowerCase();
  const extOk = /\.(png|jpe?g|webp|svg|gif)$/i.test(file.name || "");
  if (mime && !QR_LOGO_ALLOWED_TYPES.has(mime) && !extOk) {
    return "Unsupported logo format. Use PNG, JPG, WebP, GIF, or SVG.";
  }
  if (!mime && !extOk) {
    return "Unsupported logo format. Use PNG, JPG, WebP, GIF, or SVG.";
  }
  if (file.size <= 0) {
    return "The selected logo file is empty.";
  }
  if (file.size > QR_LOGO_MAX_BYTES) {
    return "Logo file is too large (maximum 5 MB).";
  }
  return null;
}
