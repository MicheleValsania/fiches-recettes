import type { FicheTechnique, FicheValidation, FoodSafety } from "../types/fiche";
import type { SafetyIssue } from "./foodSafety";
import { API_BASE, apiFetch } from "./apiBase";
import type { AuditEntry } from "./auditText";

/** Renvoie la nouvelle version. ApiError « conflict » si la fiche a changé en base depuis sa lecture. */
export async function saveFicheToDb(fiche: FicheTechnique): Promise<number> {
  return (await sendJson<{ revision: number }>("/fiches", "POST", fiche)).revision;
}

export async function loadFicheFromDb(id: string): Promise<FicheTechnique> {
  const res = await apiFetch(`${API_BASE}/fiches/${id}`);
  if (!res.ok) throw new Error("Fiche non trovata");
  return res.json();
}

export type FicheListItem = {
  id: string;
  title: string;
  category?: string;
  createdAt: string;
  updatedAt: string;
  /** Date d'archivage ; absente ou null pour une fiche active. */
  archivedAt?: string | null;
};

export type CategoryListItem = {
  id: string;
  displayName: string;
  /** Point de vente (site) de la catégorie. */
  pointVente: string;
  siteId?: string;
  sortOrder: number;
};

/** Par défaut les fiches actives ; "only" pour les archives, "include" pour tout. */
export async function listFichesFromDb(archived?: "only" | "include"): Promise<FicheListItem[]> {
  const res = await apiFetch(`${API_BASE}/fiches${archived ? `?archived=${archived}` : ""}`);
  if (!res.ok) throw new Error("Errore lista fiches");
  return res.json();
}

export async function deleteFicheFromDb(id: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/fiches/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Errore eliminazione fiche");
}

