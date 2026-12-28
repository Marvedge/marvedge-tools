import { toolFaqs } from "../tool-faqs";
import type {
  CanonicalToneId,
  CanonicalVoiceId,
  OutputFormatOption,
  TonePresetOption,
  VoiceoverFaqItem,
  VoiceoverProviderId,
  VoiceoverStudioConfig,
  VoiceProfile,
} from "./types";

export const DEFAULT_VOICEOVER_PROVIDER: VoiceoverProviderId = "piper";

/**
 * Explicit public release gate for Voiceover Generator.
 * Fails closed (`false`) by default until `ENABLE_PUBLIC_VOICEOVER=true` is explicitly set.
 */
export function isPublicVoiceoverEnabled(): boolean {
  return process.env["ENABLE_PUBLIC_VOICEOVER"]?.trim().toLowerCase() === "true";
}

export const SCRIPT_MAX_CHARACTER_LIMIT = 1000;
export const SCRIPT_TAKE_TARGET_CHARACTERS = 500;
export const SERVER_PAYLOAD_SAFETY_LIMIT = 20000;

export const WAV_SAMPLE_RATE_HZ = 24000 as const;
export const WAV_CHANNELS = 1 as const;
export const WAV_BIT_DEPTH = 16 as const;
export const WAV_HEADER_BYTE_LENGTH = 44 as const;
export const MAX_GENERATED_AUDIO_BYTES = 16 * 1024 * 1024; // 16 MB safety ceiling

export const CANONICAL_VOICE_IDS: readonly CanonicalVoiceId[] = [
  "Clara",
  "Mason",
  "Graham",
  "Hannah",
  "Grant",
  "Natalie",
] as const;

export const CANONICAL_TONE_IDS: readonly CanonicalToneId[] = [
  "Natural",
  "Energetic",
  "Calm",
  "Dramatic",
] as const;

export const VOICEOVER_VOICE_PROFILES: VoiceProfile[] = [
  {
    id: "Clara",
    canonicalProviderVoiceId: "Clara",
    name: "Clara",
    gender: "Female",
    genderVerified: true,
    tagline: "Firm & clear",
    description:
      "Clear, grounded narration suited for product walkthroughs, B2B onboarding tours, and technical documentation.",
    characteristics: "US English female; firm, clear, steady narration",
    language: "English",
    localeCode: "en",
    accent: "US English",
    accentVerified: false,
    isMockContractProfile: false,
  },
  {
    id: "Mason",
    canonicalProviderVoiceId: "Mason",
    name: "Mason",
    gender: "Awaiting human confirmation",
    genderVerified: false,
    tagline: "Bright & engaging",
    description:
      "Clean, approachable delivery tailored for product launch trailers, feature highlights, and quick explainers.",
    characteristics:
      "US English · Gender: Awaiting human confirmation; balanced, approachable, engaging",
    language: "English",
    localeCode: "en",
    accent: "US English",
    accentVerified: false,
    isMockContractProfile: false,
  },
  {
    id: "Graham",
    canonicalProviderVoiceId: "Graham",
    name: "Graham",
    gender: "Male",
    genderVerified: true,
    tagline: "Informative",
    description:
      "Steady, instructional cadence ideal for step-by-step tutorials, training modules, and deep-dive guides.",
    characteristics: "US English male; measured, informative, instructional",
    language: "English",
    localeCode: "en",
    accent: "US English",
    accentVerified: false,
    isMockContractProfile: false,
  },
  {
    id: "Hannah",
    canonicalProviderVoiceId: "Hannah",
    name: "Hannah",
    gender: "Female",
    genderVerified: true,
    tagline: "Warm & natural",
    description:
      "Conversational, approachable delivery for creator introductions, community updates, and storytelling.",
    characteristics: "US English female; natural, conversational, warm",
    language: "English",
    localeCode: "en",
    accent: "US English",
    accentVerified: false,
    isMockContractProfile: false,
  },
  {
    id: "Grant",
    canonicalProviderVoiceId: "Grant",
    name: "Grant",
    gender: "Awaiting human confirmation",
    genderVerified: false,
    tagline: "Crisp & resonant",
    description:
      "Confident, resonant vocal presence built for promotional hooks, product announcements, and teasers.",
    characteristics:
      "US English · Gender: Awaiting human confirmation; assertive, resonant, crisp",
    language: "English",
    localeCode: "en",
    accent: "US English",
    accentVerified: false,
    isMockContractProfile: false,
  },
  {
    id: "Natalie",
    canonicalProviderVoiceId: "Natalie",
    name: "Natalie",
    gender: "Awaiting human confirmation",
    genderVerified: false,
    tagline: "Articulate & clear",
    description:
      "Fresh, articulate delivery designed for modern app demos, interactive tours, and concise social clips.",
    characteristics:
      "US English · Gender: Awaiting human confirmation; articulate, clear, expressive",
    language: "English",
    localeCode: "en",
    accent: "US English",
    accentVerified: false,
    isMockContractProfile: false,
  },
];

