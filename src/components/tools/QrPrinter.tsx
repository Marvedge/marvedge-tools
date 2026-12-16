"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { AlertTriangle, Maximize2, Printer } from "lucide-react";
import { trackQrEvent } from "@/lib/analytics";
import { drawQr, type QrCorner, type QrShape } from "@/lib/qr-render";
import { Btn, Field, inputCls, rangeCls } from "./ui";

const MM = 96 / 25.4; // css px per mm
const PRINT_HEADER_MM = 8;
const PRINT_FOOTER_MM = 7;

const PAPERS = [
  { id: "a4", label: "A4", w: 210, h: 297 },
  { id: "a5", label: "A5", w: 148, h: 210 },
  { id: "a6", label: "A6", w: 105, h: 148 },
  { id: "letter", label: "Letter", w: 215.9, h: 279.4 },
] as const;
type PaperId = (typeof PAPERS)[number]["id"];

const SWATCHES = ["#000000", "#1e1b4b", "#537190", "#0f766e", "#b45309", "#be123c"];

export interface PrintFitMetrics {
  paperW: number;
  paperH: number;
  availW: number;
  availH: number;
  itemW: number;
  itemH: number;
  totalGridW: number;
  totalGridH: number;
  fitsW: boolean;
  fitsH: boolean;
  fits: boolean;
  minSafeQrMm: number;
  maxFittingQrMm: number;
  canShrinkToFit: boolean;
}

export function computePrintFitMetrics(params: {
  paperW: number;
  paperH: number;
  margin: number;
  qrMm: number;
  borderOn: boolean;
  borderMm: number;
  caption: string;
  cols: number;
  rows: number;
  gap: number;
  moduleCount: number;
}): PrintFitMetrics {
  const { paperW, paperH, margin, qrMm, borderOn, borderMm, caption, cols, rows, gap, moduleCount } =
    params;
  const availW = Math.max(0, paperW - margin * 2);
  const availH = Math.max(0, paperH - margin * 2 - PRINT_HEADER_MM - PRINT_FOOTER_MM);
  const borderPad = borderOn ? borderMm * 2 + 3 : 0;
  const captionH = caption.trim() ? 7 : 0;
  const itemW = qrMm + borderPad;
  const itemH = itemW + captionH;
  const totalGridW = cols * itemW + Math.max(0, cols - 1) * gap;
  const totalGridH = rows * itemH + Math.max(0, rows - 1) * gap;
  const fitsW = totalGridW <= availW + 0.01;
  const fitsH = totalGridH <= availH + 0.01;
  const fits = fitsW && fitsH;

  // Density-aware minimum safe QR size (~0.45mm per module, minimum 15mm)
  const minSafeQrMm = Math.max(15, Math.ceil(Math.max(21, moduleCount) * 0.45));
  const maxQrFromW = (availW - Math.max(0, cols - 1) * gap) / cols - borderPad;
  const maxQrFromH = (availH - Math.max(0, rows - 1) * gap) / rows - borderPad - captionH;
  const maxFittingQrMm = Math.floor(Math.min(120, maxQrFromW, maxQrFromH));
  const canShrinkToFit = maxFittingQrMm >= minSafeQrMm;

  return {
    paperW,
    paperH,
    availW,
    availH,
    itemW,
    itemH,
    totalGridW,
    totalGridH,
    fitsW,
    fitsH,
    fits,
    minSafeQrMm,
    maxFittingQrMm,
    canShrinkToFit,
  };
}

export interface PrintFitSuggestion {
  id: string;
  label: string;
  detail: string;
  action:
    | { type: "rows"; rows: number }
    | { type: "cols"; cols: number }
    | { type: "paper"; paper: PaperId; landscape: boolean };
}

