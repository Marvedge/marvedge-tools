import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { maxDuration, POST } from "../../app/api/voiceover/generate/route";
import { VoiceoverGenerator } from "@/components/tools/VoiceoverGenerator";
import { HomeClient } from "@/components/HomeClient";
import { SiteFooter } from "@/components/MarvedgeCTA";
import { Navbar } from "@/components/Navbar";
import { ToolPage } from "@/components/ToolPage";
import {
  getPublicTools,
  getSiteMetadata,
  isToolPubliclyEnabled,
  resolvePublicTool,
  tools,
} from "@/lib/tools";
import {
  generateMetadata as generateToolMetadata,
  generateStaticParams as generateToolStaticParams,
} from "../../app/[slug]/page";
import { toolFaqs } from "@/lib/tool-faqs";
import { buildToolJsonLd, getToolSeo } from "@/lib/tool-seo";
import { ToolFaqSection } from "@/components/ToolFaq";
import {
  normalizeAudioToCanonicalPcm,
  parseGenericPcmWavBuffer,
} from "@/lib/voiceover/audio-normalizer";
import {
  CANONICAL_TONE_IDS,
  CANONICAL_VOICE_IDS,
  DEFAULT_VOICEOVER_PROVIDER,
  isPublicVoiceoverEnabled,
  MOCK_GATEWAY_VOICE_PROFILES,
  SCRIPT_TAKE_TARGET_CHARACTERS,
  VOICEOVER_FAQ_ITEMS,
  VOICEOVER_STUDIO_CONFIG,
  VOICEOVER_VOICE_PROFILES,
  WAV_BIT_DEPTH,
  WAV_CHANNELS,
  WAV_HEADER_BYTE_LENGTH,
  WAV_SAMPLE_RATE_HZ,
} from "@/lib/voiceover/config";
import {
  buildClientGeneratePayload,
  getServerGeminiCredentialsStatus,
  MAX_VOICEOVER_REQUEST_BODY_BYTES,
  MockVoiceoverGatewayAdapter,
  PlannedProviderGatewayAdapter,
  processVoiceoverGenerateRequest,
  resolveConfiguredVoiceoverProviderId,
  validateVoiceoverGeneratePayload,
} from "@/lib/voiceover/gateway";
import {
  DEFAULT_PIPER_REQUEST_TIMEOUT_MS,
  DEFAULT_PIPER_TAKE_TIMEOUT_MS,
  PIPER_RUNTIME_LICENSE_SUMMARY,
  PIPER_TONE_PROSODY_MAP,
  PIPER_VOICE_MODEL_MAP,
  PiperVoiceoverGatewayAdapter,
  resolvePiperVoiceModel,
} from "@/lib/voiceover/providers/piper.server";
import {
  acquireVoiceoverConcurrencySlot,
  checkVoiceoverRateLimit,
  getActiveVoiceoverJobCount,
  resetLocalVoiceoverRateLimitsForTests,
  resolveVoiceoverClientIp,
} from "@/lib/voiceover/ratelimit.server";
import {
  applyPlaybackRateToAudioElement,
  buildWavHeader,
  computeDeterministicChecksum,
  computeScriptMetrics,
  countScriptCharacters,
  createObjectUrlTracker,
  encodeBytesToBase64,
  extractValidatedPcmFromChunk,
  formatDurationMmSs,
  inspectPlainTextScript,
  parseAndValidateWavBuffer,
  splitScriptIntoTakes,
  stitchAudioChunksToWav,
  validateAndDecodeBase64Audio,
  validateVoiceCatalogueIntegrity,
  wrapPcmInWavContainer,
} from "@/lib/voiceover/utils";

function makeSineWav(params: {
  sampleRate: number;
  channels: number;
  bitDepth: 16 | 24 | 32;
  audioFormat?: 1 | 3;
  durationSec?: number;
  freqHz?: number;
}): Uint8Array {
  const durationSec = params.durationSec ?? 0.05;
  const freqHz = params.freqHz ?? 440;
  const audioFormat = params.audioFormat ?? 1;
  const frames = Math.max(10, Math.floor(params.sampleRate * durationSec));
  const bytesPerSample = params.bitDepth / 8;
  const blockAlign = params.channels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buf = new Uint8Array(44 + dataBytes);
  const view = new DataView(buf.buffer);

  buf.set([0x52, 0x49, 0x46, 0x46], 0);
  view.setUint32(4, 36 + dataBytes, true);
  buf.set([0x57, 0x41, 0x56, 0x45], 8);
  buf.set([0x66, 0x6d, 0x74, 0x20], 12);
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, params.channels, true);
  view.setUint32(24, params.sampleRate, true);
  view.setUint32(28, params.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, params.bitDepth, true);
  buf.set([0x64, 0x61, 0x74, 0x61], 36);
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < frames; i += 1) {
    const val = Math.sin((2 * Math.PI * freqHz * i) / params.sampleRate) * 0.5;
    for (let ch = 0; ch < params.channels; ch += 1) {
      const offset = 44 + i * blockAlign + ch * bytesPerSample;
      if (audioFormat === 3 && params.bitDepth === 32) {
        view.setFloat32(offset, val, true);
      } else if (params.bitDepth === 16) {
        view.setInt16(offset, Math.round(val * 32767), true);
      } else if (params.bitDepth === 24) {
        const s = Math.round(val * 8388607);
        buf[offset] = s & 0xff;
        buf[offset + 1] = (s >> 8) & 0xff;
        buf[offset + 2] = (s >> 16) & 0xff;
      }
    }
  }
  return buf;
}

