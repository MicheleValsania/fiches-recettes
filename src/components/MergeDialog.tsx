import { useState } from "react";

import type { Lang } from "../i18n";
import { looksSimilar, type NameKind } from "../utils/nameMatch";

// Fenêtre « Fusionner avec… » : choisir l'élément à garder pour un fournisseur ou un produit
// saisi en double. Les noms proches sont proposés en premier.

type Option = { id: string; name: string };
type Props = {
  lang: Lang;
  kind: NameKind;
  source: Option;
  options: Option[];
  onCancel: () => void;
  onConfirm: (targetId: string) => void;
};

const copies = {
  fr: {
    supplier: "Fusionner le fournisseur « {name} »",
    product: "Fusionner le produit « {name} »",
    keep: "Garder",
    similar: "Noms proches",
    others: "Autres",
    supplierExplain:
      "Ses produits passent chez le fournisseur gardé (un produit de même nom est fusionné), ainsi que l'historique des prix et les ingrédients des fiches. « {name} » est ensuite supprimé. Cette opération ne peut pas être annulée.",
    productExplain:
      "L'historique des prix et les ingrédients des fiches passent sur le produit gardé, qui conserve son prix ; un code ou un prix qui lui manque est repris. « {name} » est ensuite supprimé. Cette opération ne peut pas être annulée.",
    cancel: "Annuler",
    confirm: "Fusionner",
    none: "Aucun autre élément avec lequel fusionner.",
  },
  it: {
    supplier: "Unisci il fornitore « {name} »",
    product: "Unisci il prodotto « {name} »",
    keep: "Tieni",
    similar: "Nomi simili",
    others: "Altri",
    supplierExplain:
      "I suoi prodotti passano al fornitore che tieni (un prodotto con lo stesso nome viene unito), insieme allo storico dei prezzi e agli ingredienti delle fiches. « {name} » viene poi eliminato. L'operazione non si può annullare.",
    productExplain:
      "Lo storico dei prezzi e gli ingredienti delle fiches passano al prodotto che tieni, che conserva il suo prezzo; un codice o un prezzo mancante viene ripreso. « {name} » viene poi eliminato. L'operazione non si può annullare.",
    cancel: "Annulla",
    confirm: "Unisci",
    none: "Nessun altro elemento con cui unire.",
  },
  en: {
    supplier: "Merge the supplier « {name} »",
    product: "Merge the product « {name} »",
    keep: "Keep",
    similar: "Similar names",
    others: "Others",
    supplierExplain:
      "Its products move to the supplier you keep (a product with the same name is merged), with their price history and the sheets' ingredients. « {name} » is then deleted. This cannot be undone.",
    productExplain:
      "The price history and the sheets' ingredients move to the product you keep, which keeps its price; a missing code or price is copied over. « {name} » is then deleted. This cannot be undone.",
    cancel: "Cancel",
    confirm: "Merge",
    none: "Nothing else to merge with.",
  },
} satisfies Record<Lang, Record<string, string>>;

const fill = (text: string, name: string) => text.replace("{name}", name);

export default function MergeDialog({ lang, kind, source, options, onCancel, onConfirm }: Props) {
  const c = copies[lang];
  const candidates = options.filter((option) => option.id !== source.id);
  const similar = candidates.filter((option) => looksSimilar(source.name, option.name, kind));
  const others = candidates.filter((option) => !similar.includes(option));
  const [target, setTarget] = useState((similar[0] ?? candidates[0])?.id ?? "");

  return (
    <div className="setup-backdrop no-print" role="presentation">
      <section className="setup-modal setup-modal--small" role="dialog" aria-modal="true" aria-labelledby="merge-title">
        <h2 id="merge-title">{fill(kind === "supplier" ? c.supplier : c.product, source.name)}</h2>
        {candidates.length === 0 ? (
          <p>{c.none}</p>
        ) : (
          <>
            <label className="field">
              <span className="field-label">{c.keep}</span>
              <select className="input" value={target} onChange={(event) => setTarget(event.target.value)}>
                {similar.length ? (
                  <optgroup label={c.similar}>
                    {similar.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                <optgroup label={c.others}>
                  {others.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <p className="field-help">{fill(kind === "supplier" ? c.supplierExplain : c.productExplain, source.name)}</p>
          </>
        )}
        <div className="setup-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            {c.cancel}
          </button>
          <button type="button" className="btn btn-primary" disabled={!target} onClick={() => onConfirm(target)}>
            {c.confirm}
          </button>
        </div>
      </section>
    </div>
  );
}
