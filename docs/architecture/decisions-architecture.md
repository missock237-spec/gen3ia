# Décisions d'architecture (ADRs) — Gen3ia

Registre des décisions structurantes. Chaque ADR : contexte → décision → conséquences → preuve mesurée (lien vers l'hypothèse de validation).

---

## ADR-001 — Fusion neurones+mémoire en un seul système à ondes (SNOU)

**Contexte.** Les souvenirs (corpus, échanges) et le réseau SNN vivaient dans deux mondes : la mémoire était une table consultée, pas un état neuronal.
**Décision.** Chaque souvenir est gravé comme une ONDE dans le champ du compte ; une requête résonne avec ces ondes (Kuramoto) et le souvenir dominant enrichit le contexte lexical du cortex. Lecture de mémoire = calcul neuronal.
**Conséquences.** Aucune conversation n'est perdue après redémarrage (ondes commises) ; l'interférence et la résurgence deviennent mesurables physiquement.
**Preuve.** H-Mém1/Mém-c — souvenir gravé retrouvé par résonance (`tests/preuve-memoire-gen3.test.ts`).

## ADR-002 — Génération par CONSTRUCTION sans prédiction

**Contexte.** Un SNN ne prédit pas de tokens ; réutiliser le rappel verbatim seul laissait des questions couvertes sans réponse.
**Décision.** Quatre couches : extraction d'un graphe de concepts (vocabulaire fermé V) → planification par tableau noir (5 sous-buts) → proposition de candidates (patrons appris × faits) → évaluation énergétique + linéarisation avec accords. Chaque réponse porte sa JUSTIFICATION (nœuds, faits, patron, énergie décomposée, vocabulaire fermé).
**Conséquences.** La traçabilité est totale (`raw.langage.construction`) ; le refus honnête est la règle quand la mémoire ne couvre pas (seuil de qualité 0.62).
**Preuve.** H-G1 (qualité ≥ 90 %), intégration moteur (35+ tests), `raw.construction` audité.

## ADR-003 — Raisonneur déductif sur le graphe (savoir non écrit mais garanti)

**Contexte.** Le graphe contient plus de savoir qu'il n'affiche : (A est B) ∧ (B permet C) n'était jamais composé.
**Décision.** Quatre règles d'inférence bornées (profondeur 2) avec CHAÎNE de prémisses littérales ; prime d'énergie ×0.85 pour les conclusions déduites (récompense architecture du raisonnement).
**Conséquences.** Les multi-sauts deviennent constructibles ; la prime est un choix assumé et mesuré (pas un artifice de score).
**Preuve.** H-R1 — 100 % ± 0 (n=5) sur questions 2-sauts dont la cible n'existe pas à sujet X (`scripts/benchmark-raisonnement-gen3.ts`).

## ADR-004 — Auto-apprentissage des dialogues (au-delà du supervisé)

**Contexte.** L'apprentissage dépendait d'associations enseignées (motif→réponse) ; un fait DIT librement était perdu.
**Décision.** Le moteur mine CHAQUE échange (mêmes extracteurs, gardes anti-bruit inclus) ; chaque connaissance porte sa phrase d'origine littérale (preuve), dédup par fait, rôle source tracé ; fusion au graphe de construction (cache versionné).
**Conséquences.** Le savoir croît par la conversation elle-même ; aucune invention possible (preuve littérale obligatoire).
**Preuve.** H-A1/Auto — un fait dit devient constructible sans paire supervisée (`lib/neural/construction/auto-apprentissage.test.ts`).

## ADR-005 — Énergie adaptive : profils, sortie anticipée, comptes réels

**Contexte.** Évaluer toutes les candidates coûte ; les profils eco/téléphone ne couvraient pas le coût interne de la composition.
**Décision.** Évaluation à deux vagues (clé lexicale bon marché, sans attracteur) ; sortie anticipée sous seuil de confiance 0.20 ; les économies sont COMPTÉES par la façade (`energieEvitees`, `sortieAnticipee`) et rapportées.
**Conséquences.** Compromis énergie/qualité DOCUMENTÉ et mesuré (le tri approximatif ne borne pas strictement l'énergie réelle — c'est déclaré) ; 21,4 % d'évaluations évitées à réussite identique sur le banc.
**Preuve.** H-É1 — 86 % à 75 mult-adds vs 224 (kNN) et 2832 (MLP) ; économies comptées (`scripts/benchmark-energie-gen3.ts`).
