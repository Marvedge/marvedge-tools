"use client";

import { useState, useRef, useEffect } from "react";
import {
  Sparkles,
  X,
  Copy,
  Check,
  ChevronDown,
  CheckCircle2,
  RotateCcw,
  Download,
} from "lucide-react";
const photoUrl = "/samples/photo.jpg";
import { checkAiStatus, runProductDescriptionTool } from "@/lib/ai.functions";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import { AiStatusBanner, TurnstileWidget, formatGatewayError, isTurnstileMisconfigured } from "./AiGatewayUi";
import {
  PRODUCT_DESC_LIMITS,
  formatAllVariantsAsMarkdown,
  formatVariantAsText,
  productDescriptionInputSchema,
  type ProductDescriptionVariant,
} from "@/lib/ai/product-description";
import { extractDataUriParts } from "@/lib/ai/screenshot-guide";
import { download } from "./ui";

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ja", label: "Japanese" },
  { code: "zh", label: "Chinese" },
  { code: "it", label: "Italian" },
  { code: "pt", label: "Portuguese" },
  { code: "hi", label: "Hindi" },
];

export interface ToneOption {
  id: string;
  label: string;
  icon: string;
}

const TONES: ToneOption[] = [
  { id: "formal", label: "Formal", icon: "👔" },
  { id: "friendly", label: "Friendly", icon: "😊" },
  { id: "casual", label: "Casual", icon: "😎" },
  { id: "professional", label: "Professional", icon: "💼" },
  { id: "diplomatic", label: "Diplomatic", icon: "🤝" },
  { id: "confident", label: "Confident", icon: "💪" },
  { id: "middle-school", label: "Middle school", icon: "📕" },
  { id: "high-school", label: "High school", icon: "📗" },
  { id: "academic", label: "Academic", icon: "🎓" },
  { id: "simplified", label: "Simplified", icon: "📖" },
  { id: "vivid", label: "Vivid", icon: "🦄" },
  { id: "empathetic", label: "Empathetic", icon: "🤗" },
  { id: "luxury", label: "Luxury", icon: "💎" },
  { id: "engaging", label: "Engaging", icon: "👍" },
  { id: "direct", label: "Direct", icon: "➡️" },
  { id: "persuasive", label: "Persuasive", icon: "🎯" },
];

export interface CustomerOption {
  id: string;
  label: string;
  icon: string;
}

const CUSTOMERS: CustomerOption[] = [
  { id: "general", label: "General Shoppers", icon: "👥" },
  { id: "professionals", label: "Busy Professionals", icon: "💼" },
  { id: "bargain", label: "Budget & Value Hunters", icon: "🏷️" },
  { id: "luxury", label: "Luxury & High-End Buyers", icon: "✨" },
  { id: "parents", label: "Parents & Families", icon: "👨‍👩‍👧" },
  { id: "eco", label: "Eco-Conscious Consumers", icon: "🌿" },
  { id: "tech", label: "Tech Enthusiasts & Innovators", icon: "🚀" },
  { id: "fitness", label: "Fitness & Health Lovers", icon: "⚡" },
  { id: "genz", label: "Gen Z & Trendsetters", icon: "📱" },
  { id: "students", label: "Students & Young Adults", icon: "🎒" },
  { id: "b2b", label: "B2B & Wholesale Buyers", icon: "🏢" },
  { id: "gift", label: "Gift Shoppers", icon: "🎁" },
];

const WRITE_FORMATS = [
  { id: "1-para", label: "1 paragraph" },
  { id: "2-para", label: "2 paragraphs" },
  { id: "bullets", label: "Bullet points" },
  { id: "full-listing", label: "Full Ecommerce Listing" },
  { id: "social-ad", label: "Social Ad Copy" },
];

const DEFAULT_SAMPLE_RESULT: ProductDescriptionVariant = {
  id: 1,
  headline: "Ultra-Light Ergonomic Ceramic Mug — Crafted for Mindful Mornings",
  description:
    "Engineered with double-walled artisan stoneware, this minimalist mug maintains your beverage at the ideal sipping temperature for up to 3 hours without burning your hands. Its tactile matte finish and balanced counter-weighted handle deliver an effortless, fatigue-free grip from your first pour to your final sip.",
  bullets: [
    "Double-walled thermal insulation retains heat 2x longer than standard porcelain",
    "Non-porous glaze resists stubborn coffee stains and odors permanently",
    "Ergonomically counter-balanced handle prevents wrist strain",
    "Dishwasher and microwave safe with 100% lead-free artisan ceramic",
  ],
  specs: "Sample Preview • 12 oz (350ml) • Stoneware",
};

