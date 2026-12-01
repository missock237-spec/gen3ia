"use client";

/**
 * HARNAIS DE PRODUCTION — CONNEXION COGNITIVE.
 *
 * Montre les COMPOSANTS RÉELS du dépôt (SceneCognitive, rendu-scene,
 * moteur-scene, selection) exécutés dans un vrai navigateur, sur des
 * scènes RÉELLES générées par le moteur déterministe (graines fixes).
 * Seule la coquille serveur Next est remplacée par une page statique
 * (le serveur Next dépasse la mémoire du sandbox) — le rendu, le
 * hit-test, la capture des interactions et la logique sont ceux du
 * système en production.
 */

import { createRoot } from "react-dom/client";
import { createElement, useState, type ReactElement } from "react";
import { genererScene } from "../lib/connexion-cognitive/moteur-scene";
import { selectionAvecRotation, type RegleCognitive } from "../lib/connexion-cognitive/selection";
import { SceneCognitive, type ClicCapture } from "../components/connexion/scene-cognitive";

const REGLE: RegleCognitive = {
  principal: { attribut: "vitesse", sens: "min" },
  secondaire: { attribut: "forme", sens: "max" },
  gestuel: { type: "appui_long", objet: "premier", dureeMs: 700 },
};

// Scènes RÉELLES (moteur déterministe, graines fixes) — les mêmes que le
// serveur servirait via POST /api/connexion/defi.
const sceneEntrainement = genererScene("prod-entr-1-prod-entr-1-prod", { modeAdversaire: "convergence", lpnActif: false, rotationActive: false }, { criterePrincipal: "vitesse", sensCible: "min", solvable: () => true });
const sceneLpn = genererScene("prod-lpn-2-prod-lpn-2-prod-lpn", { modeAdversaire: "convergence", lpnActif: true, rotationActive: false }, { criterePrincipal: "vitesse", sensCible: "min", solvable: () => true });
const sceneDefi = genererScene("prod-defi-3-prod-defi-3-prod-de", { modeAdversaire: "dissociation", lpnActif: false, rotationActive: false }, { criterePrincipal: "vitesse", sensCible: "min", solvable: () => true });
const sceneDefiInverse = genererScene("prod-defi-4-prod-defi-4-prod-de", { modeAdversaire: "convergence", lpnActif: true, rotationActive: false }, { criterePrincipal: "vitesse", sensCible: "max", solvable: () => true });

const attendusDefi = selectionAvecRotation(sceneDefi.objets, REGLE, 0)!;
const attendusInverse = selectionAvecRotation(sceneDefiInverse.objets, REGLE, 1)!;

type Ecran = "enrolement" | "entrainement" | "lpn" | "connexion" | "succes";

