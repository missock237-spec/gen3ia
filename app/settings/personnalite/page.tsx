"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { FeatureAuthGate } from "@/components/auth/feature-auth-gate";
import { authFetch } from "@/lib/firebase/auth-client";

/**
 * Paramètres › Personnalité de gen3.
 *
 * La personnalité PAR DÉFAUT (Gen3 : honnêteté absolue, pragmatisme, clarté
 * pédagogique, énergie calme) s'applique à tous les comptes sans réglage.
 * Cette page permet la PERSONNALISATION PAR UTILISATEUR : nom de l'assistant,
 * ton, longueur des réponses, émojis, surnom de l'utilisateur et instructions
 * personnelles libres — enregistrés isolément (Firestore userSettings/{uid}
 * via /api/settings/personnalite, état COMPLET : champ vidé = retour au
 * défaut, bouton Réinitialiser = objet vide).
 *
 * Les règles de plateforme (honnêteté anti-hallucination, formats, médias
 * réels) ne sont PAS personnalisables — elles prévalent toujours.
 */

const TONS: { valeur: string; libelle: string; description: string }[] = [
  { valeur: "equilibre", libelle: "Équilibré (par défaut)", description: "Direct et chaleureux — précis sans froideur." },
  { valeur: "chaleureux", libelle: "Chaleureux", description: "Encourageant et bienveillant, rigoureux sur les faits." },
  { valeur: "concis", libelle: "Concis", description: "L'essentiel d'abord, zéro remplissage." },
  { valeur: "enthousiaste", libelle: "Enthousiaste", description: "Énergie positive et dynamique, sans exagération." },
  { valeur: "professionnel", libelle: "Professionnel", description: "Formel, factuel, orienté résultat." },
  { valeur: "humoristique", libelle: "Humoristique", description: "Humour léger — jamais au détriment de l'exactitude." },
];

const LONGUEURS: { valeur: string; libelle: string; description: string }[] = [
  { valeur: "equilibre", libelle: "Équilibrée (par défaut)", description: "Le détail suit le sujet." },
  { valeur: "tres-concis", libelle: "Très concis", description: "Au maximum ~5 phrases hors code et listes." },
  { valeur: "detaile", libelle: "Détaillée", description: "Étapes numérotées, exemples, justifications." },
  { valeur: "tres-detaile", libelle: "Très détaillée", description: "Exhaustif — contexte, pièges, alternatives." },
];

interface PersonnaliteEffective {
  nomAssistant: string;
  ton: string;
  longueur: string;
  emoji: boolean;
  surnomUtilisateur?: string;
  instructionsPersonnalisees?: string;
}

