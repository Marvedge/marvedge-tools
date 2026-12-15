export type NavigationItemStatus = "active" | "coming_soon";

export interface WorkspaceNavItem {
  id: string;
  label: string;
  status: NavigationItemStatus;
  badgeText?: string;
  description: string;
  icon: "waveform" | "folder" | "sliders" | "book";
}

export interface BreadcrumbItem {
  id: string;
  label: string;
  isCurrent?: boolean;
}

export interface WorkspaceProfile {
  organizationName: string;
  workspaceName: string;
  environmentLabel: string;
  statusLabel: string;
  avatarInitials: string;
}

export interface ProviderPendingNotice {
  statusLabel: string;
  title: string;
  reason: string;
  pendingConfirmationFrom: string;
}

export type CanonicalVoiceId =
  | "Clara"
  | "Mason"
  | "Graham"
  | "Hannah"
  | "Grant"
  | "Natalie";

export type CanonicalToneId = "Natural" | "Energetic" | "Calm" | "Dramatic";

export type VoiceoverProviderId = "piper" | "mock" | "kokoro" | "gemini";

export type VoiceGenderStatus = "Female" | "Male" | "Awaiting human confirmation";

export interface VoiceProfile {
  id: CanonicalVoiceId;
  canonicalProviderVoiceId: CanonicalVoiceId;
  name: CanonicalVoiceId;
  gender: VoiceGenderStatus;
  genderVerified: boolean;
  tagline: string;
  description: string;
  characteristics: string;
  language: string;
  localeCode: string;
  accent?: string;
  accentVerified: boolean;
  isMockContractProfile: boolean;
}

export interface VoiceFieldSchema {
  id: string;
  label: string;
  detail: string;
}

export interface VoiceCatalogueConfig {
  isConfigured: boolean;
  voices: VoiceProfile[];
  mockGatewayVoices: VoiceProfile[];
  pendingNotice: ProviderPendingNotice;
  expectedMetadataFields: VoiceFieldSchema[];
}

export interface LanguageAccentOption {
  id: string;
  language: string;
  accent: string;
  localeCode: string;
  isVerifiedProviderSupport: boolean;
}

export interface LanguageAccentConfig {
  isConfigured: boolean;
  languages: LanguageAccentOption[];
  pendingNotice: ProviderPendingNotice;
}

export interface TonePresetOption {
  id: CanonicalToneId;
  label: CanonicalToneId;
  description: string;
  deliveryInstruction: string;
  mapsToProviderParameter: boolean;
}

export interface TonePresetConfig {
  isConfigured: boolean;
  supportsSynthesisInjection: boolean;
  defaultToneId: CanonicalToneId;
  presets: TonePresetOption[];
  pendingNotice: ProviderPendingNotice;
}

export interface PlaybackSpeedConfig {
  options: number[];
  defaultRate: number;
  unitLabel: string;
  description: string;
}

export interface SpeakingSpeedConfig {
  isConfigured: boolean;
  min: number | null;
  max: number | null;
  step: number | null;
  defaultValue: number | null;
  unitLabel: string;
  pendingNotice: ProviderPendingNotice;
  playbackSpeed: PlaybackSpeedConfig;
}

export interface OutputFormatOption {
  id: "wav";
  label: string;
  mimeType: "audio/wav";
  fileExtension: ".wav";
  sampleRateHz: 24000;
  bitDepth: 16;
  channels: 1;
  containerDescription: string;
  transcodingVerified: boolean;
}

export interface OutputFormatConfig {
  isConfigured: boolean;
  transcodingVerified: boolean;
  defaultFormatId: "wav";
  formats: OutputFormatOption[];
  pendingNotice: ProviderPendingNotice;
}

export type AudioPreviewStatus =
  | "idle"
  | "loading"
  | "mock_validated"
  | "ready"
  | "error"
  | "timeout";

