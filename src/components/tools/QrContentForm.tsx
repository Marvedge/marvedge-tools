import type { ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { QrContent, QrContactFields, QrLinkItem, QrValidationIssue } from "../../lib/qr-types";
import { Btn, ErrorNote, Field, inputCls } from "./ui";
import { PhoneCountryInput } from "./PhoneCountryInput";
import { DEFAULT_PHONE_COUNTRY, type CountryCode } from "../../lib/qr-phone";

interface QrContentFormProps {
  content: QrContent;
  onChange: (content: QrContent) => void;
  errors?: QrValidationIssue[];
  warnings?: string[];
}

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  multiline?: boolean;
  hint?: string;
}

function TextField({
  label,
  value,
  onChange,
  placeholder = "",
  type = "text",
  multiline = false,
  hint = "",
}: TextFieldProps) {
  return (
    <Field label={label} hint={hint}>
      {multiline ? (
        <textarea
          className={`${inputCls} min-h-24 resize-y`}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          rows={4}
        />
      ) : (
        <input
          className={inputCls}
          type={type}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
        />
      )}
    </Field>
  );
}

interface QrPhoneFieldProps {
  label: string;
  phone: string;
  country?: CountryCode;
  onPhoneChange: (phone: string) => void;
  onCountryChange: (country: CountryCode) => void;
}

function QrPhoneField({
  label,
  phone,
  country,
  onPhoneChange,
  onCountryChange,
}: QrPhoneFieldProps) {
  return (
    <Field
      label={label}
      hint="Select a country code or enter an international number."
    >
      <PhoneCountryInput
        country={country ?? DEFAULT_PHONE_COUNTRY}
        onCountryChange={onCountryChange}
        value={phone}
        onChange={onPhoneChange}
        ariaLabel={label}
      />
    </Field>
  );
}

const contactFields: {
  key: Exclude<keyof QrContactFields, "phoneCountry">;
  label: string;
  placeholder: string;
  type?: string;
}[] = [
  {
    key: "firstName",
    label: "First name",
    placeholder: "John",
  },
  {
    key: "lastName",
    label: "Last name",
    placeholder: "Doe",
  },
  {
    key: "organization",
    label: "Organization",
    placeholder: "Company name",
  },
  {
    key: "jobTitle",
    label: "Job title",
    placeholder: "Software Developer",
  },
  {
    key: "phone",
    label: "Phone number",
    placeholder: "+919876543210",
    type: "tel",
  },
  {
    key: "email",
    label: "Email address",
    placeholder: "name@example.com",
    type: "email",
  },
  {
    key: "website",
    label: "Website",
    placeholder: "https://example.com",
  },
  {
    key: "street",
    label: "Street address",
    placeholder: "Street address",
  },
  {
    key: "city",
    label: "City",
    placeholder: "City",
  },
  {
    key: "state",
    label: "State",
    placeholder: "State",
  },
  {
    key: "postalCode",
    label: "Postal code",
    placeholder: "Postal code",
  },
  {
    key: "country",
    label: "Country",
    placeholder: "Country",
  },
];

function ContactFields({
  fields,
  onChange,
}: {
  fields: QrContactFields;
  onChange: (fields: QrContactFields) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {contactFields.map((field) =>
        field.key === "phone" ? (
          <QrPhoneField
            key={field.key}
            label={field.label}
            phone={fields.phone}
            country={fields.phoneCountry}
            onPhoneChange={(phone) =>
              onChange({ ...fields, phone })
            }
            onCountryChange={(phoneCountry) =>
              onChange({ ...fields, phoneCountry })
            }
          />
        ) : (
          <TextField
            key={field.key}
            label={field.label}
            value={fields[field.key]}
            placeholder={field.placeholder}
            type={field.type ?? "text"}
            onChange={(value) =>
              onChange({
                ...fields,
                [field.key]: value,
              })
            }
          />
        ),
      )}
    </div>
  );
}

