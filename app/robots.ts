import type { MetadataRoute } from "next";
import { getPublicSiteOrigin } from "@/lib/site-url";

/**
 * Serves /robots.txt. Without this file the request fell through to the
 * [slug] route and returned the home page with HTTP 200.
 */
export default function robots(): MetadataRoute.Robots {
  const origin = getPublicSiteOrigin();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/admin", "/go/"],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
