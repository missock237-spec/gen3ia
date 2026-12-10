/**
 * CALIBRATION de l'entraîneur d'élève (v2 — format savant) : mesure réelle
 * des épreuves rappel / reformulation / déduction / témoin à travers la
 * machinerie de réponse CONSTRUCTION de gen3, pour fixer des seuils de
 * certification honnêtes. Usage : npx tsx scripts/calibration-eleve.ts
 */
import { CortexLangagierGen3 } from "../lib/neural/generation/language";
import { composerDepuisConstruction } from "../lib/neural/construction/integration-moteur";
import { DOMAINES, paireDe, sondesDe, SANS_ACCENTS, INCONNUES } from "./corpus-supervise-verrouille";
import { createRng } from "../lib/neural/core/rng";
import type { PaireLangage } from "../lib/neural/generation/corpus";

function melanger<T>(items: readonly T[], graine: number): T[] {
  const rng = createRng(graine >>> 0);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const connaissances = DOMAINES.flatMap((d) => d.entrees.map((e) => ({ ...e, domaine: d.nom })));
console.log(JSON.stringify({ connaissances: connaissances.length, domaines: DOMAINES.length }));

const melangee = melanger(connaissances, 7);
const tailleTemoin = Math.floor(connaissances.length * 0.2);
const temoin = melangee.slice(0, tailleTemoin);
const train = melangee.slice(tailleTemoin);

const eleve = new CortexLangagierGen3();
type Paire = { motif: string; reponse: string; theme: string };

function repondreEleve(eleve: CortexLangagierGen3, question: string, paires: readonly PaireLangage[]): string | null {
  return composerDepuisConstruction({ message: question, paires })?.texte ?? null;
}

const contient = (txt: string | null, attendu: string) => (txt ? SANS_ACCENTS(txt).includes(SANS_ACCENTS(attendu)) : false);

// AVANT (élève vierge — paires vides)
const probesTrain = train.map((e) => ({ e, sondes: sondesDe(e) }));
const avant = {
  rappel: probesTrain.filter((p) => contient(repondreEleve(eleve, p.sondes.rappel.question, []), p.sondes.rappel.attendu)).length,
};

// ENTRAÎNEMENT : les paires des concepts d'entraînement (jamais les témoins)
const pairesEntrainement: Paire[] = train.map((e) => paireDe(e, e.domaine));
const stats = eleve.apprendre(pairesEntrainement, { pourMesure: true });
const pairesEleve = eleve.pairesPourConstruction();
console.log(JSON.stringify({ avant, entrainement: { ajoutees: stats.pairesAjoutees, pairesEleve: pairesEleve.length }, temoinCount: temoin.length }));

// APRÈS — quatre épreuves mesurées
const reussites = {
  rappel: 0, reformulation: 0, deduction: 0, temoin: 0, inconnues: 0,
};
for (const p of probesTrain) {
  if (contient(repondreEleve(eleve, p.sondes.rappel.question, pairesEleve), p.sondes.rappel.attendu)) reussites.rappel++;
  if (contient(repondreEleve(eleve, p.sondes.reformulation1.question, pairesEleve), p.sondes.reformulation1.attendu)) reussites.reformulation++;
  if (contient(repondreEleve(eleve, p.sondes.deduction.question, pairesEleve), p.sondes.deduction.attendu)) reussites.deduction++;
}
for (const e of temoin) {
  if (contient(repondreEleve(eleve, `Qu'est-ce que ${e.ax === "" ? "" : e.ax + " "}${e.x} ?`, pairesEleve), SANS_ACCENTS(e.a1.split(" ").pop() ?? e.a1))) reussites.temoin++;
}
for (const inc of INCONNUES) {
  const r = repondreEleve(eleve, `Qu'est-ce que ${inc} ?`, pairesEleve);
  if (!r || r.length < 20) reussites.inconnues++; // refus honnête (pas de réponse inventée)
}

const n = train.length;
console.log(JSON.stringify({
  apres: {
    rappel: `${reussites.rappel}/${n}`,
    reformulation: `${reussites.reformulation}/${n}`,
    deduction: `${reussites.deduction}/${n}`,
    temoin: `${reussites.temoin}/${temoin.length} (doit rester bas)`,
    inconnuesRefusees: `${reussites.inconnues}/${INCONNUES.length}`,
  },
  taux: {
    rappel: +(reussites.rappel / n).toFixed(3),
    reformulation: +(reussites.reformulation / n).toFixed(3),
    deduction: +(reussites.deduction / n).toFixed(3),
    temoin: +(reussites.temoin / temoin.length).toFixed(3),
  },
}));
