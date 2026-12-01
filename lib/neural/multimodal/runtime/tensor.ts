/**
 * GEN3 — MOTEUR DE TENSEURS À RÉTROPROPAGATION RÉELLE.
 *
 * Épine dorsale de tous les modèles neuronaux natifs du plan multimodal
 * (§3-§6) : gradient automatique en mode inverse (tape), optimiseur Adam,
 * initialisations soignées. Poids RÉELS, descente de gradient RÉELLE —
 * les métriques d'entraînement issues de ce moteur sont mesurées, jamais
 * inventées (exigence §10 du plan).
 *
 * Conception pilote : dims ≤ 2 (lignes × colonnes) ; les séquences sont
 * représentées ligne par ligne (une ligne = un token/patch/step) — la
 * priorité est la CORRECTITUDE mathématique vérifiable, pas la vitesse.
 */

let compteurTenseurs = 0;

export class Tensor {
  readonly data: Float64Array;
  readonly shape: readonly [number, number];
  grad: Float64Array | null;
  readonly parents: readonly Tensor[];
  private readonly arriere: ((sortie: Tensor) => void) | null;
  readonly id: number;
  exigeGrad: boolean;

  private constructor(data: Float64Array, shape: [number, number], parents: readonly Tensor[], arriere: ((sortie: Tensor) => void) | null, exigeGrad = false) {
    this.data = data;
    this.shape = shape;
    this.parents = parents;
    this.arriere = arriere;
    this.exigeGrad = exigeGrad || parents.length > 0;
    this.grad = this.exigeGrad ? new Float64Array(data.length) : null;
    this.id = compteurTenseurs++;
  }

  /** Feuille (paramètre, entrée) : aucune dépendance. */
  static feuille(data: Float64Array, shape: [number, number], exigeGrad = false): Tensor {
    return new Tensor(data, shape, [], null, exigeGrad);
  }

  /** Fabrique d'opérations personnalisées (backward → accumule dans les parents). */
  static operation(data: Float64Array, shape: [number, number], parents: readonly Tensor[], arriere: (sortie: Tensor) => void): Tensor {
    return new Tensor(data, shape, parents, arriere, false);
  }

  get rows(): number { return this.shape[0]; }
  get cols(): number { return this.shape[1]; }
  at(i: number, j: number): number { return this.data[i * this.cols + j]; }

  /** Rétropropagation : trie topo inverse, amorce dL/dL = 1, propage. */
  reculer(): void {
    const ordre: Tensor[] = [];
    const vus = new Set<number>();
    const empiler = (t: Tensor): void => {
      if (vus.has(t.id)) return;
      vus.add(t.id);
      for (const p of t.parents) empiler(p);
      ordre.push(t);
    };
    empiler(this);
    // Amorçage : la racine est la perte (scalaire) → dL/dL = 1.
    if (this.grad === null) this.grad = new Float64Array(this.data.length);
    this.grad[0] = 1;
    // Allocation de TOUS les gradients avant propagation : une closure
    // écrit dans le grad d'un parent avant sa visite.
    for (const t of ordre) {
      if (t.grad === null) t.grad = new Float64Array(t.data.length);
    }
    for (let i = ordre.length - 1; i >= 0; i--) {
      const t = ordre[i];
      t.arriere?.(t);
    }
  }

  /** Copie des données (poids → checkpoint). */
  copierDonnees(): Float64Array {
    return new Float64Array(this.data);
  }

  /* --------------------------- Opérations --------------------------- */

