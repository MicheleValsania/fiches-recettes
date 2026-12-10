// Envoi des e-mails transactionnels, indépendant du prestataire.
//
// Le reste du serveur n'appelle que `emailService.send({ to, subject, text, html, tag })` et
// `emailService.link(param, token)`. Changer de prestataire = ajouter un transport ici et changer
// EMAIL_PROVIDER, sans toucher aux routes.
//
// Prestataires :
//   none    : aucun envoi (défaut). Les liens d'invitation restent à copier à la main,
//             le « mot de passe oublié » n'est pas proposé.
//   resend  : API HTTP de Resend (https://api.resend.com/emails), sans dépendance npm.
//   console : écrit l'e-mail complet dans les journaux. Développement local uniquement :
//             les liens contiennent des jetons d'accès.
//   memory  : garde les e-mails en mémoire (tests).
//
// `send` ne lève jamais d'exception : il renvoie { ok, id?, error? } et journalise l'échec
// sans la clé API ni le contenu du message.

export const EMAIL_PROVIDERS = ["none", "resend", "console", "memory"];
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;

/** Lit et valide la configuration. Renvoie { config, problems } : problems non vide = démarrage refusé. */
export function readEmailConfig(env = process.env) {
  const provider = String(env.EMAIL_PROVIDER || "none").trim().toLowerCase();
  const config = {
    provider,
    from: String(env.EMAIL_FROM || "").trim(),
    replyTo: String(env.EMAIL_REPLY_TO || "").trim(),
    resendApiKey: String(env.RESEND_API_KEY || "").trim(),
    publicUrl: String(env.APP_PUBLIC_URL || "").trim().replace(/\/+$/, ""),
  };
  const problems = [];
  if (!EMAIL_PROVIDERS.includes(provider)) {
    problems.push(`EMAIL_PROVIDER must be one of: ${EMAIL_PROVIDERS.join(", ")}.`);
    return { config, problems };
  }
  if (provider === "none") return { config, problems };

  if (!config.from) problems.push(`EMAIL_FROM is required when EMAIL_PROVIDER=${provider}.`);
  if (!config.publicUrl) {
    problems.push(`APP_PUBLIC_URL is required when EMAIL_PROVIDER=${provider} (links in e-mails).`);
  } else {
    try {
      const url = new URL(config.publicUrl);
      const local = ["localhost", "127.0.0.1"].includes(url.hostname);
      if (url.protocol !== "https:" && !local) problems.push("APP_PUBLIC_URL must use https.");
    } catch {
      problems.push("APP_PUBLIC_URL is not a valid URL.");
    }
  }
  if (provider === "resend" && !config.resendApiKey) problems.push("RESEND_API_KEY is required when EMAIL_PROVIDER=resend.");
  return { config, problems };
}

export function createEmailService(config, { fetchImpl = globalThis.fetch, logger = console } = {}) {
  const outbox = [];
  const enabled = config.provider !== "none";

  const transports = {
    async resend(message) {
      const response = await fetchImpl(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          "Content-Type": "application/json",
          ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: config.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
          ...(config.replyTo ? { reply_to: config.replyTo } : {}),
          ...(message.tag ? { tags: [{ name: "type", value: message.tag }] } : {}),
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        return { ok: false, error: `resend_${response.status}${body?.name ? `_${body.name}` : ""}` };
      }
      return { ok: true, id: body?.id ?? null };
    },
    async console(message) {
      logger.info(`[email:console] to=${message.to} subject=${message.subject}\n${message.text}`);
      return { ok: true, id: null };
    },
    async memory(message) {
      outbox.push({ ...message, from: config.from });
      return { ok: true, id: `memory-${outbox.length}` };
    },
  };

  async function send(message) {
    if (!enabled) return { ok: false, error: "email_disabled" };
    // Un sujet tient sur une ligne, même si un nom d'établissement contient un retour à la ligne.
    const clean = { ...message, subject: String(message.subject || "").replace(/\s+/g, " ").trim() };
    try {
      const result = await transports[config.provider](clean);
      if (!result.ok) logger.error(`[email] ${clean.tag || "message"} not sent: ${result.error}`);
      return result;
    } catch (error) {
      const reason = error?.name === "TimeoutError" ? "timeout" : error?.name || "error";
      logger.error(`[email] ${message.tag || "message"} not sent: ${reason}`);
      return { ok: false, error: reason };
    }
  }

  /** Lien vers l'application : `${APP_PUBLIC_URL}/?param=token`. */
  function link(param, token) {
    return `${config.publicUrl}/?${param}=${encodeURIComponent(token)}`;
  }

  return { enabled, provider: config.provider, send, link, outbox };
}
