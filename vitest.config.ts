import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    testTimeout: 20_000,
    projects: [
      {
        test: {
          name: "node",
          include: ["packages/*/test/**/*.test.ts", "apps/server/test/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        oxc: { jsx: { runtime: "automatic" } },
        test: {
          name: "web",
          include: ["apps/web/test/**/*.test.{ts,tsx}"],
          environment: "happy-dom",
          setupFiles: ["apps/web/test/setup.ts"],
        },
      },
    ],
  },
});
