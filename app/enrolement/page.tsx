"use client";

/**
 * CONNEXION COGNITIVE — ENRÔLEMENT (Phase 1, mission).
 *
 * Parcours calibré :
 *  1. L'utilisateur CHOISIT sa règle en 3 briques (critère principal,
 *     critère secondaire, modificateur gestuel) ;
 *  2. 4 scènes d'entraînement ancrent la règle dans la mémoire
 *     procédurale et calibrent la marge de tolérance des appuis
 *     (la 4e scène enseigne le signal LPN) ;
 *  3. La règle est chiffrée côté serveur, le code de secours est
 *     affiché UNE SEULE FOIS.
 */

import { useCallback, useState, type ReactElement } from "react";
import type { SceneCognitive as SceneCognitiveData } from "@/lib/connexion-cognitive/moteur-scene";
import { SceneCognitive, type ClicCapture } from "@/components/connexion/scene-cognitive";

const ATTRIBUTS_PRINCIPAUX = [
  { cle: "vitesse", label: "Vitesse de déplacement" },
  { cle: "taille", label: "Taille" },
  { cle: "luminance", label: "Couleur / luminance" },
  { cle: "opacite", label: "Opacité (transparence)" },
  { cle: "courbure", label: "Courbure de trajectoire" },
  { cle: "pulsation", label: "Pulsation d'intensité" },
] as const;

const ATTRIBUTS_SECONDAIRES = [
  { cle: "forme", label: "Forme géométrique (angularité)" },
  { cle: "texture", label: "Texture de surface" },
  { cle: "rotation", label: "Sens de rotation" },
  { cle: "profondeur", label: "Plan de profondeur" },
  { cle: "vitesse", label: "Vitesse de déplacement" },
  { cle: "taille", label: "Taille" },
] as const;

type Etape = "regle" | "entrainement" | "finalise";

