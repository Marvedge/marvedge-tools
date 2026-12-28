"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import JSZip from "jszip";
import { AlertTriangle, ArrowRight, Check, Crop, Download, Globe, IdCard, Info, Layers, LayoutGrid, Loader2, Mail, Phone, Printer, ShieldCheck, Type, Upload, Wifi, X } from "lucide-react";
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
  calculateBatchSavings,
  inferCompressionFormat,
  supportsWebpEncoding,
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
  type CompressionDefaultFormat,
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

  const names = successItems.map((it) =>
    it.output.retainedOriginal
      ? `${baseName(it.file.name)}.${extFor(it.output.format)}`
      : `${baseName(it.file.name)}-compressed.${extFor(it.output.format)}`
  );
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
export function ImageCompressor() {
  const [fileItems, setFileItems] = useState<FileItem[]>([]);
  const [globalFormat, setGlobalFormat] = useState<CompressionDefaultFormat>("auto");
  const [webpSupported, setWebpSupported] = useState<boolean>(true);
  const [globalQuality, setGlobalQuality] = useState(70);
  const [globalPngLevel, setGlobalPngLevel] = useState<PngOptimizationLevel>("default");
  const [busy, setBusy] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const fileItemsRef = useRef<FileItem[]>([]);

  useEffect(() => {
    let active = true;
    supportsWebpEncoding()
      .then((ok) => {
        if (active) setWebpSupported(ok);
      })
      .catch(() => {
        if (active) setWebpSupported(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Keep ref synchronized for reliable unmount cleanup
  useEffect(() => {
    fileItemsRef.current = fileItems;
  }, [fileItems]);

  const revokeAllUrls = () => {
    fileItemsRef.current.forEach((it) => {
      if (it.originalUrl) URL.revokeObjectURL(it.originalUrl);
      if (it.compressedUrl) URL.revokeObjectURL(it.compressedUrl);
    });
  };

  useEffect(() => {
    return () => {
      revokeAllUrls();
    };
  }, []);

  const handleFiles = (newFiles: File[]) => {
    if (newFiles.length === 0) return;
    revokeAllUrls();

    const created: FileItem[] = newFiles.map((file, idx) => ({
      id: `file-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      format: globalFormat === "auto" ? inferCompressionFormat(file) : globalFormat,
      quality: globalQuality,
      pngLevel: globalPngLevel,
      busy: false,
      originalUrl: URL.createObjectURL(file),
    }));

    setFileItems(created);
    setZipError(null);
  };

  const applyGlobalToAll = () => {
    setFileItems((prev) =>
      prev.map((item) => ({
        ...item,
        format: globalFormat === "auto" ? inferCompressionFormat(item.file) : globalFormat,
        quality: globalQuality,
        pngLevel: globalPngLevel,
      }))
    );
  };

  const updateItemConfig = (
    id: string,
    patch: Partial<Pick<FileItem, "format" | "quality" | "pngLevel">>
  ) => {
    setFileItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const compressSingle = async (id: string) => {
    const target = fileItemsRef.current.find((it) => it.id === id);
    if (!target) return;

    setFileItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, busy: true, error: undefined } : it))
    );

    try {
      const res = await compressSingleImage(
        target.file,
        {
          format: target.format,
          quality: target.quality / 100,
          pngLevel: target.pngLevel,
        },
        target.file.name,
        target.id
      );

      if (target.compressedUrl) {
        URL.revokeObjectURL(target.compressedUrl);
      }
      const compressedUrl = URL.createObjectURL(res.blob);
      const { savedBytes, percentReduction, isSmaller } = calculateSavings(
        res.originalSize,
        res.compressedSize
      );

      const processed: ProcessedItem = {
        ...res,
        originalUrl: target.originalUrl,
        compressedUrl,
        savedBytes,
        percentReduction,
        isSmaller,
      };

      setFileItems((prev) => {
        const next = prev.map((it) =>
          it.id === id
            ? {
              ...it,
              busy: false,
              compressedUrl,
              output: processed,
              error: undefined,
            }
            : it
        );
        return disambiguateItems(next);
      });
    } catch (err) {
      setFileItems((prev) =>
        prev.map((it) =>
          it.id === id
            ? {
              ...it,
              busy: false,
              error: err instanceof Error ? err.message : "Failed to compress image.",
            }
            : it
        )
      );
    }
  };

  const compressAll = async () => {
    const current = fileItemsRef.current;
    if (current.length === 0) return;
    setBusy(true);
    setZipError(null);

    setFileItems((prev) =>
      prev.map((it) => ({ ...it, busy: true, error: undefined }))
    );

    try {
      const batchInputs: BatchItemInput[] = current.map((it) => ({
        file: it.file,
        options: {
          format: it.format,
          quality: it.quality / 100,
          pngLevel: it.pngLevel,
        },
        originalFilename: it.file.name,
        id: it.id,
      }));

      const results = await compressBatch(batchInputs);

      const urlMap = new Map<string, { compressedUrl: string; output: ProcessedItem }>();
      const errorMap = new Map<string, string>();

      current.forEach((it, idx) => {
        if (it.compressedUrl) {
          URL.revokeObjectURL(it.compressedUrl);
        }
        const res = results[idx];
        if (!res || !isCompressedItem(res)) {
          errorMap.set(it.id, res?.error || "Failed to compress image.");
          return;
        }
        const compressedUrl = URL.createObjectURL(res.blob);
        const { savedBytes, percentReduction, isSmaller } = calculateSavings(
          res.originalSize,
          res.compressedSize
        );
        urlMap.set(it.id, {
          compressedUrl,
          output: {
            ...res,
            originalUrl: it.originalUrl,
            compressedUrl,
            savedBytes,
            percentReduction,
            isSmaller,
          },
        });
      });

      setFileItems((prev) => {
        const next = prev.map((it) => {
          const success = urlMap.get(it.id);
          if (success) {
            return {
              ...it,
              busy: false,
              compressedUrl: success.compressedUrl,
              output: success.output,
              error: undefined,
            };
          }
          return {
            ...it,
            busy: false,
            error: errorMap.get(it.id) || "Failed to compress image.",
          };
        });

        return disambiguateItems(next);
      });
    } catch (err) {
      setZipError(err instanceof Error ? err.message : "Batch compression failed.");
    } finally {
      setBusy(false);
    }
  };

  const successfulOutputs = fileItems
    .map((it) => it.output)
    .filter((out): out is ProcessedItem => Boolean(out));

  const handleDownloadZip = async () => {
    if (successfulOutputs.length === 0) return;
    setZipping(true);
    setZipError(null);
    try {
      const zipBlob = await createZipArchive(successfulOutputs);
      downloadBlob(zipBlob, "compressed-images.zip");
    } catch (err) {
      setZipError(err instanceof Error ? err.message : "Could not create ZIP archive.");
    } finally {
      setZipping(false);
    }
  };

  const batchTotals = calculateBatchSavings(successfulOutputs);
  const failureCount = fileItems.filter((it) => Boolean(it.error)).length;

  return (
    <Panel>
      <Dropzone
        accept="image/jpeg,image/png,image/webp"
        multiple
        label="Drop JPG, PNG or WebP images"
        onFiles={handleFiles}
        sample={{
          label: "Try a sample photo",
          busy: sampling,
          onPick: async () => {
            setSampling(true);
            const f = await loadSample("photo");
            handleFiles([f]);
            setSampling(false);
          },
        }}
      />

      {fileItems.length > 0 && (
        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4 text-[#000000]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#D6CCB5]/60 pb-2">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#4A4740] uppercase">
                Batch Defaults ({fileItems.length} image{fileItems.length > 1 ? "s" : ""})
              </p>
              <p className="text-xs text-[#4A4740]">
                Configure global defaults or customize each image individually below.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={applyGlobalToAll}
                className="btn-ghost text-xs cursor-pointer rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-1.5 font-medium hover:border-[#7895B2]"
              >
                Apply to all images
              </button>
              <Btn busy={busy} onClick={compressAll}>
                Compress all ({fileItems.length})
              </Btn>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Default format"
              hint={
                !webpSupported
                  ? "WebP encoding is unavailable in this browser; WebP targets will fall back safely to JPG or PNG."
                  : globalFormat === "auto"
                    ? "Keeps each uploaded image in its original JPG, PNG or WebP format"
                    : globalFormat === "image/jpeg"
                      ? "JPG fills transparent areas with opaque white"
                      : globalFormat === "image/png"
                        ? "PNG uses lossless optimization"
                        : "WebP provides compact lossy & transparent compression"
              }
            >
              <select
                className={inputCls}
                value={globalFormat}
                onChange={(e) => setGlobalFormat(e.target.value as CompressionDefaultFormat)}
              >
                <option value="auto">Keep original format (recommended)</option>
                <option value="image/webp">
                  {webpSupported ? "WebP (lossy / alpha)" : "WebP (auto JPG/PNG fallback)"}
                </option>
                <option value="image/jpeg">JPG</option>
                <option value="image/png">PNG (lossless)</option>
              </select>
            </Field>

            {globalFormat === "image/png" ? (
              <Field
                label="PNG Lossless Optimization"
                hint="Preserves 100% pixel detail and transparency"
              >
                <select
                  className={inputCls}
                  value={globalPngLevel}
                  onChange={(e) => setGlobalPngLevel(e.target.value as PngOptimizationLevel)}
                >
                  <option value="default">Default (balanced adaptive filtering)</option>
                  <option value="maximum">Maximum (5-filter + palette/alpha reduction)</option>
                  <option value="fast">Fast (basic filtering)</option>
                </select>
              </Field>
            ) : globalFormat === "auto" ? (
              <div className="space-y-3">
                <Field
                  label={`JPG / WebP Quality: ${globalQuality}%`}
                  hint="Lower quality yields smaller file size"
                >
                  <input
                    type="range"
                    min={10}
                    max={95}
                    value={globalQuality}
                    onChange={(e) => setGlobalQuality(+e.target.value)}
                    className={rangeCls}
                  />
                </Field>
                <Field
                  label="PNG Lossless Optimization"
                  hint="Applies when input is PNG (preserves 100% pixel data)"
                >
                  <select
                    className={inputCls}
                    value={globalPngLevel}
                    onChange={(e) => setGlobalPngLevel(e.target.value as PngOptimizationLevel)}
                  >
                    <option value="default">Default (balanced adaptive filtering)</option>
                    <option value="maximum">Maximum (5-filter + palette/alpha reduction)</option>
                    <option value="fast">Fast (basic filtering)</option>
                  </select>
                </Field>
              </div>
            ) : (
              <Field
                label={`Default Quality: ${globalQuality}%`}
                hint="Lower quality yields smaller file size"
              >
                <input
                  type="range"
                  min={10}
                  max={95}
                  value={globalQuality}
                  onChange={(e) => setGlobalQuality(+e.target.value)}
                  className={rangeCls}
                />
              </Field>
            )}
          </div>
        </div>
      )}

      {fileItems.length > 0 && (
        <>
          {successfulOutputs.length > 0 && (
            <p className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-3 text-sm font-semibold tabular-nums text-[#000000]">
              {batchTotals.savedBytes > 0 ? (
                <>
                  Saved {fmtBytes(batchTotals.savedBytes)} ({batchTotals.percentReduction}% smaller) across {successfulOutputs.length} image{successfulOutputs.length > 1 ? "s" : ""}
                  {batchTotals.retainedCount > 0
                    ? ` (${batchTotals.retainedCount} kept original to avoid bloat)`
                    : ""}
                  .
                </>
              ) : batchTotals.increasedBytes > 0 ? (
                <>
                  No net size reduction across {successfulOutputs.length} image{successfulOutputs.length > 1 ? "s" : ""} ({fmtBytes(batchTotals.increasedBytes)} larger overall).
                </>
              ) : (
                <>
                  Original size preserved ({fmtBytes(batchTotals.totalOriginal)}) across {successfulOutputs.length} image{successfulOutputs.length > 1 ? "s" : ""}
                  {batchTotals.retainedCount > 0
                    ? ` — ${batchTotals.retainedCount} original${batchTotals.retainedCount > 1 ? "s" : ""} retained to prevent size increase`
                    : ""}
                  .
                </>
              )}
            </p>
          )}

          {failureCount > 0 && (
            <p className="rounded-2xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-2.5 text-xs font-medium text-[#9F2D18]">
              {failureCount} file{failureCount > 1 ? "s" : ""} encountered an error. You can adjust settings and retry.
            </p>
          )}

          <div className="grid gap-3">
            {fileItems.map((item) => (
              <div
                key={item.id}
                data-testid="compressor-card"
                className={`rounded-2xl border p-4 transition-colors ${item.error
                  ? "border-[#D95338]/30 bg-[#D95338]/10 text-[#9F2D18]"
                  : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000]"
                  }`}
              >
                {/* Individual Settings Header */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#D6CCB5]/40 pb-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-sm text-[#000000]">{item.file.name}</p>
                    <p className="text-xs text-[#4A4740]">
                      Original: {fmtBytes(item.file.size)}
                    </p>
                  </div>

                  {/* Individual Image Controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className="rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#000000]"
                      value={item.format}
                      onChange={(e) =>
                        updateItemConfig(item.id, {
                          format: e.target.value as CompressionFormat,
                        })
                      }
                    >
                      <option value="image/webp">{webpSupported ? "WebP" : "WebP (fallback)"}</option>
                      <option value="image/jpeg">JPG</option>
                      <option value="image/png">PNG</option>
                    </select>

                    {item.format === "image/png" ? (
                      <select
                        className="rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] px-2.5 py-1 text-xs text-[#000000]"
                        value={item.pngLevel}
                        onChange={(e) =>
                          updateItemConfig(item.id, {
                            pngLevel: e.target.value as PngOptimizationLevel,
                          })
                        }
                      >
                        <option value="default">Default</option>
                        <option value="maximum">Maximum</option>
                        <option value="fast">Fast</option>
                      </select>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="range"
                          min={10}
                          max={95}
                          value={item.quality}
                          onChange={(e) =>
                            updateItemConfig(item.id, { quality: +e.target.value })
                          }
                          className="h-1.5 w-20 cursor-pointer accent-[#000000]"
                        />
                        <span className="w-8 text-right text-xs tabular-nums text-[#4A4740]">
                          {item.quality}%
                        </span>
                      </div>
                    )}

                    <Btn
                      variant="ghost"
                      busy={item.busy}
                      onClick={() => compressSingle(item.id)}
                    >
                      {item.output ? "Recompress" : "Compress"}
                    </Btn>
                  </div>
                </div>

                {/* Error Card */}
                {item.error ? (
                  <div className="flex items-center gap-3 text-sm">
                    <AlertTriangle className="h-5 w-5 shrink-0 text-[#9F2D18]" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-[#9F2D18]">{item.error}</p>
                    </div>
                  </div>
                ) : item.output ? (
                  /* Comparison & Result Card */
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <div className="flex items-center gap-3">
                      <div className="flex flex-col items-center">
                        <span className="text-[10px] font-bold tracking-wider text-[#4A4740] uppercase">
                          Original
                        </span>
                        {item.originalUrl ? (
                          <img
                            src={item.originalUrl}
                            alt={`Original ${item.file.name}`}
                            width={64}
                            height={64}
                            className="h-16 w-16 rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] object-cover"
                          />
                        ) : (
                          <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] text-xs text-[#4A4740]">
                            N/A
                          </div>
                        )}
                        <span className="mt-1 text-xs tabular-nums text-[#4A4740]">
                          {fmtBytes(item.output.originalSize)}
                        </span>
                      </div>

                      <ArrowRight className="h-4 w-4 shrink-0 text-[#4A4740]" aria-hidden="true" />

                      <div className="flex flex-col items-center">
                        <span className="text-[10px] font-bold tracking-wider text-[#4A4740] uppercase">
                          {item.output.retainedOriginal ? "Kept original" : "Compressed"}
                        </span>
                        <img
                          src={item.output.compressedUrl}
                          alt={`Compressed ${item.output.name}`}
                          width={64}
                          height={64}
                          className="h-16 w-16 rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] object-cover"
                        />
                        <span className="mt-1 text-xs font-semibold tabular-nums text-[#000000]">
                          {fmtBytes(item.output.compressedSize)}
                        </span>
                      </div>
                    </div>

                    <div className="min-w-0 flex-1 text-sm">
                      <p data-testid="compressed-name" className="truncate font-semibold text-[#000000]">{item.output.name}</p>
                      <p className="mt-0.5 text-xs text-[#4A4740]">
                        {item.output.width} × {item.output.height} px · {extFor(item.output.format).toUpperCase()}
                        {item.output.retainedOriginal ? " · Original retained" : ""}
                      </p>
                      <p className="mt-1 text-xs tabular-nums">
                        {item.output.isSmaller ? (
                          <span className="font-semibold text-[#000000]">
                            {item.output.percentReduction}% smaller (saved {fmtBytes(item.output.savedBytes)})
                          </span>
                        ) : item.output.retainedOriginal ? (
                          <span className="text-[#4A4740]">
                            {item.output.note ?? "Original file retained because re-encoding would not reduce size."}
                          </span>
                        ) : (
                          <span className="text-[#4A4740]">
                            No reduction ({fmtBytes(item.output.compressedSize - item.output.originalSize)} larger)
                            {item.output.format === "image/png" && (
                              <span className="ml-1 text-[11px] text-[#4A4740]">
                                (Lossless PNG preserves 100% pixel data)
                              </span>
                            )}
                          </span>
                        )}
                      </p>
                      {!item.output.retainedOriginal && item.output.note && (
                        <p className="mt-0.5 text-[11px] text-[#4A4740]">
                          {item.output.note}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center self-end sm:self-center">
                      <DownloadBtn onClick={() => downloadBlob(item.output!.blob, item.output!.name)} />
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          {successfulOutputs.length > 1 && (
            <div>
              <Btn onClick={handleDownloadZip} busy={zipping}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download all as ZIP ({successfulOutputs.length} images)
              </Btn>
            </div>
          )}

          <ErrorNote msg={zipError} />
        </>
      )}
    </Panel>
  );
}

/* ---------- Image Resizer & Cropper ---------- */
type ResizerMode = "single" | "india" | "batch";

interface SingleResizerOutput {
  blob: Blob;
  url: string;
  q: number;
  scale: number;
  hits: boolean;
  width: number;
  height: number;
  settingsKey: string;
}

function formatResizerOutputLabel(format: SupportedCanvasOutputType): string {
  switch (format) {
    case "image/jpeg":
      return "JPG";
    case "image/png":
      return "PNG";
    case "image/webp":
      return "WebP";
  }
}

interface DownloadWithInfoPopoverProps {
  disabled: boolean;
  onDownload: () => void;
  buttonText: string;
  originalDimensions: { width: number; height: number } | null;
  outputDimensions: { width: number; height: number } | null;
  dimensionsValid: boolean;
  pendingDimensions: { width: number; height: number } | null;
  format: SupportedCanvasOutputType;
  actualSizeBytes: number | null;
  targetKb: number | "";
  qualityPercent: number | null;
  generating: boolean;
}

function DownloadWithInfoPopover({
  disabled,
  onDownload,
  buttonText,
  originalDimensions,
  outputDimensions,
  dimensionsValid,
  pendingDimensions,
  format,
  actualSizeBytes,
  targetKb,
  qualityPercent,
  generating,
}: DownloadWithInfoPopoverProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const lastTouchTimeRef = useRef(0);
  const lastMouseDownTimeRef = useRef(0);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [touchOpen, setTouchOpen] = useState(false);

  const isOpen = hoverOpen || focusOpen || touchOpen;

  useEffect(() => {
    if (!touchOpen) return;
    const handleOutsidePointer = (e: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node | null)) {
        setTouchOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleOutsidePointer);
    return () => document.removeEventListener("pointerdown", handleOutsidePointer);
  }, [touchOpen]);

  const handleMouseEnter = () => {
    if (Date.now() - lastTouchTimeRef.current < 500) return;
    setHoverOpen(true);
  };

  const handleMouseLeave = () => {
    setHoverOpen(false);
  };

  const handleFocus = () => {
    if (Date.now() - lastMouseDownTimeRef.current < 200) return;
    if (Date.now() - lastTouchTimeRef.current < 500) return;
    setFocusOpen(true);
  };

  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setFocusOpen(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      setHoverOpen(false);
      setFocusOpen(false);
      setTouchOpen(false);
    }
  };

  const handleTouchPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === "touch") {
      lastTouchTimeRef.current = Date.now();
      setTouchOpen((prev) => !prev);
    } else {
      lastMouseDownTimeRef.current = Date.now();
    }
  };

  return (
    <div
      ref={wrapperRef}
      data-testid="download-preview-wrapper"
      className="relative inline-flex items-center gap-1.5"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        disabled={disabled}
        aria-describedby={isOpen ? "resizer-download-info-popover" : undefined}
        onPointerDown={handleTouchPointerDown}
        onClick={() => {
          if (!disabled) {
            onDownload();
          }
        }}
        className="btn-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] disabled:pointer-events-none disabled:opacity-50"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {buttonText}
      </button>

      <button
        type="button"
        aria-label="Toggle output details"
        aria-expanded={isOpen}
        aria-controls="resizer-download-info-popover"
        onPointerDown={(e) => {
          if (e.pointerType === "touch") {
            lastTouchTimeRef.current = Date.now();
          } else {
            lastMouseDownTimeRef.current = Date.now();
          }
        }}
        onClick={() => setTouchOpen((prev) => !prev)}
        className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] transition-colors hover:border-[#000000] hover:text-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          id="resizer-download-info-popover"
          role="dialog"
          aria-label="Export output details"
          data-testid="download-info-popover"
          className="absolute bottom-full right-0 z-30 w-72 max-w-[calc(100vw-2rem)] pb-2"
        >
          <div className="rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] p-3 text-xs text-[#000000] shadow-lg">
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#4A4740]">
              Image information
            </p>
            <dl className="grid gap-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#4A4740]">Original dimensions</dt>
                <dd className="font-semibold tabular-nums">
                  {originalDimensions
                    ? `${originalDimensions.width} × ${originalDimensions.height} px`
                    : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#4A4740]">Output dimensions</dt>
                <dd className="font-semibold tabular-nums">
                  {outputDimensions
                    ? `${outputDimensions.width} × ${outputDimensions.height} px`
                    : !dimensionsValid
                      ? "Invalid dimensions"
                      : pendingDimensions
                        ? `${pendingDimensions.width} × ${pendingDimensions.height} px (pending)`
                        : "Not generated yet"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#4A4740]">Format</dt>
                <dd className="font-semibold">{formatResizerOutputLabel(format)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#4A4740]">File size</dt>
                <dd className="font-semibold tabular-nums">
                  {actualSizeBytes !== null
                    ? fmtBytes(actualSizeBytes)
                    : generating
                      ? "Calculating…"
                      : "Not generated yet"}
                </dd>
              </div>
            </dl>

            <div className="my-2 border-t border-[#D6CCB5]/70" />

            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#4A4740]">
              Export settings
            </p>
            <dl className="grid gap-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#4A4740]">Target file size</dt>
                <dd className="font-semibold tabular-nums">
                  {targetKb ? `≤ ${targetKb} KB` : "No target set"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#4A4740]">Quality</dt>
                <dd className="font-semibold tabular-nums">
                  {qualityPercent !== null
                    ? format === "image/png"
                      ? "Lossless (PNG)"
                      : `${qualityPercent}%`
                    : generating
                      ? "Calculating…"
                      : format === "image/png"
                        ? "Lossless (PNG)"
                        : "Not generated yet"}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}

interface BatchUiItem {
  id: string;
  file: File;
  originalUrl: string;
  resizedUrl?: string;
  result?: ResizedItem;
  error?: string;
}

function revokeBatchItemUrls(items: BatchUiItem[], includeOriginal = true) {
  for (const item of items) {
    if (includeOriginal && item.originalUrl) {
      URL.revokeObjectURL(item.originalUrl);
    }
    if (item.resizedUrl) {
      URL.revokeObjectURL(item.resizedUrl);
    }
  }
}

export function ImageResizer() {
  const [mode, setMode] = useState<ResizerMode>("single");

  // Single Image State
  const [img, setImg] = useState<HTMLCanvasElement | null>(null);
  const [name, setName] = useState("image");
  const [w, setW] = useState(0);
  const [h, setH] = useState(0);
  const [wInput, setWInput] = useState("");
  const [hInput, setHInput] = useState("");
  const [lock, setLock] = useState(true);
  const [singleRatio, setSingleRatio] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [customOutputDims, setCustomOutputDims] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [fit, setFit] = useState<"cover" | "contain" | "stretch">("cover");
  const [format, setFormat] = useState<SupportedCanvasOutputType>("image/jpeg");
  const [kb, setKb] = useState<number | "">("");
  const [crop, setCrop] = useState<CropRect>({ x: 0, y: 0, width: 0, height: 0 });
  const [cropAspectKey, setCropAspectKey] = useState<CropAspectKey | "custom">("free");
  const [cropAspect, setCropAspect] = useState<number | undefined>(undefined);
  const [showCropper, setShowCropper] = useState(true);
  const [out, setOut] = useState<SingleResizerOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const [dimError, setDimError] = useState<string | null>(null);
  const [singleError, setSingleError] = useState<string | null>(null);

  // India Document Mode State
  const [selectedIndiaPreset, setSelectedIndiaPreset] = useState<IndiaDocumentSpec>(
    INDIA_DOCUMENT_PRESETS[0]!
  );

  // Batch Resizing State
  const [batchW, setBatchW] = useState(800);
  const [batchH, setBatchH] = useState(600);
  const [batchWInput, setBatchWInput] = useState("800");
  const [batchHInput, setBatchHInput] = useState("600");
  const [batchLock, setBatchLock] = useState(false);
  const [batchRatio, setBatchRatio] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [batchDimError, setBatchDimError] = useState<string | null>(null);
  const [batchFit, setBatchFit] = useState<"cover" | "contain" | "stretch">("cover");
  const [batchFormat, setBatchFormat] = useState<SupportedCanvasOutputType>("image/jpeg");
  const [batchKb, setBatchKb] = useState<number | "">("");
  const [batchResults, setBatchResults] = useState<BatchUiItem[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchZipping, setBatchZipping] = useState(false);
  const [batchZipError, setBatchZipError] = useState<string | null>(null);

  const outRef = useRef<SingleResizerOutput | null>(null);
  const batchResultsRef = useRef<BatchUiItem[]>([]);

  useEffect(() => {
    outRef.current = out;
  }, [out]);

  useEffect(() => {
    batchResultsRef.current = batchResults;
  }, [batchResults]);

  // Ensure every generated preview URL is revoked on unmount
  useEffect(() => {
    return () => {
      if (outRef.current?.url) {
        URL.revokeObjectURL(outRef.current.url);
      }
      revokeBatchItemUrls(batchResultsRef.current, true);
    };
  }, []);

  const target = kb ? Math.max(1, Math.round(kb * 1024)) : 0;

  const replaceSingleOutput = (next: SingleResizerOutput | null) => {
    setOut((prev) => {
      if (prev?.url) {
        URL.revokeObjectURL(prev.url);
      }
      return next;
    });
  };

  // Single Image Rendering Function
  const renderCurrentCrop = (scale = 1) => {
    const dimCheck = validateDimensions(w, h);
    if (!img || !dimCheck.valid) return null;
    const destW = Math.max(1, Math.round(dimCheck.width * scale));
    const destH = Math.max(1, Math.round(dimCheck.height * scale));
    const scaledDimCheck = validateDimensions(destW, destH);
    if (!scaledDimCheck.valid) return null;

    const currentCrop =
      crop.width > 0 && crop.height > 0
        ? crop
        : createDefaultCropRect(img.width, img.height, dimCheck.width / dimCheck.height);

    return applyCropAndResize(img, currentCrop, scaledDimCheck.width, scaledDimCheck.height, {
      fit,
      backgroundColor: format === "image/jpeg" ? "#ffffff" : null,
    });
  };

  const currentSettingsKey = img
    ? `${img.width}x${img.height}|${w}|${h}|${fit}|${format}|${kb === "" ? "none" : kb}|${crop.x},${crop.y},${crop.width},${crop.height}`
    : "";

  const makeSingleOutput = async (settingsKey: string): Promise<SingleResizerOutput | null> => {
    const dimCheck = validateDimensions(wInput, hInput);
    if (!img || !dimCheck.valid) return null;

    const base = renderCurrentCrop();
    if (!base) return null;

    const mk = (
      blob: Blob,
      q: number,
      scale: number,
      hits: boolean,
      width: number,
      height: number
    ): SingleResizerOutput => ({
      blob,
      url: URL.createObjectURL(blob),
      q,
      scale,
      hits,
      width,
      height,
      settingsKey,
    });

    if (!target) {
      const b = await canvasToBlob(base, {
        type: format,
        quality: 0.92,
        backgroundColor: format === "image/jpeg" ? "#ffffff" : null,
      });
      return mk(b, 0.92, 1, true, base.width, base.height);
    }

    const cache = new Map<string, { size: number; blob: Blob; width: number; height: number }>();
    const encode = async (q: number, scale: number) => {
      const key = `${q}|${scale}`;
      let cached = cache.get(key);
      if (!cached) {
        const scaledCanvas = scale === 1 ? base : renderCurrentCrop(scale);
        if (!scaledCanvas) {
          throw new Error("Invalid output dimensions during size optimization.");
        }
        const blob = await canvasToBlob(scaledCanvas, {
          type: format,
          quality: q,
          backgroundColor: format === "image/jpeg" ? "#ffffff" : null,
        });
        cached = {
          size: blob.size,
          blob,
          width: scaledCanvas.width,
          height: scaledCanvas.height,
        };
        cache.set(key, cached);
      }
      return cached;
    };

    const fitRes = await fitToTarget(encode, target);
    const final = await encode(fitRes.q, fitRes.scale);
    return mk(final.blob, fitRes.q, fitRes.scale, fitRes.hits, final.width, final.height);
  };

  useEffect(() => {
    const dimCheck = validateDimensions(wInput, hInput);
    if (!img || !dimCheck.valid || dimError) {
      setBusy(false);
      replaceSingleOutput(null);
      return;
    }

    // Immediately invalidate stale export output whenever crop or export settings change
    replaceSingleOutput(null);
    let alive = true;
    const keySnapshot = currentSettingsKey;
    const t = setTimeout(() => {
      setBusy(true);
      setSingleError(null);
      makeSingleOutput(keySnapshot)
        .then((r) => {
          if (!alive) {
            if (r?.url) URL.revokeObjectURL(r.url);
            return;
          }
          replaceSingleOutput(r);
        })
        .catch((err) => {
          if (!alive) return;
          setSingleError(err instanceof Error ? err.message : "Failed to process image.");
          replaceSingleOutput(null);
        })
        .finally(() => {
          if (alive) setBusy(false);
        });
    }, 200);

    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, w, h, wInput, hInput, fit, format, kb, crop, dimError, currentSettingsKey]);

  const dimInputCheck = validateDimensions(wInput, hInput);
  const validOut =
    out && out.settingsKey === currentSettingsKey && !dimError && dimInputCheck.valid
      ? out
      : null;

  const resetSingleImage = () => {
    setImg(null);
    setSingleError(null);
    setDimError(null);
    setCropAspectKey("free");
    setCropAspect(undefined);
    setCrop({ x: 0, y: 0, width: 0, height: 0 });
    setCustomOutputDims(false);
    replaceSingleOutput(null);
  };

  const pickSingle = async (f: File) => {
    setSingleError(null);
    try {
      const bitmap = await decodeImage(f);
      try {
        const orientedCanvas = correctImageOrientation(bitmap);
        setImg(orientedCanvas);
        setName(baseName(f.name));
        const initW = orientedCanvas.width;
        const initH = orientedCanvas.height;
        if (mode === "india") {
          const aspect = selectedIndiaPreset.width / selectedIndiaPreset.height;
          setW(selectedIndiaPreset.width);
          setH(selectedIndiaPreset.height);
          setWInput(String(selectedIndiaPreset.width));
          setHInput(String(selectedIndiaPreset.height));
          setSingleRatio({ w: selectedIndiaPreset.width, h: selectedIndiaPreset.height });
          setCustomOutputDims(true);
          setCropAspectKey("custom");
          setCropAspect(aspect);
          setCrop(createDefaultCropRect(initW, initH, aspect));
        } else {
          setW(initW);
          setH(initH);
          setWInput(String(initW));
          setHInput(String(initH));
          setSingleRatio({ w: initW, h: initH });
          setCustomOutputDims(false);
          setCropAspectKey("free");
          setCropAspect(undefined);
          setCrop(createDefaultCropRect(initW, initH));
        }
        setDimError(null);
      } finally {
        bitmap.close();
      }
    } catch (err) {
      setSingleError(err instanceof Error ? err.message : "Failed to decode image.");
    }
  };

  // Dimensions Handlers
  const handleWidthChange = (valStr: string) => {
    setWInput(valStr);
    setCustomOutputDims(true);
    const res = resolveDimensionChange(
      valStr,
      hInput,
      singleRatio.w || img?.width || 1,
      singleRatio.h || img?.height || 1,
      lock,
      "w"
    );
    if (!res.valid) {
      setDimError(res.error || "Please enter a whole number greater than or equal to 1.");
      return;
    }
    setDimError(null);
    setW(res.width);
    setH(res.height);
    if (lock) {
      setHInput(String(res.height));
    }
  };

  const handleHeightChange = (valStr: string) => {
    setHInput(valStr);
    setCustomOutputDims(true);
    const res = resolveDimensionChange(
      valStr,
      wInput,
      singleRatio.w || img?.width || 1,
      singleRatio.h || img?.height || 1,
      lock,
      "h"
    );
    if (!res.valid) {
      setDimError(res.error || "Please enter a whole number greater than or equal to 1.");
      return;
    }
    setDimError(null);
    setW(res.width);
    setH(res.height);
    if (lock) {
      setWInput(String(res.width));
    }
  };

  const handleSingleLockToggle = (checked: boolean) => {
    setLock(checked);
    const dimCheck = validateDimensions(wInput, hInput);
    if (checked && dimCheck.valid) {
      setSingleRatio({ w: dimCheck.width, h: dimCheck.height });
    }
  };

  const selectCropAspect = (key: CropAspectKey, aspect: number | undefined) => {
    setCropAspectKey(key);
    setCropAspect(aspect);
    setCustomOutputDims(false);
    if (img) {
      const nextCrop = createDefaultCropRect(img.width, img.height, aspect);
      setCrop(nextCrop);
      setW(nextCrop.width);
      setH(nextCrop.height);
      setWInput(String(nextCrop.width));
      setHInput(String(nextCrop.height));
      setSingleRatio({ w: nextCrop.width, h: nextCrop.height });
      setDimError(null);
    }
  };

  const handleCropChange = (nextCrop: CropRect) => {
    setCrop(nextCrop);
    if (!customOutputDims) {
      setW(nextCrop.width);
      setH(nextCrop.height);
      setWInput(String(nextCrop.width));
      setHInput(String(nextCrop.height));
      setSingleRatio({ w: nextCrop.width, h: nextCrop.height });
      setDimError(null);
    }
  };

  const handleResetCrop = () => {
    if (!img) return;
    const resetRect = createDefaultCropRect(img.width, img.height, cropAspect);
    setCrop(resetRect);
    if (!customOutputDims || dimError) {
      setW(resetRect.width);
      setH(resetRect.height);
      setWInput(String(resetRect.width));
      setHInput(String(resetRect.height));
      setSingleRatio({ w: resetRect.width, h: resetRect.height });
      setDimError(null);
    }
  };

  // Preset Selection Handlers
  const applyPreset = (p: Preset) => {
    const dimCheck = validateDimensions(p.w, p.h);
    const aspect = dimCheck.width / dimCheck.height;
    const matchingAspect = PREDEFINED_CROP_ASPECTS.find(
      (a) => a.aspect !== undefined && Math.abs(a.aspect - aspect) < 1e-6
    );
    setW(dimCheck.width);
    setH(dimCheck.height);
    setWInput(String(dimCheck.width));
    setHInput(String(dimCheck.height));
    setSingleRatio({ w: dimCheck.width, h: dimCheck.height });
    setCustomOutputDims(true);
    setKb(p.kb ?? "");
    setLock(false);
    setCropAspectKey(matchingAspect ? matchingAspect.key : "custom");
    setCropAspect(aspect);
    if (img) {
      setCrop(createDefaultCropRect(img.width, img.height, aspect));
    }
    setDimError(dimCheck.valid ? null : dimCheck.error || "Invalid preset dimensions.");
  };

  const applyIndiaPreset = (spec: IndiaDocumentSpec) => {
    const aspect = spec.width / spec.height;
    setSelectedIndiaPreset(spec);
    setW(spec.width);
    setH(spec.height);
    setWInput(String(spec.width));
    setHInput(String(spec.height));
    setSingleRatio({ w: spec.width, h: spec.height });
    setCustomOutputDims(true);
    setKb(spec.maxKb ?? "");
    setLock(false);
    setFormat(spec.format || "image/jpeg");
    setCropAspectKey("custom");
    setCropAspect(aspect);
    if (img) {
      setCrop(createDefaultCropRect(img.width, img.height, aspect));
    }
    setDimError(null);
  };

  // Batch Helpers
  const clearStaleBatchOutputs = () => {
    setBatchResults((prev) => {
      const hasStale = prev.some((it) => Boolean(it.resizedUrl || it.result || it.error));
      if (!hasStale) return prev;
      revokeBatchItemUrls(prev, false);
      return prev.map((it) => ({
        ...it,
        resizedUrl: undefined,
        result: undefined,
        error: undefined,
      }));
    });
    setBatchZipError(null);
  };

  const handleBatchWidthChange = (valStr: string) => {
    setBatchWInput(valStr);
    clearStaleBatchOutputs();
    const res = resolveDimensionChange(
      valStr,
      batchHInput,
      batchRatio.w,
      batchRatio.h,
      batchLock,
      "w"
    );
    if (!res.valid) {
      setBatchDimError(res.error || "Please enter a whole number greater than or equal to 1.");
      return;
    }
    setBatchDimError(null);
    setBatchW(res.width);
    setBatchH(res.height);
    if (batchLock) {
      setBatchHInput(String(res.height));
    }
  };

  const handleBatchHeightChange = (valStr: string) => {
    setBatchHInput(valStr);
    clearStaleBatchOutputs();
    const res = resolveDimensionChange(
      valStr,
      batchWInput,
      batchRatio.w,
      batchRatio.h,
      batchLock,
      "h"
    );
    if (!res.valid) {
      setBatchDimError(res.error || "Please enter a whole number greater than or equal to 1.");
      return;
    }
    setBatchDimError(null);
    setBatchW(res.width);
    setBatchH(res.height);
    if (batchLock) {
      setBatchWInput(String(res.width));
    }
  };

  const handleBatchLockToggle = (checked: boolean) => {
    setBatchLock(checked);
    const dimCheck = validateDimensions(batchWInput, batchHInput);
    if (checked && dimCheck.valid) {
      setBatchRatio({ w: dimCheck.width, h: dimCheck.height });
    }
  };

  // Batch Handlers
  const handleBatchFiles = (newFiles: File[]) => {
    if (newFiles.length === 0) return;
    revokeBatchItemUrls(batchResultsRef.current, true);
    setBatchResults(
      newFiles.map((file, idx) => ({
        id: `batch-${Date.now()}-${idx}`,
        file,
        originalUrl: URL.createObjectURL(file),
      }))
    );
    setBatchZipError(null);
  };

  const runBatchResize = async () => {
    if (batchResults.length === 0) return;
    const dimCheck = validateDimensions(batchWInput, batchHInput);
    if (!dimCheck.valid || batchDimError) {
      setBatchDimError(dimCheck.error || batchDimError || "Invalid batch dimensions.");
      return;
    }

    setBatchBusy(true);
    setBatchZipError(null);

    // Revoke and clear stale previous outputs before starting new run
    const currentSnapshot = batchResultsRef.current;
    revokeBatchItemUrls(currentSnapshot, false);
    setBatchResults(
      currentSnapshot.map((it) => ({
        ...it,
        resizedUrl: undefined,
        result: undefined,
        error: undefined,
      }))
    );

    try {
      const inputs = currentSnapshot.map((item) => ({
        file: item.file,
        id: item.id,
        customDimensions: { w: dimCheck.width, h: dimCheck.height },
        fit: batchFit,
        kb: batchKb,
        format: batchFormat,
      }));

      const results = await resizeBatch(inputs, {
        width: dimCheck.width,
        height: dimCheck.height,
        fit: batchFit,
        kb: batchKb,
        format: batchFormat,
      });

      setBatchResults((prev) =>
        prev.map((it, idx) => {
          const res = results[idx];
          if (!res || !isResizedItem(res)) {
            return {
              ...it,
              resizedUrl: undefined,
              result: undefined,
              error: res?.error || "Failed to resize image.",
            };
          }
          return {
            ...it,
            resizedUrl: URL.createObjectURL(res.blob),
            result: res,
            error: undefined,
          };
        })
      );
    } catch (err) {
      setBatchZipError(err instanceof Error ? err.message : "Batch resizing failed.");
    } finally {
      setBatchBusy(false);
    }
  };

  const handleDownloadBatchZip = async () => {
    const successfulItems = batchResults
      .map((it) => it.result)
      .filter((res): res is ResizedItem => Boolean(res));

    if (successfulItems.length === 0) return;
    setBatchZipping(true);
    setBatchZipError(null);

    try {
      const zipBlob = await createResizedZipArchive(successfulItems);
      downloadBlob(zipBlob, "resized-images.zip");
    } catch (err) {
      setBatchZipError(err instanceof Error ? err.message : "Failed to create ZIP archive.");
    } finally {
      setBatchZipping(false);
    }
  };

  // India Document Validation (uses actual non-stale exported dimensions and byte size)
  const indiaValidation = validateIndiaDocument(
    selectedIndiaPreset,
    validOut ? validOut.width : 0,
    validOut ? validOut.height : 0,
    validOut ? validOut.blob.size : 0,
    format
  );

  return (
    <Panel>
      {/* Mode Navigation Tabs */}
      <div className="mb-4 flex flex-wrap gap-2 border-b border-[#D6CCB5]/60 pb-3">
        <button
          type="button"
          onClick={() => setMode("single")}
          className={`flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${mode === "single"
            ? "bg-[#000000] text-[#FFFFFF] shadow-xs"
            : "border border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] hover:border-[#7895B2] hover:text-[#000000]"
            }`}
        >
          <Crop className="h-4 w-4" aria-hidden="true" />
          Single Image &amp; Crop
        </button>

        <button
          type="button"
          onClick={() => {
            setMode("india");
            applyIndiaPreset(selectedIndiaPreset);
          }}
          className={`flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${mode === "india"
            ? "bg-[#000000] text-[#FFFFFF] shadow-xs"
            : "border border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] hover:border-[#7895B2] hover:text-[#000000]"
            }`}
        >
          <span aria-hidden="true">🇮🇳</span>
          India Document Photo &amp; Signature
        </button>

        <button
          type="button"
          onClick={() => setMode("batch")}
          className={`flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${mode === "batch"
            ? "bg-[#000000] text-[#FFFFFF] shadow-xs"
            : "border border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] hover:border-[#7895B2] hover:text-[#000000]"
            }`}
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          Batch Resizer
        </button>
      </div>

      {/* ==================================================================== */}
      {/* MODE 1: SINGLE IMAGE & CROP                                         */}
      {/* ==================================================================== */}
      {mode === "single" && (
        <>
          <ErrorNote msg={singleError} />
          {!img ? (
            <Dropzone
              accept="image/*"
              label="Drop an image to resize or crop"
              onFiles={async ([f]) => {
                if (f) await pickSingle(f);
              }}
              sample={{
                label: "Try a sample passport photo",
                busy: sampling,
                onPick: async () => {
                  setSampling(true);
                  try {
                    await pickSingle(await loadSample("portrait"));
                  } catch (err) {
                    setSingleError(err instanceof Error ? err.message : "Failed to load sample image.");
                  } finally {
                    setSampling(false);
                  }
                },
              }}
            />
          ) : (
            <div className="grid gap-6">
              <PresetPicker w={w} h={h} kb={kb} onPick={applyPreset} />

              <div className="grid gap-6 lg:grid-cols-[1.2fr_340px]">
                {/* Visual Workspace: Interactive Cropper & Preview */}
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowCropper(!showCropper)}
                        className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${showCropper
                          ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                          : "border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] hover:border-[#7895B2] hover:text-[#000000]"
                          }`}
                      >
                        {showCropper ? "Hide Interactive Crop" : "Adjust Interactive Crop"}
                      </button>
                    </div>

                    {showCropper && (
                      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Crop aspect ratio">
                        <span className="text-[11px] font-semibold text-[#4A4740] mr-1">Aspect:</span>
                        {PREDEFINED_CROP_ASPECTS.map((btn) => {
                          const isActive = cropAspectKey === btn.key;
                          return (
                            <button
                              key={btn.key}
                              type="button"
                              aria-pressed={isActive}
                              onClick={() => selectCropAspect(btn.key, btn.aspect)}
                              className={`cursor-pointer rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors ${isActive
                                ? "border-[#000000] bg-[#E8DFCA]/60 text-[#000000]"
                                : "border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] hover:border-[#7895B2]"
                                }`}
                            >
                              {btn.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Interactive Crop UI */}
                  {showCropper && (
                    <InteractiveCropper
                      canvas={img}
                      crop={crop}
                      onChange={handleCropChange}
                      aspectRatio={cropAspect}
                      onReset={handleResetCrop}
                    />
                  )}

                  {/* Live Rendered Output Preview */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#4A4740]">
                      <span>Live Crop &amp; Resize Preview</span>
                      <span className="tabular-nums">
                        Output: {validOut ? `${validOut.width} × ${validOut.height}` : `${w} × ${h}`} px
                      </span>
                    </div>

                    <div className="grid-dots flex min-h-64 items-center justify-center rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
                      {validOut ? (
                        <img
                          src={validOut.url}
                          alt="Cropped & Resized Preview"
                          className="max-h-96 max-w-full rounded-lg border border-[#D6CCB5] shadow-sm"
                        />
                      ) : (
                        <div className="h-40 w-40 rounded-lg bg-[#E8DFCA]" />
                      )}
                    </div>
                  </div>

                  {/* Status & Size Matcher Note */}
                  <div
                    aria-live="polite"
                    className={`rounded-2xl border p-4 text-sm ${validOut && !validOut.hits
                      ? "border-[#D95338]/35 bg-[#D95338]/10 text-[#9F2D18]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000]"
                      }`}
                  >
                    {busy ? (
                      <p className="flex items-center gap-2 font-semibold text-[#000000]">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        Matching your target size…
                      </p>
                    ) : validOut ? (
                      <>
                        <p className="flex flex-wrap items-center gap-2 font-semibold tabular-nums">
                          {validOut.hits ? (
                            <Check className="h-4 w-4 text-[#000000]" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 text-[#9F2D18]" aria-hidden="true" />
                          )}
                          {fmtBytes(validOut.blob.size)}
                          {target ? (
                            validOut.hits ? (
                              <span className="text-[#4A4740]">— under your {kb} KB target</span>
                            ) : (
                              <span className="text-[#9F2D18]">— still above your {kb} KB target</span>
                            )
                          ) : (
                            <span className="text-[#4A4740]">— no target set</span>
                          )}
                        </p>
                        <p className={`mt-1 tabular-nums ${!validOut.hits ? "text-[#9F2D18]" : "text-[#4A4740]"}`}>
                          Quality {Math.round(validOut.q * 100)}%
                          {validOut.scale < 1
                            ? ` · output ${Math.round(w * validOut.scale)}×${Math.round(h * validOut.scale)} px to fit the target`
                            : target
                              ? " · full size kept"
                              : ""}
                        </p>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Right Control Sidebar */}
                <div className="grid content-start gap-4">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Width px">
                      <input
                        className={inputCls}
                        type="number"
                        min={1}
                        step={1}
                        max={16384}
                        value={wInput}
                        onChange={(e) => handleWidthChange(e.target.value)}
                      />
                    </Field>
                    <Field label="Height px">
                      <input
                        className={inputCls}
                        type="number"
                        min={1}
                        step={1}
                        max={16384}
                        value={hInput}
                        onChange={(e) => handleHeightChange(e.target.value)}
                      />
                    </Field>
                  </div>

                  {dimError && (
                    <p role="alert" className="text-xs font-semibold text-[#9F2D18]">{dimError}</p>
                  )}

                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-[#000000]">
                    <input
                      type="checkbox"
                      checked={lock}
                      onChange={(e) => handleSingleLockToggle(e.target.checked)}
                      className="accent-[#000000]"
                    />
                    Lock aspect ratio
                  </label>

                  <Field label="Fit Mode">
                    <select
                      className={inputCls}
                      value={fit}
                      onChange={(e) => setFit(e.target.value as typeof fit)}
                    >
                      <option value="cover">Crop to fill</option>
                      <option value="contain">Fit inside (white bars)</option>
                      <option value="stretch">Stretch</option>
                    </select>
                  </Field>

                  <Field label="Output Format">
                    <select
                      className={inputCls}
                      value={format}
                      onChange={(e) => setFormat(e.target.value as SupportedCanvasOutputType)}
                    >
                      <option value="image/jpeg">JPG</option>
                      <option value="image/png">PNG</option>
                      <option value="image/webp">WebP</option>
                    </select>
                  </Field>

                  <Field
                    label="Target file size (KB)"
                    hint="Tune quality and dimensions to guarantee the file stays under portal caps."
                  >
                    <div className="grid gap-2">
                      <input
                        className={inputCls}
                        type="number"
                        min={1}
                        value={kb}
                        onChange={(e) => setKb(e.target.value ? +e.target.value : "")}
                        placeholder="e.g. 50"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[10, 20, 50, 100, 200].map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={kb === v}
                            onClick={() => setKb(v)}
                            className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold tabular-nums transition-colors ${kb === v
                              ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                              : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2] hover:bg-[#FFFFFF] hover:text-[#000000]"
                              }`}
                          >
                            ≤ {v} KB
                          </button>
                        ))}
                        {kb !== "" && (
                          <button
                            type="button"
                            onClick={() => setKb("")}
                            className="cursor-pointer rounded-full border border-[#D6CCB5] bg-[#FFFFFF] px-3 py-1 text-xs font-semibold text-[#4A4740] hover:border-[#000000]/40"
                          >
                            No target
                          </button>
                        )}
                      </div>
                    </div>
                  </Field>

                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <DownloadWithInfoPopover
                      disabled={!validOut || Boolean(dimError) || !dimInputCheck.valid}
                      onDownload={() => {
                        if (validOut && !dimError && validateDimensions(wInput, hInput).valid) {
                          downloadBlob(
                            validOut.blob,
                            `${name}-${validOut.width}x${validOut.height}.${extFor(format)}`
                          );
                        }
                      }}
                      buttonText={validOut ? `Download ${fmtBytes(validOut.blob.size)}` : "Download"}
                      originalDimensions={img ? { width: img.width, height: img.height } : null}
                      outputDimensions={validOut ? { width: validOut.width, height: validOut.height } : null}
                      dimensionsValid={!dimError && dimInputCheck.valid}
                      pendingDimensions={
                        !dimError && dimInputCheck.valid
                          ? { width: dimInputCheck.width, height: dimInputCheck.height }
                          : null
                      }
                      format={format}
                      actualSizeBytes={validOut ? validOut.blob.size : null}
                      targetKb={kb}
                      qualityPercent={validOut ? Math.round(validOut.q * 100) : null}
                      generating={busy || (Boolean(img) && !dimError && dimInputCheck.valid && !validOut)}
                    />
                    <Btn variant="ghost" onClick={resetSingleImage}>
                      New image
                    </Btn>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================================================================== */}
      {/* MODE 2: INDIA DOCUMENT PHOTO & SIGNATURE                             */}
      {/* ==================================================================== */}
      {mode === "india" && (
        <div className="grid gap-6">
          <ErrorNote msg={singleError} />
          <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
            <div className="mb-3 flex items-center gap-2 border-b border-[#D6CCB5]/60 pb-2">
              <span className="text-xl">🇮🇳</span>
              <div>
                <h3 className="text-sm font-bold text-[#000000]">
                  Indian Document Photo &amp; Signature Standards
                </h3>
                <p className="text-xs text-[#4A4740]">
                  Presets for Indian ID and exam portals, clearly labeled as portal-verified, live-capture, physical print reference, or unverified.
                </p>
              </div>
            </div>

            {/* Presets Grouping */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#4A4740]">
                  Photos (Govt IDs &amp; Competitive Exams)
                </p>
                <div className="grid gap-1.5">
                  {INDIA_DOCUMENT_PRESETS.filter((p) => p.type === "photo").map((spec) => {
                    const active = selectedIndiaPreset.id === spec.id;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => applyIndiaPreset(spec)}
                        className={`flex cursor-pointer items-center justify-between rounded-xl border p-2.5 text-left text-xs transition-colors ${active
                          ? "border-[#000000] bg-[#E8DFCA]/60 font-semibold text-[#000000] shadow-xs"
                          : "border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] hover:border-[#7895B2] hover:text-[#000000]"
                          }`}
                      >
                        <span>{spec.title}</span>
                        <span className="tabular-nums font-mono text-[11px] text-[#4A4740]">
                          {spec.width}×{spec.height} px
                          {spec.maxKb ? ` · ≤${spec.maxKb}KB` : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#4A4740]">
                  Signatures (Exams &amp; Driving Licence)
                </p>
                <div className="grid gap-1.5">
                  {INDIA_DOCUMENT_PRESETS.filter((p) => p.type === "signature").map((spec) => {
                    const active = selectedIndiaPreset.id === spec.id;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => applyIndiaPreset(spec)}
                        className={`flex cursor-pointer items-center justify-between rounded-xl border p-2.5 text-left text-xs transition-colors ${active
                          ? "border-[#000000] bg-[#E8DFCA]/60 font-semibold text-[#000000] shadow-xs"
                          : "border-[#D6CCB5] bg-[#FFFFFF] text-[#4A4740] hover:border-[#7895B2] hover:text-[#000000]"
                          }`}
                      >
                        <span>{spec.title}</span>
                        <span className="tabular-nums font-mono text-[11px] text-[#4A4740]">
                          {spec.width}×{spec.height} px
                          {spec.maxKb ? ` · ≤${spec.maxKb}KB` : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {!img ? (
            <Dropzone
              accept="image/*"
              label={`Drop your ${selectedIndiaPreset.type === "photo" ? "photograph" : "signature"} to format for ${selectedIndiaPreset.title}`}
              onFiles={async ([f]) => {
                if (f) await pickSingle(f);
              }}
              sample={{
                label: "Try a sample portrait photo",
                busy: sampling,
                onPick: async () => {
                  setSampling(true);
                  try {
                    await pickSingle(await loadSample("portrait"));
                  } catch (err) {
                    setSingleError(err instanceof Error ? err.message : "Failed to load sample image.");
                  } finally {
                    setSampling(false);
                  }
                },
              }}
            />
          ) : (
            <div className="grid gap-6 lg:grid-cols-[1.2fr_340px]">
              <div className="flex flex-col gap-4">
                <InteractiveCropper
                  canvas={img}
                  crop={crop}
                  onChange={setCrop}
                  aspectRatio={selectedIndiaPreset.width / selectedIndiaPreset.height}
                  onReset={() =>
                    setCrop(
                      createDefaultCropRect(
                        img.width,
                        img.height,
                        selectedIndiaPreset.width / selectedIndiaPreset.height
                      )
                    )
                  }
                />

                <div className="flex flex-col gap-2">
                  <span className="text-xs font-semibold text-[#4A4740]">
                    Processed Result Preview ({validOut ? `${validOut.width} × ${validOut.height}` : `${w} × ${h}`} px)
                  </span>
                  <div className="grid-dots flex min-h-56 items-center justify-center rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
                    {validOut ? (
                      <img
                        src={validOut.url}
                        alt={selectedIndiaPreset.title}
                        className="max-h-80 max-w-full rounded-lg border border-[#D6CCB5] shadow-sm"
                      />
                    ) : (
                      <div className="h-32 w-32 rounded-lg bg-[#E8DFCA]" />
                    )}
                  </div>
                </div>

                {/* Compliance Verification Card */}
                <div
                  aria-live="polite"
                  className={`rounded-2xl border p-4 text-xs transition-colors ${
                    indiaValidation.officialComplianceVerified
                      ? "border-emerald-600/30 bg-emerald-500/10 text-emerald-950"
                      : indiaValidation.valid
                        ? "border-amber-600/35 bg-amber-500/10 text-amber-950"
                        : "border-[#D95338]/30 bg-[#D95338]/10 text-[#9F2D18]"
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm">
                    {indiaValidation.officialComplianceVerified ? (
                      <>
                        <ShieldCheck className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                        <span>Official Portal Compliance: Verified</span>
                      </>
                    ) : indiaValidation.valid ? (
                      <>
                        <AlertTriangle className="h-5 w-5 text-amber-700" aria-hidden="true" />
                        <span>
                          {indiaValidation.verificationStatus === "live-capture"
                            ? "Live Camera Capture Portal (Reference Match Only)"
                            : indiaValidation.verificationStatus === "physical-print-ref"
                              ? "Physical / Aspect Reference Matched (Verify Portal Upload Limits)"
                              : "Unverified Specification (Reference Match Only)"}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-5 w-5 text-[#9F2D18]" aria-hidden="true" />
                        <span>Compliance Action Required</span>
                      </>
                    )}
                  </div>

                  <p className="mt-1 font-medium">{indiaValidation.info}</p>

                  {indiaValidation.errors.map((err, i) => (
                    <p key={i} className="mt-1 font-semibold text-[#9F2D18]">
                      • {err}
                    </p>
                  ))}
                  {indiaValidation.warnings.map((warn, i) => (
                    <p key={i} className="mt-1 text-amber-900">
                      • {warn}
                    </p>
                  ))}
                </div>
              </div>

              {/* India Preset Config Sidebar */}
              <div className="grid content-start gap-4">
                <div className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] p-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-[#000000]">{selectedIndiaPreset.title}</p>
                    <span className="shrink-0 rounded-md border border-[#D6CCB5] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#4A4740]">
                      {selectedIndiaPreset.verificationStatus === "verified"
                        ? "Verified"
                        : selectedIndiaPreset.verificationStatus === "live-capture"
                          ? "Live Capture"
                          : selectedIndiaPreset.verificationStatus === "physical-print-ref"
                            ? "Print Ref"
                            : "Unverified"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[#4A4740]">
                    Required: {selectedIndiaPreset.width} × {selectedIndiaPreset.height} px
                    {selectedIndiaPreset.mm ? ` (${selectedIndiaPreset.mm})` : ""}
                  </p>
                  {selectedIndiaPreset.maxKb && (
                    <p className="text-[#4A4740]">
                      Limit: {selectedIndiaPreset.minKb ? `${selectedIndiaPreset.minKb}–` : "≤ "}
                      {selectedIndiaPreset.maxKb} KB
                    </p>
                  )}
                  {selectedIndiaPreset.note && (
                    <p className="mt-1 text-[11px] text-[#537190] font-medium">
                      Note: {selectedIndiaPreset.note}
                    </p>
                  )}
                  {selectedIndiaPreset.sourceUrl && (
                    <p className="mt-1 truncate text-[10px] text-[#4A4740]">
                      Source: {selectedIndiaPreset.sourceUrl}
                      {selectedIndiaPreset.verifiedDate ? ` · Checked ${selectedIndiaPreset.verifiedDate}` : ""}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Field label="Width px">
                    <input className={inputCls} type="number" readOnly value={w} />
                  </Field>
                  <Field label="Height px">
                    <input className={inputCls} type="number" readOnly value={h} />
                  </Field>
                </div>

                <Field label="File Format">
                  <select
                    className={inputCls}
                    value={format}
                    onChange={(e) => setFormat(e.target.value as SupportedCanvasOutputType)}
                  >
                    <option value="image/jpeg">JPG / JPEG (Standard for all Indian portals)</option>
                    <option value="image/png">PNG</option>
                  </select>
                </Field>

                <Field label="Target File Size Limit (KB)">
                  <input
                    className={inputCls}
                    type="number"
                    value={kb}
                    onChange={(e) => setKb(e.target.value ? +e.target.value : "")}
                  />
                </Field>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <DownloadWithInfoPopover
                    disabled={!validOut}
                    onDownload={() => {
                      if (validOut) {
                        downloadBlob(
                          validOut.blob,
                          `${selectedIndiaPreset.id}-${validOut.width}x${validOut.height}.${extFor(format)}`
                        );
                      }
                    }}
                    buttonText={validOut ? `Download ${fmtBytes(validOut.blob.size)}` : "Download"}
                    originalDimensions={img ? { width: img.width, height: img.height } : null}
                    outputDimensions={validOut ? { width: validOut.width, height: validOut.height } : null}
                    dimensionsValid={true}
                    pendingDimensions={{ width: selectedIndiaPreset.width, height: selectedIndiaPreset.height }}
                    format={format}
                    actualSizeBytes={validOut ? validOut.blob.size : null}
                    targetKb={kb}
                    qualityPercent={validOut ? Math.round(validOut.q * 100) : null}
                    generating={busy || (Boolean(img) && !validOut)}
                  />
                  <Btn variant="ghost" onClick={resetSingleImage}>
                    New image
                  </Btn>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODE 3: BATCH RESIZER                                               */}
      {/* ==================================================================== */}
      {mode === "batch" && (
        <div className="grid gap-6">
          <Dropzone
            accept="image/*"
            multiple
            label="Drop multiple images to batch resize"
            onFiles={handleBatchFiles}
            sample={{
              label: "Try a sample portrait photo",
              busy: sampling,
              onPick: async () => {
                setSampling(true);
                try {
                  const s = await loadSample("portrait");
                  handleBatchFiles([s]);
                } catch (err) {
                  setBatchZipError(err instanceof Error ? err.message : "Failed to load sample image.");
                } finally {
                  setSampling(false);
                }
              },
            }}
          />

          {batchResults.length > 0 && (
            <div className="grid gap-4">
              {/* Batch Configuration Bar */}
              <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#D6CCB5]/60 pb-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#4A4740]">
                    Batch Settings ({batchResults.length} images)
                  </span>
                  <Btn busy={batchBusy} disabled={Boolean(batchDimError)} onClick={runBatchResize}>
                    Resize all ({batchResults.length})
                  </Btn>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Width px">
                    <input
                      className={inputCls}
                      type="number"
                      min={1}
                      step={1}
                      max={16384}
                      value={batchWInput}
                      onChange={(e) => handleBatchWidthChange(e.target.value)}
                    />
                  </Field>
                  <Field label="Height px">
                    <input
                      className={inputCls}
                      type="number"
                      min={1}
                      step={1}
                      max={16384}
                      value={batchHInput}
                      onChange={(e) => handleBatchHeightChange(e.target.value)}
                    />
                  </Field>
                  <Field label="Fit Mode">
                    <select
                      className={inputCls}
                      value={batchFit}
                      onChange={(e) => {
                        setBatchFit(e.target.value as typeof batchFit);
                        clearStaleBatchOutputs();
                      }}
                    >
                      <option value="cover">Crop to fill</option>
                      <option value="contain">Fit inside (white bars)</option>
                      <option value="stretch">Stretch</option>
                    </select>
                  </Field>
                  <Field label="Output Format">
                    <select
                      className={inputCls}
                      value={batchFormat}
                      onChange={(e) => {
                        setBatchFormat(e.target.value as SupportedCanvasOutputType);
                        clearStaleBatchOutputs();
                      }}
                    >
                      <option value="image/jpeg">JPG</option>
                      <option value="image/png">PNG</option>
                      <option value="image/webp">WebP</option>
                    </select>
                  </Field>
                </div>

                {batchDimError && (
                  <p role="alert" className="mt-2 text-xs font-semibold text-[#9F2D18]">
                    {batchDimError}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#000000]">
                    <input
                      type="checkbox"
                      checked={batchLock}
                      onChange={(e) => handleBatchLockToggle(e.target.checked)}
                      className="accent-[#000000]"
                    />
                    Lock aspect ratio
                  </label>

                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-[#4A4740]">Target KB:</span>
                    <input
                      type="number"
                      min={1}
                      placeholder="Optional"
                      value={batchKb}
                      onChange={(e) => {
                        setBatchKb(e.target.value ? +e.target.value : "");
                        clearStaleBatchOutputs();
                      }}
                      className="w-24 rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] px-2 py-1 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Batch Cards Grid */}
              <div className="grid gap-3">
                {batchResults.map((item) => (
                  <div
                    key={item.id}
                    data-testid="resizer-card"
                    className={`rounded-2xl border p-4 transition-colors ${item.error
                      ? "border-[#D95338]/30 bg-[#D95338]/10 text-[#9F2D18]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000]"
                      }`}
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3">
                        {item.originalUrl ? (
                          <img
                            src={item.originalUrl}
                            alt={item.file.name}
                            className="h-16 w-16 rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] object-cover"
                          />
                        ) : (
                          <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-[#D6CCB5] bg-[#FFFFFF] text-xs text-[#4A4740]">
                            N/A
                          </div>
                        )}

                        <div className="min-w-0">
                          <p className="truncate font-semibold text-sm text-[#000000]">
                            {item.file.name}
                          </p>
                          <p className="text-xs text-[#4A4740]">
                            Original: {fmtBytes(item.file.size)}
                          </p>
                          {item.result && (
                            <p
                              data-testid="resized-name"
                              className="mt-0.5 truncate text-xs font-semibold text-[#000000]"
                            >
                              {item.result.name} · {item.result.resizedWidth} × {item.result.resizedHeight} px ({fmtBytes(item.result.resizedSize)})
                            </p>
                          )}
                        </div>
                      </div>

                      {item.error ? (
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#9F2D18]">
                          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{item.error}</span>
                        </div>
                      ) : item.result ? (
                        <div className="flex items-center gap-2">
                          <DownloadBtn
                            onClick={() => downloadBlob(item.result!.blob, item.result!.name)}
                          >
                            Download
                          </DownloadBtn>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              {/* ZIP Download Section */}
              {batchResults.filter((r) => Boolean(r.result)).length > 1 && (
                <div>
                  <Btn onClick={handleDownloadBatchZip} busy={batchZipping}>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Download all as ZIP ({batchResults.filter((r) => Boolean(r.result)).length} images)
                  </Btn>
                </div>
              )}

              <ErrorNote msg={batchZipError} />
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/* ---------- Format Converter ---------- */
type ConverterStatus = "pending" | "converting" | "converted" | "error";

interface ConverterFileItem {
  id: string;
  file: File;
  originalUrl: string;
  status: ConverterStatus;
  convertedUrl?: string;
  output?: ConvertedItem;
  error?: string;
}

function revokeConverterItemUrls(items: ConverterFileItem[], includeOriginal = true) {
  for (const item of items) {
    if (includeOriginal && item.originalUrl) {
      URL.revokeObjectURL(item.originalUrl);
    }
    if (item.convertedUrl) {
      URL.revokeObjectURL(item.convertedUrl);
    }
  }
}

export function FormatConverter() {
  const [items, setItems] = useState<ConverterFileItem[]>([]);
  const [to, setTo] = useState<ConversionFormat>("image/png");
  const [busy, setBusy] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);

  const itemsRef = useRef<ConverterFileItem[]>([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    return () => {
      revokeConverterItemUrls(itemsRef.current, true);
    };
  }, []);

  const handleFiles = (newFiles: File[]) => {
    if (newFiles.length === 0) return;
    revokeConverterItemUrls(itemsRef.current, true);

    const created: ConverterFileItem[] = newFiles.map((file, idx) => ({
      id: `conv-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      originalUrl: URL.createObjectURL(file),
      status: "pending",
    }));

    setItems(created);
    setBatchError(null);
    setZipError(null);
  };

  const handleClear = () => {
    revokeConverterItemUrls(itemsRef.current, true);
    setItems([]);
    setBatchError(null);
    setZipError(null);
  };

  const handleFormatChange = (nextFormat: ConversionFormat) => {
    if (nextFormat === to) return;
    setTo(nextFormat);
    setBatchError(null);
    setZipError(null);

    // Clear stale outputs so users do not download previous-format conversions
    setItems((prev) => {
      if (prev.length === 0) return prev;
      revokeConverterItemUrls(prev, false);
      return prev.map((item) => ({
        ...item,
        status: "pending",
        convertedUrl: undefined,
        output: undefined,
        error: undefined,
      }));
    });
  };

  const run = async () => {
    const current = itemsRef.current;
    if (current.length === 0) return;

    setBusy(true);
    setBatchError(null);
    setZipError(null);

    revokeConverterItemUrls(current, false);
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        status: "converting",
        convertedUrl: undefined,
        output: undefined,
        error: undefined,
      }))
    );

    try {
      const results = await convertBatch(
        current.map((item) => ({
          file: item.file,
          id: item.id,
          originalFilename: item.file.name,
        })),
        { format: to, quality: 0.92 }
      );

      setItems((prev) =>
        prev.map((item, idx) => {
          const res = results[idx];
          if (!res || !isConvertedItem(res)) {
            return {
              ...item,
              status: "error",
              convertedUrl: undefined,
              output: undefined,
              error: res?.error || "Failed to convert image.",
            };
          }

          return {
            ...item,
            status: "converted",
            convertedUrl: URL.createObjectURL(res.blob),
            output: res,
            error: undefined,
          };
        })
      );
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : "Format conversion failed.");
      setItems((prev) =>
        prev.map((item) =>
          item.status === "converting"
            ? {
                ...item,
                status: "error",
                error: err instanceof Error ? err.message : "Failed to convert image.",
              }
            : item
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const successfulOutputs = items
    .map((it) => it.output)
    .filter((out): out is ConvertedItem => Boolean(out));

  const failureCount = items.filter((it) => it.status === "error").length;

  const zip = async () => {
    if (successfulOutputs.length === 0) return;
    setZipping(true);
    setZipError(null);
    try {
      const zipBlob = await createConvertedZipArchive(successfulOutputs);
      downloadBlob(zipBlob, "converted-images.zip");
    } catch (err) {
      setZipError(err instanceof Error ? err.message : "Could not create ZIP archive.");
    } finally {
      setZipping(false);
    }
  };

  return (
    <Panel>
      <Dropzone
        accept={SUPPORTED_IMAGE_MIME_TYPES.join(",")}
        multiple
        label="Drop JPG, PNG, WebP, AVIF or BMP images to convert"
        onFiles={handleFiles}
        sample={{
          label: "Try sample images",
          busy: sampling,
          onPick: async () => {
            setSampling(true);
            setBatchError(null);
            try {
              const [a, b] = await Promise.all([loadSample("photo"), loadSample("logo")]);
              handleFiles([a, b]);
            } catch (err) {
              setBatchError(err instanceof Error ? err.message : "Could not load sample images.");
            } finally {
              setSampling(false);
            }
          },
        }}
      />

      {items.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Convert to">
            <div className="flex gap-2">
              {SUPPORTED_CONVERTER_OUTPUT_FORMATS.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={to === m}
                  onClick={() => handleFormatChange(m)}
                  className={`cursor-pointer rounded-full border px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2] ${
                    to === m
                      ? "border-[#000000] bg-[#000000] text-[#FFFFFF]"
                      : "border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#7895B2] hover:bg-[#FFFFFF] hover:text-[#000000]"
                  }`}
                >
                  {getExtensionForFormat(m).toUpperCase()}
                </button>
              ))}
            </div>
          </Field>

          <Btn busy={busy} onClick={run}>
            Convert {items.length} file{items.length > 1 ? "s" : ""}
          </Btn>
          <Btn variant="ghost" disabled={busy} onClick={handleClear}>
            Clear
          </Btn>

          <span className="text-xs text-[#4A4740]">
            {to === "image/jpeg"
              ? "JPG does not support transparency — transparent areas become white."
              : "Preserves existing transparency (opaque inputs remain opaque)."}
          </span>
        </div>
      )}

      <ErrorNote msg={batchError} />

      {failureCount > 0 && (
        <p role="status" className="rounded-2xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-2.5 text-xs font-medium text-[#9F2D18]">
          {failureCount} file{failureCount > 1 ? "s" : ""} failed to convert. Other valid files were still processed.
        </p>
      )}

      {items.length > 0 && (
        <div className="grid gap-3">
          {items.map((item) => (
            <div
              key={item.id}
              data-testid="converter-card"
              className={`flex flex-wrap items-center gap-3 rounded-2xl border p-3.5 text-sm ${
                item.status === "error"
                  ? "border-[#D95338]/30 bg-[#D95338]/10 text-[#9F2D18]"
                  : "border-[#D6CCB5] bg-[#FAF7F0] text-[#000000]"
              }`}
            >
              {item.convertedUrl ? (
                <img
                  src={item.convertedUrl}
                  alt={`Converted ${item.output?.name ?? item.file.name}`}
                  width={48}
                  height={48}
                  className="h-12 w-12 shrink-0 rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] object-cover"
                />
              ) : item.originalUrl ? (
                <img
                  src={item.originalUrl}
                  alt={`Source ${item.file.name}`}
                  width={48}
                  height={48}
                  className="h-12 w-12 shrink-0 rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] object-cover"
                />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] text-xs text-[#4A4740]">
                  N/A
                </div>
              )}

              <div className="min-w-0 flex-1">
                <p data-testid="converted-name" className="truncate font-semibold text-[#000000]">
                  {item.output ? item.output.name : item.file.name}
                </p>

                {item.status === "error" ? (
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-[#9F2D18]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{item.error}</span>
                  </p>
                ) : item.output ? (
                  <p className="mt-0.5 text-xs tabular-nums text-[#4A4740]">
                    {fmtBytes(item.output.originalSize)} → <b className="text-[#000000]">{fmtBytes(item.output.convertedSize)}</b> · {item.output.width} × {item.output.height} px · {getExtensionForFormat(item.output.format).toUpperCase()}
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs tabular-nums text-[#4A4740]">
                    {fmtBytes(item.file.size)} · {item.status === "converting" ? "Converting…" : `Ready (${getExtensionForFormat(to).toUpperCase()})`}
                  </p>
                )}
              </div>

              {item.output && (
                <DownloadBtn onClick={() => downloadBlob(item.output!.blob, item.output!.name)}>
                  Save
                </DownloadBtn>
              )}
            </div>
          ))}

          {(successfulOutputs.length > 1 || (items.length > 1 && successfulOutputs.length >= 1)) && (
            <div>
              <Btn onClick={zip} busy={zipping}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download all as ZIP ({successfulOutputs.length} file{successfulOutputs.length > 1 ? "s" : ""})
              </Btn>
            </div>
          )}

          <ErrorNote msg={zipError} />
        </div>
      )}
    </Panel>
  );
}

/* ---------- QR Code ---------- */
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

/* ---------- PDF Merger & Splitter ---------- */
export { PdfTool } from "./PdfTool";

