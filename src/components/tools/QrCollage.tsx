"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Plus, Trash2 } from "lucide-react";
import { drawQr, rr, type QrCorner, type QrShape } from "@/lib/qr-render";
import { validateQrCapacity, type QrErrorCorrectionLevel } from "@/lib/qr-payload";
import { Btn, Field, download, inputCls, rangeCls } from "./ui";

type Item = { id: string; value: string; caption: string; fg: string };
const SWATCHES = ["#000000", "#1e1b4b", "#537190", "#0f766e", "#b45309", "#be123c"];

/** Pure helper to validate collage items and compute renderable vs invalid items. */
export function validateCollageItems(
  items: Pick<Item, "id" | "value">[],
  level: QrErrorCorrectionLevel,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const it of items) {
    const trimmed = it.value.trim();
    if (!trimmed) {
      errors[it.id] = "Enter content for this QR item.";
      continue;
    }
    const capErr = validateQrCapacity(trimmed, level);
    if (capErr) {
      errors[it.id] = capErr;
    }
  }
  return errors;
}

/** Collage mode: several QR codes sharing the designed dot/corner style, laid out in a grid with printer-style borders. */
export function QrCollage({ value, fg, bg, shape, corner, logo, level = "Q" }: {
  value: string; fg: string; bg: string; shape: QrShape; corner: QrCorner; logo: HTMLImageElement | null; level?: QrErrorCorrectionLevel;
}) {
  const idSeqRef = useRef(1);
  const makeId = () => `qr-item-${idSeqRef.current++}`;

  const [items, setItems] = useState<Item[]>(() => [
    { id: "qr-item-init-1", value, caption: "Website", fg },
    { id: "qr-item-init-2", value: "https://marvedge.com/blog", caption: "Blog", fg: "#0f766e" },
    { id: "qr-item-init-3", value: "mailto:hello@marvedge.com", caption: "Email us", fg: "#be123c" },
    { id: "qr-item-init-4", value: "tel:+10000000000", caption: "Call", fg: "#1e1b4b" },
  ]);
  const [cols, setCols] = useState(2);
  const [cell, setCell] = useState(320);
  const [gap, setGap] = useState(32);
  const [borderOn, setBorderOn] = useState(true);
  const [borderW, setBorderW] = useState(6);
  const [borderColor, setBorderColor] = useState("#000000");
  const [radius, setRadius] = useState(24);
  const [title, setTitle] = useState("Scan to connect");
  const [exportError, setExportError] = useState("");
  const ref = useRef<HTMLCanvasElement>(null);
  const tmpCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const effectiveLevel: QrErrorCorrectionLevel = logo ? "H" : level;
  const itemErrors = validateCollageItems(items, effectiveLevel);
  const invalidCount = Object.keys(itemErrors).length;

  const update = (id: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const n = Math.max(1, items.length);
    const cc = Math.min(cols, n);
    const rows = Math.ceil(n / cc);
    const pad = borderOn ? borderW + 14 : 10;
    const capH = 44;
    const boxW = cell + pad * 2;
    const boxH = boxW + capH;
    const outerPad = Math.max(24, gap);
    const top = title ? 104 : outerPad;
    const footerH = 54;
    c.width = cc * boxW + Math.max(0, cc - 1) * gap + outerPad * 2;
    c.height = top + rows * boxH + Math.max(0, rows - 1) * gap + footerH + 16;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#FAF7F0";
    ctx.fillRect(0, 0, c.width, c.height);

    if (title) {
      ctx.fillStyle = "#000000";
      ctx.font = "800 38px Inter, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(title, c.width / 2, 54, c.width - outerPad * 2);
      ctx.fillStyle = "#4A4740";
      ctx.font = "500 16px Inter, -apple-system, sans-serif";
      ctx.fillText("Scan any code below", c.width / 2, 82, c.width - outerPad * 2);
    }

    if (!tmpCanvasRef.current) {
      tmpCanvasRef.current = document.createElement("canvas");
    }
    const tmp = tmpCanvasRef.current;
    items.forEach((it, i) => {
      const x = outerPad + (i % cc) * (boxW + gap);
      const y = top + Math.floor(i / cc) * (boxH + gap);

      // Clean white QR card surface
      ctx.fillStyle = bg;
      rr(ctx, x, y, boxW, boxW, borderOn ? radius : 16);
      ctx.fill();

      if (borderOn) {
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = borderW;
        rr(ctx, x + borderW / 2, y + borderW / 2, boxW - borderW, boxW - borderW, radius);
        ctx.stroke();
      } else {
        ctx.strokeStyle = "#D6CCB5";
        ctx.lineWidth = 2;
        rr(ctx, x + 1, y + 1, boxW - 2, boxW - 2, 16);
        ctx.stroke();
      }

      if (it.value.trim() && !itemErrors[it.id]) {
        try {
          drawQr(tmp, it.value, { fg: it.fg, bg, size: cell, level: effectiveLevel, shape, corner, frame: "none", logo });
          ctx.drawImage(tmp, x + pad, y + pad, cell, cell);
        } catch { /* handled via itemErrors */ }
      }

      if (it.caption) {
        ctx.fillStyle = it.fg;
        ctx.font = "700 22px Inter, -apple-system, sans-serif";
        ctx.textAlign = "center";
        let label = it.caption;
        const maxCapW = boxW - 8;
        if (ctx.measureText(label).width > maxCapW) {
          while (label.length > 2 && ctx.measureText(`${label}…`).width > maxCapW) {
            label = label.slice(0, -1);
          }
          label = `${label}…`;
        }
        ctx.fillText(label, x + boxW / 2, y + boxW + 30);
      }
    });

    // Subtle bottom-right footer
    const fx = c.width - outerPad;
    const fy = c.height - 16;
    ctx.textAlign = "right";
    ctx.fillStyle = "#4A4740";
    ctx.font = "500 13px Inter, -apple-system, sans-serif";
    ctx.fillText("Create your own QR code", fx, fy - 17);
    ctx.fillStyle = "#000000";
    ctx.font = "600 13px Inter, -apple-system, sans-serif";
    ctx.fillText("marvedge.com ↗", fx, fy);
  }, [items, cols, cell, gap, borderOn, borderW, borderColor, radius, title, bg, fg, shape, corner, logo, effectiveLevel, itemErrors]);

  return (
    <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid min-w-0 content-start gap-6">
        <div className="grid gap-3">
          <span className="text-sm font-semibold tabular-nums text-[#000000]">Codes in the collage · {items.length}</span>
          {items.map((it) => (
            <div key={it.id} className="grid gap-1.5 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-3">
              <div className="grid items-center gap-2 sm:grid-cols-[1fr_140px_auto_auto]">
                <input className={inputCls.replace("bg-[#FAF7F0]", "bg-[#FFFFFF]")} value={it.value} onChange={(e) => update(it.id, { value: e.target.value })} placeholder="https://…" aria-label="QR content" />
                <input className={inputCls.replace("bg-[#FAF7F0]", "bg-[#FFFFFF]")} value={it.caption} onChange={(e) => update(it.id, { caption: e.target.value })} placeholder="Caption" aria-label="Caption" />
                <input type="color" value={it.fg} onChange={(e) => update(it.id, { fg: e.target.value })} aria-label="Code color" className="h-10 w-12 cursor-pointer rounded-lg border border-[#D6CCB5] bg-[#FFFFFF]" />
                <button
                  type="button"
                  onClick={() => setItems((xs) => xs.filter((x) => x.id !== it.id))}
                  disabled={items.length <= 1}
                  aria-label="Remove code"
                  className="grid h-10 w-10 cursor-pointer place-items-center rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] text-[#000000] transition-colors hover:border-[#000000]/40 hover:bg-[#E8DFCA]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:pointer-events-none disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              {itemErrors[it.id] && <p role="alert" className="text-xs text-red-700">{itemErrors[it.id]}</p>}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setItems((xs) => [...xs, { id: makeId(), value, caption: "", fg }])}
              disabled={items.length >= 24}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-2 text-xs font-semibold text-[#000000] transition-colors hover:border-[#000000]/40 hover:bg-[#FFFFFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />Add my designed code
            </button>
            <button
              type="button"
              onClick={() => setItems((xs) => [...xs, { id: makeId(), value: "", caption: "", fg }])}
              disabled={items.length >= 24}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-2 text-xs font-semibold text-[#000000] transition-colors hover:border-[#000000]/40 hover:bg-[#FFFFFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />Add blank
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={`Columns · ${cols}`}><input type="range" min={1} max={6} value={cols} onChange={(e) => setCols(+e.target.value)} className={rangeCls} /></Field>
          <Field label={`Code size · ${cell}px`}><input type="range" min={160} max={600} step={20} value={cell} onChange={(e) => setCell(+e.target.value)} className={rangeCls} /></Field>
          <Field label={`Gap · ${gap}px`}><input type="range" min={0} max={80} step={4} value={gap} onChange={(e) => setGap(+e.target.value)} className={rangeCls} /></Field>
        </div>

        <div className="grid gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#000000]">
            <input type="checkbox" checked={borderOn} onChange={(e) => setBorderOn(e.target.checked)} className="accent-[#000000]" /> Border around each code
          </label>
          {borderOn && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`Thickness · ${borderW}px`}><input type="range" min={2} max={20} value={borderW} onChange={(e) => setBorderW(+e.target.value)} className={rangeCls} /></Field>
              <Field label={`Corner radius · ${radius}px`}><input type="range" min={0} max={60} value={radius} onChange={(e) => setRadius(+e.target.value)} className={rangeCls} /></Field>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[#4A4740]">Border color:</span>
                {SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Border color ${c}`}
                    aria-pressed={borderColor === c}
                    onClick={() => setBorderColor(c)}
                    className={`h-7 w-7 cursor-pointer rounded-full border-2 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${
                      borderColor === c ? "scale-110 border-[#000000] ring-2 ring-[#7895B2]/50" : "border-[#D6CCB5] hover:scale-105"
                    }`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>
          )}
          <Field label="Collage title (optional)"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        </div>
      </div>

      <div className="grid min-w-0 content-start justify-items-center gap-4 rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-6">
        <h3 className="font-serif text-xl font-normal tracking-tight text-[#000000]">Collage preview</h3>
        <canvas ref={ref} className="h-auto max-w-full rounded-lg border border-[#D6CCB5] shadow-sm" />
        <p className="text-center text-xs text-[#4A4740]">Uses the dot and corner style from the Design tab.</p>
        <Btn
          onClick={() => {
            if (!ref.current) return;
            setExportError("");
            try {
              download(ref.current.toDataURL("image/png"), "qr-collage.png");
            } catch {
              setExportError("Could not export collage PNG. Please try again.");
            }
          }}
        >
          <Download className="h-4 w-4" aria-hidden="true" />Download collage PNG
        </Btn>
        {invalidCount > 0 && <p role="alert" className="text-center text-xs text-red-700">{invalidCount} item{invalidCount > 1 ? "s" : ""} need valid content before rendering.</p>}
        {exportError && <p role="alert" className="text-center text-xs text-red-700">{exportError}</p>}
      </div>
    </div>
  );
}
