import {
  MAX_GENERATED_AUDIO_BYTES,
  WAV_BIT_DEPTH,
  WAV_CHANNELS,
  WAV_HEADER_BYTE_LENGTH,
  WAV_SAMPLE_RATE_HZ,
} from "./config";
import { isRiffWavBuffer } from "./utils";

const MIN_SUPPORTED_SAMPLE_RATE_HZ = 8000;
const MAX_SUPPORTED_SAMPLE_RATE_HZ = 96000;
const MAX_SUPPORTED_CHANNELS = 8;

export interface ParsedGenericWav {
  audioFormat: number; // 1 = Linear PCM, 3 = IEEE Float
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  blockAlign: number;
  pcmData: Uint8Array;
}

export type GenericWavParseResult =
  | { ok: true; wav: ParsedGenericWav }
  | { ok: false; reason: string };

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0
  );
}

/**
 * Parses a RIFF/WAVE buffer with arbitrary PCM sample rate, channel count, and bit depth
 * (8/16/24/32-bit Linear PCM or 32-bit IEEE Float) so non-24 kHz TTS providers like Piper
 * (typically 22,050 Hz or 16,000 Hz) can be cleanly normalized before stitching.
 */
export function parseGenericPcmWavBuffer(
  wavBytes: Uint8Array
): GenericWavParseResult {
  if (wavBytes.byteLength < WAV_HEADER_BYTE_LENGTH) {
    return {
      ok: false,
      reason: `WAV buffer is too short (${wavBytes.byteLength} bytes); minimum valid WAV header is 44 bytes.`,
    };
  }

  if (
    readFourCC(wavBytes, 0) !== "RIFF" ||
    readFourCC(wavBytes, 8) !== "WAVE"
  ) {
    return {
      ok: false,
      reason: "Invalid WAV container: missing RIFF/WAVE header markers.",
    };
  }

  const view = new DataView(
    wavBytes.buffer,
    wavBytes.byteOffset,
    wavBytes.byteLength
  );

  let offset = 12;
  let fmtFound = false;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;

  let dataFound = false;
  let dataByteLength = 0;
  let dataByteOffset = 0;

  while (offset + 8 <= wavBytes.byteLength) {
    const chunkId = readFourCC(wavBytes, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    // Some streaming WAV generators (including stdout piping) set data size to 0xFFFFFFFF or 0;
    // reject corrupted sizes for non-data chunks, and clamp/reject invalid data sizes safely.
    if (chunkId === "data") {
      dataFound = true;
      dataByteOffset = chunkDataStart;
      const availableBytes = wavBytes.byteLength - chunkDataStart;
      if (chunkSize === 0xffffffff || chunkSize === 0x7fffffff) {
        dataByteLength = availableBytes;
      } else if (chunkDataStart + chunkSize > wavBytes.byteLength) {
        return {
          ok: false,
          reason: `WAV data chunk declares ${chunkSize} bytes, exceeding remaining buffer length (${availableBytes} bytes).`,
        };
      } else {
        dataByteLength = chunkSize;
      }
      break;
    }

    if (chunkDataStart + chunkSize > wavBytes.byteLength) {
      return {
        ok: false,
        reason: `WAV chunk "${chunkId}" declares ${chunkSize} bytes, exceeding remaining buffer length (${wavBytes.byteLength - chunkDataStart} bytes).`,
      };
    }

    if (chunkId === "fmt ") {
      if (chunkSize < 16) {
        return {
          ok: false,
          reason: `WAV fmt chunk size (${chunkSize}) is invalid.`,
        };
      }
      fmtFound = true;
      audioFormat = view.getUint16(chunkDataStart, true);
      channels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      blockAlign = view.getUint16(chunkDataStart + 12, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (!fmtFound || !dataFound) {
    return {
      ok: false,
      reason: "Invalid WAV container: missing required fmt or data sub-chunk.",
    };
  }

  if (audioFormat !== 1 && audioFormat !== 3) {
    return {
      ok: false,
      reason: `Unsupported WAV audio format (${audioFormat}); expected Linear PCM (1) or IEEE Float (3).`,
    };
  }

  if (
    sampleRate < MIN_SUPPORTED_SAMPLE_RATE_HZ ||
    sampleRate > MAX_SUPPORTED_SAMPLE_RATE_HZ
  ) {
    return {
      ok: false,
      reason: `Unsupported WAV sample rate (${sampleRate} Hz); expected between ${MIN_SUPPORTED_SAMPLE_RATE_HZ} and ${MAX_SUPPORTED_SAMPLE_RATE_HZ} Hz.`,
    };
  }

  if (channels < 1 || channels > MAX_SUPPORTED_CHANNELS) {
    return {
      ok: false,
      reason: `Unsupported WAV channel count (${channels}); expected 1-${MAX_SUPPORTED_CHANNELS}.`,
    };
  }

  const validBitDepth =
    audioFormat === 1
      ? bitsPerSample === 8 ||
        bitsPerSample === 16 ||
        bitsPerSample === 24 ||
        bitsPerSample === 32
      : bitsPerSample === 32;

  if (!validBitDepth) {
    return {
      ok: false,
      reason: `Unsupported WAV bit depth (${bitsPerSample}-bit) for format ${audioFormat}.`,
    };
  }

  const expectedBlockAlign = (channels * bitsPerSample) / 8;
  if (blockAlign !== expectedBlockAlign) {
    return {
      ok: false,
      reason: `WAV blockAlign (${blockAlign}) does not match channels * bytesPerSample (${expectedBlockAlign}).`,
    };
  }

  if (dataByteLength <= 0 || dataByteLength % expectedBlockAlign !== 0) {
    return {
      ok: false,
      reason: `WAV PCM data length (${dataByteLength} bytes) is empty or misaligned with ${expectedBlockAlign}-byte frames.`,
    };
  }

  return {
    ok: true,
    wav: {
      audioFormat,
      channels,
      sampleRate,
      bitsPerSample,
      blockAlign: expectedBlockAlign,
      pcmData: wavBytes.slice(dataByteOffset, dataByteOffset + dataByteLength),
    },
  };
}

/**
 * Decodes PCM frames (8/16/24/32-bit int or 32-bit float, 1..N channels) to mono Float32 [-1, 1].
 */
export function decodePcmToMonoFloat32(
  pcmData: Uint8Array,
  format: {
    channels: number;
    bitsPerSample: number;
    audioFormat: number;
  }
): Float32Array {
  const bytesPerSample = format.bitsPerSample / 8;
  const frameSize = format.channels * bytesPerSample;
  const frameCount = Math.floor(pcmData.byteLength / frameSize);
  const mono = new Float32Array(frameCount);
  const view = new DataView(
    pcmData.buffer,
    pcmData.byteOffset,
    pcmData.byteLength
  );

  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    const frameOffset = frame * frameSize;

    for (let ch = 0; ch < format.channels; ch += 1) {
      const sampleOffset = frameOffset + ch * bytesPerSample;
      let sample = 0;

      if (format.audioFormat === 3 && format.bitsPerSample === 32) {
        sample = view.getFloat32(sampleOffset, true);
      } else if (format.bitsPerSample === 8) {
        // 8-bit WAV PCM is unsigned [0..255] centered at 128
        sample = (view.getUint8(sampleOffset) - 128) / 128;
      } else if (format.bitsPerSample === 16) {
        sample = view.getInt16(sampleOffset, true) / 32768;
      } else if (format.bitsPerSample === 24) {
        const b0 = pcmData[sampleOffset] ?? 0;
        const b1 = pcmData[sampleOffset + 1] ?? 0;
        const b2 = pcmData[sampleOffset + 2] ?? 0;
        let int24 = b0 | (b1 << 8) | (b2 << 16);
        if (int24 & 0x800000) {
          int24 |= ~0xffffff;
        }
        sample = int24 / 8388608;
      } else if (format.bitsPerSample === 32) {
        sample = view.getInt32(sampleOffset, true) / 2147483648;
      }

      if (Number.isFinite(sample)) {
        sum += Math.max(-1, Math.min(1, sample));
      }
    }

    mono[frame] = sum / format.channels;
  }

  return mono;
}

/**
 * Resamples mono Float32 audio from `sourceSampleRate` to `targetSampleRate` using a
 * Hann-windowed sinc interpolation kernel (radius 8, with anti-aliasing cutoff when downsampling).
 */
export function resampleMonoFloat32(
  samples: Float32Array,
  sourceSampleRate: number,
  targetSampleRate: number
): Float32Array {
  if (samples.length === 0 || sourceSampleRate === targetSampleRate) {
    return samples;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const output = new Float32Array(outputLength);

  const kernelRadius = 8;
  // Anti-aliasing low-pass cutoff when downsampling (ratio > 1)
  const cutoff = ratio > 1 ? 1 / ratio : 1;
  const filterRadius = Math.ceil(kernelRadius / cutoff);

  for (let i = 0; i < outputLength; i += 1) {
    const srcPos = i * ratio;
    const center = Math.floor(srcPos);
    let acc = 0;
    let weightSum = 0;

    const start = Math.max(0, center - filterRadius);
    const end = Math.min(samples.length - 1, center + filterRadius);

    for (let j = start; j <= end; j += 1) {
      const dist = srcPos - j;
      const scaled = dist * cutoff;
      const sinc =
        Math.abs(scaled) < 1e-7
          ? 1
          : Math.sin(Math.PI * scaled) / (Math.PI * scaled);
      const windowArg = (dist / filterRadius + 1) * 0.5;
      const hann =
        windowArg >= 0 && windowArg <= 1
          ? 0.5 * (1 - Math.cos(2 * Math.PI * windowArg))
          : 0;
      const weight = sinc * hann * cutoff;
      acc += (samples[j] ?? 0) * weight;
      weightSum += weight;
    }

    output[i] =
      weightSum > 1e-7 ? Math.max(-1, Math.min(1, acc / weightSum)) : 0;
  }

  return output;
}

export function encodeMonoFloat32ToInt16Pcm(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 =
      clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(i * 2, Math.max(-32768, Math.min(32767, int16)), true);
  }
  return bytes;
}

export type NormalizedPcmResult =
  | {
      ok: true;
      pcmData: Uint8Array;
      sourceSampleRate: number;
      sourceChannels: number;
      sourceBitDepth: number;
      resampled: boolean;
    }
  | {
      ok: false;
      reason: string;
    };

/**
 * Normalizes provider audio (WAV container or raw PCM with explicit metadata) into
 * canonical 24,000 Hz, 16-bit, mono Linear PCM ready for WAV container wrapping or stitching.
 */
export function normalizeAudioToCanonicalPcm(
  input: {
    bytes: Uint8Array;
    mimeType?: string;
    sampleRate?: number;
    channels?: number;
    bitDepth?: number;
    audioFormat?: number;
  },
  maxOutputBytes: number = MAX_GENERATED_AUDIO_BYTES
): NormalizedPcmResult {
  if (!input.bytes || input.bytes.byteLength === 0) {
    return {
      ok: false,
      reason: "Provider returned an empty audio buffer (0 bytes).",
    };
  }

  const normalizedMime = (input.mimeType ?? "").toLowerCase().trim();
  if (normalizedMime.length > 0) {
    const isAllowedMime =
      normalizedMime.startsWith("audio/wav") ||
      normalizedMime.startsWith("audio/x-wav") ||
      normalizedMime.startsWith("audio/wave") ||
      normalizedMime.startsWith("audio/pcm") ||
      normalizedMime.startsWith("audio/l16");

    if (!isAllowedMime) {
      return {
        ok: false,
        reason: `Unsupported provider audio MIME type "${input.mimeType}". Expected WAV or PCM audio.`,
      };
    }
  }

  const declaresWavMime =
    normalizedMime.startsWith("audio/wav") ||
    normalizedMime.startsWith("audio/x-wav") ||
    normalizedMime.startsWith("audio/wave");

  let sourceSampleRate: number;
  let sourceChannels: number;
  let sourceBitDepth: number;
  let sourceAudioFormat: number;
  let rawPcm: Uint8Array;

  if (isRiffWavBuffer(input.bytes) || declaresWavMime) {
    const parsed = parseGenericPcmWavBuffer(input.bytes);
    if (!parsed.ok) {
      return parsed;
    }
    sourceSampleRate = parsed.wav.sampleRate;
    sourceChannels = parsed.wav.channels;
    sourceBitDepth = parsed.wav.bitsPerSample;
    sourceAudioFormat = parsed.wav.audioFormat;
    rawPcm = parsed.wav.pcmData;
  } else {
    if (
      typeof input.sampleRate !== "number" ||
      input.sampleRate < MIN_SUPPORTED_SAMPLE_RATE_HZ ||
      input.sampleRate > MAX_SUPPORTED_SAMPLE_RATE_HZ
    ) {
      return {
        ok: false,
        reason: `Raw PCM chunk requires a valid sampleRate (${MIN_SUPPORTED_SAMPLE_RATE_HZ}-${MAX_SUPPORTED_SAMPLE_RATE_HZ} Hz).`,
      };
    }
    sourceSampleRate = input.sampleRate;
    sourceChannels = input.channels ?? WAV_CHANNELS;
    sourceBitDepth = input.bitDepth ?? WAV_BIT_DEPTH;
    sourceAudioFormat = input.audioFormat ?? 1;

    const expectedFrameSize = (sourceChannels * sourceBitDepth) / 8;
    if (
      sourceChannels < 1 ||
      sourceChannels > MAX_SUPPORTED_CHANNELS ||
      ![8, 16, 24, 32].includes(sourceBitDepth) ||
      input.bytes.byteLength % expectedFrameSize !== 0
    ) {
      return {
        ok: false,
        reason: `Raw PCM chunk (${input.bytes.byteLength} bytes) does not align with ${sourceChannels}ch ${sourceBitDepth}-bit frames.`,
      };
    }
    rawPcm = input.bytes;
  }

  // Fast path: already canonical 24,000 Hz, 16-bit, mono Linear PCM
  if (
    sourceSampleRate === WAV_SAMPLE_RATE_HZ &&
    sourceChannels === WAV_CHANNELS &&
    sourceBitDepth === WAV_BIT_DEPTH &&
    sourceAudioFormat === 1
  ) {
    if (rawPcm.byteLength + WAV_HEADER_BYTE_LENGTH > maxOutputBytes) {
      return {
        ok: false,
        reason: `Normalized audio size (${(rawPcm.byteLength + WAV_HEADER_BYTE_LENGTH).toLocaleString()} bytes) exceeds the ${maxOutputBytes.toLocaleString()}-byte safety limit.`,
      };
    }
    return {
      ok: true,
      pcmData: rawPcm,
      sourceSampleRate,
      sourceChannels,
      sourceBitDepth,
      resampled: false,
    };
  }

  const monoFloat = decodePcmToMonoFloat32(rawPcm, {
    channels: sourceChannels,
    bitsPerSample: sourceBitDepth,
    audioFormat: sourceAudioFormat,
  });

  const resampledFloat = resampleMonoFloat32(
    monoFloat,
    sourceSampleRate,
    WAV_SAMPLE_RATE_HZ
  );

  const outputPcm = encodeMonoFloat32ToInt16Pcm(resampledFloat);
  if (outputPcm.byteLength + WAV_HEADER_BYTE_LENGTH > maxOutputBytes) {
    return {
      ok: false,
      reason: `Normalized audio size (${(outputPcm.byteLength + WAV_HEADER_BYTE_LENGTH).toLocaleString()} bytes) exceeds the ${maxOutputBytes.toLocaleString()}-byte safety limit.`,
    };
  }

  return {
    ok: true,
    pcmData: outputPcm,
    sourceSampleRate,
    sourceChannels,
    sourceBitDepth,
    resampled: sourceSampleRate !== WAV_SAMPLE_RATE_HZ,
  };
}
