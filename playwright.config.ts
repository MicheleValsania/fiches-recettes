import { defineConfig } from "@playwright/test";

// Lancé par scripts/e2e.mjs (npm run test:e2e), qui fournit une base neuve (PG*).
export const API_URL = "http://localhost:3001/api";
export const APP_URL = "http://localhost:4174";
export const INVITE_CODE = "e2e-invitation";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: APP_URL,
    locale: "fr-FR",
    viewport: { width: 1400, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node server/index.js",
      url: `${API_URL.replace(/\/api$/, "")}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: "3001",
        AUTH_TOKEN_SECRET: "e2e-secret-key-with-enough-length",
        APP_PASSWORD: "e2e-legacy-password",
        FICHES_SERVICE_TOKEN: "e2e-service-token",
        REGISTRATION_ENABLED: "true",
        REGISTRATION_INVITE_CODE: INVITE_CODE,
        CORS_ALLOWED_ORIGINS: APP_URL,
        // E-mails écrits dans le journal de l'API : rend visible « Mot de passe oublié ».
        EMAIL_PROVIDER: "console",
        EMAIL_FROM: "Fiches-recettes <noreply@e2e.test>",
        APP_PUBLIC_URL: APP_URL,
      },
    },
    {
      // Construit avec l'API par défaut (localhost:3001), puis servi tel quel.
      command: "npm run build && npx vite preview --port 4174 --strictPort",
      url: APP_URL,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
