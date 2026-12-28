import { describe, it, expect } from "vitest";
import { isPrivateOrBlockedIp, validateSafeUrl } from "../../app/api/import-url/route";

describe("Direct URL Import — SSRF & Protocol Security", () => {
  it("blocks private, loopback, link-local, and metadata IP addresses", () => {
    expect(isPrivateOrBlockedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrBlockedIp("10.0.0.1")).toBe(true);
    expect(isPrivateOrBlockedIp("172.16.0.1")).toBe(true);
    expect(isPrivateOrBlockedIp("192.168.1.1")).toBe(true);
    expect(isPrivateOrBlockedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrBlockedIp("::1")).toBe(true);
    expect(isPrivateOrBlockedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrBlockedIp("8.8.8.8")).toBe(false);
  });

  it("blocks non-http(s) protocols and localhost hostnames", async () => {
    await expect(validateSafeUrl("file:///etc/passwd")).rejects.toThrow(/http/i);
    await expect(validateSafeUrl("http://localhost:3000/test.mp4")).rejects.toThrow(/localhost/i);
    await expect(validateSafeUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(/blocked/i);
  });
});
