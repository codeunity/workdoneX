import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  plugins: [react(), tailwind()],
  // The commit date is the same on every machine that builds a release.
  define: {
    __COMMIT_DATE__: JSON.stringify(
      execFileSync("git", ["log", "-1", "--format=%cI"], { encoding: "utf8" }).trim(),
    ),
  },
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/target/**"] } },
});
