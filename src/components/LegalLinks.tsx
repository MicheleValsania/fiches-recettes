import { t, type Lang } from "../i18n";

// Pages statiques (public/legal) : lisibles sans compte et sans JavaScript.
export const LEGAL_PAGES = {
  privacy: "/legal/confidentialite.html",
  notice: "/legal/mentions-legales.html",
  pilot: "/legal/conditions-pilote.html",
} as const;

// Guide statique (public/guide), en français pour l'instant.
export const GUIDE_PATH = "/guide/";

/** Émis à chaque ouverture du guide (étape « Garder le guide sous la main »). */
export const GUIDE_OPENED_EVENT = "fiches-recettes:guide-opened";
const announceGuideOpened = () => window.dispatchEvent(new Event(GUIDE_OPENED_EVENT));

export type GuideSection = "ordre" | "fournisseurs" | "csv" | "unites" | "fiche" | "parametres" | "food-cost" | "export" | "ia" | "aide";

/** Lien vers une section du guide, ouvert dans un nouvel onglet pour ne pas quitter la fiche. */
export function GuideLink({ lang, section, className = "" }: { lang: Lang; section?: GuideSection; className?: string }) {
  return (
    <a
      className={`guide-link ${className}`.trim()}
      href={section ? `${GUIDE_PATH}#${section}` : GUIDE_PATH}
      target="_blank"
      rel="noopener"
      onClick={announceGuideOpened}
    >
      {t(lang, "guide.link")}
    </a>
  );
}

export default function LegalLinks({ lang, className = "" }: { lang: Lang; className?: string }) {
  const note = t(lang, "legal.frenchOnly");
  return (
    <nav className={`legal-links ${className}`.trim()} aria-label={t(lang, "legal.notice")}>
      <a href={GUIDE_PATH} target="_blank" rel="noopener" data-tour="guide-link" onClick={announceGuideOpened}>
        {t(lang, "guide.full")}
      </a>
      <a href={LEGAL_PAGES.privacy}>{t(lang, "legal.privacy")}</a>
      <a href={LEGAL_PAGES.notice}>{t(lang, "legal.notice")}</a>
      <a href={LEGAL_PAGES.pilot}>{t(lang, "legal.pilot")}</a>
      {note ? <span className="legal-links-note">{note}</span> : null}
    </nav>
  );
}
