import { fillTemplate, type Lang } from "../i18n.ts";
import { formatCurrency } from "./costing.ts";

// Libellés du registre des opérations (server/audit.js). Les codes d'action sont stables ;
// un code inconnu s'affiche tel quel.

/** Une ligne du registre, telle que GET /api/audit la renvoie. */
export type AuditEntry = {
  id: string;
  occurredAt: string;
  actorKind: "user" | "service" | "script" | "development";
  actorLabel: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  details: Record<string, unknown>;
};

export type AuditCopy = {
  title: string;
  intro: string;
  empty: string;
  more: string;
  error: string;
  actors: Record<AuditEntry["actorKind"], string>;
  roles: Record<string, string>;
  csv: string;
  scopes: { read: string; propose: string };
  actions: Record<string, string>;
};

export const auditCopies: Record<Lang, AuditCopy> = {
  fr: {
    title: "Journal des opérations",
    intro:
      "Qui a fait quoi, et quand : membres, mots de passe, suppressions, fusions, prix. Les lignes sont gardées {days} jours, puis effacées automatiquement. Personne ne peut les modifier.",
    empty: "Aucune opération enregistrée pour l'instant.",
    more: "Afficher plus",
    error: "Impossible de charger le journal.",
    actors: { user: "", service: "CookOps", script: "Script (exploitation)", development: "Accès technique" },
    roles: { owner: "propriétaire", admin: "administrateur", editor: "rédacteur", viewer: "lecture seule" },
    csv: " (import CSV)",
    scopes: { read: "lecture", propose: "lecture + propositions" },
    actions: {
      "member.invited": "Invitation créée pour {target} ({role})",
      "member.invite_revoked": "Invitation annulée pour {target}",
      "member.joined": "{target} a rejoint l'établissement ({role})",
      "member.role_changed": "Rôle de {target} : {from} → {to}",
      "member.removed": "{target} retiré de l'établissement ({role})",
      "member.added": "{target} ajouté ({role})",
      "account.password_changed": "Mot de passe changé",
      "account.password_reset": "Mot de passe réinitialisé par e-mail",
      "account.password_reset_by_script": "Mot de passe provisoire pour {target}",
      "fiche.deleted": "Fiche supprimée : {target}",
      "fiche.archived": "Fiche archivée : {target}",
      "fiche.validated": "Fiche validée (hygiène et conservation) : {target}",
      "proposal.applied": "Proposition approuvée ({token}) : {target}, {fields}",
      "proposal.rejected": "Proposition refusée ({token}) : {target}",
      "fiche.restored": "Fiche restaurée : {target}",
      "supplier.renamed": "Fournisseur renommé : {from} → {to}",
      "supplier.deleted": "Fournisseur supprimé : {target}",
      "supplier.merged": "Fournisseur « {from} » fusionné dans « {target} »",
      "product.renamed": "Produit renommé : {from} → {to}",
      "product.deleted": "Produit supprimé : {target} ({supplier})",
      "product.merged": "Produit « {from} » fusionné dans « {target} »",
      "price.changed": "Prix de {target} ({supplier}) : {from} → {to}",
      "price.change_acknowledged": "Variation de prix vue : {target}",
      "price.synced": "Prix reçus de CookOps : {updated} mis à jour sur {received}",
      "catalog.codes_synced": "Codes produits reçus de CookOps : {updated} sur {received}",
      "settings.renamed": "Établissement renommé : {from} → {to}",
      "site.deleted": "Point de vente supprimé : {target}",
      "category.renamed": "Catégorie renommée : {from} → {to}",
      "category.deleted": "Catégorie supprimée : {target}",
      "data.reset": "Données réinitialisées",
      "mcp_token.created": "Connexion IA créée : {target} ({scopes})",
      "mcp_token.revoked": "Connexion IA révoquée : {target}",
    },
  },
  it: {
    title: "Registro delle operazioni",
    intro:
      "Chi ha fatto cosa e quando: membri, password, eliminazioni, fusioni, prezzi. Le righe restano {days} giorni, poi vengono cancellate automaticamente. Nessuno può modificarle.",
    empty: "Nessuna operazione registrata per ora.",
    more: "Mostra altre",
    error: "Impossibile caricare il registro.",
    actors: { user: "", service: "CookOps", script: "Script (gestione)", development: "Accesso tecnico" },
    roles: { owner: "proprietario", admin: "amministratore", editor: "redattore", viewer: "sola lettura" },
    csv: " (import CSV)",
    scopes: { read: "lettura", propose: "lettura + proposte" },
    actions: {
      "member.invited": "Invito creato per {target} ({role})",
      "member.invite_revoked": "Invito annullato per {target}",
      "member.joined": "{target} è entrato nel locale ({role})",
      "member.role_changed": "Ruolo di {target}: {from} → {to}",
      "member.removed": "{target} rimosso dal locale ({role})",
      "member.added": "{target} aggiunto ({role})",
      "account.password_changed": "Password cambiata",
      "account.password_reset": "Password reimpostata via e-mail",
      "account.password_reset_by_script": "Password provvisoria per {target}",
      "fiche.deleted": "Fiche eliminata: {target}",
      "fiche.archived": "Fiche archiviata: {target}",
      "fiche.validated": "Fiche validata (igiene e conservazione): {target}",
      "proposal.applied": "Proposta approvata ({token}): {target}, {fields}",
      "proposal.rejected": "Proposta rifiutata ({token}): {target}",
      "fiche.restored": "Fiche ripristinata: {target}",
      "supplier.renamed": "Fornitore rinominato: {from} → {to}",
      "supplier.deleted": "Fornitore eliminato: {target}",
      "supplier.merged": "Fornitore «{from}» unito a «{target}»",
      "product.renamed": "Prodotto rinominato: {from} → {to}",
      "product.deleted": "Prodotto eliminato: {target} ({supplier})",
      "product.merged": "Prodotto «{from}» unito a «{target}»",
      "price.changed": "Prezzo di {target} ({supplier}): {from} → {to}",
      "price.change_acknowledged": "Variazione di prezzo vista: {target}",
      "price.synced": "Prezzi ricevuti da CookOps: {updated} aggiornati su {received}",
      "catalog.codes_synced": "Codici prodotto ricevuti da CookOps: {updated} su {received}",
      "settings.renamed": "Locale rinominato: {from} → {to}",
      "site.deleted": "Punto vendita eliminato: {target}",
      "category.renamed": "Categoria rinominata: {from} → {to}",
      "category.deleted": "Categoria eliminata: {target}",
      "data.reset": "Dati reimpostati",
      "mcp_token.created": "Connessione IA creata: {target} ({scopes})",
      "mcp_token.revoked": "Connessione IA revocata: {target}",
    },
  },
  en: {
    title: "Activity log",
    intro:
      "Who did what, and when: members, passwords, deletions, merges, prices. Lines are kept for {days} days, then erased automatically. Nobody can edit them.",
    empty: "No activity recorded yet.",
    more: "Show more",
    error: "The activity log could not be loaded.",
    actors: { user: "", service: "CookOps", script: "Script (operations)", development: "Technical access" },
    roles: { owner: "owner", admin: "administrator", editor: "editor", viewer: "read-only" },
    csv: " (CSV import)",
    scopes: { read: "read", propose: "read + proposals" },
    actions: {
      "member.invited": "Invitation created for {target} ({role})",
      "member.invite_revoked": "Invitation cancelled for {target}",
      "member.joined": "{target} joined ({role})",
      "member.role_changed": "Role of {target}: {from} → {to}",
      "member.removed": "{target} removed ({role})",
      "member.added": "{target} added ({role})",
      "account.password_changed": "Password changed",
      "account.password_reset": "Password reset by e-mail",
      "account.password_reset_by_script": "Temporary password for {target}",
      "fiche.deleted": "Fiche deleted: {target}",
      "fiche.archived": "Fiche archived: {target}",
      "fiche.validated": "Fiche validated (hygiene and storage): {target}",
      "proposal.applied": "Proposal approved ({token}): {target}, {fields}",
      "proposal.rejected": "Proposal rejected ({token}): {target}",
      "fiche.restored": "Fiche restored: {target}",
      "supplier.renamed": "Supplier renamed: {from} → {to}",
      "supplier.deleted": "Supplier deleted: {target}",
      "supplier.merged": "Supplier “{from}” merged into “{target}”",
      "product.renamed": "Product renamed: {from} → {to}",
      "product.deleted": "Product deleted: {target} ({supplier})",
      "product.merged": "Product “{from}” merged into “{target}”",
      "price.changed": "Price of {target} ({supplier}): {from} → {to}",
      "price.change_acknowledged": "Price change seen: {target}",
      "price.synced": "Prices received from CookOps: {updated} updated out of {received}",
      "catalog.codes_synced": "Product codes received from CookOps: {updated} out of {received}",
      "settings.renamed": "Establishment renamed: {from} → {to}",
      "site.deleted": "Point of sale deleted: {target}",
      "category.renamed": "Category renamed: {from} → {to}",
      "category.deleted": "Category deleted: {target}",
      "data.reset": "Data reset",
      "mcp_token.created": "AI connection created: {target} ({scopes})",
      "mcp_token.revoked": "AI connection revoked: {target}",
    },
  },
};

