# Rapport — audit du constat « distribué » et application des phases réelles (2026-11-29)

**Objet** : le message « Plan adapté : migration progressive du centralisé vers le distribué » affirme des absences et propose 5 phases. Conformément aux règles du dépôt, **chaque affirmation a été vérifiée contre le code réel** (origin/main, commit 85c47bc) avant d'appliquer quoi que ce soit. Résultat : **le constat est faux sur ses 4 points principaux**, vrai sur 3 gaps secondaires — qui ont été construits et testés dans ce même tour.

## 1. Audit factuel ligne par ligne

| Affirmation du constat | Réalité du code (preuve) | Verdict |
|---|---|---|
| « Aucune trace de WebGPU » | `lib/neural/webgpu/{image-engine,video-engine,voice-engine,detect}.ts`, `lib/ondes/moteurs-webgpu.ts` + `entraineur-webgpu.ts` (compute WGSL RPIA), `compilateur-hardware.ts` — 24 erreurs WebGPU corrigées au tour précédent | **FAUX** |
| « Aucun traitement par ondes… pas de transduction » | `lib/ondes/` complet : `codec.ts` (traduction bidirectionnelle vecteur↔onde [position, fréquence, phase, amplitude], interférence constructive/destructive), `encodeur.ts`, `decodeur.ts`, `champ.ts`, `manifold.ts`, `micro-decodeurs.ts` ; FFT réelles dans `lib/essaim-agents/vocal/spectre.ts` + `lib/monde/solveurs.ts` | **FAUX** |
| « Aucun sous-agent installé par device » | `lib/essaim-agents/` : `noeud-agents.ts` (canal P2P fiable ordonné, salles `agents-*`, enveloppes courtes), `orchestrateur.ts`, `agents-specialises.ts`, `instance.ts`, résilience | **FAUX** |
| « Aucune distribution… pas de maillage » | `lib/ondes/essaim.ts` (UDP-like ondes), `mesh-prive.ts` (essaim P2P fermé d'entreprise, WebRTC, inférence entre pairs), `consensus-essaim.ts` (quorum 3, Proof-of-Resonance par WebGPU de nœud) | **FAUX** |
| « Persistance monolithique brain-v1.json » | `var/neural/brain-v1.json` (runtime.ts:86) | **VRAI** |
| « lib/neural/compute existe » | répertoire inexistant | **FAUX** (le répertoire cité comme existant n'existe pas) |
| « corpus de centaines de paires » | `CORPUS_GEN3` : 131 paires | **VRAI** |
| « SNN portable en WGSL » | le SNN synaptique (`core/network.ts`) n'a AUCUN portage GPU (seuls ondes/média) | **VRAI (gap réel)** |
| « pas de thalamus routeur multi-device » | le CortexColumnnaire tourne centralisé ; aucun placement colonne→nœud | **VRAI (gap réel)** |
| « pas de marketplace de ressources » | consensus ≠ négociation : aucun module offre/demande charge/batterie/crédits | **VRAI (gap réel)** |
| « décomposeur de requête » (Phase 1) | transport P2P existant, MAIS aucun module de décomposition (`grep décompos` vide dans orchestrateur) | **VRAI (gap partiel)** |

**Conclusion d'audit** : le constat décrit un état PLUS ANCIEN ou partiel du dépôt. La migration ne part pas de zéro — Phases 0 (ondes) et 1-infra (sous-agents/transport) EXISTENT déjà.

## 2. Ce qui a été construit (les vrais gaps), testé 5/5

Nouveau module `lib/neural/distribue/` + `tests/distribue-migration.test.ts` (5/5 verts, `tsc --noEmit` 0 erreur) :

### Phase 2 — Kernel SNN WGSL (`kernel-snn-wgsl.ts`)
- Code WGSL complet du pas de simulation **fidèle aux équations sources** (`core/neuron.ts` : décroissance PUIS seuil `>=`, reset, transmission événementielle, plasticité fenêtrée bornée à 1.0), accumulateurs énergie en **Q16.16 atomiques** (déterminisme concurrent), multiplication exacte hi/lo (le produit u32 direct tronquait à 2³² — corrigé des deux côtés).
- **Miroir CPU bit-à-bit du même modèle** (patron maison du dépôt).
- **Preuve de parité** (mesuré) : réseau réel `ReseauNeuronalGen3` seed 42 (57 synapses) vs miroir, mêmes entrées, 3 pas → **spikes [1,2,3] === [1,2,3]**.
- Déclaration honnête : le kernel n'est pas exécutable dans ce sandbox (pas de device WebGPU) — comme tous les moteurs GPU maison, il basculera automatiquement quand un device est présent.

### Phase 3 — Thalamus (`thalamus.ts`)
- Partition exacte (1000 neurones → 10 colonnes, couverture 1000 sans chevauchement), placement déterministe pondéré par capacité + listes de secours, routage sparse stable (hash FNV : « dessine une fractale » → colonnes [4,3,2], « bonjour » → [3,4,7]), **re-routage en panne tracé** (porteur tombé → secours, jamais de trou de service).
- Mesuré : `ROUTAGE: {"prompt1":[4,3,2],"prompt2":[3,4,7],"noeuds":["android-mobile","nexus-central","pc-atelier"]}`.

### Phase 4 — Négociateur (`negociateur.ts`)
- Marketplace à politiques explicites : **souveraineté** (mesh privé → nuage extérieur refusé avec motif `hors-mesh-prive`), **autonomie** (batterie 0.1 → `batterie-trop-basse`, charge 0.95 → `charge-trop-haute`), **budget** (offre 50 crédits > 10 → `cout-hors-budget`), **meilleure valeur** (android-mobile retenu), **combinaison multi-offres** (5 colonnes couvertes par 2 contrats, 7 crédits).
- Mesuré : `NEGOCIATION: {"combine":[{"noeudId":"pc-atelier","colonnes":[1,2,3],"coutCredits":4},{"noeudId":"android-mobile","colonnes":[4,5],"coutCredits":3}],"cout":7}`.

### Phase 1 — Décomposeur (`decomposeur.ts`)
- Plan canonique déterministe (encodage → récupération → k tranches de calcul → assemblage) → messages au **schéma réel v=1** de `lib/essaim-agents/types.ts` (`requete`/`tache`/`fragment`, ttl anti-boucle, mids uniques, cibles tournantes déterministes) → **assemblage exact** (fragments en désordre → prompt reconstitué à l'identique).
- Mesuré : `DECOMPOSITION: {"etapes":5,"tranches":2,"messages":5,"assemblageExact":true}`.

### Corrections collatérales de CI (échecs préexistants du remote)
- `cheerio` importé par `lib/recherche-web/` sans être déclaré → ajouté (le typecheck d'origin/main était rouge avant ce tour).
- `@types/js-yaml` manquant après recyclage de node_modules → ajouté.
- `obtenirIndexSortants` privé inaccessible depuis `core/consolidation.ts` (l'erreur que le plan OmniFlow revendiquait hier et que j'avais jugée fausse pour l'état recyclé d'alors — elle est réelle dans l'état restauré) → accesseur public.
- **Échecs préexistants NON corrigés (hors périmètre, documentés)** : `tests/cognition-consolidee.test.ts` Module 3 (consensus multi-trajectoires, 5 tests rouges) — vérifié présents SANS mes changements (git stash).

## 3. Ce qui reste honnêtement à faire (phases du plan, hors sandbox)

- **Phase 2 exécution GPU réelle** : le kernel WGSL doit tourner sur un device (navigateur/node-webgpu) — le miroir CPU garantit déjà la physique exacte.
- **Phase 3 à l'échelle** : brancher le thalamus sur l'état réel des nœuds essaim (batterie/charge via battements `noeud-agents`) — protocoles prêts, intégration à venir.
- **Phase 5 (100 Md)** : la compression (INT4 sans perte de rappel, mesurée au tour précédent) et le partitionnement existent ; le corpus milliardaire de tokens n'existe pas — c'est le goulot principal, pas l'architecture.
- Persistance distribuée (IndexedDB + sync partielle) : non commencé (déclaré).

## 4. Reproduire

```bash
npm run typecheck                                      # 0 erreur
npx vitest run tests/distribue-migration.test.ts       # 5/5 — parité kernel, thalamus, marketplace, décomposeur
```
