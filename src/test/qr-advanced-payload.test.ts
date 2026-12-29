import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import { buildQrPayload } from "../lib/qr-advanced-payload";
import type { QrContent, QrContactFields } from "../lib/qr-types";

const contact: QrContactFields = {
  firstName: "John",
  lastName: "Doe",
  organization: "Marvedge",
  jobTitle: "Developer",
  phone: "+919876543210",
  email: "john@example.com",
  website: "https://example.com",
  street: "Main Street",
  city: "Bhopal",
  state: "Madhya Pradesh",
  postalCode: "462001",
  country: "India",
};

const validCases: {
  content: QrContent;
  expected: string;
}[] = [
  {
    content: {
      type: "url",
      fields: { url: "example.com" },
    },
    expected: "https://example.com/",
  },
  {
    content: {
      type: "text",
      fields: { text: "Hello Marvedge" },
    },
    expected: "Hello Marvedge",
  },
  {
    content: {
      type: "links",
      fields: {
        title: "My Links",
        links: [],
        publicUrl: "https://example.com/links",
      },
    },
    expected: "https://example.com/links",
  },
  {
    content: {
      type: "vcard",
      fields: contact,
    },
    expected: "BEGIN:VCARD",
  },
  {
    content: {
      type: "business",
      fields: {
        ...contact,
        description: "Software company",
        publicUrl: "",
      },
    },
    expected: "NOTE:Software company",
  },
  {
    content: {
      type: "phone",
      fields: { phone: "+91 98765 43210" },
    },
    expected: "tel:+919876543210",
  },
  {
    content: {
      type: "email",
      fields: {
        email: "john@example.com",
        subject: "Hello World",
        message: "Test message",
      },
    },
    expected: "mailto:john@example.com?subject=Hello%20World&body=Test%20message",
  },
  {
    content: {
      type: "sms",
      fields: {
        phone: "+919876543210",
        message: "Hello",
      },
    },
    expected: "SMSTO:+919876543210:Hello",
  },
  {
    content: {
      type: "facebook",
      fields: {
        url: "https://facebook.com/example",
      },
    },
    expected: "https://facebook.com/example",
  },
  {
    content: {
      type: "instagram",
      fields: {
        url: "https://instagram.com/example",
      },
    },
    expected: "https://instagram.com/example",
  },
  {
    content: {
      type: "social",
      fields: {
        title: "Social Profiles",
        links: [],
        publicUrl: "https://example.com/social",
      },
    },
    expected: "https://example.com/social",
  },
  {
    content: {
      type: "whatsapp",
      fields: {
        phone: "+919876543210",
        message: "Hello World",
      },
    },
    expected: "https://wa.me/919876543210?text=Hello%20World",
  },
  {
    content: {
      type: "video",
      fields: {
        url: "https://example.com/video.mp4",
      },
    },
    expected: "https://example.com/video.mp4",
  },
  {
    content: {
      type: "images",
      fields: {
        url: "https://example.com/image.png",
      },
    },
    expected: "https://example.com/image.png",
  },
  {
    content: {
      type: "mp3",
      fields: {
        url: "https://example.com/audio.mp3",
      },
    },
    expected: "https://example.com/audio.mp3",
  },
  {
    content: {
      type: "pdf",
      fields: {
        url: "https://example.com/document.pdf",
      },
    },
    expected: "https://example.com/document.pdf",
  },
  {
    content: {
      type: "menu",
      fields: {
        url: "https://example.com/menu",
      },
    },
    expected: "https://example.com/menu",
  },
  {
    content: {
      type: "coupon",
      fields: {
        title: "Summer Sale",
        code: "SAVE20",
        description: "20 percent discount",
        expiresAt: "2027-06-30",
        url: "",
      },
    },
    expected: "Coupon code: SAVE20",
  },
  {
    content: {
      type: "review",
      fields: {
        url: "https://example.com/review",
      },
    },
    expected: "https://example.com/review",
  },
  {
    content: {
      type: "forms",
      fields: {
        url: "https://example.com/form",
      },
    },
    expected: "https://example.com/form",
  },
  {
    content: {
      type: "wifi",
      fields: {
        ssid: "Marvedge",
        password: "password123",
        encryption: "WPA",
        hidden: false,
      },
    },
    expected: "WIFI:T:WPA;S:Marvedge;P:password123;H:false;;",
  },
  {
    content: {
      type: "location",
      fields: {
        latitude: "23.2599",
        longitude: "77.4126",
      },
    },
    expected: "geo:23.2599,77.4126",
  },
  {
    content: {
      type: "event",
      fields: {
        title: "Team Meeting",
        description: "Project discussion",
        location: "Office",
        startsAt: "2027-01-10T10:00:00Z",
        endsAt: "2027-01-10T11:00:00Z",
        url: "",
      },
    },
    expected: "DTSTART:20270110T100000Z",
  },
  {
    content: {
      type: "apps",
      fields: {
        url: "https://example.com/app",
      },
    },
    expected: "https://example.com/app",
  },
];

