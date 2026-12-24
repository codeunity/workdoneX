import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { it, expect } from "vitest";
import { manifest, missing, signed } from "./release.mjs";

const mac = "workdoneX_1.2.3_aarch64.app.tar.gz";
const windows = "workdoneX_1.2.3_x64-setup.exe";
const names = [mac, mac + ".sig", "workdoneX_1.2.3_aarch64.dmg", windows, windows + ".sig"];
const uploaded = names.map((name) => ({ name, state: "uploaded" }));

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

it("completes a draft only with every uploaded file of the version", () => {
  expect(missing("1.2.3", uploaded)).toEqual([]);
  expect(missing("1.2.3", uploaded.slice(1))).toEqual([mac]);
  expect(missing("1.2.3", [{ name: mac, state: "starter" }, ...uploaded.slice(1)])).toEqual([mac]);
  expect(missing("1.2.4", uploaded)).toHaveLength(names.length);
});

it("accepts only files signed with the key of the app", () => {
  const pair = () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const encode = (algorithm, value) =>
      Buffer.from(
        "untrusted comment: test\n" +
          Buffer.concat([Buffer.from(algorithm + "12345678"), value]).toString("base64"),
      ).toString("base64");
    return {
      pubkey: encode("Ed", Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url")),
      sign: (data) =>
        encode("ED", sign(null, createHash("blake2b512").update(data).digest(), privateKey)),
    };
  };
  const app = pair();
  const data = Buffer.from("update");
  expect(signed(data, app.sign(data), app.pubkey)).toBe(true);
  expect(signed(data, pair().sign(data), app.pubkey)).toBe(false);
  expect(signed(Buffer.from("other"), app.sign(data), app.pubkey)).toBe(false);
});
