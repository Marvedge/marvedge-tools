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

export default function DynamicToolPage({ params }: Props) {
  return (
    <Suspense fallback={null}>
      <ToolPageContent params={params} />
    </Suspense>
  );
}
