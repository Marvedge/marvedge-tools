import "server-only";

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { normalizeAudioToCanonicalPcm } from "../audio-normalizer";
import {
  MAX_GENERATED_AUDIO_BYTES,
  VOICEOVER_STUDIO_CONFIG,
  WAV_BIT_DEPTH,
  WAV_CHANNELS,
  WAV_SAMPLE_RATE_HZ,
} from "../config";
import type {
  GatewayAdapterExecutionResult,
  ValidatedVoiceoverRequest,
  VoiceoverGatewayAdapter,
} from "../gateway";
import type {
  CanonicalToneId,
  CanonicalVoiceId,
  ScriptTakeChunk,
  VoiceoverGenerateErrorDetail,
  VoiceoverGenerateReceipt,
} from "../types";

export interface PiperToneProsody {
  lengthScale: number;
  noiseScale: number;
  noiseWScale: number;
}

export interface PiperVoiceModelMapping {
  voiceId: CanonicalVoiceId;
  displayName: string;
  gender: "Female" | "Male" | "Awaiting human confirmation";
  genderVerified: boolean;
  piperModelId: string;
  speakerId?: number;
  nativeSampleRateHz: number;
  license: string;
  baseLicense: string;
  requiresAttribution: boolean;
  datasetSource: string;
  modelRevision: string;
  onnxRevision: string;
  configRevision: string;
  modelCardRevision: string;
  onnxSha256: string;
  configSha256: string;
  modelCardSha256: string;
  voiceCharacteristics: string;
  differenceNote: string;
  onnxDownloadUrl: string;
  configDownloadUrl: string;
  modelCardDownloadUrl: string;
}

export const PIPER_RUNTIME_LICENSE_SUMMARY = {
  runtimePackage: "piper-tts==1.9.0 (OHF-Voice/piper1-gpl)",
  runtimeLicense: "GPL-3.0-or-later (with statically linked espeak-ng GPL-3.0-or-later)",
  releaseStage: "INTERNAL / STAGING ONLY — PENDING LEGAL APPROVAL",
  isolationNote:
    "Executed in an isolated HTTP CPU sidecar container and never statically linked into the Next.js bundle. Sidecar isolation alone does NOT eliminate GPL obligations if the image is distributed or depending on counsel review.",
} as const;

export const PIPER_TONE_PROSODY_MAP: Record<CanonicalToneId, PiperToneProsody> = {
  Natural: { lengthScale: 1.0, noiseScale: 0.667, noiseWScale: 0.8 },
  Energetic: { lengthScale: 0.9, noiseScale: 0.78, noiseWScale: 0.85 },
  Calm: { lengthScale: 1.12, noiseScale: 0.55, noiseWScale: 0.65 },
  Dramatic: { lengthScale: 1.06, noiseScale: 0.85, noiseWScale: 0.92 },
};

export const PIPER_VOICE_MODEL_MAP: Record<
  CanonicalVoiceId,
  PiperVoiceModelMapping
