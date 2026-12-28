import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 120_000,
    env: {
      SLIDEPILOT_BASE_PATH: "",
      SLIDEPILOT_RUNS_DIR: "runs-test",
    },
  },
});
