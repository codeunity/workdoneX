import { execFileSync } from "node:child_process";
execFileSync("cargo", ["test", "--locked", "-p", "workdonex", "bindings_are_current"], {
  stdio: "inherit",
  env: { ...process.env, WRITE_BINDINGS: "1" },
});