export function PageEnrolement(): ReactElement {
  const [etape, setEtape] = useState<Etape>("regle");
  const [etiquete, setEtiquete] = useState("");
  const [principal, setPrincipal] = useState("vitesse");
  const [sensPrincipal, setSensPrincipal] = useState<"min" | "max">("min");
  const [secondaire, setSecondaire] = useState("forme");
  const [sensSecondaire, setSensSecondaire] = useState<"min" | "max">("max");
  const [typeGeste, setTypeGeste] = useState<"appui_long" | "toucher_rapide">("appui_long");
  const [objetGeste, setObjetGeste] = useState<"premier" | "second">("premier");
  const [dureeGeste, setDureeGeste] = useState(700);
  const [positionLeurre] = useState<"apres_premier" | "avant_dernier">("apres_premier");

  const [enrolementId, setEnrolementId] = useState("");
  const [codeSecours, setCodeSecours] = useState("");
  const [indexScene, setIndexScene] = useState(0);
  const [scene, setScene] = useState<SceneCognitiveData | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [progression, setProgression] = useState(0);
  const [compteId, setCompteId] = useState("");

  const demarrer = useCallback(async () => {
    setErreur(null);
    try {
      const rep = await fetch("/api/connexion/enrolement/init", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          etiquete: etiquete.trim() || "compte-cognitif",
          regle: {
            principal: { attribut: principal, sens: sensPrincipal },
            secondaire: { attribut: secondaire, sens: sensSecondaire },
            gestuel: { type: typeGeste, objet: objetGeste, dureeMs: dureeGeste },
          },
          positionLeurre,
        }),
      });
      const corps = (await rep.json()) as { ok?: boolean; enrolementId?: string; codeSecours?: string; erreur?: string };
      if (!corps.ok || !corps.enrolementId || !corps.codeSecours) {
        setErreur(corps.erreur ?? "init impossible");
        return;
      }
      setEnrolementId(corps.enrolementId);
      setCodeSecours(corps.codeSecours);
      setEtape("entrainement");
      void chargerScene(corps.enrolementId, 0);
    } catch {
      setErreur("serveur injoignable");
    }
  }, [etiquete, principal, sensPrincipal, secondaire, sensSecondaire, typeGeste, objetGeste, dureeGeste, positionLeurre]);

  const chargerScene = useCallback(async (id: string, index: number) => {
    const rep = await fetch("/api/connexion/enrolement/scene", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enrolementId: id, index }),
    });
    const corps = (await rep.json()) as { ok?: boolean; scene?: SceneCognitiveData; erreur?: string };
    if (corps.scene) {
      setScene(corps.scene);
      setIndexScene(index);
    } else {
      setErreur(corps.erreur ?? "scène indisponible");
    }
  }, []);

  const finaliser = useCallback(async () => {
    const rep = await fetch("/api/connexion/enrolement/finaliser", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enrolementId }),
    });
    const corps = (await rep.json()) as { ok?: boolean; compteId?: string; erreur?: string };
    if (corps.ok && corps.compteId) {
      setCompteId(corps.compteId);
      if (typeof window !== "undefined") {
        window.localStorage.setItem("gen3ia-compte-cognitif", corps.compteId);
      }
      setEtape("finalise");
    } else {
      setErreur(corps.erreur ?? "finalisation impossible");
    }
  }, [enrolementId]);

  const repondre = useCallback(async (clics: ClicCapture[]) => {
    if (!scene) return;
    const rep = await fetch("/api/connexion/enrolement/repondre", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enrolementId, index: indexScene, clics }),
    });
    const corps = (await rep.json()) as { ok?: boolean; reussies?: number; erreur?: string; motif?: string };
    if (corps.ok) {
      setProgression(corps.reussies ?? 0);
      if ((corps.reussies ?? 0) >= 4) {
        void finaliser();
        return;
      }
      void chargerScene(enrolementId, indexScene + 1);
    } else {
      setErreur(corps.motif ?? "séquence incorrecte — rejouez cette scène");
      void chargerScene(enrolementId, indexScene);
    }
  }, [scene, enrolementId, indexScene, chargerScene, finaliser]);

  if (etape === "finalise") {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 p-6">
        <h1 className="text-2xl font-semibold text-emerald-400">Enrôlement terminé</h1>
        <p className="text-slate-300">
          Votre règle mentale est enregistrée <strong>chiffrée côté serveur</strong> (elle ne repart jamais vers le navigateur).
          Votre identifiant de connexion cognitive :
        </p>
        <p className="rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-lg text-slate-100">{compteId}</p>
        <div className="rounded-xl border border-amber-800 bg-amber-950/50 p-4">
          <h2 className="font-semibold text-amber-300">Code de secours — à conserver hors ligne (affiché une seule fois)</h2>
          <p className="mt-2 font-mono text-xl tracking-widest text-amber-100">{codeSecours}</p>
          <p className="mt-2 text-sm text-amber-200/80">Il resynchronise le compteur d&apos;état et permet de redéfinir votre règle si vous l&apos;oubliez.</p>
        </div>
        <a href="/connexion" className="rounded-lg bg-indigo-600 px-5 py-2.5 text-center font-medium text-white hover:bg-indigo-500">Aller à la connexion</a>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-5 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-slate-100">Enrôlement — règle mentale</h1>
        <p className="text-sm text-slate-400">Choisissez une règle que vous retiendrez sans note : elle remplace définitivement votre mot de passe.</p>
      </header>

      {erreur && <p className="rounded-lg border border-rose-900 bg-rose-950/60 p-3 text-sm text-rose-300">{erreur}</p>}

      {etape === "regle" && (
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <label className="flex flex-col gap-1 text-sm text-slate-300">
            Libellé local du compte (jamais un e-mail)
            <input value={etiquete} onChange={(e) => setEtiquete(e.target.value)} placeholder="ex. poste perso" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
          </label>
          <fieldset className="grid gap-4 md:grid-cols-2">
            <legend className="mb-2 text-sm font-medium text-indigo-300">Brique 1 — critère principal (1er clic)</legend>
            <label className="flex flex-col gap-1 text-sm text-slate-300">
              Attribut
              <select value={principal} onChange={(e) => setPrincipal(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
                {ATTRIBUTS_PRINCIPAUX.map((a) => <option key={a.cle} value={a.cle}>{a.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-slate-300">
              Sens
              <select value={sensPrincipal} onChange={(e) => setSensPrincipal(e.target.value as "min" | "max")} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
                <option value="min">le moins (ex. le plus lent)</option>
                <option value="max">le plus (ex. le plus grand)</option>
              </select>
            </label>
          </fieldset>
          <fieldset className="grid gap-4 md:grid-cols-2">
            <legend className="mb-2 text-sm font-medium text-indigo-300">Brique 2 — critère secondaire (2e clic)</legend>
            <label className="flex flex-col gap-1 text-sm text-slate-300">
              Attribut
              <select value={secondaire} onChange={(e) => setSecondaire(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
                {ATTRIBUTS_SECONDAIRES.map((a) => <option key={a.cle} value={a.cle}>{a.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-slate-300">
              Sens
              <select value={sensSecondaire} onChange={(e) => setSensSecondaire(e.target.value as "min" | "max")} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
                <option value="min">le moins</option>
                <option value="max">le plus</option>
              </select>
            </label>
          </fieldset>
          <fieldset className="grid gap-4 md:grid-cols-3">
            <legend className="mb-2 text-sm font-medium text-indigo-300">Brique 3 — modificateur gestuel</legend>
            <label className="flex flex-col gap-1 text-sm text-slate-300">
              Geste
              <select value={typeGeste} onChange={(e) => setTypeGeste(e.target.value as "appui_long" | "toucher_rapide")} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
                <option value="appui_long">Appui long</option>
                <option value="toucher_rapide">Toucher rapide</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-slate-300">
              Sur quel clic
              <select value={objetGeste} onChange={(e) => setObjetGeste(e.target.value as "premier" | "second")} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
                <option value="premier">Le premier</option>
                <option value="second">Le second</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-slate-300">
              Durée d&apos;appui : {dureeGeste} ms
              <input type="range" min={300} max={1100} step={50} value={dureeGeste} onChange={(e) => setDureeGeste(Number(e.target.value))} className="accent-indigo-500" />
            </label>
          </fieldset>
          <fieldset className="grid gap-4 md:grid-cols-2">
            <legend className="mb-2 text-sm font-medium text-amber-300">Convention du clic leurre (signal LPN)</legend>
            <p className="text-sm text-slate-400 md:col-span-2">
              Quand le cadre pulse deux fois, insérez votre clic leurre <strong>en tête de séquence</strong> si votre règle est directe,
              <strong> en fin de séquence</strong> si elle est inversée — la même parité d&apos;état pilote les deux (invisible pour un observateur).
            </p>
          </fieldset>
          <button onClick={() => void demarrer()} className="rounded-lg bg-indigo-600 px-5 py-2.5 font-medium text-white hover:bg-indigo-500">Démarrer les 4 scènes d&apos;entraînement</button>
        </section>
      )}

      {etape === "entrainement" && scene && (
        <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between text-sm text-slate-300">
            <span>Scène d&apos;entraînement {indexScene + 1}/4 {indexScene === 3 && <strong className="text-amber-300">— signal LPN : clic leurre requis</strong>}</span>
            <span>{progression} validée(s)</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${(progression / 4) * 100}%` }} />
          </div>
          <SceneCognitive
            scene={scene}
            clicsAttendus={scene.signalLpn ? 3 : 2}
            onTermine={(clics) => void repondre(clics)}
            aide={indexScene === 3 ? "le cadre pulse deux fois → insérez le leurre" : undefined}
          />
        </section>
      )}
    </main>
  );
}

export default PageEnrolement;
