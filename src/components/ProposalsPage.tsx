import { useCallback, useEffect, useState } from "react";

import { fillTemplate, localeByLang, type Lang } from "../i18n";
import {
  ApiError,
  approveProposal,
  listProposals,
  rejectProposal,
  type Proposal,
  type ProposalField,
  type ProposalView,
} from "../utils/db";
import { issueTexts, safetyLines } from "../utils/foodSafetyText";
import { diffLines } from "../utils/lineDiff";

// Propositions d'une IA (server/proposals.js) : rien n'est écrit dans une fiche avant le clic d'une personne.

const copies = {
  fr: {
    title: "Propositions à approuver",
    intro: "Votre IA propose, vous décidez. Rien ne change dans une fiche avant votre accord.",
    empty: "Aucune proposition en attente.",
    from: "Par {name}, le {date}. Valable jusqu'au {until}.",
    reason: "Explication de l'IA :",
    careful: "Cette proposition touche aux allergènes ou à l'hygiène : relisez chaque ligne.",
    stale: "La fiche a changé depuis : cette proposition ne peut plus être appliquée. Demandez-en une nouvelle.",
    missing: "Pour valider ensuite la fiche, il manquera :",
    before: "Avant :",
    after: "Après :",
    none: "vide",
    removed: "Retiré :",
    added: "Ajouté :",
    same: "Afficher les lignes inchangées ({count})",
    subRecipe: "sous-recette",
    approve: "Approuver",
    approveValidate: "Approuver et valider",
    noAllergens: "aucun",
    validateHint: "« Approuver et valider » confirme aussi :",
    reject: "Refuser",
    dismiss: "Retirer de la liste",
    approved: "« {title} » : modification appliquée.",
    validated: "« {title} » : modification appliquée, fiche validée.",
    rejected: "« {title} » : proposition refusée.",
    fields: { title: "Titre", portions: "Portions", ingredients: "Ingrédients", steps: "Procédure", allergens: "Allergènes", foodSafety: "Hygiène et conservation", equipment: "Matériel", notes: "Notes" },
    errors: {
      stale: "La fiche a changé entre-temps : la proposition n'a pas été appliquée.",
      review_changed: "La fiche a changé pendant votre lecture. Relisez la proposition mise à jour.",
      proposal_expired: "Cette proposition a expiré.",
      conflict: "Cette proposition a déjà été traitée.",
      default: "L'opération a échoué. Réessayez.",
    },
  },
  it: {
    title: "Proposte da approvare",
    intro: "La tua IA propone, tu decidi. Nella scheda non cambia nulla prima del tuo consenso.",
    empty: "Nessuna proposta in attesa.",
    from: "Da {name}, il {date}. Valida fino al {until}.",
    reason: "Spiegazione dell'IA:",
    careful: "Questa proposta tocca allergeni o igiene: rileggi ogni riga.",
    stale: "La scheda è cambiata nel frattempo: questa proposta non si può più applicare. Chiedine una nuova.",
    missing: "Per validare poi la scheda mancherà:",
    before: "Prima:",
    after: "Dopo:",
    none: "vuoto",
    removed: "Tolto:",
    added: "Aggiunto:",
    same: "Mostra le righe invariate ({count})",
    subRecipe: "sotto-ricetta",
    approve: "Approva",
    approveValidate: "Approva e valida",
    noAllergens: "nessuno",
    validateHint: "« Approva e valida » conferma anche:",
    reject: "Rifiuta",
    dismiss: "Togli dalla lista",
    approved: "« {title} »: modifica applicata.",
    validated: "« {title} »: modifica applicata, scheda validata.",
    rejected: "« {title} »: proposta rifiutata.",
    fields: { title: "Titolo", portions: "Porzioni", ingredients: "Ingredienti", steps: "Procedura", allergens: "Allergeni", foodSafety: "Igiene e conservazione", equipment: "Attrezzatura", notes: "Note" },
    errors: {
      stale: "La scheda è cambiata nel frattempo: la proposta non è stata applicata.",
      review_changed: "La scheda è cambiata mentre leggevi. Rileggi la proposta aggiornata.",
      proposal_expired: "Questa proposta è scaduta.",
      conflict: "Questa proposta è già stata trattata.",
      default: "Operazione non riuscita. Riprova.",
    },
  },
  en: {
    title: "Proposals to approve",
    intro: "Your AI proposes, you decide. Nothing changes in a fiche before you agree.",
    empty: "No proposal waiting.",
    from: "By {name}, on {date}. Valid until {until}.",
    reason: "The AI's explanation:",
    careful: "This proposal touches allergens or hygiene: read every line.",
    stale: "The fiche has changed since: this proposal can no longer be applied. Ask for a new one.",
    missing: "To validate the fiche afterwards, this will still be missing:",
    before: "Before:",
    after: "After:",
    none: "empty",
    removed: "Removed:",
    added: "Added:",
    same: "Show unchanged lines ({count})",
    subRecipe: "sub-recipe",
    approve: "Approve",
    approveValidate: "Approve and validate",
    noAllergens: "none",
    validateHint: "“Approve and validate” also confirms:",
    reject: "Reject",
    dismiss: "Remove from the list",
    approved: "“{title}”: change applied.",
    validated: "“{title}”: change applied, fiche validated.",
    rejected: "“{title}”: proposal rejected.",
    fields: { title: "Title", portions: "Portions", ingredients: "Ingredients", steps: "Method", allergens: "Allergens", foodSafety: "Hygiene and storage", equipment: "Equipment", notes: "Notes" },
    errors: {
      stale: "The fiche has changed in the meantime: the proposal was not applied.",
      review_changed: "The fiche changed while you were reading. Read the updated proposal again.",
      proposal_expired: "This proposal has expired.",
      conflict: "This proposal has already been handled.",
      default: "The operation failed. Please try again.",
    },
  },
} satisfies Record<Lang, unknown>;

