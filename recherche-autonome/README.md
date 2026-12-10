# Recherche autonome dans le système d'entraînement de gen3

**Demande utilisateur (2026-12-10)** : utiliser les cinq projets open source de recherche
autonome, les adapter pour qu'ils fonctionnent **directement dans gen3**, et qu'ils
**servent à entraîner une autre IA quand le système d'entraînement IA s'active**.

## Ce qui est fait — deux niveaux réels et complémentaires

### Niveau 1 — Portage natif (s'exécute PARTOUT, sans GPU ni clé) : `lib/recherche-autonome/`

Les **patrons** des cinq projets sont portés nativement dans TypeScript, sur la
machinerie réelle de gen3 (cortex langagier + moteur de construction + épreuves mesurées).
`lib/recherche-autonome/chercheurs.ts` exécute un panel de cinq chercheurs qui
contribuent **réellement** au curriculum de l'élève :

| Chercheur | Projet d'origine (SHA épinglé) | Patron porté | Contribution mesurée |
| --- | --- | --- | --- |
| `mlevolve` | InternScience/MLEvolve `652b389` | Évolution : population → évaluer réellement → sélectionner | candidates évaluées, survivantes G1/G2 |
| `multiagent` | yanghangAI/MultiAgentAutoResearch `16183ea` | Concepteur → Évaluateur → Archiviste | propositions validées / rejets |
| `mlagent` | MASWorks/ML-Agent `15932e7` | Apprentissage en ligne : renforcement sur les échecs mesurés | échecs → renforts → récupérés |
| `autoresearch` | karpathy/autoresearch `228791f` | Expérimentation : modifier → entraîner → mesurer → **garder/jetter** | taux A/B/C, config gardée par mesure |
| `ai-scientist` | SakanaAI/AI-Scientist `22eb79b` | Le « papier » compilé depuis les registres réels | rapport markdown sans chiffre inventé |

**Activation** : quand le système d'entraînement s'active, les chercheurs s'exécutent
automatiquement — outil `eleve.entrainer` (défaut `avecRecherche: true`) et API
`POST /api/neural/eleve` (idem, désactivable avec `{"avecRecherche": false}`).
Le rapport d'entraînement contient la section `recherche` (journaux réels des cinq
chercheurs, paires ajoutées au curriculum, configuration gardée, papier persisté
`var/eleve/papier-eleve-gen3-*.md`).

Pourquoi un portage plutôt que l'exécution brute : les dépôts d'origine exigent un GPU
H100 (autoresearch, ML-Agent) et/ou des clés LLM externes (MLEvolve, MultiAgentAutoResearch,
AI-Scientist). gen3 est **100 % local, aucune clé requise**. Le portage reproduit la
BOUCLE (proposer → évaluer réellement → garder/jetter) sans ces prérequis ; les dépôts
réels restent exécutables au niveau 2.

### Niveau 2 — Dépôts réels sur le VPS (clonés épinglés, branchés sur gen3)

```bash
cd /opt/gen3ia && bash recherche-autonome/cloner.sh
```

Clonne les cinq dépôts à la SHA mesurée (shallow, dans `recherche-autonome/depots/`).
Chaque dépôt conserve sa licence ; **AI-Scientist** a une licence source spécifique
(usage de recherche) : son code n'est jamais vendored, seulement cloné.

**Adaptateur gen3** (rend les projets directement compatibles) : ils parlent le protocole
OpenAI — pointer leur client LLM sur gen3 :

```bash
export OPENAI_API_BASE="http://127.0.0.1:3000/api/v1"
export OPENAI_API_KEY="g3a_<clé développeur du compte>"   # facturation au réel du moteur
export GEN3_MODEL="gen3-neural"
```

- **MLEvolve** (`llm/openai.py`) : `client = OpenAI(base_url=os.environ["OPENAI_API_BASE"], api_key=os.environ["OPENAI_API_KEY"])`, modèle `GEN3_MODEL`.
- **MultiAgentAutoResearch** : même substitution dans sa couche LLM ; le « training
  codebase » fourni aux agents = `lib/neural/eleve/entraineur-eleve.ts` (l'élève gen3).
- **ML-Agent / LLaMA-Factory** : nécessite GPU + modèle 7B local — hors VPS sans GPU ;
  le portage natif `mlagent` couvre le patron en local.
- **autoresearch** : nécessite GPU H100 (PyTorch/nanochat) — sur un VPS GPU, le
  `program.md` de karpathy fonctionne tel quel avec l'agent pointé sur gen3 ; le
  portage natif `autoresearch` couvre la boucle en local (analogue du `val_bpb` :
  taux de rappel sur sondes tenues à l'écart).
- **AI-Scientist** (`ai_scientist/llm.py`) : `OPENAI_API_BASE` + `model = GEN3_MODEL` ;
  les « expériences » à mener = l'entraînement certifié de l'élève gen3.

La chaîne complète sur un VPS équipé : les dépôts réels génèrent des hypothèses /
résultats (JSON/MD dans `recherche-autonome/depots/<nom>/…`), le portage natif reste
la boucle qui distille en paires réelles le curriculum de l'élève, et la certification
avant/après mesure le tout. SANS GPU ni clé, le niveau 1 suffit — le système
d'entraînement s'active et l'élève est entraînée + certifiée, en local.

## Garde-fous (charte anti-hallucination it.154)

- Les chercheurs ne travaillent **que sur les concepts d'entraînement** — jamais les
  témoins (l'élève doit rester ignorante du non-enseigné, épreuve témoin ≤ 0,20).
- Chaque contribution est **mesurée** (épreuves réelles) ; un chercheur sans contribution
  est rapporté comme tel.
- Le papier n'écrit **aucun chiffre** qui ne vienne d'un registre réel.