  /** Produit matriciel (r×k)·(k×c) → r×c. */
  matmul(b: Tensor): Tensor {
    const r = this.rows, k = this.cols, c = b.cols;
    if (b.rows !== k) throw new Error(`matmul incompatible : ${r}×${k} · ${b.rows}×${c}`);
    const data = new Float64Array(r * c);
    for (let i = 0; i < r; i++) {
      for (let p = 0; p < k; p++) {
        const a = this.data[i * k + p];
        if (a === 0) continue;
        for (let j = 0; j < c; j++) data[i * c + j] += a * b.data[p * c + j];
      }
    }
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this, b], (out) => {
      for (let i = 0; i < r; i++) {
        for (let p = 0; p < k; p++) {
          let ga = 0;
          for (let j = 0; j < c; j++) ga += out.grad![i * c + j] * b.data[p * c + j];
          this.grad![i * k + p] += ga;
        }
      }
      for (let p = 0; p < k; p++) {
        for (let j = 0; j < c; j++) {
          let gb = 0;
          for (let i = 0; i < r; i++) gb += out.grad![i * c + j] * this.data[i * k + p];
          b.grad![p * c + j] += gb;
        }
      }
    });
    return sortie;
  }

  /** Addition élément par élément (formes identiques) — résidus. */
  add(b: Tensor): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < data.length; i++) data[i] = this.data[i] + b.data[i];
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this, b], (out) => {
      for (let i = 0; i < data.length; i++) {
        this.grad![i] += out.grad![i];
        b.grad![i] += out.grad![i];
      }
    });
    return sortie;
  }

  /** Biais de colonne (1×c) ajouté à chaque ligne (r×c). */
  plusBiais(b: Tensor): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) data[i * c + j] = this.data[i * c + j] + b.data[j];
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this, b], (out) => {
      for (let i = 0; i < data.length; i++) this.grad![i] += out.grad![i];
      for (let j = 0; j < c; j++) {
        let gb = 0;
        for (let i = 0; i < r; i++) gb += out.grad![i * c + j];
        b.grad![j] += gb;
      }
    });
    return sortie;
  }

  /** Application élément par élément (activation avec dérivée analytique). */
  appliquer(f: (x: number) => number, df: (x: number, y: number) => number): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < data.length; i++) data[i] = f(this.data[i]);
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this], (out) => {
      for (let i = 0; i < data.length; i++) this.grad![i] += out.grad![i] * df(this.data[i], data[i]);
    });
    return sortie;
  }

  relu(): Tensor { return this.appliquer((x) => (x > 0 ? x : 0), (_x, y) => (y > 0 ? 1 : 0)); }
  tanh(): Tensor { return this.appliquer(Math.tanh, (_x, y) => 1 - y * y); }
  /** SiLU — cœur du SwiGLU (plan §3.1). */
  silu(): Tensor {
    return this.appliquer(
      (x) => x / (1 + Math.exp(-x)),
      (x) => { const s = 1 / (1 + Math.exp(-x)); return s * (1 + x * (1 - s)); },
    );
  }
  sigmoide(): Tensor { return this.appliquer((x) => 1 / (1 + Math.exp(-x)), (_x, y) => y * (1 - y)); }

  /** Softmax par ligne (stable). */
  softmax(): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < r; i++) {
      let max = -Infinity;
      for (let j = 0; j < c; j++) max = Math.max(max, this.data[i * c + j]);
      let somme = 0;
      for (let j = 0; j < c; j++) { data[i * c + j] = Math.exp(this.data[i * c + j] - max); somme += data[i * c + j]; }
      for (let j = 0; j < c; j++) data[i * c + j] /= somme;
    }
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this], (out) => {
      for (let i = 0; i < r; i++) {
        let dot = 0;
        for (let j = 0; j < c; j++) dot += out.grad![i * c + j] * data[i * c + j];
        for (let j = 0; j < c; j++) this.grad![i * c + j] += data[i * c + j] * (out.grad![i * c + j] - dot);
      }
    });
    return sortie;
  }

  /** RMSNorm par ligne — sans échelle apprise (plan §3.1). */
  rmsnorm(epsilon = 1e-6): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    const rms = new Float64Array(r);
    for (let i = 0; i < r; i++) {
      let s = 0;
      for (let j = 0; j < c; j++) s += this.data[i * c + j] * this.data[i * c + j];
      rms[i] = 1 / Math.sqrt(s / c + epsilon);
      for (let j = 0; j < c; j++) data[i * c + j] = this.data[i * c + j] * rms[i];
    }
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this], (out) => {
      // dL/dx_k = inv·g_k − x_k·inv³·Σ_j(g_j·x_j)/c
      for (let i = 0; i < r; i++) {
        let gx = 0;
        for (let j = 0; j < c; j++) gx += out.grad![i * c + j] * this.data[i * c + j];
        gx /= c;
        const inv3 = rms[i] * rms[i] * rms[i];
        for (let j = 0; j < c; j++) {
          this.grad![i * c + j] += rms[i] * out.grad![i * c + j] - this.data[i * c + j] * gx * inv3;
        }
      }
    });
    return sortie;
  }

  /** Normalisation L2 par ligne (similarités cosinus, InfoNCE). */
  normaliserLignes(): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    const inv = new Float64Array(r);
    for (let i = 0; i < r; i++) {
      let s = 0;
      for (let j = 0; j < c; j++) s += this.data[i * c + j] * this.data[i * c + j];
      inv[i] = 1 / Math.max(1e-12, Math.sqrt(s));
      for (let j = 0; j < c; j++) data[i * c + j] = this.data[i * c + j] * inv[i];
    }
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this], (out) => {
      for (let i = 0; i < r; i++) {
        let gx = 0;
        for (let j = 0; j < c; j++) gx += out.grad![i * c + j] * data[i * c + j];
        for (let j = 0; j < c; j++) this.grad![i * c + j] += inv[i] * (out.grad![i * c + j] - gx * data[i * c + j]);
      }
    });
    return sortie;
  }

  /** Produit de Hadamard — porte SwiGLU (x ⊙ s), masques. Broadcast si b est 1×c (échelle de ligne). */
  hadamard(b: Tensor): Tensor {
    const [r, c] = this.shape;
    const broadcast = b.data.length === c && b.rows === 1;
    const data = new Float64Array(r * c);
    for (let i = 0; i < data.length; i++) data[i] = this.data[i] * b.data[broadcast ? i % c : i];
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this, b], (out) => {
      for (let i = 0; i < data.length; i++) {
        const jb = broadcast ? i % c : i;
        this.grad![i] += out.grad![i] * b.data[jb];
        b.grad![jb] += out.grad![i] * this.data[i];
      }
    });
    return sortie;
  }

  /** Mélange résiduel : this + k·b. */
  plusFacteur(b: Tensor, k: number): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < data.length; i++) data[i] = this.data[i] + k * b.data[i];
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this, b], (out) => {
      for (let i = 0; i < data.length; i++) {
        this.grad![i] += out.grad![i];
        b.grad![i] += out.grad![i] * k;
      }
    });
    return sortie;
  }

  /** Mise à l'échelle scalaire. */
  fois(k: number): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < data.length; i++) data[i] = this.data[i] * k;
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this], (out) => {
      for (let i = 0; i < data.length; i++) this.grad![i] += out.grad![i] * k;
    });
    return sortie;
  }

  /** Sélection de lignes (lookup d'embeddings, fenêtrage). */
  lignes(indices: readonly number[]): Tensor {
    const c = this.cols;
    const data = new Float64Array(indices.length * c);
    for (let n = 0; n < indices.length; n++) {
      for (let j = 0; j < c; j++) data[n * c + j] = this.data[indices[n] * c + j];
    }
    let sortie: Tensor;
    sortie = new Tensor(data, [indices.length, c], [this], (out) => {
      for (let n = 0; n < indices.length; n++) {
        for (let j = 0; j < c; j++) this.grad![indices[n] * c + j] += out.grad![n * c + j];
      }
    });
    return sortie;
  }

  /** RoPE : rotation par paires de colonnes (2k, 2k+1), angle ∝ position. */
  rope(): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < r; i++) {
      for (let p = 0; p < c; p += 2) {
        const theta = i / Math.pow(10000, p / c);
        const cos = Math.cos(theta), sin = Math.sin(theta);
        const x0 = this.data[i * c + p], x1 = this.data[i * c + p + 1];
        data[i * c + p] = x0 * cos - x1 * sin;
        data[i * c + p + 1] = x0 * sin + x1 * cos;
      }
    }
    let sortie: Tensor;
    sortie = new Tensor(data, [r, c], [this], (out) => {
      for (let i = 0; i < r; i++) {
        for (let p = 0; p < c; p += 2) {
          const theta = i / Math.pow(10000, p / c);
          const cos = Math.cos(theta), sin = Math.sin(theta);
          const g0 = out.grad![i * c + p], g1 = out.grad![i * c + p + 1];
          this.grad![i * c + p] += g0 * cos + g1 * sin;
          this.grad![i * c + p + 1] += -g0 * sin + g1 * cos;
        }
      }
    });
    return sortie;
  }

  /** Transposée (scores croisés d'attention, InfoNCE). */
  transpose(): Tensor {
    const [r, c] = this.shape;
    const data = new Float64Array(r * c);
    for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) data[j * r + i] = this.data[i * c + j];
    let sortie: Tensor;
    sortie = new Tensor(data, [c, r], [this], (out) => {
      for (let i = 0; i < r; i++) {
        for (let j = 0; j < c; j++) this.grad![i * c + j] += out.grad![j * r + i];
      }
    });
    return sortie;
  }

  /** Somme de tous les éléments (pertes scalaires). */
  somme(): Tensor {
    let s = 0;
    for (let i = 0; i < this.data.length; i++) s += this.data[i];
    let sortie: Tensor;
    sortie = new Tensor(new Float64Array([s]), [1, 1], [this], (out) => {
      for (let i = 0; i < this.data.length; i++) this.grad![i] += out.grad![0];
    });
    return sortie;
  }

  /** MSE vers une cible (reconstruction VAE/VAE-lite, codecs). */
  mse(cible: Tensor): Tensor {
    const n = this.data.length;
    if (cible.data.length !== n) throw new Error("mse : formes incompatibles");
    let s = 0;
    for (let i = 0; i < n; i++) { const d = this.data[i] - cible.data[i]; s += d * d; }
    const valeur = s / n;
    let sortie: Tensor;
    sortie = new Tensor(new Float64Array([valeur]), [1, 1], [this], (out) => {
      for (let i = 0; i < n; i++) this.grad![i] += (out.grad![0] * 2 * (this.data[i] - cible.data[i])) / n;
    });
    return sortie;
  }

  /**
   * Entropie croisée par ligne contre des labels — renvoie la MOYENNE
   * (stable via log-softmax). labels : indices de colonne par ligne.
   */
  entropieCroisee(labels: readonly number[]): Tensor {
    const [r, c] = this.shape;
    const pertes = new Float64Array(r);
    for (let i = 0; i < r; i++) {
      let max = -Infinity;
      for (let j = 0; j < c; j++) max = Math.max(max, this.data[i * c + j]);
      let somme = 0;
      for (let j = 0; j < c; j++) somme += Math.exp(this.data[i * c + j] - max);
      pertes[i] = -(this.data[i * c + labels[i]] - max - Math.log(somme));
    }
    let somme = 0;
    for (let i = 0; i < r; i++) somme += pertes[i];
    const moyenne = somme / r;
    let sortie: Tensor;
    sortie = new Tensor(new Float64Array([moyenne]), [1, 1], [this], (out) => {
      for (let i = 0; i < r; i++) {
        let max = -Infinity;
        for (let j = 0; j < c; j++) max = Math.max(max, this.data[i * c + j]);
        let sommeExp = 0;
        for (let j = 0; j < c; j++) sommeExp += Math.exp(this.data[i * c + j] - max);
        for (let j = 0; j < c; j++) {
          const p = Math.exp(this.data[i * c + j] - max) / sommeExp;
          const indicateur = j === labels[i] ? 1 : 0;
          this.grad![i * c + j] += (out.grad![0] / r) * (p - indicateur);
        }
      }
    });
    return sortie;
  }
}

