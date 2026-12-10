import { useCallback, useEffect, useState } from "react";

import type { Lang } from "../i18n";
import {
  ApiError,
  createInvite,
  listMembers,
  removeMember,
  revokeInvite,
  updateMemberRole,
  type Member,
  type MemberRole,
  type PendingInvite,
} from "../utils/db";

// Membres de l'établissement et invitations nominatives (propriétaire et administrateurs).
// Le lien d'invitation n'est montré qu'une fois : le serveur n'en garde que l'empreinte.

const copies = {
  fr: {
    title: "Membres",
    intro:
      "Invitez une personne par son adresse : elle reçoit un lien personnel, valable 7 jours et une seule fois. Si l'e-mail n'est pas envoyé, transmettez-lui le lien vous-même (SMS, WhatsApp, e-mail).",
    you: "vous",
    roles: { owner: "Propriétaire", admin: "Administrateur", editor: "Rédacteur", viewer: "Lecture seule" },
    roleHelp:
      "Rédacteur : crée et modifie fiches, fournisseurs et prix. Lecture seule : consulte et imprime. Administrateur : comme le rédacteur, plus les paramètres et les membres.",
    email: "Adresse e-mail",
    role: "Rôle",
    invite: "Créer le lien d'invitation",
    linkReady: "Lien pour {email} — copiez-le maintenant, il ne sera plus affiché :",
    emailSent: "Invitation envoyée par e-mail à {email}. Le lien reste affiché ici une seule fois, au cas où :",
    copy: "Copier",
    copied: "Copié.",
    pending: "Invitations en attente",
    expires: "expire le {date}",
    revoke: "Annuler",
    remove: "Retirer",
    confirmRemove: "Retirer {name} ? Son compte sera supprimé et sa session fermée.",
    confirmRevoke: "Annuler l'invitation de {email} ? Le lien ne fonctionnera plus.",
    errors: {
      account_exists: "Cette adresse a déjà un compte : un compte n'ouvre qu'un établissement.",
      owner_only: "Seul le propriétaire peut nommer ou retirer un administrateur.",
      invalid_invite: "Adresse e-mail invalide.",
      not_self: "Vous ne pouvez pas modifier votre propre accès.",
      default: "L'opération a échoué. Réessayez.",
    },
  },
  it: {
    title: "Membri",
    intro:
      "Invita una persona con il suo indirizzo: riceve un link personale, valido 7 giorni e una sola volta. Se l'e-mail non parte, inviale tu il link (SMS, WhatsApp, e-mail).",
    you: "tu",
    roles: { owner: "Proprietario", admin: "Amministratore", editor: "Redattore", viewer: "Sola lettura" },
    roleHelp:
      "Redattore: crea e modifica fiches, fornitori e prezzi. Sola lettura: consulta e stampa. Amministratore: come il redattore, più impostazioni e membri.",
    email: "Indirizzo e-mail",
    role: "Ruolo",
    invite: "Crea il link d'invito",
    linkReady: "Link per {email} — copialo adesso, non sarà più mostrato:",
    emailSent: "Invito inviato per e-mail a {email}. Il link resta visibile qui una sola volta, per sicurezza:",
    copy: "Copia",
    copied: "Copiato.",
    pending: "Inviti in attesa",
    expires: "scade il {date}",
    revoke: "Annulla",
    remove: "Rimuovi",
    confirmRemove: "Rimuovere {name}? Il suo account sarà eliminato e la sessione chiusa.",
    confirmRevoke: "Annullare l'invito di {email}? Il link non funzionerà più.",
    errors: {
      account_exists: "Questo indirizzo ha già un account: un account apre un solo locale.",
      owner_only: "Solo il proprietario può nominare o rimuovere un amministratore.",
      invalid_invite: "Indirizzo e-mail non valido.",
      not_self: "Non puoi modificare il tuo stesso accesso.",
      default: "Operazione non riuscita. Riprova.",
    },
  },
  en: {
    title: "Members",
    intro:
      "Invite someone by their address: they receive a personal link, valid for 7 days and usable once. If the e-mail is not sent, pass the link on yourself (text, WhatsApp, e-mail).",
    you: "you",
    roles: { owner: "Owner", admin: "Administrator", editor: "Editor", viewer: "Read-only" },
    roleHelp:
      "Editor: creates and edits sheets, suppliers and prices. Read-only: views and prints. Administrator: like an editor, plus settings and members.",
    email: "E-mail address",
    role: "Role",
    invite: "Create the invitation link",
    linkReady: "Link for {email} — copy it now, it will not be shown again:",
    emailSent: "Invitation e-mailed to {email}. The link is shown here once more, just in case:",
    copy: "Copy",
    copied: "Copied.",
    pending: "Pending invitations",
    expires: "expires on {date}",
    revoke: "Cancel",
    remove: "Remove",
    confirmRemove: "Remove {name}? Their account will be deleted and their session closed.",
    confirmRevoke: "Cancel the invitation for {email}? The link will stop working.",
    errors: {
      account_exists: "This address already has an account: an account opens one business only.",
      owner_only: "Only the owner can appoint or remove an administrator.",
      invalid_invite: "Invalid e-mail address.",
      not_self: "You cannot change your own access.",
      default: "The operation failed. Please try again.",
    },
  },
};

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? "");
const inviteLink = (token: string) => `${window.location.origin}/?invite=${encodeURIComponent(token)}`;

