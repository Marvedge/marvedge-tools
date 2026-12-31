"use client";

import { useState, useRef, useEffect } from "react";
import {
  Sparkles,
  Upload,
  X,
  Copy,
  FileText,
  FileCode,
  Printer,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  CheckCircle2,
  Trash2,
  Plus,
  ShieldCheck,
  ArrowRight,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Crosshair,
  Download,
  Edit3,
  Tag,
  Sliders,
  ChevronDown,
  Circle,
  Square,
  ArrowUpRight,
  Radio,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";
const screen1 = "/samples/screen-1.png";
const screen2 = "/samples/screen-2.png";
const screen3 = "/samples/screen-3.png";
import {
  extractDataUriParts,
  formatGuideAsHtml,
  formatGuideAsMarkdown,
  formatGuideAsRichTextHtml,
  moveScreenshotItem,
  parseScreenshotGuideResponse,
  prepareScreenshotUpload,
  SCREENSHOT_GUIDE_MAX_COUNT,
  SCREENSHOT_NOTE_MAX_LENGTH,
  SCREENSHOT_PRIVACY_REMINDER,
  type GeneratedGuide,
  type GuideFormat,
  type GuideStep,
  type HotspotColor,
  type HotspotPresetColor,
  type HotspotShape,
  type HotspotSize,
  type LabelPosition,
  type LabelTheme,
  type StepAnnotation,
} from "@/lib/ai/screenshot-guide";
import { checkAiStatus } from "@/lib/ai.functions";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import type { AiGatewayResult } from "@/lib/ai/types";
import { AiStatusBanner, TurnstileWidget, isTurnstileMisconfigured } from "./AiGatewayUi";

export type {
  HotspotPresetColor,
  HotspotColor,
  HotspotShape,
  HotspotSize,
  LabelPosition,
  LabelTheme,
  StepAnnotation,
};

export const HOTSPOT_COLORS: Record<
  HotspotPresetColor,
  {
    name: string;
    hex: string;
    bg: string;
    border: string;
    ring: string;
    text: string;
  }
> = {
  blue: {
    name: "Classic Blue",
    hex: "#2563EB",
    bg: "bg-blue-600",
    border: "border-blue-400",
    ring: "ring-blue-400",
    text: "text-blue-500",
  },
  red: {
    name: "Alert Red",
    hex: "#EF4444",
    bg: "bg-red-600",
    border: "border-red-400",
    ring: "ring-red-400",
    text: "text-red-500",
  },
  green: {
    name: "Emerald",
    hex: "#10B981",
    bg: "bg-emerald-600",
    border: "border-emerald-400",
    ring: "ring-emerald-400",
    text: "text-emerald-500",
  },
  amber: {
    name: "Amber",
    hex: "#F59E0B",
    bg: "bg-amber-600",
    border: "border-amber-400",
    ring: "ring-amber-400",
    text: "text-amber-500",
  },
  purple: {
    name: "Violet",
    hex: "#8B5CF6",
    bg: "bg-purple-600",
    border: "border-purple-400",
    ring: "ring-purple-400",
    text: "text-purple-500",
  },
  black: {
    name: "Noir",
    hex: "#18181B",
    bg: "bg-stone-900",
    border: "border-stone-500",
    ring: "ring-stone-400",
    text: "text-stone-900",
  },
};

export function resolveHotspotColor(color?: string) {
  if (color && HOTSPOT_COLORS[color as HotspotPresetColor]) {
    const c = HOTSPOT_COLORS[color as HotspotPresetColor];
    return {
      name: c.name,
      hex: c.hex,
      bg: c.bg,
      border: c.border,
      ring: c.ring,
      text: c.text,
      isCustom: false,
    };
  }
  const hex = color && color.startsWith("#") ? color : "#2563EB";
  return {
    name: "Custom",
    hex,
    bg: "",
    border: "",
    ring: "",
    text: "",
    isCustom: true,
  };
}

const DEFAULT_SAMPLE_GUIDE: GeneratedGuide = {
  format: "sop",
  title: "How to connect a custom domain",
  summary:
    "Follow this quick 3-step guide to configure DNS records, route traffic, and issue automatic SSL certificates for your custom domain.",
  prerequisites: ["Access to your workspace domain settings and DNS provider"],
  steps: [
    {
      id: "step-1",
      stepNumber: 1,
      screenshotIndex: 1,
      screenshotName: "domain-settings.png",
      heading: "Navigate to Domain Settings",
      instruction: "Click on Settings in the left sidebar and select the Custom Domains tab.",
      imageUrl: screen1,
      annotation: {
        x: 82,
        y: 22,
        label: "Settings",
        color: "blue",
        shape: "circle",
        size: "md",
        labelPosition: "right",
        labelTheme: "dark",
        pulse: true,
        showStepNumber: true,
      },
    },
    {
      id: "step-2",
      stepNumber: 2,
      screenshotIndex: 2,
      screenshotName: "dns-records.png",
      heading: "Enter CNAME and TXT verification records",
      instruction: "Copy the provided DNS records into your DNS provider (Cloudflare, GoDaddy, or Namecheap).",
      imageUrl: screen2,
      annotation: {
        x: 50,
        y: 48,
        label: "Verify DNS",
        color: "amber",
        shape: "box",
        size: "md",
        labelPosition: "top",
        labelTheme: "dark",
        pulse: true,
        showStepNumber: true,
      },
    },
    {
      id: "step-3",
      stepNumber: 3,
      screenshotIndex: 3,
      screenshotName: "activate-ssl.png",
      heading: "Confirm and activate SSL certification",
      instruction: "Click Verify Domain to activate automated TLS certificate provisioning.",
      imageUrl: screen3,
      annotation: {
        x: 78,
        y: 76,
        label: "Verify Domain",
        color: "green",
        shape: "circle",
        size: "md",
        labelPosition: "right",
        labelTheme: "dark",
        pulse: true,
        showStepNumber: true,
      },
    },
  ],
  verification: "Domain status shows verified with an active TLS certificate.",
};

interface ShotItem {
  id: string;
  url: string;
  name: string;
  mimeType?: "image/png" | "image/jpeg" | "image/webp";
  width?: number;
  height?: number;
  originalBytes?: number;
  compressedBytes?: number;
  resized?: boolean;
  note?: string;
}

export function ScreenshotGuide() {
  const [shots, setShots] = useState<ShotItem[]>([
    { id: "s1", url: screen1, name: "domain-settings.png", mimeType: "image/png" },
    { id: "s2", url: screen2, name: "dns-records.png", mimeType: "image/png" },
    { id: "s3", url: screen3, name: "activate-ssl.png", mimeType: "image/png" },
  ]);
  const [goalContext, setGoalContext] = useState("How to connect a custom domain");
  const [outputStyle, setOutputStyle] = useState<GuideFormat>("sop");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [guide, setGuide] = useState<GeneratedGuide>(DEFAULT_SAMPLE_GUIDE);
  const [toast, setToast] = useState<{ message: string; variant: "success" | "error" } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [draggedShotIdx, setDraggedShotIdx] = useState<number | null>(null);
  const [activeDragStep, setActiveDragStep] = useState<number | null>(null);
  const [expandedPropsStep, setExpandedPropsStep] = useState<number | null>(null);
  const [hexColorDrafts, setHexColorDrafts] = useState<Record<number, string>>({});
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus | null>(null);
  const [botToken, setBotToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropzoneRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    checkAiStatus()
      .then((status) => {
        if (mountedRef.current) {
          setGatewayStatus(status);
        }
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  // Helper: update any property of a step's annotation
  const updateStepAnnotation = (stepIdx: number, patch: Partial<StepAnnotation>) => {
    setGuide((prev) => {
      const copy = [...prev.steps];
      if (copy[stepIdx]) {
        const current = copy[stepIdx].annotation || {
          x: 50,
          y: 50,
          label: `Action ${stepIdx + 1}`,
          color: "blue",
          shape: "circle",
          size: "md",
          labelPosition: "right",
          labelTheme: "dark",
          pulse: true,
          showStepNumber: true,
        };
        copy[stepIdx] = {
          ...copy[stepIdx],
          annotation: {
            ...current,
            ...patch,
          },
        };
      }
      return { ...prev, steps: copy };
    });
  };

  // Helper: toggle / remove hotspot
  const toggleHotspot = (stepIdx: number) => {
    setGuide((prev) => {
      const copy = [...prev.steps];
      if (copy[stepIdx]) {
        if (copy[stepIdx].annotation) {
          copy[stepIdx] = { ...copy[stepIdx], annotation: undefined };
          showToast(`Removed hotspot from step ${stepIdx + 1}`);
        } else {
          copy[stepIdx] = {
            ...copy[stepIdx],
            annotation: {
              x: 50,
              y: 50,
              label: `Action ${stepIdx + 1}`,
              color: "blue",
              shape: "circle",
              size: "md",
              labelPosition: "right",
              labelTheme: "dark",
              pulse: true,
              showStepNumber: true,
            },
          };
          showToast(`Added hotspot to step ${stepIdx + 1}`);
        }
      }
      return { ...prev, steps: copy };
    });
  };

  // Toast timer
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const showToast = (message: string, variant: "success" | "error" = "success") =>
    setToast({ message, variant });

  const updateShotNote = (shotId: string, nextNote: string) => {
    const bounded = nextNote.slice(0, SCREENSHOT_NOTE_MAX_LENGTH);
    setShots((prev) =>
      prev.map((shot) => (shot.id === shotId ? { ...shot, note: bounded } : shot)),
    );
  };

  const handleFiles = async (files: FileList | File[]) => {
    const rawFiles = Array.from(files);
    if (!rawFiles.length) return;

    setErrorMessage(null);
    const remainingSlots = SCREENSHOT_GUIDE_MAX_COUNT - shots.length;
    if (remainingSlots <= 0) {
      const limitMsg = `Maximum limit of ${SCREENSHOT_GUIDE_MAX_COUNT} screenshots reached.`;
      setErrorMessage(limitMsg);
      showToast(limitMsg);
      return;
    }

    const candidates = rawFiles.slice(0, remainingSlots);
    const skippedCount = rawFiles.length - candidates.length;
    const preparedShots: ShotItem[] = [];
    const rejectionReasons: string[] = [];

    for (let i = 0; i < candidates.length; i++) {
      const file = candidates[i]!;
      try {
        const prepared = await prepareScreenshotUpload(file, `shot-${i + 1}`);
        preparedShots.push(prepared);
      } catch (err) {
        rejectionReasons.push(
          err instanceof Error ? err.message : `Failed to process "${file.name}".`,
        );
      }
    }

    if (preparedShots.length > 0) {
      setShots((prev) => [...prev, ...preparedShots]);
      const resizedCount = preparedShots.filter((s) => s.resized).length;
      showToast(
        resizedCount > 0
          ? `Added ${preparedShots.length} screenshot${preparedShots.length > 1 ? "s" : ""} (resized locally for vision analysis).`
          : `Added ${preparedShots.length} screenshot${preparedShots.length > 1 ? "s" : ""}.`,
      );
    }

    if (rejectionReasons.length > 0 || skippedCount > 0) {
      const parts = [...rejectionReasons];
      if (skippedCount > 0) {
        parts.push(
          `Skipped ${skippedCount} extra file(s) beyond the ${SCREENSHOT_GUIDE_MAX_COUNT}-screenshot limit.`,
        );
      }
      setErrorMessage(parts.join(" "));
      if (preparedShots.length === 0) {
        showToast(parts[0]!);
      }
    }
  };

  const handleFilesRef = useRef(handleFiles);
  useEffect(() => {
    handleFilesRef.current = handleFiles;
  });

  // Clipboard Paste Support (Ctrl+V)
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        await handleFilesRef.current(files);
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, []);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const removeShot = (index: number) => {
    setShots((prev) => prev.filter((_, i) => i !== index));
    setErrorMessage(null);
  };

  const reorderShots = (fromIdx: number, toIdx: number) => {
    setShots((prev) => moveScreenshotItem(prev, fromIdx, toIdx));
  };

  // Reordering thumbnails
  const handleThumbnailDragStart = (idx: number) => {
    setDraggedShotIdx(idx);
  };

  const handleThumbnailDrop = (dropIdx: number) => {
    if (draggedShotIdx === null || draggedShotIdx === dropIdx) return;
    reorderShots(draggedShotIdx, dropIdx);
    setDraggedShotIdx(null);
  };

  // Free cursor dragging for highlight pins
  const updatePinCoordinates = (stepIndex: number, clientX: number, clientY: number, containerRect: DOMRect) => {
    const rawX = ((clientX - containerRect.left) / containerRect.width) * 100;
    const rawY = ((clientY - containerRect.top) / containerRect.height) * 100;
    const x = Math.max(3, Math.min(97, Math.round(rawX)));
    const y = Math.max(4, Math.min(96, Math.round(rawY)));

    setGuide((prev) => {
      const copy = { ...prev };
      const updatedSteps = [...copy.steps];
      if (updatedSteps[stepIndex]) {
        updatedSteps[stepIndex] = {
          ...updatedSteps[stepIndex],
          annotation: {
            ...updatedSteps[stepIndex].annotation,
            x,
            y,
            label: updatedSteps[stepIndex].annotation?.label ?? `Action ${stepIndex + 1}`,
          },
        };
      }
      return { ...copy, steps: updatedSteps };
    });
  };

  const handlePinPointerDown = (stepIndex: number, e: React.PointerEvent<HTMLDivElement>) => {
    // If user clicked inside a text input or badge, do not drag the pin!
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.closest("input")) {
      return;
    }
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveDragStep(stepIndex);
    updatePinCoordinates(stepIndex, e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
  };

  const handlePinPointerMove = (stepIndex: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (activeDragStep !== stepIndex) return;
    updatePinCoordinates(stepIndex, e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
  };

  const handlePinPointerUp = (stepIndex: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (activeDragStep === stepIndex) {
      setActiveDragStep(null);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch { }
      showToast(`Highlight pin placed!`);
    }
  };

  // Add / Delete step controls
  const deleteStep = (stepIdx: number) => {
    if (guide.steps.length <= 1) {
      showToast("A guide requires at least one step.");
      return;
    }
    setGuide((prev) => {
      const filtered = prev.steps.filter((_, i) => i !== stepIdx);
      const renumbered = filtered.map((s, idx) => ({ ...s, stepNumber: idx + 1 }));
      return { ...prev, steps: renumbered };
    });
    showToast(`Removed step ${stepIdx + 1}`);
  };

  const addStepAfter = (stepIdx: number) => {
    const targetShot = shots[stepIdx + 1] ?? shots[shots.length - 1];
    setGuide((prev) => {
      const newStep: GuideStep = {
        id: `step-${Date.now()}`,
        stepNumber: stepIdx + 2,
        ...(targetShot
          ? {
              screenshotIndex:
                (shots.findIndex((s) => s.id === targetShot.id) + 1) || stepIdx + 2,
              screenshotName: targetShot.name,
            }
          : {}),
        heading: "Next action step",
        instruction: "Click on the designated button to proceed with configuration.",
        imageUrl: targetShot?.url || screen1,
        annotation: {
          x: 50,
          y: 50,
          label: `Action ${stepIdx + 2}`,
          color: "blue",
          shape: "circle",
          size: "md",
          labelPosition: "right",
          labelTheme: "dark",
          pulse: true,
          showStepNumber: true,
        },
      };
      const copy = [...prev.steps];
      copy.splice(stepIdx + 1, 0, newStep);
      const renumbered = copy.map((s, idx) => ({ ...s, stepNumber: idx + 1 }));
      return { ...prev, steps: renumbered };
    });
    showToast(`Added new step after step ${stepIdx + 1}`);
  };

  // Generate with multimodal AI vision in exact screenshot sequence
  const handleGenerate = async () => {
    if (isTurnstileMisconfigured(gatewayStatus)) {
      const msg = "Bot verification is required by the server, but no public Turnstile site key is configured.";
      setErrorMessage(msg);
      showToast(msg);
      return;
    }
    if (!shots.length) {
      const msg = "Please upload at least 1 screenshot.";
      setErrorMessage(msg);
      showToast(msg);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setErrorMessage(null);
    let visionAttempted = false;

    try {
      // Ensure every submitted screenshot (including sample URLs) is resized/compressed client-side before state storage and upload
      const preparedShots: ShotItem[] = [];
      let didResizePendingShots = false;
      for (let i = 0; i < shots.length; i++) {
        const shot = shots[i]!;
        if (extractDataUriParts(shot.url, shot.mimeType) && shot.width && shot.width <= 1280 && (!shot.height || shot.height <= 1280)) {
          preparedShots.push(shot);
          continue;
        }
        const fetched = await fetch(shot.url, { signal: controller.signal });
        if (!fetched.ok) {
          throw new Error(`Unable to read screenshot ${i + 1} (${shot.name}) before resizing.`);
        }
        const blob = await fetched.blob();
        const fileBytes = new Uint8Array(await blob.arrayBuffer());
        const file = new File([fileBytes], shot.name, { type: blob.type || shot.mimeType || "image/png" });
        const resizedShot = await prepareScreenshotUpload(file, shot.id);
        preparedShots.push({ ...resizedShot, id: shot.id, name: shot.name, note: shot.note });
        didResizePendingShots = true;
      }

      if (controller.signal.aborted || !mountedRef.current) return;
      if (didResizePendingShots) {
        setShots(preparedShots);
      }

      const payloadImages = preparedShots.map((shot) => {
        const parts = extractDataUriParts(shot.url, shot.mimeType);
        if (!parts) {
          throw new Error(`Screenshot "${shot.name}" must be a resized PNG, JPG, or WebP image.`);
        }
        return {
          data: parts.base64Data,
          mime: parts.mimeType,
          name: shot.name,
          ...(shot.note?.trim() ? { note: shot.note.trim() } : {}),
        };
      });

      visionAttempted = true;
      const response = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "vision",
          tool: "screenshot-to-guide",
          format: outputStyle,
          goal: goalContext.trim(),
          images: payloadImages,
          ...(botToken ? { botToken } : {}),
        }),
        signal: controller.signal,
      });

      if (controller.signal.aborted || !mountedRef.current) return;

      const rawBody = await response.text();
      let parsedEnvelope: AiGatewayResult<{ text: string }> | null = null;
      try {
        const json = JSON.parse(rawBody) as AiGatewayResult<{ text: string }>;
        if (json && typeof json === "object" && "ok" in json) {
          parsedEnvelope = json;
        }
      } catch {
        parsedEnvelope = null;
      }

      if (!parsedEnvelope) {
        throw new Error(
          !response.ok
            ? `AI vision gateway returned HTTP ${response.status}. Please retry.`
            : "Received an invalid response from the AI vision gateway.",
        );
      }

      if (!parsedEnvelope.ok) {
        const retrySuffix = parsedEnvelope.error.retryAfter
          ? ` (Retry after ${parsedEnvelope.error.retryAfter}s)`
          : "";
        throw new Error(`${parsedEnvelope.error.message}${retrySuffix}`);
      }

      const nextGuide = parseScreenshotGuideResponse(
        parsedEnvelope.data.text,
        preparedShots.map((s) => ({ url: s.url, name: s.name, note: s.note })),
        outputStyle,
        goalContext,
      );

      setGuide(nextGuide);
      showToast(
        `${outputStyle === "sop" ? "SOP" : "Tutorial"} guide generated across ${preparedShots.length} screenshot${preparedShots.length > 1 ? "s" : ""}!`,
      );
    } catch (err) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : "Unable to analyze screenshots right now. Please try again.";
      setErrorMessage(message);
      showToast(message, "error");
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        if (visionAttempted && gatewayStatus?.botProtectionRequired) {
          setBotToken("");
          setTurnstileResetKey((k) => k + 1);
        }
        setBusy(false);
      }
    }
  };

  // EXPORT 1: COPY AS MARKDOWN (SOP or Tutorial format)
  const exportCopyMarkdown = async (targetFormat: GuideFormat = outputStyle) => {
    const text = formatGuideAsMarkdown(guide, targetFormat);
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      const msg =
        "Clipboard access is unavailable in this browser. Use the .md or HTML download buttons instead.";
      setErrorMessage(msg);
      showToast(msg, "error");
      return;
    }

    try {
      await clipboard.writeText(text);
      setErrorMessage(null);
      showToast(`Copied ${targetFormat === "sop" ? "SOP" : "Tutorial"} Markdown!`, "success");
    } catch {
      const msg =
        "Could not copy Markdown to clipboard (permission denied or blocked). Use the .md download button instead.";
      setErrorMessage(msg);
      showToast(msg, "error");
    }
  };

  // EXPORT 1B: DOWNLOAD .MD FILE (SOP or Tutorial format)
  const exportDownloadMarkdown = (targetFormat: GuideFormat = outputStyle) => {
    const md = formatGuideAsMarkdown(guide, targetFormat);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const slug = guide.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "guide";
    a.download = `${slug}-${targetFormat}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Downloaded ${targetFormat === "sop" ? "SOP" : "Tutorial"} Markdown (.md)!`);
  };

  // EXPORT 2: COPY RICH TEXT (HTML with styling for Google Docs / Word)
  const exportCopyRichText = async (targetFormat: GuideFormat = outputStyle) => {
    const html = formatGuideAsRichTextHtml(guide, targetFormat);
    const plainText = formatGuideAsMarkdown(guide, targetFormat);
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;

    if (!clipboard) {
      const msg =
        "Clipboard access is unavailable in this browser. Use the .md or HTML download buttons instead.";
      setErrorMessage(msg);
      showToast(msg, "error");
      return;
    }

    if (typeof clipboard.write === "function" && typeof ClipboardItem !== "undefined") {
      try {
        const blobHtml = new Blob([html], { type: "text/html" });
        const blobText = new Blob([plainText], { type: "text/plain" });
        await clipboard.write([
          new ClipboardItem({
            "text/html": blobHtml,
            "text/plain": blobText,
          }),
        ]);
        setErrorMessage(null);
        showToast("Copied Rich Text! Ready to paste into Google Docs or Word.", "success");
        return;
      } catch {
        // Fall through to verified writeText fallback only if available
      }
    }

    if (typeof clipboard.writeText === "function") {
      try {
        await clipboard.writeText(plainText);
        setErrorMessage(null);
        showToast("Copied plain-text Markdown fallback to clipboard!", "success");
        return;
      } catch {
        // Fall through to explicit error reporting below
      }
    }

    const msg =
      "Could not copy Rich Text to clipboard (permission denied or unsupported). Use the .md or HTML download buttons instead.";
    setErrorMessage(msg);
    showToast(msg, "error");
  };

  // EXPORT 3: DOWNLOAD STANDALONE HTML (SOP or Tutorial format)
  const exportDownloadHtml = (targetFormat: GuideFormat = outputStyle) => {
    const fullHtml = formatGuideAsHtml(guide, targetFormat);
    const blob = new Blob([fullHtml], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const slug = guide.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "guide";
    a.download = `${slug}-${targetFormat}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Downloaded ${targetFormat === "sop" ? "SOP" : "Tutorial"} HTML guide!`);
  };

  const exportPrintPdf = () => {
    window.print();
  };

  return (
    <div className="relative mx-auto max-w-6xl w-full px-4 py-8">
      {/* Toast Notification */}
      {toast && (
        <div
          role={toast.variant === "error" ? "status" : "status"}
          data-toast-variant={toast.variant}
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold shadow-2xl animate-in fade-in slide-in-from-bottom-3 duration-200 ${
            toast.variant === "error"
              ? "border-rose-700 bg-rose-950 text-rose-50"
              : "border-[#000000] bg-[#000000] text-[#FAF7F0]"
          }`}
        >
          {toast.variant === "error" ? (
            <AlertTriangle className="h-4 w-4 text-rose-300" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-blue-400" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void handleFiles(e.target.files);
            e.target.value = "";
          }
        }}
      />

      {/* Header Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D6CCB5] bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 border border-blue-100">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-extrabold text-[#1A1917] tracking-tight">
              Screenshot to step-by-step guide
            </h1>
            <p className="text-xs text-[#78716C]">
              Transform sequential screen grabs into polished, annotated visual SOPs
            </p>
          </div>
        </div>

        {/* Badges on right */}
        <div className="flex items-center gap-2 text-xs font-semibold text-[#78716C]">
          <span className="rounded-full bg-[#FAF7F0] border border-[#D6CCB5] px-2.5 py-1 text-[#1A1917]">
            Free
          </span>
          <span>•</span>
          <span className="rounded-full bg-[#FAF7F0] border border-[#D6CCB5] px-2.5 py-1 text-[#1A1917]">
            No sign-up
          </span>
          <span>•</span>
          <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-1 text-blue-700 font-bold">
            Fair-use limits
          </span>
        </div>
      </div>

      {/* Main 2-Column Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* 1. INPUT BOX (Left Column - approx 5 cols) */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-3xl border border-[#D6CCB5] bg-white p-6 shadow-sm">
            {/* Header + Privacy Badge */}
            <div className="flex items-center justify-between mb-3">
              <label className="text-xs font-bold text-[#1A1917] uppercase tracking-wider">
                Screenshots ({shots.length}/{SCREENSHOT_GUIDE_MAX_COUNT})
              </label>
              <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5">
                <ShieldCheck className="h-3 w-3" />
                <span>Never stored · Resized ≤1280px</span>
              </div>
            </div>

            {/* Multi-Image Dropzone with Ctrl+V Support */}
            <div
              ref={dropzoneRef}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`relative rounded-2xl border-2 border-dashed p-6 text-center transition-all duration-200 ${isDragging
                  ? "border-blue-500 bg-blue-50/50"
                  : "border-[#D6CCB5] bg-[#FAF7F0]/40 hover:border-blue-400 hover:bg-[#FAF7F0]"
                }`}
            >
              <div
                onClick={() => fileInputRef.current?.click()}
                className="mx-auto mb-3 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-blue-50 text-blue-600 border border-blue-100 hover:scale-105 transition"
              >
                <Upload className="h-5 w-5" />
              </div>
              <p className="text-xs md:text-sm font-medium text-[#1A1917]">
                Drop screenshots here, or{" "}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="font-bold text-blue-600 hover:underline"
                >
                  browse
                </button>
              </p>
              <p className="mt-1 text-[11px] text-[#78716C]">
                PNG, JPG or WebP in step order • <kbd className="rounded bg-white px-1.5 py-0.5 text-[10px] font-mono border border-[#D6CCB5]">Ctrl+V</kbd> paste supported
              </p>
            </div>

            {/* Privacy Reminder (Private data + No persistent storage) */}
            <div
              role="note"
              className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
              <span>{SCREENSHOT_PRIVACY_REMINDER}</span>
            </div>

            {/* Error Alert */}
            {errorMessage && (
              <div
                role="alert"
                className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
              >
                <span>{errorMessage}</span>
                <button
                  type="button"
                  onClick={() => setErrorMessage(null)}
                  className="shrink-0 text-rose-700 hover:text-rose-950"
                  aria-label="Dismiss error"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Sortable Thumbnail Strip */}
            {shots.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-[#78716C]">
                    Drag or use arrows to reorder sequence:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShots([]);
                      setErrorMessage(null);
                    }}
                    className="text-[11px] text-red-600 hover:underline"
                  >
                    Clear all
                  </button>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                  {shots.map((shot, idx) => (
                    <div
                      key={shot.id}
                      draggable
                      onDragStart={() => handleThumbnailDragStart(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleThumbnailDrop(idx)}
                      className={`group relative aspect-video cursor-grab overflow-hidden rounded-xl border bg-black shadow-xs transition active:cursor-grabbing ${draggedShotIdx === idx ? "opacity-40 border-blue-500" : "border-[#D6CCB5]"
                        }`}
                      title={`${shot.name} — Drag or use arrows to reorder`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={shot.url}
                        alt={`Step ${idx + 1}: ${shot.name}`}
                        className="h-full w-full object-cover"
                      />
                      {/* Step Number Badge */}
                      <span className="absolute bottom-1 left-1 flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white shadow-xs">
                        {idx + 1}
                      </span>
                      {/* Reorder Controls */}
                      <div className="absolute bottom-1 right-1 flex items-center gap-0.5 opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => reorderShots(idx, idx - 1)}
                          aria-label={`Move screenshot ${idx + 1} earlier`}
                          title="Move earlier"
                          className="flex h-4 w-4 items-center justify-center rounded bg-black/80 text-white disabled:opacity-30"
                        >
                          <ChevronLeft className="h-2.5 w-2.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === shots.length - 1}
                          onClick={() => reorderShots(idx, idx + 1)}
                          aria-label={`Move screenshot ${idx + 1} later`}
                          title="Move later"
                          className="flex h-4 w-4 items-center justify-center rounded bg-black/80 text-white disabled:opacity-30"
                        >
                          <ChevronRight className="h-2.5 w-2.5" />
                        </button>
                      </div>
                      {/* Remove Button */}
                      <button
                        type="button"
                        onClick={() => removeShot(idx)}
                        aria-label={`Remove screenshot ${idx + 1}`}
                        className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/75 text-white opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        title="Remove screenshot"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Per-Screenshot Context Notes (Optional, <= 200 chars) */}
                <div className="mt-3 space-y-2 border-t border-[#EFECE6] pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[#1A1917]">
                      Per-screenshot context notes{" "}
                      <span className="font-normal text-[#78716C]">(Optional)</span>
                    </span>
                    <span className="text-[10px] text-[#78716C]">
                      Max {SCREENSHOT_NOTE_MAX_LENGTH} chars/note
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {shots.map((shot, idx) => {
                      const noteVal = shot.note ?? "";
                      return (
                        <div key={`note-${shot.id}`} className="flex items-center gap-2">
                          <label
                            htmlFor={`shot-note-${shot.id}`}
                            className="w-28 shrink-0 truncate text-[11px] font-medium text-[#4A4740]"
                            title={`Screenshot ${idx + 1}: ${shot.name}`}
                          >
                            {idx + 1}. {shot.name}
                          </label>
                          <div className="relative flex-1">
                            <input
                              id={`shot-note-${shot.id}`}
                              type="text"
                              maxLength={SCREENSHOT_NOTE_MAX_LENGTH}
                              value={noteVal}
                              onChange={(e) => updateShotNote(shot.id, e.target.value)}
                              placeholder="Optional note: what happens here?"
                              aria-label={`Context note for screenshot ${idx + 1} (${shot.name})`}
                              className="w-full rounded-lg border border-[#D6CCB5] bg-white px-2.5 py-1.5 pr-12 text-xs text-[#1A1917] placeholder:text-[#9E988D] focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[10px] text-[#78716C]">
                              {noteVal.length}/{SCREENSHOT_NOTE_MAX_LENGTH}
                            </span>
                          </div>
                          {noteVal.length > 0 && (
                            <button
                              type="button"
                              onClick={() => updateShotNote(shot.id, "")}
                              aria-label={`Clear note for screenshot ${idx + 1}`}
                              title="Clear note"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#D6CCB5] bg-white text-[#4A4740] hover:border-red-300 hover:bg-red-50 hover:text-red-600"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Guide Goal / Context (Optional) Single Line */}
            <div className="mt-5">
              <label className="block text-xs font-bold text-[#1A1917] mb-1.5">
                Guide Goal / Context <span className="font-normal text-[#78716C]">(Optional)</span>
              </label>
              <input
                type="text"
                value={goalContext}
                onChange={(e) => setGoalContext(e.target.value)}
                placeholder="e.g. How to export a CSV report in Stripe"
                className="w-full rounded-xl border border-[#D6CCB5] bg-white px-3.5 py-2.5 text-xs md:text-sm text-[#1A1917] placeholder:text-[#9E988D] focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>

            {/* Output Format Pills (SOP & Tutorial) */}
            <div className="mt-5">
              <label className="block text-xs font-bold text-[#1A1917] mb-2 uppercase tracking-wider">
                Output Format
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#EFECE6]/85 border border-[#DDD7CC] shadow-inner">
                {/* SOP */}
                <button
                  type="button"
                  aria-pressed={outputStyle === "sop"}
                  onClick={() => {
                    setOutputStyle("sop");
                    setGuide((prev) => ({ ...prev, format: "sop" }));
                  }}
                  className={`flex flex-col items-center justify-center rounded-xl py-2.5 px-2 text-center transition-all duration-150 active:scale-[0.97] ${
                    outputStyle === "sop"
                      ? "bg-white text-[#1A1917] shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04),inset_0_1px_0.5px_rgba(255,255,255,0.95)] border border-black/[0.04]"
                      : "text-[#57534E] hover:text-[#1A1917] hover:bg-white/50 border border-transparent"
                  }`}
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <FileText className={`h-3.5 w-3.5 transition-colors ${outputStyle === "sop" ? "text-blue-600" : "text-[#78716C]"}`} />
                    <span className="text-xs font-semibold tracking-tight">SOP / Doc</span>
                  </div>
                  <span className={`text-[10px] mt-0.5 transition-colors ${outputStyle === "sop" ? "text-[#78716C] font-medium" : "text-[#9E988D]"}`}>
                    Operational procedure
                  </span>
                </button>

                {/* Tutorial */}
                <button
                  type="button"
                  aria-pressed={outputStyle === "tutorial"}
                  onClick={() => {
                    setOutputStyle("tutorial");
                    setGuide((prev) => ({ ...prev, format: "tutorial" }));
                  }}
                  className={`flex flex-col items-center justify-center rounded-xl py-2.5 px-2 text-center transition-all duration-150 active:scale-[0.97] ${
                    outputStyle === "tutorial"
                      ? "bg-white text-[#1A1917] shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04),inset_0_1px_0.5px_rgba(255,255,255,0.95)] border border-black/[0.04]"
                      : "text-[#57534E] hover:text-[#1A1917] hover:bg-white/50 border border-transparent"
                  }`}
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <BookOpen className={`h-3.5 w-3.5 transition-colors ${outputStyle === "tutorial" ? "text-blue-600" : "text-[#78716C]"}`} />
                    <span className="text-xs font-semibold tracking-tight">Tutorial</span>
                  </div>
                  <span className={`text-[10px] mt-0.5 transition-colors ${outputStyle === "tutorial" ? "text-[#78716C] font-medium" : "text-[#9E988D]"}`}>
                    Guided walkthrough
                  </span>
                </button>
              </div>
            </div>

            {/* "Generate Guide" CTA Button */}
            <div className="mt-6 space-y-3">
              <AiStatusBanner status={gatewayStatus} />
              {gatewayStatus?.botProtectionRequired && (
                <TurnstileWidget
                  required={gatewayStatus.botProtectionRequired}
                  siteKey={gatewayStatus.turnstileSiteKey}
                  onToken={setBotToken}
                  resetKey={turnstileResetKey}
                />
              )}
              <button
                type="button"
                disabled={busy || !shots.length}
                onClick={handleGenerate}
                className="w-full relative flex items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-b from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] px-6 py-3.5 text-sm font-semibold tracking-[-0.01em] text-white shadow-[0_2px_4px_rgba(37,99,235,0.2),0_6px_14px_rgba(37,99,235,0.25),inset_0_1px_0.5px_rgba(255,255,255,0.35)] hover:shadow-[0_4px_8px_rgba(37,99,235,0.25),0_8px_18px_rgba(37,99,235,0.3),inset_0_1px_0.5px_rgba(255,255,255,0.4)] active:scale-[0.985] active:brightness-95 transition-all duration-150 ease-out disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100 disabled:shadow-none"
              >
                <Sparkles className={`h-4 w-4 text-white/90 ${busy ? "animate-spin" : ""}`} />
                <span>{busy ? "Analyzing UI & Writing Steps..." : "Generate Guide"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setOutputStyle("sop");
                  setGoalContext("How to connect a custom domain");
                  setGuide(DEFAULT_SAMPLE_GUIDE);
                  setShots([
                    { id: "s1", url: screen1, name: "domain-settings.png", mimeType: "image/png" },
                    { id: "s2", url: screen2, name: "dns-records.png", mimeType: "image/png" },
                    { id: "s3", url: screen3, name: "activate-ssl.png", mimeType: "image/png" },
                  ]);
                  showToast("Loaded instant 3-step domain sample guide!");
                }}
                className="w-full text-center text-xs font-medium text-[#78716C] hover:text-[#1A1917] transition-colors py-1"
              >
                Reset to instant 3-step sample demo →
              </button>
            </div>
          </div>
        </div>

        {/* 2. OUTPUT WORKSPACE (Right Column - approx 7 cols) */}
        <div className="lg:col-span-7">
          <div className="rounded-3xl border border-[#D6CCB5] bg-white p-6 md:p-8 shadow-sm space-y-6">
            {/* Top Workspace Header & One-Click Export Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EFECE6] pb-4">
              <div>
                <span className="text-[11px] font-bold tracking-widest text-[#78716C] uppercase">
                  OUTPUT WORKSPACE
                </span>
                <p className="text-xs text-[#78716C]">
                  Click on any text or screenshot to edit instructions & reposition action pins
                </p>
              </div>

              {/* One-Click Export Bar */}
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGenerate}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1917] hover:border-[#000000] hover:bg-[#FAF7F0] transition active:scale-95 shadow-xs disabled:opacity-50"
                  title="Regenerate guide steps with AI"
                >
                  <RotateCcw className={`h-3.5 w-3.5 ${busy ? "animate-spin text-orange-600" : ""}`} />
                  <span>Regenerate Guide</span>
                </button>

                <button
                  type="button"
                  onClick={() => void exportCopyMarkdown(outputStyle)}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1917] hover:border-[#000000] hover:bg-[#FAF7F0] transition active:scale-95 shadow-xs"
                  title="Copy SOP or Tutorial as Markdown"
                >
                  <FileCode className="h-3.5 w-3.5 text-blue-600" />
                  <span>Copy Markdown</span>
                </button>

                <button
                  type="button"
                  onClick={() => exportDownloadMarkdown(outputStyle)}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1917] hover:border-[#000000] hover:bg-[#FAF7F0] transition active:scale-95 shadow-xs"
                  title="Download Markdown (.md)"
                >
                  <Download className="h-3.5 w-3.5 text-blue-600" />
                  <span>.md</span>
                </button>

                <button
                  type="button"
                  onClick={() => void exportCopyRichText(outputStyle)}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1917] hover:border-[#000000] hover:bg-[#FAF7F0] transition active:scale-95 shadow-xs"
                  title="Copy Rich Text for Google Docs, Word"
                >
                  <Copy className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Copy Rich Text</span>
                </button>

                <button
                  type="button"
                  onClick={() => exportDownloadHtml(outputStyle)}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1917] hover:border-[#000000] hover:bg-[#FAF7F0] transition active:scale-95 shadow-xs"
                  title="Download SOP or Tutorial standalone HTML"
                >
                  <Download className="h-3.5 w-3.5 text-purple-600" />
                  <span>HTML</span>
                </button>

                <button
                  type="button"
                  onClick={exportPrintPdf}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1917] hover:border-[#000000] hover:bg-[#FAF7F0] transition active:scale-95 shadow-xs"
                  title="Download or Print PDF"
                >
                  <Printer className="h-3.5 w-3.5 text-red-600" />
                  <span>PDF</span>
                </button>
              </div>
            </div>

            {/* Editable Guide Title & Intro */}
            <div className="space-y-3">
              <div className="relative group">
                <input
                  type="text"
                  value={guide.title}
                  onChange={(e) => setGuide({ ...guide, title: e.target.value })}
                  className="w-full text-2xl md:text-3xl font-extrabold text-[#1A1917] tracking-tight font-serif bg-transparent border-b border-transparent hover:border-[#D6CCB5] focus:border-blue-600 focus:outline-none py-1"
                  placeholder="Enter guide title..."
                />
                <Edit3 className="h-3.5 w-3.5 text-[#78716C] absolute right-2 top-3 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
              </div>

              <div className="relative group">
                <textarea
                  rows={2}
                  value={guide.summary}
                  onChange={(e) => setGuide({ ...guide, summary: e.target.value })}
                  className="w-full text-xs md:text-sm text-[#4A4740] leading-relaxed bg-transparent border-b border-transparent hover:border-[#D6CCB5] focus:border-blue-600 focus:outline-none resize-none py-1"
                  placeholder="Enter 1-sentence guide overview..."
                />
                <Edit3 className="h-3.5 w-3.5 text-[#78716C] absolute right-2 top-2 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
              </div>

              <div className="rounded-xl border border-[#D6CCB5]/80 bg-[#FAF7F0]/60 px-4 py-3 text-xs text-[#4A4740] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#1A1917] uppercase tracking-wider text-[10px]">
                    {outputStyle === "sop" ? "Prerequisites" : "Before You Start"}{" "}
                    <span className="font-normal normal-case text-[#78716C]">(Optional)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setGuide((prev) => ({
                        ...prev,
                        prerequisites: [...(prev.prerequisites ?? []), ""],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[#D6CCB5] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1A1917] hover:border-blue-500 hover:text-blue-600 print:hidden"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add prerequisite</span>
                  </button>
                </div>

                {guide.prerequisites && guide.prerequisites.length > 0 ? (
                  <div className="space-y-1.5">
                    {guide.prerequisites.map((req, rIdx) => (
                      <div key={rIdx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={req}
                          aria-label={`Prerequisite ${rIdx + 1}`}
                          onChange={(e) => {
                            const next = [...(guide.prerequisites ?? [])];
                            next[rIdx] = e.target.value;
                            setGuide({ ...guide, prerequisites: next });
                          }}
                          placeholder="e.g. Workspace admin role required"
                          className="flex-1 rounded-lg border border-[#D6CCB5] bg-white px-2.5 py-1.5 text-xs text-[#1A1917] placeholder:text-[#9E988D] focus:border-blue-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = (guide.prerequisites ?? []).filter(
                              (_, i) => i !== rIdx,
                            );
                            setGuide({
                              ...guide,
                              prerequisites: next.length > 0 ? next : undefined,
                            });
                          }}
                          aria-label={`Remove prerequisite ${rIdx + 1}`}
                          title="Remove prerequisite"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#D6CCB5] bg-white text-[#4A4740] hover:border-red-300 hover:bg-red-50 hover:text-red-600 print:hidden"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#78716C]">
                    No prerequisites added. Click &ldquo;Add prerequisite&rdquo; if readers need setup or permissions first.
                  </p>
                )}
              </div>
            </div>

            {/* Numbered Step Cards */}
            <div className="space-y-8 pt-2">
              {guide.steps.map((step, idx) => (
                <div
                  key={step.id || idx}
                  className="group/step relative rounded-2xl border border-[#D6CCB5]/80 bg-[#FAF7F0]/30 p-5 transition hover:border-[#D6CCB5] hover:bg-[#FAF7F0]/60 space-y-4"
                >
                  {/* Step Top Bar: Number + Editable Heading + Step Controls */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 flex-1">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white shadow-xs mt-0.5">
                        {step.stepNumber}
                      </span>
                      <div className="flex-1 space-y-1">
                        {/* Editable Step Heading */}
                        <input
                          type="text"
                          value={step.heading}
                          onChange={(e) => {
                            const copy = [...guide.steps];
                            copy[idx].heading = e.target.value;
                            setGuide({ ...guide, steps: copy });
                          }}
                          className="w-full text-base font-bold text-[#1A1917] bg-transparent border-b border-transparent hover:border-[#D6CCB5] focus:border-blue-600 focus:outline-none"
                          placeholder="Action verb + UI element..."
                        />
                        {/* Editable Instruction */}
                        <textarea
                          rows={2}
                          value={step.instruction}
                          onChange={(e) => {
                            const copy = [...guide.steps];
                            copy[idx].instruction = e.target.value;
                            setGuide({ ...guide, steps: copy });
                          }}
                          className="w-full text-xs md:text-sm text-[#4A4740] bg-transparent border-b border-transparent hover:border-[#D6CCB5] focus:border-blue-600 focus:outline-none resize-none"
                          placeholder="Describe specific instruction..."
                        />
                        {/* Editable Optional Step Tip / SOP Note */}
                        <div className="pt-1">
                          <label
                            htmlFor={`step-tip-${step.id || idx}`}
                            className="block text-[10px] font-semibold uppercase tracking-wider text-[#78716C] mb-0.5"
                          >
                            {outputStyle === "sop" ? "SOP Note (Optional)" : "Tip (Optional)"}
                          </label>
                          <input
                            id={`step-tip-${step.id || idx}`}
                            type="text"
                            value={step.tip ?? ""}
                            aria-label={`Step ${step.stepNumber} optional tip`}
                            onChange={(e) => {
                              const copy = [...guide.steps];
                              const nextTip = e.target.value;
                              copy[idx] = {
                                ...copy[idx]!,
                                tip: nextTip.length > 0 ? nextTip : undefined,
                              };
                              setGuide({ ...guide, steps: copy });
                            }}
                            placeholder="Optional tip or edge-case note for this step..."
                            className="w-full rounded-lg border border-[#D6CCB5]/80 bg-white/80 px-2.5 py-1 text-xs text-[#4A4740] placeholder:text-[#9E988D] focus:border-blue-600 focus:bg-white focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Step Controls (Add / Delete) */}
                    <div className="flex items-center gap-1 opacity-80 group-hover/step:opacity-100 transition-opacity print:hidden">
                      <button
                        type="button"
                        onClick={() => addStepAfter(idx)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#D6CCB5] bg-white text-[#4A4740] hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300 transition"
                        title="Add step after this"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteStep(idx)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#D6CCB5] bg-white text-[#4A4740] hover:bg-red-50 hover:text-red-600 hover:border-red-300 transition"
                        title="Delete this step"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Annotated Screenshot Preview with Free Cursor Dragging Pin */}
                  {step.imageUrl && (
                    <div className="space-y-1.5 ml-10">
                      <div
                        onPointerDown={(e) => handlePinPointerDown(idx, e)}
                        onPointerMove={(e) => handlePinPointerMove(idx, e)}
                        onPointerUp={(e) => handlePinPointerUp(idx, e)}
                        onPointerCancel={(e) => handlePinPointerUp(idx, e)}
                        className={`relative touch-none overflow-hidden rounded-2xl border bg-black shadow-sm group/img ${activeDragStep === idx
                            ? "cursor-grabbing border-blue-500 ring-2 ring-blue-400/40"
                            : "cursor-crosshair border-[#D6CCB5]"
                          }`}
                        title="Click or drag freely anywhere to position the highlight pin"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={step.imageUrl}
                          alt={step.heading}
                          draggable={false}
                          className="w-full h-auto max-h-[460px] object-contain bg-white pointer-events-none select-none"
                        />

                        {/* Interactive Highlight Pin & Crosshair Guide */}
                        {step.annotation && (() => {
                          const ann = step.annotation;
                          const col = resolveHotspotColor(ann.color);
                          const shape = ann.shape || "circle";
                          const size = ann.size || "md";
                          const pulse = ann.pulse ?? true;
                          const pos = ann.labelPosition || "right";
                          const theme = ann.labelTheme || "dark";
                          const showNum = ann.showStepNumber ?? true;

                          // Size styling map
                          const sizeStyles = {
                            sm: { pin: "h-6 w-6 text-[10px]", ring: "h-7 w-7", icon: "h-3 w-3", box: "w-24 h-10" },
                            md: { pin: "h-7 w-7 text-xs", ring: "h-8 w-8", icon: "h-3.5 w-3.5", box: "w-32 h-12" },
                            lg: { pin: "h-9 w-9 text-sm", ring: "h-10 w-10", icon: "h-4 w-4", box: "w-40 h-16" },
                          }[size];

                          // Flex positioning for label
                          const posClass = {
                            right: "flex-row items-center",
                            left: "flex-row-reverse items-center",
                            bottom: "flex-col items-center",
                            top: "flex-col-reverse items-center",
                          }[pos];

                          // Label theme styling
                          const themeStyles = {
                            dark: "bg-black/90 text-white border-white/20 hover:border-blue-400 focus:border-blue-500",
                            light: "bg-white/95 text-[#1A1917] border-[#D6CCB5] shadow-lg hover:border-blue-500 focus:border-blue-600",
                            match: col.isCustom
                              ? "text-white border-white/30 hover:border-white focus:border-white shadow-lg"
                              : `${col.bg}/90 text-white border-white/30 hover:border-white focus:border-white shadow-lg`,
                          }[theme];

                          return (
                            <>
                              {/* Crosshair guide lines while dragging */}
                              {activeDragStep === idx && (
                                <>
                                  <div
                                    className="pointer-events-none absolute inset-y-0 w-px border-l border-dashed border-blue-400/70"
                                    style={{ left: `${ann.x}%` }}
                                  />
                                  <div
                                    className="pointer-events-none absolute inset-x-0 h-px border-t border-dashed border-blue-400/70"
                                    style={{ top: `${ann.y}%` }}
                                  />
                                </>
                              )}

                              {/* The Highlight Pin / Hotspot Container */}
                              <div
                                className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex ${posClass} gap-1.5 transition-transform duration-75 ${
                                  activeDragStep === idx ? "scale-125 z-30" : "scale-100 z-10"
                                }`}
                                style={{
                                  left: `${ann.x}%`,
                                  top: `${ann.y}%`,
                                }}
                              >
                                {/* SHAPE 1: CIRCLE PIN */}
                                {shape === "circle" && (
                                  <span className={`relative flex ${sizeStyles.ring} items-center justify-center shrink-0`}>
                                    {pulse && (
                                      <span
                                        className={`absolute inline-flex h-full w-full rounded-full ${
                                          col.isCustom ? "" : col.bg
                                        } ${
                                          activeDragStep === idx
                                            ? "animate-none opacity-40 ring-4 ring-white"
                                            : "animate-ping opacity-75"
                                        }`}
                                        style={col.isCustom ? { backgroundColor: col.hex } : undefined}
                                      />
                                    )}
                                    <span
                                      className={`relative inline-flex ${sizeStyles.pin} items-center justify-center rounded-full ${
                                        col.isCustom ? "" : col.bg
                                      } border-2 border-white text-white font-black shadow-xl`}
                                      style={col.isCustom ? { backgroundColor: col.hex } : undefined}
                                    >
                                      {showNum ? step.stepNumber : <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                                    </span>
                                  </span>
                                )}

                                {/* SHAPE 2: FOCUS BOX */}
                                {shape === "box" && (
                                  <div
                                    className={`pointer-events-none relative rounded-xl border-2 border-dashed ${
                                      col.isCustom ? "" : `${col.border} ${col.bg}/15 ring-1 ${col.ring}/40`
                                    } backdrop-blur-xs flex items-center justify-center p-1 shadow-lg ${sizeStyles.box} shrink-0`}
                                    style={
                                      col.isCustom
                                        ? {
                                            borderColor: col.hex,
                                            backgroundColor: `${col.hex}22`,
                                            boxShadow: `0 0 10px ${col.hex}33`,
                                          }
                                        : undefined
                                    }
                                  >
                                    <span
                                      className={`absolute -top-2.5 -left-2.5 inline-flex ${sizeStyles.pin} items-center justify-center rounded-full ${
                                        col.isCustom ? "" : col.bg
                                      } border-2 border-white text-white font-black shadow-md`}
                                      style={col.isCustom ? { backgroundColor: col.hex } : undefined}
                                    >
                                      {showNum ? step.stepNumber : <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                                    </span>
                                  </div>
                                )}

                                {/* SHAPE 3: TARGET ARROW */}
                                {shape === "arrow" && (
                                  <div className="relative flex items-center justify-center shrink-0">
                                    {pulse && (
                                      <span
                                        className={`absolute inline-flex ${sizeStyles.ring} rounded-full ${
                                          col.isCustom ? "" : col.bg
                                        } animate-ping opacity-60`}
                                        style={col.isCustom ? { backgroundColor: col.hex } : undefined}
                                      />
                                    )}
                                    <span
                                      className={`relative inline-flex ${sizeStyles.pin} items-center justify-center rounded-full ${
                                        col.isCustom ? "" : col.bg
                                      } border-2 border-white text-white font-black shadow-xl`}
                                      style={col.isCustom ? { backgroundColor: col.hex } : undefined}
                                    >
                                      <ArrowUpRight className={`${sizeStyles.icon} text-white stroke-[2.5]`} />
                                    </span>
                                  </div>
                                )}

                                {/* SHAPE 4: BEACON */}
                                {shape === "beacon" && (
                                  <span className={`relative flex ${sizeStyles.ring} items-center justify-center shrink-0`}>
                                    {pulse && (
                                      <>
                                        <span
                                          className={`absolute inline-flex h-full w-full rounded-full ${
                                            col.isCustom ? "" : col.bg
                                          } animate-ping opacity-85`}
                                          style={col.isCustom ? { backgroundColor: col.hex } : undefined}
                                        />
                                        <span
                                          className={`absolute inline-flex h-4/5 w-4/5 rounded-full ${
                                            col.isCustom ? "" : `${col.bg} opacity-50 ring-2 ${col.ring}`
                                          }`}
                                          style={col.isCustom ? { backgroundColor: col.hex, opacity: 0.5 } : undefined}
                                        />
                                      </>
                                    )}
                                    <span
                                      className={`relative inline-flex ${sizeStyles.pin} items-center justify-center rounded-full ${
                                        col.isCustom ? "" : col.bg
                                      } border-2 border-white shadow-xl text-white font-black`}
                                      style={col.isCustom ? { backgroundColor: col.hex } : undefined}
                                    >
                                      {showNum ? step.stepNumber : <span className="h-2 w-2 rounded-full bg-white" />}
                                    </span>
                                  </span>
                                )}

                                {/* Editable Label badge beside the highlight shape */}
                                {activeDragStep === idx ? (
                                  <span className="pointer-events-none rounded-md bg-black/90 px-2 py-0.5 text-[10px] font-mono font-bold text-blue-300 shadow-md backdrop-blur border border-blue-400/40 whitespace-nowrap">
                                    {ann.x}%, {ann.y}%
                                  </span>
                                ) : (
                                  <div
                                    className="pointer-events-auto flex items-center select-text"
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <input
                                      type="text"
                                      value={ann.label ?? ""}
                                      onChange={(e) => updateStepAnnotation(idx, { label: e.target.value })}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onMouseDown={(e) => e.stopPropagation()}
                                      onKeyDown={(e) => e.stopPropagation()}
                                      className={`cursor-text rounded-md px-2 py-0.5 text-[11px] font-bold shadow-md backdrop-blur border focus:outline-none w-28 sm:w-36 text-left transition select-text ${themeStyles}`}
                                      style={theme === "match" && col.isCustom ? { backgroundColor: `${col.hex}e6` } : undefined}
                                      title="Click to edit highlight label text"
                                      placeholder={`Action ${step.stepNumber}...`}
                                    />
                                  </div>
                                )}
                              </div>
                            </>
                          );
                        })()}

                        {/* Hover guidance overlay */}
                        <div
                          className={`absolute inset-x-0 bottom-0 bg-black/60 py-1.5 px-3 text-center text-[10px] font-medium text-white transition-opacity backdrop-blur-xs flex items-center justify-center gap-1.5 print:hidden pointer-events-none ${
                            activeDragStep === idx ? "opacity-100" : "opacity-0 group-hover/img:opacity-100"
                          }`}
                        >
                          <Crosshair className="h-3 w-3 text-blue-400" />
                          <span>
                            {activeDragStep === idx
                              ? "Dragging hotspot pin freely across image..."
                              : "Drag freely or click to position hotspot • Customize styling below"}
                          </span>
                        </div>
                      </div>

                      {/* Hotspot & Label Properties Inspector */}
                      {step.annotation ? (() => {
                        const annColor = step.annotation.color || "blue";
                        const colObj = resolveHotspotColor(annColor);
                        const isCustomColor = colObj.isCustom;
                        const activeHex = colObj.hex;

                        return (
                          <div className="rounded-2xl border border-[#D6CCB5] bg-[#F7F4EE] p-3 print:hidden select-text text-xs space-y-2.5 shadow-2xs">
                            {/* Row 1: Label Input + Color Presets + Color Wheel + Properties Toggle */}
                            <div className="flex flex-wrap items-center justify-between gap-2.5">
                              {/* Label text input */}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 flex-1 min-w-[min(200px,100%)]">
                                <Tag className="h-3.5 w-3.5 text-[#78716C] shrink-0" />
                                <span className="font-semibold text-[#1A1917] text-xs shrink-0">Label:</span>
                                <input
                                  type="text"
                                  value={step.annotation.label ?? ""}
                                  onChange={(e) => updateStepAnnotation(idx, { label: e.target.value })}
                                  placeholder={`Action ${step.stepNumber}...`}
                                  className="flex-1 rounded-lg border border-[#D6CCB5] bg-white px-2.5 py-1 text-xs font-medium text-[#1A1917] focus:border-blue-600 focus:outline-none min-w-0 basis-[120px]"
                                />
                              </div>

                              {/* Right side: Color Presets + Color Selector Wheel + Properties Button */}
                              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                                {/* Color Presets & Color Selector Wheel Container */}
                                <div className="flex flex-wrap items-center gap-1.5 bg-white border border-[#D6CCB5] rounded-xl px-2 py-1 shadow-2xs">
                                  {(Object.keys(HOTSPOT_COLORS) as HotspotPresetColor[]).map((cKey) => {
                                    const c = HOTSPOT_COLORS[cKey];
                                    const isActive = annColor === cKey;
                                    return (
                                      <button
                                        key={cKey}
                                        type="button"
                                        onClick={() => {
                                          updateStepAnnotation(idx, { color: cKey });
                                          setHexColorDrafts((prev) => {
                                            const next = { ...prev };
                                            delete next[idx];
                                            return next;
                                          });
                                        }}
                                        className={`h-5 w-5 rounded-full ${c.bg} transition-all relative ${
                                          isActive
                                            ? "ring-2 ring-offset-1 ring-[#1A1917] scale-110 shadow-xs"
                                            : "opacity-75 hover:opacity-100 hover:scale-105"
                                        }`}
                                        title={`Color: ${c.name}`}
                                      />
                                    );
                                  })}

                                  {/* Subtle Divider */}
                                  <div className="h-4 w-px bg-[#D6CCB5] mx-0.5" />

                                  {/* COLOR SELECTOR WHEEL */}
                                  <div
                                    className="relative flex items-center group/wheel"
                                    title="Color Selector Wheel (Pick any custom color)"
                                  >
                                    <div
                                      className={`h-5 w-5 rounded-full transition-all cursor-pointer relative shadow-xs flex items-center justify-center overflow-hidden ${
                                        isCustomColor
                                          ? "ring-2 ring-offset-1 ring-[#1A1917] scale-115"
                                          : "opacity-85 hover:opacity-100 hover:scale-110"
                                      }`}
                                      style={{
                                        background:
                                          "conic-gradient(from 90deg, #ff0000, #ff8000, #ffff00, #00ff00, #00ffff, #0000ff, #8000ff, #ff0080, #ff0000)",
                                      }}
                                    >
                                      {/* Center dot reflecting active color */}
                                      <span
                                        className="h-2 w-2 rounded-full border border-white shadow-xs"
                                        style={{ backgroundColor: activeHex }}
                                      />
                                      <input
                                        type="color"
                                        value={activeHex}
                                        onChange={(e) => {
                                          const hex = e.target.value.toUpperCase();
                                          updateStepAnnotation(idx, { color: hex });
                                          setHexColorDrafts((prev) => {
                                            const next = { ...prev };
                                            delete next[idx];
                                            return next;
                                          });
                                        }}
                                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                        title="Pick custom color"
                                      />
                                    </div>
                                  </div>
                                </div>
                                {/* Manual HEX Color Input */}
                                <div className="flex items-center gap-1.5">
                                  <label
                                    htmlFor={`hotspot-hex-${idx}`}
                                    className="text-[11px] font-semibold text-[#4A4740]"
                                  >
                                    HEX
                                  </label>
                                  <input
                                    id={`hotspot-hex-${idx}`}
                                    type="text"
                                    value={hexColorDrafts[idx] ?? activeHex}
                                    onChange={(e) => {
                                      const draft = e.target.value;

                                      setHexColorDrafts((prev) => ({
                                        ...prev,
                                        [idx]: draft,
                                      }));

                                      if (/^#[0-9A-Fa-f]{6}$/.test(draft)) {
                                        updateStepAnnotation(idx, {
                                          color: draft.toUpperCase(),
                                        });
                                      }
                                    }}
                                    onBlur={() => {
                                      const draft = hexColorDrafts[idx];

                                      if (
                                        draft !== undefined &&
                                        !/^#[0-9A-Fa-f]{6}$/.test(draft)
                                      ) {
                                        setHexColorDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[idx];
                                          return next;
                                        });
                                      }
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    placeholder="#FF5733"
                                    maxLength={7}
                                    aria-label="Hotspot HEX color"
                                    aria-invalid={
                                      hexColorDrafts[idx] !== undefined &&
                                      !/^#[0-9A-Fa-f]{6}$/.test(
                                        hexColorDrafts[idx],
                                      )
                                    }
                                    className="w-[90px] rounded-md border border-[#D6CCB5] bg-white px-2 py-1 font-mono text-[11px] text-[#1A1917] focus:border-blue-600 focus:outline-none"
                                  />
                                </div>

                                {/* Properties Drawer Toggle */}
                                <button
                                  type="button"
                                  onClick={() => setExpandedPropsStep(expandedPropsStep === idx ? null : idx)}
                                  className={`flex min-w-0 max-w-full items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition duration-150 active:scale-[0.96] shadow-2xs ${
                                    expandedPropsStep === idx
                                      ? "bg-blue-600 border-blue-600 text-white shadow-xs"
                                      : "bg-white border-[#D6CCB5] text-[#1A1917] hover:border-[#1A1917]"
                                  }`}
                                  title="Open Hotspot & Label properties panel"
                                >
                                  <Sliders className="h-3.5 w-3.5" />
                                  <span className="truncate">Properties</span>
                                  <ChevronDown
                                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                                      expandedPropsStep === idx ? "rotate-180" : ""
                                    }`}
                                  />
                                </button>
                              </div>
                            </div>

                            {/* Row 2: Shape Selector & Quick Position Bar */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#D6CCB5]/50">
                              {/* Shape Pills */}
                              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-[#78716C] text-[11px]">Shape:</span>
                                <div className="flex flex-wrap items-center rounded-2xl border border-[#D6CCB5] bg-white p-0.5 text-xs font-medium text-[#1A1917]">
                                  {[
                                    { id: "circle", label: "Dot", icon: Circle },
                                    { id: "box", label: "Box", icon: Square },
                                    { id: "arrow", label: "Arrow", icon: ArrowUpRight },
                                    { id: "beacon", label: "Beacon", icon: Radio },
                                  ].map((s) => {
                                    const isActive = (step.annotation?.shape || "circle") === s.id;
                                    const IconComp = s.icon;
                                    return (
                                      <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => updateStepAnnotation(idx, { shape: s.id as HotspotShape })}
                                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full transition duration-150 active:scale-[0.96] ${
                                          isActive
                                            ? "bg-[#1A1917] text-white font-semibold shadow-xs"
                                            : "text-[#78716C] hover:text-[#1A1917] hover:bg-stone-100"
                                        }`}
                                        title={`Shape: ${s.label}`}
                                      >
                                        <IconComp className="h-3 w-3" />
                                        <span>{s.label}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Quick Actions (Apple-style Capsule Buttons) */}
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => updateStepAnnotation(idx, { x: 50, y: 50 })}
                                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-stone-50 text-stone-700 hover:text-stone-900 border border-[#D6CCB5] shadow-[0_1px_2px_rgba(0,0,0,0.04)] text-xs font-medium active:scale-[0.96] transition-all duration-150"
                                  title="Reset to image center (50%, 50%)"
                                >
                                  <Crosshair className="h-3 w-3 text-stone-500" />
                                  <span>Center Hotspot</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => toggleHotspot(idx)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50/90 hover:bg-rose-100/90 text-rose-600 hover:text-rose-700 border border-rose-200/80 shadow-[0_1px_2px_rgba(244,63,94,0.05)] text-xs font-medium active:scale-[0.96] transition-all duration-150"
                                  title="Remove hotspot from this step"
                                >
                                  <Trash2 className="h-3 w-3 text-rose-500" />
                                  <span>Remove Hotspot</span>
                                </button>
                              </div>
                            </div>

                            {/* Expanded Properties Drawer: Clean, spacious, minimal */}
                            {expandedPropsStep === idx && (
                              <div className="pt-2.5 border-t border-[#D6CCB5]/80 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                {/* Card 1: Label Configuration */}
                                <div className="space-y-2.5 bg-white p-3 rounded-xl border border-[#D6CCB5]/80 shadow-2xs">
                                  {/* Label Placement: Arrows only, no text */}
                                  <div className="space-y-1">
                                    <span className="font-semibold text-[#1A1917] block">Label Position</span>
                                    <div className="grid grid-cols-4 gap-1 bg-[#FAF7F0] border border-[#D6CCB5] rounded-lg p-0.5 text-center font-medium">
                                      {[
                                        { id: "left", title: "Left", icon: ArrowLeft },
                                        { id: "top", title: "Top", icon: ArrowUp },
                                        { id: "bottom", title: "Bottom", icon: ArrowDown },
                                        { id: "right", title: "Right", icon: ArrowRight },
                                      ].map((pos) => {
                                        const isAct = (step.annotation?.labelPosition || "right") === pos.id;
                                        const IconComponent = pos.icon;
                                        return (
                                          <button
                                            key={pos.id}
                                            type="button"
                                            onClick={() => updateStepAnnotation(idx, { labelPosition: pos.id as LabelPosition })}
                                            className={`py-1.5 rounded-md transition flex items-center justify-center ${
                                              isAct
                                                ? "bg-[#1A1917] text-white shadow-xs"
                                                : "text-[#4A4740] hover:bg-white hover:text-black"
                                            }`}
                                            title={`Position label: ${pos.title}`}
                                          >
                                            <IconComponent className="h-4 w-4" />
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  {/* Label Theme Style: No emojis */}
                                  <div className="space-y-1">
                                    <span className="font-semibold text-[#1A1917] block">Label Theme</span>
                                    <div className="grid grid-cols-3 gap-1 bg-[#FAF7F0] border border-[#D6CCB5] rounded-lg p-0.5 text-center font-medium">
                                      {[
                                        { id: "dark", label: "Dark" },
                                        { id: "light", label: "Light" },
                                        { id: "match", label: "Color" },
                                      ].map((th) => {
                                        const isAct = (step.annotation?.labelTheme || "dark") === th.id;
                                        return (
                                          <button
                                            key={th.id}
                                            type="button"
                                            onClick={() => updateStepAnnotation(idx, { labelTheme: th.id as LabelTheme })}
                                            className={`py-1 rounded-md text-xs transition ${
                                              isAct
                                                ? "bg-[#1A1917] text-white font-bold shadow-xs"
                                                : "text-[#4A4740] hover:bg-white hover:text-black"
                                            }`}
                                          >
                                            {th.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </div>

                                {/* Card 2: Hotspot Sizing & Toggle Switches */}
                                <div className="space-y-2.5 bg-white p-3 rounded-xl border border-[#D6CCB5]/80 shadow-2xs">
                                  {/* Hotspot Size: No px thing */}
                                  <div className="space-y-1">
                                    <span className="font-semibold text-[#1A1917] block">Hotspot Size</span>
                                    <div className="grid grid-cols-3 gap-1 bg-[#FAF7F0] border border-[#D6CCB5] rounded-lg p-0.5 text-center font-medium">
                                      {[
                                        { id: "sm", label: "Small" },
                                        { id: "md", label: "Medium" },
                                        { id: "lg", label: "Large" },
                                      ].map((sz) => {
                                        const isAct = (step.annotation?.size || "md") === sz.id;
                                        return (
                                          <button
                                            key={sz.id}
                                            type="button"
                                            onClick={() => updateStepAnnotation(idx, { size: sz.id as HotspotSize })}
                                            className={`py-1 rounded-md text-xs transition ${
                                              isAct
                                                ? "bg-[#1A1917] text-white font-bold shadow-xs"
                                                : "text-[#4A4740] hover:bg-white hover:text-black"
                                            }`}
                                          >
                                            {sz.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  {/* Animation & Numbering Badges: Modern Toggle Switches */}
                                  <div className="space-y-1.5">
                                    <span className="font-semibold text-[#1A1917] block">Animation & Badges</span>
                                    <div className="space-y-1.5">
                                      {/* Toggle 1: Pulse Beacon */}
                                      <div className="flex items-center justify-between bg-[#FAF7F0] border border-[#D6CCB5] rounded-lg px-2.5 py-1.5">
                                        <span className="font-medium text-[#1A1917] text-xs">Pulse Beacon</span>
                                        <button
                                          type="button"
                                          role="switch"
                                          aria-checked={step.annotation?.pulse ?? true}
                                          onClick={() => updateStepAnnotation(idx, { pulse: !(step.annotation?.pulse ?? true) })}
                                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                            (step.annotation?.pulse ?? true) ? "bg-emerald-600" : "bg-stone-300"
                                          }`}
                                          title="Toggle pulse beacon animation"
                                        >
                                          <span
                                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                                              (step.annotation?.pulse ?? true) ? "translate-x-4" : "translate-x-0"
                                            }`}
                                          />
                                        </button>
                                      </div>

                                      {/* Toggle 2: Show Step Number */}
                                      <div className="flex items-center justify-between bg-[#FAF7F0] border border-[#D6CCB5] rounded-lg px-2.5 py-1.5">
                                        <span className="font-medium text-[#1A1917] text-xs">Step Number</span>
                                        <button
                                          type="button"
                                          role="switch"
                                          aria-checked={step.annotation?.showStepNumber ?? true}
                                          onClick={() =>
                                            updateStepAnnotation(idx, {
                                              showStepNumber: !(step.annotation?.showStepNumber ?? true),
                                            })
                                          }
                                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                            (step.annotation?.showStepNumber ?? true) ? "bg-blue-600" : "bg-stone-300"
                                          }`}
                                          title="Toggle step number display"
                                        >
                                          <span
                                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                                              (step.annotation?.showStepNumber ?? true) ? "translate-x-4" : "translate-x-0"
                                            }`}
                                          />
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })() : (
                        <button
                          type="button"
                          onClick={() => toggleHotspot(idx)}
                          className="w-full py-2.5 rounded-xl border border-dashed border-[#D6CCB5] bg-white text-xs font-semibold text-[#4A4740] hover:border-blue-500 hover:text-blue-600 flex items-center justify-center gap-1.5 transition print:hidden shadow-2xs"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Hotspot & Label to Screenshot</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Verification Check (Editable, Optional) */}
            <div className="rounded-2xl border border-[#D6CCB5]/80 bg-[#FAF7F0]/70 px-4 py-3 text-xs text-[#1A1917] space-y-1.5">
              <label
                htmlFor="guide-verification-input"
                className="font-bold uppercase tracking-wider text-[10px] text-[#537190] block"
              >
                {outputStyle === "sop" ? "Verification Check" : "Wrap-Up Check"}{" "}
                <span className="font-normal normal-case text-[#78716C]">(Optional)</span>
              </label>
              <textarea
                id="guide-verification-input"
                rows={2}
                aria-label={outputStyle === "sop" ? "Verification check" : "Wrap-up check"}
                value={guide.verification ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  setGuide({
                    ...guide,
                    verification: val.length > 0 ? val : undefined,
                  });
                }}
                placeholder={
                  outputStyle === "sop"
                    ? "Optional final check confirming the procedure succeeded..."
                    : "Optional wrap-up check for readers..."
                }
                className="w-full rounded-lg border border-[#D6CCB5] bg-white px-2.5 py-1.5 text-xs text-[#1A1917] placeholder:text-[#9E988D] focus:border-blue-600 focus:outline-none resize-y"
              />
            </div>

            {/* Bottom Add Step Button */}
            <div className="pt-2 text-center print:hidden">
              <button
                type="button"
                onClick={() => addStepAfter(guide.steps.length - 1)}
                className="inline-flex items-center gap-2 rounded-xl border border-dashed border-[#D6CCB5] hover:border-blue-500 bg-[#FAF7F0]/50 hover:bg-blue-50/50 px-5 py-2.5 text-xs font-bold text-blue-700 transition"
              >
                <Plus className="h-4 w-4" />
                <span>Add Another Step</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
