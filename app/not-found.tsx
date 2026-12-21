import Link from "next/link";

export const metadata = {
  title: "Page not found | Marvedge Tools",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-600">404</p>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="max-w-md text-sm text-gray-600">
        This page does not exist or has moved. All free and AI tools are listed on the home page.
      </p>
      <Link
        href="/"
        className="rounded-full bg-black px-5 py-2.5 text-sm font-medium text-white"
      >
        Browse all tools
      </Link>
    </main>
  );
}
