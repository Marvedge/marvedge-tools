import { describe, expect, it, afterEach } from "vitest";
import { tools, getPublicTools, isToolPubliclyEnabled, MARVEDGE_URL } from "@/lib/tools";

describe("tools", () => {
  const prevFlag = process.env["ENABLE_PUBLIC_VOICEOVER"];
  afterEach(() => {
    if (prevFlag === undefined) delete process.env["ENABLE_PUBLIC_VOICEOVER"];
    else process.env["ENABLE_PUBLIC_VOICEOVER"] = prevFlag;
  });

  it("has 19 tools: 11 free and 8 AI", () => {
    expect(tools).toHaveLength(19);
    expect(tools.filter((t) => t.category === "AI tool")).toHaveLength(8);
  });
  it("gates voiceover-generator publicly by default until ENABLE_PUBLIC_VOICEOVER=true", () => {
    delete process.env["ENABLE_PUBLIC_VOICEOVER"];
    expect(isToolPubliclyEnabled("voiceover-generator")).toBe(false);
    expect(getPublicTools().some((t) => t.slug === "voiceover-generator")).toBe(false);
    expect(getPublicTools()).toHaveLength(18);

    process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
    expect(isToolPubliclyEnabled("voiceover-generator")).toBe(true);
    expect(getPublicTools().some((t) => t.slug === "voiceover-generator")).toBe(true);
    expect(getPublicTools()).toHaveLength(19);
  });
  it("related links point to real tools", () => {
    const slugs = new Set(tools.map((t) => t.slug));
    tools.forEach((t) => t.related.forEach((r) => expect(slugs.has(r)).toBe(true)));
  });
  it("redirects to marvedge.com", () => expect(MARVEDGE_URL).toBe("https://marvedge.com/"));
});