/** Un champ simple donne une ligne ; une liste, une ligne par élément. */
function fieldLines(view: ProposalView, field: ProposalField, lang: Lang): string[] {
  const c = copies[lang];
  switch (field) {
    case "ingredients":
      return (view.ingredients ?? []).map((line) =>
        [line.qty, line.name].filter(Boolean).join(" · ") + (line.note ? ` (${line.note})` : "") + (line.subFicheId ? ` [${c.subRecipe}]` : "")
      );
    case "foodSafety":
      return safetyLines(view.foodSafety, lang);
    case "steps":
    case "equipment":
    case "allergens":
      return view[field] ?? [];
    default:
      return view[field] == null || view[field] === "" ? [] : [String(view[field])];
  }
}

const SINGLE_FIELDS: ProposalField[] = ["title", "portions", "notes"];

function FieldDiff({ proposal, field, lang }: { proposal: Proposal; field: ProposalField; lang: Lang }) {
  const c = copies[lang];
  const before = fieldLines(proposal.before, field, lang);
  const after = fieldLines(proposal.after, field, lang);
  if (SINGLE_FIELDS.includes(field)) {
    return (
      <div className="proposal-field">
        <h4>{c.fields[field]}</h4>
        <p className="proposal-line proposal-line--removed">
          <strong>{c.before}</strong> {before[0] ?? c.none}
        </p>
        <p className="proposal-line proposal-line--added">
          <strong>{c.after}</strong> {after[0] ?? c.none}
        </p>
      </div>
    );
  }
  const lines = diffLines(before, after);
  const same = lines.filter((line) => line.kind === "same");
  return (
    <div className="proposal-field">
      <h4>{c.fields[field]}</h4>
      {lines.map((line, index) =>
        line.kind === "same" ? null : (
          <p key={index} className={`proposal-line proposal-line--${line.kind}`}>
            <strong>{line.kind === "removed" ? c.removed : c.added}</strong> {line.text}
          </p>
        )
      )}
      {same.length ? (
        <details>
          <summary>{fillTemplate(c.same, { count: same.length })}</summary>
          {same.map((line, index) => (
            <p key={index} className="proposal-line">
              {line.text}
            </p>
          ))}
        </details>
      ) : null}
    </div>
  );
}

