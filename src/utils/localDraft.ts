// Brouillon de la fiche en cours, gardé dans le navigateur.
// Il est lié à l'organisation et à l'utilisateur : sur un poste partagé,
// une autre personne ne voit pas la fiche (ni ses coûts) laissée par la précédente.

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type SessionLike = { tenant: { id: string }; user: { id: string } | null };

/** Ancienne clé commune à tous les comptes : à supprimer, jamais à relire. */
export const LEGACY_DRAFT_KEY = "fiche-technique:v1";

function userPart(session: SessionLike) {
  return session.user?.id || "legacy";
}

export function draftKey(session: SessionLike) {
  return `fiches-recettes:draft:${session.tenant.id}:${userPart(session)}`;
}

export function onboardingKey(session: SessionLike) {
  return `fiches-recettes:onboarding:${session.tenant.id}:${userPart(session)}`;
}

export function readDraft<T = unknown>(storage: StorageLike, session: SessionLike): T | null {
  try {
    const raw = storage.getItem(draftKey(session));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeDraft(storage: StorageLike, session: SessionLike, draft: unknown) {
  try {
    storage.setItem(draftKey(session), JSON.stringify(draft));
  } catch {
    // Stockage plein ou refusé : la fiche reste enregistrable en base.
  }
}

export function purgeLegacyDraft(storage: StorageLike) {
  try {
    storage.removeItem(LEGACY_DRAFT_KEY);
  } catch {
    // rien à faire
  }
}

/** À la déconnexion : efface ce que ce compte a laissé dans le navigateur. */
export function clearSessionData(storage: StorageLike, session: SessionLike) {
  for (const key of [draftKey(session), onboardingKey(session)]) {
    try {
      storage.removeItem(key);
    } catch {
      // rien à faire
    }
  }
}
