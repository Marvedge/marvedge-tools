import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CANONICAL_VOICE_IDS } from "@/lib/voiceover/config";
import { processVoiceoverGenerateRequest } from "@/lib/voiceover/gateway";
import {
  PiperVoiceoverGatewayAdapter,
  resolvePiperVoiceModel,
} from "@/lib/voiceover/providers/piper.server";
import {
  parseAndValidateWavBuffer,
  validateAndDecodeBase64Audio,
} from "@/lib/voiceover/utils";

const PIPER_MODELS_DIR =
  process.env["VOICEOVER_PIPER_MODELS_DIR"] ||
  path.join(os.homedir(), ".cache", "marvedge-piper", "models");

const PIPER_PYDEPS_DIR =
  process.env["VOICEOVER_PIPER_PYTHONPATH"] ||
  path.join(os.homedir(), ".cache", "marvedge-piper", "pydeps");

function hasLocalPiperInstallation(): boolean {
  const modelId = resolvePiperVoiceModel(CANONICAL_VOICE_IDS[0]!).piperModelId;
  const modelExists = existsSync(path.join(PIPER_MODELS_DIR, `${modelId}.onnx`));
  const runtimeExists =
    Boolean(process.env["VOICEOVER_PIPER_URL"]) ||
    Boolean(process.env["VOICEOVER_PIPER_BIN"]) ||
    existsSync(PIPER_PYDEPS_DIR);
  return modelExists && runtimeExists;
}

