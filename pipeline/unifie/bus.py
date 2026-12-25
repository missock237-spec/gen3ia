"""GEN3-UNI — KnowledgeBus : UNE interface pour toutes les sources de
connaissances de gen3 (fusion des canaux A + C + D).

Canaux (priorité décroissante en cas de conflit) :
  fait       5  règles acquises par la boucle mémoire (ADC, conservée)
  web        4  temps réel (ADC websearch)
  dataset    3  échantillons de jeux licenciés (ADC datasetminer)
  acquis     2  mémoire acquise des requêtes précédentes (ADC acquired.jsonl)
  kb_produit 2  KB SQLite FTS5 de l'architecture produit (adaptateur, inactif
                sans base fournie)
  memoire    1  mémoire dormante = corpus entraîné c1 (ADC memory/BM25)

Composition sans réécriture : le bus appelle les modules ADC existants."""
import os
import re

from pipeline.adc import datasetminer, intent, memory, websearch
from pipeline.unifie import kb_adapter

HERE = os.path.dirname(os.path.abspath(__file__))
_NUM = re.compile(r"\d[\d\s.,]*\s?(?:%|Go|Mo|To|GW|MW|MWh|TWh|kWh|\$|€)")


def load_config(path=None):
    import json
    path = path or os.path.join(HERE, "config_unifie.json")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


