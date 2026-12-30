"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { AlertTriangle, Check, Download, LayoutGrid, Maximize2, Printer, Upload, X } from "lucide-react";
import { trackQrEvent } from "@/lib/analytics";

import {
  cornerRadii,
  drawModule,
  drawQr,


  type QrCorner,
  type QrFrame,
  type QrShape,
} from "@/lib/qr-advanced-render";
import { validateQrContrast, type QrRenderOptions } from "@/lib/qr-advanced-render";

import { QrCollage } from "./QrCollage";
import {
  exportQrWithPresentation,
  getQrExportFilename,
  QR_EXPORT_RESOLUTIONS,
} from "@/lib/qr-export";
import { validateQrLogoFile } from "@/lib/qr-payload";
import { QR_CATEGORIES, createQrContent } from "@/lib/qr-config";
import { buildQrPayload } from "@/lib/qr-advanced-payload";
import {
  getAdvancedQrCardDetails,
  DEFAULT_QR_EXPORT_PRESENTATION,
  supportsQrExportTransparency,
  type QrExportPresentation,
} from "@/lib/qr-advanced-card";
import type { QrContent, QrType, QrExportFormat } from "@/lib/qr-types";
import { QrContentForm } from "./QrContentForm";


import {
  Btn,
  Field,
  Panel,
  download,
  inputCls,
  rangeCls,
} from "./ui";

/* ---------- QR Code Generator ---------- */
const QR_TYPES = QR_CATEGORIES.map(({ id, label, icon }) => ({
  id,
  label,
  Icon: icon,
}));

const QR_LEVELS = [
  { id: "L", label: "L · 7%", hint: "Smallest code" },
  { id: "M", label: "M · 15%", hint: "Everyday use" },
  { id: "Q", label: "Q · 25%", hint: "Print & posters" },
  { id: "H", label: "H · 30%", hint: "Withstands damage" },
] as const;
const QR_SWATCHES = ["#000000", "#1e1b4b", "#537190", "#0f766e", "#b45309", "#be123c"];

function StepHead({ n, title }: { n: number; title: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="grid h-7 w-7 place-items-center rounded-full bg-[#000000] text-xs font-bold tabular-nums text-[#FFFFFF]">{n}</span>
      <h3 className="font-serif text-xl font-normal tracking-tight text-[#000000]">{title}</h3>
    </div>
  );
}

type QrDesignTab = "frame" | "shape" | "logo" | "level";

const QR_SHAPES: { id: QrShape; label: string; hint: string }[] = [
  { id: "square", label: "Classic", hint: "Sharp square modules" },
  { id: "rounded", label: "Rounded", hint: "Soft corners" },
  { id: "dots", label: "Dots", hint: "Playful circles" },
  { id: "diamond", label: "Diamond", hint: "Sharp gems" },
  { id: "star", label: "Stars", hint: "Little sparkles" },
  { id: "classy", label: "Classy", hint: "Leaf-cut corners" },
  { id: "fluid", label: "Fluid", hint: "Blobs that join up" },
  { id: "bars", label: "Bars", hint: "Vertical stripes" },
];
const QR_CORNERS: { id: QrCorner; label: string }[] = [
  { id: "square", label: "Square" },
  { id: "rounded", label: "Rounded" },
  { id: "circle", label: "Circle" },
  { id: "leaf", label: "Leaf" },
];
const THUMB = [1, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 0, 0, 1, 0, 1, 1];
function ShapeThumb({ shape }: { shape: QrShape }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const ctx = c.getContext("2d")!; c.width = 100; c.height = 100;
    ctx.clearRect(0, 0, 100, 100); ctx.fillStyle = "#000000";
    for (let r = 0; r < 5; r++) for (let k = 0; k < 5; k++) if (THUMB[r * 5 + k])
      drawModule(ctx, shape, 4 + k * 18.4, 4 + r * 18.4, 18.4, (dr, dc) => r + dr < 5 && k + dc < 5 && !!THUMB[(r + dr) * 5 + k + dc]);
  }, [shape]);
  return <canvas ref={ref} className="mb-2 h-12 w-12" aria-hidden />;
}
function CornerThumb({ corner }: { corner: QrCorner }) {
  const r = (s: number) => { const v = cornerRadii(corner, s); return Array.isArray(v) ? v[0] : v; };
  const leaf = corner === "leaf";
  const style = (s: number) => leaf ? { borderRadius: `${r(s)}px 0 ${r(s)}px 0` } : { borderRadius: r(s) };
  return (
    <span className="mb-2 grid h-12 w-12 place-items-center bg-[#000000]" style={style(48)}>
      <span className="grid h-8 w-8 place-items-center bg-[#FFFFFF]" style={style(32)}>
        <span className="h-4 w-4 bg-[#000000]" style={style(16)} />
      </span>
    </span>
  );
}
const QR_FRAMES: { id: QrFrame; label: string }[] = [
  { id: "none", label: "No frame" },
  { id: "border", label: "Border" },
  { id: "banner", label: "Scan-me banner" },
  { id: "badge", label: "Badge ring" },
];

