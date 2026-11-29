import { defineConfig } from "vitest/config";

// The host's tests, the remote program's and the tests of the packages lifted from eta (they
// run on Node). The
// client's tests are nsh's: they open the app on an engine (`nsh test`, `pnpm test:client`).
export default defineConfig({
  test: {
    include: [
      "apps/host/test/**/*.test.ts",
      "apps/remote/test/**/*.test.ts",
      "packages/*/test/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/apps/client/**"],
  },
});
