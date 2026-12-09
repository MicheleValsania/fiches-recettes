import crypto from "node:crypto";

import type { Page } from "@playwright/test";

import { API_URL, INVITE_CODE } from "../playwright.config";

export type Account = { email: string; password: string; token: string; tenantId: string };

export async function api<T = unknown>(path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: {
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const payload = (await res.json().catch(() => ({}))) as T;
  if (!res.ok) throw new Error(`${options.method ?? "GET"} ${path} → ${res.status} ${JSON.stringify(payload)}`);
  return payload;
}

/** Nouvel établissement créé par l'API, sans passer par le portail. */
export async function registerAccount(name = "Bistrot"): Promise<Account> {
  const email = `chef-${crypto.randomBytes(4).toString("hex")}@e2e.test`;
  const password = "mot-de-passe-e2e-123";
  const result = await api<{ token: string; tenant: { id: string } }>("/auth/register", {
    body: { inviteCode: INVITE_CODE, email, password, displayName: "Chef E2E", organizationName: name },
  });
  return { email, password, token: result.token, tenantId: result.tenant.id };
}

/** Choix des catégories fait d'avance (sinon la fenêtre du premier accès s'ouvre). */
export async function setupCategories(account: Account, sites: Array<{ template: string; name?: string }>) {
  await api("/categories/setup", { token: account.token, body: { lang: "fr", sites } });
}

/** Ouvre l'application déjà connectée, visite guidée fermée. */
export async function openApp(page: Page, account: Account) {
  // Une seule fois par onglet : après « Se déconnecter », un rechargement ne doit pas reconnecter.
  await page.addInitScript((token) => {
    if (sessionStorage.getItem("e2e-seeded")) return;
    sessionStorage.setItem("e2e-seeded", "1");
    sessionStorage.setItem("fiches-recettes:api-session", token);
  }, account.token);
  await api("/onboarding", { method: "PUT", token: account.token, body: { completedSteps: [], tourSeen: true } });
  await page.goto("/");
  await page.getByRole("button", { name: "Nouvelle fiche" }).waitFor();
}
