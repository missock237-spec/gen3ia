/* ------------------------------------------------------------------ */
/* MINI-IA — LA PETITE IA CLASSIQUE DE TEST (LE COBAYE DE GEN3)           */
/*                                                                        */
/* Mandat : « crée une petite IA classique pour servir de test            */
/* d'entraînement à gen3 ; si gen3 entraîne réellement cette IA,          */
/* assure-toi que le niveau de cette IA soit assez [bon] pour être        */
/* comparé au petit modèle d'IA actuel ».                                 */
/*                                                                        */
// ARCHITECTURE CLASSIQUE (≠ cortex gen3 qui ajoute trigrammes, ondes et  */
/* hippocampe) :                                                          */
//  · sac de mots racinisés + TF-IDF (poids = rareté documentaire) ;      */
//  · index inversé mot → paires (recherche O(documents du mot)) ;        */
//  · plus proche voisin par similarité cosinus ;                        */
//  · seuil d'honnêteté : en dessous du score, l'IA AVOUE ne pas savoir   */
//    (elle ne ment pas) ;                                                */
//  · état entièrement sérialisable (reprise par gen3 via etat/charger).  */
/*                                                                        */
/* Elle implémente le CONTRAT des IA utilisateurs (repondre/apprendre/    */
/* etat/charger) — le même pipeline l'entraîne comme s'il venait d'un      */
/* utilisateur.                                                          */
/* ------------------------------------------------------------------ */
import { racineLegere } from "@/lib/neural/generation/language";
import { tokenize } from "@/lib/neural/encoding/text-encoder";

import type { PaireEntrainement } from "../types";

const SEUIL_REPONSE = 0.12;

interface PaireIndexeeMini {
  motif: string;
  reponse: string;
  theme: string;
  /** Tokens racinisés uniques du motif. */
  tokens: string[];
}

/** Export du contrat (module de code source autonome pour l'utilisateur). */
export interface EtatMiniIA {
  paires: PaireIndexeeMini[];
  /** Fréquence documentaire par token racinisé (pour l'IDF). */
  freqDoc: Record<string, number>;
  totalPaires: number;
}

/** L'IA cobaye — entraînable par le pipeline gen3, comparable au cortex. */
export class MiniIA {
  private paires: PaireIndexeeMini[] = [];
  private freqDoc = new Map<string, number>();
  private indexInverse = new Map<string, number[]>();
  private clesMotifs = new Set<string>();
  /** Nombre de paires rejetées au dernier apprendre (doublons/vide). */
  derniersRejets = 0;

  apprendre(paires: readonly PaireEntrainement[]): number {
    let ajoutees = 0;
    this.derniersRejets = 0;
    for (const paire of paires) {
      if (!paire?.motif?.trim() || !paire?.reponse?.trim()) {
        this.derniersRejets += 1;
        continue;
      }
      const tokens = [...new Set<string>(tokenize(paire.motif).map(racineLegere))];
      if (tokens.length === 0) {
        this.derniersRejets += 1;
        continue;
      }
      const cle = tokens.sort().join(" ");
      if (this.clesMotifs.has(cle)) {
        this.derniersRejets += 1;
        continue;
      }
      this.clesMotifs.add(cle);
      const idx = this.paires.length;
      this.paires.push({ motif: paire.motif, reponse: paire.reponse, theme: paire.theme ?? "", tokens });
      for (const token of tokens) {
        this.freqDoc.set(token, (this.freqDoc.get(token) ?? 0) + 1);
        const liste = this.indexInverse.get(token);
        if (liste) liste.push(idx);
        else this.indexInverse.set(token, [idx]);
      }
      ajoutees += 1;
    }
    return ajoutees;
  }

  repondre(question: string): string | null {
    const tokens = [...new Set<string>(tokenize(question).map(racineLegere))];
    if (tokens.length === 0) return null;
    // Candidats : union des listes inversées (jamais tout le corpus).
    const candidats = new Set<number>();
    for (const token of tokens) {
      const liste = this.indexInverse.get(token);
      if (liste) for (const idx of liste) candidats.add(idx);
    }
    if (candidats.size === 0) return null;
    const n = this.paires.length;
    const poidsQuestion = new Map<string, number>();
    for (const token of tokens) poidsQuestion.set(token, this.idf(token, n));
    let meilleurScore = 0;
    let meilleureReponse: string | null = null;
    for (const idx of candidats) {
      const paire = this.paires[idx];
      // Cosinus pondéré TF-IDF sur le VECTEUR réduit aux tokens partagés
      // + pénalité de longueur (les motifs trop longs ne dominent pas).
      let produit = 0;
      let normeA = 0;
      for (const [token, idfQ] of poidsQuestion) {
        const present = paire.tokens.includes(token);
        if (present) produit += idfQ * idfQ;
        normeA += idfQ * idfQ;
      }
      let normeB = 0;
      for (const token of paire.tokens) {
        const idfB = this.idf(token, n);
        normeB += idfB * idfB;
      }
      const denominateur = Math.sqrt(normeA) * Math.sqrt(normeB);
      const cosinus = denominateur > 0 ? produit / denominateur : 0;
      if (cosinus > meilleurScore) {
        meilleurScore = cosinus;
        meilleureReponse = paire.reponse;
      }
    }
    if (meilleurScore < SEUIL_REPONSE) return null; // honnêteté : ne sait pas
    return meilleureReponse;
  }

