import { spawnSync } from "node:child_process";
import { it, expect } from "vitest";

it("explains how to run check outside npm", () => {
  const { status, stderr } = spawnSync(process.execPath, ["scripts/check.mjs"], {
    env: { npm_execpath: "", npm_config_user_agent: "" },
    timeout: 3000,
    encoding: "utf8",
  });
  expect(status).toBe(1);
  expect(stderr).toContain("npm run check");
  expect(stderr).not.toContain("TypeError");
});