function FrameThumb({ id, fg }: { id: QrFrame; fg: string }) {
  const dots: [number, number][] = [[2, 2], [5, 2], [8, 2], [2, 5], [5, 5], [8, 5], [2, 8], [5, 8], [8, 8], [5, 11], [8, 11]];
  const qr = <g fill={fg} opacity={0.85}>{dots.map(([x, y], i) => <rect key={i} x={x * 2.4} y={y * 2.4} width={2} height={2} rx={0.5} />)}</g>;
  return (
    <svg viewBox="0 0 28 34" className="h-14 w-full" aria-hidden>
      {id === "none" && <g><circle cx="14" cy="15" r="9" fill="none" stroke="#4A4740" strokeWidth="2" /><line x1="7" y1="22" x2="21" y2="8" stroke="#4A4740" strokeWidth="2" /></g>}
      {id === "border" && <g><rect x="4" y="4" width="20" height="26" rx="4" fill="none" stroke={fg} strokeWidth="2" /><g transform="translate(4.5 7)">{qr}</g></g>}
      {id === "banner" && <g><rect x="4" y="3" width="20" height="28" rx="4" fill="none" stroke="#D6CCB5" strokeWidth="1.4" /><g transform="translate(4.5 6)">{qr}</g><rect x="6" y="25" width="16" height="4.5" rx="2.2" fill={fg} /></g>}
      {id === "badge" && <g><circle cx="14" cy="17" r="12.5" fill="none" stroke={fg} strokeWidth="2" /><g transform="translate(4.5 9)">{qr}</g></g>}
    </svg>
  );
}


