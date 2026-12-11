import { useCallback, useEffect, useState } from "react";

import { fillTemplate, type Lang } from "../i18n";
import { ApiError, createMcpToken, listMcpTokens, revokeMcpToken, type McpScope, type McpToken } from "../utils/db";

// Jetons personnels pour connecter une IA (Spécification MCP v1.3, §3).
// Le jeton n'est montré qu'une fois : le serveur n'en garde que l'empreinte.

const copies = {
  fr: {
    title: "Connecter votre IA",
    intro:
      "Un jeton personnel permet à votre assistant IA de lire vos fiches, coûts et fournisseurs, avec vos droits. Il n'est valable qu'auprès du connecteur MCP de Fiches et ne permet aucune modification directe. Révoquez-le dès qu'il ne sert plus.",
    name: "Nom",
    namePlaceholder: "ex. Claude cuisine",
    access: "Accès",
    read: "Lecture",
    readPropose: "Lecture + propositions",
    readProposeOption: "Lecture + propositions (pas encore disponible)",
    proposeHelp:
      "Propositions : fonction pas encore disponible. Quand elle le sera, l'IA pourra proposer des prix, produits ou fiches, à approuver ici ; aujourd'hui ce jeton ne permet que la lecture.",
    duration: "Durée",
    days: "{days} jours",
    create: "Créer le jeton",
    ready: "Jeton « {name} » — copiez-le maintenant, il ne sera plus affiché :",
    copy: "Copier",
    copied: "Copié.",
    empty: "Aucun jeton actif.",
    expires: "expire le {date}",
    expired: "expiré",
    lastUsed: "utilisé le {date}",
    neverUsed: "jamais utilisé",
    revoke: "Révoquer",
    confirmRevoke: "Révoquer « {name} » ? L'IA connectée avec ce jeton perdra l'accès immédiatement.",
    errors: {
      validation_error: "Nom invalide (1 à 80 caractères).",
      read_only: "Un accès en lecture seule ne peut créer que des jetons de lecture.",
      conflict: "10 jetons actifs au maximum : révoquez-en un d'abord.",
      default: "L'opération a échoué. Réessayez.",
    },
  },
  it: {
    title: "Collega la tua IA",
    intro:
      "Un token personale permette al tuo assistente IA di leggere fiches, costi e fornitori, con i tuoi permessi. Vale solo presso il connettore MCP di Fiches e non permette modifiche dirette. Revocalo appena non serve più.",
    name: "Nome",
    namePlaceholder: "es. Claude cucina",
    access: "Accesso",
    read: "Lettura",
    readPropose: "Lettura + proposte",
    readProposeOption: "Lettura + proposte (non ancora disponibile)",
    proposeHelp:
      "Proposte: funzione non ancora disponibile. Quando lo sarà, l'IA potrà proporre prezzi, prodotti o fiches da approvare qui; oggi questo token permette solo la lettura.",
    duration: "Durata",
    days: "{days} giorni",
    create: "Crea il token",
    ready: "Token « {name} » — copialo adesso, non sarà più mostrato:",
    copy: "Copia",
    copied: "Copiato.",
    empty: "Nessun token attivo.",
    expires: "scade il {date}",
    expired: "scaduto",
    lastUsed: "usato il {date}",
    neverUsed: "mai usato",
    revoke: "Revoca",
    confirmRevoke: "Revocare « {name} »? L'IA collegata con questo token perderà subito l'accesso.",
    errors: {
      validation_error: "Nome non valido (da 1 a 80 caratteri).",
      read_only: "Un accesso in sola lettura può creare solo token di lettura.",
      conflict: "Al massimo 10 token attivi: revocane prima uno.",
      default: "Operazione non riuscita. Riprova.",
    },
  },
  en: {
    title: "Connect your AI",
    intro:
      "A personal token lets your AI assistant read your sheets, costs and suppliers, with your permissions. It only works with the Fiches MCP connector and allows no direct changes. Revoke it as soon as you no longer need it.",
    name: "Name",
    namePlaceholder: "e.g. Kitchen Claude",
    access: "Access",
    read: "Read",
    readPropose: "Read + proposals",
    readProposeOption: "Read + proposals (not available yet)",
    proposeHelp:
      "Proposals: not available yet. When they are, the AI will be able to propose prices, products or sheets for approval here; today this token can only read.",
    duration: "Duration",
    days: "{days} days",
    create: "Create token",
    ready: "Token “{name}” — copy it now, it will not be shown again:",
    copy: "Copy",
    copied: "Copied.",
    empty: "No active tokens.",
    expires: "expires on {date}",
    expired: "expired",
    lastUsed: "used on {date}",
    neverUsed: "never used",
    revoke: "Revoke",
    confirmRevoke: "Revoke “{name}”? The AI connected with this token will lose access immediately.",
    errors: {
      validation_error: "Invalid name (1 to 80 characters).",
      read_only: "Read-only access can only create read tokens.",
      conflict: "At most 10 active tokens: revoke one first.",
      default: "The operation failed. Please try again.",
    },
  },
} satisfies Record<Lang, unknown>;