// Exported alias for backwards compatibility with mock gateway tests
export const MOCK_GATEWAY_VOICE_PROFILES: VoiceProfile[] =
  VOICEOVER_VOICE_PROFILES;

export const VOICEOVER_TONE_PRESETS: TonePresetOption[] = [
  {
    id: "Natural",
    label: "Natural",
    description: "Balanced, conversational pacing with clear everyday inflection.",
    deliveryInstruction: "Say naturally in a clear, conversational tone",
    mapsToProviderParameter: true,
  },
  {
    id: "Energetic",
    label: "Energetic",
    description: "Upbeat, enthusiastic delivery for launches and engaging hooks.",
    deliveryInstruction: "Say enthusiastically with an upbeat, energetic tone",
    mapsToProviderParameter: true,
  },
  {
    id: "Calm",
    label: "Calm",
    description: "Composed, steady cadence for tutorials and guided walkthroughs.",
    deliveryInstruction: "Say calmly with a steady, reassuring pace",
    mapsToProviderParameter: true,
  },
  {
    id: "Dramatic",
    label: "Dramatic",
    description: "Expressive, deliberate emphasis for narrative hooks and trailers.",
    deliveryInstruction: "Say dramatically with expressive, cinematic emphasis",
    mapsToProviderParameter: true,
  },
];

export const VOICEOVER_OUTPUT_FORMATS: OutputFormatOption[] = [
  {
    id: "wav",
    label: "WAV (24 kHz · 16-bit Mono PCM)",
    mimeType: "audio/wav",
    fileExtension: ".wav",
    sampleRateHz: WAV_SAMPLE_RATE_HZ,
    bitDepth: WAV_BIT_DEPTH,
    channels: WAV_CHANNELS,
    containerDescription:
      "Uncompressed 24,000 Hz, 16-bit, mono Linear PCM WAV container with verified RIFF header.",
    transcodingVerified: true,
  },
];

export const VOICEOVER_FAQ_ITEMS: readonly VoiceoverFaqItem[] =
  toolFaqs["voiceover-generator"] ?? [];

