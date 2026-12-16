# Politique de branches — Gen3ia

> Adoptée le 2026-12-16 à l'issue de l'audit complet du dépôt (33 branches,
> 8 PR ouvertes). Objectif : ne jamais recréer le schéma constaté par l'audit
> — des travaux réels (jusqu'à 26 683 lignes) laissés glisser de 385 à
> 1 801 commits de retard sur `main`, jusqu'à devenir pratiquement
> infusables. Le détail des constats et du plan d'action figure dans le
> rapport d'audit 2026-12-16.

## 1. Les quatre règles

### R1 — Une branche = un objet
Une branche porte UNE demande de fusion avec UN objet cohérent. Les branches
fourre-tout (fonctionnalité + refactor + correctif) sont interdites : elles
ne peuvent pas être relues ni fusionnées par morceaux.

### R2 — Rebase obligatoire toutes les 2 semaines
Une branche ouverte qui a du retard sur `main` doit être rebasée sous
**14 jours**. Au-delà, elle apparaît dans l'issue hebdomadaire
« 🧹 Vieillissement des branches » (générée par
`scripts/audit-vieillissement-branches.mjs`) et doit être :
- **rebasée sous 7 jours** après signalement, ou
- **archivée** (tag `archive/<branche>` — les commits sont préservés
  définitivement) puis supprimée si le travail est abandonné.

Le mécanisme est en place pour les branches fusionnées : le workflow
`Ménage des branches fusionnées` supprime automatiquement toute branche
dont le tip est déjà dans `main` — fusionner EST supprimer.

### R3 — CI verte avant fusion
Une demande de fusion est fusionnée uniquement si la CI montre la **même
signature que `main` ou mieux** : aucune étape qui passe sur `main` ne doit
échouer sur la branche. Tant que `main` porte un échec préexistant (au
2026-12-16 : l'étape Tests), une branche ne peut être jugée régressive que
par comparaison de signature — et `main` doit être ramenée au vert en
priorité absolue.

Les mises à jour de dépendances majeures (ESLint, TypeScript, Sentry…)
fusionnent **une par une**, espacées, avec la suite complète entre chacune ;
une mise à jour qui casse `install`, `typecheck` ou `build` est rejetée
jusqu'à réparation (cf. audit : ERESOLVE peer, typecheck TS 7).

### R4 — Ordre d'empilement respecté
Les demandes de fusion empilées (base = une autre branche) fusionnent dans
l'ordre du bas vers le haut. Après fusion du bas, la branche du dessus est
rebasée sur `main` — jamais deux fusions empilées dans le désordre.

## 2. Gros travaux : la règle des 500

Tout travail de plus de **500 lignes** ajoutées doit être :
1. poussé tôt et mis en demande de fusion **brouillon** dès le premier
   jalon fonctionnel (la CI tourne dessus — c'est le filet de sécurité) ;
2. rebase hebdomadaire pendant son développement ;
3. fusionné par morceaux dans `main` dès qu'il est relisible — jamais
   « 26 000 lignes d'un coup » (audit : la branche à 1 commit de retard
   était la seule à être sauvable sans douleur).

## 3. Archivage, jamais de perte

Avant de supprimer une branche non fusionnée : **tag d'archive**
`archive/<nom>` poussé sur le tip. Les commits restent récupérables
définitivement. Exemple (2026-12-16) : `arena/01a0d07d-gen3ia`,
`feat/gen3ia-agent-connectors-settings-ads`, `missock237-spec-patch-1/2/3`
→ tags `archive/…`, branches supprimées.

## 4. Les automatisations en place

| Workflow | Rôle | Déclenchement |
|---|---|---|
| `Ménage des branches fusionnées` | supprime les branches déjà fusionnées | push sur main |
| `Audit vieillissement des branches` | issue unique hebdomadaaire des branches qui enfreignent R2 | cron hebdomadaire + manuel |
| `CI` | typecheck · lint · tests · audit · build · budget sur chaque PR | pull_request + push main |
| `CodeQL` / `Secrets (gitleaks)` | SAST + fuites de secrets | chaque PR |