type Props = {
  lang: Lang;
  canValidate: boolean;
  /** Nombre restant, pour le bouton du menu. */
  onCount: (count: number) => void;
  /** Une fiche vient d'être modifiée : l'éditeur doit la relire. */
  onApplied: (ficheId: string) => void;
};

export default function ProposalsPage({ lang, canValidate, onCount, onApplied }: Props) {
  const c = copies[lang];
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const show = useCallback(
    (list: Proposal[]) => {
      setProposals(list);
      onCount(list.length);
    },
    [onCount]
  );

  useEffect(() => {
    let active = true;
    listProposals()
      .then((list) => {
        if (active) show(list);
      })
      .catch(() => {
        if (active) setMessage(copies[lang].errors.default);
      });
    return () => {
      active = false;
    };
  }, [show, lang]);

  const run = async (proposal: Proposal, action: "approve" | "validate" | "reject") => {
    setBusy(true);
    setMessage("");
    try {
      if (action === "reject") await rejectProposal(proposal.proposal_id);
      else {
        await approveProposal(proposal.proposal_id, action === "validate" ? proposal.result?.fingerprint : undefined);
        onApplied(proposal.fiche_id);
      }
      setMessage(
        fillTemplate(action === "reject" ? c.rejected : action === "validate" ? c.validated : c.approved, { title: proposal.fiche_title })
      );
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      setMessage(c.errors[code as keyof typeof c.errors] ?? c.errors.default);
    }
    await listProposals().then(show).catch(() => undefined);
    setBusy(false);
  };

  const date = (value: string) =>
    new Date(value).toLocaleDateString(localeByLang[lang], { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  return (
    <section className="proposals">
      <h2>{c.title}</h2>
      <p className="fs-hint">{c.intro}</p>
      {message ? (
        <p className="proposal-message" role="status">
          {message}
        </p>
      ) : null}
      {proposals?.length === 0 ? <p>{c.empty}</p> : null}
      {(proposals ?? []).map((proposal) => {
        const stale = proposal.status === "stale";
        const missing = issueTexts(proposal.issues_after, proposal.result?.foodSafety ?? undefined, lang);
        return (
          <article key={proposal.proposal_id} className="proposal" aria-label={proposal.fiche_title}>
            <h3>{proposal.fiche_title}</h3>
            <p className="fs-hint">
              {fillTemplate(c.from, { name: proposal.token_name ?? "Fiches", date: date(proposal.created_at), until: date(proposal.expires_at) })}
            </p>
            <p>
              <strong>{c.reason}</strong> {proposal.reason}
            </p>
            {stale ? <p className="fs-tip">{c.stale}</p> : null}
            {!stale && proposal.fields.some((field) => field === "allergens" || field === "foodSafety") ? <p className="fs-tip">{c.careful}</p> : null}
            {proposal.fields.map((field) => (
              <FieldDiff key={field} proposal={proposal} field={field} lang={lang} />
            ))}
            {!stale && missing.length ? (
              <div className="fs-hint">
                {c.missing} {missing.join(", ")}.
              </div>
            ) : null}
            {proposal.result && canValidate && missing.length === 0 ? (
              <div className="proposal-field">
                <h4>{c.validateHint}</h4>
                <p className="proposal-line">
                  <strong>{c.fields.allergens} :</strong> {proposal.result.allergens.join(", ") || c.noAllergens}
                </p>
                {safetyLines(proposal.result.foodSafety, lang).map((line) => (
                  <p key={line} className="proposal-line">
                    {line}
                  </p>
                ))}
              </div>
            ) : null}
            <div className="proposal-actions">
              {stale ? null : (
                <>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(proposal, "approve")}>
                    {c.approve}
                  </button>
                  {canValidate && missing.length === 0 ? (
                    <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void run(proposal, "validate")}>
                      {c.approveValidate}
                    </button>
                  ) : null}
                </>
              )}
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void run(proposal, "reject")}>
                {stale ? c.dismiss : c.reject}
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
