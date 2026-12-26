import { useEffect } from "react";

import { t, type Lang } from "../i18n";

export type NoticeState = { id: number; text: string; tone: "ok" | "error" };

const VISIBLE_MS = 5000;

type Props = { lang: Lang; notice: NoticeState | null; busy: boolean; onClose: () => void };

/**
 * Réponse à un clic, toujours visible même au milieu d'une longue fiche : une barre pendant l'opération,
 * puis le résultat. Un succès s'efface seul ; une erreur reste jusqu'à ce qu'on la ferme.
 */
export default function Notice({ lang, notice, busy, onClose }: Props) {
  useEffect(() => {
    if (!notice || notice.tone === "error" || busy) return;
    const timer = window.setTimeout(onClose, VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [notice, busy, onClose]);

  return (
    <>
      {busy ? <div className="busy-bar no-print" /> : null}
      <div className="notice-area no-print" role="status">
        {notice ? (
          <div key={notice.id} className={`notice notice--${notice.tone}`}>
            <span aria-hidden="true">{notice.tone === "error" ? "!" : busy ? "…" : "✓"}</span>
            <p>{notice.text}</p>
            <button type="button" onClick={onClose} aria-label={t(lang, "notice.close")}>
              ×
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}
