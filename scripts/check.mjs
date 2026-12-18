import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { checkAge } from "./age.mjs";
import assert from "node:assert/strict";

if (!process.env.npm_execpath || !process.env.npm_config_user_agent) {
  console.error("Run this check with `npm run check` from the repository root.");
  process.exit(1);
}

const read = (p) => readFileSync(p, "utf8");
const json = (p) => JSON.parse(read(p));
const run = (exe, ...args) => execFileSync(exe, args, { stdio: "inherit" });
const npm = (...args) => run(process.execPath, process.env.npm_execpath, ...args);
const pkg = json("package.json");
const config = json("src-tauri/tauri.conf.json");
assert.equal(process.versions.node.split(".")[0], "24");
const [major, minor, patch] = process.env.npm_config_user_agent
  .split(" ")[0]
  .slice(4)
  .split(".")
  .map(Number);
assert(major === 11 && (minor > 19 || (minor === 19 && patch >= 1)), "Use npm >=11.19.1 in 11.x");
const toolchain = parse(read("rust-toolchain.toml")).toolchain.channel;
assert.equal(execFileSync("rustc", ["-V"], { encoding: "utf8" }).split(" ")[1], toolchain);
assert.equal(config.version, pkg.version);
assert.equal(parse(read("Cargo.toml")).workspace.package.version, pkg.version);
const root = json("package-lock.json").packages[""];
for (const field of ["version", "dependencies", "devDependencies"])
  assert.deepEqual(root[field], pkg[field]);
npm("ci", "--dry-run", "--ignore-scripts", "--no-audit", "--no-fund", "--silent");
execFileSync("cargo", ["metadata", "--locked", "--format-version", "1"], {
  maxBuffer: 32 * 1024 * 1024,
});
await checkAge();
for (const cmd of ["oxfmt --check", "oxlint", "tsc", "vitest run"])
  npm("exec", "--offline", "--", ...cmd.split(" "));
for (const cmd of [
  "fmt --all --check",
  "clippy --locked --workspace --all-targets -- -D warnings",
  "test --locked --workspace",
])
  run("cargo", ...cmd.split(" "));

npm("run", "tauri", "--", "build", "--no-bundle", "--ci", "--", "--locked");