const price = (value: unknown, unit: unknown) =>
  value == null ? "–" : `${formatCurrency(Number(value))}${unit ? ` / ${String(unit)}` : ""}`;

/** Phrase lisible pour une ligne du registre. */
export function describeAuditEntry(entry: AuditEntry, c: AuditCopy): string {
  const d = entry.details ?? {};
  const role = (value: unknown) => c.roles[String(value)] ?? String(value ?? "");
  const isPrice = entry.action === "price.changed";
  const values: Record<string, string | number> = {
    target: entry.targetLabel ?? "",
    supplier: String(d.supplier ?? ""),
    role: role(d.role),
    from: isPrice ? price(d.from, d.fromUnit) : entry.action === "member.role_changed" ? role(d.from) : String(d.from ?? ""),
    to: isPrice ? price(d.to, d.toUnit) : entry.action === "member.role_changed" ? role(d.to) : String(d.to ?? ""),
    updated: Number(d.updated ?? 0),
    received: Number(d.received ?? 0),
    scopes: Array.isArray(d.scopes) && d.scopes.includes("propose") ? c.scopes.propose : c.scopes.read,
  };
  const template = c.actions[entry.action];
  if (!template) return entry.action;
  return fillTemplate(template, values) + (isPrice && d.source === "csv" ? c.csv : "");
}
