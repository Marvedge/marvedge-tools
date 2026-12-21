import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPublicTools, isToolPubliclyEnabled, resolvePublicTool, tools } from "@/lib/tools";
import { isPublicVoiceoverEnabled } from "@/lib/voiceover/config";
import { getToolSeo, buildToolJsonLd } from "@/lib/tool-seo";
import { toolFaqs } from "@/lib/tool-faqs";
import { ToolPage } from "@/components/ToolPage";

export const maxDuration = 60;

export function generateStaticParams() {
  return getPublicTools().map((t) => ({
    slug: t.slug,
  }));
}

type Props = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const voiceoverEnabled = isPublicVoiceoverEnabled();
  const tool = tools.find((t) => t.slug === slug);
  if (!tool || !isToolPubliclyEnabled(slug, voiceoverEnabled)) return {};
  const seo = getToolSeo(slug);

  return {
    title: seo.seoTitle,
    description: seo.metaDescription,
    openGraph: {
      title: seo.seoTitle,
      description: seo.metaDescription,
      type: "website",
      url: `https://marvedge.com/${slug}`,
      siteName: "Marvedge",
    },
    twitter: {
      card: "summary_large_image",
      title: seo.seoTitle,
      description: seo.metaDescription,
    },
  };
}

async function ToolPageContent({ params }: Props) {
  const { slug } = await params;
  const voiceoverEnabled = isPublicVoiceoverEnabled();
  const tool = resolvePublicTool(slug, voiceoverEnabled);
  if (!tool) notFound();

  const seo = getToolSeo(slug);
  const faqs = toolFaqs[slug] ?? [];
  const jsonLd = buildToolJsonLd(tool, seo, faqs);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <ToolPage tool={tool} voiceoverEnabled={voiceoverEnabled} />
    </>
  );
}

export default async function DynamicToolPage({ params }: Props) {
  // Check the slug before the Suspense boundary. notFound() inside the
  // boundary runs after the 200 status is already streamed, so unknown
  // paths (and /robots.txt, /sitemap.xml before they existed) returned a
  // soft 404: HTTP 200 with the home page.
  const { slug } = await params;
  if (!resolvePublicTool(slug, isPublicVoiceoverEnabled())) notFound();

  return (
    <Suspense fallback={null}>
      <ToolPageContent params={params} />
    </Suspense>
  );
}
