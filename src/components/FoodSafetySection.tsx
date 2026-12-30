import { useId, useState, type ReactNode } from "react";

import { localeByLang, t, type Lang } from "../i18n";
import type { FicheTechnique, FoodSafety, SafetyControl, SafetyControlType, StorageRule } from "../types/fiche";
import {
  CONTROL_TYPES,
  FISH_PROOFS,
  SHELF_LIFE_SOURCES,
  SHELF_LIFE_UNITS,
  STORAGE_MODES,
  activeStorage,
  analysisAdvised,
  controlIssues,
  defaultStorageTemp,
  foodSafetyIssues,
  isControlSofter,
  isStorageSofter,
  newControl,
  newStorageRule,
  normalizeFoodSafety,
  reviewState,
} from "../utils/foodSafety";
import { ALLERGENS } from "../utils/allergens";
import { controlAction, controlCheck, controlSummary, issueTexts, storageMaxText } from "../utils/foodSafetyText";

type Props = {
  fiche: FicheTechnique;
  lang: Lang;
  canValidate: boolean;
  busy: boolean;
  /** Allergènes des sous-recettes absents de la fiche : rappelés avant de valider, sans bloquer. */
  missingAllergens: string[];
  onChange: (next: FoodSafety) => void;
  onValidate: () => void;
};

const EMPTY: FoodSafety = { service: "", controls: [], storage: [] };

type TextFieldProps = { label: string; value: string | undefined; onChange: (value: string) => void; wide?: boolean; numeric?: boolean };

