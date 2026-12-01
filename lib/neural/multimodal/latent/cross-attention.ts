/**
 * GEN3 LATENT — CROSS-ATTENTION MULTIMODALE (plan §4.1) + FUSION.
 *
 * Mécanisme de fusion cross-attention : les requêtes d'une modalité
 * interrogent les clés/valeurs d'une autre modalité — c'est le pont qui
 * permet au cerveau de passer d'une modalité à l'autre sans perdre les
 * informations importantes (plan §2.1). Implémentation multi-têtes réelle
 * avec gradients complets (Wq/Wk/Wv appris, moteur de tenseurs).
 */

import { collecterParametres, initHe, Tensor } from "../runtime/tensor";

export interface CrossAttentionParams {
  readonly wq: Tensor;
  readonly wk: Tensor;
  readonly wv: Tensor;
  readonly tetes: number;
  readonly dimension: number;
}

export function creerCrossAttention(dimension: number, tetes: number, graine: number): CrossAttentionParams {
  return {
    wq: initHe(dimension, dimension, graine),
    wk: initHe(dimension, dimension, graine + 1),
    wv: initHe(dimension, dimension, graine + 2),
    tetes,
    dimension,
  };
}

export function parametresCrossAttention(params: CrossAttentionParams): Tensor[] {
  return collecterParametres(params.wq, params.wk, params.wv);
}

/**
 * Cross-attention multi-têtes : requêtes (Tq×D) interrogent clés/valeurs
 * (Tk×D). Sortie : concaténation des têtes (Tq×D). Gradients complets :
 * dQ/dK/dV puis remontée vers les entrées via les projections Wq/Wk/Wv.
 */
export function crossAttention(params: CrossAttentionParams, requetes: Tensor, cles: Tensor, valeurs: Tensor): Tensor {
  const Tq = requetes.rows, Tk = cles.rows, D = params.dimension;
  if (cles.rows !== valeurs.rows) throw new Error("cross-attention : clés et valeurs de longueurs différentes");
  const t = Math.floor(D / params.tetes);
  const q = requetes.matmul(params.wq); // (Tq×D)
  const k = cles.matmul(params.wk);     // (Tk×D)
  const v = valeurs.matmul(params.wv);  // (Tk×D)

  // Forward par tête : scores → softmax → somme pondérée.
  const data = new Float64Array(Tq * D);
  const probas: Float64Array[] = [];
  for (let h = 0; h < params.tetes; h++) {
    const s = new Float64Array(Tq * Tk);
    for (let i = 0; i < Tq; i++) {
      for (let j = 0; j < Tk; j++) {
        let dot = 0;
        for (let d = 0; d < t; d++) dot += q.data[i * D + h * t + d] * k.data[j * D + h * t + d];
        s[i * Tk + j] = dot / Math.sqrt(t);
      }
    }
    for (let i = 0; i < Tq; i++) {
      let max = -Infinity;
      for (let j = 0; j < Tk; j++) max = Math.max(max, s[i * Tk + j]);
      let somme = 0;
      for (let j = 0; j < Tk; j++) { s[i * Tk + j] = Math.exp(s[i * Tk + j] - max); somme += s[i * Tk + j]; }
      for (let j = 0; j < Tk; j++) s[i * Tk + j] /= somme;
      for (let d = 0; d < t; d++) {
        let acc = 0;
        for (let j = 0; j < Tk; j++) acc += s[i * Tk + j] * v.data[j * D + h * t + d];
        data[i * D + h * t + d] = acc;
      }
    }
    probas.push(s);
  }

  let sortie: Tensor;
  sortie = Tensor.operation(data, [Tq, D], [requetes, cles, valeurs, params.wq, params.wk, params.wv], (out) => {
    // Gradients par tête.
    const dq = new Float64Array(Tq * D);
    const dk = new Float64Array(Tk * D);
    const dv = new Float64Array(Tk * D);
    for (let h = 0; h < params.tetes; h++) {
      const s = probas[h];
      for (let i = 0; i < Tq; i++) {
        // dP_ij = Σ_d dOut_i·V_j
        const dP = new Float64Array(Tk);
        for (let j = 0; j < Tk; j++) {
          let acc = 0;
          for (let d = 0; d < t; d++) acc += out.grad![i * D + h * t + d] * v.data[j * D + h * t + d];
          dP[j] = acc;
        }
        // softmax backward : dS_ij = P_ij·(dP_ij − Σ_k dP_ik·P_ik)
        let dot = 0;
        for (let k2 = 0; k2 < Tk; k2++) dot += dP[k2] * s[i * Tk + k2];
        for (let j = 0; j < Tk; j++) {
          // dv ne dépend PAS de dS — accumulé systématiquement.
          for (let d = 0; d < t; d++) {
            dv[j * D + h * t + d] += s[i * Tk + j] * out.grad![i * D + h * t + d];
          }
          const dS = s[i * Tk + j] * (dP[j] - dot);
          if (dS === 0) continue;
          for (let d = 0; d < t; d++) {
            dq[i * D + h * t + d] += (dS / Math.sqrt(t)) * k.data[j * D + h * t + d];
            dk[j * D + h * t + d] += (dS / Math.sqrt(t)) * q.data[i * D + h * t + d];
          }
        }
      }
    }
    // Remontée vers les entrées et les projections : dX = dY·W^T, dW = X^T·dY.
    remonter(requetes, params.wq, dq);
    remonter(cles, params.wk, dk);
    remonter(valeurs, params.wv, dv);
  });
  return sortie;
}

/** dEntrée = dY·W^T ; dW = X^T·dY (produits matriciels via grads directs). */
function remonter(entree: Tensor, w: Tensor, dY: Float64Array): void {
  const T = entree.rows, D = w.cols;
  // dW (D×D) : w = X·W → dW = X^T·dY
  for (let a = 0; a < D; a++) {
    for (let b = 0; b < D; b++) {
      let acc = 0;
      for (let i = 0; i < T; i++) acc += entree.data[i * D + a] * dY[i * D + b];
      w.grad![a * D + b] += acc;
    }
  }
  // dEntrée : dX_i = W·dY_i
  for (let i = 0; i < T; i++) {
    for (let a = 0; a < D; a++) {
      let acc = 0;
      for (let b = 0; b < D; b++) acc += w.data[a * D + b] * dY[i * D + b];
      entree.grad![i * D + a] += acc;
    }
  }
}

/**
 * FUSION par pooling attentionnel (plan §4.1 : projection vers les
 * décodeurs) : poids softmax appris par similarité avec une requête
 * globale, puis RMSNorm. Déterministe et dérivable analytiquement.
 */
export function fusionner(vecteurs: readonly number[][], requete: readonly number[]): number[] {
  if (vecteurs.length === 0) return [];
  const D = vecteurs[0].length;
  const poids: number[] = [];
  let max = -Infinity;
  for (const v of vecteurs) {
    let dot = 0;
    for (let i = 0; i < D; i++) dot += v[i] * requete[i % requete.length];
    poids.push(dot);
    max = Math.max(max, dot);
  }
  let somme = 0;
  const exponents = poids.map((p) => { const e = Math.exp(p - max); somme += e; return e; });
  const fusion = new Array<number>(D).fill(0);
  for (let k = 0; k < vecteurs.length; k++) {
    const alpha = exponents[k] / somme;
    for (let i = 0; i < D; i++) fusion[i] += alpha * vecteurs[k][i];
  }
  let s = 0;
  for (let i = 0; i < D; i++) s += fusion[i] * fusion[i];
  const inv = 1 / Math.sqrt(s / D + 1e-6);
  return fusion.map((v) => v * inv);
}
