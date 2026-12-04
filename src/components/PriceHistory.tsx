import { useEffect, useState } from "react";
import { localeByLang, t, type Lang } from "../i18n";
import { formatCurrency } from "../utils/costing";
import { formatChangePct, toNumber } from "../utils/priceFormat";
import { getPriceHistory, type PriceHistoryEntry } from "../utils/suppliers";

type Props = {
  lang: Lang;
  supplierId: string;
  productId: string;
  /** Changes when the product is saved, so the history reloads. */
  refreshKey: string;
};

const SOURCE_KEYS = {
  manual: "priceHistory.source.manual",
  csv: "priceHistory.source.csv",
  cookops: "priceHistory.source.cookops",
} as const;

function formatPrice(value: number | string | null, unit: string | null) {
  const amount = toNumber(value);
  if (amount == null) return "-";
  return unit ? `${formatCurrency(amount)} / ${unit}` : formatCurrency(amount);
}

export default function PriceHistory({ lang, supplierId, productId, refreshKey }: Props) {
  const requestKey = `${supplierId}:${productId}:${refreshKey}`;
  const [result, setResult] = useState<{ key: string; entries: PriceHistoryEntry[]; failed: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    getPriceHistory(supplierId, productId)
      .then((rows) => {
        if (active) setResult({ key: requestKey, entries: rows, failed: false });
      })
      .catch(() => {
        if (active) setResult({ key: requestKey, entries: [], failed: true });
      });
    return () => {
      active = false;
    };
  }, [supplierId, productId, requestKey]);

  const status = !result || result.key !== requestKey ? "loading" : result.failed ? "error" : "ready";
  const entries = result?.entries ?? [];

  const dateFormatter = new Intl.DateTimeFormat(localeByLang[lang], { dateStyle: "short" });

  if (status === "loading") return <div className="price-history muted">{t(lang, "priceHistory.loading")}</div>;
  if (status === "error") return <div className="price-history toolbar-hint">{t(lang, "priceHistory.error")}</div>;
  if (entries.length === 0) return <div className="price-history muted">{t(lang, "priceHistory.empty")}</div>;

  return (
    <div className="price-history">
      <table className="price-history-table">
        <thead>
          <tr>
            <th>{t(lang, "priceHistory.colDate")}</th>
            <th>{t(lang, "priceHistory.colSource")}</th>
            <th>{t(lang, "priceHistory.colPrice")}</th>
            <th>{t(lang, "priceHistory.colChange")}</th>
            <th>{t(lang, "priceHistory.colDocument")}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const pct = toNumber(entry.changePct);
            return (
              <tr key={entry.id} className={entry.flagged && !entry.acknowledgedAt ? "is-flagged" : undefined}>
                <td>{dateFormatter.format(new Date(entry.createdAt))}</td>
                <td>{t(lang, SOURCE_KEYS[entry.source])}</td>
                <td>
                  <span className="muted">{formatPrice(entry.previousUnitPrice, entry.previousUnit)}</span>
                  {" → "}
                  <strong>{formatPrice(entry.unitPrice, entry.unit)}</strong>
                  {entry.source === "cookops" && entry.sourceUnit && entry.sourceUnit !== entry.unit ? (
                    <span className="muted price-history-source">
                      {" "}
                      ({t(lang, "priceHistory.invoiced", { value: formatPrice(entry.sourceUnitPrice, entry.sourceUnit) })})
                    </span>
                  ) : null}
                </td>
                <td>
                  {pct != null ? (
                    <span className={`price-change-pct ${pct > 0 ? "is-up" : "is-down"}`}>{formatChangePct(pct)}</span>
                  ) : (
                    "-"
                  )}
                </td>
                <td>
                  {entry.documentRef
                    ? entry.effectiveDate
                      ? t(lang, "priceHistory.documentDated", {
                          ref: entry.documentRef,
                          date: dateFormatter.format(new Date(entry.effectiveDate)),
                        })
                      : entry.documentRef
                    : "-"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
