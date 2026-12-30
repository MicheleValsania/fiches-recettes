import { t, type Lang } from "../i18n";
import type { SubRecipeAllergens } from "../utils/subRecipeAllergens";
import { ALLERGENS, findAllergen, toggleAllergen, unknownAllergens } from "../utils/allergens";

type Props = {
  allergens: string[];
  /** Comparaison avec les sous-recettes de la fiche. */
  subRecipes: SubRecipeAllergens;
  lang: Lang;
  onChange: (next: string[]) => void;
};

/** Les 14 allergènes à cocher ; un ancien texte non reconnu reste affiché jusqu'à ce qu'on le retire. */
export default function AllergenPicker({ allergens, subRecipes, lang, onChange }: Props) {
  const present = new Set(allergens.map((text) => findAllergen(text)?.id));
  const unknown = [...new Set(unknownAllergens(allergens))];
  return (
    <div className="fs">
      <p className="fs-hint">
        {t(lang, "allergens.hint")} {subRecipes.pending ? t(lang, "allergens.subRecipes") : null}
      </p>
      <div className="fs-chips" role="group" aria-label={t(lang, "form.allergens")}>
        {ALLERGENS.map((allergen) => (
          <button
            key={allergen.id}
            type="button"
            className="fs-chip"
            aria-pressed={present.has(allergen.id)}
            onClick={() => onChange(toggleAllergen(allergens, allergen.id))}
          >
            {allergen[lang]}
          </button>
        ))}
      </div>
      {subRecipes.missing.length ? (
        <div className="fs-tip" role="status">
          <strong>{t(lang, "allergens.missing")}</strong>
          <ul className="fs-unknown">
            {subRecipes.missing.map(({ id, sources }) => {
              const name = ALLERGENS.find((allergen) => allergen.id === id)![lang];
              return (
                <li key={id}>
                  <span>{t(lang, "allergens.missingFrom", { name, sources: sources.join(", ") })}</span>
                  <button type="button" className="fs-link" onClick={() => onChange(toggleAllergen(allergens, id))}>
                    {t(lang, "allergens.add", { name })}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {subRecipes.unchecked.length ? (
        <div className="fs-tip">
          {t(lang, "allergens.unchecked")}
          <ul className="fs-unknown">
            {subRecipes.unchecked.map(({ name, reason }) => (
              <li key={name}>{t(lang, `allergens.unchecked.${reason}`, { name })}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {unknown.length ? (
        <div className="fs-tip">
          {t(lang, "allergens.unknown")}
          <ul className="fs-unknown">
            {unknown.map((name) => (
              <li key={name}>
                <span>« {name} »</span>
                <button type="button" className="fs-link" onClick={() => onChange(allergens.filter((text) => text !== name))}>
                  {t(lang, "allergens.remove", { name })}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