export interface AudioPreviewState {
  status: AudioPreviewStatus;
  audioUrl: string | null;
  durationDisplay: string;
  elapsedDisplay: string;
  statusHeading: string;
  statusMessage: string;
}

export interface ScriptEditorConfig {
  label: string;
  sampleScript: string;
  placeholder: string;
  helperText: string;
  limitNote: string;
  minCharacterLength: number;
  maxCharacterLimit: number;
  takeTargetCharacterLength: number;
  maxTakesPerScript: number;
  serverPayloadSafetyLimit: number;
  legacyConflictNote: string;
}

export interface PageIntroductionConfig {
  eyebrow: string;
  heading: string;
  supportingText: string;
  meterLabel: string;
  meterStatus: string;
}

export type GatewayImplementationStatus =
  | "Mock implementation"
  | "Provider-integrated"
  | "End-to-end verified";

export interface GatewayIntegrationConfig {
  endpoint: string;
  mode: "mock_gateway" | "provider_gateway";
  implementationStatus: GatewayImplementationStatus;
  providerConfirmed: boolean;
  providerName: string;
  referenceDocUrl: string;
  processingLocation: "server_side_api_gateway";
  defaultTimeoutMs: number;
  maxGeneratedAudioBytes: number;
  privacyDisclosure: string;
  aiGeneratedDisclosure: string;
  mockContractDisclosure: string;
}

export type VoiceoverFaqCategory =
  | "character_limit"
  | "output_formats"
  | "speed_control"
  | "voices_and_accents"
  | "tone_presets"
  | "privacy_and_processing";

export type FaqResolutionStatus = "resolved_in_workspace";

export interface VoiceoverFaqItem {
  id: string;
  category: VoiceoverFaqCategory;
  question: string;
  answer: string;
  resolutionStatus: FaqResolutionStatus;
  statusBadgeLabel: string;
  sourceOfTruthKey: string;
}

export interface VoiceoverStudioConfig {
  brandName: string;
  productSuiteLabel: string;
  workspaceStatusLabel: string;
  workspaceStatusDetail: string;
  breadcrumbs: BreadcrumbItem[];
  navigationItems: WorkspaceNavItem[];
  profile: WorkspaceProfile;
  introduction: PageIntroductionConfig;
  scriptEditor: ScriptEditorConfig;
  voiceCatalogue: VoiceCatalogueConfig;
  languageAccent: LanguageAccentConfig;
  tonePresets: TonePresetConfig;
  speakingSpeed: SpeakingSpeedConfig;
  outputFormat: OutputFormatConfig;
  gateway: GatewayIntegrationConfig;
  faqItems: VoiceoverFaqItem[];
  initialAudioPreview: AudioPreviewState;
  waveformReferenceBars: number[];
}

export type GatewaySimulationMode =
  | "success"
  | "gateway_error"
  | "timeout"
  | "rate_limit"
  | "malformed_response"
  | "oversized_response"
  | "partial_take_failure";

/**
 * Proposed shared gateway contract with Anjana:
 * Request: { text: string; voiceId: string; tone: string }
 * Response: { audio: string; mimeType: string; sampleRate: number }
 *
 * Also accepts legacy `script` / `toneId` fields for backward compatibility.
 */
export interface VoiceoverGatewayContractRequest {
  text: string;
  voiceId: string;
  tone: string;
}

export interface VoiceoverGatewayContractResponse {
  audio: string;
  mimeType: string;
  sampleRate: number;
}

export interface VoiceoverGenerateRequest {
  text?: string;
  script: string;
  voiceId: string;
  tone?: string | null;
  toneId?: string | null;
  localeCode?: string | null;
  accent?: string | null;
  synthesisSpeed?: number | null;
  outputFormat?: string | null;
  simulationMode?: GatewaySimulationMode;
}