> = {
  Clara: {
    voiceId: "Clara",
    displayName: "Clara",
    gender: "Female",
    genderVerified: true,
    piperModelId: "en_US-ljspeech-medium",
    nativeSampleRateHz: 22050,
    license: "Public Domain",
    baseLicense: "None (Trained from scratch)",
    requiresAttribution: false,
    datasetSource: "LJ Speech (LibriVox, trained from scratch)",
    modelRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    onnxRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    configRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    modelCardRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    onnxSha256: "6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22",
    configSha256: "141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860",
    modelCardSha256: "fbee1529c89d36b3fe76d7e9f3f832dce17f44900a52d76a9bda735654766b4d",
    voiceCharacteristics: "US English female; firm, clear, steady narration",
    differenceNote:
      "22,050 Hz single-speaker Public Domain model normalized to 24,000 Hz 16-bit mono WAV.",
    onnxDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx",
    configDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx.json",
    modelCardDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/ljspeech/medium/MODEL_CARD",
  },
  Mason: {
    voiceId: "Mason",
    displayName: "Mason",
    gender: "Awaiting human confirmation",
    genderVerified: false,
    piperModelId: "en_US-mike-medium",
    nativeSampleRateHz: 22050,
    license: "CC0 1.0",
    baseLicense: "CC0 1.0 (nl_BE-rdh-medium, trained from scratch)",
    requiresAttribution: false,
    datasetSource: "OHF-Voice/voice-datasets en_US/mike (CC0), fine-tuned from CC0 rdh",
    modelRevision: "cf910fb59f1d79ab3b625a63993a108751c6c25d",
    onnxRevision: "cf910fb59f1d79ab3b625a63993a108751c6c25d",
    configRevision: "0ca208afc2a2ee102b1e961e72e0a7e4907be3d0",
    modelCardRevision: "cf910fb59f1d79ab3b625a63993a108751c6c25d",
    onnxSha256: "6876866e3dfadc7f044bc5e4fbac16c47b5a1e79eaec04e3bb0c2c6e9da8a857",
    configSha256: "8c6e040667a91624501e4b30c460ef389ad3c995164788c89dd9522151ecbc4c",
    modelCardSha256: "ea592884aef014bdb262cd40f8dc1bbdfa34872de4c444b3c3a56c4cdaa8dcb2",
    voiceCharacteristics:
      "US English · Gender: Awaiting human confirmation; balanced, approachable, engaging",
    differenceNote:
      "Verified CC0->CC0 commercial-use model replacing rejected Puck/bryce; speaker gender presentation awaiting human audio confirmation.",
    onnxDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/mike/medium/en_US-mike-medium.onnx",
    configDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/0ca208afc2a2ee102b1e961e72e0a7e4907be3d0/en/en_US/mike/medium/en_US-mike-medium.onnx.json",
    modelCardDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/mike/medium/MODEL_CARD",
  },
  Graham: {
    voiceId: "Graham",
    displayName: "Graham",
    gender: "Male",
    genderVerified: true,
    piperModelId: "en_US-norman-medium",
    nativeSampleRateHz: 22050,
    license: "Public Domain",
    baseLicense: "None (Trained from scratch)",
    requiresAttribution: false,
    datasetSource: "LibriVox single-speaker public-domain corpus (trained from scratch)",
    modelRevision: "e70533d22ac02da609b7427dd1a8bd5349295e98",
    onnxRevision: "e70533d22ac02da609b7427dd1a8bd5349295e98",
    configRevision: "e70533d22ac02da609b7427dd1a8bd5349295e98",
    modelCardRevision: "e70533d22ac02da609b7427dd1a8bd5349295e98",
    onnxSha256: "b9739443232a80a59c7d18810dd856899bf16a7964725f5ab81ea49b1351cb71",
    configSha256: "6c2db7f558a4a8deb9fe822583c1c5105f6c4e834dd0f9de8ad17a888ee9fe1d",
    modelCardSha256: "60eaf4d10009d1bd4a1aa555d337dae00f60421d72fee415b9139a021e7cb5d0",
    voiceCharacteristics: "US English male; measured, informative, instructional",
    differenceNote:
      "Steady documentary/tutorial cadence normalized from 22,050 Hz to 24,000 Hz 16-bit mono WAV.",
    onnxDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/e70533d22ac02da609b7427dd1a8bd5349295e98/en/en_US/norman/medium/en_US-norman-medium.onnx",
    configDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/e70533d22ac02da609b7427dd1a8bd5349295e98/en/en_US/norman/medium/en_US-norman-medium.onnx.json",
    modelCardDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/e70533d22ac02da609b7427dd1a8bd5349295e98/en/en_US/norman/medium/MODEL_CARD",
  },
  Hannah: {
    voiceId: "Hannah",
    displayName: "Hannah",
    gender: "Female",
    genderVerified: true,
    piperModelId: "en_US-kristin-medium",
    nativeSampleRateHz: 22050,
    license: "Public Domain",
    baseLicense: "None (Trained from scratch)",
    requiresAttribution: false,
    datasetSource: "LibriVox single-speaker public-domain corpus (trained from scratch)",
    modelRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    onnxRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    configRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    modelCardRevision: "bae641dcb5a608cff81ccaf7ff018baaca1a33e1",
    onnxSha256: "5849957f929cbf720c258f8458692d6103fff2f0e3d3b19c8259474bb06a18d4",
    configSha256: "5681426d4aead22195de70531eeeeddb46493cfaffc5764b2ea3db73428b651c",
    modelCardSha256: "8c181b1d5f7d8152b914faab941fcbe6b8f0495e63e5189d6f27b8c68c8393fc",
    voiceCharacteristics: "US English female; natural, conversational, warm",
    differenceNote:
      "Conversational US English female model normalized from 22,050 Hz to 24,000 Hz 16-bit mono WAV.",
    onnxDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/kristin/medium/en_US-kristin-medium.onnx",
    configDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/kristin/medium/en_US-kristin-medium.onnx.json",
    modelCardDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/kristin/medium/MODEL_CARD",
  },
  Grant: {
    voiceId: "Grant",
    displayName: "Grant",
    gender: "Awaiting human confirmation",
    genderVerified: false,
    piperModelId: "en_US-joe-medium",
    nativeSampleRateHz: 22050,
    license: "CC0 1.0",
    baseLicense: "CC0 1.0 (nl_BE-rdh-medium, trained from scratch)",
    requiresAttribution: false,
    datasetSource: "OHF-Voice/voice-datasets en_US/joe (CC0), fine-tuned from CC0 rdh",
    modelRevision: "cf910fb59f1d79ab3b625a63993a108751c6c25d",
    onnxRevision: "cf910fb59f1d79ab3b625a63993a108751c6c25d",
    configRevision: "0ca208afc2a2ee102b1e961e72e0a7e4907be3d0",
    modelCardRevision: "cf910fb59f1d79ab3b625a63993a108751c6c25d",
    onnxSha256: "abf4b998e34045cbd00eaf050de2de620f81ded6eb8b85a24b022a1c2b3f08d2",
    configSha256: "9b91a652090ffa8a49e36569afa9acc8ead2b3a22a950e8e6ca11914f3e85d56",
    modelCardSha256: "4b319248135916e8f5433ce7a9fe5271026b05cb598bab05807b22cb17fd129b",
    voiceCharacteristics:
      "US English · Gender: Awaiting human confirmation; assertive, resonant, crisp",
    differenceNote:
      "Verified CC0->CC0 model tuned via Piper VITS prosody scales; speaker gender presentation awaiting human audio confirmation.",
    onnxDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/joe/medium/en_US-joe-medium.onnx",
    configDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/0ca208afc2a2ee102b1e961e72e0a7e4907be3d0/en/en_US/joe/medium/en_US-joe-medium.onnx.json",
    modelCardDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/joe/medium/MODEL_CARD",
  },
  Natalie: {
    voiceId: "Natalie",
    displayName: "Natalie",
    gender: "Awaiting human confirmation",
    genderVerified: false,
    piperModelId: "en_US-kathleen-medium",
    nativeSampleRateHz: 22050,
    license: "CC0 1.0",
    baseLicense: "CC BY 4.0 (en_US-hifi_tts_92-medium, OpenSLR 109)",
    requiresAttribution: true,
    datasetSource:
      "OHF-Voice/voice-datasets en_US/kathleen (CC0), fine-tuned from CC BY 4.0 hifi_tts_92",
    modelRevision: "2f358b6a560e3a913ebf509b2f3344f20b367f94",
    onnxRevision: "2f358b6a560e3a913ebf509b2f3344f20b367f94",
    configRevision: "0ca208afc2a2ee102b1e961e72e0a7e4907be3d0",
    modelCardRevision: "2f358b6a560e3a913ebf509b2f3344f20b367f94",
    onnxSha256: "173115e17ff8efb7aa895a4957fb0bccf7c6d9048d82f8c5821902a68f959cc3",
    configSha256: "9cb87b28715abfe6d73a70df52283fe29849950ecce74d2c36556db91d93c124",
    modelCardSha256: "d3b55579642e55fede59e8ba0c5c6463d0ce09841fbffad4f657b77db8f11320",
    voiceCharacteristics:
      "US English · Gender: Awaiting human confirmation; articulate, clear, expressive",
    differenceNote:
      "Verified US English medium model replacing rejected Leda/john; speaker gender presentation awaiting human confirmation; requires Hi-Fi TTS OpenSLR 109 CC BY 4.0 attribution.",
    onnxDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/2f358b6a560e3a913ebf509b2f3344f20b367f94/en/en_US/kathleen/medium/en_US-kathleen-medium.onnx",
    configDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/0ca208afc2a2ee102b1e961e72e0a7e4907be3d0/en/en_US/kathleen/medium/en_US-kathleen-medium.onnx.json",
    modelCardDownloadUrl:
      "https://huggingface.co/rhasspy/piper-voices/resolve/2f358b6a560e3a913ebf509b2f3344f20b367f94/en/en_US/kathleen/medium/MODEL_CARD",
  },
};
import {
  computeDeterministicChecksum,
  computeScriptMetrics,
  encodeBytesToBase64,
  stitchAudioChunksToWav,
} from "../utils";

