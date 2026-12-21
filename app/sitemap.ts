import type { MetadataRoute } from "next";
import { getPublicTools } from "@/lib/tools";
import { getPublicSiteOrigin } from "@/lib/site-url";

/**
 * Serves /sitemap.xml with the home page, the public tool pages and the
 * link shortener policy pages. Disabled tools (for example the voiceover
 * generator while ENABLE_PUBLIC_VOICEOVER is off) are left out.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getPublicSiteOrigin();
  const lastModified = new Date();

  const toolPages = getPublicTools().map((tool) => ({
    url: `${origin}/${tool.slug}`,
    lastModified,
    changeFrequency: "monthly" as const,
    priority: 0.8,
  }));

  const staticPages = ["terms", "abuse-policy", "report"].map((path) => ({
    url: `${origin}/${path}`,
    lastModified,
    changeFrequency: "yearly" as const,
    priority: 0.3,
  }));

  return [
    { url: origin, lastModified, changeFrequency: "weekly", priority: 1 },
    ...toolPages,
    ...staticPages,
  ];
}
