import { SITE_URL } from "./tool-seo";

/**
 * Origin used for robots.txt and sitemap.xml. Uses PUBLIC_SITE_URL when it
 * is a valid http(s) URL (set per Vercel environment), otherwise the
 * canonical marketing domain.
 */
export function getPublicSiteOrigin(): string {
  const raw = process.env["PUBLIC_SITE_URL"]?.trim();
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.origin;
      }
    } catch {
      // fall through to the canonical domain
    }
  }
  return SITE_URL;
}
