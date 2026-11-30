"use client";

import { useMemo, useEffect, useRef, useState, type PointerEvent } from "react";
import { Crop, RotateCcw } from "lucide-react";
import type { CropRect } from "@/lib/image";

interface InteractiveCropperProps {
  canvas: HTMLCanvasElement;
  crop: CropRect;
  onChange: (crop: CropRect) => void;
  aspectRatio?: number;
  onReset?: () => void;
}

type DragMode =
  | "move"
  | "handle-nw"
  | "handle-ne"
  | "handle-se"
  | "handle-sw"
  | "handle-n"
  | "handle-s"
  | "handle-e"
  | "handle-w"
  | null;

export function InteractiveCropper({
  canvas,
  crop,
  onChange,
  aspectRatio,
  onReset,
}: InteractiveCropperProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [displaySize, setDisplaySize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [dragState, setDragState] = useState<{
    mode: DragMode;
    startX: number;
    startY: number;
    initialCrop: CropRect;
  } | null>(null);

  const dataUrl = useMemo(() => {
    try {
      return canvas.toDataURL();
    } catch {
      return "";
    }
  }, [canvas]);

  const updateDisplaySize = () => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setDisplaySize({ w: rect.width, h: rect.height });
    }
  };

  useEffect(() => {
    updateDisplaySize();
    window.addEventListener("resize", updateDisplaySize);
    return () => window.removeEventListener("resize", updateDisplaySize);
  }, []);

  const scaleX = displaySize.w > 0 && canvas.width > 0 ? displaySize.w / canvas.width : 1;
  const scaleY = displaySize.h > 0 && canvas.height > 0 ? displaySize.h / canvas.height : 1;

  // Convert crop rect from canvas coordinates to display coordinates
  const displayCrop = {
    x: Math.round(crop.x * scaleX),
    y: Math.round(crop.y * scaleY),
    w: Math.max(20, Math.round(crop.width * scaleX)),
    h: Math.max(20, Math.round(crop.height * scaleY)),
  };

  const startDrag = (e: PointerEvent, mode: DragMode) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    setDragState({
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initialCrop: { ...crop },
    });
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (!dragState || !dragState.mode || scaleX <= 0 || scaleY <= 0) return;

    const deltaX = (e.clientX - dragState.startX) / scaleX;
    const deltaY = (e.clientY - dragState.startY) / scaleY;
    const init = dragState.initialCrop;
    const imgW = canvas.width;
    const imgH = canvas.height;

    let newX = init.x;
    let newY = init.y;
    let newW = init.width;
    let newH = init.height;

    if (dragState.mode === "move") {
      newX = Math.max(0, Math.min(imgW - init.width, init.x + deltaX));
      newY = Math.max(0, Math.min(imgH - init.height, init.y + deltaY));
      onChange({
        x: Math.round(newX),
        y: Math.round(newY),
        width: init.width,
        height: init.height,
      });
      return;
    }

    // Handle corner and edge resizing
    if (dragState.mode === "handle-se") {
      newW = Math.max(20, Math.min(imgW - init.x, init.width + deltaX));
      newH = aspectRatio ? newW / aspectRatio : Math.max(20, Math.min(imgH - init.y, init.height + deltaY));
      if (init.y + newH > imgH) {
        newH = imgH - init.y;
        if (aspectRatio) newW = newH * aspectRatio;
      }
    } else if (dragState.mode === "handle-sw") {
      const maxDelta = init.width - 20;
      const actualDelta = Math.max(-init.x, Math.min(maxDelta, deltaX));
      newX = init.x + actualDelta;
      newW = init.width - actualDelta;
      newH = aspectRatio ? newW / aspectRatio : Math.max(20, Math.min(imgH - init.y, init.height + deltaY));
      if (init.y + newH > imgH) {
        newH = imgH - init.y;
        if (aspectRatio) {
          newW = newH * aspectRatio;
          newX = init.x + init.width - newW;
        }
      }
    } else if (dragState.mode === "handle-ne") {
      newW = Math.max(20, Math.min(imgW - init.x, init.width + deltaX));
      if (aspectRatio) {
        newH = newW / aspectRatio;
        newY = init.y + init.height - newH;
        if (newY < 0) {
          newY = 0;
          newH = init.y + init.height;
          newW = newH * aspectRatio;
        }
      } else {
        const maxDeltaY = init.height - 20;
        const actualDeltaY = Math.max(-init.y, Math.min(maxDeltaY, deltaY));
        newY = init.y + actualDeltaY;
        newH = init.height - actualDeltaY;
      }
    } else if (dragState.mode === "handle-nw") {
      const maxDeltaX = init.width - 20;
      const actualDeltaX = Math.max(-init.x, Math.min(maxDeltaX, deltaX));
      newX = init.x + actualDeltaX;
      newW = init.width - actualDeltaX;

      if (aspectRatio) {
        newH = newW / aspectRatio;
        newY = init.y + init.height - newH;
        if (newY < 0) {
          newY = 0;
          newH = init.y + init.height;
          newW = newH * aspectRatio;
          newX = init.x + init.width - newW;
        }
      } else {
        const maxDeltaY = init.height - 20;
        const actualDeltaY = Math.max(-init.y, Math.min(maxDeltaY, deltaY));
        newY = init.y + actualDeltaY;
        newH = init.height - actualDeltaY;
      }
    } else if (dragState.mode === "handle-e") {
      newW = Math.max(20, Math.min(imgW - init.x, init.width + deltaX));
      if (aspectRatio) newH = newW / aspectRatio;
    } else if (dragState.mode === "handle-s") {
      newH = Math.max(20, Math.min(imgH - init.y, init.height + deltaY));
      if (aspectRatio) newW = newH * aspectRatio;
    }

    newX = Math.max(0, Math.min(imgW - 20, newX));
    newY = Math.max(0, Math.min(imgH - 20, newY));
    newW = Math.max(20, Math.min(imgW - newX, newW));
    newH = Math.max(20, Math.min(imgH - newY, newH));

    onChange({
      x: Math.round(newX),
      y: Math.round(newY),
      width: Math.round(newW),
      height: Math.round(newH),
    });
  };

  const handlePointerUp = (e: PointerEvent) => {
    if (dragState) {
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
      setDragState(null);
    }
  };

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
            onClick={onReset}
            className="flex cursor-pointer items-center gap-1 rounded-lg border border-[#D6CCB5] bg-[#FFFFFF] px-2 py-1 text-xs font-medium text-[#4A4740] transition-colors hover:border-[#000000] hover:text-[#000000]"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Reset crop
          </button>
        )}
      </div>

      <div
        ref={containerRef}
        className="relative mx-auto max-h-[460px] w-full max-w-full select-none overflow-hidden rounded-xl border border-[#D6CCB5] bg-[#000000]/90 shadow-inner"
        style={{
          aspectRatio: canvas.width && canvas.height ? `${canvas.width} / ${canvas.height}` : "auto",
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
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
        {/* Top mask */}
        <div
          className="pointer-events-none absolute left-0 top-0 w-full bg-black/60"
          style={{ height: `${displayCrop.y}px` }}
        />
        {/* Bottom mask */}
        <div
          className="pointer-events-none absolute bottom-0 left-0 w-full bg-black/60"
          style={{ top: `${displayCrop.y + displayCrop.h}px` }}
        />
        {/* Left mask */}
        <div
          className="pointer-events-none absolute left-0 bg-black/60"
          style={{
            top: `${displayCrop.y}px`,
            height: `${displayCrop.h}px`,
            width: `${displayCrop.x}px`,
          }}
        />
        {/* Right mask */}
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
          className="absolute cursor-move border-2 border-[#FFFFFF] shadow-[0_0_0_1px_rgba(0,0,0,0.5)] transition-[box-shadow]"
          style={{
            left: `${displayCrop.x}px`,
            top: `${displayCrop.y}px`,
            width: `${displayCrop.w}px`,
            height: `${displayCrop.h}px`,
          }}
          onPointerDown={(e) => startDrag(e, "move")}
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
            className="absolute -left-2 -top-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            onPointerDown={(e) => startDrag(e, "handle-nw")}
          />
          <div
            className="absolute -right-2 -top-2 h-4 w-4 cursor-nesw-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            onPointerDown={(e) => startDrag(e, "handle-ne")}
          />
          <div
            className="absolute -bottom-2 -left-2 h-4 w-4 cursor-nesw-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            onPointerDown={(e) => startDrag(e, "handle-sw")}
          />
          <div
            className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-[#000000] bg-[#FFFFFF] shadow-xs"
            onPointerDown={(e) => startDrag(e, "handle-se")}
          />

          {/* Edge Resize Handles */}
          {!aspectRatio && (
            <>
              <div
                className="absolute -top-1.5 left-1/2 h-3 w-6 -translate-x-1/2 cursor-ns-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
                onPointerDown={(e) => startDrag(e, "handle-n")}
              />
              <div
                className="absolute -bottom-1.5 left-1/2 h-3 w-6 -translate-x-1/2 cursor-ns-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
                onPointerDown={(e) => startDrag(e, "handle-s")}
              />
              <div
                className="absolute -left-1.5 top-1/2 h-6 w-3 -translate-y-1/2 cursor-ew-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
                onPointerDown={(e) => startDrag(e, "handle-w")}
              />
              <div
                className="absolute -right-1.5 top-1/2 h-6 w-3 -translate-y-1/2 cursor-ew-resize rounded-sm border border-[#000000] bg-[#FFFFFF]"
                onPointerDown={(e) => startDrag(e, "handle-e")}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
