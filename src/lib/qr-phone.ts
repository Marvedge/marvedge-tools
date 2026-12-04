import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";

export type { CountryCode };

export const DEFAULT_PHONE_COUNTRY: CountryCode = "IN";

export interface PhoneCountryOption {
  code: CountryCode;
  name: string;
  callingCode: string;
  dialPrefix: string;
  flag: string;
}

export interface PhoneValidationResult {
  valid: boolean;
  e164: string | null;
  formattedInternational: string | null;
  error: string | null;
  detectedCountry?: CountryCode;
}

export function countryCodeToFlag(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return "🏳️";
  return String.fromCodePoint(
    0x1f1e6 + upper.charCodeAt(0) - 65,
    0x1f1e6 + upper.charCodeAt(1) - 65,
  );
}

let cachedCountries: PhoneCountryOption[] | null = null;

export function getAllPhoneCountries(): PhoneCountryOption[] {
  if (cachedCountries) return cachedCountries;

  const displayNames =
    typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
      ? new Intl.DisplayNames(["en"], { type: "region" })
      : null;

  const list = getCountries().map((code) => {
    const callingCode = getCountryCallingCode(code);
    const name = displayNames?.of(code) || code;
    return {
      code,
      name,
      callingCode,
      dialPrefix: `+${callingCode}`,
      flag: countryCodeToFlag(code),
    };
  });

  list.sort((a, b) => a.name.localeCompare(b.name));
  cachedCountries = list;
  return list;
}

export function getPhoneCountryByCode(code: CountryCode): PhoneCountryOption {
  const found = getAllPhoneCountries().find((c) => c.code === code);
  if (found) return found;
  const callingCode = getCountryCallingCode(code);
  return {
    code,
    name: code,
    callingCode,
    dialPrefix: `+${callingCode}`,
    flag: countryCodeToFlag(code),
  };
}

export function filterPhoneCountries(
  countries: PhoneCountryOption[],
  query: string,
): PhoneCountryOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return countries;
  const qDigits = q.replace(/^\+/, "");
  return countries.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.dialPrefix.includes(q) ||
      (qDigits.length > 0 && c.callingCode.startsWith(qDigits)),
  );
}

/**
 * Validates and normalizes a phone number using libphonenumber-js/max metadata.
 * Supports variable-length national numbering plans, leading zeros, and international prefixes.
 */
export function validateAndFormatPhone(
  rawInput: string,
  country: CountryCode = DEFAULT_PHONE_COUNTRY,
  options: { required?: boolean } = {},
): PhoneValidationResult {
  const trimmed = rawInput.trim();
  const countryMeta = getPhoneCountryByCode(country);

  if (!trimmed) {
    if (options.required) {
      return {
        valid: false,
        e164: null,
        formattedInternational: null,
        error: "Enter a phone number.",
      };
    }
    return {
      valid: true,
      e164: null,
      formattedInternational: null,
      error: null,
    };
  }

  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      e164: null,
      formattedInternational: null,
      error: "Phone number cannot contain letters.",
    };
  }

  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.length > 32 || digits.length > 17) {
    return {
      valid: false,
      e164: null,
      formattedInternational: null,
      error: `Phone number is too long for ${countryMeta.name} (${countryMeta.dialPrefix}).`,
    };
  }

  const parsed = parsePhoneNumberFromString(trimmed, country);
  if (!parsed || !parsed.isValid()) {
    return {
      valid: false,
      e164: null,
      formattedInternational: null,
      error: `Enter a valid ${countryMeta.name} (${countryMeta.dialPrefix}) phone number.`,
    };
  }

  return {
    valid: true,
    e164: parsed.number,
    formattedInternational: parsed.formatInternational(),
    error: null,
    detectedCountry: parsed.country,
  };
}
