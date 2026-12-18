import { it, expect } from "vitest";
import { allowed, validate } from "./age.mjs";
it("rejects unverifiable and recent versions except the specific security fix", () => {
  const now = Date.parse("2026-01-08Z");
  const entry = ["npm", "demo", "1.0.0"];
  const exemptions = [
    { ecosystem: "npm", package: "demo", version: "1.0.0", expiry: "2026-01-09", advisory: "test" },
  ];
  expect(allowed(entry, "2026-01-01", [], now)).toBe(true);
  expect(allowed(entry, undefined, exemptions, now)).toBe(false);
  expect(allowed(entry, "2026-01-02", [], now)).toBe(false);
  expect(allowed(entry, "2026-01-02", exemptions, now)).toBe(true);
  for (const other of [
    ["cargo", "demo", "1.0.0"],
    ["npm", "demo", "1.0.1"],
  ])
    expect(allowed(other, "2026-01-02", exemptions, now)).toBe(false);
  expect(() => validate(exemptions, now + 86400000)).toThrow();
});