export function QrGenerator() {
  const [mode, setMode] = useState<"design" | "print" | "collage">("design");
  const [visitedModes, setVisitedModes] = useState({
    print: false,
    collage: false,
  });

  const switchMode = (next: "design" | "print" | "collage") => {
    if (next !== "design") {
      setVisitedModes((previous) =>
        previous[next]
          ? previous
          : { ...previous, [next]: true },
      );
    }

    setMode(next);
  };
  const [type, setType] = useState<QrType>("url");
  const [contents, setContents] = useState<Partial<Record<QrType, QrContent>>>(() => ({
    url: createQrContent("url"),
  }));

  const content = useMemo(
    () => contents[type] ?? createQrContent(type),
    [contents, type],
  );

  const updateContent = (next: QrContent) => {
    setContents((previous) => ({
      ...previous,
      [next.type]: next,
    }));
  };

  const [fg, setFg] = useState("#000000"); const [bg, setBg] = useState("#FFFFFF");
  const [size, setSize] = useState(512);
  const [level, setLevel] = useState<"L" | "M" | "Q" | "H">("M");
  const [designTab, setDesignTab] = useState<QrDesignTab>("frame");
  const [frame, setFrame] = useState<QrFrame>("none");
  const [shape, setShape] = useState<QrShape>("square");
  const [corner, setCorner] = useState<QrCorner>("square");
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [gradientMode, setGradientMode] = useState<"solid" | "linear" | "radial">("solid");
  const [gradientStart, setGradientStart] = useState("#000000");
  const [gradientEnd, setGradientEnd] = useState("#002147");
  const [gradientRotation, setGradientRotation] = useState(0);
  const [customEyeColors, setCustomEyeColors] = useState(false);
  const [outerEyeColor, setOuterEyeColor] = useState("#000000");
  const [innerEyeColor, setInnerEyeColor] = useState("#000000");
  const [transparent, setTransparent] = useState(false);
  const [margin, setMargin] = useState(4);
  const [logoScale, setLogoScale] = useState(0.18);
  const [renderError, setRenderError] = useState("");
  const [renderedKey, setRenderedKey] = useState("");

  const [logoError, setLogoError] = useState("");
  const [exportFormat, setExportFormat] = useState<QrExportFormat>("png");
  const [exportResolution, setExportResolution] = useState(1024);
  const [exportPresentation, setExportPresentation] =
    useState<QrExportPresentation>(DEFAULT_QR_EXPORT_PRESENTATION);
  const [exportQuality, setExportQuality] = useState(95);
  const [exportFilename, setExportFilename] = useState("qr-code");
  const [exportBusy, setExportBusy] = useState(false);
  const exportLockRef = useRef(false);
  const [exportSuccess, setExportSuccess] = useState<{
    filename: string;
    width: number;
    height: number;
    format: QrExportFormat;
    key: string;
  } | null>(null);
  const [exportError, setExportError] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const effectiveLevel = logo ? "H" : level;
  const payloadResult = useMemo(
    () => buildQrPayload(content, effectiveLevel),
    [content, effectiveLevel],
  );

  const value = payloadResult.ok ? payloadResult.payload : "";
  const qrError = payloadResult.ok
    ? ""
    : payloadResult.errors.map((error) => error.message).join(" ");

  const renderOptions = useMemo<QrRenderOptions>(() => ({
    fg,
    bg,
    size,
    level: effectiveLevel,
    shape,
    corner,
    frame,
    logo,
    gradient: gradientMode === "solid"
      ? undefined
      : {
          type: gradientMode,
          startColor: gradientStart,
          endColor: gradientEnd,
          rotation: gradientRotation,
        },
    outerEyeColor: customEyeColors ? outerEyeColor : undefined,
    innerEyeColor: customEyeColors ? innerEyeColor : undefined,
    transparent,
    margin,
    logoScale,
    pixelRatio: 2,
  }), [
    fg, bg, size, effectiveLevel, shape, corner, frame, logo,
    gradientMode, gradientStart, gradientEnd, gradientRotation,
    customEyeColors, outerEyeColor, innerEyeColor,
    transparent, margin, logoScale,
  ]);

  const contrastResult = useMemo(
    () => validateQrContrast(renderOptions),
    [renderOptions],
  );

  const previewKey = JSON.stringify([
    value,
    { ...renderOptions, logo: logo?.src ?? null },
  ]);

  const canDownload =
    !!value &&
    !qrError &&
    !renderError &&
    renderedKey === previewKey;

  const resetColors = () => {
    setFg("#000000");
    setBg("#FFFFFF");
    setGradientMode("solid");
    setGradientStart("#000000");
    setGradientEnd("#002147");
    setGradientRotation(0);
    setCustomEyeColors(false);
    setOuterEyeColor("#000000");
    setInnerEyeColor("#000000");
    setTransparent(false);
  };

  useEffect(() => {
    const c = canvasRef.current;

    setRenderedKey("");
    setRenderError("");

    if (!c) return;

    c.width = 1;
    c.height = 1;
    c.style.aspectRatio = "1 / 1";

    if (qrError || !value.trim()) {
      trackQrEvent("qr_generation_failed", {
        reason: "invalid_input",
      });
      return;
    }

    try {
      drawQr(c, value, renderOptions);
      setRenderedKey(previewKey);
    } catch {
      c.width = 1;
      c.height = 1;
      setRenderError(
        "Unable to generate this QR design. Try simpler settings.",
      );

      trackQrEvent("qr_generation_failed", {
        reason: "generation_error",
      });
    }
  }, [value, qrError, renderOptions, previewKey, mode]);

  const cardDetails = getAdvancedQrCardDetails(content);

  const exportSettingsKey = JSON.stringify([
    previewKey,
    exportFormat,
    exportResolution,
    exportPresentation,
    exportQuality,
    exportFilename,
  ]);

  const handleQrExport = async () => {
    if (!canDownload || exportLockRef.current) return;

    exportLockRef.current = true;
    setExportBusy(true);
    setExportError("");
    setExportSuccess(null);

    try {
      const result = await exportQrWithPresentation(
        value,
        content,
        renderOptions,
        exportFormat,
        {
          resolution: exportResolution,
          quality: exportQuality / 100,
          filename: exportFilename,
          presentation: exportPresentation,
        },
      );

      download(result.blob, result.filename);

      setExportSuccess({
        filename: result.filename,
        width: result.width,
        height: result.height,
        format: result.format,
        key: exportSettingsKey,
      });

      trackQrEvent("qr_downloaded", {
        format: result.format,
      });
    } catch {
      setExportError(
        `Could not export ${exportFormat.toUpperCase()}. Please try again or reduce the resolution.`,
      );
    } finally {
      exportLockRef.current = false;
      setExportBusy(false);
    }
  };

  return (
    <Panel>
      {/* type tabs */}
      <div className="flex flex-wrap gap-2">
        {QR_TYPES.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={type === id}
            onClick={() => {
              setType(id);
              trackQrEvent("qr_type_selected", { type: id });
            }}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${type === id
              ? "border-[#000000] bg-[#E8DFCA]/60 text-[#000000]"
              : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2] hover:bg-[#FFFFFF] hover:text-[#000000]"
              }`}
          >
            <span className={`grid h-7 w-7 place-items-center rounded-lg ${type === id ? "bg-[#000000] text-[#FFFFFF]" : "border border-[#D6CCB5] bg-[#FFFFFF] text-[#000000]"}`}>
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            {label}
          </button>
        ))}
      </div>

      {/* design vs print mode */}
      <div className="flex w-fit flex-wrap gap-1 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-1">
        {([["design", "Design & download", Download], ["print", "Print a sheet", Printer], ["collage", "QR collage", LayoutGrid]] as const).map(([m, label, Icon]) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => {
              switchMode(m);
              trackQrEvent("qr_mode_selected", { mode: m });
            }}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${mode === m
              ? "bg-[#000000] text-[#FFFFFF] shadow-xs"
              : "text-[#4A4740] hover:text-[#000000]"
              }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />{label}
          </button>
        ))}
      </div>

      {visitedModes.print && (
        <div hidden={mode !== "print"}>
          <QrPrintLayout
            value={value}
            fg={fg}
            bg={bg}
            shape={shape}
            corner={corner}
            logo={logo}
            level={effectiveLevel}
            renderOptions={renderOptions}
            active={mode === "print"}
          />
        </div>
      )}

      {visitedModes.collage && (
        <div hidden={mode !== "collage"}>
          <QrCollage
            value={value}
            fg={fg}
            bg={bg}
            shape={shape}
            corner={corner}
            logo={logo}
            level={effectiveLevel}
            renderOptions={renderOptions}
            active={mode === "collage"}
          />
        </div>
      )}

      {mode === "design" && (
        <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="grid min-w-0 content-start gap-7">
            {/* step 1: content */}
            <div className="grid gap-3">
              <StepHead n={1} title="Complete the content" />
              <QrContentForm
                content={content}
                onChange={updateContent}
                errors={payloadResult.ok ? [] : payloadResult.errors}
                warnings={payloadResult.ok ? payloadResult.warnings : []}
              />
            </div>

            {/* step 2: design */}
            <div className="grid gap-4">
              <StepHead n={2} title="Design your QR" />
              <div className="flex w-fit flex-wrap gap-1 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-1">
                {(["frame", "shape", "logo", "level"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={designTab === t}
                    onClick={() => setDesignTab(t)}
                    className={`cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${designTab === t
                      ? "bg-[#000000] text-[#FFFFFF] shadow-xs"
                      : "text-[#4A4740] hover:text-[#000000]"
                      }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {designTab === "frame" && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {QR_FRAMES.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={frame === f.id}
                      onClick={() => setFrame(f.id)}
                      className={`grid cursor-pointer justify-items-center gap-1 rounded-2xl border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${frame === f.id
                        ? "border-[#000000] bg-[#E8DFCA]/60"
                        : "border-[#D6CCB5] bg-[#FAF7F0] hover:border-[#7895B2] hover:bg-[#FFFFFF]"
                        }`}
                    >
                      <FrameThumb id={f.id} fg={fg} />
                      <span className="text-xs font-semibold text-[#000000]">{f.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {designTab === "shape" && (
                <div className="grid gap-4">
                  <span className="text-sm font-semibold text-[#000000]">Dot style</span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {QR_SHAPES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        aria-pressed={shape === s.id}
                        onClick={() => setShape(s.id)}
                        className={`cursor-pointer rounded-2xl border px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${shape === s.id
                          ? "border-[#000000] bg-[#E8DFCA]/60"
                          : "border-[#D6CCB5] bg-[#FAF7F0] hover:border-[#7895B2] hover:bg-[#FFFFFF]"
                          }`}
                      >
                        <ShapeThumb shape={s.id} />
                        <span className="block text-sm font-bold text-[#000000]">{s.label}</span>
                        <span className="block text-xs text-[#4A4740]">{s.hint}</span>
                      </button>
                    ))}
                  </div>
                  <span className="text-sm font-semibold text-[#000000]">Corner eyes</span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {QR_CORNERS.map((k) => (
                      <button
                        key={k.id}
                        type="button"
                        aria-pressed={corner === k.id}
                        onClick={() => setCorner(k.id)}
                        className={`flex cursor-pointer flex-col items-center rounded-2xl border px-3 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${corner === k.id
                          ? "border-[#000000] bg-[#E8DFCA]/60"
                          : "border-[#D6CCB5] bg-[#FAF7F0] hover:border-[#7895B2] hover:bg-[#FFFFFF]"
                          }`}
                      >
                        <CornerThumb corner={k.id} />
                        <span className="text-sm font-bold text-[#000000]">{k.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="grid gap-3">
                    <span className="text-sm font-semibold text-[#000000]">Code color</span>
                    <div className="flex flex-wrap items-center gap-2">
                      {QR_SWATCHES.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`Code color ${c}`}
                          aria-pressed={fg === c}
                          onClick={() => setFg(c)}
                          className={`h-9 w-9 cursor-pointer rounded-full border-2 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${fg === c ? "scale-110 border-[#000000] ring-2 ring-[#7895B2]/50" : "border-[#D6CCB5] hover:scale-105"
                            }`}
                          style={{ background: c }}
                        />
                      ))}
                      <input type="color" value={fg} onChange={(e) => setFg(e.target.value)} aria-label="Custom code color" className="h-9 w-12 cursor-pointer rounded-lg border border-[#D6CCB5]" />
                    </div>
                  </div>
                  <div className="grid gap-3 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
                    <Field label="Color mode">
                      <select
                        value={gradientMode}
                        className={inputCls}
                        onChange={(e) => {
                          const next = e.target.value;
                          if (next === "solid" || next === "linear" || next === "radial") {
                            if (gradientMode === "solid") {
                              setGradientStart(fg);
                            }
                            setGradientMode(next);
                          }
                        }}
                      >
                        <option value="solid">Solid color</option>
                        <option value="linear">Linear gradient</option>
                        <option value="radial">Radial gradient</option>
                      </select>
                    </Field>

                    {gradientMode !== "solid" && (
                      <div className="grid gap-3">
                        <div className="grid grid-cols-2 gap-3">
                          <Field label="Gradient start">
                            <input
                              type="color"
                              aria-label="Gradient start color"
                              value={gradientStart}
                              onChange={(e) => setGradientStart(e.target.value)}
                              className="h-10 w-full cursor-pointer rounded-lg border border-[#D6CCB5]"
                            />
                          </Field>

                          <Field label="Gradient end">
                            <input
                              type="color"
                              aria-label="Gradient end color"
                              value={gradientEnd}
                              onChange={(e) => setGradientEnd(e.target.value)}
                              className="h-10 w-full cursor-pointer rounded-lg border border-[#D6CCB5]"
                            />
                          </Field>
                        </div>

                        {gradientMode === "linear" && (
                          <Field label={`Gradient rotation: ${gradientRotation} degrees`}>
                            <input
                              type="range"
                              aria-label="Gradient rotation"
                              min={0}
                              max={360}
                              step={5}
                              value={gradientRotation}
                              onChange={(e) => setGradientRotation(+e.target.value)}
                              className={rangeCls}
                            />
                          </Field>
                        )}

                        <p className="text-xs text-[#4A4740]">
                          Keep both gradient colors dark enough for reliable scanning.
                        </p>
                      </div>
                    )}

                    <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#000000]">
                      <input
                        type="checkbox"
                        checked={customEyeColors}
                        onChange={(e) => {
                          if (e.target.checked) {
                            const color = gradientMode === "solid" ? fg : gradientStart;
                            setOuterEyeColor(color);
                            setInnerEyeColor(color);
                          }
                          setCustomEyeColors(e.target.checked);
                        }}
                        className="accent-black"
                      />
                      Customize eye colors
                    </label>

                    {customEyeColors && (
                      <div className="grid grid-cols-2 gap-3">
                        <Field label="Outer eye color">
                          <input
                            type="color"
                            aria-label="Outer eye color"
                            value={outerEyeColor}
                            onChange={(e) => setOuterEyeColor(e.target.value)}
                            className="h-10 w-full cursor-pointer rounded-lg border border-[#D6CCB5]"
                          />
                        </Field>

                        <Field label="Inner eye color">
                          <input
                            type="color"
                            aria-label="Inner eye color"
                            value={innerEyeColor}
                            onChange={(e) => setInnerEyeColor(e.target.value)}
                            className="h-10 w-full cursor-pointer rounded-lg border border-[#D6CCB5]"
                          />
                        </Field>
                      </div>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Background">
                      <div className="flex items-center gap-2">
                        {["#FFFFFF", "#FAF7F0", "#E8DFCA", "#111111"].map((c) => (
                          <button
                            key={c}
                            type="button"
                            aria-label={`Background ${c}`}
                            aria-pressed={bg === c}
                            onClick={() => setBg(c)}
                            className={`h-9 w-9 cursor-pointer rounded-full border-2 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${bg === c ? "scale-110 border-[#000000] ring-2 ring-[#7895B2]/50" : "border-[#D6CCB5] hover:scale-105"
                              }`}
                            style={{ background: c }}
                          />
                        ))}
                        <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} aria-label="Custom background color" className="h-9 w-12 cursor-pointer rounded-lg border border-[#D6CCB5]" />
                      </div>
                    </Field>
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#000000]">
                      <input
                        type="checkbox"
                        checked={transparent}
                        onChange={(e) => setTransparent(e.target.checked)}
                        className="accent-black"
                      />
                      Transparent background
                    </label>

                    {transparent && (
                      <p className="text-xs text-[#4A4740]">
                        Use a light surface behind transparent QR codes. Transparent file exports will be available with standalone PNG and SVG.
                      </p>
                    )}

                    <Field label={`Quiet zone: ${margin} modules`}>
                      <input
                        type="range"
                        aria-label="Quiet zone margin"
                        min={4}
                        max={16}
                        step={1}
                        value={margin}
                        onChange={(e) => setMargin(+e.target.value)}
                        className={rangeCls}
                      />
                    </Field>

                    <div className="sm:col-span-2">
                      <div className="grid gap-2 rounded-xl border border-[#D6CCB5] p-3">
                        <p className="text-sm font-semibold text-[#000000]">
                          Minimum contrast: {contrastResult.minimumRatio.toFixed(2)}:1
                        </p>

                        <p className="text-xs text-[#4A4740]">
                          Recommended minimum: 4.5:1.
                        </p>

                        {!contrastResult.valid && (
                          <div role="alert" className="flex items-center gap-2 text-sm font-semibold text-[#9F2D18]">
                            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                            QR colors may reduce scanning reliability.
                          </div>
                        )}

                        {contrastResult.warnings.map((warning) => (
                          <p key={warning} className="text-xs text-[#4A4740]">
                            {warning}
                          </p>
                        ))}

                        <Btn variant="ghost" onClick={resetColors}>
                          Restore safe colors
                        </Btn>
                      </div>
                    </div>

                    <Field label={`Size · ${size}px`}><input type="range" min={128} max={1024} step={32} value={size} onChange={(e) => setSize(+e.target.value)} className={rangeCls} /></Field>
                  </div>
                </div>
              )}

              {designTab === "logo" && (
                <div className="grid gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <Btn variant="ghost" onClick={() => logoInputRef.current?.click()}><Upload className="h-4 w-4" aria-hidden="true" />{logo ? "Change logo" : "Upload a logo"}</Btn>
                    {logo && <Btn variant="ghost" onClick={() => { setLogo(null); setLogoError(""); }}><X className="h-4 w-4" aria-hidden="true" />Remove</Btn>}
                    <input ref={logoInputRef} type="file" hidden accept="image/*"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (!f) return;
                        const fileErr = validateQrLogoFile(f);
                        if (fileErr) {
                          setLogoError(fileErr);
                          return;
                        }
                        setLogoError("");
                        const objectUrl = URL.createObjectURL(f);
                        try {
                          const img = await new Promise<HTMLImageElement>((res, rej) => {
                            const el = new Image();
                            el.onload = () => res(el);
                            el.onerror = () => rej(new Error("Could not read logo image."));
                            el.src = objectUrl;
                          });
                          setLogo(img);
                        } catch {
                          setLogoError("Could not read that logo image. Try a valid PNG, JPG, or SVG.");
                        } finally {
                          URL.revokeObjectURL(objectUrl);
                        }
                      }} />
                  </div>
                  {logo && (
                    <Field label={`Logo size: ${Math.round(logoScale * 100)}%`}>
                      <input
                        type="range"
                        aria-label="Logo size"
                        min={8}
                        max={22}
                        step={1}
                        value={Math.round(logoScale * 100)}
                        onChange={(e) => setLogoScale(+e.target.value / 100)}
                        className={rangeCls}
                      />
                    </Field>
                  )}

                  {logoError && <p role="alert" className="text-xs text-red-700">{logoError}</p>}
                  <p className="text-xs text-[#4A4740]">Your logo sits in the middle on a clean patch. We automatically switch to the strongest error correction (H) so the code keeps scanning.</p>
                </div>
              )}

              {designTab === "level" && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {QR_LEVELS.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-pressed={effectiveLevel === l.id}
                      onClick={() => setLevel(l.id)}
                      disabled={!!logo}
                      className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:opacity-50 ${effectiveLevel === l.id
                        ? "border-[#000000] bg-[#E8DFCA]/60"
                        : "border-[#D6CCB5] bg-[#FAF7F0] hover:border-[#7895B2] hover:bg-[#FFFFFF]"
                        }`}
                    >
                      <span className="block text-sm font-bold text-[#000000]">{l.label}</span>
                      <span className="block text-xs text-[#4A4740]">{l.hint}</span>
                    </button>
                  ))}
                  {logo && <p className="col-span-full text-xs text-[#4A4740]">Locked to H while a logo is placed — remove the logo to change it.</p>}
                </div>
              )}
            </div>
          </div>

          {/* step 3: download */}
          <div className="grid min-w-0 content-start justify-items-center gap-4 rounded-3xl border border-[#D6CCB5] bg-[#FAF7F0] p-6">
            <StepHead n={3} title="Download your QR" />
            <div className="w-full min-w-0 rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 shadow-sm">
              <div className="mb-3 min-w-0 text-center">
                <p className="break-words text-base font-bold text-[#000000]">{cardDetails.heading}</p>
                <p className="mt-0.5 break-words [overflow-wrap:anywhere] text-xs font-medium leading-snug text-[#4A4740] line-clamp-3">
                  {cardDetails.label}: {cardDetails.detail}
                </p>
              </div>
              <div className="flex justify-center rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] p-3">
                <canvas
                  ref={canvasRef}
                  className="h-auto w-52 max-w-full rounded-lg"
                  aria-label="QR code preview"
                  style={{ visibility: canDownload ? "visible" : "hidden" }}
                />
              </div>
              {renderError && (
                <p role="alert" className="mt-2 text-sm text-[#9F2D18]">
                  {renderError}
                </p>
              )}

              <div className="mt-3 text-right leading-tight">
                <span className="block text-[10px] text-[#4A4740]">Create your own QR code</span>
                <span className="block text-[11px] font-semibold text-[#000000]">marvedge.com ↗</span>
              </div>
            </div>
            <div className="grid w-full min-w-0 gap-4 rounded-2xl border border-[#D6CCB5] bg-white p-4">
              <Field label="File format">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(["png", "svg", "jpeg", "pdf"] as const).map((format) => (
                    <button
                      key={format}
                      type="button"
                      disabled={exportBusy}
                      aria-pressed={exportFormat === format}
                      onClick={() => {
                        setExportFormat(format);
                        setExportError("");
                      }}
                      className={`cursor-pointer rounded-xl border px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:opacity-50 ${
                        exportFormat === format
                          ? "border-black bg-[#E8DFCA]/60 text-black"
                          : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740]"
                      }`}
                    >
                      {format.toUpperCase()}
                    </button>
                  ))}
                </div>
              </Field>

              <Field label="Export resolution">
                <select
                  aria-label="Export resolution"
                  value={exportResolution}
                  disabled={exportBusy}
                  className={inputCls}
                  onChange={(e) => {
                    setExportResolution(Number(e.target.value));
                    setExportError("");
                  }}
                >
                  {QR_EXPORT_RESOLUTIONS.map((resolution) => (
                    <option key={resolution} value={resolution}>
                      {resolution} px
                    </option>
                  ))}
                </select>
              </Field>

              <p className="text-xs leading-relaxed text-[#4A4740]">
                Resolution refers to the nominal QR matrix size.
                Margins, frames and branding affect the final dimensions.
                Output is limited to 4096 pixels per side.
              </p>

              <Field label="Presentation">
                <select
                  aria-label="Export presentation"
                  value={exportPresentation}
                  disabled={exportBusy}
                  className={inputCls}
                  onChange={(e) => {
                    const next = e.target.value;

                    if (next === "branded" || next === "standalone") {
                      setExportPresentation(next);
                      setExportError("");
                    }
                  }}
                >
                  <option value="branded">Marvedge branded card</option>
                  <option value="standalone">Standalone QR code</option>
                </select>
              </Field>

              <p className="text-xs text-[#4A4740]">
                {exportPresentation === "branded"
                  ? "Includes the Marvedge heading, QR card and footer."
                  : "Exports only the customized QR design without the Marvedge card."}
              </p>

              {exportFormat === "jpeg" && (
                <Field label={`JPEG quality: ${exportQuality}%`}>
                  <input
                    type="range"
                    aria-label="JPEG quality"
                    min={10}
                    max={100}
                    step={5}
                    value={exportQuality}
                    disabled={exportBusy}
                    className={rangeCls}
                    onChange={(e) => {
                      setExportQuality(Number(e.target.value));
                      setExportError("");
                    }}
                  />
                </Field>
              )}

              <Field label="Filename">
                <input
                  type="text"
                  aria-label="Export filename"
                  value={exportFilename}
                  maxLength={120}
                  disabled={exportBusy}
                  placeholder="qr-code"
                  className={inputCls}
                  onChange={(e) => {
                    setExportFilename(e.target.value);
                    setExportError("");
                  }}
                />
              </Field>

              <p className="break-all text-xs text-[#4A4740]">
                Output: {getQrExportFilename(exportFilename, exportFormat)}
              </p>

              {transparent && (
                <p className="rounded-lg border border-[#D6CCB5] bg-[#FAF7F0] p-3 text-xs leading-relaxed text-[#4A4740]">
                  {supportsQrExportTransparency(exportFormat, exportPresentation)
                    ? "The transparent background will be preserved. Scan against a light surface."
                    : "This format or presentation requires an opaque background. A white QR background will be used."}
                </p>
              )}

              {exportFormat === "svg" && (
                <p className="text-xs text-[#4A4740]">
                  SVG preserves vector QR shapes, gradients and finder patterns.
                  Uploaded logos are embedded as raster images.
                </p>
              )}

              {exportFormat === "pdf" && (
                <p className="text-xs text-[#4A4740]">
                  PDF contains a high-resolution QR image on a white page.
                  The QR image is raster-based rather than vector-based.
                </p>
              )}

              <Btn
                busy={exportBusy}
                disabled={!canDownload || exportBusy}
                onClick={() => void handleQrExport()}
              >
                {!exportBusy && <Download className="h-4 w-4" aria-hidden="true" />}
                {exportBusy
                  ? "Preparing download..."
                  : `Download ${exportFormat.toUpperCase()}`}
              </Btn>

              {exportSuccess?.key === exportSettingsKey && (
                <div
                  role="status"
                  className="grid gap-1 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-3"
                >
                  <p className="flex items-center gap-2 text-sm font-semibold text-[#000000]">
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Export prepared and download requested
                  </p>

                  <p className="break-all text-xs text-[#4A4740]">
                    {exportSuccess.filename}
                  </p>

                  <p className="text-xs text-[#4A4740]">
                    {exportSuccess.format === "pdf"
                      ? "Embedded image: "
                      : "Output dimensions: "}
                    {exportSuccess.width} × {exportSuccess.height} px
                  </p>
                </div>
              )}
            </div>

            {qrError && <p role="alert" className="text-center text-sm text-red-700">{qrError}</p>}
            {exportError && <p role="alert" className="text-center text-sm text-red-700">{exportError}</p>}
            <p className="text-center text-xs text-[#4A4740]">Updates live as you type — scan it with your phone to test.</p>
            <Btn
              variant="ghost"
              onClick={() => {
                switchMode("print");
                trackQrEvent("qr_mode_selected", { mode: "print" });
              }}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print this design
            </Btn>
          </div>
        </div>
      )}
    </Panel>
  );
}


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
export function QrPrintLayout({ value, fg, bg, shape, corner, logo, level, renderOptions, active = true }: {
  value: string;
  fg: string;
  bg: string;
  shape: QrShape;
  corner: QrCorner;
  logo: HTMLImageElement | null;
  level: "L" | "M" | "Q" | "H";
  renderOptions?: QrRenderOptions;
  active?: boolean;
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
  const [generatedPng, setGeneratedPng] = useState<string | null>(null);
  const [renderError, setRenderError] = useState("");
  const [renderedKey, setRenderedKey] = useState("");

  const printOptions = useMemo<QrRenderOptions>(() => {
    const design: QrRenderOptions = renderOptions ?? {
      fg,
      bg,
      shape,
      corner,
      logo,
      level,
      size: 800,
      frame: "none",
    };

    return {
      ...design,
      size: 1200,
      frame: "none",
      level: design.logo ? "H" : design.level,
      transparent: false,
      bg: design.transparent ? "#FFFFFF" : design.bg,
      pixelRatio: 2,
    };
  }, [renderOptions, fg, bg, shape, corner, logo, level]);

  const previewKey = JSON.stringify([
    value,
    {
      ...printOptions,
      logo: printOptions.logo?.src ?? null,
    },
  ]);

  const png =
    active &&
    value.trim() &&
    !renderError &&
    renderedKey === previewKey
      ? generatedPng
      : null;
  const [moduleCount, setModuleCount] = useState(25);
  const [mounted, setMounted] = useState(false);
  const previewHostRef = useRef<HTMLDivElement>(null);
  const [previewBoxW, setPreviewBoxW] = useState(340);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!active) return;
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
  }, [active]);

  useEffect(() => {
    const c = canvasRef.current;

    setGeneratedPng(null);
    setRenderedKey("");
    setRenderError("");
    setModuleCount(25);

    if (!c) return;

    c.width = 1;
    c.height = 1;

    if (!active) return;

    if (!value.trim()) {
      setRenderError("Complete valid QR content in Design mode before printing.");
      return;
    }

    try {
      const qr = QRCode.create(value, {
        errorCorrectionLevel: printOptions.level,
      });

      // Include any additional quiet-zone modules in the
      // density estimate while preserving the existing fit API.
      const additionalMargin = Math.max(
        0,
        (printOptions.margin ?? 4) - 4,
      );

      setModuleCount(qr.modules.size + additionalMargin * 2);

      drawQr(c, value, printOptions);

      const nextPng = c.toDataURL("image/png");

      if (!nextPng.startsWith("data:image/png;base64,")) {
        throw new Error("Print image generation failed.");
      }

      setGeneratedPng(nextPng);
      setRenderedKey(previewKey);
    } catch {
      c.width = 1;
      c.height = 1;
      setGeneratedPng(null);
      setRenderedKey("");
      setRenderError(
        "Unable to generate the print QR. Check the content and design settings.",
      );
    }
  }, [active, value, printOptions, previewKey]);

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

  const canPrint = active && !!png && fits && !renderError;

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
        <div className="grid w-full gap-2 rounded-xl border border-[#D6CCB5] bg-white p-3 text-xs leading-relaxed text-[#4A4740]">
          <p className="font-semibold text-black">
            Inherited QR design
          </p>
          <p>
            Error correction: {printOptions.level} · Quiet zone: {printOptions.margin ?? 4} modules
          </p>
          <p>
            Colors, gradients, eye colors, shapes and logo size
            are inherited from Design mode.
          </p>
          <p>
            The selected physical QR size includes its quiet zone.
            Print layout uses independent borders instead of decorative QR frames.
          </p>
          {renderOptions?.transparent && (
            <p>
              Transparent backgrounds are converted to white for printing.
            </p>
          )}
          {qrMm < minSafeQrMm && (
            <p role="alert" className="font-semibold text-[#9F2D18]">
              Recommended minimum size for this QR density: {minSafeQrMm} mm.
              Increase the size and test a printed sample before making multiple copies.
            </p>
          )}
          <p>
            Scan a test copy before printing in bulk.
          </p>
        </div>

        {renderError && (
          <p role="alert" className="w-full rounded-xl border border-[#D95338]/30 bg-[#D95338]/10 p-3 text-sm text-[#9F2D18]">
            {renderError}
          </p>
        )}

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
            if (!canPrint) return;
            trackQrEvent("qr_print_requested", { mode: "print" });
            window.print();
          }}
          disabled={!canPrint}
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          Print this sheet
        </Btn>
        <p className="text-center text-xs text-[#4A4740]">In the print dialog choose “Actual size / 100%” so the millimetre sizes stay exact.</p>
      </div>

      {mounted && canPrint && createPortal(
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

