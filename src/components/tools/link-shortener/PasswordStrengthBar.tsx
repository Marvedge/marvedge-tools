"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  barClass: string;
  textClass: string;
}

export interface PasswordRequirement {
  label: string;
  met: boolean;
}

export const MIN_LINK_PASSWORD_LENGTH = 8;

export function getPasswordRequirements(password: string): PasswordRequirement[] {
  return [
    { label: `At least ${MIN_LINK_PASSWORD_LENGTH} characters`, met: password.length >= MIN_LINK_PASSWORD_LENGTH },
    { label: "Uppercase & lowercase letters (A–Z, a–z)", met: /[a-z]/.test(password) && /[A-Z]/.test(password) },
    { label: "At least one number (0–9)", met: /\d/.test(password) },
    { label: "At least one symbol (!@#$%)", met: /[^A-Za-z0-9]/.test(password) },
  ];
}

export function getPasswordStrength(password: string): PasswordStrengthResult {
  if (!password) {
    return {
      score: 0,
      label: `Enter at least ${MIN_LINK_PASSWORD_LENGTH} characters`,
      barClass: "bg-[#D6CCB5]",
      textClass: "text-[#4A4740]",
    };
  }

  if (password.length < MIN_LINK_PASSWORD_LENGTH) {
    return {
      score: 1,
      label: `Too short (${password.length}/${MIN_LINK_PASSWORD_LENGTH} characters)`,
      barClass: "bg-[#D95338]",
      textClass: "text-[#9F2D18]",
    };
  }

  let points = 1;
  if (password.length >= 12) points += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points += 1;
  if (/\d/.test(password)) points += 1;
  if (/[^A-Za-z0-9]/.test(password)) points += 1;

  if (points <= 2) {
    return { score: 2, label: "Weak", barClass: "bg-orange-500", textClass: "text-orange-700" };
  }
  if (points === 3) {
    return { score: 3, label: "Fair", barClass: "bg-amber-500", textClass: "text-amber-700" };
  }
  if (points === 4) {
    return { score: 3, label: "Good", barClass: "bg-lime-600", textClass: "text-lime-700" };
  }
  return { score: 4, label: "Strong", barClass: "bg-emerald-600", textClass: "text-emerald-700" };
}

export function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  minLength = MIN_LINK_PASSWORD_LENGTH,
  maxLength = 100,
  autoComplete,
  className = "",
  ariaLabel = "Password",
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
  autoComplete?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? "text" : "password"}
        aria-label={ariaLabel}
        minLength={minLength}
        maxLength={maxLength}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? `At least ${minLength} characters`}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        title={visible ? "Hide password" : "Show password"}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-md p-1 text-[#4A4740] transition-colors hover:bg-[#FAF7F0] hover:text-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
      >
        {visible ? (
          <EyeOff className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Eye className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export function PasswordStrengthBar({ password }: { password: string }) {
  const strength = getPasswordStrength(password);
  const requirements = getPasswordRequirements(password);
  const activeSegments = strength.score;

  return (
    <div className="mt-1.5 space-y-1.5" role="status" aria-live="polite">
      <div className="grid grid-cols-4 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <div
            key={segment}
            className={`h-1.5 rounded-full transition-colors ${
              segment <= activeSegments ? strength.barClass : "bg-[#E8E0CE]"
            }`}
          />
        ))}
      </div>
      <p className={`text-[11px] font-medium ${strength.textClass}`}>
        Password strength: {strength.label}
      </p>
      <ul className="space-y-0.5 text-[11px] text-[#4A4740]" aria-label="Password recommendations">
        {requirements.map((req) => (
          <li
            key={req.label}
            className={`flex items-center gap-1.5 ${req.met ? "text-emerald-700" : "text-[#4A4740]"}`}
          >
            <span aria-hidden="true">{req.met ? "✓" : "•"}</span>
            <span>{req.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
