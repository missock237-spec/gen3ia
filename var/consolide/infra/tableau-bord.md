# Tableau de bord GEN3 — progression

Session : 2026-12-01T20:46:39.091Z
- Ressources : Machine : 2 vCPU, 3.9 Go RAM, 3.4 Go disque, GPU : aucun. Exécutable ici : preparation-donnees-pilote, entrainement-continu-pilote, evaluation-harnais. Les phases GPU (stage1-alignment-8gpu, stage2-pretrain-256gpu) exigent un cluster distant budgété — voir phase1-protocole §3.6.

## Exécutions réelles
- ✅ preparation-donnees-pilote — TERMINEE
- ✅ entrainement-continu-pilote — TERMINEE · gains : snn-intentions-actions 39 %, mlp-connaissances 100 %

## Refus (honnêteté intégrale)
- 🚫 stage1-alignment-8gpu (55 000 $) : RAM insuffisante (3.9 Go < 8 Go) ; GPU requis : aucun GPU détecté sur cette machine ; exige un cluster GPU distant (640 Go VRAM) — coût estimé 55 000 $, validation budgétaire requise
- 🚫 stage2-pretrain-256gpu (1 350 000 $) : RAM insuffisante (3.9 Go < 8 Go) ; GPU requis : aucun GPU détecté sur cette machine ; exige un cluster GPU distant (20480 Go VRAM) — coût estimé 1 350 000 $, validation budgétaire requise

## Évaluation
- TERMINEE · === session-2026-12-01-20-46-40 — réussite globale 91.8 % (45/49) — 7.8 s ===

## Checkpoints
- `var/maintenance/preuve-boucle.json` — sha256:f0e2736e4d9674ef