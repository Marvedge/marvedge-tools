import { describe, expect, it } from "vitest";
import { buildQrPayload } from "../lib/qr-advanced-payload";
import { createQrContent } from "../lib/qr-config";
import type { QrContent } from "../lib/qr-types";
import type { CountryCode } from "../lib/qr-phone";

function getPayload(content: QrContent): string {
  const result = buildQrPayload(content);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }

  return result.payload;
}

describe("International QR phone numbers", () => {
  const countries: {
    country: CountryCode;
    national: string;
    international: string;
  }[] = [
    {
      country: "IN",
      national: "9876543210",
      international: "+919876543210",
    },
    {
      country: "US",
      national: "2025550123",
      international: "+12025550123",
    },
    {
      country: "GB",
      national: "07911123456",
      international: "+447911123456",
    },
    {
      country: "DE",
      national: "030123456",
      international: "+4930123456",
    },
    {
      country: "AU",
      national: "0412345678",
      international: "+61412345678",
    },
  ];

  it.each(countries)(
    "normalizes $country national phone numbers",
    ({ country, national, international }) => {
      expect(
        getPayload({
          type: "phone",
          fields: {
            phone: national,
            phoneCountry: country,
          },
        }),
      ).toBe(`tel:${international}`);
    },
  );

  it.each(countries)(
    "normalizes $country SMS numbers",
    ({ country, national, international }) => {
      expect(
        getPayload({
          type: "sms",
          fields: {
            phone: national,
            phoneCountry: country,
            message: "Hello",
          },
        }),
      ).toBe(`SMSTO:${international}:Hello`);
    },
  );

  it.each(countries)(
    "normalizes $country WhatsApp numbers",
    ({ country, national, international }) => {
      expect(
        getPayload({
          type: "whatsapp",
          fields: {
            phone: national,
            phoneCountry: country,
            message: "Hello",
          },
        }),
      ).toBe(
        `https://wa.me/${international.slice(1)}?text=Hello`,
      );
    },
  );

  it.each(countries)(
    "normalizes $country vCard numbers",
    ({ country, national, international }) => {
      const content = createQrContent("vcard");

      if (content.type !== "vcard") {
        throw new Error("Incorrect vCard defaults");
      }

      const payload = getPayload({
        type: "vcard",
        fields: {
          ...content.fields,
          firstName: "Test",
          lastName: "Contact",
          phone: national,
          phoneCountry: country,
        },
      });

      expect(payload).toContain(international);
      expect(payload).toContain("BEGIN:VCARD");
    },
  );

  it.each(countries)(
    "normalizes $country business contact numbers",
    ({ country, national, international }) => {
      const content = createQrContent("business");

      if (content.type !== "business") {
        throw new Error("Incorrect business defaults");
      }

      const payload = getPayload({
        type: "business",
        fields: {
          ...content.fields,
          organization: "Test Business",
          phone: national,
          phoneCountry: country,
        },
      });

      expect(payload).toContain(international);
      expect(payload).toContain("BEGIN:VCARD");
    },
  );

  it("preserves explicit international numbers", () => {
    expect(
      getPayload({
        type: "phone",
        fields: {
          phone: "+12025550123",
          phoneCountry: "IN",
        },
      }),
    ).toBe("tel:+12025550123");
  });

  it("preserves India as the backward-compatible default", () => {
    expect(
      getPayload({
        type: "phone",
        fields: {
          phone: "9876543210",
        },
      }),
    ).toBe("tel:+919876543210");
  });

  it("rejects invalid national numbers", () => {
    const result = buildQrPayload({
      type: "phone",
      fields: {
        phone: "123",
        phoneCountry: "US",
      },
    });

    expect(result.ok).toBe(false);
  });

  it("rejects alphabetic phone numbers", () => {
    const result = buildQrPayload({
      type: "phone",
      fields: {
        phone: "invalid-number",
        phoneCountry: "GB",
      },
    });

    expect(result.ok).toBe(false);
  });

  it.each([
    "phone",
    "sms",
    "whatsapp",
    "vcard",
    "business",
  ] as const)("initializes %s with India as default", (type) => {
    const content = createQrContent(type);

    expect(content.fields).toHaveProperty("phoneCountry", "IN");
  });

  it("keeps contact address country separate from phone country", () => {
    const content = createQrContent("vcard");

    if (content.type !== "vcard") {
      throw new Error("Incorrect vCard defaults");
    }

    const payload = getPayload({
      type: "vcard",
      fields: {
        ...content.fields,
        firstName: "Test",
        phone: "2025550123",
        phoneCountry: "US",
        country: "India",
      },
    });

    expect(payload).toContain("+12025550123");
    expect(payload).toContain("India");
  });
});
