// Builds and signs this machine's installer and uploads it to a draft GitHub release.
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const repo = "codeunity/workdoneX";

/** Per updater platform: release assets with their path in Tauri's bundle folder. */
export function targets(version) {
  const mac = `workdoneX_${version}_aarch64`;
  const windows = `workdoneX_${version}_x64-setup.exe`;
  return {
    "darwin-aarch64": {
      bundles: "app,dmg",
      update: mac + ".app.tar.gz",
      files: {
        [mac + ".app.tar.gz"]: "macos/workdoneX.app.tar.gz",
        [mac + ".app.tar.gz.sig"]: "macos/workdoneX.app.tar.gz.sig",
        [mac + ".dmg"]: `dmg/${mac}.dmg`,
      },
    },
    "windows-x86_64": {
      bundles: "nsis",
      update: windows,
      files: { [windows]: "nsis/" + windows, [windows + ".sig"]: `nsis/${windows}.sig` },
    },
  };
}

/** Assets that the draft still needs. An interrupted upload leaves an asset in another state. */
export function missing(version, assets) {
  const uploaded = assets.filter(({ state }) => state === "uploaded").map(({ name }) => name);
  return Object.values(targets(version))
    .flatMap(({ files }) => Object.keys(files))
    .filter((name) => !uploaded.includes(name));
}

export function manifest(version, signatures, date = new Date()) {
  const platforms = {};
  for (const [platform, { update }] of Object.entries(targets(version))) {
    const signature = signatures[update + ".sig"].trim();
    const url = `https://github.com/${repo}/releases/download/v${version}/${update}`;
    platforms[platform] = { url, signature };
  }
  return { version, pub_date: date.toISOString(), platforms };
}

/** Checks a file as the installed app does. Tauri only warns when it signs with another key. */
export function signed(data, signature, pubkey) {
  // Both are base64 of a minisign file. Its second line holds algorithm (2), key ID (8) and value.
  const value = (file) =>
    Buffer.from(Buffer.from(file, "base64").toString().split("\n")[1], "base64").subarray(10);
  const key = createPublicKey({
    format: "jwk",
    key: { kty: "OKP", crv: "Ed25519", x: value(pubkey).toString("base64url") },
  });
  return verify(null, createHash("blake2b512").update(data).digest(), key, value(signature));
}

function release() {
  const read = (path) => readFileSync(path, "utf8");
  const out = (exe, ...args) => execFileSync(exe, args, { encoding: "utf8" }).trim();
  const gh = (...args) => out("gh", ...args, "--repo", repo);

  const platform = { darwin: "darwin-aarch64", win32: "windows-x86_64" }[process.platform];
  assert(
    platform && process.arch === (process.platform === "win32" ? "x64" : "arm64"),
    "Release from Apple Silicon macOS or Windows x64",
  );
  const { version } = JSON.parse(read("package.json"));
  const config = JSON.parse(read("src-tauri/tauri.conf.json"));
  assert.equal(config.version, version, "Run npm run sync-version");
  const tag = "v" + version;

  const key = resolve(
    process.env.TAURI_SIGNING_PRIVATE_KEY_PATH ?? join(homedir(), ".tauri/workdonex.key"),
  );
  assert(existsSync(key), `Missing updater key ${key}. See docs/release.md`);

  assert.equal(
    out("git", "status", "--porcelain"),
    "",
    "Commit or remove local and untracked files",
  );
  const commit = out("git", "rev-parse", "HEAD");
  out("git", "fetch", "origin", "main");
  assert.equal(commit, out("git", "rev-parse", "origin/main"), "Release the pushed main branch");

  /** The assets of this version's draft, or undefined if there is none. */
  function draft() {
    const all = JSON.parse(gh("release", "list", "--limit", "100", "--json", "tagName,isDraft"));
    const found = all.find((release) => release.tagName === tag);
    if (!found) return;
    assert(found.isDraft, `${tag} is already published. Choose a new version`);
    const view = JSON.parse(gh("release", "view", tag, "--json", "targetCommitish,assets"));
    assert.equal(
      view.targetCommitish,
      commit,
      `Delete the ${tag} draft. It is from another commit`,
    );
    return view.assets;
  }
  draft();

  // Without old bundles, a build to another place fails here instead of releasing the wrong files.
  const bundle = resolve("target/release/bundle");
  rmSync(bundle, { recursive: true, force: true });
  const target = targets(version)[platform];
  execFileSync(
    process.execPath,
    [
      resolve("node_modules/@tauri-apps/cli/tauri.js"),
      "build",
      "--bundles",
      target.bundles,
      "--config",
      JSON.stringify({ bundle: { createUpdaterArtifacts: true } }),
      "--",
      "--locked",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        CARGO_TARGET_DIR: resolve("target"),
        TAURI_SIGNING_PRIVATE_KEY: key,
      },
    },
  );

  const dir = mkdtempSync(join(tmpdir(), "workdonex-release-"));
  const files = Object.entries(target.files).map(([name, path]) => {
    copyFileSync(join(bundle, path), join(dir, name));
    return join(dir, name);
  });
  const update = join(dir, target.update);
  assert(
    signed(readFileSync(update), read(update + ".sig"), config.plugins.updater.pubkey),
    "The key does not match pubkey in src-tauri/tauri.conf.json",
  );

  // The build takes minutes. Look again before changing the release.
  const before = draft();
  // Installed apps ignore a pre-release, in case someone publishes the draft too early.
  const incomplete = ["--draft", "--prerelease", "--title", tag + " (incomplete)"];
  if (before) gh("release", "edit", tag, ...incomplete);
  else gh("release", "create", tag, ...incomplete, "--target", commit, "--notes", "");
  // Remove old files first. An interrupted upload must not leave them next to new ones.
  for (const { name } of before ?? [])
    if (name === "latest.json" || name in target.files)
      gh("release", "delete-asset", tag, name, "--yes");
  gh("release", "upload", tag, ...files);

  const missingFiles = missing(version, draft() ?? []);
  if (missingFiles.length) {
    console.log(`Uploaded to the ${tag} draft. Still missing: ${missingFiles.join(", ")}`);
    console.log("Run npm run release on the other machine.");
    return;
  }
  const signatures = {};
  for (const { update } of Object.values(targets(version))) {
    const name = update + ".sig";
    signatures[name] = gh("release", "download", tag, "--pattern", name, "--output", "-");
  }
  const path = join(dir, "latest.json");
  writeFileSync(path, JSON.stringify(manifest(version, signatures), null, 2) + "\n");
  gh("release", "upload", tag, path);
  gh("release", "edit", tag, "--draft", "--prerelease=false", "--title", tag);
  console.log(`The ${tag} draft is complete. Publish it at https://github.com/${repo}/releases`);
}

if (import.meta.main) {
  try {
    release();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