class KnowledgeBus:
    def __init__(self, cfg):
        self.cfg = cfg
        self._index = None
        self._docs = None

    # ---- canaux locaux -------------------------------------------------
    def _locaux(self, a):
        if self._index is None:
            self._index, self._docs = memory.build_index(
                max_docs=self.cfg["budgets"]["max_docs_index"])
        idx, docs = self._index, self._docs
        hits = idx.search(" ".join(a["mots_cles"]) or a.get("requete", ""),
                          k=self.cfg["budgets"]["bm25_k"])
        chunks = []
        for i, fa in enumerate(memory.search_facts(a["mots_cles"]), 1):
            chunks.append({"texte": f"RÈGLE/FAIT: {fa['fait']} (acquis le "
                                    f"{fa['date']})",
                           "canal": "fait", "priorite": self.cfg["priorites"]["fait"],
                           "source": f"F{i}", "url": "", "licence": "interne",
                           "date": fa["date"], "type": "fait"})
        for doc_id, _s in hits:
            d = docs[doc_id]
            if d["kind"] == "acquis":
                canal, prio = "acquis", self.cfg["priorites"]["acquis"]
            else:
                canal, prio = "memoire", self.cfg["priorites"]["memoire"]
            chunks.append({"texte": " ".join(d["text"].split())[:420],
                           "canal": canal, "priorite": prio,
                           "source": d["src"], "url": "", "licence": "interne",
                           "date": "", "type": "memoire"})
        kbp = self.cfg.get("kb_produit", {})
        if kbp.get("active"):
            chunks += kb_adapter.search(kbp.get("db_path"),
                                        " ".join(a["mots_cles"]) or a.get("requete", ""),
                                        a["mots_cles"], k=4,
                                        table=kbp.get("table", "connaissances"),
                                        colonnes=tuple(kbp.get("colonnes",
                                                               ["titre", "contenu",
                                                                "source", "date"])))
        return chunks, len(docs) if docs else 0

    # ---- canaux temps réel ---------------------------------------------
    def _web(self, a):
        chunks = []
        for q in a["requetes_expandues"][:2]:
            for i, w in enumerate(websearch.search(q, num=4), 1):
                if not w["extrait"]:
                    continue
                chunks.append({"texte": " ".join(w["extrait"].split())[:420],
                               "canal": "web",
                               "priorite": self.cfg["priorites"]["web"],
                               "source": f"W{i}", "url": w["url"],
                               "licence": "snippet public",
                               "date": w.get("date", ""), "type": "web"})
        return chunks

    def _datasets(self, a):
        mined = datasetminer.mine(a["requetes_expandues"][0],
                                  token=os.environ.get("HF_TOKEN"))
        if len(mined["hf"]) < 2:
            q2 = intent.HF_QUERIES.get(a["domaine"],
                                       " ".join(a["mots_cles"][:3]))
            extra = datasetminer.mine(q2, hf_limit=4, kg_limit=0,
                                      token=os.environ.get("HF_TOKEN"))
            seen = {d["nom"] for d in mined["hf"]}
            mined["hf"] += [d for d in extra["hf"] if d["nom"] not in seen]
        chunks = []
        for i, ds in enumerate(mined["hf"], 1):
            for s in ds.get("echantillon", []):
                chunks.append({"texte": " ".join(s.split())[:420],
                               "canal": "dataset",
                               "priorite": self.cfg["priorites"]["dataset"],
                               "source": f"D{i}: {ds['nom']}", "url": ds["url"],
                               "licence": ds["licence"], "date": "",
                               "type": "dataset"})
        return chunks, mined

    # ---- fusion ---------------------------------------------------------
    @staticmethod
    def _couverture(chunk, kws):
        t = chunk["texte"].lower()
        couverts = [kw for kw in kws if kw in t]
        return len(couverts) / max(len(kws), 1)

    @staticmethod
    def _conflits(chunks):
        """Chiffres divergents + mots-clés communs sur deux chunks du même
        canal temps réel → conflit signalé (traçabilité), pas de suppression."""
        conflits = []
        for i in range(len(chunks)):
            for j in range(i + 1, len(chunks)):
                ci, cj = chunks[i], chunks[j]
                if ci["canal"] != cj["canal"] or ci["canal"] not in ("web", "dataset"):
                    continue
                ti, tj = ci["texte"].lower(), cj["texte"].lower()
                communs = sum(1 for w in set(re.findall(r"[a-zà-ÿ]{4,}", ti))
                              & set(re.findall(r"[a-zà-ÿ]{4,}", tj)))
                ni, nj = _NUM.findall(ti), _NUM.findall(tj)
                if communs >= 2 and ni and nj and set(ni).isdisjoint(set(nj)):
                    conflits.append({"entre": [ci["source"], cj["source"]],
                                     "chiffres": [ni[0], nj[0]]})
        return conflits

    def collecter(self, a, online=True, web=True, datasets=True):
        """Retourne (chunks retenus, stats dict)."""
        stats = {"docs_indexes": 0, "kaggle_exclus": [],
                 "conflits": [], "par_canal": {}}
        chunks, stats["docs_indexes"] = self._locaux(a)
        if online and web:
            chunks += self._web(a)
        if online and datasets:
            ds_chunks, mined = self._datasets(a)
            chunks += ds_chunks
            stats["kaggle_exclus"] = [d["nom"] for d in mined["kaggle"]]
            stats["hf_injectables"] = [{"nom": d["nom"],
                                        "licence": d["licence"]}
                                       for d in mined["hf"]]

        # scoring : couverture des mots-clés puis priorité de canal
        for c in chunks:
            c["couverture"] = round(self._couverture(c, a["mots_cles"]), 2)
        chunks.sort(key=lambda c: (-c["couverture"], -c["priorite"]))

        # déduplication inter-canaux (120 premiers caractères normalisés)
        seen, dedup = set(), []
        for c in chunks:
            key = c["texte"].lower()[:120]
            if key in seen:
                continue
            seen.add(key)
            dedup.append(c)

        # budget de contexte
        budget = self.cfg["budgets"]["context_chars"]
        total, retenus = 0, []
        for c in dedup:
            if total + len(c["texte"]) > budget:
                continue
            retenus.append(c)
            total += len(c["texte"])
        for c in retenus:
            stats["par_canal"][c["canal"]] = stats["par_canal"].get(c["canal"], 0) + 1
        stats["conflits"] = self._conflits(retenus)
        return retenus, stats


def render_block(chunks):
    """Rendu du bloc CONNAISSANCES : labels courts citables ([W1]/[D1]/[F1]/
    [M1]/[K1]), la licence passe en préfixe de ligne — pas dans le label."""
    if not chunks:
        return "(aucune connaissance externe disponible)"
    pref = {"web": "W", "dataset": "D", "fait": "F", "kb_produit": "K",
            "outil": "O", "web_ext": "X", "doc_local": "L", "cache": "C",
            "session": "J"}
    compteurs, lines = {}, []
    for c in chunks:
        p = pref.get(c["canal"], "M")
        compteurs[p] = compteurs.get(p, 0) + 1
        lic = c.get("licence", "")
        pre = f"({lic}) " if lic and lic != "interne" else ""
        lines.append(f"[{p}{compteurs[p]}] {pre}{c['texte']}")
    return "\n".join(lines)
