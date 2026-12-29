import type { CountryCode } from "./qr-phone";

export type QrType =
  | "url"
  | "text"
  | "links"
  | "vcard"
  | "business"
  | "phone"
  | "email"
  | "sms"
  | "facebook"
  | "instagram"
  | "social"
  | "whatsapp"
  | "video"
  | "images"
  | "mp3"
  | "pdf"
  | "menu"
  | "coupon"
  | "review"
  | "forms"
  | "wifi"
  | "location"
  | "event"
  | "apps";

export type QrWifiEncryption = "WPA" | "WEP" | "nopass";

export type QrErrorCorrection = "L" | "M" | "Q" | "H";

export type QrExportFormat = "png" | "svg" | "jpeg" | "pdf";

export interface QrLinkItem {
  label: string;
  url: string;
}

export interface QrContactFields {
  firstName: string;
  lastName: string;
  organization: string;
  jobTitle: string;
  phone: string;
  phoneCountry?: CountryCode;
  email: string;
  website: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface QrContentMap {
  url: { url: string };
  text: { text: string };

  links: {
    title: string;
    links: QrLinkItem[];
    publicUrl: string;
  };

  vcard: QrContactFields;

  business: QrContactFields & {
    description: string;
    publicUrl: string;
  };

  phone: { phone: string; phoneCountry?: CountryCode };

  email: {
    email: string;
    subject: string;
    message: string;
  };

  sms: {
    phone: string;
    phoneCountry?: CountryCode;
    message: string;
  };

  facebook: { url: string };
  instagram: { url: string };

  social: {
    title: string;
    links: QrLinkItem[];
    publicUrl: string;
  };

  whatsapp: {
    phone: string;
    phoneCountry?: CountryCode;
    message: string;
  };

  video: { url: string };
  images: { url: string };
  mp3: { url: string };
  pdf: { url: string };
  menu: { url: string };

  coupon: {
    title: string;
    code: string;
    description: string;
    expiresAt: string;
    url: string;
  };

  review: { url: string };
  forms: { url: string };

  wifi: {
    ssid: string;
    password: string;
    encryption: QrWifiEncryption;
    hidden: boolean;
  };

  location: {
    latitude: string;
    longitude: string;
  };

  event: {
    title: string;
    description: string;
    location: string;
    startsAt: string;
    endsAt: string;
    url: string;
  };

  apps: { url: string };
}

export type QrContent = {
  [K in QrType]: {
    type: K;
    fields: QrContentMap[K];
  };
}[QrType];

export interface QrValidationIssue {
  field: string;
  message: string;
}

export type QrPayloadResult =
  | {
      ok: true;
      payload: string;
      warnings: string[];
    }
  | {
      ok: false;
      errors: QrValidationIssue[];
    };
