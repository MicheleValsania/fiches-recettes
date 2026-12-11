// Journalisation des erreurs sans données de requête.
//
// Une erreur peut transporter ce que le client a envoyé : body-parser joint le corps brut
// (`error.body`) et Node cite un extrait du JSON invalide dans `error.message` ; une erreur
// PostgreSQL peut citer des valeurs dans `detail`. Un mot de passe, un jeton personnel `frm_`
// ou un secret finirait alors dans les journaux Railway. On ne garde que des champs sûrs.

/** Erreur de lecture du corps de la requête (JSON invalide, trop gros…). */
export function isBodyParserError(error) {
  return (typeof error?.type === "string" && error.type.startsWith("entity.")) || error?.type === "request.aborted";
}

/** Résumé loggable d'une erreur : jamais le corps, jamais `detail`, jamais un message de body-parser. */
export function safeErrorSummary(error) {
  if (!error || typeof error !== "object") return { message: String(error) };
  if (isBodyParserError(error)) return { type: error.type, status: error.status };
  return {
    name: error.name,
    code: error.code,
    message: redactSecrets(String(error.message ?? "")),
    stack: typeof error.stack === "string" ? redactSecrets(error.stack.split("\n").slice(1, 6).join("\n")) : undefined,
  };
}

/** Masque un jeton personnel ou un Bearer qui apparaîtrait malgré tout dans un texte. */
export function redactSecrets(text) {
  return String(text)
    .replace(/frm_[A-Za-z0-9_-]+/g, "frm_[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
}
