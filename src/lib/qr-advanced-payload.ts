import { z } from "zod";
import {
  buildUrlPayload,
  validateQrCapacity,
  type QrErrorCorrectionLevel,
} from "./qr-payload";
import {
  DEFAULT_PHONE_COUNTRY,
  validateAndFormatPhone,
  type CountryCode,
} from "./qr-phone";
import type { QrContent, QrContactFields, QrPayloadResult } from "./qr-types";

const emailSchema = z.string().email();

function success(payload: string, warnings: string[] = []): QrPayloadResult {
  return { ok: true, payload, warnings };
}

function failure(field: string, message: string): QrPayloadResult {
  return {
    ok: false,
    errors: [{ field, message }],
  };
}

function normalizeUrl(value: string): string | null {
  const checked = buildUrlPayload(value);

  if (checked.error || !checked.value) {
    return null;
  }

  try {
    const url = new URL(checked.value);

    if (!["http:", "https:"].includes(url.protocol)) {
      return null;
    }

    if (!url.hostname || url.username || url.password) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

function urlPayload(value: string, field = "url"): QrPayloadResult {
  const url = normalizeUrl(value);

  if (!url) {
    return failure(field, "Enter a valid HTTP or HTTPS URL.");
  }

  return success(url);
}

function publicUrlPayload(value: string, field = "url"): QrPayloadResult {
  const result = urlPayload(value, field);

  if (!result.ok) return result;

  const host = new URL(result.payload).hostname.toLowerCase();

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "[::1]" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    return failure(field, "Use a publicly accessible URL, not a local address.");
  }

  return success(result.payload, [
    "Make sure this URL is accessible to anyone scanning the QR code.",
  ]);
}

function normalizePhone(
  value: string,
  country: CountryCode = DEFAULT_PHONE_COUNTRY,
): string | null {
  const result = validateAndFormatPhone(value, country, {
    required: true,
  });

  return result.valid ? result.e164 : null;
}

function escapeWifi(value: string): string {
  return value.replace(/[\\;,:"]/g, "\\$&");
}

function escapeVCard(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function escapeCalendar(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function buildContact(fields: QrContactFields, description = ""): QrPayloadResult {
  const name = [fields.firstName.trim(), fields.lastName.trim()].filter(Boolean).join(" ");

  if (!name && !fields.organization.trim()) {
    return failure("firstName", "Enter a contact or organization name.");
  }

  const phone = fields.phone.trim() ? normalizePhone(fields.phone, fields.phoneCountry) : null;

  if (fields.phone.trim() && !phone) {
    return failure("phone", "Enter a valid phone number.");
  }

  if (fields.email.trim() && !emailSchema.safeParse(fields.email.trim()).success) {
    return failure("email", "Enter a valid email address.");
  }

  const website = fields.website.trim() ? normalizeUrl(fields.website) : null;

  if (fields.website.trim() && !website) {
    return failure("website", "Enter a valid website URL.");
  }

  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${escapeVCard(fields.lastName)};${escapeVCard(fields.firstName)};;;`,
    `FN:${escapeVCard(name || fields.organization.trim())}`,
  ];

  if (fields.organization.trim()) {
    lines.push(`ORG:${escapeVCard(fields.organization)}`);
  }

  if (fields.jobTitle.trim()) {
    lines.push(`TITLE:${escapeVCard(fields.jobTitle)}`);
  }

  if (phone) {
    lines.push(`TEL;TYPE=CELL:${phone}`);
  }

  if (fields.email.trim()) {
    lines.push(`EMAIL:${escapeVCard(fields.email.trim())}`);
  }

  if (website) {
    lines.push(`URL:${website}`);
  }

  const address = [fields.street, fields.city, fields.state, fields.postalCode, fields.country];

  if (address.some((part) => part.trim())) {
    lines.push(`ADR;TYPE=WORK:;;${address.map(escapeVCard).join(";")}`);
  }

  if (description.trim()) {
    lines.push(`NOTE:${escapeVCard(description)}`);
  }

  lines.push("END:VCARD");

  return success(lines.join("\r\n"));
}

function calendarDate(value: string): string | null {
  if (!value.trim()) return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return null;

  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function buildRawQrPayload(content: QrContent): QrPayloadResult {
  switch (content.type) {
    case "url":
      return urlPayload(content.fields.url);

    case "text": {
      const { text } = content.fields;

      if (!text.trim()) {
        return failure("text", "Enter some text.");
      }

      return success(text);
    }

    case "links":
    case "social": {
      const { publicUrl, links } = content.fields;

      if (publicUrl.trim()) {
        return publicUrlPayload(publicUrl, "publicUrl");
      }

      if (links.length === 1 && links[0]?.url.trim()) {
        return publicUrlPayload(links[0].url, "links");
      }

      return failure("publicUrl", "Multiple clickable links require a public landing-page URL.");
    }

    case "vcard":
      return buildContact(content.fields);

    case "business": {
      const fields = content.fields;

      if (fields.publicUrl.trim()) {
        return publicUrlPayload(fields.publicUrl, "publicUrl");
      }

      return buildContact(fields, fields.description);
    }

    case "phone": {
      const phone = normalizePhone(content.fields.phone, content.fields.phoneCountry);

      return phone ? success(`tel:${phone}`) : failure("phone", "Enter a valid phone number.");
    }

    case "email": {
      const { email, subject, message } = content.fields;
      const recipient = email.trim();

      if (!emailSchema.safeParse(recipient).success) {
        return failure("email", "Enter a valid email address.");
      }

      const params: string[] = [];

      if (subject) {
        params.push(`subject=${encodeURIComponent(subject)}`);
      }

      if (message) {
        params.push(`body=${encodeURIComponent(message)}`);
      }

      const query = params.length ? `?${params.join("&")}` : "";

      return success(`mailto:${encodeURIComponent(recipient).replace(/%40/g, "@")}${query}`);
    }

    case "sms": {
      const { phone: input, message } = content.fields;
      const phone = normalizePhone(input, content.fields.phoneCountry);

      if (!phone) {
        return failure("phone", "Enter a valid phone number.");
      }

      return success(`SMSTO:${phone}:${message}`);
    }

    case "whatsapp": {
      const { phone: input, message } = content.fields;
      const phone = normalizePhone(input, content.fields.phoneCountry);

      if (!phone || !/^\+[1-9]\d{6,14}$/.test(phone)) {
        return failure("phone", "Enter a phone number with country code, such as +919876543210.");
      }

      const query = message ? `?text=${encodeURIComponent(message)}` : "";

      return success(`https://wa.me/${phone.slice(1)}${query}`);
    }

    case "facebook":
    case "instagram": {
      const result = urlPayload(content.fields.url);

      if (!result.ok) return result;

      const host = new URL(result.payload).hostname;
      const domains =
        content.type === "facebook" ? ["facebook.com", "fb.com", "fb.me"] : ["instagram.com"];

      const valid = domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

      return valid ? result : failure("url", `Enter a valid ${content.type} URL.`);
    }

    case "video":
    case "images":
    case "mp3":
    case "pdf":
    case "menu":
    case "review":
    case "forms":
    case "apps":
      return publicUrlPayload(content.fields.url);

    case "coupon": {
      const fields = content.fields;

      if (fields.url.trim()) {
        return publicUrlPayload(fields.url);
      }

      if (!fields.title.trim()) {
        return failure("title", "Enter a coupon title.");
      }

      if (!fields.code.trim()) {
        return failure("code", "Enter a coupon code.");
      }

      const lines = [fields.title.trim(), `Coupon code: ${fields.code.trim()}`];

      if (fields.description.trim()) {
        lines.push(fields.description.trim());
      }

      if (fields.expiresAt.trim()) {
        lines.push(`Expires: ${fields.expiresAt.trim()}`);
      }

      return success(lines.join("\n"), [
        "This QR contains coupon text, not a hosted redemption page.",
      ]);
    }

    case "wifi": {
      const { ssid, password, encryption, hidden } = content.fields;

      if (!ssid.trim()) {
        return failure("ssid", "Enter the WiFi network name.");
      }

      if (encryption !== "nopass" && !password.length) {
        return failure("password", "Enter the WiFi password.");
      }

      const pass = encryption === "nopass" ? "" : escapeWifi(password);

      return success(
        `WIFI:T:${encryption};S:${escapeWifi(ssid)};P:${pass};H:${hidden ? "true" : "false"};;`,
      );
    }

    case "location": {
      const { latitude, longitude } = content.fields;

      const lat = Number(latitude);
      const lng = Number(longitude);

      if (!latitude.trim() || !Number.isFinite(lat) || lat < -90 || lat > 90) {
        return failure("latitude", "Latitude must be between -90 and 90.");
      }

      if (!longitude.trim() || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        return failure("longitude", "Longitude must be between -180 and 180.");
      }

      return success(`geo:${lat},${lng}`);
    }

    case "event": {
      const fields = content.fields;

      if (!fields.title.trim()) {
        return failure("title", "Enter an event title.");
      }

      const start = calendarDate(fields.startsAt);
      const end = calendarDate(fields.endsAt);

      if (!start) {
        return failure("startsAt", "Enter a valid start date.");
      }

      if (!end) {
        return failure("endsAt", "Enter a valid end date.");
      }

      if (end <= start) {
        return failure("endsAt", "The event must end after it starts.");
      }

      const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Marvedge//QR Generator//EN",
        "BEGIN:VEVENT",
        `UID:${crypto.randomUUID()}@marvedge.com`,
        `DTSTAMP:${calendarDate(new Date().toISOString())}`,
        `SUMMARY:${escapeCalendar(fields.title.trim())}`,
        `DTSTART:${start}`,
        `DTEND:${end}`,
      ];

      if (fields.description.trim()) {
        lines.push(`DESCRIPTION:${escapeCalendar(fields.description)}`);
      }

      if (fields.location.trim()) {
        lines.push(`LOCATION:${escapeCalendar(fields.location)}`);
      }

      if (fields.url.trim()) {
        const url = normalizeUrl(fields.url);

        if (!url) {
          return failure("url", "Enter a valid event URL.");
        }

        lines.push(`URL:${url}`);
      }

      lines.push("END:VEVENT", "END:VCALENDAR");

      return success(lines.join("\r\n"));
    }

    default: {
      const exhaustive: never = content;
      void exhaustive;

      return failure("type", "Unsupported QR category.");
    }
  }
}

/**
 * Builds an advanced QR payload and validates its capacity
 * using the official Marvedge QR validation utility.
 */
export function buildQrPayload(
  content: QrContent,
  level: QrErrorCorrectionLevel = "M",
): QrPayloadResult {
  try {
    const result = buildRawQrPayload(content);

    if (!result.ok) {
      return result;
    }

    const capacityError = validateQrCapacity(
      result.payload,
      level,
    );

    if (capacityError) {
      return failure("capacity", capacityError);
    }

    return result;
  } catch {
    return failure(
      "content",
      "Unable to encode this QR content. Check the entered values.",
    );
  }
}
