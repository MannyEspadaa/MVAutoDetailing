import { describe, it, expect } from "vitest";
import { ipFromForwarded } from "@/lib/client-ip";

// Review F-3: take the address added by our own proxy, never what the client wrote.
describe("ipFromForwarded", () => {
  it("is off unless TRUSTED_PROXY_HOPS is a positive integer", () => {
    expect(ipFromForwarded("203.0.113.1", undefined)).toBeNull();
    expect(ipFromForwarded("203.0.113.1", "")).toBeNull();
    expect(ipFromForwarded("203.0.113.1", "0")).toBeNull();
    expect(ipFromForwarded("203.0.113.1", "abc")).toBeNull();
  });

  it("uses the right-most entry for one proxy, ignoring client-supplied entries", () => {
    // client sent "X-Forwarded-For: 1.2.3.4"; the proxy appended the real address
    expect(ipFromForwarded("1.2.3.4, 203.0.113.9", "1")).toBe("203.0.113.9");
    expect(ipFromForwarded("203.0.113.9", "1")).toBe("203.0.113.9");
  });

  it("counts hops from the right for chained proxies", () => {
    expect(ipFromForwarded("1.2.3.4, 203.0.113.9, 10.0.0.2", "2")).toBe("203.0.113.9");
    expect(ipFromForwarded("10.0.0.2", "2")).toBeNull();
    expect(ipFromForwarded(null, "1")).toBeNull();
  });
});