function Harnais(): ReactElement {
  const [ecran, setEcran] = useState<Ecran>("connexion");
  const [journal, setJournal] = useState<string[]>([]);

  const noter = (msg: string) => setJournal((j) => [...j.slice(-4), msg]);

  const surClics = (label: string) => (clics: ClicCapture[]) => {
    const detail = clics.map((c) => `#${c.objetId} (${Math.round(c.x * 100)}%,${Math.round(c.y * 100)}% à ${c.tMs} ms, appui ${c.dureeAppuiMs} ms)`).join(" → ");
    noter(`${label} : ${detail}`);
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-5 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Connexion cognitive — Gen3ia</h1>
        <p className="text-sm muted">
          Système en fonctionnement : composants réels (rendu canvas déterministe, hit-test, capture normalisée),
          scènes réelles du moteur. La règle de démonstration : <strong>le plus lent → puis la forme la plus anguleuse → appui long sur le premier</strong>.
        </p>
      </header>

      <nav className="flex flex-wrap gap-2">
        {([["connexion", "Écran de connexion"], ["enrolement", "Enrôlement : choix de règle"], ["entrainement", "Entraînement (scène réelle)"], ["lpn", "Signal LPN (cadre 2 flashs)"], ["succes", "Session ouverte"]] as const).map(([cle, label]) => (
          <button key={cle} className={`btn ${ecran === cle ? "btn-active" : ""}`} onClick={() => setEcran(cle as Ecran)}>{label}</button>
        ))}
      </nav>

      {ecran === "connexion" && (
        <section className="panel">
          <div className="field-row">
            <label className="field">
              <span>Identifiant de compte cognitif</span>
              <input value="cog-af45a161-cb3" readOnly />
            </label>
            <button className="btn btn-primary">Nouveau défi</button>
          </div>
          <p className="hint">Deux clics dans l'ordre appris à l'enrôlement. Si le cadre pulse deux fois → clic leurre.</p>
          <SceneCognitive scene={sceneDefi} clicsAttendus={2} onTermine={surClics("Défi (règle directe, C=0)")}
            aide={`solution attendue : objet #${attendusDefi.premier} puis #${attendusDefi.second}`} />
        </section>
      )}

      {ecran === "enrolement" && (
        <section className="panel">
          <h2 className="sub">Enrôlement — règle mentale en 3 briques</h2>
          <div className="grid3">
            <label className="field"><span>Brique 1 — critère principal</span>
              <select readOnly><option>Vitesse de déplacement — le moins (le plus lent)</option></select></label>
            <label className="field"><span>Brique 2 — critère secondaire</span>
              <select readOnly><option>Forme géométrique — le plus (angularité)</option></select></label>
            <label className="field"><span>Brique 3 — modificateur gestuel</span>
              <select readOnly><option>Appui long (700 ms) sur le premier</option></select></label>
          </div>
          <p className="hint">Vecteur canonique chiffré côté serveur : ATTR_SPEED_MIN -&gt; ATTR_SHAPE_ANGULAR_MAX + HOLD_FIRST_700MS</p>
          <p className="hint warn">Convention du clic leurre : en tête de séquence si la règle est directe, en fin si elle est inversée — la parité d'état pilote les deux (invisible pour un observateur).</p>
        </section>
      )}

      {ecran === "entrainement" && (
        <section className="panel">
          <div className="progress-row"><span>Scène d'entraînement 1/4</span><span>0 validée(s)</span></div>
          <div className="progress"><div className="progress-fill" style={{ width: "8%" }} /></div>
          <SceneCognitive scene={sceneEntrainement} clicsAttendus={2} onTermine={surClics("Entraînement")}
            aide={`solution : objet #${selectionAvecRotation(sceneEntrainement.objets, REGLE, 0, { sansVariante: true })!.premier} (le plus lent) puis #${selectionAvecRotation(sceneEntrainement.objets, REGLE, 0, { sansVariante: true })!.second}`} />
        </section>
      )}

      {ecran === "lpn" && (
        <section className="panel">
          <div className="progress-row"><span>Scène d'entraînement 4/4 — <strong className="warn">signal LPN actif</strong></span><span>3 validée(s)</span></div>
          <div className="progress"><div className="progress-fill" style={{ width: "75%" }} /></div>
          <SceneCognitive scene={sceneLpn} clicsAttendus={3} onTermine={surClics("LPN (leurre en tête)")}
            aide="le cadre pulse deux fois à 1,4 s et 1,9 s → insérez le leurre EN TÊTE (règle directe)" />
        </section>
      )}

      {ecran === "succes" && (
        <section className="panel center">
          <h2 className="ok">Connexion cognitive réussie</h2>
          <p className="hint">Session posée : cookie <code>gen3ia_session</code> (provider « cognitif ») + jeton Bearer <code>cog.</code> (1 h).</p>
          <p className="hint">Compteur d'état : C = 2 — prochaine tentative : variante <strong>ordre inversé</strong> (C mod 4 = 2).</p>
          <div className="journal">
            {journal.length === 0 && <p className="hint">Jouez les écrans « Écran de connexion » ou « Signal LPN » : vos clics (objets résolus, vecteurs normalisés, horodatages, durées d'appui) apparaîtront ici — c'est la réponse envoyée au serveur.</p>}
            {journal.map((ligne, i) => <p key={i} className="journal-line">{ligne}</p>)}
          </div>
        </section>
      )}

      <footer className="hint">
        Réponse normalisée capturée : identifiants d'objets résolus + vecteurs 0-1 + horodatages ms + durées d'appui (canal cinématique).
      </footer>
    </main>
  );
}

const racine = document.getElementById("racine");
if (racine) createRoot(racine).render(createElement(Harnais));