  private idf(token: string, n: number): number {
    const df = this.freqDoc.get(token) ?? 0;
    return Math.log(1 + n / (1 + df)) + 0.1;
  }

  etat(): EtatMiniIA {
    return {
      paires: this.paires,
      freqDoc: Object.fromEntries(this.freqDoc),
      totalPaires: this.paires.length,
    };
  }

  charger(etat: unknown): void {
    const e = etat as EtatMiniIA | null;
    if (!e || !Array.isArray(e.paires)) return;
    this.paires = [];
    this.freqDoc = new Map();
    this.indexInverse = new Map();
    this.clesMotifs = new Set();
    for (const paire of e.paires) {
      const idx = this.paires.length;
      this.paires.push(paire);
      for (const token of paire.tokens) {
        this.freqDoc.set(token, (this.freqDoc.get(token) ?? 0) + 1);
        const liste = this.indexInverse.get(token);
        if (liste) liste.push(idx);
        else this.indexInverse.set(token, [idx]);
      }
      this.clesMotifs.add([...paire.tokens].sort().join(" "));
    }
  }
}

/** Code source du COBAYE (comme l'enverrait un utilisateur) — version
 * autonome embarquée : gen3 l'exécute dans le sandbox et l'entraîne. */
export const CODE_SOURCE_MINI_IA = `
function __tas__() { return globalThis.__miniIA__ ??= (function () {
  var seuil = ${SEUIL_REPONSE};
  var racine = function (t) {
    if (t.length <= 3) return t;
    if (/eaux?$/.test(t)) return t.slice(0, -3) + "eau";
    return t.replace(/(ements|ement|ations|ation|ites|s)$/, "");
  };
  var tokens = function (texte) {
    return String(texte || "").toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
      .match(/[a-z0-9]+/g) || [];
  };
  var paires = [];
  var freqDoc = {};
  var index = {};
  var cles = {};
  function apprendre(liste) {
    var ajoutees = 0;
    for (var i = 0; i < liste.length; i++) {
      var paire = liste[i];
      if (!paire || !paire.motif || !paire.reponse) continue;
      var toks = [];
      var vus = {};
      var bruts = tokens(paire.motif);
      for (var j = 0; j < bruts.length; j++) {
        var t = racine(bruts[j]);
        if (!vus[t]) { vus[t] = 1; toks.push(t); }
      }
      if (!toks.length) continue;
      var cle = toks.slice().sort().join(" ");
      if (cles[cle]) continue;
      cles[cle] = 1;
      var idx = paires.length;
      paires.push({ motif: paire.motif, reponse: paire.reponse, tokens: toks });
      for (var k = 0; k < toks.length; k++) {
        var tok = toks[k];
        freqDoc[tok] = (freqDoc[tok] || 0) + 1;
        (index[tok] = index[tok] || []).push(idx);
      }
      ajoutees++;
    }
    return ajoutees;
  }
  function idf(tok, n) { return Math.log(1 + n / (1 + (freqDoc[tok] || 0))) + 0.1; }
  function repondre(question) {
    var bruts = tokens(question);
    var vus = {}, toks = [];
    for (var i = 0; i < bruts.length; i++) { var t = racine(bruts[i]); if (!vus[t]) { vus[t] = 1; toks.push(t); } }
    if (!toks.length) return null;
    var candidats = {}, aucun = true;
    for (var j = 0; j < toks.length; j++) {
      var liste = index[toks[j]];
      if (liste) for (var m = 0; m < liste.length; m++) { candidats[liste[m]] = 1; aucun = false; }
    }
    if (aucun) return null;
    var n = paires.length, meilleur = 0, reponse = null;
    for (var idx in candidats) {
      var paire = paires[idx];
      var produit = 0, normeA = 0;
      for (var a = 0; a < toks.length; a++) {
        var idfQ = idf(toks[a], n);
        if (paire.tokens.indexOf(toks[a]) >= 0) produit += idfQ * idfQ;
        normeA += idfQ * idfQ;
      }
      var normeB = 0;
      for (var b = 0; b < paire.tokens.length; b++) { var idfB = idf(paire.tokens[b], n); normeB += idfB * idfB; }
      var den = Math.sqrt(normeA) * Math.sqrt(normeB);
      var cos = den > 0 ? produit / den : 0;
      if (cos > meilleur) { meilleur = cos; reponse = paire.reponse; }
    }
    return meilleur < seuil ? null : reponse;
  }
  function etat() { return { paires: paires, freqDoc: freqDoc }; }
  function charger(e) { if (e && e.paires) { apprendre(e.paires.map(function (p) { return { motif: p.motif, reponse: p.reponse }; })); } }
  return { apprendre: apprendre, repondre: repondre, etat: etat, charger: charger };
})(); }
repondre = function (question) { return __tas__().repondre(question); };
apprendre = function (paires) { return __tas__().apprendre(paires); };
etat = function () { return __tas__().etat(); };
charger = function (e) { return __tas__().charger(e); };
`;
