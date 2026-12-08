import { t, type Lang } from "../i18n";

// Pages statiques (public/legal) : lisibles sans compte et sans JavaScript.
export const LEGAL_PAGES = {
  privacy: "/legal/confidentialite.html",
  notice: "/legal/mentions-legales.html",
  pilot: "/legal/conditions-pilote.html",
} as const;

export default function LegalLinks({ lang, className = "" }: { lang: Lang; className?: string }) {
  const note = t(lang, "legal.frenchOnly");
  return (
    <nav className={`legal-links ${className}`.trim()} aria-label={t(lang, "legal.notice")}>
      <a href={LEGAL_PAGES.privacy}>{t(lang, "legal.privacy")}</a>
      <a href={LEGAL_PAGES.notice}>{t(lang, "legal.notice")}</a>
      <a href={LEGAL_PAGES.pilot}>{t(lang, "legal.pilot")}</a>
      {note ? <span className="legal-links-note">{note}</span> : null}
    </nav>
  );
}
