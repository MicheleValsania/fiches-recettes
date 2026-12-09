import { useCallback, useEffect, useState } from "react";
import { localeByLang, t, type Lang } from "../i18n";
import { formatCurrency } from "../utils/costing";
import { formatChangePct, toNumber } from "../utils/priceFormat";
import { acknowledgePriceChange, listPriceChanges, type PriceChange } from "../utils/suppliers";

type Props = {
  lang: Lang;
};

export default function PriceChangesPanel({ lang }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [changes, setChanges] = useState<PriceChange[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      setChanges(await listPriceChanges(!showAll));
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [showAll]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onAcknowledge(changeId: string) {
    setBusyId(changeId);
    try {
      await acknowledgePriceChange(changeId);
      await load();
    } catch {
      setStatus("error");
    } finally {
      setBusyId(null);
    }
  }

  const dateFormatter = new Intl.DateTimeFormat(localeByLang[lang], { dateStyle: "short" });

  // Les variations à vérifier viennent des factures CookOps. Sans aucune en attente
  // (cas de tous les établissements sans CookOps), le panneau ne s'affiche pas.
  if (!showAll && status !== "error" && changes.length === 0) return null;

  return (
    <section className="price-changes" aria-live="polite">
      <div className="price-changes-header">
        <div>
          <h3 className="price-changes-title">
            {t(lang, showAll ? "prices.titleRecent" : "prices.titlePending")}
            {!showAll && changes.length > 0 ? <span className="price-changes-count">{changes.length}</span> : null}
          </h3>
          <p className="muted">{t(lang, "prices.description")}</p>
        </div>
        <button className="btn btn-outline" type="button" onClick={() => setShowAll((value) => !value)}>
          {t(lang, showAll ? "prices.showPending" : "prices.showRecent")}
        </button>
      </div>

      {status === "error" ? <div className="toolbar-hint">{t(lang, "prices.loadError")}</div> : null}
      {status === "ready" && changes.length === 0 ? (
        <div className="muted">{t(lang, showAll ? "prices.emptyRecent" : "prices.emptyPending")}</div>
      ) : null}

      {changes.length > 0 ? (
        <ul className="price-changes-list">
          {changes.map((change) => {
            const pct = toNumber(change.changePct);
            const previous = toNumber(change.previousUnitPrice);
            const next = toNumber(change.unitPrice);
            const unitSuffix = change.unit ? ` / ${change.unit}` : "";
            const date = change.effectiveDate || change.createdAt;
            return (
              <li
                key={change.id}
                className={`price-change ${change.flagged && !change.acknowledgedAt ? "price-change--flagged" : ""}`}
              >
                <div className="price-change-main">
                  <strong>{change.productName}</strong>
                  <span className="muted">{change.supplierName}</span>
                </div>
                <div className="price-change-values">
                  <span>{previous == null ? "-" : formatCurrency(previous)}</span>
                  <span aria-hidden="true">→</span>
                  <strong>
                    {next == null ? "-" : formatCurrency(next)}
                    {unitSuffix}
                  </strong>
                  {pct != null ? (
                    <span className={`price-change-pct ${pct > 0 ? "is-up" : "is-down"}`}>{formatChangePct(pct)}</span>
                  ) : null}
                </div>
                <div className="price-change-meta muted">
                  <span>{date ? dateFormatter.format(new Date(date)) : ""}</span>
                  {change.documentRef ? <span>{t(lang, "prices.document", { ref: change.documentRef })}</span> : null}
                  <span>{t(lang, "prices.affectedFiches", { count: change.affectedFiches })}</span>
                </div>
                {change.flagged && !change.acknowledgedAt ? (
                  <button
                    className="btn btn-outline"
                    type="button"
                    disabled={busyId === change.id}
                    onClick={() => onAcknowledge(change.id)}
                  >
                    {t(lang, "prices.acknowledge")}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
