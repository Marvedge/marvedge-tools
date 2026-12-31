import { DEFAULT_PHONE_COUNTRY } from "./qr-phone";
import {
  Globe,
  Type,
  List,
  IdCard,
  Building2,
  Phone,
  Mail,
  MessageSquare,
  Facebook,
  Instagram,
  Share2,
  MessageCircle,
  Video,
  Image,
  Music,
  FileText,
  Utensils,
  Ticket,
  Star,
  ClipboardList,
  Wifi,
  MapPin,
  CalendarDays,
  Smartphone,
  type LucideIcon,
} from "lucide-react";

import type { QrType, QrContent, QrContentMap, QrContactFields } from "./qr-types";

export interface QrCategory {
  id: QrType;
  label: string;
  icon: LucideIcon;
  description: string;
}

export const QR_CATEGORIES = [
  {
    id: "url",
    label: "Website",
    icon: Globe,
    description: "Open a website or web page.",
  },
  {
    id: "links",
    label: "List of Links",
    icon: List,
    description: "Share a public page containing multiple links.",
  },
  {
    id: "vcard",
    label: "vCard",
    icon: IdCard,
    description: "Share downloadable contact information.",
  },
  {
    id: "business",
    label: "Business",
    icon: Building2,
    description: "Share business contact details or a business page.",
  },
  {
    id: "phone",
    label: "Phone",
    icon: Phone,
    description: "Open the phone dialer.",
  },
  {
    id: "email",
    label: "Email",
    icon: Mail,
    description: "Compose an email with predefined details.",
  },
  {
    id: "sms",
    label: "SMS",
    icon: MessageSquare,
    description: "Compose a text message.",
  },
  {
    id: "facebook",
    label: "Facebook",
    icon: Facebook,
    description: "Open a Facebook profile or page.",
  },
  {
    id: "instagram",
    label: "Instagram",
    icon: Instagram,
    description: "Open an Instagram profile or post.",
  },
  {
    id: "social",
    label: "Social Media",
    icon: Share2,
    description: "Share a public social media links page.",
  },
  {
    id: "whatsapp",
    label: "WhatsApp",
    icon: MessageCircle,
    description: "Start a WhatsApp conversation.",
  },
  {
    id: "video",
    label: "Video",
    icon: Video,
    description: "Open a publicly accessible video.",
  },
  {
    id: "images",
    label: "Images",
    icon: Image,
    description: "Open an online image or gallery.",
  },
  {
    id: "mp3",
    label: "MP3",
    icon: Music,
    description: "Open a publicly accessible audio file.",
  },
  {
    id: "pdf",
    label: "PDF",
    icon: FileText,
    description: "Open an online PDF document.",
  },
  {
    id: "menu",
    label: "Menu",
    icon: Utensils,
    description: "Open a restaurant or digital menu.",
  },
  {
    id: "coupon",
    label: "Coupon",
    icon: Ticket,
    description: "Share a coupon code or redemption page.",
  },
  {
    id: "review",
    label: "Review",
    icon: Star,
    description: "Direct customers to a review page.",
  },
  {
    id: "forms",
    label: "Forms",
    icon: ClipboardList,
    description: "Open an online form or survey.",
  },
  {
    id: "wifi",
    label: "WiFi",
    icon: Wifi,
    description: "Share wireless network credentials.",
  },
  {
    id: "location",
    label: "Location",
    icon: MapPin,
    description: "Share geographic coordinates.",
  },
  {
    id: "event",
    label: "Event",
    icon: CalendarDays,
    description: "Share calendar event information.",
  },
  {
    id: "apps",
    label: "Apps",
    icon: Smartphone,
    description: "Open an application download page.",
  },
  {
    id: "text",
    label: "Plain Text",
    icon: Type,
    description: "Encode a plain text message.",
  },
] as const satisfies readonly QrCategory[];

function emptyContact(): QrContactFields {
  return {
    firstName: "",
    lastName: "",
    organization: "",
    jobTitle: "",
    phone: "",
    phoneCountry: DEFAULT_PHONE_COUNTRY,
    email: "",
    website: "",
    street: "",
    city: "",
    state: "",
    postalCode: "",
    country: "",
  };
}

export function createQrDefaults(): QrContentMap {
  return {
    url: {
      url: "https://marvedge.com/",
    },
    text: {
      text: "",
    },
    links: {
      title: "",
      links: [{ label: "", url: "" }],
      publicUrl: "",
    },
    vcard: emptyContact(),
    business: {
      ...emptyContact(),
      description: "",
      publicUrl: "",
    },
    phone: {
      phone: "",
      phoneCountry: DEFAULT_PHONE_COUNTRY,
    },
    email: {
      email: "",
      subject: "",
      message: "",
    },
    sms: {
      phone: "",
      phoneCountry: DEFAULT_PHONE_COUNTRY,
      message: "",
    },
    facebook: {
      url: "",
    },
    instagram: {
      url: "",
    },
    social: {
      title: "",
      links: [{ label: "", url: "" }],
      publicUrl: "",
    },
    whatsapp: {
      phone: "",
      phoneCountry: DEFAULT_PHONE_COUNTRY,
      message: "",
    },
    video: {
      url: "",
    },
    images: {
      url: "",
    },
    mp3: {
      url: "",
    },
    pdf: {
      url: "",
    },
    menu: {
      url: "",
    },
    coupon: {
      title: "",
      code: "",
      description: "",
      expiresAt: "",
      url: "",
    },
    review: {
      url: "",
    },
    forms: {
      url: "",
    },
    wifi: {
      ssid: "",
      password: "",
      encryption: "WPA",
      hidden: false,
    },
    location: {
      latitude: "",
      longitude: "",
    },
    event: {
      title: "",
      description: "",
      location: "",
      startsAt: "",
      endsAt: "",
      url: "",
    },
    apps: {
      url: "",
    },
  };
}

export function createQrContent(type: QrType): QrContent {
  const defaults = createQrDefaults();

  switch (type) {
    case "url":
      return { type, fields: defaults.url };
    case "text":
      return { type, fields: defaults.text };
    case "links":
      return { type, fields: defaults.links };
    case "vcard":
      return { type, fields: defaults.vcard };
    case "business":
      return { type, fields: defaults.business };
    case "phone":
      return { type, fields: defaults.phone };
    case "email":
      return { type, fields: defaults.email };
    case "sms":
      return { type, fields: defaults.sms };
    case "facebook":
      return { type, fields: defaults.facebook };
    case "instagram":
      return { type, fields: defaults.instagram };
    case "social":
      return { type, fields: defaults.social };
    case "whatsapp":
      return { type, fields: defaults.whatsapp };
    case "video":
      return { type, fields: defaults.video };
    case "images":
      return { type, fields: defaults.images };
    case "mp3":
      return { type, fields: defaults.mp3 };
    case "pdf":
      return { type, fields: defaults.pdf };
    case "menu":
      return { type, fields: defaults.menu };
    case "coupon":
      return { type, fields: defaults.coupon };
    case "review":
      return { type, fields: defaults.review };
    case "forms":
      return { type, fields: defaults.forms };
    case "wifi":
      return { type, fields: defaults.wifi };
    case "location":
      return { type, fields: defaults.location };
    case "event":
      return { type, fields: defaults.event };
    case "apps":
      return { type, fields: defaults.apps };
    default: {
      const exhaustive: never = type;
      throw new Error(`Unsupported QR category: ${exhaustive}`);
    }
  }
}
