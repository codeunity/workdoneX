import { it, expect } from "vitest";
import { manifest } from "./release.mjs";

const mac = "workdoneX_1.2.3_aarch64.app.tar.gz";
const windows = "workdoneX_1.2.3_x64-setup.exe";

it("points every platform to its asset in the tagged release", () => {
  const date = new Date("2026-01-02T03:04:05Z");
  const signatures = { [mac + ".sig"]: "mac\n", [windows + ".sig"]: "windows" };
  const base = "https://github.com/codeunity/workdoneX/releases/download/v1.2.3/";
  expect(manifest("1.2.3", signatures, date)).toEqual({
    version: "1.2.3",
    pub_date: "2026-01-02T03:04:05.000Z",
    platforms: {
      "darwin-aarch64": { url: base + mac, signature: "mac" },
      "windows-x86_64": { url: base + windows, signature: "windows" },
    },
  });
});

it("waits for both platforms of the same version", () => {
  expect(manifest("1.2.3", { [mac + ".sig"]: "mac" })).toBeUndefined();
  expect(
    manifest("1.2.4", { [mac + ".sig"]: "mac", [windows + ".sig"]: "windows" }),
  ).toBeUndefined();
});
