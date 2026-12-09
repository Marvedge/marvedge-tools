import type { Metadata } from "next";
import { AiCostDashboard } from "@/components/admin/AiCostDashboard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "AI Cost Dashboard | Marvedge Admin",
  robots: { index: false, follow: false },
};

export default function AdminAiCostsPage() {
  const authConfigured = Boolean(process.env["ADMIN_API_KEY"]?.trim());

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <AiCostDashboard authConfigured={authConfigured} />
    </main>
  );
}