export function computePrintSuggestions(params: {
  paper: PaperId;
  landscape: boolean;
  margin: number;
  qrMm: number;
  borderOn: boolean;
  borderMm: number;
  caption: string;
  cols: number;
  rows: number;
  gap: number;
  moduleCount: number;
}): PrintFitSuggestion[] {
  const suggestions: PrintFitSuggestion[] = [];
  const { paper, landscape, margin, qrMm, borderOn, borderMm, caption, cols, rows, gap, moduleCount } = params;

  // 1. Reduce rows
  for (let r = rows - 1; r >= 1; r--) {
    const pObj = PAPERS.find((x) => x.id === paper)!;
    const pW = landscape ? pObj.h : pObj.w;
    const pH = landscape ? pObj.w : pObj.h;
    if (
      computePrintFitMetrics({ paperW: pW, paperH: pH, margin, qrMm, borderOn, borderMm, caption, cols, rows: r, gap, moduleCount }).fits
    ) {
      suggestions.push({
        id: `rows-${r}`,
        label: `Reduce rows to ${r}`,
        detail: `${cols * r} QR code${cols * r > 1 ? "s" : ""} per sheet`,
        action: { type: "rows", rows: r },
      });
      break;
    }
  }

  // 2. Reduce columns
  for (let c = cols - 1; c >= 1; c--) {
    const pObj = PAPERS.find((x) => x.id === paper)!;
    const pW = landscape ? pObj.h : pObj.w;
    const pH = landscape ? pObj.w : pObj.h;
    if (
      computePrintFitMetrics({ paperW: pW, paperH: pH, margin, qrMm, borderOn, borderMm, caption, cols: c, rows, gap, moduleCount }).fits
    ) {
      suggestions.push({
        id: `cols-${c}`,
        label: `Reduce columns to ${c}`,
        detail: `${c * rows} QR code${c * rows > 1 ? "s" : ""} per sheet`,
        action: { type: "cols", cols: c },
      });
      break;
    }
  }

  // 3. Switch paper size / orientation
  for (const candPaper of PAPERS) {
    for (const candLand of [false, true]) {
      if (candPaper.id === paper && candLand === landscape) continue;
      const pW = candLand ? candPaper.h : candPaper.w;
      const pH = candLand ? candPaper.w : candPaper.h;
      if (
        computePrintFitMetrics({ paperW: pW, paperH: pH, margin, qrMm, borderOn, borderMm, caption, cols, rows, gap, moduleCount }).fits
      ) {
        suggestions.push({
          id: `paper-${candPaper.id}-${candLand ? "land" : "port"}`,
          label: `Switch to ${candPaper.label} ${candLand ? "Landscape" : "Portrait"}`,
          detail: `Keeps all ${cols * rows} codes at ${qrMm} mm`,
          action: { type: "paper", paper: candPaper.id, landscape: candLand },
        });
        return suggestions;
      }
    }
  }

  return suggestions;
}

type SheetProps = {
  png: string | null; paperW: number; paperH: number; margin: number;
  qrMm: number; borderOn: boolean; borderMm: number; borderColor: string; radiusMm: number;
  caption: string; fg: string; cols: number; rows: number; gap: number;
};

