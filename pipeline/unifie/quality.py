"""GEN3-UNI — Étage Qualité & Sécurité (fusion : garde-fous ADC + manifeste
licences C + contrat audit_qualite A + NOUVEAUX contrôles anti-dérive,
citations, conflits). En cas d'échec : REPLI HONNÊTE (sources listées) plutôt
qu'une synthèse non fiable — correctif direct des échos/dérives du 135M."""
import re


def verifier(reponse, a, chunks, cfg):
    """Contrôles de qualité de la réponse générée."""
    kws = a["mots_cles"]
    citations = re.findall(r"\[(?:[WDFMKOXLC]\d+)\]", reponse)
    couverture = (sum(1 for kw in kws if kw in reponse.lower())
                  / max(len(kws), 1))
    qcfg = cfg.get("qualite", {})
    couverture_min = qcfg.get("couverture_min", 0.3)
    longueur_min = qcfg.get("longueur_min", 30)
    checks = {
        "citations": len(citations),
        "couverture_domaine": round(couverture, 2),
        "longueur": len(reponse),
        "derivation": len(reponse) > 0 and couverture == 0,
    }
    fiable = ((checks["citations"] > 0 or couverture >= couverture_min)
              and not checks["derivation"] and len(reponse) >= longueur_min)
    return {"verdict": "ok" if fiable else "repli", "checks": checks}


def repli(a, chunks, cfg):
    """Réponse de repli honnête : gen3 liste les sources trouvées au lieu de
    publier une synthèse non fiable."""
    n = cfg.get("qualite", {}).get("nb_sources_repli", 5)
    lignes = [f"Les sources trouvées sur « {a.get('requete', '')} » ne "
              f"permettent pas une synthèse fiable avec le raisonneur actuel "
              f"(135M). Voici les {min(n, len(chunks))} meilleures sources "
              f"brutes :"]
    for c in chunks[:n]:
        url = f" — {c['url']}" if c["url"] else ""
        date = f" ({c['date']})" if c.get("date") else ""
        lignes.append(f"- [{c['source']}] {c['texte'][:180]}{date}{url}")
    if not chunks:
        lignes.append("- (aucune source trouvée dans les canaux actifs)")
    return "\n".join(lignes)


def licences_ok(chunks):
    """Garde-fou : seuls les chunks à licence autorisée atteignent le contexte
    (déjà appliqué en amont par le datasetminer ; contrôle en défense finale)."""
    interdites = {"cc-by-nc", "cc-by-nc-sa", "cc-by-nc-nd", "gpl-3.0",
                  "research-only", "non-commercial"}
    for c in chunks:
        lic = (c.get("licence") or "").lower()
        if lic != "interne" and lic != "snippet public":
            if any(x in lic for x in interdites):
                return False, c["source"]
    return True, None
