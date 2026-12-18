import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

if (!process.env.npm_execpath) {
  console.error("Run version sync with `npm run sync-version` from the repository root.");
  process.exit(1);
}
const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
const { version } = json("package.json");
const configPath = "src-tauri/tauri.conf.json";
// Preserve the layout of the rest of the Tauri config.
const config = read(configPath).replace(
  /^(  "version": )"[^"]*"/m,
  (_, prefix) => prefix + JSON.stringify(version),
);
if (JSON.parse(config).version !== version) throw Error("Cannot locate the Tauri version field");
writeFileSync(configPath, config);
const lock = json("package-lock.json");
lock.version = lock.packages[""].version = version;
writeJson("package-lock.json", lock);
writeFileSync(
  "Cargo.toml",
  read("Cargo.toml").replace(/^version = ".*"$/m, 'version = "' + version + '"'),
);
execFileSync("cargo", ["check", "--offline", "--workspace"], { stdio: "inherit" });