export const DEFAULT_PIPER_TAKE_TIMEOUT_MS = 25_000;
export const DEFAULT_PIPER_REQUEST_TIMEOUT_MS = 55_000;

export interface PiperRawTakeOutput {
  bytes: Uint8Array;
  mimeType: string;
  sampleRate?: number;
  channels?: number;
  bitDepth?: number;
}

export type PiperRawTakeResult =
  | { ok: true; audio: PiperRawTakeOutput }
  | { ok: false; httpStatus: number; error: VoiceoverGenerateErrorDetail };

export interface PiperTakeExecutionContext {
  take: ScriptTakeChunk;
  modelMapping: PiperVoiceModelMapping;
  prosody: PiperToneProsody;
  timeoutMs: number;
  signal?: AbortSignal;
}

export type PiperTakeSynthesizerFn = (
  ctx: PiperTakeExecutionContext
) => Promise<PiperRawTakeResult>;

export interface PiperAdapterOptions {
  /** Base URL for a Piper HTTP sidecar / Docker container (overrides local CLI mode). */
  piperUrl?: string;
  /** Directory containing `<modelId>.onnx` and `<modelId>.onnx.json` model files. */
  modelsDir?: string;
  /** Optional native `piper` binary path (if unset, uses `pythonBin -m piper`). */
  piperBin?: string;
  /** Python executable used when running `python -m piper` (defaults to `python`). */
  pythonBin?: string;
  /** Optional PYTHONPATH directory containing `piper-tts` dependencies. */
  pythonPath?: string;
  /** Per-take synthesis timeout in milliseconds. */
  takeTimeoutMs?: number;
  /** Total multi-take request timeout in milliseconds. */
  requestTimeoutMs?: number;
  /** Safety ceiling for final stitched WAV bytes. */
  maxGeneratedAudioBytes?: number;
  /** Optional custom take synthesizer for unit testing without spawning Piper. */
  customTakeSynthesizer?: PiperTakeSynthesizerFn;
  /** Optional fixed timestamp for deterministic tests. */
  fixedTimestampIso?: string;
}

