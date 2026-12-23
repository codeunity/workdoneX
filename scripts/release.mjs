// Builds and signs this machine's installer and uploads it to a draft GitHub release.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const repo = "codeunity/workdoneX";

/** Files per updater platform. `bundle` is where Tauri puts the file that the updater downloads. */
export function targets(version) {
  const mac = `workdoneX_${version}_aarch64`;
  const windows = `workdoneX_${version}_x64-setup.exe`;
  return {
    "darwin-aarch64": {
      bundles: "app,dmg",
      bundle: "macos/workdoneX.app.tar.gz",
      update: mac + ".app.tar.gz",
      installer: `dmg/${mac}.dmg`,
    },
    "windows-x86_64": { bundles: "nsis", bundle: "nsis/" + windows, update: windows },
  };
}

/** latest.json, or undefined until every platform has a signature. */
export function manifest(version, signatures, date = new Date()) {
  const platforms = {};
  for (const [platform, { update }] of Object.entries(targets(version))) {
    const signature = signatures[update + ".sig"]?.trim();
    if (!signature) return;
    const url = `https://github.com/${repo}/releases/download/v${version}/${update}`;
    platforms[platform] = { url, signature };
  }
  return { version, pub_date: date.toISOString(), platforms };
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

  const key = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH ?? join(homedir(), ".tauri/workdonex.key");
  assert(existsSync(key), `Missing updater key ${key}. See docs/release.md`);
  assert.equal(
    read(key + ".pub").trim(),
    config.plugins.updater.pubkey,
    "The key does not match pubkey in src-tauri/tauri.conf.json",
  );

  assert.equal(out("git", "status", "--porcelain", "--untracked-files=no"), "", "Commit first");
  const commit = out("git", "rev-parse", "HEAD");
  out("git", "fetch", "origin", "main");
  assert.equal(commit, out("git", "rev-parse", "origin/main"), "Release the pushed main branch");

  const drafts = JSON.parse(gh("release", "list", "--limit", "100", "--json", "tagName,isDraft"));
  const existing = drafts.find((release) => release.tagName === tag);
  assert(!existing || existing.isDraft, `${tag} is already published. Choose a new version`);
  if (existing) {
    const { targetCommitish } = JSON.parse(gh("release", "view", tag, "--json", "targetCommitish"));
    assert.equal(targetCommitish, commit, `Delete the ${tag} draft. It is from another commit`);
  }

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
    { stdio: "inherit", env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: key } },
  );

  const dir = mkdtempSync(join(tmpdir(), "workdonex-release-"));
  const bundle = resolve("target/release/bundle");
  const files = [join(dir, target.update), join(dir, target.update + ".sig")];
  copyFileSync(join(bundle, target.bundle), files[0]);
  copyFileSync(join(bundle, target.bundle + ".sig"), files[1]);
  if (target.installer) files.push(join(bundle, target.installer));

  if (!existing)
    gh("release", "create", tag, "--draft", "--target", commit, "--title", tag, "--notes", "");
  gh("release", "upload", tag, ...files, "--clobber");

  const signatures = {};
  const { assets } = JSON.parse(gh("release", "view", tag, "--json", "assets"));
  for (const { name } of assets.filter(({ name }) => name.endsWith(".sig")))
    signatures[name] = gh("release", "download", tag, "--pattern", name, "--output", "-");
  const latest = manifest(version, signatures);
  if (!latest) {
    console.log(`Uploaded to the ${tag} draft. Now run npm run release on the other machine.`);
    return;
  }
  const path = join(dir, "latest.json");
  writeFileSync(path, JSON.stringify(latest, null, 2) + "\n");
  gh("release", "upload", tag, path, "--clobber");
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
