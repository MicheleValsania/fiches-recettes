import { useState } from "react";

import type { Lang } from "../i18n";
import { ApiError, changePassword } from "../utils/db";

type Props = { lang: Lang; onClose: () => void };

const copies = {
  fr: {
    title: "Changer le mot de passe",
    current: "Mot de passe actuel",
    next: "Nouveau mot de passe (12 caractères minimum)",
    confirm: "Confirmer le nouveau mot de passe",
    hint: "Une phrase de plusieurs mots est plus facile à retenir et plus sûre qu'un mot compliqué.",
    save: "Changer",
    cancel: "Annuler",
    done: "Mot de passe changé. Utilisez-le à votre prochaine connexion.",
    close: "Fermer",
    mismatch: "Les deux nouveaux mots de passe ne sont pas identiques.",
    tooShort: "Le nouveau mot de passe doit contenir au moins 12 caractères.",
    unchanged: "Le nouveau mot de passe doit être différent de l'actuel.",
    wrong: "Mot de passe actuel incorrect.",
    tooMany: "Trop d'essais. Réessayez dans quelques minutes.",
    error: "Le changement a échoué. Réessayez.",
  },
  it: {
    title: "Cambia password",
    current: "Password attuale",
    next: "Nuova password (almeno 12 caratteri)",
    confirm: "Conferma la nuova password",
    hint: "Una frase di più parole è più facile da ricordare e più sicura di una parola complicata.",
    save: "Cambia",
    cancel: "Annulla",
    done: "Password cambiata. Usala al prossimo accesso.",
    close: "Chiudi",
    mismatch: "Le due nuove password non coincidono.",
    tooShort: "La nuova password deve avere almeno 12 caratteri.",
    unchanged: "La nuova password deve essere diversa da quella attuale.",
    wrong: "Password attuale errata.",
    tooMany: "Troppi tentativi. Riprova tra qualche minuto.",
    error: "Cambio non riuscito. Riprova.",
  },
  en: {
    title: "Change password",
    current: "Current password",
    next: "New password (at least 12 characters)",
    confirm: "Confirm the new password",
    hint: "A phrase of several words is easier to remember and safer than a complicated word.",
    save: "Change",
    cancel: "Cancel",
    done: "Password changed. Use it next time you log in.",
    close: "Close",
    mismatch: "The two new passwords do not match.",
    tooShort: "The new password must be at least 12 characters long.",
    unchanged: "The new password must differ from the current one.",
    wrong: "Current password is incorrect.",
    tooMany: "Too many attempts. Try again in a few minutes.",
    error: "The change failed. Please try again.",
  },
} satisfies Record<Lang, Record<string, string>>;

export default function PasswordDialog({ lang, onClose }: Props) {
  const c = copies[lang];
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (next.length < 12) return setError(c.tooShort);
    if (next !== confirmation) return setError(c.mismatch);
    setBusy(true);
    setError("");
    try {
      await changePassword(current, next);
      setDone(true);
    } catch (problem) {
      const code = problem instanceof ApiError ? problem.code : "";
      setError(
        code === "invalid_current_password"
          ? c.wrong
          : code === "password_unchanged"
            ? c.unchanged
            : code === "password_too_short"
              ? c.tooShort
              : code === "too_many_attempts"
                ? c.tooMany
                : c.error
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="setup-backdrop no-print" role="presentation">
      <section className="setup-modal setup-modal--small" role="dialog" aria-modal="true" aria-labelledby="password-title">
        <h2 id="password-title">{c.title}</h2>
        {done ? (
          <>
            <p role="status">{c.done}</p>
            <div className="setup-actions">
              <span />
              <button type="button" className="btn btn-primary" onClick={onClose}>
                {c.close}
              </button>
            </div>
          </>
        ) : (
          <form
            className="password-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label className="field">
              <span className="field-label">{c.current}</span>
              <input className="input" type="password" autoComplete="current-password" value={current}
                onChange={(event) => setCurrent(event.target.value)} required />
            </label>
            <label className="field">
              <span className="field-label">{c.next}</span>
              <input className="input" type="password" autoComplete="new-password" minLength={12} value={next}
                onChange={(event) => setNext(event.target.value)} required />
            </label>
            <label className="field">
              <span className="field-label">{c.confirm}</span>
              <input className="input" type="password" autoComplete="new-password" minLength={12} value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)} required />
            </label>
            <p className="field-help">{c.hint}</p>
            {error ? <p className="setup-error" role="alert">{error}</p> : null}
            <div className="setup-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
                {c.cancel}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {c.save}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
