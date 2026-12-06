import "gifuct-js";

declare module "gifuct-js" {
  export interface RawGifFrameImage {
    descriptor: {
      left: number;
      top: number;
      width: number;
      height: number;
      lct: { exists: boolean; interlaced: boolean; sort: boolean; size: number };
    };
    data: { minCodeSize: number; blocks: Uint8Array[] };
  }

  export interface ParsedFrame {
    image?: RawGifFrameImage;
    gce?: {
      delay: number;
      transparentColorIndex: number;
      extras: { disposal: number; userInput: number; transparentColorGiven: boolean };
    };
  }

  export interface ParsedGif {
    gct: number[][];
  }

  export function decompressFrame(
    frame: ParsedFrame,
    gct: number[][],
    buildImagePatch: boolean,
  ): ParsedFrame;
}
