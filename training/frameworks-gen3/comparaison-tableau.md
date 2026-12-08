| Run | Précision AVANT | APRÈS | Δ (pts) | Multimodal | Raisonnement* | Généralisation (datasets v4) |
|---|---|---|---|---|---|---|
| reference-miroir | 0.0713 | 0.0915 | 2.02 | 0.258 | 0.0 | 0.0955 |
| axolotl | 0.0713 | 0.0915 | 2.02 | 0.258 | 0.0 | 0.0955 |
| autotrain | 0.0713 | 0.0915 | 2.02 | 0.258 | 0.0 | 0.0955 |
| nemo | 0.0713 | 0.0915 | 2.02 | 0.258 | 0.0 | 0.0955 |
| deepspeed | 0.0822 | 0.7457 | 66.35 | — | — | — |

Connaissances DeepSpeed : 432 tokens, consensus argmax↔domaine attendu 66/432 (15 %).
* raisonnement = PROXY (reconnaissance de domaines à protocole) — la couche SNN est un routeur.