export async function listCategories(): Promise<CategoryListItem[]> {
  try {
    const res = await apiFetch(`${API_BASE}/categories`);
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

// --- Points de vente, catégories et paramètres de l'établissement ---

export type Site = { id: string; name: string; sortOrder: number };
export type Settings = { name: string; categoriesSetupDone: boolean; canManage: boolean };
export type CategoryTemplate = { id: string; name: string; description: string; bases: string[]; carte: string[] };

/** Erreur d'API avec son code (« duplicate_name », « category_in_use »…) et ses détails. */
export class ApiError extends Error {
  code: string;
  details: Record<string, unknown>;
  constructor(code: string, details: Record<string, unknown> = {}) {
    super(code);
    this.code = code;
    this.details = details;
  }
}

async function sendJson<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await apiFetch(`${API_BASE}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(String(payload?.error || payload?.code || res.status), payload ?? {});
  return payload as T;
}

export const setFicheArchived = (id: string, archived: boolean) =>
  sendJson<{ archivedAt: string | null; usedBy: Array<{ id: string; title: string }> }>(
    `/fiches/${encodeURIComponent(id)}/archive`,
    "PATCH",
    { archived }
  );

/** Valide « Hygiène et conservation » ; `fingerprint` : le contenu que la personne a sous les yeux. */
export const validateFiche = async (id: string, fingerprint: string): Promise<FicheValidation> =>
  (await sendJson<{ validation: FicheValidation }>(`/fiches/${encodeURIComponent(id)}/validate`, "POST", { fingerprint })).validation;

// --- Propositions d'une IA à approuver (server/proposals.js) ---

export type ProposalView = Partial<{
  title: string;
  portions: number | null;
  notes: string;
  steps: string[];
  equipment: string[];
  allergens: string[];
  foodSafety: FoodSafety | null;
  ingredients: Array<{ name: string; qty: string; note: string; subFicheId: string | null }>;
}>;
export type ProposalField = keyof ProposalView;
export type Proposal = {
  proposal_id: string;
  fiche_id: string;
  fiche_title: string;
  status: "pending" | "stale";
  channel: "mcp" | "ui";
  token_name: string | null;
  reason: string;
  fields: ProposalField[];
  before: ProposalView;
  after: ProposalView;
  created_at: string;
  expires_at: string;
  issues_after: SafetyIssue[];
  /** Allergènes et hygiène de la fiche une fois modifiée ; null si la proposition est périmée. */
  result: { allergens: string[]; foodSafety: FoodSafety | null; fingerprint: string } | null;
};

export const listProposals = async (): Promise<Proposal[]> => (await sendJson<{ proposals: Proposal[] }>("/proposals", "GET")).proposals;
/** Avec `fingerprint` (celle du contenu relu), la fiche est aussi validée. */
export const approveProposal = (id: string, fingerprint?: string) =>
  sendJson<{ ok: true }>(`/proposals/${encodeURIComponent(id)}/approve`, "POST", { validate: Boolean(fingerprint), fingerprint });
export const rejectProposal = (id: string) => sendJson<{ ok: true }>(`/proposals/${encodeURIComponent(id)}/reject`, "POST", {});

// --- Membres et invitations (propriétaire et administrateurs) ---

export type MemberRole = "owner" | "admin" | "editor" | "viewer";
export type Member = { userId: string; email: string; displayName: string | null; role: MemberRole; createdAt: string; isSelf: boolean };
export type PendingInvite = { id: string; email: string; role: MemberRole; createdAt: string; expiresAt: string; createdBy: string | null };

export const listMembers = () =>
  sendJson<{ members: Member[]; invites: PendingInvite[]; canGrantAdmin: boolean }>("/members", "GET");
export const createInvite = (email: string, role: MemberRole, lang: string) =>
  sendJson<{ invite: PendingInvite; token: string; emailSent?: boolean }>("/members/invites", "POST", { email, role, lang });
export const revokeInvite = (id: string) => sendJson<{ ok: true }>(`/members/invites/${encodeURIComponent(id)}`, "DELETE");
export const updateMemberRole = (userId: string, role: MemberRole) =>
  sendJson<{ ok: true; role: MemberRole }>(`/members/${encodeURIComponent(userId)}`, "PATCH", { role });
export const removeMember = (userId: string) => sendJson<{ ok: true }>(`/members/${encodeURIComponent(userId)}`, "DELETE");

// --- Jetons personnels pour connecter une IA (server/mcpTokens.js) ---

export type McpScope = "read" | "propose";
export type McpToken = {
  id: string;
  name: string;
  hint: string;
  scopes: McpScope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  status: "active" | "expired";
};

export const listMcpTokens = () =>
  sendJson<{ tokens: McpToken[]; allowedScopes: McpScope[]; allowedDays: number[]; defaultDays: number }>("/account/mcp-tokens", "GET");
export const createMcpToken = (name: string, scopes: McpScope[], expiresInDays: number) =>
  sendJson<{ token: string; tokenInfo: McpToken }>("/account/mcp-tokens", "POST", { name, scopes, expiresInDays });
export const revokeMcpToken = (id: string) => sendJson<{ ok: true }>(`/account/mcp-tokens/${encodeURIComponent(id)}`, "DELETE");

// --- Registre des opérations sensibles (propriétaire et administrateurs, lecture seule) ---

export type { AuditEntry } from "./auditText";
export const listAudit = (before?: string | null) =>
  sendJson<{ entries: AuditEntry[]; nextBefore: string | null; retentionDays: number }>(
    `/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`,
    "GET"
  );

export const getSettings = () => sendJson<Settings>("/settings", "GET");
export const updateSettings = (name: string) => sendJson<{ name: string }>("/settings", "PATCH", { name });
export const listSites = () => sendJson<Site[]>("/sites", "GET");
export const createSite = (name: string) => sendJson<Site>("/sites", "POST", { name });
export const updateSite = (id: string, changes: Partial<Pick<Site, "name" | "sortOrder">>) =>
  sendJson<Site>(`/sites/${encodeURIComponent(id)}`, "PATCH", changes);
export const deleteSite = (id: string) => sendJson<{ ok: true }>(`/sites/${encodeURIComponent(id)}`, "DELETE");
export const createCategory = (name: string, siteId: string) =>
  sendJson<CategoryListItem>("/categories", "POST", { name, siteId });
export const updateCategory = (id: string, changes: { name?: string; siteId?: string; sortOrder?: number }) =>
  sendJson<CategoryListItem & { fichesUpdated: number }>(`/categories/${encodeURIComponent(id)}`, "PATCH", changes);
/** moveTo : id d'une autre catégorie, « none » pour laisser les fiches sans catégorie. */
export const deleteCategory = (id: string, moveTo?: string) =>
  sendJson<{ ok: true; fichesMoved: number }>(
    `/categories/${encodeURIComponent(id)}${moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : ""}`,
    "DELETE"
  );
export const listCategoryTemplates = (lang: string) =>
  sendJson<CategoryTemplate[]>(`/category-templates?lang=${encodeURIComponent(lang)}`, "GET");
export const setupCategories = (lang: string, sites: Array<{ name?: string; template: string }>) =>
  sendJson<{ ok: true }>("/categories/setup", "POST", { lang, sites });

/** Change le mot de passe du compte connecté (codes d'erreur : invalid_current_password…). */
export const changePassword = (currentPassword: string, newPassword: string) =>
  sendJson<{ ok: true }>("/account/password", "POST", { currentPassword, newPassword });