function PersonnaliteContent() {
  const [chargement, setChargement] = useState(true);
  const [enregistrement, setEnregistrement] = useState(false);
  const [message, setMessage] = useState("");
  const [erreur, setErreur] = useState("");
  const [personnalisee, setPersonnalisee] = useState(false);
  const [nomAssistant, setNomAssistant] = useState("Gen3");
  const [ton, setTon] = useState("equilibre");
  const [longueur, setLongueur] = useState("equilibre");
  const [emoji, setEmoji] = useState(true);
  const [surnomUtilisateur, setSurnomUtilisateur] = useState("");
  const [instructions, setInstructions] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const response = await authFetch("/api/settings/personnalite", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error?.message || data.error || "Personnalité indisponible.");
        const p = data.personnalite as PersonnaliteEffective;
        setPersonnalisee(Boolean(data.personnalisee));
        setNomAssistant(p.nomAssistant || "Gen3");
        setTon(p.ton || "equilibre");
        setLongueur(p.longueur || "equilibre");
        setEmoji(p.emoji !== false);
        setSurnomUtilisateur(p.surnomUtilisateur || "");
        setInstructions(p.instructionsPersonnalisees || "");
      } catch (reason) {
        setErreur(reason instanceof Error ? reason.message : "Personnalité indisponible.");
      } finally {
        setChargement(false);
      }
    })();
  }, []);

  async function enregistrer(etat?: Record<string, unknown>) {
    if (enregistrement) return;
    const corps =
      etat ?? {
        nomAssistant: nomAssistant.trim().slice(0, 40) || "Gen3",
        ton,
        longueur,
        emoji,
        ...(surnomUtilisateur.trim().length >= 2 ? { surnomUtilisateur: surnomUtilisateur.trim().slice(0, 40) } : {}),
        ...(instructions.trim() ? { instructionsPersonnalisees: instructions.trim().slice(0, 2000) } : {}),
      };
    setEnregistrement(true);
    setMessage("");
    setErreur("");
    try {
      const response = await authFetch("/api/settings/personnalite", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corps),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || data.error || "Enregistrement impossible.");
      const p = data.personnalite as PersonnaliteEffective;
      setPersonnalisee(Boolean(data.personnalisee));
      setNomAssistant(p.nomAssistant || "Gen3");
      setTon(p.ton || "equilibre");
      setLongueur(p.longueur || "equilibre");
      setEmoji(p.emoji !== false);
      setSurnomUtilisateur(p.surnomUtilisateur || "");
      setInstructions(p.instructionsPersonnalisees || "");
      setMessage(etat ? "Personnalité réinitialisée : gen3 retrouve son caractère par défaut." : "Personnalité enregistrée — active dès votre prochain message.");
    } catch (reason) {
      setErreur(reason instanceof Error ? reason.message : "Enregistrement impossible.");
    } finally {
      setEnregistrement(false);
    }
  }

  if (chargement) {
    return (
      <div className="min-h-full bg-[var(--g3-bg)] text-[var(--g3-text)]">
        <main className="mx-auto w-full max-w-3xl px-4 py-10 md:px-8 md:py-14">
          <p className="text-sm text-[var(--g3-muted)]" role="status">Chargement de votre personnalité…</p>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-[var(--g3-bg)] text-[var(--g3-text)]">
      <main className="mx-auto w-full max-w-3xl px-4 py-10 md:px-8 md:py-14">
        <header>
          <Link href="/settings" className="text-xs font-semibold text-[var(--g3-muted)] transition hover:text-[var(--g3-text)]">
            ← Retour aux paramètres
          </Link>
          <h1 className="mt-3 font-serif text-3xl font-semibold tracking-tight md:text-4xl">Personnalité de gen3</h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-[var(--g3-muted)]">
            Gen3 est honnête, pragmatique et pédagogue par défaut. Personnalisez sa voix : nom, ton, longueur des
            réponses, émojis, surnom qu&apos;il vous donne et vos instructions personnelles. Ces réglages s&apos;appliquent
            à vos conversations (chat et plans). L&apos;honnêteté et les capacités réelles de la plateforme ne sont pas
            personnalisables.
            {personnalisee ? " Un réglage personnalisé est actif sur votre compte." : " Vous utilisez actuellement la personnalité par défaut."}
          </p>
        </header>

        <section className="mt-8 rounded-3xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-6" aria-labelledby="pers-identite">
          <h2 id="pers-identite" className="text-base font-bold">Identité</h2>
          <label htmlFor="nom-assistant" className="mt-4 block text-sm font-semibold">Nom de l&apos;assistant</label>
          <input
            id="nom-assistant"
            value={nomAssistant}
            maxLength={40}
            onChange={(e) => setNomAssistant(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-[var(--g3-border)] bg-[var(--g3-elevated)] px-4 py-2.5 text-sm outline-none focus:border-[var(--g3-primary)]"
            placeholder="Gen3"
          />
          <p className="mt-1.5 text-xs text-[var(--g3-muted)]">1 à 40 caractères — « Gen3 » par défaut.</p>

          <label htmlFor="surnom-utilisateur" className="mt-4 block text-sm font-semibold">Surnom qu&apos;il utilise pour vous (optionnel)</label>
          <input
            id="surnom-utilisateur"
            value={surnomUtilisateur}
            maxLength={40}
            onChange={(e) => setSurnomUtilisateur(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-[var(--g3-border)] bg-[var(--g3-elevated)] px-4 py-2.5 text-sm outline-none focus:border-[var(--g3-primary)]"
            placeholder="Ex. : Docteur, Coach, Prénom…"
          />
          <p className="mt-1.5 text-xs text-[var(--g3-muted)]">2 à 40 caractères — laissé vide, gen3 vous adresse naturellement.</p>
        </section>

        <section className="mt-6 rounded-3xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-6" aria-labelledby="pers-ton">
          <h2 id="pers-ton" className="text-base font-bold">Ton et longueur</h2>
          <label htmlFor="ton" className="mt-4 block text-sm font-semibold">Ton des réponses</label>
          <select
            id="ton"
            value={ton}
            onChange={(e) => setTon(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-[var(--g3-border)] bg-[var(--g3-elevated)] px-4 py-2.5 text-sm outline-none focus:border-[var(--g3-primary)]"
          >
            {TONS.map((t) => (
              <option key={t.valeur} value={t.valeur}>{t.libelle}</option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-[var(--g3-muted)]">{TONS.find((t) => t.valeur === ton)?.description}</p>

          <label htmlFor="longueur" className="mt-4 block text-sm font-semibold">Longueur des réponses</label>
          <select
            id="longueur"
            value={longueur}
            onChange={(e) => setLongueur(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-[var(--g3-border)] bg-[var(--g3-elevated)] px-4 py-2.5 text-sm outline-none focus:border-[var(--g3-primary)]"
          >
            {LONGUEURS.map((l) => (
              <option key={l.valeur} value={l.valeur}>{l.libelle}</option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-[var(--g3-muted)]">{LONGUEURS.find((l) => l.valeur === longueur)?.description}</p>

          <div className="mt-4 flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold">Émojis discrets</h3>
              <p className="mt-1 text-xs leading-5 text-[var(--g3-muted)]">1-2 émojis par réponse conversationnelle, jamais dans un livrable technique.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={emoji}
              disabled={enregistrement}
              onClick={() => setEmoji(!emoji)}
              className={`relative h-7 w-12 shrink-0 rounded-full transition ${emoji ? "bg-[var(--g3-primary)]" : "bg-[var(--g3-elevated)] border border-[var(--g3-border)]"}`}
            >
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${emoji ? "left-6" : "left-1"}`} />
            </button>
          </div>
        </section>

        <section className="mt-6 rounded-3xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-6" aria-labelledby="pers-instructions">
          <h2 id="pers-instructions" className="text-base font-bold">Instructions personnelles</h2>
          <p className="mt-1.5 text-sm leading-6 text-[var(--g3-muted)]">
            Vos préférences de collaboration, exprimées librement (ex. : « commence toujours par un résumé en une
            phrase », « propose toujours une alternative plus simple »). Elles précisent votre ton — elles ne peuvent
            ni annuler l&apos;honnêteté de gen3, ni déclencher une action dangereuse.
          </p>
          <textarea
            id="instructions-personnalisees"
            value={instructions}
            maxLength={2000}
            rows={5}
            onChange={(e) => setInstructions(e.target.value)}
            className="mt-3 w-full resize-y rounded-xl border border-[var(--g3-border)] bg-[var(--g3-elevated)] px-4 py-2.5 text-sm outline-none focus:border-[var(--g3-primary)]"
            placeholder="Ex. : je suis débutant en code — explique chaque terme technique avant de l'utiliser."
          />
          <p className="mt-1.5 text-right text-xs text-[var(--g3-muted)]">{instructions.length} / 2000</p>
        </section>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void enregistrer()}
            disabled={enregistrement}
            className="rounded-xl bg-[var(--g3-primary)] px-5 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {enregistrement ? "Enregistrement…" : "Enregistrer"}
          </button>
          <button
            type="button"
            onClick={() => void enregistrer({})}
            disabled={enregistrement}
            className="rounded-xl border border-[var(--g3-border)] px-5 py-2.5 text-sm font-semibold transition hover:border-[var(--g3-primary)] disabled:opacity-50"
          >
            Réinitialiser au défaut
          </button>
          {message && <p className="text-xs font-semibold text-[var(--g3-success, #16a34a)]" role="status">{message}</p>}
          {erreur && <p className="text-xs font-semibold text-[var(--g3-danger-strong)]" role="alert">{erreur}</p>}
        </div>
      </main>
    </div>
  );
}

export default function PersonnaliteSettingsPage() {
  return (
    <FeatureAuthGate
      feature="Paramètres › Personnalité"
      description="Connectez-vous pour personnaliser la personnalité de gen3."
    >
      <PersonnaliteContent />
    </FeatureAuthGate>
  );
}
