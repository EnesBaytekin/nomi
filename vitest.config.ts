import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "node",
          include: ["packages/*/test/**/*.test.ts", "apps/server/test/**/*.test.ts"],
          environment: "node",
          // Set per project: projects do not inherit the root options. Argon2 and CLI tests are slow on a busy CPU.
          testTimeout: 20_000,
        },
      },
      {
        oxc: { jsx: { runtime: "automatic" } },
        test: {
          name: "web",
          include: ["apps/web/test/**/*.test.{ts,tsx}"],
          environment: "happy-dom",
          testTimeout: 20_000,
          setupFiles: ["apps/web/test/setup.ts"],
        },
      },
    ],
  },
});
