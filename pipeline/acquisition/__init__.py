"""Acquisition de connaissances et de compétences à la requête — 100 % local,
zéro API de modèle d'IA externe.

Modules :
  noai_guard     garde-fou : aucun module/domaine d'API IA n'est importé/callé
  gap_detector   détection de lacune AVANT génération (BM25/couverture/règles)
  router         plan déterministe de sources et de compétences
  local_docs     indexation incrémentale des fichiers locaux (TXT/MD/JSON/
                 JSONL/CSV/PDF/SQLite)
  external_fetch sources externes NON-IA (Wikipedia REST, DuckDuckGo HTML, RSS,
                 REST JSON) avec repli hors-ligne propre
  skills         outils déterministes (calcul sûr, conversions, dates, stats)
                 + registre média (gif/image/audio) + créatifs (graphe,
                 tableau) + avancés (affiche, rendu3d, gif_ameliore via
                 tools_avances) + web (page_web)
  synthesize     extraction de phrases clés + citations + aveu d'incertitude
  store          cache contrôlé (dédup sha1, TTL, score, purge, révocation)
  engine         orchestration : enrichit les chunks du KnowledgeBus

Contrat avec GEN3-UNI : engine.enrichir(query, intention, chunks_locaux,
online=...) -> chunks additionnels (mêmes clés que ceux du bus) + comptes.
Le paquet n'utilise QUE la bibliothèque standard (+ pypdf optionnel pour les
PDF). Le modèle gen3 (SmolLM2 local via transformers) reste le générateur ;
aucun appel de génération/embedding distant n'existe dans ce paquet."""
