import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./browser",
  workers: 1,
  timeout: 75000,
  use: { actionTimeout:6000, baseURL: "http://127.0.0.1:3000" },
  webServer: [
    {
      command:
        (process.platform === "win32"
          ? ".venv\\Scripts\\python.exe"
          : "python") + " tests/serve_browser.py",
      url: "http://127.0.0.1:8765/docs",
      reuseExistingServer: false,
    },
    {
      command: "node node_modules/next/dist/bin/next start -H 127.0.0.1",
      url: "http://127.0.0.1:3000",
      reuseExistingServer: false,
    },
  ],
});
