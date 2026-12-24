#!/usr/bin/env python3
"""Vérification bout-en-bout : les données ingestées (data/knowledge/) sont
trouvables par gen3 SANS réseau, via le canal docs_locaux de l'acquisition."""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

from pipeline.acquisition import engine, local_docs
from pipeline.acquisition import gap_detector, router
from pipeline.adc import intent

cfg = engine.charger_cfg()
stats = local_docs.indexer(cfg["docs_locaux"])
print(f"index local : {stats['chunks']} chunks, {stats['indexes']} docs "
      f"indexés ({stats['inchanges']} inchangés)")

tests = [
    "Comment dit-on bonjour en wolof avec des instructions ?",
    "Quel est le rôle de la fonction calling dans Hermes ?",
    "Une caption d'image COCO typique décrit quoi ?",
]
for req in tests:
    a = intent.analyze(req)
    res = engine.enrichir(req, a, [], cfg=cfg, online=False)  # 100 % hors-ligne
    c = res["compteur"]
    hit = [ch["texte"][:80] for ch in res["chunks"] if ch["canal"] == "doc_local"]
    print(f"\n« {req[:55]} » → docs_hits={c['docs_hits']} net={c['net']} "
          f"cache={c['cache_hits']}")
    for h in hit[:2]:
        print(f"   L: {h}...")
    assert c["net"] == 0 and c["docs_hits"] >= 1, req
print("\nVERIFICATION OK : connaissances locales ingestées trouvées hors-ligne")
