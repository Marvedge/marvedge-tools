import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TermsPage from "../../app/terms/page";
import AbusePolicyPage from "../../app/abuse-policy/page";
import ReportAbusePage from "../../app/report/page";
import NotFound from "../../app/not-found";
import { ReportAbuseForm } from "@/components/tools/link-shortener/ReportAbuseForm";
import { LinkShortener } from "@/components/tools/LinkShortener";
import { CreatorLinkManager } from "@/components/tools/link-shortener/CreatorLinkManager";

function renderHtml(element: React.ReactElement): HTMLDivElement {
  const html = renderToStaticMarkup(element);
  const container = document.createElement("div");
  container.innerHTML = html;
  return container;
}

describe("Terms, Abuse Policy, and Report pages (T-00040)", () => {
  it("renders /terms with required sections, contact links, and no broken anchors", () => {
    const container = renderHtml(<TermsPage />);
    expect(container.querySelector("h1")?.textContent).toMatch(/Terms of Service/i);
    expect(container.textContent).toMatch(/Password-protected links are not exempt/i);
    expect(container.textContent).toMatch(/90-day retention/i);

    const links = Array.from(container.querySelectorAll("a"));
    expect(links.some((a) => a.getAttribute("href") === "/abuse-policy")).toBe(true);
    expect(links.some((a) => a.getAttribute("href") === "/report")).toBe(true);
    for (const a of links) {
      const href = a.getAttribute("href") ?? "";
      expect(href).not.toBe("#");
      expect(href.length).toBeGreaterThan(0);
    }
  });

  it("renders /abuse-policy with required sections, contact links, and no broken anchors", () => {
    const container = renderHtml(<AbusePolicyPage />);
    expect(container.querySelector("h1")?.textContent).toMatch(
      /Acceptable Use & Abuse Policy/i,
    );
    expect(container.textContent).toMatch(/24–48 hours/i);
    expect(container.textContent).toMatch(/Counter-Notice & Appeal Process/i);

    const links = Array.from(container.querySelectorAll("a"));
    expect(links.some((a) => a.getAttribute("href") === "/terms")).toBe(true);
    expect(links.some((a) => a.getAttribute("href") === "/report")).toBe(true);
    for (const a of links) {
      const href = a.getAttribute("href") ?? "";
      expect(href).not.toBe("#");
      expect(href.length).toBeGreaterThan(0);
    }
  });

  it("renders ReportAbuseForm with accessible inputs and links to /abuse-policy and /terms", () => {
    const container = renderHtml(<ReportAbuseForm initialCode="abc123" />);
    const targetInput = container.querySelector<HTMLInputElement>("#report-target");
    expect(targetInput?.value).toBe("abc123");
    expect(container.querySelector("#report-reason")).not.toBeNull();
    const links = Array.from(container.querySelectorAll("a"));
    expect(links.some((a) => a.getAttribute("href") === "/abuse-policy")).toBe(true);
    expect(links.some((a) => a.getAttribute("href") === "/terms")).toBe(true);
  });

  it("renders LinkShortener with consent notice and policy/report links", () => {
    const container = renderHtml(<LinkShortener />);
    expect(container.textContent).toMatch(/By shortening a link, you agree to our/i);
    const links = Array.from(container.querySelectorAll("a"));
    expect(links.some((a) => a.getAttribute("href") === "/terms")).toBe(true);
    expect(links.some((a) => a.getAttribute("href") === "/abuse-policy")).toBe(true);
    expect(links.some((a) => a.getAttribute("href") === "/report")).toBe(true);
  });

  it("renders CreatorLinkManager empty state cleanly", () => {
    const container = renderHtml(
      <CreatorLinkManager
        links={[]}
        onRemove={() => {}}
        onAddManual={() => {}}
        onUpdateStored={() => {}}
      />,
    );
    expect(container.textContent).toMatch(/Manage Your Short Links/i);
    expect(container.textContent).toMatch(/No saved links on this device/i);
  });

  it("does not render nested <main> landmarks on /terms, /abuse-policy, /report, or 404 (B0053)", () => {
    expect(renderHtml(<TermsPage />).querySelectorAll("main")).toHaveLength(0);
    expect(renderHtml(<AbusePolicyPage />).querySelectorAll("main")).toHaveLength(0);
    expect(
      renderHtml(<ReportAbusePage searchParams={Promise.resolve({})} />).querySelectorAll("main"),
    ).toHaveLength(0);
    expect(renderHtml(<NotFound />).querySelectorAll("main")).toHaveLength(0);
  });
});
