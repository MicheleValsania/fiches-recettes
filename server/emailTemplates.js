// Contenu des e-mails transactionnels (fr, it, en), en texte et en HTML simple.
// Chaque fonction renvoie { subject, text, html }. Les valeurs saisies par les utilisateurs
// (noms, établissement) sont échappées dans le HTML.

const LANGS = new Set(["fr", "it", "en"]);
export const emailLang = (value) => (LANGS.has(String(value)) ? String(value) : "fr");

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const ROLES = {
  fr: { admin: "administrateur", editor: "rédacteur", viewer: "lecteur (lecture seule)" },
  it: { admin: "amministratore", editor: "redattore", viewer: "lettore (sola lettura)" },
  en: { admin: "administrator", editor: "editor", viewer: "reader (read-only)" },
};

const FOOTER = {
  fr: "Fiches-recettes · ChefSide. E-mail automatique, merci de ne pas y répondre.",
  it: "Fiches-recettes · ChefSide. E-mail automatica, non rispondere a questo messaggio.",
  en: "Fiches-recettes · ChefSide. Automated e-mail, please do not reply.",
};

/** Paragraphes de texte (déjà en clair) + bouton facultatif → { text, html }. */
function render(lang, paragraphs, action) {
  const text = [...paragraphs, ...(action ? [`${action.label} : ${action.url}`] : []), "", FOOTER[lang]].join("\n\n");
  const button = action
    ? `<p style="margin:28px 0"><a href="${escapeHtml(action.url)}" style="background:#1f3a2e;color:#ffffff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:600">${escapeHtml(action.label)}</a></p>
<p style="font-size:13px;color:#555">${escapeHtml(action.fallback)}<br><a href="${escapeHtml(action.url)}" style="color:#1f3a2e;word-break:break-all">${escapeHtml(action.url)}</a></p>`
    : "";
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;background:#f6f4ef;font-family:Helvetica,Arial,sans-serif;color:#1d1d1b">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#1f3a2e;margin:0 0 20px">Fiches-recettes</p>
${paragraphs.map((p) => `<p style="font-size:15px;line-height:1.5">${escapeHtml(p)}</p>`).join("\n")}
${button}
<p style="font-size:12px;color:#888;margin-top:32px">${escapeHtml(FOOTER[lang])}</p>
</div></body></html>`;
  return { text, html };
}

export function inviteEmail({ lang, organizationName, inviterName, role, url, expiresDays }) {
  const l = emailLang(lang);
  const roleName = ROLES[l][role] ?? role;
  const who = inviterName || null;
  const copy = {
    fr: {
      subject: `Invitation à rejoindre ${organizationName} sur Fiches-recettes`,
      lines: [
        who
          ? `${who} vous invite à rejoindre ${organizationName} sur Fiches-recettes en tant que ${roleName}.`
          : `Vous êtes invité à rejoindre ${organizationName} sur Fiches-recettes en tant que ${roleName}.`,
        `Ce lien personnel ne sert qu'une fois et reste valable ${expiresDays} jours. Si vous n'attendiez pas cette invitation, ignorez cet e-mail.`,
      ],
      label: "Créer mon compte",
      fallback: "Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :",
    },
    it: {
      subject: `Invito a entrare in ${organizationName} su Fiches-recettes`,
      lines: [
        who
          ? `${who} ti invita a entrare in ${organizationName} su Fiches-recettes come ${roleName}.`
          : `Sei invitato a entrare in ${organizationName} su Fiches-recettes come ${roleName}.`,
        `Questo link personale vale una sola volta per ${expiresDays} giorni. Se non aspettavi questo invito, ignora questa e-mail.`,
      ],
      label: "Crea il mio account",
      fallback: "Se il pulsante non funziona, copia questo link nel browser:",
    },
    en: {
      subject: `Invitation to join ${organizationName} on Fiches-recettes`,
      lines: [
        who
          ? `${who} has invited you to join ${organizationName} on Fiches-recettes as ${roleName}.`
          : `You have been invited to join ${organizationName} on Fiches-recettes as ${roleName}.`,
        `This personal link works once and is valid for ${expiresDays} days. If you were not expecting this invitation, ignore this e-mail.`,
      ],
      label: "Create my account",
      fallback: "If the button does not work, paste this link into your browser:",
    },
  }[l];
  return { subject: copy.subject, ...render(l, copy.lines, { label: copy.label, url, fallback: copy.fallback }) };
}

export function passwordResetEmail({ lang, url, expiresMinutes }) {
  const l = emailLang(lang);
  const copy = {
    fr: {
      subject: "Réinitialiser votre mot de passe Fiches-recettes",
      lines: [
        "Une demande de nouveau mot de passe a été faite pour votre compte Fiches-recettes.",
        `Ce lien ne sert qu'une fois et expire dans ${expiresMinutes} minutes. Si vous n'êtes pas à l'origine de la demande, ignorez cet e-mail : votre mot de passe actuel reste valable.`,
      ],
      label: "Choisir un nouveau mot de passe",
      fallback: "Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :",
    },
    it: {
      subject: "Reimposta la password di Fiches-recettes",
      lines: [
        "È stata richiesta una nuova password per il tuo account Fiches-recettes.",
        `Il link vale una sola volta e scade tra ${expiresMinutes} minuti. Se non hai fatto tu la richiesta, ignora questa e-mail: la password attuale resta valida.`,
      ],
      label: "Scegli una nuova password",
      fallback: "Se il pulsante non funziona, copia questo link nel browser:",
    },
    en: {
      subject: "Reset your Fiches-recettes password",
      lines: [
        "A new password was requested for your Fiches-recettes account.",
        `This link works once and expires in ${expiresMinutes} minutes. If you did not make this request, ignore this e-mail: your current password still works.`,
      ],
      label: "Choose a new password",
      fallback: "If the button does not work, paste this link into your browser:",
    },
  }[l];
  return { subject: copy.subject, ...render(l, copy.lines, { label: copy.label, url, fallback: copy.fallback }) };
}

export function welcomeEmail({ lang, displayName, organizationName, url }) {
  const l = emailLang(lang);
  const copy = {
    fr: {
      subject: `Bienvenue sur Fiches-recettes, ${organizationName} est prêt`,
      lines: [
        `Bonjour ${displayName},`,
        `L'espace ${organizationName} est créé et vous en êtes le propriétaire. Vous vous connectez avec cette adresse e-mail et le mot de passe choisi à l'inscription.`,
      ],
      label: "Ouvrir Fiches-recettes",
    },
    it: {
      subject: `Benvenuto su Fiches-recettes, ${organizationName} è pronto`,
      lines: [
        `Ciao ${displayName},`,
        `Lo spazio ${organizationName} è stato creato e ne sei il proprietario. Accedi con questo indirizzo e-mail e la password scelta all'iscrizione.`,
      ],
      label: "Apri Fiches-recettes",
    },
    en: {
      subject: `Welcome to Fiches-recettes, ${organizationName} is ready`,
      lines: [
        `Hello ${displayName},`,
        `The ${organizationName} workspace has been created and you are its owner. Sign in with this e-mail address and the password you chose when registering.`,
      ],
      label: "Open Fiches-recettes",
    },
  }[l];
  return { subject: copy.subject, ...render(l, copy.lines, { label: copy.label, url, fallback: "" }) };
}
