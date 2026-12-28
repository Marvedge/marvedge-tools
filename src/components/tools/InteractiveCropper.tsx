"use client";

import { useMemo, useEffect, useRef, useState, useCallback, type PointerEvent } from "react";
import { Crop, RotateCcw } from "lucide-react";
import { computeNextCropRect, type CropDragMode, type CropRect } from "@/lib/image";

interface InteractiveCropperProps {
  canvas: HTMLCanvasElement;
  crop: CropRect;
  onChange: (crop: CropRect) => void;
  aspectRatio?: number;
  onReset?: () => void;
}

export function InteractiveCropper({
  canvas,
  crop,
  onChange,
  aspectRatio,
  onReset,
}: InteractiveCropperProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [displaySize, setDisplaySize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const dragStateRef = useRef<{
    mode: CropDragMode;
    startX: number;
    startY: number;
    initialCrop: CropRect;
    pointerId: number;
  } | null>(null);

  const dataUrl = useMemo(() => {
    try {
      return canvas.toDataURL();
    } catch {
      return "";
    }
  }, [canvas]);

  const updateDisplaySize = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setDisplaySize({ w: rect.width, h: rect.height });
    }
  }, []);

  useEffect(() => {
    updateDisplaySize();
    window.addEventListener("resize", updateDisplaySize);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      observer = new ResizeObserver(() => updateDisplaySize());
      observer.observe(containerRef.current);
    }
    return () => {
      window.removeEventListener("resize", updateDisplaySize);
      observer?.disconnect();
    };
  }, [canvas, updateDisplaySize]);

  const scaleX = displaySize.w > 0 && canvas.width > 0 ? displaySize.w / canvas.width : 1;
  const scaleY = displaySize.h > 0 && canvas.height > 0 ? displaySize.h / canvas.height : 1;

  // Convert crop rect from canvas coordinates to display coordinates
  const displayCrop = {
    x: Math.round(crop.x * scaleX),
    y: Math.round(crop.y * scaleY),
    w: Math.max(4, Math.round(crop.width * scaleX)),
    h: Math.max(4, Math.round(crop.height * scaleY)),
  };

  const endDrag = useCallback((e?: PointerEvent<HTMLElement>) => {
    const activeDrag = dragStateRef.current;
    if (!activeDrag) return;
    if (e) {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors after cancel/lost capture
      }
    }
    dragStateRef.current = null;
  }, []);

  useEffect(() => {
    const cancelActiveDrag = () => {
      dragStateRef.current = null;
    };
    window.addEventListener("pointerup", cancelActiveDrag);
    window.addEventListener("pointercancel", cancelActiveDrag);
    return () => {
      window.removeEventListener("pointerup", cancelActiveDrag);
      window.removeEventListener("pointercancel", cancelActiveDrag);
    };
  }, []);

  const startDrag = (e: PointerEvent<HTMLElement>, mode: CropDragMode) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture support
    }

    dragStateRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initialCrop: { ...crop },
      pointerId: e.pointerId,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLElement>) => {
    const activeDrag = dragStateRef.current;
    if (!activeDrag || scaleX <= 0 || scaleY <= 0) return;

    const deltaX = (e.clientX - activeDrag.startX) / scaleX;
    const deltaY = (e.clientY - activeDrag.startY) / scaleY;

    const nextCrop = computeNextCropRect(
      activeDrag.initialCrop,
      activeDrag.mode,
      deltaX,
      deltaY,
      canvas.width,
      canvas.height,
      aspectRatio
    );
    onChange(nextCrop);
  };

  const maxDisplayWidthPx =
    canvas.width > 0 && canvas.height > 0 ? Math.round((460 * canvas.width) / canvas.height) : 460;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#4A4740]">
        <span className="flex items-center gap-1.5 text-[#000000]">
          <Crop className="h-4 w-4 text-[#7895B2]" aria-hidden="true" />
          Interactive Crop ({crop.width} × {crop.height} px)
        </span>
        {onReset && (
          <button
            type="button"
            onClick={() => {
              dragStateRef.current = null;
              onReset();
            }}
            className="flex cursor-pointer items-center gap-1 rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] px-2 py-1 text-xs font-medium text-[#4A4740] transition-colors hover:border-[#000000] hover:text-[#000000]"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Reset crop
          </button>
        )}
      </div>

      <div
        ref={containerRef}
        data-testid="interactive-crop-container"
        className="relative mx-auto max-h-[460px] max-w-full touch-none select-none overflow-hidden rounded-xl border border-[#D6CCB5] bg-[#000000]/90 shadow-inner"
        style={{
          touchAction: "none",
          width: "100%",
          maxWidth: `min(100%, ${maxDisplayWidthPx}px)`,
          aspectRatio: canvas.width && canvas.height ? `${canvas.width} / ${canvas.height}` : "auto",
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      >
        {/* Source image */}
        {dataUrl && (
          <img
            src={dataUrl}
            alt="Source"
            className="pointer-events-none h-full w-full object-contain"
            onLoad={updateDisplaySize}
          />
        )}

        {/* Shaded backdrop masks */}
        <div
          className="pointer-events-none absolute left-0 top-0 w-full bg-black/60"
          style={{ height: `${displayCrop.y}px` }}
        />
        <div
          className="pointer-events-none absolute bottom-0 left-0 w-full bg-black/60"
          style={{ top: `${displayCrop.y + displayCrop.h}px` }}
        />
        <div
          className="pointer-events-none absolute left-0 bg-black/60"
          style={{
            top: `${displayCrop.y}px`,
            height: `${displayCrop.h}px`,
            width: `${displayCrop.x}px`,
          }}
        />
        <div
          className="pointer-events-none absolute right-0 bg-black/60"
          style={{
            top: `${displayCrop.y}px`,
            height: `${displayCrop.h}px`,
            left: `${displayCrop.x + displayCrop.w}px`,
          }}
        />

        {/* Crop Window Box */}
        <div
          data-testid="crop-box"
          className="absolute touch-none cursor-move border-2 border-[#FFFFFF] shadow-[0_0_0_1px_rgba(0,0,0,0.5)] transition-[box-shadow]"
          style={{
            touchAction: "none",
            left: `${displayCrop.x}px`,
            top: `${displayCrop.y}px`,
            width: `${displayCrop.w}px`,
            height: `${displayCrop.h}px`,
          }}
          onPointerDown={(e) => startDrag(e, "move")}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
        >
          {/* Rule of thirds grid lines */}
          <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
            <div className="border-b border-r border-white/30" />
            <div className="border-b border-r border-white/30" />
            <div className="border-b border-white/30" />
            <div className="border-b border-r border-white/30" />
            <div className="border-b border-r border-white/30" />
            <div className="border-b border-white/30" />
            <div className="border-r border-white/30" />
            <div className="border-r border-white/30" />
            <div />
          </div>

          {/* Dimension pill */}
          <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-[#000000]/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#FFFFFF] shadow-sm">
            {crop.width} × {crop.height} px
          </div>

          {/* Corner Resize Handles */}
          <div
            role="slider"
            aria-label="Resize top-left corner"
            aria-valuenow={crop.width}
            tabIndex={-1}
            data-testid="crop-handle-nw"
            className="absolute -left-2 -top-2 h-4 w-4 touch-none cursor-nwse-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-nw")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />
          <div
            role="slider"
            aria-label="Resize top-right corner"
            aria-valuenow={crop.width}
            tabIndex={-1}
            data-testid="crop-handle-ne"
            className="absolute -right-2 -top-2 h-4 w-4 touch-none cursor-nesw-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-ne")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />
          <div
            role="slider"
            aria-label="Resize bottom-left corner"
            aria-valuenow={crop.width}
            tabIndex={-1}
            data-testid="crop-handle-sw"
            className="absolute -bottom-2 -left-2 h-4 w-4 touch-none cursor-nesw-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-sw")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />
          <div
            role="slider"
            aria-label="Resize bottom-right corner"
            aria-valuenow={crop.width}
            tabIndex={-1}
            data-testid="crop-handle-se"
            className="absolute -bottom-2 -right-2 h-4 w-4 touch-none cursor-nwse-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-se")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />

          {/* Edge Resize Handles (work in both free and aspect-locked modes) */}
          <div
            role="slider"
            aria-label="Resize top edge"
            aria-valuenow={crop.height}
            tabIndex={-1}
            data-testid="crop-handle-n"
            className="absolute -top-1.5 left-1/2 h-3 w-6 -translate-x-1/2 touch-none cursor-ns-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-n")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />
          <div
            role="slider"
            aria-label="Resize bottom edge"
            aria-valuenow={crop.height}
            tabIndex={-1}
            data-testid="crop-handle-s"
            className="absolute -bottom-1.5 left-1/2 h-3 w-6 -translate-x-1/2 touch-none cursor-ns-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-s")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />
          <div
            role="slider"
            aria-label="Resize left edge"
            aria-valuenow={crop.width}
            tabIndex={-1}
            data-testid="crop-handle-w"
            className="absolute -left-1.5 top-1/2 h-6 w-3 -translate-y-1/2 touch-none cursor-ew-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-w")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />
          <div
            role="slider"
            aria-label="Resize right edge"
            aria-valuenow={crop.width}
            tabIndex={-1}
            data-testid="crop-handle-e"
            className="absolute -right-1.5 top-1/2 h-6 w-3 -translate-y-1/2 touch-none cursor-ew-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => startDrag(e, "handle-e")}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          />
        </div>
      </div>
    </div>
  );
}
