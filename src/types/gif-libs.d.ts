declare module "gifenc" {
  export type Palette = number[][];
  export type Format = "rgb565" | "rgb444" | "rgba4444";
  export interface GIFEncoderInstance {
    writeHeader?(): void;
    writeFrame(
      index: Uint8Array,
      w: number,
      h: number,
      opts?: {
        palette?: Palette;
        delay?: number;
        dispose?: number;
        transparent?: boolean;
        transparentIndex?: number;
        repeat?: number;
        first?: boolean;
      },
    ): void;
    finish(): void;
    bytes(): Uint8Array<ArrayBuffer>;
    bytesView?(): Uint8Array<ArrayBuffer>;
    reset?(): void;
  }
  export function GIFEncoder(opts?: { initialCapacity?: number; auto?: boolean }): GIFEncoderInstance;
  export function quantize(
    rgba: Uint8ClampedArray | Uint8Array,
    maxColors: number,
    opts?: { format?: Format; oneBitAlpha?: boolean | number; clearAlpha?: boolean; useSqrt?: boolean },
  ): Palette;
  export function applyPalette(
    rgba: Uint8ClampedArray | Uint8Array,
    palette: Palette,
    format?: Format,
  ): Uint8Array;

  type GIFEncoderFn = typeof GIFEncoder;
  type QuantizeFn = typeof quantize;
  type ApplyPaletteFn = typeof applyPalette;

  interface GifencModule extends GIFEncoderFn {
    GIFEncoder: GIFEncoderFn;
    quantize: QuantizeFn;
    applyPalette: ApplyPaletteFn;
    default: GifencModule;
  }

  const gifenc: GifencModule;
  export default gifenc;
}

declare module "gifuct-js" {
  export interface ParsedFrame {
    dims: { width: number; height: number; top: number; left: number };
    disposalType: number;
    delay: number;
    patch: Uint8ClampedArray;
    colorTable?: number[][];
    transparentIndex?: number;
  }
  export interface ParsedGif {
    lsd: { width: number; height: number };
    frames: ParsedFrame[];
  }
  export function parseGIF(buffer: ArrayBuffer): ParsedGif;
  export function decompressFrames(gif: ParsedGif, buildImagePatches: boolean): ParsedFrame[];
}