export type VoiceoverErrorCode =
  | "INVALID_JSON"
  | "INVALID_REQUEST"
  | "EMPTY_SCRIPT"
  | "SCRIPT_TOO_LONG"
  | "HTML_INPUT_REJECTED"
  | "SSML_INPUT_REJECTED"
  | "PAYLOAD_SAFETY_LIMIT_EXCEEDED"
  | "MISSING_VOICE_ID"
  | "UNSUPPORTED_VOICE"
  | "UNSUPPORTED_ACCENT"
  | "UNSUPPORTED_TONE"
  | "UNSUPPORTED_SYNTHESIS_SPEED"
  | "UNSUPPORTED_OUTPUT_FORMAT"
  | "INVALID_BASE64_AUDIO"
  | "INVALID_AUDIO_FORMAT"
  | "AUDIO_SIZE_LIMIT_EXCEEDED"
  | "PARTIAL_TAKE_FAILURE"
  | "RATE_LIMITED"
  | "SERVICE_UNAVAILABLE"
  | "PROVIDER_UNAVAILABLE"
  | "MALFORMED_PROVIDER_RESPONSE"
  | "GATEWAY_ERROR"
  | "GATEWAY_TIMEOUT";

export interface ScriptTakeChunk {
  takeIndex: number;
  totalTakes: number;
  text: string;
  characterCount: number;
  wordCount: number;
}

export interface ScriptMetrics {
  characterCount: number;
  trimmedCharacterCount: number;
  wordCount: number;
  paragraphCount: number;
  estimatedDurationSeconds: number;
  takeCount: number;
  isEmpty: boolean;
}

export interface VoiceoverTakeReceipt {
  takeIndex: number;
  characterCount: number;
  pcmByteLength: number;
  durationSeconds: number;
}

export interface VoiceoverGenerateReceipt {
  requestId: string;
  processedAtIso: string;
  gatewayMode: "mock_gateway" | "provider_gateway";
  implementationStatus: GatewayImplementationStatus;
  providerId?: VoiceoverProviderId;
  providerModelId?: string;
  sourceSampleRate?: number;
  providerStatus:
    | "mock_adapter_active"
    | "piper_provider_active"
    | "gemini_provider_active";
  isMockResponse: boolean;
  synthesisPerformed: boolean;
  aiGeneratedDisclosure: string;
  audioUrl: string | null;
  audioMimeType: "audio/wav";
  sampleRate: 24000;
  channels: 1;
  bitDepth: 16;
  pcmByteLength: number;
  wavByteLength: number;
  durationSeconds: number;
  takeCount: number;
  takes: VoiceoverTakeReceipt[];
  scriptChecksum: string;
  scriptMetrics: ScriptMetrics;
  appliedParameters: {
    voiceId: CanonicalVoiceId;
    voiceName: CanonicalVoiceId;
    canonicalProviderVoiceId: CanonicalVoiceId;
    localeCode: string;
    isMockContractProfile: boolean;
    tone: CanonicalToneId;
    toneId: CanonicalToneId;
    deliveryInstruction: string;
    synthesisSpeed: null;
    outputFormat: "wav";
  };
  notice: string;
}

export interface VoiceoverGenerateSuccessResponse
  extends VoiceoverGatewayContractResponse {
  ok: true;
  audio: string;
  mimeType: "audio/wav";
  sampleRate: 24000;
  channels: 1;
  bitDepth: 16;
  takeCount: number;
  providerId?: VoiceoverProviderId;
  isMockResponse: boolean;
  implementationStatus: GatewayImplementationStatus;
  aiGeneratedDisclosure: string;
  receipt: VoiceoverGenerateReceipt;
}

export interface VoiceoverGenerateErrorDetail {
  code: VoiceoverErrorCode;
  message: string;
  field?: string;
  retryable: boolean;
  retryAfterSeconds?: number;
  failedTakeIndex?: number;
  totalTakes?: number;
}

export interface VoiceoverGenerateErrorResponse {
  ok: false;
  error: VoiceoverGenerateErrorDetail;
}

export type VoiceoverGenerateResponse =
  | VoiceoverGenerateSuccessResponse
  | VoiceoverGenerateErrorResponse;