export const VOICEOVER_STUDIO_CONFIG: VoiceoverStudioConfig = {
  brandName: "Marvedge",
  productSuiteLabel: "AI Audio Studio",
  workspaceStatusLabel: "Internal / Staging Preview · Verified Piper Sidecar",
  workspaceStatusDetail:
    "Server-side /api/voiceover/generate gateway enforces verified speech synthesis specifications (6 voices, 4 tones, 1,000-char limit with ~500-char multi-take WAV stitching at 24 kHz 16-bit mono PCM). Internal/staging only pending legal approval.",
  breadcrumbs: [
    { id: "ai-tool", label: "AI tool" },
    { id: "voiceover-generator", label: "AI Voiceover Generator", isCurrent: true },
  ],
  navigationItems: [
    {
      id: "voiceover",
      label: "Voiceover Generator",
      status: "active",
      badgeText: "Active",
      description: "Script drafting, multi-take generation, and WAV export",
      icon: "waveform",
    },
    {
      id: "subtitle-generator",
      label: "Subtitle Generator",
      status: "coming_soon",
      badgeText: "AI Suite",
      description: "Speech-to-text SRT and WebVTT caption alignment",
      icon: "book",
    },
    {
      id: "demo-script-generator",
      label: "Demo Script Generator",
      status: "coming_soon",
      badgeText: "AI Suite",
      description: "Structured 3-act product walkthrough scripts",
      icon: "folder",
    },
    {
      id: "mp4-to-gif",
      label: "MP4 to GIF",
      status: "coming_soon",
      badgeText: "Utility",
      description: "Convert video clips into clean looping GIFs",
      icon: "sliders",
    },
  ],
  profile: {
    organizationName: "Marvedge Tools",
    workspaceName: "Voiceover Studio",
    environmentLabel: "English-First MVP",
    statusLabel: "Internal / Staging Only",
    avatarInitials: "MV",
  },
  introduction: {
    eyebrow: "AI STUDIO · SPEECH GENERATION (INTERNAL / STAGING)",
    heading: "AI Voiceover Generator",
    supportingText:
      "Convert plain-text narration scripts up to 1,000 characters into 24 kHz 16-bit mono WAV voiceovers across six verified Marvedge voices (Clara, Mason, Graham, Hannah, Grant, and Natalie) and four delivery tones, with automatic ~500-character multi-take stitching.",
    meterLabel: "Release Status",
    meterStatus: "Internal / Staging Only",
  },
  scriptEditor: {
    label: "Narration Script",
    sampleScript:
      "Welcome to Marvedge Voiceover Studio. This walkthrough demonstrates how plain-text product scripts up to 1,000 characters are converted into clean AI narration and stitched into one continuous WAV file.",
    placeholder:
      "Write or paste your plain-text English narration script here (up to 1,000 characters). HTML and SSML tags are not supported...",
    helperText:
      "Plain text only (English-first MVP). HTML markup and SSML tags are automatically rejected. Scripts over 500 characters (up to 1,000 total) are split on word boundaries and stitched seamlessly.",
    limitNote:
      "1,000 characters maximum · ~500 characters per take · Automatic multi-take generation & WAV stitching.",
    minCharacterLength: 1,
    maxCharacterLimit: SCRIPT_MAX_CHARACTER_LIMIT,
    takeTargetCharacterLength: SCRIPT_TAKE_TARGET_CHARACTERS,
    maxTakesPerScript: 2,
    serverPayloadSafetyLimit: SERVER_PAYLOAD_SAFETY_LIMIT,
    legacyConflictNote:
      "Verified Voiceover spec: 1,000-character max script split into ~500-character word-safe takes and stitched into 24,000 Hz 16-bit mono PCM WAV output.",
  },
  voiceCatalogue: {
    isConfigured: true,
    voices: VOICEOVER_VOICE_PROFILES,
    mockGatewayVoices: VOICEOVER_VOICE_PROFILES,
    pendingNotice: {
      statusLabel: "6 Verified Voices (Internal / Staging Only)",
      title: "Verified Marvedge Voice Catalogue",
      reason:
        "All six verified English voice profiles (Clara, Mason, Graham, Hannah, Grant, Natalie) have inspected training chains and preserved MODEL_CARD provenance; internal/staging only pending legal review.",
      pendingConfirmationFrom: "Provenance verified against Piper COMMERCIAL_USE.md; legal sign-off pending",
    },
    expectedMetadataFields: [
      {
        id: "profile",
        label: "Canonical Voice ID",
        detail: "Marvedge voice identifier (Clara, Mason, Graham, Hannah, Grant, Natalie)",
      },
      {
        id: "tagline",
        label: "Vocal Character",
        detail:
          "Concise delivery profile and cadence (Clara, Graham, and Hannah confirmed from MODEL_CARDs; Mason, Grant, and Natalie gender awaiting human confirmation)",
      },
      {
        id: "description",
        label: "Recommended Use Case",
        detail: "Guidance for walkthroughs, tutorials, explainers, and product demos",
      },
    ],
  },
  languageAccent: {
    isConfigured: false,
    languages: [],
    pendingNotice: {
      statusLabel: "English-First MVP · No Accent Filters",
      title: "Plain-text English-first MVP without regional accent filters",
      reason:
        "Regional accent overrides and locale filters are intentionally excluded from the MVP. All six canonical voices operate with their native English delivery profile.",
      pendingConfirmationFrom: "Verified MVP constraint — accent filters excluded",
    },
  },
  tonePresets: {
    isConfigured: true,
    supportsSynthesisInjection: true,
    defaultToneId: "Natural",
    presets: VOICEOVER_TONE_PRESETS,
    pendingNotice: {
      statusLabel: "4 Delivery Tones Active",
      title: "Configuration-driven delivery tone instructions",
      reason:
        "Select Natural, Energetic, Calm, or Dramatic to apply prompt-level delivery instructions to each synthesized take.",
      pendingConfirmationFrom: "Verified MVP tone presets",
    },
  },
  speakingSpeed: {
    isConfigured: false,
    min: null,
    max: null,
    step: null,
    defaultValue: null,
    unitLabel: "Client Playback Control Only",
    pendingNotice: {
      statusLabel: "Client Playback Only",
      title: "Playback speed adjusts local browser audio playback only",
      reason:
        "Playback speed is a client-side HTML5 audio player control (0.75x to 1.5x) and is never transmitted as a synthesis parameter or used to alter the generated voice.",
      pendingConfirmationFrom: "Verified MVP playback speed constraint",
    },
    playbackSpeed: {
      options: [0.75, 1, 1.25, 1.5],
      defaultRate: 1,
      unitLabel: "Playback Speed",
      description:
        "Client-side playback control only. Adjusts the HTML5 audio player rate in your browser without altering speech synthesis.",
    },
  },
  outputFormat: {
    isConfigured: true,
    transcodingVerified: true,
    defaultFormatId: "wav",
    formats: VOICEOVER_OUTPUT_FORMATS,
    pendingNotice: {
      statusLabel: "WAV Only (24 kHz · 16-bit Mono)",
      title: "Verified 24,000 Hz 16-bit Mono PCM WAV Output",
      reason:
        "Generates a valid RIFF/WAVE container with 24,000 Hz sample rate, 16-bit signed integer PCM, and 1 channel (mono). Multi-take PCM chunks have individual headers stripped before stitching.",
      pendingConfirmationFrom: "Verified MVP WAV output specification",
    },
  },
  gateway: {
    endpoint: "/api/voiceover/generate",
    mode: "provider_gateway",
    implementationStatus: "Provider-integrated",
    providerConfirmed: true,
    providerName: "Marvedge Isolated Piper CPU Sidecar (Internal / Staging)",
    referenceDocUrl: "https://github.com/OHF-Voice/piper1-gpl",
    processingLocation: "server_side_api_gateway",
    defaultTimeoutMs: 25000,
    maxGeneratedAudioBytes: MAX_GENERATED_AUDIO_BYTES,
    privacyDisclosure:
      "Your script text is transmitted over HTTPS to /api/voiceover/generate for transient synthesis by the configured speech provider (internal Piper CPU worker by default, or Google's Gemini Speech API when VOICEOVER_PROVIDER=gemini) with Cache-Control: no-store. Marvedge does not store script text or WAV audio in application databases (PostgreSQL records only salted IP rate-limit counters).",
    aiGeneratedDisclosure:
      "AI-Generated Audio Disclosure: All voiceover audio produced and downloaded in this studio is synthetically generated by AI (internal/staging use pending legal sign-off).",
    mockContractDisclosure:
      "The server-side gateway adapter follows the shared contract ({ text, voiceId, tone } -> { audio, mimeType, sampleRate }) and normalizes all takes to 24,000 Hz 16-bit mono PCM WAV.",
  },
  faqItems: VOICEOVER_FAQ_ITEMS,
  initialAudioPreview: {
    status: "idle",
    audioUrl: null,
    durationDisplay: "--:--",
    elapsedDisplay: "00:00",
    statusHeading: "Ready to generate",
    statusMessage:
      "Choose a voice (Clara, Mason, Graham, Hannah, Grant, or Natalie) and tone (Natural, Energetic, Calm, or Dramatic), then click Generate Voiceover to synthesize 24 kHz 16-bit mono WAV audio.",
  },
  waveformReferenceBars: [
    22, 34, 28, 48, 64, 52, 38, 72, 84, 60, 44, 30, 54, 78, 92, 68, 46, 36, 58,
    74, 62, 40, 26, 48, 70, 86, 76, 54, 38, 64, 80, 58, 42, 30, 50, 66, 48, 34,
    24, 38, 52, 44, 28, 20,
  ],
};