const fill = fillTemplate;

export default function McpTokensPanel({ lang }: { lang: Lang }) {
  const c = copies[lang];
  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [allowedScopes, setAllowedScopes] = useState<McpScope[]>(["read"]);
  const [allowedDays, setAllowedDays] = useState<number[]>([90]);
  const [name, setName] = useState("");
  const [withPropose, setWithPropose] = useState(false);
  const [days, setDays] = useState(90);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [message, setMessage] = useState("");

  const apply = useCallback((data: Awaited<ReturnType<typeof listMcpTokens>>) => {
    setTokens(data.tokens);
    setAllowedScopes(data.allowedScopes);
    setAllowedDays(data.allowedDays);
  }, []);

  useEffect(() => {
    let active = true;
    listMcpTokens()
      .then((data) => {
        if (!active) return;
        apply(data);
        setDays(data.defaultDays);
      })
      .catch(() => {
        if (active) setMessage(copies[lang].errors.default);
      });
    return () => {
      active = false;
    };
  }, [apply, lang]);

  const run = async (action: () => Promise<void>) => {
    setMessage("");
    try {
      await action();
      apply(await listMcpTokens());
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      setMessage(c.errors[code as keyof typeof c.errors] ?? c.errors.default);
    }
  };

  const dateFormat = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" });
  const canPropose = allowedScopes.includes("propose");

  return (
    <fieldset className="settings-block mcp-tokens-panel">
      <legend>{c.title}</legend>
      <p className="field-help">{c.intro}</p>
      {message ? (
        <p className="settings-message" role="alert">
          {message}
        </p>
      ) : null}

      <form
        className="settings-inline"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const scopes: McpScope[] = withPropose && canPropose ? ["read", "propose"] : ["read"];
            const result = await createMcpToken(name.trim(), scopes, days);
            setCreated({ name: result.tokenInfo.name, token: result.token });
            setName("");
            setWithPropose(false);
          });
        }}
      >
        <label className="field">
          <span className="field-label">{c.name}</span>
          <input
            className="input"
            required
            maxLength={80}
            placeholder={c.namePlaceholder}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">{c.access}</span>
          <select
            className="input"
            value={withPropose ? "propose" : "read"}
            onChange={(event) => setWithPropose(event.target.value === "propose")}
          >
            <option value="read">{c.read}</option>
            {canPropose ? <option value="propose">{c.readProposeOption}</option> : null}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{c.duration}</span>
          <select className="input" value={days} onChange={(event) => setDays(Number(event.target.value))}>
            {allowedDays.map((value) => (
              <option key={value} value={value}>
                {fill(c.days, { days: value })}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-outline" type="submit">
          {c.create}
        </button>
      </form>
      {canPropose ? <p className="field-help">{c.proposeHelp}</p> : null}

      {created ? (
        <div className="members-link" role="status">
          <span>{fill(c.ready, { name: created.name })}</span>
          <input className="input" readOnly value={created.token} onFocus={(event) => event.currentTarget.select()} />
          <button
            className="btn btn-primary btn-compact"
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(created.token).then(() => setMessage(c.copied), () => undefined);
            }}
          >
            {c.copy}
          </button>
        </div>
      ) : null}

      {tokens.length === 0 ? <p className="muted">{c.empty}</p> : null}
      <ul className="members-list">
        {tokens.map((token) => (
          <li key={token.id} className="members-row">
            <span className="members-name">
              <strong>{token.name}</strong>
              <span className="muted">
                {" "}
                · {token.hint} · {token.scopes.includes("propose") ? c.readPropose : c.read} ·{" "}
                {token.status === "expired" ? c.expired : fill(c.expires, { date: dateFormat.format(new Date(token.expiresAt)) })} ·{" "}
                {token.lastUsedAt ? fill(c.lastUsed, { date: dateFormat.format(new Date(token.lastUsedAt)) }) : c.neverUsed}
              </span>
            </span>
            <button
              className="btn btn-ghost btn-compact"
              type="button"
              onClick={() => {
                if (!window.confirm(fill(c.confirmRevoke, { name: token.name }))) return;
                void run(async () => void (await revokeMcpToken(token.id)));
              }}
            >
              {c.revoke}
            </button>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