function Sheet(p: SheetProps) {
  const borderPad = p.borderOn ? p.borderMm * 2 + 3 : 0;
  const itemW = p.qrMm + borderPad;
  const itemH = itemW + (p.caption.trim() ? 7 : 0);
  return (
    <div
      className="qr-print-sheet flex flex-col justify-between overflow-hidden bg-white"
      style={{
        width: `${p.paperW}mm`,
        height: `${p.paperH}mm`,
        padding: `${p.margin}mm`,
        boxSizing: "border-box",
      }}
    >
      <div className="text-center font-bold text-[#000000]" style={{ fontSize: "3.4mm", lineHeight: 1.2, height: `${PRINT_HEADER_MM}mm` }}>
        Scan to connect
      </div>
      <div
        className="grid flex-1"
        style={{
          gridTemplateColumns: `repeat(${p.cols}, ${itemW}mm)`,
          gap: `${p.gap}mm`,
          justifyContent: "center",
          alignContent: "center",
        }}
      >
        {Array.from({ length: p.cols * p.rows }).map((_, i) => (
          <div
            key={i}
            className="qr-print-item flex flex-col items-center justify-center"
            style={{
              width: `${itemW}mm`,
              height: `${itemH}mm`,
              breakInside: "avoid",
              pageBreakInside: "avoid",
            }}
          >
            <div
              style={{
                border: p.borderOn ? `${p.borderMm}mm solid ${p.borderColor}` : undefined,
                borderRadius: `${p.radiusMm}mm`,
                padding: p.borderOn ? "1.5mm" : 0,
                lineHeight: 0,
                backgroundColor: "#FFFFFF",
              }}
            >
              {p.png && <img src={p.png} alt="QR code" style={{ width: `${p.qrMm}mm`, height: `${p.qrMm}mm` }} />}
            </div>
            {p.caption.trim() && (
              <p
                className="w-full truncate text-center font-bold"
                style={{
                  color: p.fg,
                  fontSize: `${Math.max(2.2, p.qrMm * 0.09)}mm`,
                  marginTop: "1.2mm",
                  lineHeight: 1.2,
                }}
              >
                {p.caption}
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="flex items-end justify-between" style={{ height: `${PRINT_FOOTER_MM}mm`, lineHeight: 1.15 }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- Static brand logo for print sheet */}
        <img
          src="/marvedge-logo.png"
          alt="Marvedge"
          style={{ height: "3.8mm", width: "auto", objectFit: "contain" }}
        />
        <div className="flex flex-col items-end justify-end">
          <span style={{ fontSize: "2.2mm", color: "#4A4740" }}>Create your own QR code</span>
          <span style={{ fontSize: "2.3mm", fontWeight: 600, color: "#000000" }}>marvedge.com ↗</span>
        </div>
      </div>
    </div>
  );
}

/** Print-layout section for the QR Generator — reuses the designed code (content,
 *  shape, corners, colors, logo) and adds paper, border and copies-per-sheet settings. */
export function QrPrintLayout({ value, fg, bg, shape, corner, logo, level }: {
  value: string;
  fg: string;
  bg: string;
  shape: QrShape;
  corner: QrCorner;
  logo: HTMLImageElement | null;
  level: "L" | "M" | "Q" | "H";
}) {
  const [paper, setPaper] = useState<PaperId>("a4");
  const [landscape, setLandscape] = useState(false);
  const [margin, setMargin] = useState(10);
  const [qrMm, setQrMm] = useState(35);
  const [borderOn, setBorderOn] = useState(true);
  const [borderMm, setBorderMm] = useState(1);
  const [borderColor, setBorderColor] = useState("#000000");
  const [radiusMm, setRadiusMm] = useState(3);
  const [caption, setCaption] = useState("Scan me");
  const [cols, setCols] = useState(3);
  const [rows, setRows] = useState(4);
  const [gap, setGap] = useState(6);
  const [fitNote, setFitNote] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [png, setPng] = useState<string | null>(null);
  const [moduleCount, setModuleCount] = useState(25);
  const [mounted, setMounted] = useState(false);
  const previewHostRef = useRef<HTMLDivElement>(null);
  const [previewBoxW, setPreviewBoxW] = useState(340);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const el = previewHostRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setPreviewBoxW(w);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !value.trim()) { setPng(null); return; }
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: logo ? "H" : level });
      setModuleCount(qr.modules.size);
      drawQr(c, value, {
        fg,
        bg,
        size: 800,
        level: logo ? "H" : level,
        shape,
        corner,
        frame: "none",
        logo,
      });
      setPng(c.toDataURL("image/png"));
    } catch { /* invalid content — keep last render */ }
  }, [value, fg, bg, shape, corner, logo, level]);

  const p = PAPERS.find((x) => x.id === paper)!;
  const paperW = landscape ? p.h : p.w;
  const paperH = landscape ? p.w : p.h;
  const metrics = computePrintFitMetrics({
    paperW,
    paperH,
    margin,
    qrMm,
    borderOn,
    borderMm,
    caption,
    cols,
    rows,
    gap,
    moduleCount,
  });
  const { fits, fitsW, fitsH, availW, availH, totalGridW, totalGridH, minSafeQrMm, maxFittingQrMm, canShrinkToFit } =
    metrics;

  const handleFitToPage = () => {
    if (!canShrinkToFit) return;
    const prev = qrMm;
    setQrMm(maxFittingQrMm);
    setFitNote(`Adjusted QR size from ${prev} mm to ${maxFittingQrMm} mm to fit ${p.label} ${landscape ? "landscape" : "portrait"}.`);
  };

  const sheetProps: SheetProps = { png, paperW, paperH, margin, qrMm, borderOn, borderMm, borderColor, radiusMm, caption, fg, cols, rows, gap };
  const maxPreviewW = Math.max(180, Math.min(340, previewBoxW));
  const previewScale = Math.min(1, maxPreviewW / (paperW * MM));

  const chip = (on: boolean) =>
    `cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${
      on
        ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
        : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2] hover:bg-[#FFFFFF] hover:text-[#000000]"
    }`;

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
      <canvas ref={canvasRef} className="hidden" aria-hidden />

      <div className="grid content-start gap-6">
        <div className="grid gap-3">
          <span className="text-sm font-semibold text-[#000000]">Paper</span>
          <div className="flex flex-wrap gap-1.5">
            {PAPERS.map((x) => (
              <button key={x.id} type="button" aria-pressed={paper === x.id} onClick={() => setPaper(x.id)} className={chip(paper === x.id)}>
                {x.label} · {x.w}×{x.h} mm
              </button>
            ))}
            <button type="button" aria-pressed={landscape} onClick={() => setLandscape((v) => !v)} className={chip(landscape)}>
              {landscape ? "Landscape" : "Portrait"}
            </button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`QR size · ${qrMm} mm`} hint="25–30 mm scans well at arm's length; go bigger for posters.">
              <input type="range" min={15} max={120} step={1} value={qrMm} onChange={(e) => setQrMm(+e.target.value)} className={rangeCls} />
            </Field>
            <Field label={`Page margin · ${margin} mm`}>
              <input type="range" min={0} max={30} step={1} value={margin} onChange={(e) => setMargin(+e.target.value)} className={rangeCls} />
            </Field>
          </div>
        </div>

        <div className="grid gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#000000]">
            <input type="checkbox" checked={borderOn} onChange={(e) => setBorderOn(e.target.checked)} className="accent-[#000000]" /> Border around each code
          </label>
          {borderOn && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`Thickness · ${borderMm} mm`}><input type="range" min={0.5} max={5} step={0.5} value={borderMm} onChange={(e) => setBorderMm(+e.target.value)} className={rangeCls} /></Field>
              <Field label={`Corner radius · ${radiusMm} mm`}><input type="range" min={0} max={10} step={1} value={radiusMm} onChange={(e) => setRadiusMm(+e.target.value)} className={rangeCls} /></Field>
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
                <input type="color" value={borderColor} onChange={(e) => setBorderColor(e.target.value)} aria-label="Custom border color" className="h-7 w-10 cursor-pointer rounded-lg border border-[#D6CCB5]" />
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-3">
          <span className="text-sm font-semibold text-[#000000]">Copies per sheet</span>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={`Columns · ${cols}`}><input type="range" min={1} max={6} value={cols} onChange={(e) => setCols(+e.target.value)} className={rangeCls} /></Field>
            <Field label={`Rows · ${rows}`}><input type="range" min={1} max={8} value={rows} onChange={(e) => setRows(+e.target.value)} className={rangeCls} /></Field>
            <Field label={`Gap · ${gap} mm`}><input type="range" min={0} max={20} value={gap} onChange={(e) => setGap(+e.target.value)} className={rangeCls} /></Field>
          </div>
          <Field label="Caption under each code (optional)">
            <input className={inputCls} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Scan me" />
          </Field>
        </div>
      </div>

      {/* preview + print */}
      <div className="grid min-w-0 content-start justify-items-center gap-4 overflow-hidden rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-6">
        <h3 className="font-serif text-xl font-normal tracking-tight text-[#000000]">Sheet preview</h3>
        <div ref={previewHostRef} className="flex w-full min-w-0 justify-center">
          <div
            className="max-w-full overflow-hidden rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] shadow-sm"
            style={{ width: paperW * MM * previewScale, height: paperH * MM * previewScale }}
          >
            <div style={{ transform: `scale(${previewScale})`, transformOrigin: "top left" }}>
              <Sheet {...sheetProps} />
            </div>
          </div>
        </div>
        <p className="text-center text-xs tabular-nums text-[#4A4740]">
          {p.label} {landscape ? "landscape" : "portrait"} · {cols * rows} code{cols * rows > 1 ? "s" : ""} · {qrMm} mm each
        </p>
        {!fits && (
          <div role="alert" className="grid w-full min-w-0 gap-2 break-words rounded-xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-3 text-xs font-medium text-[#9F2D18]">
            <div className="flex min-w-0 items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p>
                  This layout overflows { !fitsW && !fitsH ? "page width and height" : !fitsW ? "page width" : "page height" } (grid needs {Math.ceil(totalGridW)}×{Math.ceil(totalGridH)} mm, printable area is {Math.floor(availW)}×{Math.floor(availH)} mm).
                </p>
                {canShrinkToFit ? (
                  <p className="mt-1 text-[#4A4740]">
                    Max safe QR size for this layout: <strong className="text-[#000000]">{maxFittingQrMm} mm</strong> (min scannable: {minSafeQrMm} mm).
                  </p>
                ) : (
                  <p className="mt-1 text-[#4A4740]">
                    Cannot fit even at minimum scannable size ({minSafeQrMm} mm for this code — max available is {Math.max(0, maxFittingQrMm)} mm). Reduce columns/rows, lower gap or margins, or choose a larger paper size.
                  </p>
                )}
              </div>
            </div>
            {canShrinkToFit && (
              <button
                type="button"
                onClick={handleFitToPage}
                className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-full border border-[#000000] bg-[#000000] px-3 py-1.5 text-xs font-semibold text-[#FFFFFF] transition-colors hover:bg-[#1A1A1A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                Fit to page ({qrMm} mm → {maxFittingQrMm} mm)
              </button>
            )}
            {(() => {
              const suggestions = computePrintSuggestions({
                paper,
                landscape,
                margin,
                qrMm,
                borderOn,
                borderMm,
                caption,
                cols,
                rows,
                gap,
                moduleCount,
              });
              if (suggestions.length === 0) return null;
              return (
                <div className="mt-1 grid gap-1.5 border-t border-[#D95338]/20 pt-2">
                  <span className="text-[11px] font-semibold text-[#000000]">Suggested fixes</span>
                  {suggestions.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#FFFFFF]/80 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-[#000000]">{s.label}</span>
                        <span className="ml-1.5 text-[#4A4740]">· {s.detail}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (s.action.type === "rows") setRows(s.action.rows);
                          else if (s.action.type === "cols") setCols(s.action.cols);
                          else {
                            setPaper(s.action.paper);
                            setLandscape(s.action.landscape);
                          }
                        }}
                        className="shrink-0 cursor-pointer rounded-full bg-[#000000] px-2.5 py-1 text-[11px] font-semibold text-[#FFFFFF] hover:bg-[#1A1A1A]"
                      >
                        Apply
                      </button>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        )}
        {fitNote && fits && (
          <p className="rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-2 text-center text-xs font-medium text-[#000000]">
            {fitNote}
          </p>
        )}
        <Btn
          onClick={() => {
            trackQrEvent("qr_print_requested", { mode: "print" });
            window.print();
          }}
          disabled={!png || !fits}
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          Print this sheet
        </Btn>
        <p className="text-center text-xs text-[#4A4740]">In the print dialog choose “Actual size / 100%” so the millimetre sizes stay exact.</p>
      </div>

      {mounted && createPortal(
        <div className="qr-print-portal hidden print:block">
          <style>{`
            .qr-print-portal { display: none; }
            @media print {
              @page { size: ${p.id === "letter" ? "letter" : p.id} ${landscape ? "landscape" : "portrait"}; margin: 0; }
              html, body {
                margin: 0 !important;
                padding: 0 !important;
                background: #ffffff !important;
                min-height: 0 !important;
                height: auto !important;
                display: block !important;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
              }
              body > *:not(.qr-print-portal) { display: none !important; }
              .qr-print-portal {
                display: block !important;
                margin: 0 !important;
                padding: 0 !important;
                width: ${paperW}mm !important;
                height: ${paperH - 0.5}mm !important;
                overflow: hidden !important;
              }
              .qr-print-sheet {
                width: ${paperW}mm !important;
                height: ${paperH - 0.5}mm !important;
                break-inside: avoid;
                page-break-inside: avoid;
              }
            }
          `}</style>
          <Sheet {...sheetProps} />
        </div>,
        document.body,
      )}
    </div>
  );
}
