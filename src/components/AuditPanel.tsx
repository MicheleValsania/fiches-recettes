import { useCallback, useEffect, useState } from "react";

import { fillTemplate, type Lang } from "../i18n";
import { auditCopies, describeAuditEntry, type AuditEntry } from "../utils/auditText";
import { listAudit } from "../utils/db";

// Registre des opérations sensibles (server/audit.js), en lecture seule pour le propriétaire
// et les administrateurs. Libellés : src/utils/auditText.ts.

export default function AuditPanel({ lang }: { lang: Lang }) {
  const c = auditCopies[lang];
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState(365);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async (before: string | null) => {
    try {
      const page = await listAudit(before);
      setEntries((current) => (before ? [...current, ...page.entries] : page.entries));
      setNextBefore(page.nextBefore);
      setRetentionDays(page.retentionDays);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load(null);
  }, [load]);

  const when = new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short" });

  return (
    <fieldset className="settings-block audit-panel">
      <legend>{c.title}</legend>
      <p className="field-help">{fillTemplate(c.intro, { days: retentionDays })}</p>
      {error ? (
        <p className="settings-message" role="alert">
          {c.error}
        </p>
      ) : null}
      {loaded && !error && entries.length === 0 ? <p className="muted">{c.empty}</p> : null}
      <ul className="audit-list">
        {entries.map((entry) => (
          <li key={entry.id} className="audit-row">
            <time className="audit-when muted" dateTime={entry.occurredAt}>
              {when.format(new Date(entry.occurredAt))}
            </time>
            <span className="audit-what">{describeAuditEntry(entry, c)}</span>
            <span className="audit-who muted">{entry.actorKind === "user" ? entry.actorLabel ?? "" : c.actors[entry.actorKind]}</span>
          </li>
        ))}
      </ul>
      {nextBefore ? (
        <button className="btn btn-ghost btn-compact" type="button" onClick={() => void load(nextBefore)}>
          {c.more}
        </button>
      ) : null}
    </fieldset>
  );
}

