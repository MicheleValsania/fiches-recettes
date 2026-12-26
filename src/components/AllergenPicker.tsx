import { t, type Lang } from "../i18n";
import { ALLERGENS, findAllergen, toggleAllergen, unknownAllergens } from "../utils/allergens";

type Props = {
  allergens: string[];
  hasSubRecipes: boolean;
  lang: Lang;
  onChange: (next: string[]) => void;
};

/** Les 14 allergènes à cocher ; un ancien texte non reconnu reste affiché jusqu'à ce qu'on le retire. */
export default function AllergenPicker({ allergens, hasSubRecipes, lang, onChange }: Props) {
  const present = new Set(allergens.map((text) => findAllergen(text)?.id));
  const unknown = [...new Set(unknownAllergens(allergens))];
  return (
    <div className="fs">
      <p className="fs-hint">
        {t(lang, "allergens.hint")} {hasSubRecipes ? t(lang, "allergens.subRecipes") : null}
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
