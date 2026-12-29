import type { Metadata } from "next";
import { ForgotPasswordCard } from "@/components/tools/link-shortener/ForgotPasswordCard";

export const metadata: Metadata = {
  title: "Forgot Password — Marvedge Short Link",
  robots: { index: false, follow: false },
};

export default async function ForgotPasswordPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;

  return (
    <div className="flex min-h-[75vh] items-center justify-center px-4 py-12">
      <ForgotPasswordCard code={code} />
    </div>
  );
}