function TextField({ label, value, onChange, wide = false, numeric = false }: TextFieldProps) {
  const id = useId();
  return (
    <div className={`fs-field${wide ? " fs-field--wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        value={value ?? ""}
        inputMode={numeric ? "decimal" : "text"}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function SelectField(props: { label: string; value: string; onChange: (value: string) => void; wide?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <div className={`fs-field${props.wide ? " fs-field--wide" : ""}`}>
      <label htmlFor={id}>{props.label}</label>
      <select id={id} className="input" value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        {props.children}
      </select>
    </div>
  );
}

/** À monter avec key={fiche.id} : les contrôles incomplets s'ouvrent, les autres tiennent sur une ligne. */
export default function FoodSafetySection({ fiche, lang, canValidate, busy, missingAllergens, onChange, onValidate }: Props) {
  const safety = normalizeFoodSafety(fiche.foodSafety) ?? EMPTY;
  const [open, setOpen] = useState<Set<SafetyControlType>>(
    () => new Set(safety.controls.filter((control) => controlIssues(control).length).map((control) => control.type))
  );
  const [editing, setEditing] = useState<Set<SafetyControlType>>(() => new Set());

  const setOpened = (type: SafetyControlType, opened: boolean) =>
    setOpen((previous) => {
      const next = new Set(previous);
      if (opened) next.add(type);
      else next.delete(type);
      return next;
    });

  const setControl = (type: SafetyControlType, patch: Partial<SafetyControl>) =>
    onChange({ ...safety, controls: safety.controls.map((c) => (c.type === type ? { ...c, ...patch } : c)) });
  const setStorage = (index: number, patch: Partial<StorageRule>) =>
    onChange({ ...safety, storage: safety.storage.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)) });

  const setService = (service: "immediate" | "advance") =>
    onChange({
      ...safety,
      service,
      storage: service === "advance" && safety.storage.length === 0 ? [newStorageRule()] : safety.storage,
    });

  const toggleControl = (type: SafetyControlType) => {
    const exists = safety.controls.some((control) => control.type === type);
    setOpened(type, !exists);
    onChange({
      ...safety,
      controls: exists
        ? safety.controls.filter((control) => control.type !== type)
        : CONTROL_TYPES.flatMap((item) => safety.controls.find((c) => c.type === item) ?? (item === type ? [newControl(type)] : [])),
    });
  };

  const controlFields = (control: SafetyControl) => {
    const field = (key: "tempC" | "time" | "bathTempC" | "thicknessMm", label: string) => (
      <TextField numeric label={label} value={control[key]} onChange={(value) => setControl(control.type, { [key]: value })} />
    );
    switch (control.type) {
      case "cooking":
        return (
          <>
            <div className="fs-fields">
              {field("tempC", t(lang, "fs.field.coreTemp"))}
              {field("time", t(lang, "fs.field.holdMinutes"))}
              {control.lowTemp ? field("bathTempC", t(lang, "fs.field.bathTemp")) : null}
              {control.lowTemp ? field("thicknessMm", t(lang, "fs.field.thickness")) : null}
            </div>
            <button type="button" className="fs-link" onClick={() => setControl("cooking", { lowTemp: !control.lowTemp })}>
              {t(lang, control.lowTemp ? "fs.lowTempOff" : "fs.lowTemp")}
            </button>
          </>
        );
      case "cooling":
        return (
          <div className="fs-fields">
            {field("tempC", t(lang, "fs.field.below"))}
            {field("time", t(lang, "fs.field.withinHours"))}
            {field("thicknessMm", t(lang, "fs.field.thicknessOptional"))}
          </div>
        );
      case "reheating":
        return (
          <div className="fs-fields">
            {field("tempC", t(lang, "fs.field.atLeast"))}
            {field("time", t(lang, "fs.field.withinHours"))}
          </div>
        );
      case "hot_holding":
        return <div className="fs-fields">{field("tempC", t(lang, "fs.field.atLeast"))}</div>;
      case "raw_fish":
        return (
          <div className="fs-fields">
            <SelectField
              wide
              label={t(lang, "fs.field.fishProof")}
              value={control.fishProof ?? ""}
              onChange={(value) => setControl("raw_fish", { fishProof: FISH_PROOFS.find((item) => item === value) })}
            >
              <option value="">{t(lang, "fs.choose")}</option>
              {FISH_PROOFS.map((proof) => (
                <option key={proof} value={proof}>
                  {t(lang, `fs.fish.${proof}`)}
                </option>
              ))}
            </SelectField>
          </div>
        );
      default:
        return null;
    }
  };

  const controlCard = (control: SafetyControl) => {
    const { type } = control;
    const name = t(lang, `fs.control.${type}`);
    const incomplete = controlIssues(control).length > 0;
    if (!open.has(type)) {
      return (
        <button key={type} type="button" className="fs-closed" aria-expanded={false} onClick={() => setOpened(type, true)}>
          <span className={incomplete ? "fs-mark fs-mark--missing" : "fs-mark"} aria-hidden="true">
            {incomplete ? "!" : "✓"}
          </span>
          <span className="fs-closed-text">
            <strong>{name}</strong>
            <span>{controlSummary(control, lang)}</span>
          </span>
          <span className="fs-closed-edit">{t(lang, "fs.edit")}</span>
        </button>
      );
    }
    return (
      <div key={type} className="fs-card" role="group" aria-label={name}>
        <div className="fs-card-head">
          <h4>{name}</h4>
          {type === "vacuum" ? <span className="fs-badge">{t(lang, "fs.badge.record")}</span> : null}
          {type === "cooking" || type === "raw_fish" || type === "vacuum" ? null : (
            <span className="fs-badge">{t(lang, "fs.badge.guide")}</span>
          )}
        </div>
        <p className="fs-hint">{t(lang, `fs.hint.${type}`)}</p>
        {controlFields(control)}
        {isControlSofter(control) ? (
          <div className="fs-tip">
            {t(lang, "fs.softer")}
            <TextField wide label={t(lang, "fs.field.reason")} value={control.reason} onChange={(reason) => setControl(type, { reason })} />
          </div>
        ) : null}
        {editing.has(type) ? (
          <div className="fs-fields">
            <TextField
              wide
              label={t(lang, "fs.field.check")}
              value={control.check ?? t(lang, `fs.check.${type}`)}
              onChange={(check) => setControl(type, { check })}
            />
            <TextField
              wide
              label={t(lang, "fs.field.action")}
              value={control.action ?? t(lang, `fs.action.${type}`)}
              onChange={(action) => setControl(type, { action })}
            />
          </div>
        ) : (
          <>
            <p className="fs-sentences">
              <strong>{t(lang, "fs.verify")}</strong> {controlCheck(control, lang)}
              <br />
              <strong>{t(lang, "fs.otherwise")}</strong> {controlAction(control, lang)}
            </p>
            <button type="button" className="fs-link" onClick={() => setEditing((previous) => new Set(previous).add(type))}>
              {t(lang, "fs.editSentences")}
            </button>
          </>
        )}
        <button type="button" className="btn btn-outline fs-done" onClick={() => setOpened(type, false)}>
          {t(lang, "fs.done")}
        </button>
      </div>
    );
  };

  const storageCard = (rule: StorageRule, index: number) => (
    <div key={index} className="fs-card" role="group" aria-label={`${t(lang, "fs.storageMode")} ${index + 1}`}>
      <div className="fs-fields">
        <SelectField
          wide
          label={t(lang, "fs.storageMode")}
          value={rule.mode}
          onChange={(value) => {
            const mode = STORAGE_MODES.find((item) => item === value) ?? "FRESH";
            setStorage(index, { mode, tempMaxC: defaultStorageTemp(mode) });
          }}
        >
          {STORAGE_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(lang, `fs.mode.${mode}`)}
            </option>
          ))}
        </SelectField>
        {/* Clavier texte : le clavier décimal d'un iPhone n'a pas de signe moins. */}
        <TextField label={t(lang, "fs.maxTemp")} value={rule.tempMaxC} onChange={(tempMaxC) => setStorage(index, { tempMaxC })} />
        <TextField numeric label={t(lang, "fs.duration")} value={rule.duration} onChange={(duration) => setStorage(index, { duration })} />
        <SelectField
          label={t(lang, "fs.unit")}
          value={rule.unit}
          onChange={(value) => setStorage(index, { unit: SHELF_LIFE_UNITS.find((item) => item === value) ?? "days" })}
        >
          {SHELF_LIFE_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {t(lang, `fs.unit.${unit}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          wide
          label={t(lang, "fs.source")}
          value={rule.source}
          onChange={(value) => setStorage(index, { source: SHELF_LIFE_SOURCES.find((item) => item === value) ?? "" })}
        >
          <option value="">{t(lang, "fs.choose")}</option>
          {SHELF_LIFE_SOURCES.map((source) => (
            <option key={source} value={source}>
              {t(lang, `fs.source.${source}`)}
            </option>
          ))}
        </SelectField>
        {rule.source === "lab" || rule.source === "manufacturer" ? (
          <TextField wide label={t(lang, "fs.proof")} value={rule.proof} onChange={(proof) => setStorage(index, { proof })} />
        ) : null}
      </div>
      {rule.mode === "FROZEN" ? <p className="fs-hint">{t(lang, "fs.frozenHint")}</p> : null}
      {analysisAdvised(rule) ? <p className="fs-tip">{t(lang, "fs.analysisTip")}</p> : null}
      {isStorageSofter(rule) ? (
        <div className="fs-tip">
          {t(lang, "fs.softerStorage", { max: storageMaxText(rule) })}
          <TextField wide label={t(lang, "fs.field.reason")} value={rule.reason} onChange={(reason) => setStorage(index, { reason })} />
        </div>
      ) : null}
      <button
        type="button"
        className="fs-link"
        onClick={() => onChange({ ...safety, storage: safety.storage.filter((_, i) => i !== index) })}
      >
        {t(lang, "fs.removeStorage")}
      </button>
    </div>
  );

  const review = reviewState(fiche);
  const missing = issueTexts(foodSafetyIssues({ allergens: fiche.allergens, foodSafety: safety }), safety, lang);
  const has = (type: SafetyControlType) => safety.controls.some((control) => control.type === type);
  const forgotCooling = activeStorage(safety).length > 0 && has("cooking") && !has("cooling");
  const validatedDate = fiche.validation ? new Date(fiche.validation.validatedAt).toLocaleDateString(localeByLang[lang]) : "";

  return (
    <section className="fs" data-testid="food-safety">
      <h3>{t(lang, "fs.title")}</h3>
      <p className="fs-hint">{t(lang, "fs.subtitle")}</p>

      <h4 className="fs-question" data-tour="fs-service">{t(lang, "fs.service")}</h4>
      <div className="fs-choices">
        {(["immediate", "advance"] as const).map((service) => (
          <button
            key={service}
            type="button"
            className="fs-choice"
            aria-pressed={safety.service === service}
            onClick={() => setService(service)}
          >
            {t(lang, `fs.service.${service}`)}
            <span>{t(lang, `fs.service.${service}Hint`)}</span>
          </button>
        ))}
      </div>

      {safety.service ? (
        <>
          <h4 className="fs-question" data-tour="fs-controls">{t(lang, "fs.controls")}</h4>
          <p className="fs-hint">{t(lang, "fs.controlsHint")}</p>
          <div className="fs-chips">
            {CONTROL_TYPES.map((type) => (
              <button key={type} type="button" className="fs-chip" aria-pressed={has(type)} onClick={() => toggleControl(type)}>
                {t(lang, `fs.control.${type}`)}
              </button>
            ))}
          </div>
          {safety.controls.map(controlCard)}
        </>
      ) : null}

      {safety.service === "advance" ? (
        <>
          <h4 className="fs-question" data-tour="fs-storage">{t(lang, "fs.storage")}</h4>
          <p className="fs-hint">{t(lang, "fs.storageHint")}</p>
          {safety.storage.map(storageCard)}
          <button type="button" className="fs-link" onClick={() => onChange({ ...safety, storage: [...safety.storage, newStorageRule()] })}>
            {t(lang, "fs.addStorage")}
          </button>
        </>
      ) : null}

      {missingAllergens.length ? (
        <p className="fs-tip">
          {t(lang, "fs.subRecipeAllergens", {
            names: ALLERGENS.filter(({ id }) => missingAllergens.includes(id)).map((allergen) => allergen[lang]).join(", "),
          })}
        </p>
      ) : null}

      <div className={`fs-end${review === "validated" || missing.length === 0 ? " fs-end--ok" : ""}`} aria-live="polite" data-tour="fs-end">
        {review === "validated" && fiche.validation ? (
          <>
            <strong>{t(lang, "fs.validated")}</strong>
            <p>
              {fiche.validation.validatedBy
                ? t(lang, "fs.validatedBy", { name: fiche.validation.validatedBy, date: validatedDate })
                : t(lang, "fs.validatedOn", { date: validatedDate })}{" "}
              {t(lang, "fs.validatedHint")}
            </p>
          </>
        ) : (
          <>
            {review === "changed" ? <strong>{t(lang, "fs.changed")}</strong> : null}
            {missing.length ? <strong>{t(lang, "fs.missing")}</strong> : review === "changed" ? null : <strong>{t(lang, "fs.complete")}</strong>}
            {missing.length ? (
              <ul>
                {missing.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            ) : null}
            {forgotCooling ? <p>{t(lang, "fs.coolingTip")}</p> : null}
          </>
        )}
      </div>

      {review === "validated" ? null : canValidate ? (
        <>
          <button type="button" className="btn btn-primary fs-validate" disabled={busy || missing.length > 0} onClick={onValidate}>
            {t(lang, "fs.validate")}
          </button>
          <p className="fs-hint">{t(lang, "fs.confirm")}</p>
        </>
      ) : (
        <p className="fs-hint">{t(lang, "fs.managerOnly")}</p>
      )}
    </section>
  );
}
