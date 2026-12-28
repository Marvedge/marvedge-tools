"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import {
  filterPhoneCountries,
  getAllPhoneCountries,
  getPhoneCountryByCode,
  type CountryCode,
} from "@/lib/qr-phone";
import { inputCls } from "./ui";

interface PhoneCountryInputProps {
  country: CountryCode;
  onCountryChange: (code: CountryCode) => void;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}

export function PhoneCountryInput({
  country,
  onCountryChange,
  value,
  onChange,
  placeholder,
  ariaLabel = "Phone number",
}: PhoneCountryInputProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const countries = useMemo(() => getAllPhoneCountries(), []);
  const selected = useMemo(() => getPhoneCountryByCode(country), [country]);
  const filtered = useMemo(
    () => filterPhoneCountries(countries, query),
    [countries, query],
  );

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open]);

  const effectivePlaceholder =
    placeholder ?? (country === "IN" ? "9113123082" : `${selected.dialPrefix} phone number`);

  return (
    <div ref={containerRef} className="relative flex min-w-0 items-stretch gap-1.5">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Country calling code: ${selected.name} ${selected.dialPrefix}`}
        onClick={() => {
          setQuery("");
          setOpen((o) => !o);
        }}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-2.5 py-2.5 text-sm font-medium text-[#000000] transition-colors hover:border-[#7895B2] hover:bg-[#FFFFFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
      >
        <span aria-hidden="true" className="text-base leading-none">{selected.flag}</span>
        <span className="tabular-nums text-xs font-semibold text-[#000000]">{selected.dialPrefix}</span>
        <ChevronDown className="h-3.5 w-3.5 text-[#4A4740]" aria-hidden="true" />
      </button>

      <input
        type="tel"
        inputMode="tel"
        aria-label={ariaLabel}
        className={`${inputCls} min-w-0 flex-1`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={effectivePlaceholder}
      />

      {open && (
        <div
          role="dialog"
          aria-label="Select country calling code"
          className="absolute left-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] shadow-lg"
        >
          <div className="flex items-center gap-2 border-b border-[#D6CCB5] bg-[#FAF7F0] px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#4A4740]" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search country or +code…"
              aria-label="Search country or calling code"
              className="w-full bg-transparent text-xs text-[#000000] placeholder:text-[#4A4740]/70 focus:outline-none"
            />
          </div>
          <ul
            role="listbox"
            aria-label="Countries"
            className="max-h-60 overflow-y-auto p-1"
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-xs text-[#4A4740]">No matching country found.</li>
            ) : (
              filtered.map((c) => {
                const isSelected = c.code === country;
                return (
                  <li key={c.code} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onClick={() => {
                        onCountryChange(c.code);
                        setOpen(false);
                      }}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                        isSelected
                          ? "bg-[#E8DFCA]/70 font-semibold text-[#000000]"
                          : "text-[#000000] hover:bg-[#FAF7F0]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span aria-hidden="true" className="shrink-0 text-sm leading-none">{c.flag}</span>
                        <span className="truncate">{c.name}</span>
                      </span>
                      <span className="shrink-0 tabular-nums font-semibold text-[#4A4740]">
                        {c.dialPrefix}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