export default function MembersPanel({ lang }: { lang: Lang }) {
  const c = copies[lang];
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [canGrantAdmin, setCanGrantAdmin] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("editor");
  const [link, setLink] = useState<{ email: string; url: string; emailSent: boolean } | null>(null);
  const [message, setMessage] = useState("");

  const apply = useCallback((data: Awaited<ReturnType<typeof listMembers>>) => {
    setMembers(data.members);
    setInvites(data.invites);
    setCanGrantAdmin(data.canGrantAdmin);
  }, []);
  const load = useCallback(async () => apply(await listMembers()), [apply]);

  useEffect(() => {
    let active = true;
    listMembers()
      .then((data) => {
        if (active) apply(data);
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
      await load();
    } catch (error) {
      const code = error instanceof ApiError ? error.message : "";
      setMessage(c.errors[code as keyof typeof c.errors] ?? c.errors.default);
    }
  };

  const assignable: MemberRole[] = canGrantAdmin ? ["admin", "editor", "viewer"] : ["editor", "viewer"];
  // Un administrateur ne modifie ni le propriétaire ni un autre administrateur.
  const editable = (member: Member) => !member.isSelf && member.role !== "owner" && (canGrantAdmin || member.role !== "admin");
  const dateFormat = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long" });

  return (
    <fieldset className="settings-block members-panel">
      <legend>{c.title}</legend>
      <p className="field-help">{c.intro}</p>
      {message ? (
        <p className="settings-message" role="alert">
          {message}
        </p>
      ) : null}

      <ul className="members-list">
        {members.map((member) => (
          <li key={member.userId} className="members-row">
            <span className="members-name">
              <strong>{member.displayName || member.email}</strong>
              {member.isSelf ? ` (${c.you})` : ""}
              <span className="muted"> · {member.email}</span>
            </span>
            {editable(member) ? (
              <>
                <select
                  className="input input-unit"
                  aria-label={`${c.role} · ${member.email}`}
                  value={member.role}
                  onChange={(event) => run(async () => void (await updateMemberRole(member.userId, event.target.value as MemberRole)))}
                >
                  {assignable.map((r) => (
                    <option key={r} value={r}>
                      {c.roles[r]}
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-ghost btn-compact"
                  type="button"
                  onClick={() => {
                    if (!window.confirm(fill(c.confirmRemove, { name: member.displayName || member.email }))) return;
                    void run(async () => void (await removeMember(member.userId)));
                  }}
                >
                  {c.remove}
                </button>
              </>
            ) : (
              <span className="members-role">{c.roles[member.role]}</span>
            )}
          </li>
        ))}
      </ul>

      <form
        className="settings-inline members-invite"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const created = await createInvite(email, role, lang);
            setLink({ email: created.invite.email, url: inviteLink(created.token), emailSent: Boolean(created.emailSent) });
            setEmail("");
          });
        }}
      >
        <label className="field">
          <span className="field-label">{c.email}</span>
          <input className="input" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{c.role}</span>
          <select className="input" value={role} onChange={(event) => setRole(event.target.value as MemberRole)}>
            {assignable.map((r) => (
              <option key={r} value={r}>
                {c.roles[r]}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-outline" type="submit">
          {c.invite}
        </button>
      </form>
      <p className="field-help">{c.roleHelp}</p>

      {link ? (
        <div className="members-link" role="status">
          <span>{fill(link.emailSent ? c.emailSent : c.linkReady, { email: link.email })}</span>
          <input className="input" readOnly value={link.url} onFocus={(event) => event.currentTarget.select()} />
          <button
            className="btn btn-primary btn-compact"
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(link.url).then(() => setMessage(c.copied), () => undefined);
            }}
          >
            {c.copy}
          </button>
        </div>
      ) : null}

      {invites.length > 0 ? (
        <>
          <h4 className="members-subtitle">{c.pending}</h4>
          <ul className="members-list">
            {invites.map((invite) => (
              <li key={invite.id} className="members-row">
                <span className="members-name">
                  <strong>{invite.email}</strong>
                  <span className="muted">
                    {" "}
                    · {c.roles[invite.role]} · {fill(c.expires, { date: dateFormat.format(new Date(invite.expiresAt)) })}
                  </span>
                </span>
                <button
                  className="btn btn-ghost btn-compact"
                  type="button"
                  onClick={() => {
                    if (!window.confirm(fill(c.confirmRevoke, { email: invite.email }))) return;
                    void run(async () => void (await revokeInvite(invite.id)));
                  }}
                >
                  {c.revoke}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </fieldset>
  );
}
