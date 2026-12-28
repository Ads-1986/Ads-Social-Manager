import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const base = process.env.TEST_DATABASE_URL;
if (!base) throw new Error("Imposta TEST_DATABASE_URL. Prima serve anche `npm run build`.");
const database = new URL(base);
database.pathname = "/asm_e2e";
const port = process.env.E2E_PORT ?? "3199";

// I processi figli ereditano queste variabili: vengono generate una volta sola.
Object.assign(process.env, {
  DATABASE_URL: database.toString(),
  APP_URL: `http://localhost:${port}`,
  PORT: port,
  ALLOW_LOCAL_STORAGE: "true",
  STORAGE_DRIVER: "local",
  MEDIA_DIR: process.env.MEDIA_DIR ?? join(tmpdir(), "asm-e2e-media"),
});
process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("base64");
process.env.CREDENTIALS_KEY ??= randomBytes(32).toString("base64");

const chromium = "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.APP_URL,
    locale: "it-IT",
    timezoneId: "Europe/Rome",
    trace: "off",
    launchOptions: existsSync(chromium) ? { executablePath: chromium } : {},
  },
  webServer: {
    command: "node e2e/server.mjs",
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 30_000 },
    timeout: 60_000,
  },
});
