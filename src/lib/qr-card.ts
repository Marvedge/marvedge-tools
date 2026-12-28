/**
 * Branded single QR card export helpers (PNG & SVG) for Marvedge QR Code Generator.
 * Preserves quiet zones, hides Wi-Fi passwords, and keeps branding subtle at bottom-right.
 */

import {
  DEFAULT_PHONE_COUNTRY,
  validateAndFormatPhone,
  type CountryCode,
} from "./qr-phone";

export type QrPayloadType = "url" | "text" | "wifi" | "email" | "phone" | "vcard";

export interface QrCardMetaInput {
  type: QrPayloadType;
  text: string;
  ssid: string;
  mailTo: string;
  mailSub: string;
  phone: string;
  phoneCountry?: CountryCode;
  vName: string;
  vOrg: string;
  vTel: string;
  vMail: string;
  vUrl?: string;
}

export interface QrCardDetails {
  heading: string;
  label: string;
  detail: string;
}

export function getQrCardDetails(input: QrCardMetaInput): QrCardDetails {
  const heading = "Scan to connect";
  switch (input.type) {
    case "url":
      return { heading, label: "Website", detail: input.text.trim() || "Website link" };
    case "text":
      return { heading, label: "Text", detail: input.text.trim() || "Text message" };
    case "wifi":
      return {
        heading,
        label: "Wi-Fi",
        detail: input.ssid.trim() ? `Network: ${input.ssid.trim()}` : "Wi-Fi Network",
      };
    case "email": {
      const to = input.mailTo.trim();
      const sub = input.mailSub.trim();
      const detail = to && sub ? `${to} — ${sub}` : to || sub || "Email message";
      return { heading, label: "Email", detail };
    }
    case "phone": {
      const trimmed = input.phone.trim();
      if (!trimmed) {
        return { heading, label: "Phone", detail: "Phone number" };
      }
      const checked = validateAndFormatPhone(
        trimmed,
        input.phoneCountry ?? DEFAULT_PHONE_COUNTRY,
        { required: false },
      );
      return {
        heading,
        label: "Phone",
        detail: checked.valid && checked.formattedInternational ? checked.formattedInternational : "Invalid phone number",
      };
    }
    case "vcard": {
      const telRaw = input.vTel.trim();
      const telChecked = telRaw
        ? validateAndFormatPhone(telRaw, input.phoneCountry ?? DEFAULT_PHONE_COUNTRY, { required: false })
        : null;
      const safeTel = telChecked?.valid ? telChecked.formattedInternational ?? "" : "";
      const parts = [
        input.vName.trim(),
        input.vOrg.trim(),
        safeTel || input.vMail.trim(),
        (input.vUrl ?? "").trim(),
      ].filter(Boolean);
      return { heading, label: "Contact", detail: parts.join(" · ") || "Contact card" };
    }
  }
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = "";

  const pushWrappedToken = (token: string) => {
    let chunk = "";
    for (const ch of token) {
      const next = chunk + ch;
      if (ctx.measureText(next).width > maxWidth && chunk.length > 0) {
        lines.push(chunk);
        chunk = ch;
        if (lines.length >= maxLines) return;
      } else {
        chunk = next;
      }
    }
    if (lines.length < maxLines) {
      current = chunk;
    }
  };

  for (const word of words) {
    if (lines.length >= maxLines) break;
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      pushWrappedToken(word);
    } else {
      lines.push(current);
      current = "";
      if (lines.length < maxLines) {
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          pushWrappedToken(word);
        }
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  // If truncated at maxLines, add ellipsis cleanly on the last line
  const joinedLen = lines.join(" ").length;
  if (lines.length === maxLines && joinedLen < text.length) {
    let last = lines[maxLines - 1]!;
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last}…`;
  }

  return lines;
}

function wrapSvgLines(text: string, maxCharsPerLine: number, maxLines = 3): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (lines.length >= maxLines) break;
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else if (!current) {
      for (let i = 0; i < word.length && lines.length < maxLines; i += maxCharsPerLine) {
        const slice = word.slice(i, i + maxCharsPerLine);
        if (i + maxCharsPerLine < word.length) {
          lines.push(slice);
        } else {
          current = slice;
        }
      }
    } else {
      lines.push(current);
      current = word.length <= maxCharsPerLine ? word : "";
      if (!current) {
        for (let i = 0; i < word.length && lines.length < maxLines; i += maxCharsPerLine) {
          const slice = word.slice(i, i + maxCharsPerLine);
          if (i + maxCharsPerLine < word.length) {
            lines.push(slice);
          } else {
            current = slice;
          }
        }
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  if (lines.length === maxLines && lines.join("").length < text.replace(/\s+/g, "").length) {
    const last = lines[maxLines - 1]!;
    lines[maxLines - 1] =
      last.length >= maxCharsPerLine ? `${last.slice(0, maxCharsPerLine - 1)}…` : `${last}…`;
  }

  return lines;
}

export function exportBrandedQrPng(qrCanvas: HTMLCanvasElement, details: QrCardDetails): string {
  const qrDisplaySize = Math.max(360, Math.min(720, Math.round(qrCanvas.width / 2)));
  const ratio = qrCanvas.height / Math.max(1, qrCanvas.width);
  const qrDisplayH = Math.round(qrDisplaySize * ratio);
  const padX = 56;
  const cardW = qrDisplaySize + padX * 2;
  const maxTextW = cardW - padX * 1.25;

  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  let subtitleLines = [`${details.label}: ${details.detail}`];
  if (mctx) {
    mctx.font = "500 15px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
    subtitleLines = wrapCanvasLines(mctx, `${details.label}: ${details.detail}`, maxTextW, 3);
  }

  const lineHeight = 20;
  const headerH = 74 + subtitleLines.length * lineHeight;
  const footerH = 64;
  const cardH = headerH + qrDisplayH + footerH + 24;

  const out = document.createElement("canvas");
  out.width = cardW;
  out.height = cardH;
  const ctx = out.getContext("2d");
  if (!ctx) return qrCanvas.toDataURL("image/png");

  // Warm beige outer card background
  ctx.fillStyle = "#FAF7F0";
  ctx.fillRect(0, 0, cardW, cardH);

  // Subtle border
  ctx.strokeStyle = "#D6CCB5";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(1, 1, cardW - 2, cardH - 2, 24);
  ctx.stroke();

  // Top heading: "Scan to connect"
  ctx.fillStyle = "#000000";
  ctx.font = "700 28px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(details.heading, cardW / 2, 46);

  // Payload-specific wrapped subtitle
  ctx.fillStyle = "#4A4740";
  ctx.font = "500 15px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  subtitleLines.forEach((line, idx) => {
    ctx.fillText(line, cardW / 2, 74 + idx * lineHeight);
  });

  // Inner white QR container preserving quiet zone
  const boxPad = 14;
  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#D6CCB5";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(padX - boxPad, headerH, qrDisplaySize + boxPad * 2, qrDisplayH + boxPad * 2, 18);
  ctx.fill();
  ctx.stroke();

  ctx.drawImage(qrCanvas, padX, headerH + boxPad, qrDisplaySize, qrDisplayH);

  // Subtle bottom-right footer (never overlapping QR or quiet zone)
  const footerRight = cardW - 28;
  const footerBase = cardH - 20;
  ctx.textAlign = "right";
  ctx.fillStyle = "#4A4740";
  ctx.font = "500 12px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("Create your own QR code", footerRight, footerBase - 16);
  ctx.fillStyle = "#000000";
  ctx.font = "600 12px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("marvedge.com ↗", footerRight, footerBase);

  return out.toDataURL("image/png");
}

export function wrapBrandedQrSvg(rawQrSvg: string, details: QrCardDetails, qrSize: number): string {
  const displaySize = Math.max(320, Math.min(640, qrSize));
  const padX = 48;
  const cardW = displaySize + padX * 2;
  const maxChars = Math.max(26, Math.floor((cardW - padX) / 7.5));
  const subtitleLines = wrapSvgLines(`${details.label}: ${details.detail}`, maxChars, 3);
  const lineHeight = 18;
  const headerH = 68 + subtitleLines.length * lineHeight;
  const footerH = 58;
  const cardH = headerH + displaySize + footerH + 24;
  const cleanInnerSvg = rawQrSvg
    .replace(/<\?xml[^>]*\?>/i, "")
    .replace(/<!DOCTYPE[^>]*>/i, "")
    .replace(/<svg\b/, `<svg x="${padX}" y="${headerH + 12}" width="${displaySize}" height="${displaySize}"`);

  const tspans = subtitleLines
    .map((line, idx) => `<tspan x="${cardW / 2}" dy="${idx === 0 ? 0 : lineHeight}">${escapeXml(line)}</tspan>`)
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cardW} ${cardH}" width="${cardW}" height="${cardH}">
  <rect x="0" y="0" width="${cardW}" height="${cardH}" rx="22" fill="#FAF7F0" stroke="#D6CCB5" stroke-width="2" />
  <text x="${cardW / 2}" y="42" text-anchor="middle" font-family="Inter, -apple-system, sans-serif" font-size="24" font-weight="700" fill="#000000">${escapeXml(details.heading)}</text>
  <text x="${cardW / 2}" y="68" text-anchor="middle" font-family="Inter, -apple-system, sans-serif" font-size="14" font-weight="500" fill="#4A4740">${tspans}</text>
  <rect x="${padX - 12}" y="${headerH}" width="${displaySize + 24}" height="${displaySize + 24}" rx="16" fill="#FFFFFF" stroke="#D6CCB5" stroke-width="1.5" />
  ${cleanInnerSvg}
  <text x="${cardW - 24}" y="${cardH - 30}" text-anchor="end" font-family="Inter, -apple-system, sans-serif" font-size="11" font-weight="500" fill="#4A4740">Create your own QR code</text>
  <text x="${cardW - 24}" y="${cardH - 14}" text-anchor="end" font-family="Inter, -apple-system, sans-serif" font-size="11" font-weight="600" fill="#000000">marvedge.com ↗</text>
</svg>`;
}