describe("QR payload generation", () => {
  it.each(validCases)("generates a valid payload for $content.type", ({ content, expected }) => {
    const result = buildQrPayload(content);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }

    expect(result.payload).toContain(expected);
  });

  it.each(validCases)("creates a QR matrix for $content.type", ({ content }) => {
    const result = buildQrPayload(content);

    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }

    const qr = QRCode.create(result.payload, {
      errorCorrectionLevel: "M",
    });

    expect(qr.modules.size).toBeGreaterThanOrEqual(21);
    expect(qr.modules.data.length).toBe(qr.modules.size * qr.modules.size);
  });
});

const invalidCases: {
  name: string;
  content: QrContent;
  field: string;
}[] = [
  {
    name: "empty website",
    content: {
      type: "url",
      fields: { url: "" },
    },
    field: "url",
  },
  {
    name: "unsafe URL protocol",
    content: {
      type: "url",
      fields: { url: "javascript:alert(1)" },
    },
    field: "url",
  },
  {
    name: "blank text",
    content: {
      type: "text",
      fields: { text: "   " },
    },
    field: "text",
  },
  {
    name: "invalid phone number",
    content: {
      type: "phone",
      fields: { phone: "abc123" },
    },
    field: "phone",
  },
  {
    name: "invalid email address",
    content: {
      type: "email",
      fields: {
        email: "invalid-email",
        subject: "",
        message: "",
      },
    },
    field: "email",
  },
  {
    name: "invalid WhatsApp phone number",
    content: {
      type: "whatsapp",
      fields: {
        phone: "1234567",
        message: "",
      },
    },
    field: "phone",
  },
  {
    name: "incorrect Facebook domain",
    content: {
      type: "facebook",
      fields: {
        url: "https://facebook.com.example.com",
      },
    },
    field: "url",
  },
  {
    name: "incorrect Instagram domain",
    content: {
      type: "instagram",
      fields: {
        url: "https://example.com",
      },
    },
    field: "url",
  },
  {
    name: "localhost media URL",
    content: {
      type: "video",
      fields: {
        url: "http://localhost:3000/video.mp4",
      },
    },
    field: "url",
  },
  {
    name: "private network PDF URL",
    content: {
      type: "pdf",
      fields: {
        url: "http://192.168.1.10/document.pdf",
      },
    },
    field: "url",
  },
  {
    name: "missing WiFi network name",
    content: {
      type: "wifi",
      fields: {
        ssid: "",
        password: "password123",
        encryption: "WPA",
        hidden: false,
      },
    },
    field: "ssid",
  },
  {
    name: "missing WiFi password",
    content: {
      type: "wifi",
      fields: {
        ssid: "Marvedge",
        password: "",
        encryption: "WPA",
        hidden: false,
      },
    },
    field: "password",
  },
  {
    name: "invalid latitude",
    content: {
      type: "location",
      fields: {
        latitude: "100",
        longitude: "77",
      },
    },
    field: "latitude",
  },
  {
    name: "invalid longitude",
    content: {
      type: "location",
      fields: {
        latitude: "23",
        longitude: "200",
      },
    },
    field: "longitude",
  },
  {
    name: "event ending before start",
    content: {
      type: "event",
      fields: {
        title: "Meeting",
        description: "",
        location: "",
        startsAt: "2027-01-10T11:00:00Z",
        endsAt: "2027-01-10T10:00:00Z",
        url: "",
      },
    },
    field: "endsAt",
  },
  {
    name: "multiple links without hosting",
    content: {
      type: "links",
      fields: {
        title: "Links",
        links: [
          {
            label: "Website",
            url: "https://example.com",
          },
          {
            label: "Blog",
            url: "https://example.com/blog",
          },
        ],
        publicUrl: "",
      },
    },
    field: "publicUrl",
  },
  {
    name: "missing contact name",
    content: {
      type: "vcard",
      fields: {
        ...contact,
        firstName: "",
        lastName: "",
        organization: "",
      },
    },
    field: "firstName",
  },
  {
    name: "missing coupon code",
    content: {
      type: "coupon",
      fields: {
        title: "Sale",
        code: "",
        description: "",
        expiresAt: "",
        url: "",
      },
    },
    field: "code",
  },
];

describe("QR payload validation", () => {
  it.each(invalidCases)("rejects $name", ({ content, field }) => {
    const result = buildQrPayload(content);

    expect(result.ok).toBe(false);

    if (result.ok) {
      throw new Error("Invalid input was accepted.");
    }

    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ field })]));
  });
});

