// Local M0 rehearsal only. No signing material or HTTP updater in normal builds.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import {
  createReadStream,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";

const windows = process.platform === "win32";
assert(
  windows ? process.arch === "x64" : process.platform === "darwin" && process.arch === "arm64",
);
const dir = mkdtempSync(join(tmpdir(), "workdonex-proof-"));
const key = join(dir, "test.key");
const cli = resolve("node_modules/@tauri-apps/cli/tauri.js");
const read = (p) => readFileSync(p, "utf8").trim();
const platform = windows ? "windows-x86_64" : "darwin-aarch64";
const folder = windows ? "nsis" : "macos";
const bundle = resolve("target/release/bundle", folder);
const server = createServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;
const product = "workdoneX Proof";
const version = "0.1.2";
try {
  execFileSync(process.execPath, [cli, "signer", "generate", "--ci", "-w", key, "-p", ""], {
    stdio: "ignore",
  });
  const pubkey = read(key + ".pub");
  for (const v of ["0.1.1", version]) {
    const config = {
      productName: product,
      identifier: "de.codeunity.workdonex.proof",
      version: v,
      bundle: { createUpdaterArtifacts: true },
      plugins: {
        updater: {
          pubkey,
          endpoints: [base + "/latest.json"],
          dangerousInsecureTransportProtocol: true,
          windows: { installMode: "quiet" },
        },
      },
    };
    execFileSync(
      process.execPath,
      [
        cli,
        "build",
        "--ci",
        "--features",
        "release-proof",
        "--bundles",
        windows ? "nsis" : "app,dmg",
        "--config",
        JSON.stringify(config),
        "--",
        "--locked",
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          VITE_RELEASE_PROOF: "1",
          TAURI_SIGNING_PRIVATE_KEY: key,
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
        },
      },
    );
    const from = windows ? bundle : resolve("target/release/bundle/dmg");
    const installer = readdirSync(from).find(
      (f) =>
        f.startsWith(product + "_") &&
        f.includes("_" + v + "_") &&
        f.endsWith(windows ? "-setup.exe" : ".dmg"),
    );
    assert(installer, "Missing installer");
    copyFileSync(join(from, installer), join(dir, installer));
  }
} finally {
  rmSync(key, { force: true });
}
const filename = windows
  ? readdirSync(dir).find((f) => f.includes("_" + version + "_") && f.endsWith(".exe"))
  : product + ".app.tar.gz";
const artifact = join(bundle, filename);
const manifest = {
  version,
  notes: "Local update proof",
  platforms: {
    [platform]: {
      url: base + (windows ? "/setup.exe" : "/update.app.tar.gz"),
      signature: read(artifact + ".sig"),
    },
  },
};
server.on("request", (req, res) => {
  if (req.url === "/latest.json") {
    console.log("Requested manifest");
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(manifest));
  } else if (req.url === (windows ? "/setup.exe" : "/update.app.tar.gz")) {
    console.log("Requested update");
    res.setHeader("Content-Length", statSync(artifact).size);
    createReadStream(artifact).pipe(res);
  } else {
    res.writeHead(404);
    res.end();
  }
});
console.log("Install and open 0.1.1 from", dir);
console.log("Serving signed 0.1.2 at", base, "until Ctrl+C");
