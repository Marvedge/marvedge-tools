"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import JSZip from "jszip";
import { AlertTriangle, ArrowRight, Check, Crop, Download, Globe, IdCard, Info, Layers, LayoutGrid, Loader2, Mail, Maximize2, Phone, Printer, ShieldCheck, Type, Upload, Wifi, X } from "lucide-react";
import { loadSample } from "@/lib/samples";
import { trackQrEvent } from "@/lib/analytics";
import { PresetPicker } from "@/components/tools/PresetPicker";
import { type Preset } from "@/lib/presets";
import { InteractiveCropper } from "./InteractiveCropper";

import { fitToTarget } from "@/lib/fit-size";
import {
  cornerRadii,
  drawModule,
  drawQr,
  getQrContrastRatio,
  isQrForegroundLighter,
  type QrCorner,
  type QrFrame,
  type QrShape,
} from "@/lib/qr-render";

import { QrCollage } from "./QrCollage";
import { exportBrandedQrPng, getQrCardDetails, wrapBrandedQrSvg } from "@/lib/qr-card";
import { buildQrPayload, validateQrLogoFile } from "@/lib/qr-payload";
import { DEFAULT_PHONE_COUNTRY, type CountryCode } from "@/lib/qr-phone";
import { PhoneCountryInput } from "./PhoneCountryInput";
import {
  Btn,
  CopyBtn,
  Dropzone,
  DownloadBtn,
  ErrorNote,
  Field,
  Panel,
  baseName,
  canvasBlob,
  download,
  extFor,
  fmtBytes,
  inputCls,
  loadImage,
  rangeCls,
} from "./ui";
import {
  createIco,
  validateFaviconFile,
  generateFaviconHtmlSnippet,
  generateWebManifest,
  FAVICON_SIZES,
} from "@/lib/favicon";
import {
  decodeImage,
  correctImageOrientation,
  canvasToBlob,
  downloadBlob,
  compressSingleImage,
  compressBatch,
  isCompressedItem,
  createZipArchive,
  calculateSavings,
  resolveUniqueFilenames,
  convertBatch,
  createConvertedZipArchive,
  getExtensionForFormat,
  isConvertedItem,
  SUPPORTED_CONVERTER_OUTPUT_FORMATS,
  SUPPORTED_IMAGE_MIME_TYPES,
  validateDimensions,
  resolveDimensionChange,
  createDefaultCropRect,
  applyCropAndResize,
  validateIndiaDocument,
  resizeBatch,
  createResizedZipArchive,
  INDIA_DOCUMENT_PRESETS,
  PREDEFINED_CROP_ASPECTS,
  isResizedItem,
  type CompressionFormat,
  type CompressedItem,
  type BatchItemInput,
  type PngOptimizationLevel,
  type ConversionFormat,
  type ConvertedItem,
  type CropAspectKey,
  type CropRect,
  type IndiaDocumentSpec,
  type ResizedItem,
  type SupportedCanvasOutputType,
} from "@/lib/image";

interface ProcessedItem extends CompressedItem {
  originalUrl: string;
  compressedUrl: string;
  savedBytes: number;
  percentReduction: number;
  isSmaller: boolean;
}

interface FileItem {
  id: string;
  file: File;
  format: CompressionFormat;
  quality: number;
  pngLevel: PngOptimizationLevel;
  busy: boolean;
  originalUrl: string;
  compressedUrl?: string;
  output?: ProcessedItem;
  error?: string;
}

function disambiguateItems(items: FileItem[]): FileItem[] {
  const successItems = items.filter((it): it is FileItem & { output: ProcessedItem } => Boolean(it.output));
  if (successItems.length <= 1) return items;

  const names = successItems.map((it) => `${baseName(it.file.name)}-compressed.${extFor(it.output.format)}`);
  const uniqueNames = resolveUniqueFilenames(names);

  const nameMap = new Map<string, string>();
  successItems.forEach((it, idx) => {
    nameMap.set(it.id, uniqueNames[idx]);
  });

  return items.map((it) => {
    if (it.output && nameMap.has(it.id)) {
      return {
        ...it,
        output: {
          ...it.output,
          name: nameMap.get(it.id)!,
        },
      };
    }
    return it;
  });
}