describe("QR special characters and edge cases", () => {
  it("preserves Unicode text", () => {
    const text = "Hello \u0928\u092E\u0938\u094D\u0924\u0947";

    expect(
      buildQrPayload({
        type: "text",
        fields: { text },
      }),
    ).toEqual({
      ok: true,
      payload: text,
      warnings: [],
    });
  });

  it("escapes reserved WiFi characters", () => {
    const result = buildQrPayload({
      type: "wifi",
      fields: {
        ssid: "Office;Guest",
        password: "pass:word",
        encryption: "WPA",
        hidden: true,
      },
    });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.payload).toContain("S:Office\\;Guest;");
      expect(result.payload).toContain("P:pass\\:word;");
      expect(result.payload).toContain("H:true;");
    }
  });

  it("supports open WiFi networks", () => {
    const result = buildQrPayload({
      type: "wifi",
      fields: {
        ssid: "Guest",
        password: "",
        encryption: "nopass",
        hidden: false,
      },
    });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.payload).toContain("T:nopass;");
      expect(result.payload).toContain("P:;");
    }
  });

  it("escapes vCard separators", () => {
    const result = buildQrPayload({
      type: "vcard",
      fields: {
        ...contact,
        organization: "Marvedge, Inc; India",
      },
    });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.payload).toContain("ORG:Marvedge\\, Inc\\; India");
    }
  });

  it("encodes email query parameters", () => {
    const result = buildQrPayload({
      type: "email",
      fields: {
        email: "john@example.com",
        subject: "A & B",
        message: "Hello? #Test",
      },
    });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.payload).toContain("subject=A%20%26%20B");
      expect(result.payload).toContain("body=Hello%3F%20%23Test");
    }
  });

  it("accepts zero geographic coordinates", () => {
    expect(
      buildQrPayload({
        type: "location",
        fields: {
          latitude: "0",
          longitude: "0",
        },
      }),
    ).toEqual({
      ok: true,
      payload: "geo:0,0",
      warnings: [],
    });
  });

  it("supports a single link without a landing page", () => {
    const result = buildQrPayload({
      type: "links",
      fields: {
        title: "Website",
        links: [
          {
            label: "Home",
            url: "https://example.com",
          },
        ],
        publicUrl: "",
      },
    });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.payload).toBe("https://example.com/");
    }
  });

  it("warns about public media accessibility", () => {
    const result = buildQrPayload({
      type: "pdf",
      fields: {
        url: "https://example.com/document.pdf",
      },
    });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.warnings.length).toBeGreaterThan(0);
    }
  });
});

describe("Official validation integration", () => {
  it("normalizes an Indian national phone number", () => {
    expect(
      buildQrPayload({
        type: "phone",
        fields: { phone: "9876543210" },
      }),
    ).toMatchObject({
      ok: true,
      payload: "tel:+919876543210",
    });
  });

  it("normalizes a US international phone number", () => {
    expect(
      buildQrPayload({
        type: "phone",
        fields: { phone: "+1 202 555 0123" },
      }),
    ).toMatchObject({
      ok: true,
      payload: "tel:+12025550123",
    });
  });

  it("normalizes national WhatsApp numbers", () => {
    expect(
      buildQrPayload({
        type: "whatsapp",
        fields: {
          phone: "9876543210",
          message: "Hello",
        },
      }),
    ).toMatchObject({
      ok: true,
      payload: "https://wa.me/919876543210?text=Hello",
    });
  });

  it("normalizes national SMS numbers", () => {
    expect(
      buildQrPayload({
        type: "sms",
        fields: {
          phone: "9876543210",
          message: "Hello",
        },
      }),
    ).toMatchObject({
      ok: true,
      payload: "SMSTO:+919876543210:Hello",
    });
  });

  it("rejects oversized QR payloads", () => {
    expect(
      buildQrPayload({
        type: "text",
        fields: { text: "x".repeat(10000) },
      }),
    ).toMatchObject({
      ok: false,
      errors: [
        expect.objectContaining({ field: "capacity" }),
      ],
    });
  });

  it("respects the requested error correction level", () => {
    const content: QrContent = {
      type: "text",
      fields: { text: "x".repeat(2000) },
    };

    expect(buildQrPayload(content, "L").ok).toBe(true);
    expect(buildQrPayload(content, "H").ok).toBe(false);
  });

  it("rejects URLs containing embedded credentials", () => {
    expect(
      buildQrPayload({
        type: "url",
        fields: {
          url: "https://user:pass@example.com",
        },
      }),
    ).toMatchObject({
      ok: false,
      errors: [
        expect.objectContaining({ field: "url" }),
      ],
    });
  });

  it("rejects malformed single-label website addresses", () => {
    expect(
      buildQrPayload({
        type: "url",
        fields: { url: "not-a-domain" },
      }),
    ).toMatchObject({
      ok: false,
      errors: [
        expect.objectContaining({ field: "url" }),
      ],
    });
  });
});
