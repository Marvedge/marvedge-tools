/**
 * Universal GIF Encoder export wrapper.
 * Resolves gifenc across all module environments:
 * - Next.js Turbopack / Webpack (browser bundle with ESM module field)
 * - Web Worker bundlers
 * - Node.js ESM (vitest / SSR)
 * - Node.js CommonJS
 */

import * as _gifencModule from "gifenc";
import _gifencDefault from "gifenc";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mod: any = _gifencModule;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const def: any = _gifencDefault;

export const GIFEncoder: typeof import("gifenc")["GIFEncoder"] =
  (typeof mod?.GIFEncoder === "function" ? mod.GIFEncoder : null) ||
  (typeof def?.GIFEncoder === "function" ? def.GIFEncoder : null) ||
  (typeof def === "function" ? def : null) ||
  (typeof mod?.default === "function" ? mod.default : null) ||
  mod?.default?.GIFEncoder;

export const quantize: typeof import("gifenc")["quantize"] =
  mod?.quantize ||
  def?.quantize ||
  mod?.default?.quantize ||
  def?.default?.quantize;

export const applyPalette: typeof import("gifenc")["applyPalette"] =
  mod?.applyPalette ||
  def?.applyPalette ||
  mod?.default?.applyPalette ||
  def?.default?.applyPalette;
