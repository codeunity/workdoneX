import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parse } from "smol-toml";
import assert from "node:assert/strict";

const read = (path) => readFileSync(path, "utf8");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const registry = "registry+https://github.com/rust-lang/crates.io-index";
export function cargoVersions(lock) {
  return parse(lock)
    .package.filter((p) => {
      if (!p.source) return false;
      assert.equal(p.source, registry, "Unverifiable Cargo source");
      return true;
    })
    .map((p) => [p.name, p.version]);
}
export function validate(exceptions, now) {
  for (const e of exceptions) {
    assert(
      ["npm", "cargo"].includes(e.ecosystem) &&
        e.package &&
        /^\d+\.\d+\.\d+([-+].+)?$/.test(e.version) &&
        e.advisory?.trim() &&
        Date.parse(e.expiry) > now,
      "Invalid or expired dependency exception",
    );
  }
}
export function allowed(entry, date, exceptions, now) {
  return (
    Number.isFinite(Date.parse(date)) &&
    (Date.parse(date) <= now - 7 * 86400000 ||
      exceptions.some(
        (e) => e.ecosystem === entry[0] && e.package === entry[1] && e.version === entry[2],
      ))
  );
}
function baseVersions() {
  if (!git("branch", "-r", "--list", "origin/main")) return new Set();
  const base = git("merge-base", "HEAD", "origin/main");
  if (!git("ls-tree", "--name-only", base, "Cargo.lock")) return new Set();
  return new Set(cargoVersions(git("show", base + ":Cargo.lock")).map((p) => p.join("@")));
}
async function published([ecosystem, name, version]) {
  const n = name.toLowerCase();
  const prefix =
    n.length <= 2 ? n.length : n.length === 3 ? "3/" + n[0] : n.slice(0, 2) + "/" + n.slice(2, 4);
  const url =
    ecosystem === "npm"
      ? "https://registry.npmjs.org/" + encodeURIComponent(name)
      : "https://index.crates.io/" + prefix + "/" + n;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error(String(response.status));
      if (ecosystem === "npm") return (await response.json()).time[version];
      return (await response.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .find((p) => p.vers === version)?.pubtime;
    } catch (error) {
      if (attempt === 2) throw Error("Cannot verify " + name + "@" + version, { cause: error });
    }
  }
}

export async function checkAge() {
  const now = Date.now();
  const exceptions = JSON.parse(read("dependency-exceptions.json"));
  validate(exceptions, now);
  const base = baseVersions();
  const queue = cargoVersions(read("Cargo.lock"))
    .filter((p) => !base.has(p.join("@")))
    .map((p) => ["cargo", ...p]);
  const { packages } = JSON.parse(read("package-lock.json"));
  for (const [path, p] of Object.entries(packages)) {
    if (!path) continue;
    assert(
      p.inBundle || (p.resolved?.startsWith("https://registry.npmjs.org/") && p.integrity),
      "Unverifiable npm source: " + path,
    );
    queue.push(["npm", p.name ?? path.split("node_modules/").at(-1), p.version]);
  }
  const cachePath = "target/publish-times.json";
  mkdirSync("target", { recursive: true });
  const cache = existsSync(cachePath) ? JSON.parse(read(cachePath)) : {};
  console.log("Checking publish dates for", queue.length, "locked dependencies");
  const failures = [];
  async function worker() {
    while (queue.length) {
      const entry = queue.shift();
      const key = entry.join(":");
      const date = cache[key] ?? (await published(entry));
      if (!allowed(entry, date, exceptions, now))
        failures.push(key + " published " + (date ?? "unknown"));
      if (date) cache[key] = date;
    }
  }
  await Promise.all(Array.from({ length: 10 }, worker));
  writeFileSync(cachePath, JSON.stringify(cache));
  if (failures.length) throw Error(failures.join("\n"));
}