function InfoNote({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-4 py-3 text-xs leading-relaxed text-[#4A4740]">
      {children}
    </div>
  );
}

function LinkFields({
  links,
  onChange,
}: {
  links: QrLinkItem[];
  onChange: (links: QrLinkItem[]) => void;
}) {
  const update = (index: number, key: keyof QrLinkItem, value: string) => {
    onChange(links.map((link, i) => (i === index ? { ...link, [key]: value } : link)));
  };

  return (
    <div className="grid gap-3">
      {links.map((link, index) => (
        <div key={index} className="grid gap-3 rounded-xl border border-[#D6CCB5] p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-[#000000]">Link {index + 1}</span>

            <button
              type="button"
              aria-label={`Remove link ${index + 1}`}
              disabled={links.length <= 1}
              className="rounded-lg p-2 text-[#4A4740] hover:bg-[#E8DFCA] disabled:opacity-40"
              onClick={() => onChange(links.filter((_, i) => i !== index))}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>

          <TextField
            label="Link label"
            value={link.label}
            placeholder="My website"
            onChange={(value) => update(index, "label", value)}
          />

          <TextField
            label="Link URL"
            value={link.url}
            placeholder="https://example.com"
            onChange={(value) => update(index, "url", value)}
          />
        </div>
      ))}

      <Btn
        variant="ghost"
        disabled={links.length >= 20}
        onClick={() => onChange([...links, { label: "", url: "" }])}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add link
      </Btn>
    </div>
  );
}

const urlLabels = {
  url: "Website URL",
  facebook: "Facebook URL",
  instagram: "Instagram URL",
  video: "Public video URL",
  images: "Public image or gallery URL",
  mp3: "Public audio URL",
  pdf: "Public PDF URL",
  menu: "Public menu URL",
  review: "Review page URL",
  forms: "Public form URL",
  apps: "App download URL",
};

function ContentFields({
  content,
  onChange,
}: {
  content: QrContent;
  onChange: (content: QrContent) => void;
}) {
  switch (content.type) {
    case "url":
    case "facebook":
    case "instagram":
    case "video":
    case "images":
    case "mp3":
    case "pdf":
    case "menu":
    case "review":
    case "forms":
    case "apps":
      return (
        <div className="grid gap-3">
          <TextField
            label={urlLabels[content.type]}
            value={content.fields.url}
            placeholder="https://example.com"
            onChange={(url) =>
              onChange({
                type: content.type,
                fields: { url },
              })
            }
          />

          {content.type !== "url" && (
            <InfoNote>
              Use an accessible online URL. Local files and private links may not open on another
              device.
            </InfoNote>
          )}
        </div>
      );

    case "text":
      return (
        <TextField
          label="Your text"
          value={content.fields.text}
          placeholder="Enter the text to encode"
          multiline
          onChange={(text) =>
            onChange({
              type: "text",
              fields: { text },
            })
          }
        />
      );

    case "links":
    case "social": {
      const { type, fields } = content;

      return (
        <div className="grid gap-4">
          <TextField
            label="Public landing-page URL"
            value={fields.publicUrl}
            placeholder="https://example.com/my-links"
            onChange={(publicUrl) =>
              onChange({
                type,
                fields: { ...fields, publicUrl },
              })
            }
          />

          <InfoNote>
            A public landing-page URL is required for multiple clickable links. This tool does not
            currently publish or host landing pages. If a landing-page URL is supplied, only that
            URL is encoded.
          </InfoNote>

          {!fields.publicUrl.trim() && (
            <>
              <LinkFields
                links={fields.links}
                onChange={(links) =>
                  onChange({
                    type,
                    fields: { ...fields, links },
                  })
                }
              />

              <InfoNote>
                A single link can be encoded directly. Additional links require a hosted page. Link
                labels are not encoded.
              </InfoNote>
            </>
          )}
        </div>
      );
    }

    case "vcard":
      return (
        <ContactFields
          fields={content.fields}
          onChange={(fields) => onChange({ type: "vcard", fields })}
        />
      );

    case "business": {
      const fields = content.fields;

      return (
        <div className="grid gap-4">
          <TextField
            label="Business page URL (optional)"
            value={fields.publicUrl}
            placeholder="https://example.com/business"
            onChange={(publicUrl) =>
              onChange({
                type: "business",
                fields: { ...fields, publicUrl },
              })
            }
          />

          {fields.publicUrl.trim() ? (
            <InfoNote>
              The QR code will open your business page. Contact details are not encoded in URL mode.
            </InfoNote>
          ) : (
            <>
              <ContactFields
                fields={fields}
                onChange={(contact) =>
                  onChange({
                    type: "business",
                    fields: { ...fields, ...contact },
                  })
                }
              />

              <TextField
                label="Business description"
                value={fields.description}
                multiline
                onChange={(description) =>
                  onChange({
                    type: "business",
                    fields: { ...fields, description },
                  })
                }
              />
            </>
          )}
        </div>
      );
    }

    case "phone":
      return (
        <QrPhoneField
          label="Phone number"
          phone={content.fields.phone}
          country={content.fields.phoneCountry}
          onPhoneChange={(phone) =>
            onChange({
              type: "phone",
              fields: { ...content.fields, phone },
            })
          }
          onCountryChange={(phoneCountry) =>
            onChange({
              type: "phone",
              fields: { ...content.fields, phoneCountry },
            })
          }
        />
      );

    case "email": {
      const fields = content.fields;

      return (
        <div className="grid gap-3">
          <TextField
            label="Recipient email"
            type="email"
            value={fields.email}
            placeholder="name@example.com"
            onChange={(email) =>
              onChange({
                type: "email",
                fields: { ...fields, email },
              })
            }
          />

          <TextField
            label="Subject"
            value={fields.subject}
            placeholder="Email subject"
            onChange={(subject) =>
              onChange({
                type: "email",
                fields: { ...fields, subject },
              })
            }
          />

          <TextField
            label="Message"
            value={fields.message}
            multiline
            onChange={(message) =>
              onChange({
                type: "email",
                fields: { ...fields, message },
              })
            }
          />
        </div>
      );
    }

    case "sms":
    case "whatsapp": {
      const { type, fields } = content;

      return (
        <div className="grid gap-3">
          <QrPhoneField
            label="Phone number"
            phone={fields.phone}
            country={fields.phoneCountry}
            onPhoneChange={(phone) =>
              onChange({
                type,
                fields: { ...fields, phone },
              })
            }
            onCountryChange={(phoneCountry) =>
              onChange({
                type,
                fields: { ...fields, phoneCountry },
              })
            }
          />

          <TextField
            label="Predefined message"
            value={fields.message}
            multiline
            onChange={(message) =>
              onChange({
                type,
                fields: { ...fields, message },
              })
            }
          />
        </div>
      );
    }

    case "wifi": {
      const fields = content.fields;

      return (
        <div className="grid gap-3">
          <TextField
            label="Network name (SSID)"
            value={fields.ssid}
            placeholder="My WiFi"
            onChange={(ssid) =>
              onChange({
                type: "wifi",
                fields: { ...fields, ssid },
              })
            }
          />

          <Field label="Encryption">
            <select
              className={inputCls}
              value={fields.encryption}
              onChange={(e) => {
                const encryption = e.target.value;

                if (encryption === "WPA" || encryption === "WEP" || encryption === "nopass") {
                  onChange({
                    type: "wifi",
                    fields: { ...fields, encryption },
                  });
                }
              }}
            >
              <option value="WPA">WPA / WPA2</option>
              <option value="WEP">WEP</option>
              <option value="nopass">No password</option>
            </select>
          </Field>

          {fields.encryption !== "nopass" && (
            <TextField
              label="WiFi password"
              value={fields.password}
              type="password"
              onChange={(password) =>
                onChange({
                  type: "wifi",
                  fields: { ...fields, password },
                })
              }
            />
          )}

          <label className="flex items-center gap-2 text-sm text-[#000000]">
            <input
              type="checkbox"
              className="accent-[#000000]"
              checked={fields.hidden}
              onChange={(e) =>
                onChange({
                  type: "wifi",
                  fields: {
                    ...fields,
                    hidden: e.target.checked,
                  },
                })
              }
            />
            Hidden network
          </label>

          <InfoNote>
            Anyone who scans this QR code can read the encoded network credentials.
          </InfoNote>
        </div>
      );
    }

    case "location": {
      const fields = content.fields;

      return (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label="Latitude"
              value={fields.latitude}
              placeholder="23.2599"
              hint="Between -90 and 90"
              onChange={(latitude) =>
                onChange({
                  type: "location",
                  fields: { ...fields, latitude },
                })
              }
            />

            <TextField
              label="Longitude"
              value={fields.longitude}
              placeholder="77.4126"
              hint="Between -180 and 180"
              onChange={(longitude) =>
                onChange({
                  type: "location",
                  fields: { ...fields, longitude },
                })
              }
            />
          </div>

          <InfoNote>Enter geographic coordinates in decimal degrees to share a location.</InfoNote>
        </div>
      );
    }

    case "coupon": {
      const fields = content.fields;

      return (
        <div className="grid gap-3">
          <TextField
            label="Redemption page URL (optional)"
            value={fields.url}
            placeholder="https://example.com/coupon"
            onChange={(url) =>
              onChange({
                type: "coupon",
                fields: { ...fields, url },
              })
            }
          />

          {fields.url.trim() ? (
            <InfoNote>Only the redemption page URL will be encoded.</InfoNote>
          ) : (
            <>
              <TextField
                label="Coupon title"
                value={fields.title}
                placeholder="Special offer"
                onChange={(title) =>
                  onChange({
                    type: "coupon",
                    fields: { ...fields, title },
                  })
                }
              />

              <TextField
                label="Coupon code"
                value={fields.code}
                placeholder="SAVE20"
                onChange={(code) =>
                  onChange({
                    type: "coupon",
                    fields: { ...fields, code },
                  })
                }
              />

              <TextField
                label="Description"
                value={fields.description}
                multiline
                onChange={(description) =>
                  onChange({
                    type: "coupon",
                    fields: { ...fields, description },
                  })
                }
              />

              <TextField
                label="Expiry date"
                type="date"
                value={fields.expiresAt}
                onChange={(expiresAt) =>
                  onChange({
                    type: "coupon",
                    fields: { ...fields, expiresAt },
                  })
                }
              />

              <InfoNote>
                This mode encodes coupon information as text. It does not enforce coupon expiry or
                redemption rules.
              </InfoNote>
            </>
          )}
        </div>
      );
    }

    case "event": {
      const fields = content.fields;

      return (
        <div className="grid gap-3">
          <TextField
            label="Event title"
            value={fields.title}
            placeholder="Team meeting"
            onChange={(title) =>
              onChange({
                type: "event",
                fields: { ...fields, title },
              })
            }
          />

          <TextField
            label="Event description"
            value={fields.description}
            multiline
            onChange={(description) =>
              onChange({
                type: "event",
                fields: { ...fields, description },
              })
            }
          />

          <TextField
            label="Event location"
            value={fields.location}
            placeholder="Venue or address"
            onChange={(location) =>
              onChange({
                type: "event",
                fields: { ...fields, location },
              })
            }
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label="Start date and time"
              type="datetime-local"
              value={fields.startsAt}
              onChange={(startsAt) =>
                onChange({
                  type: "event",
                  fields: { ...fields, startsAt },
                })
              }
            />

            <TextField
              label="End date and time"
              type="datetime-local"
              value={fields.endsAt}
              onChange={(endsAt) =>
                onChange({
                  type: "event",
                  fields: { ...fields, endsAt },
                })
              }
            />
          </div>

          <TextField
            label="Event website (optional)"
            value={fields.url}
            placeholder="https://example.com/event"
            onChange={(url) =>
              onChange({
                type: "event",
                fields: { ...fields, url },
              })
            }
          />

          <InfoNote>
            Event times use your device&apos;s local time zone and are converted to UTC when encoded.
            Calendar import support depends on the scanner.
          </InfoNote>
        </div>
      );
    }

    default: {
      const exhaustive: never = content;
      void exhaustive;
      return null;
    }
  }
}

export function QrContentForm({
  content,
  onChange,
  errors = [],
  warnings = [],
}: QrContentFormProps) {
  return (
    <div className="grid min-w-0 gap-4">
      <ContentFields content={content} onChange={onChange} />

      {errors.length > 0 && <ErrorNote msg={errors.map((error) => error.message).join(" ")} />}

      {warnings.length > 0 && (
        <div className="grid gap-2" aria-live="polite">
          {warnings.map((warning, index) => (
            <InfoNote key={index}>{warning}</InfoNote>
          ))}
        </div>
      )}
    </div>
  );
}