export function ProductDescriptionGenerator() {
  const [selectedLanguage, setSelectedLanguage] = useState("English");
  const [isLangOpen, setIsLangOpen] = useState(false);
  const [selectedTone, setSelectedTone] = useState(TONES[0]); // Formal
  const [isToneOpen, setIsToneOpen] = useState(false);
  const [isCustomMode, setIsCustomMode] = useState(false);
  const [customToneText, setCustomToneText] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState(CUSTOMERS[0]); // General Shoppers
  const [isCustomerOpen, setIsCustomerOpen] = useState(false);
  const [isCustomCustomerMode, setIsCustomCustomerMode] = useState(false);
  const [customCustomerText, setCustomCustomerText] = useState("");
  const [writeLength, setWriteLength] = useState("1 paragraph");
  const [isWriteOpen, setIsWriteOpen] = useState(false);
  const [makeStyle, setMakeStyle] = useState<"concise" | "detailed">("concise");
  const [variantCount, setVariantCount] = useState<1 | 2 | 3>(2);

  const [descriptionInput, setDescriptionInput] = useState("");
  const [imageFile, setImageFile] = useState<{ name: string; size: string; dataUrl: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [variants, setVariants] = useState<ProductDescriptionVariant[]>([DEFAULT_SAMPLE_RESULT]);
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<GatewayStatus | null>(null);
  const [botToken, setBotToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const langRef = useRef<HTMLDivElement>(null);
  const toneRef = useRef<HTMLDivElement>(null);
  const customerRef = useRef<HTMLDivElement>(null);
  const writeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    checkAiStatus()
      .then(setAiStatus)
      .catch(() => setAiStatus(null));
  }, []);

  // Close dropdowns when clicking outside or pressing Escape
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (langRef.current && !langRef.current.contains(e.target as Node)) setIsLangOpen(false);
      if (toneRef.current && !toneRef.current.contains(e.target as Node)) setIsToneOpen(false);
      if (customerRef.current && !customerRef.current.contains(e.target as Node)) setIsCustomerOpen(false);
      if (writeRef.current && !writeRef.current.contains(e.target as Node)) setIsWriteOpen(false);
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsLangOpen(false);
        setIsToneOpen(false);
        setIsCustomerOpen(false);
        setIsWriteOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // Toast timer
  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 2500);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const showToast = (msg: string) => setToastMessage(msg);

  const handleFileUpload = (file: File) => {
    const supportedTypes = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
    if (!supportedTypes.has(file.type.toLowerCase())) {
      const msg = "Please upload a valid image (PNG, JPG, or WebP).";
      setErrMsg(msg);
      showToast(msg);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      const msg = "Image size must be 2MB or under for AI vision analysis.";
      setErrMsg(msg);
      showToast(msg);
      return;
    }

    setErrMsg(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setImageFile({
        name: file.name,
        size: `${sizeMb} MB`,
        dataUrl,
      });
      showToast("Product image loaded successfully.");
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileUpload(file);
  };

  const loadSamplePhoto = async () => {
    try {
      const res = await fetch(photoUrl);
      if (!res.ok) throw new Error("Failed to load sample photo");
      const buffer = await res.arrayBuffer();
      const file = new File([buffer], "artisan-mug-sample.jpg", { type: "image/jpeg" });
      handleFileUpload(file);
      setDescriptionInput("Handcrafted ceramic coffee mug with double-walled thermal insulation, matte speckled finish, and ergonomic handle.");
      showToast("Sample product photo & notes loaded!");
    } catch {
      showToast("Could not load sample image.");
    }
  };

  const handleGenerate = async () => {
    setErrMsg(null);
    if (isTurnstileMisconfigured(aiStatus)) {
      const msg = "Bot verification is required by the server, but no public Turnstile site key is configured.";
      setErrMsg(msg);
      showToast(msg);
      return;
    }
    const extractedImage = imageFile ? extractDataUriParts(imageFile.dataUrl) : null;
    if (imageFile && !extractedImage) {
      const msg = "Uploaded product image must be a valid PNG, JPG, or WebP image.";
      setErrMsg(msg);
      showToast(msg);
      return;
    }

    const parsed = productDescriptionInputSchema.safeParse({
      productNotes: descriptionInput.trim(),
      tone: selectedTone.label,
      targetAudience: selectedCustomer.label,
      language: selectedLanguage,
      length: writeLength,
      detailLevel: makeStyle,
      variantCount,
      ...(extractedImage
        ? {
            image: {
              data: extractedImage.base64Data,
              mime: extractedImage.mimeType,
              name: imageFile!.name,
            },
          }
        : {}),
    });

    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || "Please enter product details before generating.";
      setErrMsg(msg);
      showToast(msg);
      return;
    }

    setBusy(true);
    try {
      const res = await runProductDescriptionTool({
        data: {
          ...parsed.data,
          ...(botToken ? { botToken } : {}),
        },
      });
      if (!res.ok) {
        setErrMsg(formatGatewayError(res.error));
        return;
      }
      setVariants(res.data.variants);
      setActiveVariantIdx(0);
      showToast(`Generated ${res.data.variants.length} benefit-led variant${res.data.variants.length > 1 ? "s" : ""}!`);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to generate product description. Please check your AI configuration.";
      setErrMsg(msg);
    } finally {
      if (aiStatus?.botProtectionRequired) {
        setBotToken("");
        setTurnstileResetKey((k) => k + 1);
      }
      setBusy(false);
    }
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    showToast("Copied to clipboard!");
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const result = variants[activeVariantIdx] ?? variants[0] ?? null;
  const fullCopyText = result ? formatVariantAsText(result) : "";

  return (
    <div className="relative mx-auto max-w-5xl w-full px-4 py-8">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl border border-[#000000] bg-[#000000] px-4 py-3 text-sm font-semibold text-[#FAF7F0] shadow-2xl animate-in fade-in slide-in-from-bottom-3 duration-200">
          <CheckCircle2 className="h-4 w-4 text-[#F97316]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFileUpload(file);
          e.target.value = "";
        }}
      />

      {/* Header Title & Subtitle */}
      <div className="text-center mb-8">
        <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1 text-xs font-semibold tracking-wide text-[#4A4740] shadow-sm">
          <Sparkles className="h-3.5 w-3.5 text-[#F97316]" />
          AI PRODUCT DESCRIPTION GENERATOR
        </div>
        <h2 className="text-3xl md:text-4xl font-extrabold tracking-tight text-[#000000] font-serif mb-2">
          Turn product photos and specs into high-converting copy.
        </h2>
        <p className="text-sm md:text-base text-[#4A4740] max-w-xl mx-auto">
          Upload an image, set your tone, and generate benefit-driven descriptions that hook shoppers and drive conversions.
        </p>
      </div>

      {/* MAIN CONTAINER: 2-Column Card matching the exact user UI */}
      <div className="overflow-hidden rounded-3xl border border-[#D6CCB5] bg-white shadow-xl">
        <div className="grid grid-cols-1 md:grid-cols-12 min-h-[480px]">
          {/* LEFT / MAIN COLUMN (approx 72%) */}
          <div className="md:col-span-8 p-6 md:p-8 flex flex-col justify-between border-b md:border-b-0 md:border-r border-[#EFECE6]">
            <div>
              {/* Header: Title + Language Dropdown */}
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-lg md:text-xl font-bold text-[#1A1917] font-serif">
                  Describe this product...
                </h2>

                {/* Language Dropdown */}
                <div ref={langRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setIsLangOpen(!isLangOpen)}
                    className="flex items-center gap-1.5 rounded-lg border border-[#D6CCB5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A1917] hover:border-[#000000] transition"
                  >
                    <span>{selectedLanguage}</span>
                    <ChevronDown className="h-3.5 w-3.5 text-[#78716C]" />
                  </button>

                  {isLangOpen && (
                    <div className="absolute right-0 top-full mt-1.5 z-30 w-36 rounded-xl border border-[#D6CCB5] bg-white py-1 shadow-xl animate-in fade-in duration-150">
                      {LANGUAGES.map((lang) => (
                        <button
                          key={lang.code}
                          type="button"
                          onClick={() => {
                            setSelectedLanguage(lang.label);
                            setIsLangOpen(false);
                          }}
                          className={`w-full px-3 py-1.5 text-left text-xs font-medium transition hover:bg-[#FAF7F0] ${
                            selectedLanguage === lang.label ? "font-bold text-[#000000] bg-[#FAF7F0]" : "text-[#4A4740]"
                          }`}
                        >
                          {lang.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Product Image Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`relative mb-6 rounded-2xl border-2 border-dashed p-6 text-center transition-all duration-200 ${
                  isDragging
                    ? "border-[#F97316] bg-orange-50/50"
                    : "border-[#D6CCB5] bg-[#FAF7F0]/40 hover:border-[#78716C] hover:bg-[#FAF7F0]/70"
                }`}
              >
                {imageFile ? (
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 text-left">
                      {/* eslint-disable-next-line @next/next/no-img-element -- local FileReader data URL preview */}
                      <img
                        src={imageFile.dataUrl}
                        alt="Product preview"
                        className="h-16 w-16 rounded-xl object-cover border border-[#D6CCB5] shadow-sm"
                      />
                      <div>
                        <p className="text-xs font-bold text-[#1A1917] truncate max-w-[200px]">
                          {imageFile.name}
                        </p>
                        <p className="text-[11px] text-[#78716C]">{imageFile.size}</p>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="mt-1 text-xs font-semibold text-[#F97316] hover:underline"
                        >
                          Replace image
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setImageFile(null)}
                      className="rounded-full p-1.5 text-[#78716C] hover:bg-black/5 hover:text-[#000000]"
                      title="Remove image"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-2">
                    {/* Plus Icon Circle */}
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      className="mb-3 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-black/5 text-[#78716C] hover:scale-105 hover:bg-black/10 transition"
                    >
                      <span className="text-2xl font-light leading-none">+</span>
                    </div>

                    <p className="text-xs md:text-sm font-medium text-[#4A4740]">
                      Drop your image here, or{" "}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="font-bold text-blue-600 hover:underline"
                      >
                        select one
                      </button>
                    </p>
                    <p className="mt-1 text-[11px] text-[#9E988D]">
                      PNG, JPG or WebP, up to 2 MB
                    </p>

                    {/* Quick Sample Button */}
                    <button
                      type="button"
                      onClick={loadSamplePhoto}
                      className="mt-2 text-[11px] font-semibold text-[#F97316] hover:underline"
                    >
                      Or try with a sample product photo →
                    </button>
                  </div>
                )}
              </div>

              {/* Description (optional) */}
              <div className="mb-6">
                <label className="block text-xs font-bold text-[#1A1917] mb-1.5">
                  Description (optional)
                </label>
                <div className="relative rounded-xl border border-[#D6CCB5] bg-white transition-all focus-within:border-[#000000] focus-within:ring-1 focus-within:ring-[#000000]">
                  <textarea
                    rows={4}
                    value={descriptionInput}
                    maxLength={2048}
                    onChange={(e) => {
                      const next = e.target.value;
                      setDescriptionInput(next);
                      if (errMsg && next.trim().length >= PRODUCT_DESC_LIMITS.notesMin) {
                        setErrMsg(null);
                      }
                    }}
                    placeholder="Type or paste your text here"
                    className="w-full resize-none rounded-xl bg-transparent p-3 text-xs md:text-sm text-[#1A1917] placeholder:text-[#9E988D] focus:outline-none"
                  />
                  <div className="flex justify-end p-2 text-[11px] font-mono text-[#9E988D]">
                    {descriptionInput.length} / 2048
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Bar: Writing Tone + Ideal Customer Pills + Generate Description CTA */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <div className="flex flex-wrap items-center gap-3">
                {/* Writing Tone Pill */}
                <div className="relative" ref={toneRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setIsToneOpen(!isToneOpen);
                      setIsCustomerOpen(false);
                    }}
                    className="flex max-w-[220px] items-center gap-2 rounded-xl border border-[#D6CCB5] bg-white px-3 py-2 text-xs font-bold text-[#1A1917] hover:border-[#000000] transition shadow-sm"
                  >
                    <span className="shrink-0 text-base">{selectedTone.icon}</span>
                    <span className="truncate">{selectedTone.label}</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#78716C]" />
                  </button>
                  <span className="block mt-1 text-[11px] text-[#78716C]">Writing tone</span>

                  {isToneOpen && (
                    <div className="absolute left-0 bottom-full mb-2 z-40 w-56 md:w-60 rounded-2xl border border-[#D6CCB5] bg-white p-1.5 shadow-2xl animate-in fade-in duration-150">
                      <div className="max-h-72 overflow-y-auto pr-0.5 space-y-0.5">
                        {TONES.map((t) => {
                          const isSelected = selectedTone.id === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                setSelectedTone(t);
                                setIsToneOpen(false);
                                setIsCustomMode(false);
                              }}
                              className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs md:text-sm transition ${
                                isSelected
                                  ? "font-bold text-[#000000] bg-[#FAF7F0]"
                                  : "text-[#4A4740] hover:bg-[#FAF7F0] hover:text-[#000000]"
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <span className="text-base shrink-0 leading-none">{t.icon}</span>
                                <span className="truncate">{t.label}</span>
                              </div>
                              {isSelected && <Check className="h-3.5 w-3.5 text-[#000000] shrink-0" />}
                            </button>
                          );
                        })}
                      </div>

                      {/* Divider before Custom */}
                      <div className="my-1 border-t border-[#D6CCB5]/60" />

                      {/* Custom Tone Option */}
                      {isCustomMode ? (
                        <div className="flex items-center gap-1.5 p-1 animate-in fade-in duration-100">
                          <span className="text-base pl-1 shrink-0">🧠</span>
                          <input
                            type="text"
                            autoFocus
                            maxLength={PRODUCT_DESC_LIMITS.toneMax}
                            value={customToneText}
                            onChange={(e) => setCustomToneText(e.target.value.slice(0, PRODUCT_DESC_LIMITS.toneMax))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && customToneText.trim()) {
                                setSelectedTone({ id: "custom", label: customToneText.trim().slice(0, PRODUCT_DESC_LIMITS.toneMax), icon: "🧠" });
                                setIsToneOpen(false);
                                setIsCustomMode(false);
                              }
                            }}
                            placeholder="e.g. Quirky & bold..."
                            className="flex-1 min-w-0 rounded-lg border border-[#D6CCB5] bg-white px-2 py-1 text-xs text-[#1A1917] placeholder:text-[#9E988D] focus:outline-none focus:border-[#000000]"
                          />
                          <button
                            type="button"
                            disabled={!customToneText.trim()}
                            onClick={() => {
                              if (customToneText.trim()) {
                                setSelectedTone({ id: "custom", label: customToneText.trim().slice(0, PRODUCT_DESC_LIMITS.toneMax), icon: "🧠" });
                                setIsToneOpen(false);
                                setIsCustomMode(false);
                              }
                            }}
                            className="rounded-lg bg-[#000000] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#1A1917] disabled:opacity-40 transition"
                          >
                            Set
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsCustomMode(true)}
                          className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs md:text-sm transition ${
                            selectedTone.id === "custom"
                              ? "font-bold text-[#000000] bg-[#FAF7F0]"
                              : "text-[#4A4740] hover:bg-[#FAF7F0] hover:text-[#000000]"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-base shrink-0 leading-none">🧠</span>
                            <span className="truncate">
                              {selectedTone.id === "custom" ? selectedTone.label : "Custom..."}
                            </span>
                          </div>
                          {selectedTone.id === "custom" && <Check className="h-3.5 w-3.5 text-[#000000] shrink-0" />}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Ideal Customer Pill */}
                <div className="relative" ref={customerRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomerOpen(!isCustomerOpen);
                      setIsToneOpen(false);
                    }}
                    className="flex max-w-[240px] items-center gap-2 rounded-xl border border-[#D6CCB5] bg-white px-3 py-2 text-xs font-bold text-[#1A1917] hover:border-[#000000] transition shadow-sm"
                  >
                    <span className="shrink-0 text-base">{selectedCustomer.icon}</span>
                    <span className="truncate">{selectedCustomer.label}</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#78716C]" />
                  </button>
                  <span className="block mt-1 text-[11px] text-[#78716C]">Ideal customer</span>

                  {isCustomerOpen && (
                    <div className="absolute left-0 bottom-full mb-2 z-40 w-60 md:w-64 rounded-2xl border border-[#D6CCB5] bg-white p-1.5 shadow-2xl animate-in fade-in duration-150">
                      <div className="max-h-72 overflow-y-auto pr-0.5 space-y-0.5">
                        {CUSTOMERS.map((c) => {
                          const isSelected = selectedCustomer.id === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedCustomer(c);
                                setIsCustomerOpen(false);
                                setIsCustomCustomerMode(false);
                              }}
                              className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs md:text-sm transition ${
                                isSelected
                                  ? "font-bold text-[#000000] bg-[#FAF7F0]"
                                  : "text-[#4A4740] hover:bg-[#FAF7F0] hover:text-[#000000]"
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <span className="text-base shrink-0 leading-none">{c.icon}</span>
                                <span className="truncate">{c.label}</span>
                              </div>
                              {isSelected && <Check className="h-3.5 w-3.5 text-[#000000] shrink-0" />}
                            </button>
                          );
                        })}
                      </div>

                      {/* Divider before Custom */}
                      <div className="my-1 border-t border-[#D6CCB5]/60" />

                      {/* Custom Persona Option */}
                      {isCustomCustomerMode ? (
                        <div className="flex items-center gap-1.5 p-1 animate-in fade-in duration-100">
                          <span className="text-base pl-1 shrink-0">🧠</span>
                          <input
                            type="text"
                            autoFocus
                            maxLength={PRODUCT_DESC_LIMITS.audienceMax}
                            value={customCustomerText}
                            onChange={(e) => setCustomCustomerText(e.target.value.slice(0, PRODUCT_DESC_LIMITS.audienceMax))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && customCustomerText.trim()) {
                                setSelectedCustomer({ id: "custom", label: customCustomerText.trim().slice(0, PRODUCT_DESC_LIMITS.audienceMax), icon: "🧠" });
                                setIsCustomerOpen(false);
                                setIsCustomCustomerMode(false);
                              }
                            }}
                            placeholder="e.g. Eco vegan parents..."
                            className="flex-1 min-w-0 rounded-lg border border-[#D6CCB5] bg-white px-2 py-1 text-xs text-[#1A1917] placeholder:text-[#9E988D] focus:outline-none focus:border-[#000000]"
                          />
                          <button
                            type="button"
                            disabled={!customCustomerText.trim()}
                            onClick={() => {
                              if (customCustomerText.trim()) {
                                setSelectedCustomer({ id: "custom", label: customCustomerText.trim().slice(0, PRODUCT_DESC_LIMITS.audienceMax), icon: "🧠" });
                                setIsCustomerOpen(false);
                                setIsCustomCustomerMode(false);
                              }
                            }}
                            className="rounded-lg bg-[#000000] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#1A1917] disabled:opacity-40 transition"
                          >
                            Set
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsCustomCustomerMode(true)}
                          className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs md:text-sm transition ${
                            selectedCustomer.id === "custom"
                              ? "font-bold text-[#000000] bg-[#FAF7F0]"
                              : "text-[#4A4740] hover:bg-[#FAF7F0] hover:text-[#000000]"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-base shrink-0 leading-none">🧠</span>
                            <span className="truncate">
                              {selectedCustomer.id === "custom" ? selectedCustomer.label : "Custom Persona..."}
                            </span>
                          </div>
                          {selectedCustomer.id === "custom" && <Check className="h-3.5 w-3.5 text-[#000000] shrink-0" />}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Generate Description CTA Button */}
              {aiStatus?.botProtectionRequired && (
                <div className="mb-4">
                  <TurnstileWidget
                    required={aiStatus.botProtectionRequired}
                    siteKey={aiStatus.turnstileSiteKey}
                    onToken={setBotToken}
                    resetKey={turnstileResetKey}
                  />
                </div>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleGenerate}
                className="flex items-center gap-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] px-6 py-3 text-xs md:text-sm font-extrabold text-white shadow-md transition active:scale-98 disabled:opacity-50"
              >
                <Sparkles className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
                <span>{busy ? "Analyzing & Writing..." : "✨ Generate Description"}</span>
              </button>
            </div>
          </div>

          {/* RIGHT SIDEBAR (approx 28%) */}
          <div className="md:col-span-4 bg-[#FAF7F0]/60 p-6 md:p-8 flex flex-col justify-start space-y-6">
            {/* Write Selector */}
            <div ref={writeRef} className="relative">
              <label className="block text-xs font-bold text-[#4A4740] uppercase tracking-wider mb-2">
                Write
              </label>
              <button
                type="button"
                aria-expanded={isWriteOpen}
                onClick={() => {
                  setIsWriteOpen((open) => !open);
                  setIsLangOpen(false);
                  setIsToneOpen(false);
                  setIsCustomerOpen(false);
                }}
                className="w-full flex items-center justify-between rounded-xl border border-[#D6CCB5] bg-white px-3.5 py-2.5 text-xs md:text-sm font-semibold text-[#1A1917] hover:border-[#000000] transition shadow-sm"
              >
                <span>{writeLength}</span>
                <ChevronDown className="h-4 w-4 text-[#78716C]" />
              </button>

              {isWriteOpen && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-[#D6CCB5] bg-white py-1.5 shadow-xl animate-in fade-in duration-150">
                  {WRITE_FORMATS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setWriteLength(f.label);
                        setIsWriteOpen(false);
                      }}
                      className={`w-full px-3.5 py-2 text-left text-xs font-medium transition hover:bg-[#FAF7F0] ${
                        writeLength === f.label ? "font-bold text-[#000000] bg-[#FAF7F0]" : "text-[#4A4740]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Make (Radio buttons: Concise vs Detailed) */}
            <div>
              <label className="block text-xs font-bold text-[#4A4740] uppercase tracking-wider mb-3">
                Make
              </label>
              <div className="space-y-3">
                {/* Concise */}
                <label className="flex items-center gap-3 cursor-pointer group">
                  <div
                    onClick={() => setMakeStyle("concise")}
                    className={`flex h-4 w-4 items-center justify-center rounded-full border-2 transition ${
                      makeStyle === "concise"
                        ? "border-[#F97316] bg-[#F97316]"
                        : "border-[#D6CCB5] bg-white group-hover:border-[#78716C]"
                    }`}
                  >
                    {makeStyle === "concise" && <div className="h-1.5 w-1.5 rounded-full bg-white" />}
                  </div>
                  <span
                    onClick={() => setMakeStyle("concise")}
                    className={`text-xs md:text-sm font-medium ${
                      makeStyle === "concise" ? "font-bold text-[#000000]" : "text-[#4A4740]"
                    }`}
                  >
                    Concise
                  </span>
                </label>

                {/* Detailed */}
                <label className="flex items-center gap-3 cursor-pointer group">
                  <div
                    onClick={() => setMakeStyle("detailed")}
                    className={`flex h-4 w-4 items-center justify-center rounded-full border-2 transition ${
                      makeStyle === "detailed"
                        ? "border-[#F97316] bg-[#F97316]"
                        : "border-[#D6CCB5] bg-white group-hover:border-[#78716C]"
                    }`}
                  >
                    {makeStyle === "detailed" && <div className="h-1.5 w-1.5 rounded-full bg-white" />}
                  </div>
                  <span
                    onClick={() => setMakeStyle("detailed")}
                    className={`text-xs md:text-sm font-medium ${
                      makeStyle === "detailed" ? "font-bold text-[#000000]" : "text-[#4A4740]"
                    }`}
                  >
                    Detailed
                  </span>
                </label>
              </div>
            </div>

            {/* Variants Selector (1, 2, 3) */}
            <div>
              <label className="block text-xs font-bold text-[#4A4740] uppercase tracking-wider mb-2.5">
                Variants
              </label>
              <div className="grid grid-cols-3 gap-2">
                {([1, 2, 3] as const).map((count) => (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={variantCount === count}
                    onClick={() => setVariantCount(count)}
                    className={`cursor-pointer rounded-xl border py-2 text-xs font-bold transition ${
                      variantCount === count
                        ? "border-[#000000] bg-[#000000] text-white"
                        : "border-[#D6CCB5] bg-white text-[#4A4740] hover:border-[#000000]"
                    }`}
                  >
                    {count} {count === 1 ? "var" : "vars"}
                  </button>
                ))}
              </div>
            </div>

            {/* Helpful Micro-Tip */}
            <div className="mt-auto rounded-2xl border border-[#D6CCB5] bg-white p-4 text-xs text-[#78716C]">
              <p className="font-bold text-[#1A1917] mb-1">Pro Seller Tip</p>
              <p className="leading-relaxed">
                Adding both an image and 2–3 rough material bullets helps AI craft pinpoint specs that cut down return rates.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* AI Config Notice & Validation/API Errors */}
      <div className="mt-6 space-y-2">
        <AiStatusBanner status={aiStatus} />
        <p className="text-center text-xs text-[#4A4740]">
          AI-generated copy may contain inaccuracies — always review specs and claims before
          publishing. Fair-use rate limits apply per session.
        </p>
      </div>

      {errMsg && (
        <p
          role="alert"
          aria-live="polite"
          className="mt-4 rounded-xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-3 text-sm font-medium text-[#9F2D18]"
        >
          {errMsg}
        </p>
      )}

      {/* RESULT VIEW / OUTPUT CARD */}
      {result && (
        <div className="mt-8 rounded-3xl border border-[#D6CCB5] bg-white p-6 md:p-8 shadow-xl animate-in fade-in slide-in-from-bottom-4 duration-300">
          {variants.length > 1 && (
            <div className="mb-5 flex flex-wrap items-center gap-2 border-b border-[#EFECE6] pb-4" role="tablist" aria-label="Generated description variants">
              {variants.map((v, idx) => (
                <button
                  key={v.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === activeVariantIdx}
                  onClick={() => setActiveVariantIdx(idx)}
                  className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                    idx === activeVariantIdx
                      ? "bg-[#000000] text-[#FAF7F0]"
                      : "border border-[#D6CCB5] bg-[#FAF7F0] text-[#4A4740] hover:border-[#000000]"
                  }`}
                >
                  Variant {idx + 1}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EFECE6] pb-4 mb-6">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-bold text-orange-900 border border-orange-200">
                  <Sparkles className="h-3 w-3 text-orange-600" />
                  Generated Copy
                </span>
                <span className="text-xs text-[#78716C]">{result.specs}</span>
              </div>
              <h3 className="text-lg md:text-xl font-bold text-[#000000] mt-1 font-serif">
                {result.headline}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleGenerate}
                className="flex items-center gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] hover:bg-[#E8DFCA] hover:border-[#000000] px-3.5 py-2 text-xs font-bold text-[#000000] transition active:scale-95 shadow-2xs disabled:opacity-50"
                title="Regenerate description with current settings"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${busy ? "animate-spin text-[#F97316]" : ""}`} />
                <span>{busy ? "Regenerating..." : "Regenerate"}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  download(
                    new Blob([formatAllVariantsAsMarkdown(variants)], { type: "text/markdown;charset=utf-8" }),
                    "product-descriptions.md",
                  )
                }
                className="flex items-center gap-1.5 rounded-xl border border-[#D6CCB5] bg-white hover:border-[#000000] px-3 py-2 text-xs font-bold text-[#000000] transition"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export .md</span>
              </button>
              <button
                type="button"
                onClick={() => copyToClipboard(fullCopyText, "all")}
                className="flex items-center gap-1.5 rounded-xl bg-[#000000] px-4 py-2 text-xs font-bold text-[#FAF7F0] transition hover:bg-[#1A1917] active:scale-95 shadow-sm"
              >
                {copiedKey === "all" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedKey === "all" ? "Copied!" : "Copy Full Listing"}</span>
              </button>
            </div>
          </div>

          {/* Description Paragraph */}
          <div className="mb-6 rounded-2xl border border-[#D6CCB5]/60 bg-[#FAF7F0] p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#78716C]">
                Product Story & Overview
              </span>
              <button
                type="button"
                onClick={() => copyToClipboard(result.description, "desc")}
                className="text-xs font-semibold text-[#F97316] hover:underline flex items-center gap-1"
              >
                {copiedKey === "desc" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>Copy text</span>
              </button>
            </div>
            <p className="text-sm md:text-base leading-relaxed text-[#1A1917]">
              {result.description}
            </p>
          </div>

          {/* Bullet Points */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-[#78716C]">
                Key Benefits & Features
              </span>
              <button
                type="button"
                onClick={() => copyToClipboard(result.bullets.map((b) => `• ${b}`).join("\n"), "bullets")}
                className="text-xs font-semibold text-[#F97316] hover:underline flex items-center gap-1"
              >
                {copiedKey === "bullets" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>Copy bullets</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {result.bullets.map((bullet, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-2.5 rounded-xl border border-[#D6CCB5]/60 bg-white p-3 shadow-xs"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                  <span className="text-xs md:text-sm font-medium text-[#1A1917] leading-snug">
                    {bullet}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
