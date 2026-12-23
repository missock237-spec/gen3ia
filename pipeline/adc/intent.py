"""ADC 1/6 — Analyse d'intention : langue, domaine, mots-clés, requêtes expansées.

Purement déterministe (aucun appel modèle) : rapide et répétable. Le domaine
est détecté par une taxonomie de 12 domaines pondérés (fr/en)."""
import re

STOP = set(("le la les un une des de du au aux et ou mais donc or ni car que qui "
            "quoi dont où à a en sur avec pour par est sont être avoir ce cet cette "
            "ces son sa ses leur leurs mon ma mes ton ta tes notre nos votre vos "
            "the of and or for to with is are be by from this that it as at on in "
            "what which how why when who").split())

DOMAINS = {
    "tech_ia": ("intelligence artificielle ia llm gpt transformer deep learning "
                "machine learning apprentissage automatique réseau neurones model "
                "modèle dataset données inference embedding agent rag").split(),
    "energie": ("batterie batteries sodium lithium solaire énergie renouvelable "
                "électrique électricité nucléaire eolien hydrogène réseau mwh gw "
                "energy battery solar nuclear grid").split(),
    "sante": ("santé maladie médicament traitement vaccin patient hôpital clinique "
              "symptome diagnostic santé mentale health disease drug clinical").split(),
    "finance": ("bourse action actions investissement finance banque taux inflation "
                "crypto bitcoin marché obligataire portefeuille dividend stocks market").split(),
    "juridique": ("loi droit légal juridique contrat rgpd règlement avocat tribunal "
                  "conformité licence brevet law legal regulation compliance").split(),
    "education": ("cours formation étudiant école université apprentissage scolaire "
                  "examen pedagogie cours en ligne education school student course").split(),
    "agriculture": ("agriculture culture semence sol récolte irrigation élevage "
                    "ferme pesticide rendement agriculture crop farming soil harvest").split(),
    "sport": ("sport football basket tennis équipe match championnat joueur entraînement "
              "olympique football soccer team match league").split(),
    "voyage": ("voyage vol hôtel tourisme destination visa billet circuit plage "
              "travel flight hotel tourism destination visa trip").split(),
    "ecommerce": ("ecommerce vente en ligne boutique panier conversion client logistique "
                  "marketplace stock e-commerce retail shop cart conversion").split(),
    "jeux": ("jeu jeux vidéo gaming console joueur steam ps5 xbox e-sport esport "
             "game games gaming console player").split(),
    "environnement": ("climat co2 carbone pollution biodiversité recyclage déchets "
                      "écologie réchauffement emission climate carbon pollution "
                      "biodiversity waste").split(),
}

# Requête de recherche de datasets par domaine (mots-clés anglais : la
# recherche du Hub HF ne stemme pas le français)
HF_QUERIES = {
    "tech_ia": "machine learning dataset",
    "energie": "battery energy storage dataset",
    "sante": "health clinical dataset",
    "finance": "financial market dataset",
    "juridique": "legal regulation dataset",
    "education": "education learning dataset",
    "agriculture": "agriculture crop dataset",
    "sport": "sports match dataset",
    "voyage": "travel tourism dataset",
    "ecommerce": "ecommerce retail dataset",
    "jeux": "video games dataset",
    "environnement": "climate carbon emissions dataset",
}

INTENTS = {
    "actualite": ("dernière dernières récent récente 2025 2026 actualité actualités "
                  "news latest recent tendance évolue nouveauté breakthrough").split(),
    "definition": ("qu est ce que qu est-ce définition signifie veux dire meaning "
                   "what is define definition").split(),
    "comparaison": ("comparer comparaison versus vs différence mieux que avantage "
                    "inconvénient compare difference pros cons").split(),
    "comment": ("comment faire étapes tuto tutoriel procédure méthode guide how to steps").split(),
}

_WORDS = re.compile(r"[a-zà-ÿ0-9]{3,}")


def keywords(query, k=8):
    words = _WORDS.findall(query.lower())
    words = [w for w in words if w not in STOP]
    uniq = sorted(set(words), key=words.count, reverse=True)
    return uniq[:k]


def analyze(query):
    q = query.lower()
    lang = "fr" if (re.search(r"\b(le|la|les|des|une|est|dans|pour|avec|sur|qui|quoi|comment)\b", q)
                    or re.search(r"[éèêàçùô]", q)) else "en"
    scores = {d: sum(2 for kw in kws if kw in q) for d, kws in DOMAINS.items()}
    scores = {d: s for d, s in scores.items() if s > 0}
    domaine = max(scores, key=scores.get) if scores else "general"
    intents = sorted((i for i, kws in INTENTS.items() if any(kw in q for kw in kws)),
                     key=lambda i: -sum(1 for kw in INTENTS[i] if kw in q))
    kws = keywords(query)
    if lang == "fr":
        exp1 = " ".join(kws[:5])
        exp2 = f"{domaine.split('_')[0]} {' '.join(kws[:3])} dernières avancées 2026"
    else:
        exp1 = " ".join(kws[:5])
        exp2 = f"{domaine.split('_')[0]} {' '.join(kws[:3])} latest advances 2026"
    return {
        "langue": lang,
        "domaine": domaine,
        "scores_domaine": scores,
        "intentions": intents or ["information"],
        "mots_cles": kws,
        "requetes_expandues": [exp1, exp2],
    }


if __name__ == "__main__":
    import json, sys
    print(json.dumps(analyze(" ".join(sys.argv[1:])), ensure_ascii=False, indent=2))
