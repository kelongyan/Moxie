import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

/**
 * Screenshot generators, not tests: they write images for a person to look
 * at. The review shots skip unless MOXIE_SHOTS_DIR is set.
 */
export default defineConfig({
  ...base,
  testDir: "./e2e/shots",
  testIgnore: [],
  projects: [
    {
      name: "readme",
      testDir: "./e2e/shots/readme",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1180, height: 780 },
      },
    },
    {
      name: "review",
      testDir: "./e2e/shots/review",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1180, height: 780 },
      },
    },
  ],
});
