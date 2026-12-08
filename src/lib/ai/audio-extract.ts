"use client";

import { MAX_AUDIO_FILE_BYTES } from "./media";

export const TARGET_EXTRACTION_SAMPLE_RATE = 16_000;
export const MAX_BROWSER_EXTRACT_SOURCE_BYTES = 250 * 1024 * 1024;

export interface AudioExtractionResult {
  file: File;
  originalBytes: number;
  extractedBytes: number;
  durationSeconds: number;
  reducedSize: boolean;
}

/**
 * Encodes mono Float32 PCM samples (-1..1) into a standard 16-bit PCM RIFF/WAVE Blob.
 */
export function encodeMonoPcmWav(
  samples: Float32Array,
  sampleRate = TARGET_EXTRACTION_SAMPLE_RATE,
): ArrayBuffer {
  const numSamples = samples.length;
  const headerSize = 44;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(headerSize + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = headerSize;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

/**
 * Downmixes multi-channel AudioBuffer data to mono and linearly resamples to targetRate
 * when OfflineAudioContext is unavailable.
 */
export function downmixAndResampleLinear(
  channels: Float32Array[],
  sourceRate: number,
  targetRate = TARGET_EXTRACTION_SAMPLE_RATE,
): Float32Array {
  const numChannels = channels.length;
  const sourceLength = channels[0]?.length ?? 0;
  if (numChannels === 0 || sourceLength === 0 || sourceRate <= 0) {
    return new Float32Array(0);
  }

  const mono = new Float32Array(sourceLength);
  for (let ch = 0; ch < numChannels; ch++) {
    const data = channels[ch]!;
    for (let i = 0; i < sourceLength; i++) {
      mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) / numChannels;
    }
  }

  if (sourceRate === targetRate) {
    return mono;
  }

  const ratio = sourceRate / targetRate;
  const outLength = Math.max(1, Math.round(sourceLength / ratio));
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const low = Math.floor(srcPos);
    const high = Math.min(sourceLength - 1, low + 1);
    const frac = srcPos - low;
    out[i] = (mono[low] ?? 0) * (1 - frac) + (mono[high] ?? 0) * frac;
  }

  return out;
}

export interface BrowserAudioDeps {
  createAudioContext?: () => {
    decodeAudioData: (buf: ArrayBuffer) => Promise<AudioBuffer>;
    close: () => Promise<void>;
  };
  resampleAudioBuffer?: (decoded: AudioBuffer, targetRate: number) => Promise<Float32Array>;
}

async function defaultResampleWithOfflineContext(
  decoded: AudioBuffer,
  targetRate: number,
): Promise<Float32Array> {
  if (typeof OfflineAudioContext !== "undefined") {
    const targetFrames = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, targetFrames, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  }

  const channels: Float32Array[] = [];
  for (let i = 0; i < decoded.numberOfChannels; i++) {
    channels.push(decoded.getChannelData(i));
  }
  return downmixAndResampleLinear(channels, decoded.sampleRate, targetRate);
}

/**
 * Extracts and resamples audio in the browser into a compact 16 kHz mono WAV File.
 * Never uploads anything; caller must validate whether extractedBytes <= MAX_AUDIO_FILE_BYTES.
 */
export async function extractAudioInBrowser(
  file: File,
  options?: {
    signal?: AbortSignal;
    onProgress?: (stage: string) => void;
    deps?: BrowserAudioDeps;
  },
): Promise<AudioExtractionResult> {
  const throwIfAborted = () => {
    if (options?.signal?.aborted) {
      throw new DOMException("Audio extraction cancelled.", "AbortError");
    }
  };

  throwIfAborted();

  if (file.size <= 0) {
    throw new Error("Cannot extract audio from an empty file.");
  }

  if (file.size > MAX_BROWSER_EXTRACT_SOURCE_BYTES) {
    throw new Error(
      `File is ${(file.size / (1024 * 1024)).toFixed(1)} MB, which is too large for safe in-browser audio decoding (max 250 MB). Trim or compress the video first.`,
    );
  }

  const AudioCtxCtor =
    options?.deps?.createAudioContext ??
    (() => {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        throw new Error(
          "Your browser does not support Web Audio decoding for audio extraction. Upload an audio/video file under 24 MB directly.",
        );
      }
      return new Ctor();
    });

  options?.onProgress?.("Reading media bytes locally...");
  const arrayBuffer = await file.arrayBuffer();
  throwIfAborted();

  const audioCtx = AudioCtxCtor();
  let decoded: AudioBuffer;
  try {
    options?.onProgress?.("Decoding audio track in browser...");
    decoded = await audioCtx.decodeAudioData(arrayBuffer);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error(
      "Could not decode an audio track from this file in your browser (unsupported codec or silent video). Try trimming or converting to MP3/M4A/WAV under 24 MB.",
    );
  } finally {
    await audioCtx.close().catch(() => {});
  }

  throwIfAborted();

  if (!decoded || decoded.length === 0 || !Number.isFinite(decoded.duration) || decoded.duration <= 0) {
    throw new Error("No decodable audio track was found in this file.");
  }

  options?.onProgress?.("Resampling to compact 16 kHz mono WAV...");
  const resampled = options?.deps?.resampleAudioBuffer
    ? await options.deps.resampleAudioBuffer(decoded, TARGET_EXTRACTION_SAMPLE_RATE)
    : await defaultResampleWithOfflineContext(decoded, TARGET_EXTRACTION_SAMPLE_RATE);

  throwIfAborted();

  if (resampled.length === 0) {
    throw new Error("Extracted audio buffer was empty.");
  }

  const wavBuffer = encodeMonoPcmWav(resampled, TARGET_EXTRACTION_SAMPLE_RATE);
  const baseName = file.name.replace(/\.[^.]+$/, "") || "extracted-audio";
  const extractedFile = new File([wavBuffer], `${baseName}-audio.wav`, {
    type: "audio/wav",
  });

  if (extractedFile.size > MAX_AUDIO_FILE_BYTES) {
    throw new Error(
      `Extracted WAV audio is ${(extractedFile.size / (1024 * 1024)).toFixed(2)} MB, which still exceeds the 24 MB upload limit. Trim the recording into shorter segments (under ~12 minutes for 16 kHz WAV) or upload a compressed MP3/M4A file under 24 MB.`,
    );
  }

  return {
    file: extractedFile,
    originalBytes: file.size,
    extractedBytes: extractedFile.size,
    durationSeconds: decoded.duration,
    reducedSize: extractedFile.size < file.size,
  };
}
