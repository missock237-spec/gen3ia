/**
 * BANC DE LA BOUCLE DE RÉTROACTION SNN (socle 5.3).
 *
 * Protocole : les plans sémantiques sont construits depuis le corpus
 * supervisé RÉEL (paires « X est A. A permet de V. ») ; l'artefact cohérent
 * réinjecte les propres faits de la paire ; l'artefact corrompu remplace
 * progressivement des triplets par ceux d'une AUTRE paire (autre domaine),
 * ou substitue un objet subtil du même domaine. Le seuil est CALÉ PAR
 * MESURE (milieu des deux distributions), pas postulé. Reproductibilité :
 * mêmes entrées → mêmes énergies et traceId.
 */
import { expect, it } from "vitest";

import { type ArtefactFait, encoderPlan, energieCoherence, signatureSpikesArtefact, verifierArtefact } from "@/lib/neural/feedback/coherence";
import { DOMAINES, paireDe } from "@/scripts/corpus-supervise";

const CORPUS = DOMAINES.flatMap((d) => d.entrees.map((e) => paireDe(e, d.nom)));

/** Faits d'une paire au format verrouillé du corpus :
 *  « X est A1. A2 permet de Vc. » → (x, est, a1), (a2, permet, vc). */
function faitsDe(motif: string, reponse: string): ArtefactFait {
  const mQ = /Qu'est-ce que (?:la |le |l')?([\w'çéèêàûôî-]+) \?/.exec(motif);
  const sujet = (mQ?.[1] ?? motif).toLowerCase();
  const phrases = reponse.split(/[.!?]/).map((p) => p.trim()).filter(Boolean);
  const relations: { sujet: string; relation: string; objet: string }[] = [];
  const mEst = /^(L[ae']?\s?[\w'çéèêàûôî-]+|[\w'çéèêàûôî-]+)\s+est\s+(.+)$/i.exec(phrases[0] ?? "");
  if (mEst) relations.push({ sujet, relation: "est", objet: mEst[2].toLowerCase() });
  const mPermet = /^(L[ae']?\s?[\w'çéèêàûôî-]+|[\w'çéèêàûôî-]+)\s+permet de\s+(.+)$/i.exec(phrases[1] ?? "");
  if (mPermet) relations.push({ sujet: mPermet[1].toLowerCase(), relation: "permet", objet: mPermet[2].toLowerCase() });
  const entites = [...new Set(relations.flatMap((r) => [r.sujet, r.objet]))];
  return { type: "texte", entites, relations };
}

const FAITS: ArtefactFait[] = CORPUS.map((p) => faitsDe(p.motif, p.reponse)).filter((f) => f.relations.length >= 2);

it("cohérence : distribution mesurée cohérent vs corrompu (seuil calé sur mesure)", () => {
  expect(FAITS.length).toBeGreaterThanOrEqual(40);
  const coherent: number[] = [];
  const corrompu: number[] = [];
  for (let i = 0; i < FAITS.length; i++) {
    const plan = encoderPlan(FAITS[i].entites, FAITS[i].relations, { graine: 1000 + i });
    coherent.push(energieCoherence(plan, signatureSpikesArtefact(FAITS[i], { graine: 1000 + i })).energie);
    const autre = FAITS[(i + 12) % FAITS.length];
    corrompu.push(energieCoherence(plan, signatureSpikesArtefact(autre, { graine: 1000 + i })).energie);
  }
  const moy = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const maxC = Math.max(...coherent);
  const minX = Math.min(...corrompu);
  console.log("COHERENCE DISTRIBUTIONS:", JSON.stringify({
    n: FAITS.length,
    coherent: { moyenne: +moy(coherent).toFixed(3), max: +maxC.toFixed(3) },
    corrompu: { moyenne: +moy(corrompu).toFixed(3), min: +minX.toFixed(3) },
    seuilCalcule: +((maxC + minX) / 2).toFixed(3),
  }));
  expect(maxC).toBeLessThan(minX); // séparation parfaite mesurée
});

it("cohérence graduée : l'énergie croît avec le taux de substitution des faits", () => {
  const plan = encoderPlan(FAITS[3].entites, FAITS[3].relations, { graine: 7 });
  const autre = FAITS[19];
  const parTaux: Record<string, number> = {};
  for (const taux of [0, 0.5, 1]) {
    const k = Math.round(taux * FAITS[3].relations.length);
    const relations = FAITS[3].relations.map((r, i) => (i < k ? autre.relations[i % autre.relations.length] : r));
    const entites = [...new Set(relations.flatMap((r) => [r.sujet, r.objet]))];
    parTaux[String(taux)] = +energieCoherence(plan, signatureSpikesArtefact({ type: "texte", entites, relations }, { graine: 7 })).energie.toFixed(3);
  }
  console.log("ENERGIE vs TAUX SUBSTITUTION:", JSON.stringify(parTaux));
  expect(parTaux["0"]).toBeLessThan(parTaux["0.5"]);
  expect(parTaux["0.5"]).toBeLessThan(parTaux["1"]);
});

it("subtile contamination : objet du même domaine substitué → détectée (seuil calé sur la distribution propre)", () => {
  // Calibrage : énergie max des artefacts PROPRES sur tout le corpus (mesure).
  const maxPropre = Math.max(...FAITS.map((f, i) => energieCoherence(encoderPlan(f.entites, f.relations, { graine: 21 + i }), signatureSpikesArtefact(f, { graine: 21 + i })).energie));
  const seuil = Math.min(0.5, maxPropre * 1.5 + 1e-4);
  // plan « mitochondrie est centrale » ; artefact « mitochondrie est fabrique » (objet d'une autre paire de biologie).
  const plan = encoderPlan(FAITS[0].entites, FAITS[0].relations, { graine: 21 });
  const objetEtranger = FAITS[1].relations[0].objet; // même domaine, autre paire
  const falsifie: ArtefactFait = {
    type: "texte",
    entites: [...FAITS[0].entites, objetEtranger],
    relations: FAITS[0].relations.map((r) => (r.relation === "est" ? { ...r, objet: objetEtranger } : r)),
  };
  const propre = energieCoherence(plan, signatureSpikesArtefact(FAITS[0], { graine: 21 }));
  const falsifieE = energieCoherence(plan, signatureSpikesArtefact(falsifie, { graine: 21 }));
  console.log("SUBTILE:", JSON.stringify({ maxPropre: +maxPropre.toFixed(4), seuil: +seuil.toFixed(4), propre: +propre.energie.toFixed(3), falsifie: +falsifieE.energie.toFixed(3), objetEtranger }));
  expect(falsifieE.energie).toBeGreaterThan(propre.energie);
  expect(seuil).toBeGreaterThan(maxPropre); // le propre passe toujours
  const v = verifierArtefact(plan, falsifie, { graine: 21, seuil });
  expect(v.accepte).toBe(false); // le falsifié est rejeté
});

it("verifierArtefact : accepte le cohérent, rejette le corrompu, traceId reproductible et discriminant", () => {
  const plan = encoderPlan(FAITS[8].entites, FAITS[8].relations, { graine: 55 });
  const v1 = verifierArtefact(plan, FAITS[8], { graine: 55, seuil: 0.4 });
  const v2 = verifierArtefact(plan, FAITS[8], { graine: 55, seuil: 0.4 });
  expect(v1.accepte).toBe(true);
  expect(v1.traceId).toBe(v2.traceId); // traçabilité reproductible
  const v3 = verifierArtefact(plan, FAITS[30], { graine: 55, seuil: 0.4 });
  expect(v3.accepte).toBe(false);
  expect(v3.raison).toBe("energie-trop-haute");
  // Chaque artefact porte un traceId distinct par contenu (traçabilité).
  const ids = new Set(FAITS.map((f) => verifierArtefact(encoderPlan(f.entites, f.relations, { graine: 1 }), f, { graine: 1 }).traceId));
  expect(ids.size).toBe(FAITS.length);
});