describe("Voiceover Backend — Verified Gemini Spec, Chunking, WAV Stitching & Gateway Suite", () => {
  describe("1. Input Validation & Script Constraints", () => {
    it("computes accurate character, word, paragraph, take count, and duration metrics", () => {
      const sample =
        "First paragraph here.\n\nSecond paragraph with five words.";
      const metrics = computeScriptMetrics(sample);

      expect(metrics.characterCount).toBe(sample.length);
      expect(metrics.wordCount).toBe(8);
      expect(metrics.paragraphCount).toBe(2);
      expect(metrics.takeCount).toBe(1);
      expect(metrics.isEmpty).toBe(false);
      expect(metrics.estimatedDurationSeconds).toBe(3);
    });

    it("rejects empty and whitespace-only scripts", () => {
      const emptyMetrics = computeScriptMetrics("");
      expect(emptyMetrics.characterCount).toBe(0);
      expect(emptyMetrics.wordCount).toBe(0);
      expect(emptyMetrics.takeCount).toBe(0);
      expect(emptyMetrics.isEmpty).toBe(true);

      const emptyResult = validateVoiceoverGeneratePayload({
        text: "",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(emptyResult.ok).toBe(false);
      if (emptyResult.ok === false) {
        expect(emptyResult.httpStatus).toBe(400);
        expect(emptyResult.error.code).toBe("EMPTY_SCRIPT");
      }

      const whitespaceResult = validateVoiceoverGeneratePayload({
        text: "   \n\t  ",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(whitespaceResult.ok).toBe(false);
      if (whitespaceResult.ok === false) {
        expect(whitespaceResult.httpStatus).toBe(400);
        expect(whitespaceResult.error.code).toBe("EMPTY_SCRIPT");
      }
    });

    it("accepts a valid short script and a script of exactly 1,000 characters", () => {
      const shortResult = validateVoiceoverGeneratePayload({
        text: "Clear plain text script for testing.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(shortResult.ok).toBe(true);
      if (shortResult.ok) {
        expect(shortResult.data.takes.length).toBe(1);
        expect(shortResult.data.voice.id).toBe("Clara");
        expect(shortResult.data.tone.id).toBe("Natural");
      }

      // Build a 1,000-character script with word spaces
      const wordUnit = "Narration "; // 10 chars
      const exact1000Script = wordUnit.repeat(100);
      expect(exact1000Script.length).toBe(1000);

      const exact1000Result = validateVoiceoverGeneratePayload({
        text: exact1000Script,
        voiceId: "Mason",
        tone: "Energetic",
      });
      expect(exact1000Result.ok).toBe(true);
      if (exact1000Result.ok) {
        expect(exact1000Result.data.text.length).toBe(1000);
        expect(exact1000Result.data.takes.length).toBeGreaterThanOrEqual(2);
      }
    });

    it("rejects scripts over 1,000 characters with a clear SCRIPT_TOO_LONG error", () => {
      expect(VOICEOVER_STUDIO_CONFIG.scriptEditor.maxCharacterLimit).toBe(1000);

      const over1000Script = "word ".repeat(200) + "x"; // 1,001 chars
      expect(over1000Script.length).toBe(1001);

      const overLimitResult = validateVoiceoverGeneratePayload({
        text: over1000Script,
        voiceId: "Clara",
        tone: "Natural",
      });

      expect(overLimitResult.ok).toBe(false);
      if (overLimitResult.ok === false) {
        expect(overLimitResult.httpStatus).toBe(400);
        expect(overLimitResult.error.code).toBe("SCRIPT_TOO_LONG");
        expect(overLimitResult.error.field).toBe("text");
        expect(overLimitResult.error.message).toContain("1,000 characters");
      }
    });

    it("rejects HTML input and SSML tags in the script", () => {
      const htmlResult = validateVoiceoverGeneratePayload({
        text: "Welcome to <strong>Marvedge</strong> <script>alert(1)</script> walkthrough.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(htmlResult.ok).toBe(false);
      if (htmlResult.ok === false) {
        expect(htmlResult.httpStatus).toBe(400);
        expect(htmlResult.error.code).toBe("HTML_INPUT_REJECTED");
      }

      const ssmlResult = validateVoiceoverGeneratePayload({
        text: '<speak>Hello <break time="500ms"/> world</speak>',
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(ssmlResult.ok).toBe(false);
      if (ssmlResult.ok === false) {
        expect(ssmlResult.httpStatus).toBe(400);
        expect(ssmlResult.error.code).toBe("SSML_INPUT_REJECTED");
      }

      const inspected = inspectPlainTextScript("<p>Hello <b>world</b></p>");
      expect(inspected.hasHtml).toBe(true);
      expect(inspected.strippedText).toBe("Hello world");
    });

    it("validates the 6 verified voice IDs and rejects retired Gemini or invalid voice IDs", () => {
      expect(VOICEOVER_VOICE_PROFILES.map((v) => v.id)).toEqual([
        "Clara",
        "Mason",
        "Graham",
        "Hannah",
        "Grant",
        "Natalie",
      ]);

      for (const voiceId of CANONICAL_VOICE_IDS) {
        const res = validateVoiceoverGeneratePayload({
          text: "Testing canonical voice ID.",
          voiceId,
          tone: "Natural",
        });
        expect(res.ok).toBe(true);
      }

      for (const staleId of ["Kore", "Puck", "Charon", "Aoede", "Fenrir", "Leda"]) {
        const staleRes = validateVoiceoverGeneratePayload({
          text: "Testing retired voice ID rejection.",
          voiceId: staleId,
          tone: "Natural",
        });
        expect(staleRes.ok).toBe(false);
        if (staleRes.ok === false) {
          expect(staleRes.httpStatus).toBe(422);
          expect(staleRes.error.code).toBe("UNSUPPORTED_VOICE");
        }
      }

      const missingVoice = validateVoiceoverGeneratePayload({
        text: "Valid narration script.",
        voiceId: "   ",
      });
      expect(missingVoice.ok).toBe(false);
      if (missingVoice.ok === false) {
        expect(missingVoice.httpStatus).toBe(400);
        expect(missingVoice.error.code).toBe("MISSING_VOICE_ID");
      }

      const unknownVoice = validateVoiceoverGeneratePayload({
        text: "Valid narration script.",
        voiceId: "Alloy-Fake-Voice",
      });
      expect(unknownVoice.ok).toBe(false);
      if (unknownVoice.ok === false) {
        expect(unknownVoice.httpStatus).toBe(422);
        expect(unknownVoice.error.code).toBe("UNSUPPORTED_VOICE");
      }
    });

    it("validates the 4 canonical tones and rejects invalid tones", () => {
      expect(CANONICAL_TONE_IDS).toEqual([
        "Natural",
        "Energetic",
        "Calm",
        "Dramatic",
      ]);

      for (const tone of CANONICAL_TONE_IDS) {
        const res = validateVoiceoverGeneratePayload({
          text: "Testing tone selection.",
          voiceId: "Clara",
          tone,
        });
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.data.tone.id).toBe(tone);
        }
      }

      const invalidTone = validateVoiceoverGeneratePayload({
        text: "Testing invalid tone.",
        voiceId: "Clara",
        tone: "WhisperingRobot",
      });
      expect(invalidTone.ok).toBe(false);
      if (invalidTone.ok === false) {
        expect(invalidTone.httpStatus).toBe(422);
        expect(invalidTone.error.code).toBe("UNSUPPORTED_TONE");
      }
    });

    it("rejects invalid request bodies, accent/locale overrides, synthesisSpeed, and MP3 outputFormat", () => {
      const nullResult = validateVoiceoverGeneratePayload(null);
      expect(nullResult.ok).toBe(false);
      if (nullResult.ok === false) {
        expect(nullResult.httpStatus).toBe(400);
        expect(nullResult.error.code).toBe("INVALID_REQUEST");
      }

      const arrayResult = validateVoiceoverGeneratePayload(["not-an-object"]);
      expect(arrayResult.ok).toBe(false);

      const baseValid = {
        text: "Testing unsupported setting rejection.",
        voiceId: "Clara",
        tone: "Natural",
      };

      const accentRejection = validateVoiceoverGeneratePayload({
        ...baseValid,
        accent: "British",
      });
      expect(accentRejection.ok).toBe(false);
      if (accentRejection.ok === false) {
        expect(accentRejection.httpStatus).toBe(422);
        expect(accentRejection.error.code).toBe("UNSUPPORTED_ACCENT");
      }

      const localeRejection = validateVoiceoverGeneratePayload({
        ...baseValid,
        localeCode: "en-GB",
      });
      expect(localeRejection.ok).toBe(false);
      if (localeRejection.ok === false) {
        expect(localeRejection.httpStatus).toBe(422);
        expect(localeRejection.error.code).toBe("UNSUPPORTED_ACCENT");
      }

      const speedRejection = validateVoiceoverGeneratePayload({
        ...baseValid,
        synthesisSpeed: 1.25,
      });
      expect(speedRejection.ok).toBe(false);
      if (speedRejection.ok === false) {
        expect(speedRejection.httpStatus).toBe(422);
        expect(speedRejection.error.code).toBe("UNSUPPORTED_SYNTHESIS_SPEED");
      }

      const mp3Rejection = validateVoiceoverGeneratePayload({
        ...baseValid,
        outputFormat: "mp3",
      });
      expect(mp3Rejection.ok).toBe(false);
      if (mp3Rejection.ok === false) {
        expect(mp3Rejection.httpStatus).toBe(422);
        expect(mp3Rejection.error.code).toBe("UNSUPPORTED_OUTPUT_FORMAT");
      }
    });

    it("rejects scripts exceeding the server payload safety boundary with HTTP 413", () => {
      const oversizedScript = "a ".repeat(
        Math.ceil(
          (VOICEOVER_STUDIO_CONFIG.scriptEditor.serverPayloadSafetyLimit + 10) /
            2
        )
      );

      const result = validateVoiceoverGeneratePayload({
        text: oversizedScript,
        voiceId: "Clara",
        tone: "Natural",
      });

      expect(result.ok).toBe(false);
      if (result.ok === false) {
        expect(result.httpStatus).toBe(413);
        expect(result.error.code).toBe("PAYLOAD_SAFETY_LIMIT_EXCEEDED");
      }
    });
  });

  describe("2. Multi-Take Script Chunking (~500 Characters / Take)", () => {
    it("keeps a short single-take script in a single take", () => {
      const shortScript =
        "Welcome to Marvedge Voiceover Studio. This is a single take narration.";
      const takes = splitScriptIntoTakes(shortScript, 500);

      expect(takes).toHaveLength(1);
      expect(takes[0]?.takeIndex).toBe(0);
      expect(takes[0]?.totalTakes).toBe(1);
      expect(takes[0]?.text).toBe(shortScript);
    });

    it("splits multi-take scripts into ~500-character takes while preserving word boundaries, order, and all words", () => {
      const sentences: string[] = [];
      for (let i = 1; i <= 8; i += 1) {
        sentences.push(
          `Sentence ${i} explains how Marvedge splits narration cleanly along word boundaries without cutting words.`
        );
      }
      const fullScript = sentences.join(" ");
      expect(fullScript.length).toBeGreaterThan(700);
      expect(fullScript.length).toBeLessThanOrEqual(1000);

      const takes = splitScriptIntoTakes(
        fullScript,
        SCRIPT_TAKE_TARGET_CHARACTERS
      );
      expect(takes.length).toBeGreaterThanOrEqual(2);

      for (let idx = 0; idx < takes.length; idx += 1) {
        const take = takes[idx]!;
        expect(take.takeIndex).toBe(idx);
        expect(take.totalTakes).toBe(takes.length);
        expect(take.characterCount).toBeLessThanOrEqual(
          SCRIPT_TAKE_TARGET_CHARACTERS
        );
        expect(take.characterCount).toBeGreaterThan(0);
      }

      // Reconstruct the full script from takes and verify no missing or duplicated words
      const reassembled = takes.map((t) => t.text).join(" ");
      expect(reassembled).toBe(fullScript);
    });

    it("falls back to Unicode code-point-safe 500-character splitting when an unbroken token exceeds the take target length", () => {
      const unbrokenToken = "X".repeat(550);
      const takes = splitScriptIntoTakes(unbrokenToken, 500);
      expect(takes).toHaveLength(2);
      expect(takes[0]?.characterCount).toBe(500);
      expect(takes[1]?.characterCount).toBe(50);
      expect(takes.map((t) => t.text).join("")).toBe(unbrokenToken);
    });
  });

  describe("3. Audio Processing, Base64 Validation, WAV Headers & Multi-Take PCM Stitching", () => {
    it("decodes valid base64 audio and rejects invalid base64 strings", () => {
      const samplePcm = new Uint8Array([0x00, 0x01, 0xff, 0x7f, 0x00, 0x80]);
      const validB64 = encodeBytesToBase64(samplePcm);

      const decoded = validateAndDecodeBase64Audio(validB64);
      expect(decoded.ok).toBe(true);
      if (decoded.ok) {
        expect(Array.from(decoded.bytes)).toEqual(Array.from(samplePcm));
      }

      expect(validateAndDecodeBase64Audio("   ").ok).toBe(false);
      expect(validateAndDecodeBase64Audio("====").ok).toBe(false);
      expect(validateAndDecodeBase64Audio("a===").ok).toBe(false);
      expect(validateAndDecodeBase64Audio("%%%not-base64%%%").ok).toBe(false);
      expect(validateAndDecodeBase64Audio("abc").ok).toBe(false);

      // Large multi-take payload (~4.2 MB binary / ~5.6 MB base64) must decode without V8 regex stack overflow
      const largePcm = new Uint8Array(4_200_000);
      largePcm[0] = 0x52;
      largePcm[largePcm.length - 1] = 0x7f;
      const largeB64 = encodeBytesToBase64(largePcm);
      const largeDecoded = validateAndDecodeBase64Audio(largeB64);
      expect(largeDecoded.ok).toBe(true);
      if (largeDecoded.ok) {
        expect(largeDecoded.bytes.byteLength).toBe(4_200_000);
        expect(largeDecoded.bytes[0]).toBe(0x52);
        expect(largeDecoded.bytes[largeDecoded.bytes.byteLength - 1]).toBe(0x7f);
      }
    });

    it("constructs and validates a 44-byte WAV header with 24,000 Hz, 16-bit, mono metadata and exact data length", () => {
      const pcmBytes = new Uint8Array(4800); // 2,400 16-bit samples = 0.1s at 24 kHz
      const wavBytes = wrapPcmInWavContainer(pcmBytes);

      expect(wavBytes.byteLength).toBe(
        WAV_HEADER_BYTE_LENGTH + pcmBytes.byteLength
      );

      const parsed = parseAndValidateWavBuffer(wavBytes);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.metadata.audioFormat).toBe(1);
        expect(parsed.metadata.sampleRate).toBe(WAV_SAMPLE_RATE_HZ);
        expect(parsed.metadata.channels).toBe(WAV_CHANNELS);
        expect(parsed.metadata.bitsPerSample).toBe(WAV_BIT_DEPTH);
        expect(parsed.metadata.blockAlign).toBe(2);
        expect(parsed.metadata.byteRate).toBe(48000);
        expect(parsed.metadata.dataByteLength).toBe(pcmBytes.byteLength);
        expect(parsed.pcmData.byteLength).toBe(pcmBytes.byteLength);
      }
    });

    it("strips individual WAV headers from multi-take WAV chunks before concatenating PCM data", () => {
      const take1Pcm = new Uint8Array([10, 0, 20, 0, 30, 0, 40, 0]); // 8 bytes
      const take2Pcm = new Uint8Array([
        50, 0, 60, 0, 70, 0, 80, 0, 90, 0, 100, 0,
      ]); // 12 bytes
      const take3Pcm = new Uint8Array([110, 0, 120, 0]); // 4 bytes

      const take1Wav = wrapPcmInWavContainer(take1Pcm);
      const take2Wav = wrapPcmInWavContainer(take2Pcm);

      // Mix 2 WAV-wrapped chunks and 1 raw PCM chunk
      const stitched = stitchAudioChunksToWav([
        { bytes: take1Wav, mimeType: "audio/wav", sampleRate: 24000 },
        { bytes: take2Wav, mimeType: "audio/wav", sampleRate: 24000 },
        { bytes: take3Pcm, mimeType: "audio/pcm", sampleRate: 24000 },
      ]);

      expect(stitched.ok).toBe(true);
      if (stitched.ok) {
        const expectedTotalPcmBytes =
          take1Pcm.byteLength + take2Pcm.byteLength + take3Pcm.byteLength;
        expect(stitched.pcmByteLength).toBe(expectedTotalPcmBytes);
        expect(stitched.wavBytes.byteLength).toBe(
          WAV_HEADER_BYTE_LENGTH + expectedTotalPcmBytes
        );
        expect(stitched.takePcmByteLengths).toEqual([8, 12, 4]);

        const finalParsed = parseAndValidateWavBuffer(stitched.wavBytes);
        expect(finalParsed.ok).toBe(true);
        if (finalParsed.ok) {
          expect(finalParsed.metadata.dataByteLength).toBe(
            expectedTotalPcmBytes
          );
          expect(Array.from(finalParsed.pcmData)).toEqual([
            ...Array.from(take1Pcm),
            ...Array.from(take2Pcm),
            ...Array.from(take3Pcm),
          ]);
        }
      }
    });

    it("rejects invalid or mismatched audio chunks (wrong sample rate, stereo channels, wrong bit depth, odd byte alignment, or unsupported MIME)", () => {
      const pcm = new Uint8Array(100);
      const wrongRateHeader = buildWavHeader(pcm.byteLength, {
        sampleRate: 44100,
        channels: 1,
        bitDepth: 16,
      });
      const wrongRateWav = new Uint8Array(44 + pcm.byteLength);
      wrongRateWav.set(wrongRateHeader, 0);
      wrongRateWav.set(pcm, 44);

      const rateCheck = extractValidatedPcmFromChunk({
        bytes: wrongRateWav,
        mimeType: "audio/wav",
      });
      expect(rateCheck.ok).toBe(false);
      if (rateCheck.ok === false) {
        expect(rateCheck.reason).toMatch(/sample rate mismatch/i);
      }

      const stereoHeader = buildWavHeader(pcm.byteLength, {
        sampleRate: 24000,
        channels: 2,
        bitDepth: 16,
      });
      const stereoWav = new Uint8Array(44 + pcm.byteLength);
      stereoWav.set(stereoHeader, 0);
      stereoWav.set(pcm, 44);

      const channelCheck = extractValidatedPcmFromChunk({
        bytes: stereoWav,
        mimeType: "audio/wav",
      });
      expect(channelCheck.ok).toBe(false);
      if (channelCheck.ok === false) {
        expect(channelCheck.reason).toMatch(/channel count mismatch/i);
      }

      const oddPcmCheck = extractValidatedPcmFromChunk({
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: "audio/pcm",
      });
      expect(oddPcmCheck.ok).toBe(false);
      if (oddPcmCheck.ok === false) {
        expect(oddPcmCheck.reason).toMatch(/not aligned to 2-byte sample frames/i);
      }

      const mp3MimeCheck = extractValidatedPcmFromChunk({
        bytes: new Uint8Array([1, 2, 3, 4]),
        mimeType: "audio/mpeg",
      });
      expect(mp3MimeCheck.ok).toBe(false);
      if (mp3MimeCheck.ok === false) {
        expect(mp3MimeCheck.reason).toMatch(
          /Unsupported provider audio MIME type/i
        );
      }
    });
  });

  describe("4. Gateway Integration, Error Handling & Multi-Take Partial Failure Safety", () => {
    const savedEnv = { ...process.env };

    beforeEach(() => {
      process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
      process.env["VOICEOVER_PROVIDER"] = "mock";
      resetLocalVoiceoverRateLimitsForTests();
    });

    afterEach(() => {
      process.env = { ...savedEnv };
      resetLocalVoiceoverRateLimitsForTests();
    });

    it("returns a valid base64 24 kHz 16-bit mono WAV response matching the shared contract ({ audio, mimeType, sampleRate })", async () => {
      const payload = buildClientGeneratePayload({
        text: "Deterministic voiceover gateway test script for Clara.",
        voiceId: "Clara",
        tone: "Natural",
        simulationMode: "success",
      });

      const adapter = new MockVoiceoverGatewayAdapter({
        fixedTimestampIso: "2026-11-30T12:00:00.000Z",
      });

      const firstRun = await processVoiceoverGenerateRequest(payload, {
        adapter,
      });
      const secondRun = await processVoiceoverGenerateRequest(payload, {
        adapter,
      });

      expect(firstRun.httpStatus).toBe(200);
      expect(firstRun).toEqual(secondRun);
      expect(firstRun.body.ok).toBe(true);

      if (firstRun.body.ok) {
        expect(firstRun.body.mimeType).toBe("audio/wav");
        expect(firstRun.body.sampleRate).toBe(24000);
        expect(firstRun.body.channels).toBe(1);
        expect(firstRun.body.bitDepth).toBe(16);
        expect(firstRun.body.isMockResponse).toBe(true);
        expect(firstRun.body.implementationStatus).toBe("Mock implementation");

        const decodedWav = validateAndDecodeBase64Audio(firstRun.body.audio);
        expect(decodedWav.ok).toBe(true);
        if (decodedWav.ok) {
          const parsedWav = parseAndValidateWavBuffer(decodedWav.bytes);
          expect(parsedWav.ok).toBe(true);
          if (parsedWav.ok) {
            expect(parsedWav.metadata.sampleRate).toBe(24000);
            expect(parsedWav.metadata.channels).toBe(1);
            expect(parsedWav.metadata.bitsPerSample).toBe(16);
            expect(parsedWav.metadata.dataByteLength).toBe(
              firstRun.body.receipt.pcmByteLength
            );
          }
        }
      }
    });

    it("stitches multi-take scripts (> 500 and <= 1,000 chars) into a single continuous WAV output and aborts cleanly on partial take failure", async () => {
      const longScript =
        "Paragraph one has steady narration words. ".repeat(11) +
        "\n\n" +
        "Paragraph two continues the narration across a second take. ".repeat(8);
      expect(longScript.length).toBeGreaterThan(750);
      expect(longScript.length).toBeLessThanOrEqual(1000);

      const successRes = await processVoiceoverGenerateRequest({
        text: longScript,
        voiceId: "Graham",
        tone: "Calm",
        simulationMode: "success",
      });

      expect(successRes.httpStatus).toBe(200);
      expect(successRes.body.ok).toBe(true);
      if (successRes.body.ok) {
        expect(successRes.body.takeCount).toBe(2);
        expect(successRes.body.receipt.takes).toHaveLength(2);
        const sumTakePcm = successRes.body.receipt.takes.reduce(
          (acc, t) => acc + t.pcmByteLength,
          0
        );
        expect(sumTakePcm).toBe(successRes.body.receipt.pcmByteLength);
        expect(successRes.body.receipt.wavByteLength).toBe(
          sumTakePcm + WAV_HEADER_BYTE_LENGTH
        );
      }

      // Simulate partial take failure on Take 2 and verify no incomplete audio is returned
      const partialFailRes = await processVoiceoverGenerateRequest({
        text: longScript,
        voiceId: "Graham",
        tone: "Calm",
        simulationMode: "partial_take_failure",
      });

      expect(partialFailRes.httpStatus).toBe(502);
      expect(partialFailRes.body.ok).toBe(false);
      if (partialFailRes.body.ok === false) {
        expect(partialFailRes.body.error.code).toBe("PARTIAL_TAKE_FAILURE");
        expect(partialFailRes.body.error.failedTakeIndex).toBe(1);
        expect(partialFailRes.body.error.totalTakes).toBe(2);
        expect(partialFailRes.body.error.retryable).toBe(true);
      }
    });

    it("handles provider error (502), timeout (504), rate limit (429), malformed provider response (502), and oversized audio response (413)", async () => {
      const errorRes = await processVoiceoverGenerateRequest({
        text: "Gateway failure test.",
        voiceId: "Clara",
        tone: "Natural",
        simulationMode: "gateway_error",
      });
      expect(errorRes.httpStatus).toBe(502);
      expect(errorRes.body.ok).toBe(false);
      if (errorRes.body.ok === false) {
        expect(errorRes.body.error.code).toBe("GATEWAY_ERROR");
        expect(errorRes.body.error.retryable).toBe(true);
      }

      const timeoutRes = await processVoiceoverGenerateRequest({
        text: "Gateway timeout test.",
        voiceId: "Clara",
        tone: "Natural",
        simulationMode: "timeout",
      });
      expect(timeoutRes.httpStatus).toBe(504);
      expect(timeoutRes.body.ok).toBe(false);
      if (timeoutRes.body.ok === false) {
        expect(timeoutRes.body.error.code).toBe("GATEWAY_TIMEOUT");
        expect(timeoutRes.body.error.retryable).toBe(true);
      }

      const rateLimitRes = await processVoiceoverGenerateRequest({
        text: "Gateway rate limit test.",
        voiceId: "Clara",
        tone: "Natural",
        simulationMode: "rate_limit",
      });
      expect(rateLimitRes.httpStatus).toBe(429);
      expect(rateLimitRes.body.ok).toBe(false);
      if (rateLimitRes.body.ok === false) {
        expect(rateLimitRes.body.error.code).toBe("RATE_LIMITED");
        expect(rateLimitRes.body.error.retryable).toBe(true);
      }

      const malformedRes = await processVoiceoverGenerateRequest({
        text: "Gateway malformed base64 test.",
        voiceId: "Clara",
        tone: "Natural",
        simulationMode: "malformed_response",
      });
      expect(malformedRes.httpStatus).toBe(502);
      expect(malformedRes.body.ok).toBe(false);
      if (malformedRes.body.ok === false) {
        expect(malformedRes.body.error.code).toBe("INVALID_BASE64_AUDIO");
      }

      const smallCeilingAdapter = new MockVoiceoverGatewayAdapter({
        maxGeneratedAudioBytes: 4096,
      });
      const oversizedRes = await processVoiceoverGenerateRequest(
        {
          text: "Gateway oversized response test.",
          voiceId: "Clara",
          tone: "Natural",
          simulationMode: "oversized_response",
        },
        { adapter: smallCeilingAdapter }
      );
      expect(oversizedRes.httpStatus).toBe(413);
      expect(oversizedRes.body.ok).toBe(false);
      if (oversizedRes.body.ok === false) {
        expect(oversizedRes.body.error.code).toBe("AUDIO_SIZE_LIMIT_EXCEEDED");
      }
    });

    it("handles POST /api/voiceover/generate route for valid JSON, malformed JSON, invalid params, and oversized raw HTTP bodies", async () => {
      const validReq = new Request(
        "http://localhost:3000/api/voiceover/generate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: "Route handler integration test.",
            voiceId: "Hannah",
            tone: "Dramatic",
          }),
        }
      );

      const validRes = await POST(validReq);
      expect(validRes.status).toBe(200);
      expect(validRes.headers.get("X-Marvedge-Gateway-Mode")).toBe(
        "mock_gateway"
      );
      expect(validRes.headers.get("X-Marvedge-Implementation-Status")).toBe(
        "Mock implementation"
      );
      const validBody = await validRes.json();
      expect(validBody.ok).toBe(true);
      expect(validBody.mimeType).toBe("audio/wav");
      expect(validBody.sampleRate).toBe(24000);
      expect(validBody.isMockResponse).toBe(true);
      expect(typeof validBody.audio).toBe("string");
      expect(validBody.audio.length).toBeGreaterThan(44);

      const malformedReq = new Request(
        "http://localhost:3000/api/voiceover/generate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{not-valid-json",
        }
      );

      const malformedRes = await POST(malformedReq);
      expect(malformedRes.status).toBe(400);
      const malformedBody = await malformedRes.json();
      expect(malformedBody.ok).toBe(false);
      expect(malformedBody.error.code).toBe("INVALID_JSON");

      const oversizedBody = JSON.stringify({
        text: "x".repeat(MAX_VOICEOVER_REQUEST_BODY_BYTES + 128),
        voiceId: "Clara",
        tone: "Natural",
      });
      const oversizedReq = new Request(
        "http://localhost:3000/api/voiceover/generate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: oversizedBody,
        }
      );
      const oversizedRes = await POST(oversizedReq);
      expect(oversizedRes.status).toBe(413);
      const oversizedJson = await oversizedRes.json();
      expect(oversizedJson.ok).toBe(false);
      expect(oversizedJson.error.code).toBe("PAYLOAD_SAFETY_LIMIT_EXCEEDED");
    });

    it("enforces identical mock gateway contract across all 6 voices and 4 tones and does not bypass production fail-closed rate limiting", async () => {
      const adapter = new MockVoiceoverGatewayAdapter({
        fixedTimestampIso: "2026-12-14T00:00:00.000Z",
      });

      for (let i = 0; i < CANONICAL_VOICE_IDS.length; i += 1) {
        const voiceId = CANONICAL_VOICE_IDS[i]!;
        const tone = CANONICAL_TONE_IDS[i % CANONICAL_TONE_IDS.length]!;
        const payload = buildClientGeneratePayload({
          text: `Contract verification take for ${voiceId} in ${tone} delivery.`,
          voiceId,
          tone,
        });

        expect(payload.synthesisSpeed).toBeNull();
        expect(payload.localeCode).toBeNull();
        expect(payload.accent).toBeNull();
        expect(payload.outputFormat).toBe("wav");

        const result = await processVoiceoverGenerateRequest(payload, { adapter });
        expect(result.httpStatus).toBe(200);
        expect(result.body.ok).toBe(true);
        if (result.body.ok) {
          expect(result.body.mimeType).toBe("audio/wav");
          expect(result.body.sampleRate).toBe(24000);
          expect(result.body.channels).toBe(1);
          expect(result.body.bitDepth).toBe(16);
          expect(result.body.isMockResponse).toBe(true);
          expect(result.body.implementationStatus).toBe("Mock implementation");
          expect(result.body.receipt.appliedParameters.voiceId).toBe(voiceId);
          expect(result.body.receipt.appliedParameters.tone).toBe(tone);
          expect(result.body.receipt.appliedParameters.synthesisSpeed).toBeNull();
          expect(result.body.receipt.appliedParameters.outputFormat).toBe("wav");

          const decoded = validateAndDecodeBase64Audio(result.body.audio);
          expect(decoded.ok).toBe(true);
          if (decoded.ok) {
            expect(parseAndValidateWavBuffer(decoded.bytes).ok).toBe(true);
          }
        }
      }

      // Even when VOICEOVER_PROVIDER=mock, production mode without DATABASE_URL fails closed (503) rather than using local memory
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("VOICEOVER_PROVIDER", "mock");
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv("IP_HASH_SALT", "prod_salt_at_least_32_characters_long");
      delete process.env["DATABASE_URL"];

      const prodMockReq = new Request(
        "https://marvedge.com/api/voiceover/generate",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-vercel-forwarded-for": "198.51.100.55",
          },
          body: JSON.stringify({
            text: "Production fail-closed check for mock mode.",
            voiceId: "Clara",
            tone: "Natural",
          }),
        }
      );
      const prodMockRes = await POST(prodMockReq);
      expect(prodMockRes.status).toBe(503);
      const prodMockJson = await prodMockRes.json();
      expect(prodMockJson.ok).toBe(false);
      expect(prodMockJson.error.code).toBe("SERVICE_UNAVAILABLE");
    });
  });

  describe("5. Voice Catalogue Integrity & Playback Lifecycle", () => {
    it("enforces 1:1 canonical Gemini voice IDs with zero duplicate persona aliasing or unverified accent claims", () => {
      const report = validateVoiceCatalogueIntegrity(
        VOICEOVER_STUDIO_CONFIG.voiceCatalogue.voices,
        VOICEOVER_STUDIO_CONFIG.languageAccent.isConfigured
      );

      expect(report.isValid).toBe(true);
      expect(report.duplicateProfileIds).toEqual([]);
      expect(report.duplicateCanonicalVoiceIds).toEqual([]);
      expect(report.unverifiedAccentClaims).toEqual([]);
    });

    it("detects duplicate canonical voice IDs and unverified accent claims", () => {
      const aliasedVoices = [
        {
          ...MOCK_GATEWAY_VOICE_PROFILES[0]!,
          id: "Clara" as const,
          canonicalProviderVoiceId: "Clara" as const,
        },
        {
          ...MOCK_GATEWAY_VOICE_PROFILES[1]!,
          id: "Mason" as const,
          canonicalProviderVoiceId: "Clara" as const,
          accentVerified: true,
        },
      ];

      const report = validateVoiceCatalogueIntegrity(aliasedVoices, false);
      expect(report.isValid).toBe(false);
      expect(report.duplicateCanonicalVoiceIds).toEqual(["Clara"]);
      expect(report.unverifiedAccentClaims).toEqual(["Mason"]);
    });

    it("manages Object URL lifecycle and applies playbackRate strictly on loaded client audio elements", () => {
      let counter = 0;
      const revoked: string[] = [];

      const tracker = createObjectUrlTracker({
        createObjectURL: () => {
          counter += 1;
          return `blob:marvedge-test-${counter}`;
        },
        revokeObjectURL: (url: string) => {
          revoked.push(url);
        },
      });

      const firstUrl = tracker.replaceWithBlob(new Blob(["take-1"]));
      expect(firstUrl).toBe("blob:marvedge-test-1");
      expect(revoked).toEqual([]);

      const secondUrl = tracker.replaceWithBlob(new Blob(["take-2"]));
      expect(secondUrl).toBe("blob:marvedge-test-2");
      expect(revoked).toEqual(["blob:marvedge-test-1"]);

      tracker.revokeCurrent();
      expect(tracker.getCurrentUrl()).toBeNull();
      expect(revoked).toEqual(["blob:marvedge-test-1", "blob:marvedge-test-2"]);

      const mockAudio = { playbackRate: 1 };
      expect(applyPlaybackRateToAudioElement(mockAudio, 1.5, false)).toBe(false);
      expect(mockAudio.playbackRate).toBe(1);

      expect(applyPlaybackRateToAudioElement(mockAudio, 1.25, true)).toBe(true);
      expect(mockAudio.playbackRate).toBe(1.25);

      expect(formatDurationMmSs(0)).toBe("00:00");
      expect(formatDurationMmSs(65)).toBe("01:05");
      expect(formatDurationMmSs(-5)).toBe("--:--");
      expect(computeDeterministicChecksum("marvedge")).toBe(
        computeDeterministicChecksum("marvedge")
      );
    });
  });

  describe("6. Configuration, Disclosures & Server Credential Hygiene", () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it("configures all 6 verified voices, 4 tones, 1,000-char limit, ~500-char takes, and WAV-only output", () => {
      expect(VOICEOVER_STUDIO_CONFIG.voiceCatalogue.isConfigured).toBe(true);
      expect(VOICEOVER_STUDIO_CONFIG.voiceCatalogue.voices).toHaveLength(6);
      expect(
        VOICEOVER_STUDIO_CONFIG.voiceCatalogue.voices.map((v) => v.id)
      ).toEqual([...CANONICAL_VOICE_IDS]);

      expect(VOICEOVER_STUDIO_CONFIG.tonePresets.isConfigured).toBe(true);
      expect(VOICEOVER_STUDIO_CONFIG.tonePresets.presets).toHaveLength(4);
      expect(
        VOICEOVER_STUDIO_CONFIG.tonePresets.presets.map((t) => t.id)
      ).toEqual([...CANONICAL_TONE_IDS]);

      expect(VOICEOVER_STUDIO_CONFIG.scriptEditor.maxCharacterLimit).toBe(1000);
      expect(
        VOICEOVER_STUDIO_CONFIG.scriptEditor.takeTargetCharacterLength
      ).toBe(500);
      expect(VOICEOVER_STUDIO_CONFIG.languageAccent.isConfigured).toBe(false);
      expect(VOICEOVER_STUDIO_CONFIG.speakingSpeed.isConfigured).toBe(false);
      expect(VOICEOVER_STUDIO_CONFIG.outputFormat.isConfigured).toBe(true);
      expect(VOICEOVER_STUDIO_CONFIG.outputFormat.formats).toHaveLength(1);
      expect(VOICEOVER_STUDIO_CONFIG.outputFormat.formats[0]?.id).toBe("wav");
      expect(VOICEOVER_STUDIO_CONFIG.outputFormat.formats[0]?.sampleRateHz).toBe(
        24000
      );
      expect(VOICEOVER_STUDIO_CONFIG.outputFormat.formats[0]?.bitDepth).toBe(16);
      expect(VOICEOVER_STUDIO_CONFIG.outputFormat.formats[0]?.channels).toBe(1);
    });

    it("derives VOICEOVER_FAQ_ITEMS from the canonical toolFaqs source and enforces server-only credential checks", () => {
      expect(VOICEOVER_FAQ_ITEMS).toBe(toolFaqs["voiceover-generator"]);
      expect(VOICEOVER_STUDIO_CONFIG.faqItems).toBe(
        toolFaqs["voiceover-generator"]
      );
      expect(VOICEOVER_FAQ_ITEMS).toHaveLength(10);

      const allAnswers = VOICEOVER_FAQ_ITEMS.map((item) => item.a).join("\n");
      expect(allAnswers).toMatch(/1,000 characters/);
      expect(allAnswers).toMatch(/500 characters/);
      expect(allAnswers).toMatch(
        /Clara[\s\S]*Mason[\s\S]*Graham[\s\S]*Hannah[\s\S]*Grant[\s\S]*Natalie/
      );
      expect(allAnswers).toMatch(/Natural, Energetic, Calm, and Dramatic/);
      expect(allAnswers).toMatch(/client-side Playback speed control/i);
      expect(allAnswers).toMatch(/24 kHz/);
      expect(allAnswers).toMatch(/Cache-Control: no-store/);

      delete process.env["GEMINI_API_KEY"];
      delete process.env["GOOGLE_GENERATIVE_AI_API_KEY"];
      process.env["NEXT_PUBLIC_GEMINI_API_KEY"] = "must-be-ignored";

      const withoutServerKey = getServerGeminiCredentialsStatus();
      expect(withoutServerKey.hasServerApiKey).toBe(false);
      expect(withoutServerKey.implementationStatus).toBe("Mock implementation");

      process.env["GEMINI_API_KEY"] = "server-only-test-key";
      const withServerKey = getServerGeminiCredentialsStatus();
      expect(withServerKey.hasServerApiKey).toBe(true);
      expect(withServerKey.implementationStatus).toBe("Mock implementation");
    });

    it("keeps public tool metadata, FAQs, and SEO copy synchronized with confirmed T-00053/T-00054 UI and voice decisions", () => {
      const voiceoverTool = tools.find((t) => t.slug === "voiceover-generator");
      expect(voiceoverTool).toBeDefined();
      const serializedTool = JSON.stringify(voiceoverTool);
      expect(serializedTool).not.toMatch(/\bMP3\b/i);
      expect(serializedTool).toContain("1,000");

      const faqs = toolFaqs["voiceover-generator"] ?? [];
      expect(faqs.length).toBeGreaterThanOrEqual(8);
      const serializedFaqs = JSON.stringify(faqs);
      expect(serializedFaqs).toContain("1,000 characters");
      expect(serializedFaqs).toContain("Clara");
      expect(serializedFaqs).toContain("Natalie");
      expect(serializedFaqs).toContain("human listening QA approved");
      expect(serializedFaqs).toContain("0.75x to 1.5x");
      expect(serializedFaqs).not.toContain("gender awaiting human confirmation");
      expect(serializedFaqs).not.toContain("optional Delivery field");
      expect(serializedFaqs).not.toContain("zero latency");
      expect(serializedFaqs).not.toMatch(/\b4,000\b|\b4000\b/);

      const seo = getToolSeo("voiceover-generator");
      const serializedSeo = JSON.stringify(seo);
      expect(serializedSeo).toContain("1,000");
      expect(serializedSeo).toContain("Clara");
      expect(serializedSeo).toContain("Natalie");
      expect(serializedSeo).toContain("Piper");
      expect(serializedSeo).not.toMatch(/\b(Kore|Puck|Charon|Aoede|Fenrir|Leda)\b/);
      expect(serializedSeo).not.toMatch(/\b4,000\b|\b4000\b/);
      expect(serializedSeo).not.toContain("optional Delivery");
    });
  });

  describe("7. Piper Provider Integration, Audio Normalization, Rate Limiting & Reliability", () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
      resetLocalVoiceoverRateLimitsForTests();
    });

    afterEach(() => {
      process.env = { ...originalEnv };
      resetLocalVoiceoverRateLimitsForTests();
      vi.restoreAllMocks();
    });

    it("maps all 6 verified voices inside Piper adapter without rejected models or cross-provider leakage", () => {
      expect(DEFAULT_VOICEOVER_PROVIDER).toBe("piper");
      expect(resolveConfiguredVoiceoverProviderId()).toBe("piper");
      expect(PIPER_RUNTIME_LICENSE_SUMMARY.runtimeLicense).toContain("GPL-3.0");
      expect(PIPER_RUNTIME_LICENSE_SUMMARY.releaseStage).toContain(
        "INTERNAL / STAGING ONLY"
      );

      const seenModels = new Set<string>();
      for (const profile of VOICEOVER_VOICE_PROFILES) {
        const mapping = resolvePiperVoiceModel(profile.id);
        expect(mapping.voiceId).toBe(profile.id);
        expect(mapping.gender).toBe(profile.gender);
        expect(mapping.genderVerified).toBe(profile.genderVerified);
        if (
          profile.id === "Mason" ||
          profile.id === "Grant" ||
          profile.id === "Natalie"
        ) {
          expect(profile.gender).toBe("Awaiting human confirmation");
          expect(profile.genderVerified).toBe(false);
          expect(profile.characteristics).toContain(
            "Gender: Awaiting human confirmation"
          );
          expect(profile.characteristics).not.toMatch(/\b(male|female)\b/i);
        } else {
          expect(profile.genderVerified).toBe(true);
        }
        expect(mapping.piperModelId).toMatch(/^en_US-/);
        expect(mapping.piperModelId).not.toContain("bryce");
        expect(mapping.piperModelId).not.toContain("john");
        expect(mapping.modelRevision).toMatch(/^[a-f0-9]{40}$/);
        expect(mapping.onnxRevision).toMatch(/^[a-f0-9]{40}$/);
        expect(mapping.configRevision).toMatch(/^[a-f0-9]{40}$/);
        expect(mapping.modelCardRevision).toMatch(/^[a-f0-9]{40}$/);
        expect(mapping.onnxSha256).toMatch(/^[a-f0-9]{64}$/);
        expect(mapping.configSha256).toMatch(/^[a-f0-9]{64}$/);
        expect(mapping.modelCardSha256).toMatch(/^[a-f0-9]{64}$/);
        expect(mapping.onnxDownloadUrl).not.toContain("/resolve/main/");
        expect(mapping.configDownloadUrl).not.toContain("/resolve/main/");
        expect(mapping.modelCardDownloadUrl).not.toContain("/resolve/main/");
        expect(mapping.license).toMatch(/Public Domain|CC0/);
        expect(seenModels.has(mapping.piperModelId)).toBe(false);
        seenModels.add(mapping.piperModelId);
      }
      expect(Object.keys(PIPER_VOICE_MODEL_MAP)).toHaveLength(6);

      for (const toneId of CANONICAL_TONE_IDS) {
        const prosody = PIPER_TONE_PROSODY_MAP[toneId];
        expect(prosody).toBeDefined();
        expect(prosody.lengthScale).toBeGreaterThan(0);
        expect(prosody.noiseScale).toBeGreaterThan(0);
        expect(prosody.noiseWScale).toBeGreaterThan(0);
      }
    });

    it("normalizes 22,050 Hz Piper audio and arbitrary PCM WAV inputs to 24,000 Hz 16-bit mono PCM", () => {
      // 22,050 Hz 16-bit mono (Piper default rate) -> resampled to 24,000 Hz
      const wav22k = makeSineWav({
        sampleRate: 22050,
        channels: 1,
        bitDepth: 16,
        durationSec: 0.1,
      });
      const norm22k = normalizeAudioToCanonicalPcm({
        bytes: wav22k,
        mimeType: "audio/wav",
      });
      expect(norm22k.ok).toBe(true);
      if (norm22k.ok) {
        expect(norm22k.sourceSampleRate).toBe(22050);
        expect(norm22k.resampled).toBe(true);
        // 0.1s @ 24kHz 16-bit mono = ~4,800 bytes
        expect(norm22k.pcmData.byteLength).toBeGreaterThan(4600);
        expect(norm22k.pcmData.byteLength % 2).toBe(0);
      }

      // 44,100 Hz 24-bit stereo -> downmixed & resampled to 24,000 Hz 16-bit mono
      const wav44kStereo24 = makeSineWav({
        sampleRate: 44100,
        channels: 2,
        bitDepth: 24,
        durationSec: 0.05,
      });
      const normStereo = normalizeAudioToCanonicalPcm({
        bytes: wav44kStereo24,
        mimeType: "audio/wav",
      });
      expect(normStereo.ok).toBe(true);
      if (normStereo.ok) {
        expect(normStereo.sourceSampleRate).toBe(44100);
        expect(normStereo.sourceChannels).toBe(2);
        expect(normStereo.sourceBitDepth).toBe(24);
        expect(normStereo.resampled).toBe(true);
        const parsed = parseAndValidateWavBuffer(
          wrapPcmInWavContainer(normStereo.pcmData)
        );
        expect(parsed.ok).toBe(true);
      }

      // 16,000 Hz 32-bit float mono WAV
      const wav16kFloat = makeSineWav({
        sampleRate: 16000,
        channels: 1,
        bitDepth: 32,
        audioFormat: 3,
        durationSec: 0.05,
      });
      const parsedGeneric = parseGenericPcmWavBuffer(wav16kFloat);
      expect(parsedGeneric.ok).toBe(true);
      const normFloat = normalizeAudioToCanonicalPcm({
        bytes: wav16kFloat,
        mimeType: "audio/wav",
      });
      expect(normFloat.ok).toBe(true);
      if (normFloat.ok) {
        expect(normFloat.sourceSampleRate).toBe(16000);
        expect(normFloat.resampled).toBe(true);
      }

      // Fast path: 24,000 Hz 16-bit mono skips resampling
      const wav24k = makeSineWav({
        sampleRate: 24000,
        channels: 1,
        bitDepth: 16,
        durationSec: 0.05,
      });
      const normFast = normalizeAudioToCanonicalPcm({
        bytes: wav24k,
        mimeType: "audio/wav",
      });
      expect(normFast.ok).toBe(true);
      if (normFast.ok) {
        expect(normFast.resampled).toBe(false);
      }
    });

    it("executes PiperVoiceoverGatewayAdapter across all 6 voices and stitches normalized multi-take 22.05 kHz chunks", async () => {
      const invokedContexts: Array<{
        voiceId: string;
        modelId: string;
        lengthScale: number;
        takeIndex: number;
      }> = [];

      const adapter = new PiperVoiceoverGatewayAdapter({
        fixedTimestampIso: "2026-12-03T12:00:00.000Z",
        customTakeSynthesizer: async (ctx) => {
          invokedContexts.push({
            voiceId: ctx.modelMapping.voiceId,
            modelId: ctx.modelMapping.piperModelId,
            lengthScale: ctx.prosody.lengthScale,
            takeIndex: ctx.take.takeIndex,
          });
          return {
            ok: true,
            audio: {
              bytes: makeSineWav({
                sampleRate: 22050,
                channels: 1,
                bitDepth: 16,
                durationSec: 0.06,
              }),
              mimeType: "audio/wav",
              sampleRate: 22050,
            },
          };
        },
      });

      // Test all 6 voices + tones
      for (let i = 0; i < CANONICAL_VOICE_IDS.length; i += 1) {
        const voiceId = CANONICAL_VOICE_IDS[i]!;
        const tone = CANONICAL_TONE_IDS[i % CANONICAL_TONE_IDS.length]!;
        const res = await processVoiceoverGenerateRequest(
          { text: `Testing ${voiceId} with ${tone}.`, voiceId, tone },
          { adapter }
        );
        expect(res.httpStatus).toBe(200);
        expect(res.body.ok).toBe(true);
        if (res.body.ok) {
          expect(res.body.isMockResponse).toBe(false);
          expect(res.body.providerId).toBe("piper");
          expect(res.body.implementationStatus).toBe("Provider-integrated");
          expect(res.body.sampleRate).toBe(24000);
          expect(res.body.channels).toBe(1);
          expect(res.body.bitDepth).toBe(16);
          const decoded = validateAndDecodeBase64Audio(res.body.audio);
          expect(decoded.ok).toBe(true);
          if (decoded.ok) {
            const parsedWav = parseAndValidateWavBuffer(decoded.bytes);
            expect(parsedWav.ok).toBe(true);
          }
        }
      }
      expect(invokedContexts.length).toBe(6);

      // Test multi-take (> 500 and <= 1,000 chars) stitching with Piper adapter
      const multiTakeText =
        "Marvedge narrates clean developer tutorials without manual recording equipment. ".repeat(
          11
        );
      expect(multiTakeText.length).toBeGreaterThan(500);
      expect(multiTakeText.length).toBeLessThanOrEqual(1000);
      const multiRes = await processVoiceoverGenerateRequest(
        { text: multiTakeText, voiceId: "Graham", tone: "Calm" },
        { adapter }
      );
      expect(multiRes.httpStatus).toBe(200);
      expect(multiRes.body.ok).toBe(true);
      if (multiRes.body.ok) {
        expect(multiRes.body.takeCount).toBeGreaterThanOrEqual(2);
        expect(multiRes.body.receipt.providerModelId).toBe("en_US-norman-medium");
        expect(multiRes.body.receipt.sourceSampleRate).toBe(22050);
        expect(multiRes.body.receipt.sampleRate).toBe(24000);
      }
    });

    it("handles partial-take failures, timeouts, unavailable Piper service, and preserves Kokoro/Gemini abstraction", async () => {
      const longText =
        "Sentence verifying partial take failure handling during Piper synthesis. ".repeat(
          12
        );
      expect(longText.length).toBeGreaterThan(500);
      expect(longText.length).toBeLessThanOrEqual(1000);

      // 1. Partial take failure on take #2 discards partial audio
      const partialFailAdapter = new PiperVoiceoverGatewayAdapter({
        customTakeSynthesizer: async (ctx) => {
          if (ctx.take.takeIndex > 0) {
            return {
              ok: false,
              httpStatus: 502,
              error: {
                code: "GATEWAY_ERROR",
                message: "Piper worker crashed on take 2",
                retryable: true,
                failedTakeIndex: ctx.take.takeIndex,
                totalTakes: ctx.take.totalTakes,
              },
            };
          }
          return {
            ok: true,
            audio: {
              bytes: makeSineWav({ sampleRate: 22050, channels: 1, bitDepth: 16 }),
              mimeType: "audio/wav",
              sampleRate: 22050,
            },
          };
        },
      });
      const partialRes = await processVoiceoverGenerateRequest(
        { text: longText, voiceId: "Clara", tone: "Natural" },
        { adapter: partialFailAdapter }
      );
      expect(partialRes.httpStatus).toBe(502);
      expect(partialRes.body.ok).toBe(false);
      if (partialRes.body.ok === false) {
        expect(partialRes.body.error.code).toBe("PARTIAL_TAKE_FAILURE");
        expect(partialRes.body.error.failedTakeIndex).toBe(1);
      }

      // 2. HTTP sidecar unavailability returns 503 PROVIDER_UNAVAILABLE
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:5050"))
      );
      const httpSidecarUnavailable = new PiperVoiceoverGatewayAdapter({
        piperUrl: "http://127.0.0.1:5050",
        takeTimeoutMs: 2000,
      });
      const unavailRes = await processVoiceoverGenerateRequest(
        { text: "Sidecar test.", voiceId: "Mason", tone: "Natural" },
        { adapter: httpSidecarUnavailable }
      );
      expect(unavailRes.httpStatus).toBe(503);
      expect(unavailRes.body.ok).toBe(false);
      if (unavailRes.body.ok === false) {
        expect(unavailRes.body.error.code).toBe("PROVIDER_UNAVAILABLE");
        expect(unavailRes.body.error.retryable).toBe(true);
      }

      // 3. Aborted / timed out HTTP sidecar returns 504 GATEWAY_TIMEOUT
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation(
          (_url: string, init?: { signal?: AbortSignal }) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => {
                reject(new DOMException("Aborted", "AbortError"));
              });
            })
        )
      );
      const timeoutAdapter = new PiperVoiceoverGatewayAdapter({
        piperUrl: "http://127.0.0.1:5050",
        takeTimeoutMs: 50,
      });
      const timeoutRes = await processVoiceoverGenerateRequest(
        { text: "Timeout test.", voiceId: "Clara", tone: "Natural" },
        { adapter: timeoutAdapter }
      );
      expect(timeoutRes.httpStatus).toBe(504);
      expect(timeoutRes.body.ok).toBe(false);
      if (timeoutRes.body.ok === false) {
        expect(timeoutRes.body.error.code).toBe("GATEWAY_TIMEOUT");
      }

      // 4. Planned future providers (Kokoro / Gemini) preserve adapter abstraction
      const kokoro = new PlannedProviderGatewayAdapter("kokoro");
      const gemini = new PlannedProviderGatewayAdapter("gemini");
      const kRes = await kokoro.execute();
      const gRes = await gemini.execute();
      expect(kRes.httpStatus).toBe(503);
      expect(gRes.httpStatus).toBe(503);
    });

    it("enforces server-side rate limits (Prisma Neon PG & local fallback), concurrency caps, and HTTP 429 API responses", async () => {
      // 1. Distributed Neon PostgreSQL (Prisma) atomic rate_limits path
      const mockDb = {
        $queryRaw: vi.fn().mockResolvedValue([
          { allowed: false, remaining: 0, retry_after: 42 },
        ]),
      };
      const reqWithIp = new Request("http://localhost:3000/api/voiceover/generate", {
        method: "POST",
        headers: { "x-nf-client-connection-ip": "203.0.113.10" },
      });
      const prismaDecision = await checkVoiceoverRateLimit(reqWithIp, { db: mockDb });
      expect(prismaDecision.allowed).toBe(false);
      expect(prismaDecision.backend).toBe("prisma_neon_pg");
      expect(prismaDecision.retryAfterSeconds).toBe(42);

      // 2. Local memory fallback rate limit + end-to-end POST route 429
      process.env["VOICEOVER_PROVIDER"] = "mock";
      delete process.env["DATABASE_URL"];

      const testIp = "198.51.100.77";
      for (let i = 0; i < 10; i += 1) {
        const res = await POST(
          new Request("http://localhost:3000/api/voiceover/generate", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": testIp,
            },
            body: JSON.stringify({
              text: `Rate limit probe ${i}`,
              voiceId: "Clara",
              tone: "Natural",
            }),
          })
        );
        expect(res.status).toBe(200);
      }

      const blockedRes = await POST(
        new Request("http://localhost:3000/api/voiceover/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": testIp,
          },
          body: JSON.stringify({
            text: "Rate limit exceeded probe",
            voiceId: "Clara",
            tone: "Natural",
          }),
        })
      );
      expect(blockedRes.status).toBe(429);
      expect(blockedRes.headers.get("Retry-After")).toBeTruthy();
      const blockedJson = await blockedRes.json();
      expect(blockedJson.ok).toBe(false);
      expect(blockedJson.error.code).toBe("RATE_LIMITED");

      // 3. Concurrency limiter acquires up to max and releases cleanly
      const slot1 = acquireVoiceoverConcurrencySlot(2);
      const slot2 = acquireVoiceoverConcurrencySlot(2);
      const slot3 = acquireVoiceoverConcurrencySlot(2);
      expect(slot1.acquired).toBe(true);
      expect(slot2.acquired).toBe(true);
      expect(slot3.acquired).toBe(false);
      expect(getActiveVoiceoverJobCount()).toBe(2);
      if (slot1.acquired) slot1.release();
      if (slot2.acquired) slot2.release();
      expect(getActiveVoiceoverJobCount()).toBe(0);
    });
  });

  describe("8. Inline Audio Player & UI Component Integration", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("renders VoiceoverGenerator, handles generation -> inline WAV audio playback -> playbackRate, and recovers via Retry after failure", async () => {
      const globalWithAct = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const prevActEnv = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      const originalCreateObjectUrl = URL.createObjectURL;
      const originalRevokeObjectUrl = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn(() => "blob:http://localhost/voiceover-test");
      URL.revokeObjectURL = vi.fn();

      try {
        await act(async () => {
          root.render(React.createElement(VoiceoverGenerator));
        });

        expect(container.textContent).toContain("Clara");
        expect(container.textContent).toContain("Natalie");
        expect(container.textContent).not.toContain("Puck");
        expect(container.textContent).not.toContain("Leda");
        const buttonText = Array.from(container.querySelectorAll("button"))
          .map((b) => b.textContent ?? "")
          .join(" ");
        expect(buttonText).not.toContain("en_US-");
        expect(container.textContent).toContain("INTERNAL / STAGING ONLY");
        expect(container.textContent).toContain("Awaiting human confirmation");
        expect(container.textContent).toContain("Reader 92 — Cori Samuel");
        expect(container.textContent).toContain("https://www.openslr.org/109/");
        expect(container.textContent).toContain("https://arxiv.org/abs/2104.01497");
        expect(container.textContent).toContain(
          "Creative Commons Attribution 4.0 International (CC BY 4.0)"
        );
        expect(container.textContent).toContain("Dramatic");
        expect(container.querySelector("audio")).toBeNull();

        // Select Mason voice & Energetic tone
        const masonBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("Mason")
        );
        const energeticBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent?.includes("Energetic"));
        expect(masonBtn).toBeDefined();
        expect(energeticBtn).toBeDefined();

        await act(async () => {
          masonBtn?.click();
          energeticBtn?.click();
        });

        // First call fails with retryable HTTP 503 error
        const fetchMock = vi
          .fn()
          .mockResolvedValueOnce(
            new Response(
              JSON.stringify({
                ok: false,
                error: {
                  code: "PROVIDER_UNAVAILABLE",
                  message: "Piper worker restarting",
                  retryable: true,
                  retryAfterSeconds: 3,
                },
              }),
              { status: 503, headers: { "Content-Type": "application/json" } }
            )
          )
          .mockResolvedValueOnce(
            new Response(
              JSON.stringify({
                ok: true,
                audio: encodeBytesToBase64(
                  makeSineWav({ sampleRate: 24000, channels: 1, bitDepth: 16 })
                ),
                mimeType: "audio/wav",
                sampleRate: 24000,
                channels: 1,
                bitDepth: 16,
                takeCount: 1,
                providerId: "piper",
                isMockResponse: false,
                implementationStatus: "Provider-integrated",
                aiGeneratedDisclosure: "AI-Generated Audio",
                receipt: {
                  requestId: "piper-test-1",
                  processedAtIso: "2026-12-03T12:00:00.000Z",
                  gatewayMode: "provider_gateway",
                  implementationStatus: "Provider-integrated",
                  providerId: "piper",
                  providerModelId: "en_US-mike-medium",
                  sourceSampleRate: 22050,
                  providerStatus: "piper_provider_active",
                  isMockResponse: false,
                  synthesisPerformed: true,
                  aiGeneratedDisclosure: "AI-Generated Audio",
                  audioUrl: null,
                  audioMimeType: "audio/wav",
                  sampleRate: 24000,
                  channels: 1,
                  bitDepth: 16,
                  pcmByteLength: 2400,
                  wavByteLength: 2444,
                  durationSeconds: 0.05,
                  takeCount: 1,
                  takes: [],
                  scriptChecksum: "fnv1a-00000001",
                  scriptMetrics: computeScriptMetrics("Sample script"),
                  appliedParameters: {
                    voiceId: "Mason",
                    voiceName: "Mason",
                    canonicalProviderVoiceId: "Mason",
                    localeCode: "en",
                    isMockContractProfile: false,
                    tone: "Energetic",
                    toneId: "Energetic",
                    deliveryInstruction: "Say enthusiastically",
                    synthesisSpeed: null,
                    outputFormat: "wav",
                  },
                  notice: "Synthesized with Piper",
                },
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        vi.stubGlobal("fetch", fetchMock);

        const generateBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent?.includes("Generate voiceover"));
        expect(generateBtn).toBeDefined();

        // Trigger generation -> error state & Retry button rendered
        await act(async () => {
          generateBtn?.click();
        });

        const alertEl = container.querySelector('[role="alert"]');
        expect(alertEl?.textContent).toContain("Piper worker restarting");
        expect(alertEl?.textContent).toContain("Retry after 3s");

        const retryBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("Retry")
        );
        expect(retryBtn).toBeDefined();

        // Click Retry -> succeeds and renders inline <audio controls> player
        await act(async () => {
          retryBtn?.click();
        });

        expect(fetchMock).toHaveBeenCalledTimes(2);
        const sentBody = JSON.parse(
          (fetchMock.mock.calls[1]?.[1] as { body: string }).body
        );
        expect(sentBody.voiceId).toBe("Mason");
        expect(sentBody.tone).toBe("Energetic");
        expect(sentBody.synthesisSpeed).toBeUndefined();

        const audioEl = container.querySelector("audio") as HTMLAudioElement | null;
        expect(audioEl).not.toBeNull();
        expect(audioEl?.getAttribute("src")).toBe(
          "blob:http://localhost/voiceover-test"
        );
        expect(container.textContent).toContain("Download .wav");

        // Adjust client-side playback speed to 1.25x without extra network request
        const speed125Btn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent?.trim() === "1.25x");
        await act(async () => {
          speed125Btn?.click();
        });
        expect(audioEl?.playbackRate).toBe(1.25);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        // Verify multi-MB multi-take WAV (~4.2 MB / 5.6 MB base64) decodes without V8 stack overflow
        const bigMultiTakeWav = makeSineWav({
          sampleRate: 24000,
          channels: 1,
          bitDepth: 16,
          durationSec: 84, // ~4.03 MB WAV
        });
        fetchMock.mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: true,
              audio: encodeBytesToBase64(bigMultiTakeWav),
              mimeType: "audio/wav",
              sampleRate: 24000,
              channels: 1,
              bitDepth: 16,
              takeCount: 2,
              providerId: "piper",
              isMockResponse: false,
              implementationStatus: "Provider-integrated",
              aiGeneratedDisclosure: "AI-Generated Audio",
              receipt: {
                requestId: "piper-test-multi",
                processedAtIso: "2026-12-03T12:00:00.000Z",
                gatewayMode: "provider_gateway",
                implementationStatus: "Provider-integrated",
                providerId: "piper",
                providerModelId: "en_US-ljspeech-medium",
                sourceSampleRate: 22050,
                providerStatus: "piper_provider_active",
                isMockResponse: false,
                synthesisPerformed: true,
                aiGeneratedDisclosure: "AI-Generated Audio",
                audioUrl: null,
                audioMimeType: "audio/wav",
                sampleRate: 24000,
                channels: 1,
                bitDepth: 16,
                pcmByteLength: bigMultiTakeWav.byteLength - 44,
                wavByteLength: bigMultiTakeWav.byteLength,
                durationSeconds: 84,
                takeCount: 2,
                takes: [],
                scriptChecksum: "fnv1a-00000002",
                scriptMetrics: computeScriptMetrics("Multi take test"),
                appliedParameters: {
                  voiceId: "Clara",
                  voiceName: "Clara",
                  canonicalProviderVoiceId: "Clara",
                  localeCode: "en",
                  isMockContractProfile: false,
                  tone: "Natural",
                  toneId: "Natural",
                  deliveryInstruction: "Say naturally",
                  synthesisSpeed: null,
                  outputFormat: "wav",
                },
                notice: "Synthesized 2 takes with Piper",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );

        await act(async () => {
          generateBtn?.click();
        });

        expect(container.querySelector('[role="alert"]')).toBeNull();
        expect(container.textContent).toContain("Generated WAV Audio (Clara · Natural)");
        expect(container.textContent).toContain("2 takes");

        // Regression: Download filename must reflect generated audio voice (Clara), even if user clicks another voice before downloading
        const hannahBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("Hannah")
        );
        await act(async () => {
          hannahBtn?.click();
        });
        const capturedDownloads: string[] = [];
        const anchorClickSpy = vi
          .spyOn(HTMLAnchorElement.prototype, "click")
          .mockImplementation(function (this: HTMLAnchorElement) {
            capturedDownloads.push(this.download);
          });
        try {
          const downloadBtn = Array.from(
            container.querySelectorAll("button")
          ).find((b) => b.textContent?.includes("Download .wav"));
          expect(downloadBtn).toBeDefined();
          await act(async () => {
            downloadBtn?.click();
          });
          expect(capturedDownloads).toEqual(["voiceover-clara.wav"]);
        } finally {
          anchorClickSpy.mockRestore();
        }

        // Regression: Audio playback error surfaces user-facing notice without losing Download button
        const currentAudio = container.querySelector("audio");
        expect(currentAudio).not.toBeNull();
        await act(async () => {
          currentAudio?.dispatchEvent(new Event("error"));
        });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
          "Browser audio playback was blocked"
        );

        // Regression: Non-JSON 502 HTML gateway error shows friendly message without raw JSON parse errors
        fetchMock.mockResolvedValueOnce(
          new Response("<html><body>502 Bad Gateway</body></html>", {
            status: 502,
            headers: { "Content-Type": "text/html" },
          })
        );
        await act(async () => {
          generateBtn?.click();
        });
        const htmlErrText =
          container.querySelector('[role="alert"]')?.textContent ?? "";
        expect(htmlErrText).toContain("unexpected gateway error (HTTP 502)");
        expect(htmlErrText).not.toContain("Unexpected token");

        // Regression: Over-1,000-character input displays clear limit warning and disables Generate button
        const textarea = container.querySelector("textarea") as HTMLTextAreaElement | null;
        expect(textarea).not.toBeNull();
        const nativeSetter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        )?.set;
        await act(async () => {
          nativeSetter?.call(textarea, "Narration ".repeat(101)); // 1,010 chars
          textarea?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
          "Script exceeds the 1,000-character limit."
        );
        expect(generateBtn?.disabled).toBe(true);

        // Regression: Sample script & Clear controls enforce empty validation cleanly
        const clearBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("Clear")
        ) as HTMLButtonElement | undefined;
        const sampleBtn = Array.from(container.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("Sample script")
        ) as HTMLButtonElement | undefined;
        expect(clearBtn).toBeDefined();
        expect(sampleBtn).toBeDefined();

        await act(async () => {
          clearBtn?.click();
        });
        expect(textarea?.value).toBe("");
        expect(generateBtn?.disabled).toBe(true);

        await act(async () => {
          sampleBtn?.click();
        });
        expect(textarea?.value.length).toBeGreaterThan(20);
        expect(generateBtn?.disabled).toBe(false);

        // Regression: Loading state disables action buttons and shows busy copy until response settles
        let resolvePendingFetch: ((res: Response) => void) | undefined;
        fetchMock.mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolvePendingFetch = resolve;
            })
        );
        await act(async () => {
          generateBtn?.click();
        });
        expect(generateBtn?.disabled).toBe(true);
        expect(generateBtn?.textContent).toContain("Generating voiceover");
        expect(sampleBtn?.disabled).toBe(true);
        expect(clearBtn?.disabled).toBe(true);

        // Resolve as 429 rate-limit response -> shows retry countdown & Retry button
        await act(async () => {
          resolvePendingFetch?.(
            new Response(
              JSON.stringify({
                ok: false,
                error: {
                  code: "RATE_LIMITED",
                  message: "Too many voiceover generation requests.",
                  retryable: true,
                  retryAfterSeconds: 15,
                },
              }),
              { status: 429, headers: { "Content-Type": "application/json" } }
            )
          );
        });
        expect(generateBtn?.disabled).toBe(false);
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
          "Retry after 15s"
        );
        expect(
          Array.from(container.querySelectorAll("button")).find((b) =>
            b.textContent?.includes("Retry")
          )
        ).toBeDefined();

        // Non-retryable 400 validation error hides Retry button
        fetchMock.mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "HTML_INPUT_REJECTED",
                message: "HTML tags are not permitted.",
                field: "text",
                retryable: false,
              },
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          )
        );
        await act(async () => {
          generateBtn?.click();
        });
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
          "HTML tags are not permitted."
        );
        expect(
          Array.from(container.querySelectorAll("button")).find((b) =>
            b.textContent?.includes("Retry")
          )
        ).toBeUndefined();

        // Verify remaining playback speeds (0.75x, 1.5x) apply client-side without extra fetches
        const callsBeforeSpeed = fetchMock.mock.calls.length;
        for (const rateLabel of ["0.75x", "1.5x", "1x"]) {
          const rateBtn = Array.from(container.querySelectorAll("button")).find(
            (b) => b.textContent?.trim() === rateLabel
          );
          await act(async () => {
            rateBtn?.click();
          });
          expect((container.querySelector("audio") as HTMLAudioElement | null)?.playbackRate).toBe(
            Number.parseFloat(rateLabel)
          );
        }
        expect(fetchMock.mock.calls.length).toBe(callsBeforeSpeed);
      } finally {
        await act(async () => {
          root.unmount();
        });
        container.remove();
        URL.createObjectURL = originalCreateObjectUrl;
        URL.revokeObjectURL = originalRevokeObjectUrl;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      }
    });

    it("aborts in-flight fetch safely on unmount without leaked Object URLs", async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      const prevActEnv = (
        globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
      ).IS_REACT_ACT_ENVIRONMENT;
      (
        globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
      ).IS_REACT_ACT_ENVIRONMENT = true;

      const createObjectUrlSpy = vi.fn(() => "blob:http://localhost/never");
      const revokeObjectUrlSpy = vi.fn();
      const origCreate = URL.createObjectURL;
      const origRevoke = URL.revokeObjectURL;
      URL.createObjectURL = createObjectUrlSpy;
      URL.revokeObjectURL = revokeObjectUrlSpy;

      let observedSignal: AbortSignal | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
          observedSignal = init?.signal;
          return new Promise(() => {});
        })
      );

      try {
        await act(async () => {
          root.render(React.createElement(VoiceoverGenerator));
        });
        const generateBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent?.includes("Generate voiceover"));
        await act(async () => {
          generateBtn?.click();
        });
        expect(observedSignal?.aborted).toBe(false);

        await act(async () => {
          root.unmount();
        });
        expect(observedSignal?.aborted).toBe(true);
        expect(createObjectUrlSpy).not.toHaveBeenCalled();
      } finally {
        container.remove();
        URL.createObjectURL = origCreate;
        URL.revokeObjectURL = origRevoke;
        (
          globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
        ).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
        vi.restoreAllMocks();
      }
    });
  });

  describe("9. Production Client Identity, Fail-Closed Rate Limiting & Timeout Budget", () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
      resetLocalVoiceoverRateLimitsForTests();
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      process.env = { ...originalEnv };
      resetLocalVoiceoverRateLimitsForTests();
      vi.restoreAllMocks();
    });

    it("resolves trusted platform client IPs and rejects spoofed/missing identities in production", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("IP_HASH_SALT", "prod_salt_at_least_32_characters_long");
      vi.stubEnv("DATABASE_URL", "postgresql://user:pass@localhost:5432/marvedge");

      // 1. Generic production rejects spoofed proxy headers (including Vercel/Netlify headers outside their platforms)
      delete process.env["VERCEL"];
      delete process.env["VERCEL_ENV"];
      delete process.env["NETLIFY"];
      const spoofedReq = new Request("https://marvedge.com/api/voiceover/generate", {
        method: "POST",
        headers: {
          "x-forwarded-for": "1.2.3.4",
          "x-vercel-forwarded-for": "5.6.7.8",
          "x-nf-client-connection-ip": "203.0.113.10",
          "user-agent": "SpoofAgent/1.0",
        },
      });
      expect(resolveVoiceoverClientIp(spoofedReq)).toBeNull();

      // Never falls back to User-Agent in production -> fails closed with 503
      const missingIdentityDecision = await checkVoiceoverRateLimit(spoofedReq);
      expect(missingIdentityDecision.allowed).toBe(false);
      expect(missingIdentityDecision.httpStatus).toBe(503);
      expect(missingIdentityDecision.errorCode).toBe("SERVICE_UNAVAILABLE");

      // 2. Trusted Vercel edge header accepted strictly when VERCEL=1
      vi.stubEnv("VERCEL", "1");
      const vercelReq = new Request("https://marvedge.com/api/voiceover/generate", {
        method: "POST",
        headers: {
          "x-forwarded-for": "9.9.9.9",
          "x-vercel-forwarded-for": "198.51.100.44",
        },
      });
      expect(resolveVoiceoverClientIp(vercelReq)).toBe("198.51.100.44");

      // 3. Trusted Netlify header accepted strictly when NETLIFY=true (with Vercel env cleared)
      delete process.env["VERCEL"];
      delete process.env["VERCEL_ENV"];
      const netlifyReq = new Request("https://marvedge.com/api/voiceover/generate", {
        method: "POST",
        headers: { "x-nf-client-connection-ip": "203.0.113.10" },
      });
      expect(resolveVoiceoverClientIp(netlifyReq)).toBeNull();
      vi.stubEnv("NETLIFY", "true");
      expect(resolveVoiceoverClientIp(netlifyReq)).toBe("203.0.113.10");
      delete process.env["NETLIFY"];

      // 4. Development accepts local x-forwarded-for
      vi.stubEnv("NODE_ENV", "development");
      const devReq = new Request("http://localhost:3000/api/voiceover/generate", {
        method: "POST",
        headers: { "x-forwarded-for": "192.0.2.55, 10.0.0.1" },
      });
      expect(resolveVoiceoverClientIp(devReq)).toBe("192.0.2.55");
    });

    it("distinguishes 503 rate-limit infra failure from 429 minute/hour quota exhaustion and blocks production in-memory fallback", async () => {
      // 1. Missing DATABASE_URL in production -> HTTP 503 SERVICE_UNAVAILABLE (never in-memory fallback)
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv("IP_HASH_SALT", "prod_salt_at_least_32_characters_long");
      delete process.env["DATABASE_URL"];

      const reqA = new Request("https://marvedge.com/api/voiceover/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vercel-forwarded-for": "198.51.100.90",
        },
        body: JSON.stringify({
          text: "Prod fail-closed test",
          voiceId: "Clara",
          tone: "Natural",
        }),
      });
      const unconfiguredRes = await POST(reqA);
      expect(unconfiguredRes.status).toBe(503);
      const unconfiguredJson = await unconfiguredRes.json();
      expect(unconfiguredJson.ok).toBe(false);
      expect(unconfiguredJson.error.code).toBe("SERVICE_UNAVAILABLE");

      // Unknown env also must not enable local in-memory fallback
      vi.stubEnv("NODE_ENV", "staging");
      const stagingDecision = await checkVoiceoverRateLimit(reqA);
      expect(stagingDecision.allowed).toBe(false);
      expect(stagingDecision.httpStatus).toBe(503);

      // 2. Prisma DB error or empty/rejection result fails closed with 503 and zero error leakage
      vi.stubEnv("NODE_ENV", "production");
      const errorDb = {
        $queryRaw: vi.fn().mockResolvedValue([]),
      };
      const dbErrorDecision = await checkVoiceoverRateLimit(reqA, { db: errorDb });
      expect(dbErrorDecision.allowed).toBe(false);
      expect(dbErrorDecision.httpStatus).toBe(503);
      expect(dbErrorDecision.errorCode).toBe("SERVICE_UNAVAILABLE");

      const rejectedDb = {
        $queryRaw: vi.fn().mockRejectedValue(new Error("ECONNRESET secret-host")),
      };
      const dbRejectDecision = await checkVoiceoverRateLimit(reqA, {
        db: rejectedDb,
      });
      expect(dbRejectDecision.allowed).toBe(false);
      expect(dbRejectDecision.httpStatus).toBe(503);
      expect(dbRejectDecision.reason).not.toContain("secret-host");

      // 3. Minute quota exhaustion -> 429 RATE_LIMITED with Retry-After
      const minuteExhaustedDb = {
        $queryRaw: vi.fn().mockResolvedValue([
          { allowed: false, remaining: 0, retry_after: 17 },
        ]),
      };
      const minDecision = await checkVoiceoverRateLimit(reqA, {
        db: minuteExhaustedDb,
      });
      expect(minDecision.allowed).toBe(false);
      expect(minDecision.httpStatus).toBe(429);
      expect(minDecision.errorCode).toBe("RATE_LIMITED");
      expect(minDecision.retryAfterSeconds).toBe(17);

      // 4. Hourly quota exhaustion (minute allowed, hour denied) -> 429 RATE_LIMITED
      const hourExhaustedDb = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ allowed: true, remaining: 9, retry_after: 0 }])
          .mockResolvedValueOnce([
            { allowed: false, remaining: 0, retry_after: 1840 },
          ]),
      };
      const hrDecision = await checkVoiceoverRateLimit(reqA, {
        db: hourExhaustedDb,
      });
      expect(hrDecision.allowed).toBe(false);
      expect(hrDecision.httpStatus).toBe(429);
      expect(hrDecision.errorCode).toBe("RATE_LIMITED");
      expect(hrDecision.retryAfterSeconds).toBe(1840);

      // 5. Explicit development fallback enforces both minute & hourly limits
      vi.stubEnv("NODE_ENV", "development");
      const devReq = new Request("http://localhost:3000/api/voiceover/generate", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.123" },
      });
      for (let i = 0; i < 3; i += 1) {
        const res = await checkVoiceoverRateLimit(devReq, {
          minuteLimit: 10,
          hourLimit: 3,
          nowMs: 1_700_000_000_000 + i * 1000,
        });
        expect(res.allowed).toBe(true);
        expect(res.backend).toBe("local_memory_dev_only");
      }
      const devHourBlocked = await checkVoiceoverRateLimit(devReq, {
        minuteLimit: 10,
        hourLimit: 3,
        nowMs: 1_700_000_004_000,
      });
      expect(devHourBlocked.allowed).toBe(false);
      expect(devHourBlocked.httpStatus).toBe(429);
      expect(devHourBlocked.backend).toBe("local_memory_dev_only");
    });

    it("enforces route concurrency 429 saturation and consistent take < request < platform timeout budgets", async () => {
      expect(DEFAULT_PIPER_TAKE_TIMEOUT_MS).toBe(25_000);
      expect(DEFAULT_PIPER_REQUEST_TIMEOUT_MS).toBe(55_000);
      expect(maxDuration).toBe(60);
      expect(DEFAULT_PIPER_TAKE_TIMEOUT_MS).toBeLessThanOrEqual(
        DEFAULT_PIPER_REQUEST_TIMEOUT_MS
      );
      expect(DEFAULT_PIPER_REQUEST_TIMEOUT_MS).toBeLessThan(maxDuration * 1000);

      // Concurrency saturation across POST /api/voiceover/generate
      vi.stubEnv("VOICEOVER_PROVIDER", "piper");
      vi.stubEnv("VOICEOVER_PIPER_URL", "http://127.0.0.1:5050");
      vi.stubEnv("VOICEOVER_MAX_CONCURRENT_JOBS", "1");
      delete process.env["DATABASE_URL"];

      const releaseResolvers: Array<() => void> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) => {
              releaseResolvers.push(() => {
                const wav = makeSineWav({
                  sampleRate: 22050,
                  channels: 1,
                  bitDepth: 16,
                });
                resolve(
                  new Response(Buffer.from(wav), {
                    status: 200,
                    headers: { "Content-Type": "audio/wav" },
                  })
                );
              });
            })
        )
      );

      const firstPromise = POST(
        new Request("http://localhost:3000/api/voiceover/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.201",
          },
          body: JSON.stringify({
            text: "First concurrent request",
            voiceId: "Clara",
            tone: "Natural",
          }),
        })
      );

      // Wait until first request holds slot
      for (let i = 0; i < 20 && releaseResolvers.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(getActiveVoiceoverJobCount()).toBe(1);

      const secondRes = await POST(
        new Request("http://localhost:3000/api/voiceover/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.202",
          },
          body: JSON.stringify({
            text: "Second concurrent request",
            voiceId: "Mason",
            tone: "Natural",
          }),
        })
      );
      expect(secondRes.status).toBe(429);
      const secondJson = await secondRes.json();
      expect(secondJson.error.code).toBe("RATE_LIMITED");
      expect(secondRes.headers.get("Retry-After")).toBe("5");

      releaseResolvers[0]?.();
      const firstRes = await firstPromise;
      expect(firstRes.status).toBe(200);
      expect(getActiveVoiceoverJobCount()).toBe(0);
    });
  });

  describe("10. Public Release Gate (ENABLE_PUBLIC_VOICEOVER)", () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it("keeps Voiceover disabled by default across helper, API route, static params, and UI listings", async () => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      delete process.env["ENABLE_PUBLIC_VOICEOVER"];
      expect(isPublicVoiceoverEnabled()).toBe(false);
      expect(isToolPubliclyEnabled("voiceover-generator")).toBe(false);
      expect(getPublicTools().some((t) => t.slug === "voiceover-generator")).toBe(false);

      const staticSlugs = generateToolStaticParams().map((p) => p.slug);
      expect(staticSlugs).not.toContain("voiceover-generator");

      const disabledMeta = await generateToolMetadata({
        params: Promise.resolve({ slug: "voiceover-generator" }),
      });
      expect(disabledMeta).toEqual({});
      expect(resolvePublicTool("voiceover-generator")).toBeNull();

      const res = await POST(
        new Request("http://localhost:3000/api/voiceover/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: "Should be blocked when feature flag is off.",
            voiceId: "Clara",
            tone: "Natural",
          }),
        }),
      );
      expect(res.status).toBe(503);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const json = await res.json();
      expect(json.ok).toBe(false);
      expect(json.error.code).toBe("FEATURE_DISABLED");

      const homeDisabledHtml = renderToStaticMarkup(React.createElement(HomeClient, { voiceoverEnabled: false }));
      expect(homeDisabledHtml).not.toContain("/voiceover-generator");

      const navDisabledHtml = renderToStaticMarkup(React.createElement(Navbar, { voiceoverEnabled: false }));
      expect(navDisabledHtml).toBeTruthy();

      const subtitleTool = tools.find((t) => t.slug === "subtitle-generator")!;
      const relatedDisabledHtml = renderToStaticMarkup(
        React.createElement(ToolPage, { tool: subtitleTool, voiceoverEnabled: false }),
      );
      expect(relatedDisabledHtml).not.toContain("/voiceover-generator");

      const footerDisabledHtml = renderToStaticMarkup(
        React.createElement(SiteFooter, { voiceoverEnabled: false }),
      );
      expect(footerDisabledHtml).not.toContain("/voiceover-generator");
      expect(footerDisabledHtml).toContain("18 Tools Operational");
      expect(footerDisabledHtml).toContain("18 focused");

      const rootDisabledMeta = getSiteMetadata(false);
      expect(String(rootDisabledMeta.title)).toContain("18 ");
    });

    it("exposes Voiceover routes and UI entry points when ENABLE_PUBLIC_VOICEOVER=true", async () => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
      process.env["VOICEOVER_PROVIDER"] = "mock";
      expect(isPublicVoiceoverEnabled()).toBe(true);
      expect(isToolPubliclyEnabled("voiceover-generator")).toBe(true);
      expect(getPublicTools().some((t) => t.slug === "voiceover-generator")).toBe(true);
      expect(resolvePublicTool("voiceover-generator")?.slug).toBe("voiceover-generator");

      const staticSlugs = generateToolStaticParams().map((p) => p.slug);
      expect(staticSlugs).toContain("voiceover-generator");

      const enabledMeta = await generateToolMetadata({
        params: Promise.resolve({ slug: "voiceover-generator" }),
      });
      expect(enabledMeta.title).toBeTruthy();

      const homeEnabledHtml = renderToStaticMarkup(React.createElement(HomeClient, { voiceoverEnabled: true }));
      expect(homeEnabledHtml).toContain("/voiceover-generator");

      const footerEnabledHtml = renderToStaticMarkup(
        React.createElement(SiteFooter, { voiceoverEnabled: true }),
      );
      expect(footerEnabledHtml).toContain("/voiceover-generator");
      expect(footerEnabledHtml).toContain("19 Tools Operational");
      expect(footerEnabledHtml).toContain("19 focused");

      const rootEnabledMeta = getSiteMetadata(true);
      expect(String(rootEnabledMeta.title)).toContain("19 ");

      const res = await POST(
        new Request("http://localhost:3000/api/voiceover/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.250",
          },
          body: JSON.stringify({
            text: "Enabled staging test script.",
            voiceId: "Clara",
            tone: "Natural",
          }),
        }),
      );
      expect(res.status).toBe(200);
    });
  });

  describe("10. B0017 MicroSaaS Functional Bug Regression Suite (B0017-1..B0017-5)", () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
      process.env["VOICEOVER_PROVIDER"] = "mock";
      resetLocalVoiceoverRateLimitsForTests();
    });

    afterEach(() => {
      process.env = { ...originalEnv };
      resetLocalVoiceoverRateLimitsForTests();
      vi.restoreAllMocks();
    });

    it("B0017-1: displays verified 24 kHz WAV specification on the homepage Voiceover card with zero 48 kHz claims", async () => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      const homeHtml = renderToStaticMarkup(
        React.createElement(HomeClient, { voiceoverEnabled: true })
      );

      expect(WAV_SAMPLE_RATE_HZ).toBe(24000);
      expect(homeHtml).toContain("Studio Voice · 24 kHz");
      expect(homeHtml).not.toMatch(/48\s*kHz/i);
    });

    it("B0017-2: presents evidence-based privacy FAQ disclosures distinguishing DB storage, rate-limit counters, transient worker synthesis, and external policies", () => {
      const faqs = toolFaqs["voiceover-generator"] ?? [];
      const privacyFaq = faqs.find((item) =>
        /script text stored or shared/i.test(item.q)
      );
      expect(privacyFaq).toBeDefined();

      const answer = privacyFaq?.a ?? "";
      // 1. Application database persistence
      expect(answer).toContain(
        "does not store your script text or generated WAV audio in its application databases"
      );
      // 2. Rate-limit metadata
      expect(answer).toContain("salted IP hash rate-limit counters");
      // 3. Transient processing & Cache-Control
      expect(answer).toContain("Cache-Control: no-store");
      expect(answer).toContain("/api/voiceover/generate");
      expect(answer).toContain("Piper CPU worker");
      expect(answer).toContain(
        "Marvedge does not use submitted scripts to train models"
      );
      // 4. Hosting platform & optional external provider policies
      expect(answer).toContain(
        "infrastructure and API retention policies"
      );
      // Must not repeat the unsupported blanket claim
      expect(answer).not.toMatch(/never stored or used to train models/i);
    });

    it("B0017-3: handles 500, 501, 750, 1,000 (prose, unbroken ASCII, BMP Unicode, and astral Unicode), and 1,001 characters consistently across UI and API", async () => {
      const loneSurrogatePattern =
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

      const buildProseOfLength = (len: number): string => {
        const seed =
          "Marvedge synthesizes clean studio narration across short paragraphs. ";
        let out = "";
        while (out.length + seed.length <= len) {
          out += seed;
        }
        if (out.length < len) {
          const rem = len - out.length;
          out += rem === 1 ? "x" : ` ${"w".repeat(rem - 1)}`;
        }
        return out;
      };

      const prose500 = buildProseOfLength(500);
      const prose501 = buildProseOfLength(501);
      const prose750 = buildProseOfLength(750);
      const prose1000 = buildProseOfLength(1000);
      const prose1001 = buildProseOfLength(1001);

      const unbroken501 = "A".repeat(501);
      const unbroken750 = "B".repeat(750);
      const unbrokenAscii1000 = "C".repeat(1000);
      const unbrokenBmpUnicode1000 = "語".repeat(500) + "अ".repeat(500);
      const unbrokenAstralUnicode1000 = "🎙".repeat(1000); // 1,000 code points (2,000 UTF-16 code units)
      const boundaryAstral1000 = `${"a".repeat(499)}🎙${"b".repeat(500)}`; // surrogate pair sits directly on the 500th code point
      const unbrokenAscii1001 = "D".repeat(1001);
      const unbrokenAstral1001 = "🎙".repeat(1001);

      // Verify exact code-point counts
      expect(countScriptCharacters(prose500)).toBe(500);
      expect(countScriptCharacters(prose501)).toBe(501);
      expect(countScriptCharacters(prose750)).toBe(750);
      expect(countScriptCharacters(prose1000)).toBe(1000);
      expect(countScriptCharacters(unbrokenAscii1000)).toBe(1000);
      expect(countScriptCharacters(unbrokenBmpUnicode1000)).toBe(1000);
      expect(countScriptCharacters(unbrokenAstralUnicode1000)).toBe(1000);
      expect(countScriptCharacters(boundaryAstral1000)).toBe(1000);
      expect(countScriptCharacters(prose1001)).toBe(1001);
      expect(countScriptCharacters(unbrokenAscii1001)).toBe(1001);
      expect(countScriptCharacters(unbrokenAstral1001)).toBe(1001);

      const validCases = [
        { label: "500 prose", text: prose500, expectedMinTakes: 1, unbroken: false },
        { label: "501 prose", text: prose501, expectedMinTakes: 2, unbroken: false },
        { label: "501 unbroken", text: unbroken501, expectedMinTakes: 2, unbroken: true },
        { label: "750 prose", text: prose750, expectedMinTakes: 2, unbroken: false },
        { label: "750 unbroken", text: unbroken750, expectedMinTakes: 2, unbroken: true },
        { label: "1000 prose", text: prose1000, expectedMinTakes: 2, unbroken: false },
        { label: "1000 unbroken ASCII", text: unbrokenAscii1000, expectedMinTakes: 2, unbroken: true },
        { label: "1000 unbroken BMP Unicode", text: unbrokenBmpUnicode1000, expectedMinTakes: 2, unbroken: true },
        { label: "1000 unbroken astral Unicode", text: unbrokenAstralUnicode1000, expectedMinTakes: 2, unbroken: true },
        { label: "1000 surrogate-boundary token", text: boundaryAstral1000, expectedMinTakes: 2, unbroken: true },
      ];

      const invalidCases = [
        { label: "1001 prose", text: prose1001 },
        { label: "1001 unbroken ASCII", text: unbrokenAscii1001 },
        { label: "1001 unbroken astral Unicode", text: unbrokenAstral1001 },
      ];

      // Check UI + API consistency in a real mounted VoiceoverGenerator component wired to POST /api/voiceover/generate
      const globalWithAct = globalThis as typeof globalThis & {
        IS_REACT_ACT_ENVIRONMENT?: boolean;
      };
      const prevActEnv = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const originalCreateObjectUrl = URL.createObjectURL;
      const originalRevokeObjectUrl = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn(() => "blob:http://localhost/b0017-test");
      URL.revokeObjectURL = vi.fn();

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (_input, init) => {
          resetLocalVoiceoverRateLimitsForTests();
          return POST(
            new Request("http://localhost:3000/api/voiceover/generate", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-forwarded-for": "198.51.100.77",
              },
              body: typeof init?.body === "string" ? init.body : "",
            })
          );
        });

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(React.createElement(VoiceoverGenerator));
        });

        const textarea = container.querySelector(
          "textarea"
        ) as HTMLTextAreaElement | null;
        const generateBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) =>
          b.textContent?.includes("Generate voiceover")
        ) as HTMLButtonElement | undefined;
        expect(textarea).not.toBeNull();
        expect(generateBtn).toBeDefined();

        const nativeSetter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        )?.set;

        for (const tc of validCases) {
          const apiValidation = validateVoiceoverGeneratePayload({
            text: tc.text,
            voiceId: "Clara",
            tone: "Natural",
          });
          expect(apiValidation.ok, tc.label).toBe(true);
          if (apiValidation.ok) {
            expect(apiValidation.data.takes.length).toBeGreaterThanOrEqual(
              tc.expectedMinTakes
            );
            for (const take of apiValidation.data.takes) {
              expect(take.characterCount).toBeLessThanOrEqual(500);
              expect(loneSurrogatePattern.test(take.text)).toBe(false);
            }
            if (tc.unbroken) {
              expect(
                apiValidation.data.takes.map((t) => t.text).join("")
              ).toBe(tc.text);
            }
          }

          await act(async () => {
            nativeSetter?.call(textarea, tc.text);
            textarea?.dispatchEvent(new Event("input", { bubbles: true }));
          });

          // UI enables Generate with no validation error
          expect(generateBtn?.disabled, `${tc.label} UI enabled`).toBe(false);
          expect(container.querySelector('[role="alert"]')).toBeNull();

          // End-to-end UI -> API roundtrip succeeds without 400 rejection
          await act(async () => {
            generateBtn?.click();
          });
          expect(
            container.querySelector('[role="alert"]'),
            `${tc.label} API roundtrip`
          ).toBeNull();
        }

        for (const bad of invalidCases) {
          const apiValidation = validateVoiceoverGeneratePayload({
            text: bad.text,
            voiceId: "Clara",
            tone: "Natural",
          });
          expect(apiValidation.ok, bad.label).toBe(false);
          if (apiValidation.ok === false) {
            expect(apiValidation.httpStatus).toBe(400);
            expect(apiValidation.error.code).toBe("SCRIPT_TOO_LONG");
          }

          await act(async () => {
            nativeSetter?.call(textarea, bad.text);
            textarea?.dispatchEvent(new Event("input", { bubbles: true }));
          });

          // UI disables Generate and shows 1,000-character limit error consistently
          expect(generateBtn?.disabled, `${bad.label} UI disabled`).toBe(true);
          expect(
            container.querySelector('[role="alert"]')?.textContent
          ).toContain("Script exceeds the 1,000-character limit.");
        }

        expect(fetchSpy).toHaveBeenCalledTimes(validCases.length);
      } finally {
        await act(async () => {
          root.unmount();
        });
        container.remove();
        URL.createObjectURL = originalCreateObjectUrl;
        URL.revokeObjectURL = originalRevokeObjectUrl;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      }
    });

    it("B0017-4: retains the 4 discrete client-side playback presets (0.75x, 1.0x/1x, 1.25x, 1.5x) without a range slider and enforces server synthesisSpeed rejection", async () => {
      const globalWithAct = globalThis as typeof globalThis & {
        IS_REACT_ACT_ENVIRONMENT?: boolean;
      };
      const prevActEnv = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const originalCreateObjectUrl = URL.createObjectURL;
      const originalRevokeObjectUrl = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn(() => "blob:http://localhost/b0017-speed");
      URL.revokeObjectURL = vi.fn();

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (_input, init) =>
          POST(
            new Request("http://localhost:3000/api/voiceover/generate", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-forwarded-for": "198.51.100.88",
              },
              body: typeof init?.body === "string" ? init.body : "",
            })
          )
        );

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      try {
        expect(
          VOICEOVER_STUDIO_CONFIG.speakingSpeed.playbackSpeed.options
        ).toEqual([0.75, 1, 1.25, 1.5]);

        await act(async () => {
          root.render(React.createElement(VoiceoverGenerator));
        });

        const generateBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent?.includes("Generate voiceover"));
        await act(async () => {
          generateBtn?.click();
        });

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(container.querySelector('input[type="range"]')).toBeNull();

        const audioEl = container.querySelector(
          "audio"
        ) as HTMLAudioElement | null;
        expect(audioEl).not.toBeNull();

        const expectedPresets = [
          { label: "0.75x", rate: 0.75 },
          { label: "1x", rate: 1 },
          { label: "1.25x", rate: 1.25 },
          { label: "1.5x", rate: 1.5 },
        ];

        for (const preset of expectedPresets) {
          const btn = Array.from(container.querySelectorAll("button")).find(
            (b) => b.textContent?.trim() === preset.label
          );
          expect(btn, `Preset button ${preset.label}`).toBeDefined();
          await act(async () => {
            btn?.click();
          });
          expect(btn?.getAttribute("aria-pressed")).toBe("true");
          expect(audioEl?.playbackRate).toBe(preset.rate);
        }

        // Switching across all 4 playback presets triggers zero synthesis requests
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        // Backend continues rejecting synthesisSpeed with HTTP 422
        const speedRejected = validateVoiceoverGeneratePayload({
          text: "Playback speed contract check.",
          voiceId: "Clara",
          tone: "Natural",
          synthesisSpeed: 1.25,
        });
        expect(speedRejected.ok).toBe(false);
        if (speedRejected.ok === false) {
          expect(speedRejected.httpStatus).toBe(422);
          expect(speedRejected.error.code).toBe("UNSUPPORTED_SYNTHESIS_SPEED");
        }
      } finally {
        await act(async () => {
          root.unmount();
        });
        container.remove();
        URL.createObjectURL = originalCreateObjectUrl;
        URL.revokeObjectURL = originalRevokeObjectUrl;
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      }
    });

    it("B0017-5: enforces toolFaqs['voiceover-generator'] as the single authoritative FAQ source across ToolFaqSection, VOICEOVER_STUDIO_CONFIG, and FAQPage JSON-LD", async () => {
      const canonicalFaqs = toolFaqs["voiceover-generator"];
      expect(canonicalFaqs).toBeDefined();
      expect(VOICEOVER_FAQ_ITEMS).toBe(canonicalFaqs);
      expect(VOICEOVER_STUDIO_CONFIG.faqItems).toBe(canonicalFaqs);

      const voiceoverTool = tools.find((t) => t.slug === "voiceover-generator")!;
      const seo = getToolSeo("voiceover-generator");

      const globalWithAct = globalThis as typeof globalThis & {
        IS_REACT_ACT_ENVIRONMENT?: boolean;
      };
      const prevActEnv = globalWithAct.IS_REACT_ACT_ENVIRONMENT;
      globalWithAct.IS_REACT_ACT_ENVIRONMENT = true;

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      const originalFirstAnswer = canonicalFaqs![0]!.a;
      try {
        const sentinelAnswer = `${originalFirstAnswer} [B0017-5 single-source propagation check]`;
        canonicalFaqs![0]!.a = sentinelAnswer;

        expect(VOICEOVER_STUDIO_CONFIG.faqItems[0]?.a).toBe(sentinelAnswer);

        await act(async () => {
          root.render(
            React.createElement(ToolFaqSection, {
              slug: "voiceover-generator",
              toolName: voiceoverTool.name,
            })
          );
        });

        // Expand the first accordion item and verify live propagation to rendered UI
        const firstQuestionBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => b.textContent?.includes(canonicalFaqs![0]!.q));
        expect(firstQuestionBtn).toBeDefined();
        await act(async () => {
          firstQuestionBtn?.click();
        });
        expect(container.textContent).toContain(
          "[B0017-5 single-source propagation check]"
        );

        // Expand all 10 questions and confirm the privacy FAQ renders from the same source
        const showAllBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) =>
          b.textContent?.includes(`Show all ${canonicalFaqs!.length} questions`)
        );
        expect(showAllBtn).toBeDefined();
        await act(async () => {
          showAllBtn?.click();
        });
        const privacyBtn = Array.from(
          container.querySelectorAll("button")
        ).find((b) => /script text stored or shared/i.test(b.textContent ?? ""));
        expect(privacyBtn).toBeDefined();
        await act(async () => {
          privacyBtn?.click();
        });
        expect(container.textContent).toContain(
          "salted IP hash rate-limit counters"
        );

        const jsonLd = buildToolJsonLd(
          voiceoverTool,
          seo,
          toolFaqs["voiceover-generator"] ?? []
        ) as {
          "@graph": Array<{
            "@type": string;
            mainEntity?: Array<{
              name: string;
              acceptedAnswer: { text: string };
            }>;
          }>;
        };
        const faqNode = jsonLd["@graph"].find(
          (node) => node["@type"] === "FAQPage"
        );
        expect(faqNode?.mainEntity).toHaveLength(canonicalFaqs!.length);
        expect(faqNode?.mainEntity?.[0]?.acceptedAnswer.text).toBe(
          sentinelAnswer
        );
      } finally {
        canonicalFaqs![0]!.a = originalFirstAnswer;
        await act(async () => {
          root.unmount();
        });
        container.remove();
        globalWithAct.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      }
    });
  });

  describe("11. Gemini Speech Generation Provider Integration & Audio Normalization", () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
      process.env["VOICEOVER_PROVIDER"] = "gemini";
      process.env["GEMINI_API_KEY"] = "test-gemini-key";
      resetLocalVoiceoverRateLimitsForTests();
    });

    afterEach(() => {
      process.env = { ...originalEnv };
      resetLocalVoiceoverRateLimitsForTests();
      vi.restoreAllMocks();
    });

    it("synthesizes speech via official Gemini generateContent TTS endpoint, maps all 6 voices and 4 tones, and outputs 24 kHz mono WAV", async () => {
      const {
        DEFAULT_GEMINI_TTS_MODEL,
        GEMINI_VOICE_NAME_MAP,
        resolveGeminiVoiceName,
      } = await import("@/lib/voiceover/providers/gemini.server");

      expect(resolveGeminiVoiceName("Clara")).toBe("Kore");
      expect(resolveGeminiVoiceName("Mason")).toBe("Puck");
      expect(resolveGeminiVoiceName("Graham")).toBe("Charon");
      expect(resolveGeminiVoiceName("Hannah")).toBe("Aoede");
      expect(resolveGeminiVoiceName("Grant")).toBe("Fenrir");
      expect(resolveGeminiVoiceName("Natalie")).toBe("Leda");
      expect(Object.values(GEMINI_VOICE_NAME_MAP)).toContain("Kore");

      const pcmWav48kStereo = makeSineWav({
        sampleRate: 48000,
        channels: 2,
        bitDepth: 16,
        durationSec: 0.1,
      });

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (_url, init) => {
          const headers = init?.headers as Record<string, string>;
          expect(headers["x-goog-api-key"]).toBe("test-gemini-key");
          const body = JSON.parse(String(init?.body)) as {
            contents: Array<{ parts: Array<{ text: string }> }>;
            generationConfig: {
              responseModalities: string[];
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: string } } };
            };
          };
          expect(body.generationConfig.responseModalities).toEqual(["AUDIO"]);
          expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Puck");
          expect(body.contents[0]?.parts[0]?.text).toContain("Say enthusiastically");

          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        inlineData: {
                          mimeType: "audio/wav",
                          data: encodeBytesToBase64(pcmWav48kStereo),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        });

      const result = await processVoiceoverGenerateRequest({
        text: "Hello from Gemini TTS.",
        voiceId: "Mason",
        tone: "Energetic",
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
        `/models/${DEFAULT_GEMINI_TTS_MODEL}:generateContent`,
      );
      expect(result.httpStatus).toBe(200);
      expect(result.body.ok).toBe(true);
      if (result.body.ok) {
        expect(result.body.providerId).toBe("gemini");
        expect(result.body.isMockResponse).toBe(false);
        expect(result.body.sampleRate).toBe(24000);
        expect(result.body.channels).toBe(1);
        expect(result.body.bitDepth).toBe(16);
        const decoded = validateAndDecodeBase64Audio(result.body.audio);
        expect(decoded.ok).toBe(true);
        if (decoded.ok) {
          const parsed = parseAndValidateWavBuffer(decoded.bytes);
          expect(parsed.ok).toBe(true);
          if (parsed.ok) {
            expect(parsed.metadata.sampleRate).toBe(24000);
            expect(parsed.metadata.channels).toBe(1);
          }
        }
      }
    });

    it("handles missing API key, invalid API key (401), rate limit (429), timeout, malformed JSON, empty audio, and truncated PCM", async () => {
      delete process.env["GEMINI_API_KEY"];
      delete process.env["GOOGLE_GENERATIVE_AI_API_KEY"];
      const missingKeyRes = await processVoiceoverGenerateRequest({
        text: "Missing key test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(missingKeyRes.httpStatus).toBe(503);

      process.env["GEMINI_API_KEY"] = "bad-key";
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response("Unauthorized", { status: 401 }),
      );
      const badKeyRes = await processVoiceoverGenerateRequest({
        text: "Invalid key test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(badKeyRes.httpStatus).toBe(502);

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response("Rate limit", { status: 429, headers: { "Retry-After": "12" } }),
      );
      const rateLimitRes = await processVoiceoverGenerateRequest({
        text: "Rate limit test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(rateLimitRes.httpStatus).toBe(429);
      if (!rateLimitRes.body.ok) {
        expect(rateLimitRes.body.error.retryAfterSeconds).toBe(12);
      }

      vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
        new DOMException("Aborted", "AbortError"),
      );
      const timeoutRes = await processVoiceoverGenerateRequest({
        text: "Timeout test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(timeoutRes.httpStatus).toBe(504);

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response("{bad-json", { status: 200 }),
      );
      const malformedRes = await processVoiceoverGenerateRequest({
        text: "Malformed JSON test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(malformedRes.httpStatus).toBe(502);

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ candidates: [{ content: { parts: [] } }] }), {
          status: 200,
        }),
      );
      const emptyAudioRes = await processVoiceoverGenerateRequest({
        text: "Empty audio test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(emptyAudioRes.httpStatus).toBe(502);

      // Odd-byte truncated 16-bit PCM must be rejected
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: "audio/L16;codec=pcm;rate=24000",
                        data: encodeBytesToBase64(new Uint8Array([1, 2, 3])),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
      const truncatedRes = await processVoiceoverGenerateRequest({
        text: "Truncated PCM test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(truncatedRes.httpStatus).toBe(502);
    });

    it("stitches multi-chunk Gemini TTS takes into one continuous 24 kHz mono WAV", async () => {
      const pcm24k = new Uint8Array(4800); // 0.1s @ 24kHz 16-bit mono
      vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: "audio/L16;codec=pcm;rate=24000",
                        data: encodeBytesToBase64(pcm24k),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );

      const longScript = "Gemini multi-take narration sentence. ".repeat(20); // ~760 chars -> 2 takes
      const res = await processVoiceoverGenerateRequest({
        text: longScript,
        voiceId: "Natalie",
        tone: "Calm",
      });

      expect(res.httpStatus).toBe(200);
      expect(res.body.ok).toBe(true);
      if (res.body.ok) {
        expect(res.body.takeCount).toBe(2);
        expect(res.body.receipt.pcmByteLength).toBe(9600);
      }
    });

    it("parses audio from non-first response parts and rejects raw PCM missing rate= or unsupported MIME", async () => {
      const pcm24k = new Uint8Array(2400);
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: "Transcript preamble" },
                    {
                      inlineData: {
                        mimeType: "audio/L16;codec=pcm;rate=24000",
                        data: encodeBytesToBase64(pcm24k),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
      const secondPartRes = await processVoiceoverGenerateRequest({
        text: "Second part audio test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(secondPartRes.httpStatus).toBe(200);

      // Missing rate= on raw PCM must be rejected
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: "audio/pcm",
                        data: encodeBytesToBase64(pcm24k),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
      const missingRateRes = await processVoiceoverGenerateRequest({
        text: "Missing rate test.",
        voiceId: "Clara",
        tone: "Natural",
      });
      expect(missingRateRes.httpStatus).toBe(502);
    });

    it("propagates parent AbortSignal, aborts between chunks without partial audio, enforces total deadline, and releases concurrency slots", async () => {
      const { GeminiVoiceoverGatewayAdapter } = await import(
        "@/lib/voiceover/providers/gemini.server"
      );

      // 1. Pre-aborted signal
      const preAborted = new AbortController();
      preAborted.abort();
      const preRes = await processVoiceoverGenerateRequest(
        { text: "Aborted before start.", voiceId: "Clara", tone: "Natural" },
        { signal: preAborted.signal },
      );
      expect(preRes.httpStatus).toBe(499);
      expect(preRes.body.ok).toBe(false);

      // 2. Abort between chunks -> 2nd chunk never called, no partial audio returned
      const betweenController = new AbortController();
      const pcm24k = new Uint8Array(2400);
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementationOnce(async () => {
          betweenController.abort();
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        inlineData: {
                          mimeType: "audio/L16;codec=pcm;rate=24000",
                          data: encodeBytesToBase64(pcm24k),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        });
      const multiScript = "Abort between chunks sentence. ".repeat(20);
      const betweenRes = await processVoiceoverGenerateRequest(
        { text: multiScript, voiceId: "Clara", tone: "Natural" },
        { signal: betweenController.signal },
      );
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(betweenRes.httpStatus).toBe(499);
      expect(betweenRes.body.ok).toBe(false);

      // 3. Total request deadline enforcement
      const expiredAdapter = new GeminiVoiceoverGatewayAdapter({
        apiKey: "test-gemini-key",
        requestTimeoutMs: -1,
      });
      const deadlineRes = await processVoiceoverGenerateRequest(
        { text: "Deadline check.", voiceId: "Clara", tone: "Natural" },
        { adapter: expiredAdapter },
      );
      expect(deadlineRes.httpStatus).toBe(504);

      // 4. Concurrency slot cleanup on failed Gemini request
      const beforeSlots = getActiveVoiceoverJobCount();
      const slot = acquireVoiceoverConcurrencySlot();
      expect(slot.acquired).toBe(true);
      try {
        vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("Network down"));
        await processVoiceoverGenerateRequest({
          text: "Concurrency cleanup test.",
          voiceId: "Clara",
          tone: "Natural",
        });
      } finally {
        if (slot.acquired) slot.release();
      }
      expect(getActiveVoiceoverJobCount()).toBe(beforeSlots);
    });
  });
});