describe.runIf(hasLocalPiperInstallation())(
  "Voiceover Real Piper CPU Integration Tests",
  () => {
    it(
      "synthesizes real speech audio on CPU and normalizes 22,050 Hz Piper output to 24,000 Hz 16-bit mono WAV",
      async () => {
        const adapter = new PiperVoiceoverGatewayAdapter({
          modelsDir: PIPER_MODELS_DIR,
          pythonPath: existsSync(PIPER_PYDEPS_DIR) ? PIPER_PYDEPS_DIR : undefined,
          takeTimeoutMs: 30_000,
          requestTimeoutMs: 60_000,
        });

        const result = await processVoiceoverGenerateRequest(
          {
            text: "Hello from Marvedge Voiceover Studio using real local Piper CPU speech synthesis.",
            voiceId: "Clara",
            tone: "Natural",
          },
          { adapter }
        );

        expect(result.httpStatus).toBe(200);
        expect(result.body.ok).toBe(true);
        if (result.body.ok) {
          expect(result.body.isMockResponse).toBe(false);
          expect(result.body.providerId).toBe("piper");
          expect(result.body.implementationStatus).toBe("Provider-integrated");
          expect(result.body.mimeType).toBe("audio/wav");
          expect(result.body.sampleRate).toBe(24000);
          expect(result.body.channels).toBe(1);
          expect(result.body.bitDepth).toBe(16);
          expect(result.body.receipt.sourceSampleRate).toBe(22050);

          const decoded = validateAndDecodeBase64Audio(result.body.audio);
          expect(decoded.ok).toBe(true);
          if (decoded.ok) {
            const parsedWav = parseAndValidateWavBuffer(decoded.bytes);
            expect(parsedWav.ok).toBe(true);
            if (parsedWav.ok) {
              expect(parsedWav.metadata.sampleRate).toBe(24000);
              expect(parsedWav.metadata.channels).toBe(1);
              expect(parsedWav.metadata.bitsPerSample).toBe(16);
              expect(parsedWav.pcmData.byteLength).toBeGreaterThan(24000);

              // Verify non-silent real waveform energy
              const view = new DataView(
                parsedWav.pcmData.buffer,
                parsedWav.pcmData.byteOffset,
                parsedWav.pcmData.byteLength
              );
              let maxAbs = 0;
              for (let i = 0; i < parsedWav.pcmData.byteLength; i += 2) {
                const sample = Math.abs(view.getInt16(i, true));
                if (sample > maxAbs) maxAbs = sample;
              }
              expect(maxAbs).toBeGreaterThan(500);
            }
          }
        }
      },
      45_000
    );

    it(
      "splits a multi-take script (>500 and <=1,000 characters), synthesizes all takes via Piper CPU, and stitches them into one continuous 24 kHz WAV",
      async () => {
        const adapter = new PiperVoiceoverGatewayAdapter({
          modelsDir: PIPER_MODELS_DIR,
          pythonPath: existsSync(PIPER_PYDEPS_DIR) ? PIPER_PYDEPS_DIR : undefined,
          takeTimeoutMs: 30_000,
          requestTimeoutMs: 90_000,
        });

        const multiTakeScript = [
          "Welcome to this Marvedge product demonstration walkthrough showing how scripts are split cleanly at sentence boundaries without cutting words in half.",
          "Every narration segment passes through our local CPU Piper inference worker before normalization to twenty-four kilohertz mono linear PCM audio.",
          "In this second take, notice how pacing remains steady across paragraph breaks. Developers can choose from six distinct voice models calibrated for clarity.",
          "Finally, all individual take buffers are stripped of duplicate headers and assembled into one continuous downloadable WAV track ready for your video timeline.",
          "Adding a closing note pushes this sample cleanly past five hundred characters while staying within the confirmed one-thousand-character limit.",
        ].join("\n\n");

        expect(multiTakeScript.length).toBeGreaterThan(500);
        expect(multiTakeScript.length).toBeLessThanOrEqual(1000);

        const result = await processVoiceoverGenerateRequest(
          {
            text: multiTakeScript,
            voiceId: "Graham",
            tone: "Calm",
          },
          { adapter }
        );

        expect(result.httpStatus).toBe(200);
        expect(result.body.ok).toBe(true);
        if (result.body.ok) {
          expect(result.body.takeCount).toBe(2);
          expect(result.body.receipt.takes).toHaveLength(2);
          expect(result.body.receipt.providerModelId).toBe(
            "en_US-norman-medium"
          );

          const decoded = validateAndDecodeBase64Audio(result.body.audio);
          expect(decoded.ok).toBe(true);
          if (decoded.ok) {
            const parsedWav = parseAndValidateWavBuffer(decoded.bytes);
            expect(parsedWav.ok).toBe(true);
            if (parsedWav.ok) {
              const sumTakePcm = result.body.receipt.takes.reduce(
                (acc, t) => acc + t.pcmByteLength,
                0
              );
              expect(parsedWav.metadata.dataByteLength).toBe(sumTakePcm);
            }
          }
        }
      },
      90_000
    );

    it(
      "B0017-3: synthesizes an unbroken >500-character token via real Piper CPU fallback splitting without gateway or engine rejection",
      async () => {
        const adapter = new PiperVoiceoverGatewayAdapter({
          modelsDir: PIPER_MODELS_DIR,
          pythonPath: existsSync(PIPER_PYDEPS_DIR) ? PIPER_PYDEPS_DIR : undefined,
          takeTimeoutMs: 30_000,
          requestTimeoutMs: 90_000,
        });

        const unbroken520 = "marvedge".repeat(65); // 520 unbroken ASCII characters
        expect(unbroken520.length).toBe(520);

        const result = await processVoiceoverGenerateRequest(
          {
            text: unbroken520,
            voiceId: "Clara",
            tone: "Natural",
          },
          { adapter }
        );

        expect(result.httpStatus).toBe(200);
        expect(result.body.ok).toBe(true);
        if (result.body.ok) {
          expect(result.body.isMockResponse).toBe(false);
          expect(result.body.takeCount).toBe(2);
          expect(result.body.sampleRate).toBe(24000);
          const decoded = validateAndDecodeBase64Audio(result.body.audio);
          expect(decoded.ok).toBe(true);
          if (decoded.ok) {
            const parsedWav = parseAndValidateWavBuffer(decoded.bytes);
            expect(parsedWav.ok).toBe(true);
            if (parsedWav.ok) {
              expect(parsedWav.metadata.sampleRate).toBe(24000);
              expect(parsedWav.metadata.channels).toBe(1);
              expect(parsedWav.metadata.bitsPerSample).toBe(16);
              expect(parsedWav.pcmData.byteLength).toBeGreaterThan(24000);
            }
          }
        }
      },
      90_000
    );
  }
);