/* --------------------------- Initialisations --------------------------- */

/** PRNG déterministe (Mulberry32) — poids reproductibles. */
export function prng(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Initialisation He (ReLU/SiLU). */
export function initHe(rows: number, cols: number, graine: number): Tensor {
  const alea = prng(graine);
  const ecart = Math.sqrt(2 / cols);
  const data = new Float64Array(rows * cols);
  // Box-Muller pour une gaussienne.
  for (let i = 0; i < data.length; i++) {
    const u1 = Math.max(1e-12, alea());
    const u2 = alea();
    data[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * ecart;
  }
  return Tensor.feuille(data, [rows, cols], true);
}

/** Initialisation Xavier (attention). */
export function initXavier(rows: number, cols: number, graine: number): Tensor {
  const alea = prng(graine);
  const ecart = Math.sqrt(1 / cols);
  const data = new Float64Array(rows * cols);
  for (let i = 0; i < data.length; i++) data[i] = (alea() * 2 - 1) * ecart;
  return Tensor.feuille(data, [rows, cols], true);
}

export function zeros(rows: number, cols: number): Tensor {
  return Tensor.feuille(new Float64Array(rows * cols), [rows, cols], true);
}

export function uns(rows: number, cols: number): Tensor {
  const data = new Float64Array(rows * cols).fill(1);
  return Tensor.feuille(data, [rows, cols], true);
}

export function depuis(lignes: readonly number[][], exigeGrad = false): Tensor {
  const r = lignes.length, c = lignes[0]?.length ?? 0;
  const data = new Float64Array(r * c);
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) data[i * c + j] = lignes[i][j];
  return Tensor.feuille(data, [r, c], exigeGrad);
}

/* --------------------------- Optimiseur --------------------------- */

/** Adam (Kingma & Ba) — décroissances de perte réelles et mesurables. */
export class Adam {
  private readonly m = new Map<Tensor, Float64Array>();
  private readonly v = new Map<Tensor, Float64Array>();
  private t = 0;

  constructor(
    private readonly parametres: readonly Tensor[],
    private lr = 0.01,
    private readonly beta1 = 0.9,
    private readonly beta2 = 0.999,
    private readonly epsilon = 1e-8,
    private readonly ponderation: number = 0, // weight decay (L2)
  ) {
    for (const p of parametres) {
      this.m.set(p, new Float64Array(p.data.length));
      this.v.set(p, new Float64Array(p.data.length));
    }
  }

  /** Une étape après reculer() : met à jour les poids in place. */
  pas(): void {
    this.t += 1;
    const c1 = 1 - Math.pow(this.beta1, this.t);
    const c2 = 1 - Math.pow(this.beta2, this.t);
    for (const p of this.parametres) {
      if (!p.grad) continue;
      const m = this.m.get(p)!;
      const v = this.v.get(p)!;
      for (let i = 0; i < p.data.length; i++) {
        let g = p.grad[i];
        if (this.ponderation > 0) g += this.ponderation * p.data[i];
        m[i] = this.beta1 * m[i] + (1 - this.beta1) * g;
        v[i] = this.beta2 * v[i] + (1 - this.beta2) * g * g;
        const mh = m[i] / c1;
        const vh = v[i] / c2;
        p.data[i] -= this.lr * mh / (Math.sqrt(vh) + this.epsilon);
      }
    }
  }

  /** Remise à zéro des gradients avant chaque passe avant. */
  zeroGrads(): void {
    for (const p of this.parametres) p.grad?.fill(0);
  }

  /** LR ADAPTATIF : divise le taux d'apprentissage (anti-divergence). */
  diviserLr(facteur: number): void {
    this.lr /= facteur;
  }
}

/** Collecte récursive des feuilles exigeGrad (paramètres) d'un modèle. */
export function collecterParametres(...tenseurs: readonly Tensor[]): Tensor[] {
  const vus = new Set<number>();
  const params: Tensor[] = [];
  const parcourir = (t: Tensor): void => {
    if (vus.has(t.id)) return;
    vus.add(t.id);
    if (t.parents.length === 0 && t.exigeGrad) params.push(t);
    for (const p of t.parents) parcourir(p);
  };
  for (const t of tenseurs) parcourir(t);
  return params;
}

/** Vérification par différences finies (test de correctitude des gradients). */
export function verifierGradient(perte: (p: Tensor) => Tensor, p: Tensor, index: number, epsilon = 1e-4): { analytique: number; numerique: number } {
  const original = p.data[index];
  const avant = perte(p).data[0];
  p.data[index] = original + epsilon;
  const apres = perte(p).data[0];
  p.data[index] = original - epsilon;
  const avant2 = perte(p).data[0];
  p.data[index] = original;
  const numerique = (apres - avant2) / (2 * epsilon);
  // Passe avant + arrière analytique :
  p.grad?.fill(0);
  const sortie = perte(p);
  sortie.reculer();
  return { analytique: p.grad![index], numerique };
}
