"""Routeur déterministe de sources et de compétences.

À partir du verdict du détecteur de lacune et de la config, produit un PLAN
ordonné d'actions (aucun modèle, aucune probabilité — uniquement des règles) :

  ["competences", "docs_locaux", "ext:wikipedia", "ext:duckduckgo",
   "ext:rss", "ext:rest"]

Règles :
  - compétences TOUJOURS en premier si l'intention correspond (local, exact,
    gratuit) ;
  - docs_locaux indexés si la lacune n'est pas couverte ;
  - sources externes UNIQUEMENT si (en ligne) ET (réseau activé) ET (lacune
    OU besoin de fraîcheur), dans l'ordre de la whitelist de la config.
"""
def planifier(a, gap, cfg, online=True):
    plan = []
    if cfg.get("competences", {}).get("active", True) and gap["besoin_outil"]:
        plan.append("competences")
    if cfg.get("docs_locaux", {}).get("active", True) and gap["lacune"]:
        plan.append("docs_locaux")
    reseau = cfg.get("reseau", {})
    besoin_ext = gap["lacune"] and online and reseau.get("active", True)
    if besoin_ext:
        for src in reseau.get("sources_autorisees", []):
            plan.append(f"ext:{src}")
    return plan