function parsePositiveIntEnv(
  key: string,
  fallback: number,
  minValue = 500,
  maxValue = 300_000
): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < minValue || parsed > maxValue) {
    return fallback;
  }
  return parsed;
}

export function getDefaultPiperModelsDir(): string {
  return (
    process.env["VOICEOVER_PIPER_MODELS_DIR"] ||
    path.join(os.homedir(), ".cache", "marvedge-piper", "models")
  );
}

export function getDefaultPiperPythonPath(): string | undefined {
  if (process.env["VOICEOVER_PIPER_PYTHONPATH"]) {
    return process.env["VOICEOVER_PIPER_PYTHONPATH"];
  }
  const defaultPyDeps = path.join(
    os.homedir(),
    ".cache",
    "marvedge-piper",
    "pydeps"
  );
  return existsSync(defaultPyDeps) ? defaultPyDeps : undefined;
}

/**
 * Resolves the verified Piper voice model mapping for a canonical voice ID.
 */
export function resolvePiperVoiceModel(
  voiceId: ValidatedVoiceoverRequest["voice"]["id"]
): PiperVoiceModelMapping {
  return PIPER_VOICE_MODEL_MAP[voiceId];
}

function resolveToneProsody(
  validatedRequest: ValidatedVoiceoverRequest
): PiperToneProsody {
  return (
    PIPER_TONE_PROSODY_MAP[validatedRequest.tone.id] ?? {
      lengthScale: 1.0,
      noiseScale: 0.667,
      noiseWScale: 0.8,
    }
  );
}

