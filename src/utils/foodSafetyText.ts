// Phrases de « Hygiène et conservation », communes au formulaire et à la fiche imprimée.

import { t, type Lang } from "../i18n.ts";
import type { SafetyControl, StorageRule, FoodSafety } from "../types/fiche.ts";
import { STORAGE_MAX_C, type SafetyIssue } from "./foodSafety.ts";

const shown = (value: string | undefined) => value?.trim() || "…";

/** Ce qu'il faut respecter, en une phrase. */
export function controlSummary(control: SafetyControl, lang: Lang): string {
  const temp = shown(control.tempC);
  const time = shown(control.time);
  const thickness = shown(control.thicknessMm);
  const parts: string[] = [];
  switch (control.type) {
    case "cooking":
      parts.push(control.time?.trim() ? t(lang, "fs.sum.cookingHold", { temp, time }) : t(lang, "fs.sum.cooking", { temp }));
      if (control.lowTemp) parts.push(t(lang, "fs.sum.lowTemp", { bath: shown(control.bathTempC), thickness }));
      break;
    case "cooling":
      parts.push(t(lang, "fs.sum.cooling", { temp, time }));
      if (control.thicknessMm?.trim()) parts.push(t(lang, "fs.sum.thickness", { thickness }));
      break;
    case "reheating":
      parts.push(t(lang, "fs.sum.reheating", { temp, time }));
      break;
    case "hot_holding":
      parts.push(t(lang, "fs.sum.hot_holding", { temp }));
      break;
    case "raw_fish":
      parts.push(control.fishProof ? t(lang, `fs.fish.${control.fishProof}`) : t(lang, "fs.sum.fishMissing"));
      break;
    default:
      return t(lang, `fs.hint.${control.type}`);
  }
  return `${parts.join(". ")}.`;
}

export const controlCheck = (control: SafetyControl, lang: Lang) =>
  control.check?.trim() || t(lang, `fs.check.${control.type}`);
export const controlAction = (control: SafetyControl, lang: Lang) =>
  control.action?.trim() || t(lang, `fs.action.${control.type}`);

export function storageSummary(rule: StorageRule, lang: Lang): string {
  const vars = { duration: shown(rule.duration), unit: t(lang, `fs.unit.${rule.unit}`) };
  return rule.tempMaxC.trim()
    ? t(lang, "fs.sum.storageTemp", { ...vars, temp: rule.tempMaxC.trim() })
    : t(lang, "fs.sum.storage", vars);
}

export function storageSource(rule: StorageRule, lang: Lang): string {
  if (!rule.source || rule.source === "pending") return t(lang, "fs.sum.pending");
  const source = t(lang, `fs.source.${rule.source}`);
  return t(lang, "fs.sum.source", { source: rule.proof?.trim() ? `${source} (${rule.proof.trim()})` : source });
}

export const storageMaxText = (rule: StorageRule) => String(STORAGE_MAX_C[rule.mode] ?? "").replace("-", "−");

/** Liste « Il manque : … », sans répétition. */
export function issueTexts(issues: SafetyIssue[], safety: FoodSafety | undefined, lang: Lang): string[] {
  return [
    ...new Set(
      issues.map((issue) => {
        const rule = issue.storage === undefined ? undefined : safety?.storage[issue.storage];
        const name = issue.control
          ? t(lang, `fs.control.${issue.control}`)
          : rule
            ? t(lang, `fs.mode.${rule.mode}`).toLowerCase()
            : "";
        return t(lang, `fs.issue.${issue.code}`, { name });
      })
    ),
  ];
}
