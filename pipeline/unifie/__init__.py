"""GEN3-UNI — Architecture unifiée de gen3 (fusion A produit + B plateforme +
C gen3ia entraînement + D ADC). Voir docs/architecture_unifiee.md :
audit n°2, cartographie des 4 architectures, garanties de non-régression.

Modules du cycle 7 : react.py (boucle ReAct DÉTERMINISTE à 2 niveaux :
planification par règles, exécution outillée + vérification indépendante
avec contre-épreuve arithmétique, révisions, échecs assumés) et session.py
(SessionReact : mémoire conversationnelle multi-tours, résumé progressif
déterministe injecté au contexte du bus). Les deux sont branchés dans
orchestrator.repondre — le mode ReAct ne se déclenche que si ≥ 2 étapes sont
détectées (chemin court et latence sinon préservés)."""