async function synthesizeTakeViaHttpSidecar(
  baseUrl: string,
  ctx: PiperTakeExecutionContext
): Promise<PiperRawTakeResult> {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/synthesize`;
  const controller = new AbortController();

  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ctx.timeoutMs);

  const onParentAbort = () => {
    controller.abort();
  };
  if (ctx.signal) {
    if (ctx.signal.aborted) {
      clearTimeout(timeoutHandle);
      return {
        ok: false,
        httpStatus: 504,
        error: {
          code: "GATEWAY_TIMEOUT",
          message: `Synthesis request was aborted before take ${ctx.take.takeIndex + 1} of ${ctx.take.totalTakes}.`,
          retryable: true,
          failedTakeIndex: ctx.take.takeIndex,
          totalTakes: ctx.take.totalTakes,
        },
      };
    }
    ctx.signal.addEventListener("abort", onParentAbort, { once: true });
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "audio/wav, application/octet-stream",
      },
      body: JSON.stringify({
        text: ctx.take.text,
        model: ctx.modelMapping.piperModelId,
        speaker_id: ctx.modelMapping.speakerId ?? 0,
        length_scale: ctx.prosody.lengthScale,
        noise_scale: ctx.prosody.noiseScale,
        noise_w_scale: ctx.prosody.noiseWScale,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const status = response.status;
      if (status === 429) {
        return {
          ok: false,
          httpStatus: 429,
          error: {
            code: "RATE_LIMITED",
            message:
              "Piper TTS service is temporarily saturated (HTTP 429). Retry shortly.",
            retryable: true,
            retryAfterSeconds: 5,
            failedTakeIndex: ctx.take.takeIndex,
            totalTakes: ctx.take.totalTakes,
          },
        };
      }
      if (status === 503 || status === 404) {
        return {
          ok: false,
          httpStatus: 503,
          error: {
            code: "PROVIDER_UNAVAILABLE",
            message: `Piper TTS service could not load model "${ctx.modelMapping.piperModelId}" (HTTP ${status}).`,
            retryable: true,
            failedTakeIndex: ctx.take.takeIndex,
            totalTakes: ctx.take.totalTakes,
          },
        };
      }
      return {
        ok: false,
        httpStatus: 502,
        error: {
          code: "GATEWAY_ERROR",
          message: `Piper TTS service returned an error (HTTP ${status}) on take ${ctx.take.takeIndex + 1} of ${ctx.take.totalTakes}.`,
          retryable: status >= 500,
          failedTakeIndex: ctx.take.takeIndex,
          totalTakes: ctx.take.totalTakes,
        },
      };
    }

    const arrayBuffer = await response.arrayBuffer();
    const contentType = response.headers.get("content-type") ?? "audio/wav";
    return {
      ok: true,
      audio: {
        bytes: new Uint8Array(arrayBuffer),
        mimeType: contentType.split(";")[0]?.trim() || "audio/wav",
        sampleRate: ctx.modelMapping.nativeSampleRateHz,
      },
    };
  } catch {
    if (timedOut) {
      return {
        ok: false,
        httpStatus: 504,
        error: {
          code: "GATEWAY_TIMEOUT",
          message: `Piper TTS synthesis timed out after ${ctx.timeoutMs} ms on take ${ctx.take.takeIndex + 1} of ${ctx.take.totalTakes}.`,
          retryable: true,
          failedTakeIndex: ctx.take.takeIndex,
          totalTakes: ctx.take.totalTakes,
        },
      };
    }
    return {
      ok: false,
      httpStatus: 503,
      error: {
        code: "PROVIDER_UNAVAILABLE",
        message:
          "Piper TTS HTTP service is unreachable. Start the Piper sidecar container or configure local Piper CLI inference.",
        retryable: true,
        failedTakeIndex: ctx.take.takeIndex,
        totalTakes: ctx.take.totalTakes,
      },
    };
  } finally {
    clearTimeout(timeoutHandle);
    ctx.signal?.removeEventListener("abort", onParentAbort);
  }
}

async function synthesizeTakeViaLocalProcess(
  options: {
    modelsDir: string;
    piperBin?: string;
    pythonBin: string;
    pythonPath?: string;
  },
  ctx: PiperTakeExecutionContext
): Promise<PiperRawTakeResult> {
  const modelOnnxPath = path.join(
    options.modelsDir,
    `${ctx.modelMapping.piperModelId}.onnx`
  );
  const modelConfigPath = `${modelOnnxPath}.json`;

  if (!existsSync(modelOnnxPath) || !existsSync(modelConfigPath)) {
    return {
      ok: false,
      httpStatus: 503,
      error: {
        code: "PROVIDER_UNAVAILABLE",
        message: `Piper voice model "${ctx.modelMapping.piperModelId}" is not installed on the server. Download the model files into VOICEOVER_PIPER_MODELS_DIR or run the Piper Docker sidecar.`,
        retryable: true,
        failedTakeIndex: ctx.take.takeIndex,
        totalTakes: ctx.take.totalTakes,
      },
    };
  }

  const tmpWavPath = path.join(
    os.tmpdir(),
    `marvedge-piper-${randomUUID()}.wav`
  );

  const piperArgs = [
    "--model",
    modelOnnxPath,
    "--config",
    modelConfigPath,
    "--output-file",
    tmpWavPath,
    "--length-scale",
    String(ctx.prosody.lengthScale),
    "--noise-scale",
    String(ctx.prosody.noiseScale),
    "--noise-w",
    String(ctx.prosody.noiseWScale),
  ];

  if (ctx.modelMapping.speakerId !== undefined) {
    piperArgs.push("--speaker", String(ctx.modelMapping.speakerId));
  }

  const command = options.piperBin ? options.piperBin : options.pythonBin;
  const args = options.piperBin ? piperArgs : ["-m", "piper", ...piperArgs];

  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  if (options.pythonPath) {
    childEnv["PYTHONPATH"] = childEnv["PYTHONPATH"]
      ? `${options.pythonPath}${path.delimiter}${childEnv["PYTHONPATH"]}`
      : options.pythonPath;
  }

  try {
    const exitResult = await new Promise<
      | { kind: "ok" }
      | { kind: "timeout" }
      | { kind: "aborted" }
      | { kind: "spawn_error"; code?: string }
      | { kind: "exit_error"; exitCode: number | null }
    >((resolve) => {
      let settled = false;
      const finish = (
        res:
          | { kind: "ok" }
          | { kind: "timeout" }
          | { kind: "aborted" }
          | { kind: "spawn_error"; code?: string }
          | { kind: "exit_error"; exitCode: number | null }
      ) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeoutHandle);
          ctx.signal?.removeEventListener("abort", onAbort);
          resolve(res);
        }
      };

      const child = spawn(command, args, {
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "ignore", "pipe"],
        env: childEnv,
      });

      const killChild = () => {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        setTimeout(() => {
          try {
            if (!child.killed) {
              child.kill("SIGKILL");
            }
          } catch {
            // ignore
          }
        }, 500).unref();
      };

      const timeoutHandle = setTimeout(() => {
        killChild();
        finish({ kind: "timeout" });
      }, ctx.timeoutMs);

      const onAbort = () => {
        killChild();
        finish({ kind: "aborted" });
      };

      if (ctx.signal) {
        if (ctx.signal.aborted) {
          killChild();
          finish({ kind: "aborted" });
          return;
        }
        ctx.signal.addEventListener("abort", onAbort, { once: true });
      }

      // Drain stderr so child process cannot block on pipe buffer
      child.stderr?.resume();

      child.on("error", (err: NodeJS.ErrnoException) => {
        finish({ kind: "spawn_error", code: err.code });
      });

      child.on("close", (code) => {
        if (code === 0) {
          finish({ kind: "ok" });
        } else {
          finish({ kind: "exit_error", exitCode: code });
        }
      });

      child.stdin?.on("error", () => {
        // Handled by process error/close events
      });
      child.stdin?.end(ctx.take.text, "utf8");
    });

    if (exitResult.kind === "timeout" || exitResult.kind === "aborted") {
      return {
        ok: false,
        httpStatus: 504,
        error: {
          code: "GATEWAY_TIMEOUT",
          message:
            exitResult.kind === "timeout"
              ? `Local Piper synthesis timed out after ${ctx.timeoutMs} ms on take ${ctx.take.takeIndex + 1} of ${ctx.take.totalTakes}.`
              : `Voiceover synthesis was cancelled on take ${ctx.take.takeIndex + 1} of ${ctx.take.totalTakes}.`,
          retryable: true,
          failedTakeIndex: ctx.take.takeIndex,
          totalTakes: ctx.take.totalTakes,
        },
      };
    }

    if (exitResult.kind === "spawn_error") {
      return {
        ok: false,
        httpStatus: 503,
        error: {
          code: "PROVIDER_UNAVAILABLE",
          message:
            "Local Piper TTS runtime could not be started. Verify Python/piper-tts installation or configure VOICEOVER_PIPER_URL.",
          retryable: true,
          failedTakeIndex: ctx.take.takeIndex,
          totalTakes: ctx.take.totalTakes,
        },
      };
    }

    if (exitResult.kind === "exit_error") {
      return {
        ok: false,
        httpStatus: 502,
        error: {
          code: "GATEWAY_ERROR",
          message: `Piper TTS synthesis exited with code ${exitResult.exitCode ?? "unknown"} on take ${ctx.take.takeIndex + 1} of ${ctx.take.totalTakes}.`,
          retryable: true,
          failedTakeIndex: ctx.take.takeIndex,
          totalTakes: ctx.take.totalTakes,
        },
      };
    }

    const wavBuffer = await readFile(tmpWavPath);
    return {
      ok: true,
      audio: {
        bytes: new Uint8Array(
          wavBuffer.buffer,
          wavBuffer.byteOffset,
          wavBuffer.byteLength
        ),
        mimeType: "audio/wav",
        sampleRate: ctx.modelMapping.nativeSampleRateHz,
      },
    };
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      error: {
        code: "GATEWAY_ERROR",
        message: `Failed to read synthesized audio output for take ${ctx.take.takeIndex + 1} of ${ctx.take.totalTakes}.`,
        retryable: true,
        failedTakeIndex: ctx.take.takeIndex,
        totalTakes: ctx.take.totalTakes,
      },
    };
  } finally {
    await unlink(tmpWavPath).catch(() => {});
  }
}

export class PiperVoiceoverGatewayAdapter implements VoiceoverGatewayAdapter {
  public readonly adapterId = "marvedge-piper-tts-v1";
  public readonly providerId = "piper" as const;

  private readonly piperUrl?: string;
  private readonly modelsDir: string;
  private readonly piperBin?: string;
  private readonly pythonBin: string;
  private readonly pythonPath?: string;
  private readonly takeTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxGeneratedAudioBytes: number;
  private readonly customTakeSynthesizer?: PiperTakeSynthesizerFn;
  private readonly fixedTimestampIso?: string;

  constructor(options?: PiperAdapterOptions) {
    this.piperUrl =
      options?.piperUrl ?? process.env["VOICEOVER_PIPER_URL"]?.trim() ?? undefined;
    this.modelsDir = options?.modelsDir ?? getDefaultPiperModelsDir();
    this.piperBin =
      options?.piperBin ?? process.env["VOICEOVER_PIPER_BIN"]?.trim() ?? undefined;
    this.pythonBin =
      options?.pythonBin ?? process.env["VOICEOVER_PYTHON_BIN"]?.trim() ?? "python";
    this.pythonPath = options?.pythonPath ?? getDefaultPiperPythonPath();
    this.takeTimeoutMs =
      options?.takeTimeoutMs ??
      parsePositiveIntEnv(
        "VOICEOVER_TAKE_TIMEOUT_MS",
        DEFAULT_PIPER_TAKE_TIMEOUT_MS
      );
    this.requestTimeoutMs =
      options?.requestTimeoutMs ??
      parsePositiveIntEnv(
        "VOICEOVER_REQUEST_TIMEOUT_MS",
        DEFAULT_PIPER_REQUEST_TIMEOUT_MS
      );
    this.maxGeneratedAudioBytes =
      options?.maxGeneratedAudioBytes ?? MAX_GENERATED_AUDIO_BYTES;
    this.customTakeSynthesizer = options?.customTakeSynthesizer;
    this.fixedTimestampIso = options?.fixedTimestampIso;
  }

  private async synthesizeRawTake(
    ctx: PiperTakeExecutionContext
  ): Promise<PiperRawTakeResult> {
    if (this.customTakeSynthesizer) {
      return this.customTakeSynthesizer(ctx);
    }
    if (this.piperUrl) {
      return synthesizeTakeViaHttpSidecar(this.piperUrl, ctx);
    }
    return synthesizeTakeViaLocalProcess(
      {
        modelsDir: this.modelsDir,
        piperBin: this.piperBin,
        pythonBin: this.pythonBin,
        pythonPath: this.pythonPath,
      },
      ctx
    );
  }

  async execute(
    validatedRequest: ValidatedVoiceoverRequest,
    execOptions?: { signal?: AbortSignal }
  ): Promise<GatewayAdapterExecutionResult> {
    const modelMapping = resolvePiperVoiceModel(validatedRequest.voice.id);
    const prosody = resolveToneProsody(validatedRequest);
    const totalTakes = validatedRequest.takes.length;
    const deadlineMs = Date.now() + this.requestTimeoutMs;

    const normalizedChunks: Array<{
      bytes: Uint8Array;
      mimeType: "audio/pcm";
      sampleRate: 24000;
      channels: 1;
      bitDepth: 16;
    }> = [];

    let detectedSourceSampleRate = modelMapping.nativeSampleRateHz;

    for (let i = 0; i < totalTakes; i += 1) {
      const take = validatedRequest.takes[i]!;
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        return {
          httpStatus: 504,
          body: {
            ok: false,
            error: {
              code: i > 0 ? "PARTIAL_TAKE_FAILURE" : "GATEWAY_TIMEOUT",
              message:
                i > 0
                  ? `Request timeout exceeded before take ${i + 1} of ${totalTakes}. Earlier partial audio was discarded.`
                  : `Voiceover generation exceeded the ${this.requestTimeoutMs} ms request deadline.`,
              retryable: true,
              failedTakeIndex: i,
              totalTakes,
            },
          },
        };
      }

      const effectiveTakeTimeoutMs = Math.min(this.takeTimeoutMs, remainingMs);
      const rawResult = await this.synthesizeRawTake({
        take,
        modelMapping,
        prosody,
        timeoutMs: effectiveTakeTimeoutMs,
        signal: execOptions?.signal,
      });

      if (!rawResult.ok) {
        const errorDetail: VoiceoverGenerateErrorDetail =
          i > 0 && rawResult.error.code !== "PARTIAL_TAKE_FAILURE"
            ? {
                code: "PARTIAL_TAKE_FAILURE",
                message: `Take ${i + 1} of ${totalTakes} failed (${rawResult.error.message}). Partial audio from earlier takes was discarded.`,
                retryable: rawResult.error.retryable,
                failedTakeIndex: i,
                totalTakes,
              }
            : rawResult.error;

        return {
          httpStatus: i > 0 && rawResult.httpStatus === 200 ? 502 : rawResult.httpStatus,
          body: {
            ok: false,
            error: errorDetail,
          },
        };
      }

      const normalized = normalizeAudioToCanonicalPcm(
        {
          bytes: rawResult.audio.bytes,
          mimeType: rawResult.audio.mimeType,
          sampleRate: rawResult.audio.sampleRate,
          channels: rawResult.audio.channels,
          bitDepth: rawResult.audio.bitDepth,
        },
        this.maxGeneratedAudioBytes
      );

      if (!normalized.ok) {
        const isOversized = normalized.reason.includes("exceeds");
        return {
          httpStatus: isOversized ? 413 : 502,
          body: {
            ok: false,
            error: {
              code: isOversized
                ? "AUDIO_SIZE_LIMIT_EXCEEDED"
                : i > 0
                  ? "PARTIAL_TAKE_FAILURE"
                  : "INVALID_AUDIO_FORMAT",
              message: `Take ${i + 1} of ${totalTakes} normalization failed: ${normalized.reason}`,
              retryable: false,
              failedTakeIndex: i,
              totalTakes,
            },
          },
        };
      }

      detectedSourceSampleRate = normalized.sourceSampleRate;
      normalizedChunks.push({
        bytes: normalized.pcmData,
        mimeType: "audio/pcm",
        sampleRate: WAV_SAMPLE_RATE_HZ,
        channels: WAV_CHANNELS,
        bitDepth: WAV_BIT_DEPTH,
      });
    }

    const stitched = stitchAudioChunksToWav(
      normalizedChunks,
      this.maxGeneratedAudioBytes
    );

    if (!stitched.ok) {
      const isOversized = stitched.reason.includes("exceeds");
      return {
        httpStatus: isOversized ? 413 : 502,
        body: {
          ok: false,
          error: {
            code: isOversized
              ? "AUDIO_SIZE_LIMIT_EXCEEDED"
              : "INVALID_AUDIO_FORMAT",
            message: stitched.reason,
            retryable: false,
            failedTakeIndex: stitched.failedTakeIndex,
            totalTakes,
          },
        },
      };
    }

    const finalBase64Wav = encodeBytesToBase64(stitched.wavBytes);
    const audioDataUrl = `data:audio/wav;base64,${finalBase64Wav}`;
    const scriptMetrics = computeScriptMetrics(validatedRequest.script);
    const scriptChecksum = computeDeterministicChecksum(
      `piper::${modelMapping.piperModelId}::${validatedRequest.tone.id}::${validatedRequest.script.trim()}`
    );
    const requestId = `piper-req-${scriptChecksum.replace("fnv1a-", "")}-${scriptMetrics.characterCount}`;

    const bytesPerSecond =
      WAV_SAMPLE_RATE_HZ * WAV_CHANNELS * (WAV_BIT_DEPTH / 8);

    const takesReceipt = validatedRequest.takes.map((take, idx) => {
      const pcmByteLength = stitched.takePcmByteLengths[idx] ?? 0;
      return {
        takeIndex: take.takeIndex,
        characterCount: take.characterCount,
        pcmByteLength,
        durationSeconds: Number((pcmByteLength / bytesPerSecond).toFixed(2)),
      };
    });

    const receipt: VoiceoverGenerateReceipt = {
      requestId,
      processedAtIso: this.fixedTimestampIso ?? new Date().toISOString(),
      gatewayMode: "provider_gateway",
      implementationStatus: "Provider-integrated",
      providerId: "piper",
      providerModelId: modelMapping.piperModelId,
      sourceSampleRate: detectedSourceSampleRate,
      providerStatus: "piper_provider_active",
      isMockResponse: false,
      synthesisPerformed: true,
      aiGeneratedDisclosure:
        VOICEOVER_STUDIO_CONFIG.gateway.aiGeneratedDisclosure,
      audioUrl: audioDataUrl,
      audioMimeType: "audio/wav",
      sampleRate: WAV_SAMPLE_RATE_HZ,
      channels: WAV_CHANNELS,
      bitDepth: WAV_BIT_DEPTH,
      pcmByteLength: stitched.pcmByteLength,
      wavByteLength: stitched.wavBytes.byteLength,
      durationSeconds: stitched.durationSeconds,
      takeCount: totalTakes,
      takes: takesReceipt,
      scriptChecksum,
      scriptMetrics,
      appliedParameters: {
        voiceId: validatedRequest.voice.id,
        voiceName: validatedRequest.voice.name,
        canonicalProviderVoiceId:
          validatedRequest.voice.canonicalProviderVoiceId,
        localeCode: validatedRequest.localeCode,
        isMockContractProfile: false,
        tone: validatedRequest.tone.id,
        toneId: validatedRequest.tone.id,
        deliveryInstruction: validatedRequest.tone.deliveryInstruction,
        synthesisSpeed: null,
        outputFormat: "wav",
      },
      notice: `Synthesized ${totalTakes} ${
        totalTakes === 1 ? "take" : "takes"
      } with Piper TTS (${modelMapping.piperModelId}, normalized from ${detectedSourceSampleRate.toLocaleString()} Hz to 24,000 Hz 16-bit mono WAV, ${stitched.wavBytes.byteLength.toLocaleString()} bytes).`,
    };

    return {
      httpStatus: 200,
      body: {
        ok: true,
        audio: finalBase64Wav,
        mimeType: "audio/wav",
        sampleRate: WAV_SAMPLE_RATE_HZ,
        channels: WAV_CHANNELS,
        bitDepth: WAV_BIT_DEPTH,
        takeCount: totalTakes,
        providerId: "piper",
        isMockResponse: false,
        implementationStatus: "Provider-integrated",
        aiGeneratedDisclosure:
          VOICEOVER_STUDIO_CONFIG.gateway.aiGeneratedDisclosure,
        receipt,
      },
    };
  }
}