/* ---------- Image Compressor ---------- */
type QrType = "url" | "text" | "wifi" | "email" | "phone" | "vcard";
const QR_TYPES: { id: QrType; label: string; Icon: typeof Globe }[] = [
  { id: "url", label: "Website", Icon: Globe },
  { id: "text", label: "Text", Icon: Type },
  { id: "wifi", label: "Wi-Fi", Icon: Wifi },
  { id: "email", label: "Email", Icon: Mail },
  { id: "phone", label: "Phone", Icon: Phone },
  { id: "vcard", label: "vCard", Icon: IdCard },
];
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
  const [type, setType] = useState<QrType>("url");
  const [urlInput, setUrlInput] = useState("https://marvedge.com/");
  const [textInput, setTextInput] = useState("");
  const [ssid, setSsid] = useState(""); const [pass, setPass] = useState(""); const [enc, setEnc] = useState("WPA");
  const [mailTo, setMailTo] = useState(""); const [mailSub, setMailSub] = useState(""); const [mailBody, setMailBody] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCountry, setPhoneCountry] = useState<CountryCode>(DEFAULT_PHONE_COUNTRY);
  const [vName, setVName] = useState(""); const [vOrg, setVOrg] = useState(""); const [vTel, setVTel] = useState(""); const [vMail, setVMail] = useState(""); const [vUrl, setVUrl] = useState("");
  const [fg, setFg] = useState("#000000"); const [bg, setBg] = useState("#FFFFFF");
  const [size, setSize] = useState(512);
  const [level, setLevel] = useState<"L" | "M" | "Q" | "H">("M");
  const [designTab, setDesignTab] = useState<QrDesignTab>("frame");
  const [frame, setFrame] = useState<QrFrame>("none");
  const [shape, setShape] = useState<QrShape>("square");
  const [corner, setCorner] = useState<QrCorner>("square");
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [logoError, setLogoError] = useState("");
  const [exportError, setExportError] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const effectiveLevel = logo ? "H" : level;
  const payloadResult = buildQrPayload(
    {
      type,
      url: urlInput,
      text: textInput,
      ssid,
      pass,
      enc,
      mailTo,
      mailSub,
      mailBody,
      phone,
      phoneCountry,
      vName,
      vOrg,
      vTel,
      vMail,
      vUrl,
    },
    effectiveLevel,
  );
  const value = payloadResult.value ?? "";
  const qrError = payloadResult.error ?? "";
  const plainSvg = shape === "square" && corner === "square" && frame === "none" && !logo;

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;

    c.width = size;
    c.height = size;

    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, size, size);
    }

    if (qrError || !value.trim()) {
      trackQrEvent("qr_generation_failed", {
        reason: "invalid_input",
      });
      return;
    }

    try {
      drawQr(c, value, {
        fg,
        bg,
        size,
        level: effectiveLevel,
        shape,
        corner,
        frame,
        logo,
      });
    } catch {
      c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
      trackQrEvent("qr_generation_failed", {
        reason: "generation_error",
      });
    }
  }, [
    value,
    fg,
    bg,
    size,
    effectiveLevel,
    shape,
    corner,
    frame,
    logo,
    qrError,
  ]);

  const cardDetails = getQrCardDetails({
    type,
    text: type === "url" ? urlInput : textInput,
    ssid,
    mailTo,
    mailSub,
    phone,
    phoneCountry,
    vName,
    vOrg,
    vTel,
    vMail,
    vUrl,
  });

  const downloadPng = () => {
    const c = canvasRef.current;
    if (!c || qrError || !value) return;
    setExportError("");
    try {
      download(exportBrandedQrPng(c, cardDetails), "qr-code.png");
    trackQrEvent("qr_downloaded", { format: "png" });
    } catch {
      setExportError("Could not export PNG. Please try again.");
    }
  };

  const downloadSvg = async () => {
    if (qrError || !value || !plainSvg) return;
    setExportError("");
    try {
      const svg = await QRCode.toString(value, {
        width: size,
        margin: 4,
        color: { dark: fg, light: bg },
        errorCorrectionLevel: effectiveLevel,
        type: "svg",
      });
      const brandedSvg = wrapBrandedQrSvg(svg, cardDetails, size);
      download(new Blob([brandedSvg], { type: "image/svg+xml" }), "qr-code.svg");
      trackQrEvent("qr_downloaded", { format: "svg" });
    } catch {
      setExportError("Could not export SVG for this content. Try PNG instead.");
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
              setMode(m);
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

      {mode === "print" ? (
        <QrPrintLayout
          value={value}
          fg={fg}
          bg={bg}
          shape={shape}
          corner={corner}
          logo={logo}
          level={level}
        />
      ) : mode === "collage" ? (
        <QrCollage value={value} fg={fg} bg={bg} shape={shape} corner={corner} logo={logo} level={effectiveLevel} />
      ) : (
        <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="grid min-w-0 content-start gap-7">
            {/* step 1: content */}
            <div className="grid gap-3">
              <StepHead n={1} title="Complete the content" />
              {type === "wifi" && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Network name"><input className={inputCls} value={ssid} onChange={(e) => setSsid(e.target.value)} placeholder="MyHomeWifi" /></Field>
                  <Field label="Password"><input className={inputCls} value={pass} onChange={(e) => setPass(e.target.value)} /></Field>
                  <Field label="Security"><select className={inputCls} value={enc} onChange={(e) => setEnc(e.target.value)}><option>WPA</option><option>WEP</option><option value="nopass">None</option></select></Field>
                </div>
              )}
              {type === "email" && (
                <div className="grid gap-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Send to"><input className={inputCls} value={mailTo} onChange={(e) => setMailTo(e.target.value)} placeholder="hello@example.com" /></Field>
                    <Field label="Subject"><input className={inputCls} value={mailSub} onChange={(e) => setMailSub(e.target.value)} /></Field>
                  </div>
                  <Field label="Message"><textarea rows={2} className={inputCls} value={mailBody} onChange={(e) => setMailBody(e.target.value)} /></Field>
                </div>
              )}
              {type === "phone" && (
                <Field label="Phone number" hint="Select a country code or enter an international number">
                  <PhoneCountryInput
                    country={phoneCountry}
                    onCountryChange={setPhoneCountry}
                    value={phone}
                    onChange={setPhone}
                    ariaLabel="Phone number"
                  />
                </Field>
              )}
              {type === "vcard" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Full name"><input className={inputCls} value={vName} onChange={(e) => setVName(e.target.value)} placeholder="Asha Verma" /></Field>
                  <Field label="Company"><input className={inputCls} value={vOrg} onChange={(e) => setVOrg(e.target.value)} /></Field>
                  <Field label="Phone">
                    <PhoneCountryInput
                      country={phoneCountry}
                      onCountryChange={setPhoneCountry}
                      value={vTel}
                      onChange={setVTel}
                      ariaLabel="vCard phone number"
                    />
                  </Field>
                  <Field label="Email"><input className={inputCls} value={vMail} onChange={(e) => setVMail(e.target.value)} /></Field>
                  <Field label="Website"><input className={inputCls} value={vUrl} onChange={(e) => setVUrl(e.target.value)} placeholder="https://www.example.com" /></Field>
                </div>
              )}
              {(type === "url" || type === "text") && (
                <Field label={type === "url" ? "Enter your website" : "Enter your text"}>
                  <textarea
                    rows={type === "url" ? 1 : 3}
                    className={inputCls}
                    value={type === "url" ? urlInput : textInput}
                    onChange={(e) => (type === "url" ? setUrlInput(e.target.value) : setTextInput(e.target.value))}
                    placeholder={type === "url" ? "E.g. https://www.myweb.com/" : "Anything you like…"}
                  />
                </Field>
              )}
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
                    {(getQrContrastRatio(fg, bg) < 4.5 ||
                      isQrForegroundLighter(fg, bg)) && (
                      <div
                        role="alert"
                        className="rounded-xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-3 text-sm text-[#9F2D18]"
                      >
                        <div className="flex items-center gap-2 font-semibold">
                          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                          QR colors may reduce scanning reliability.
                        </div>
                        <p className="mt-1">
                          Use a darker code color and a lighter background.
                        </p>
                      </div>
                    )}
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
                      aria-pressed={level === l.id}
                      onClick={() => setLevel(l.id)}
                      disabled={!!logo}
                      className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:opacity-50 ${level === l.id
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
                <canvas ref={canvasRef} className="h-auto w-52 max-w-full rounded-lg" aria-label="QR code preview" />
              </div>
              <div className="mt-3 text-right leading-tight">
                <span className="block text-[10px] text-[#4A4740]">Create your own QR code</span>
                <span className="block text-[11px] font-semibold text-[#000000]">marvedge.com ↗</span>
              </div>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <DownloadBtn onClick={downloadPng} disabled={!!qrError}>PNG</DownloadBtn>
              <Btn variant="ghost" onClick={() => { if (plainSvg) void downloadSvg(); }} disabled={!plainSvg || !!qrError}>SVG</Btn>
            </div>
            {!plainSvg && <p className="text-center text-xs text-[#4A4740]">SVG export is available for the classic square style without a frame or logo.</p>}
            {qrError && <p role="alert" className="text-center text-sm text-red-700">{qrError}</p>}
            {exportError && <p role="alert" className="text-center text-sm text-red-700">{exportError}</p>}
            <p className="text-center text-xs text-[#4A4740]">Updates live as you type — scan it with your phone to test.</p>
            <Btn
              variant="ghost"
              onClick={() => {
                setMode("print");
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

