"""GEN3-UNI — Session conversationnelle multi-tours (cycle 7).

SessionReact conserve un historique de messages et applique un RÉSUMÉ
PROGRESSIF 100 % déterministe : le dernier échange reste complet, les tours
anciens sont compressés en un résumé factuel extrait DIRECTEMENT des dicts
résultats (outils appelés, résultats clés, fichiers produits — aucune
reformulation par modèle). Ce résumé est injecté au contexte du bus du tour
suivant sous forme de chunk (canal « session »), et les valeurs produites
alimentent la résolution anaphorique (« les valeurs précédentes »).

API : traiter(demande) → réponse (utilise la boucle ReAct de react.py si
≥ 2 étapes détectées, sinon le chemin court orchestrator/acquisition).
Aucune API d'IA distante : le LLM local 135M reste routeur/compositeur du
chemin court ; s'il est indisponible, la voie déterministe seule est assumée
et signalée dans le mode du tour."""
import os
import time

from pipeline.unifie import bus as bus_mod
from pipeline.unifie import react as react_mod


class SessionReact:
    """Mémoire conversationnelle multi-tours de gen3 (historique + résumé
    progressif déterministe + injection au contexte du bus)."""

    def __init__(self, cfg=None, online=False):
        self.cfg = cfg or bus_mod.load_config()
        self.online = online
        self.historique = []   # messages bruts [{tour, role, texte}]
        self.echanges = []     # échanges structurés [{tour, demande, reponse,
        #                          resultat}] — source du résumé factuel
        self.tour = 0
        self.dernier_resultat = None

    # ---- résumé progressif (extraction déterministe des dicts résultats) ----
    @staticmethod
    def _collecte(noeud, listes, scalaires, fichiers, outils):
        """Parcourt récursivement un dict/liste résultat : valeurs numériques
        (« valeurs »), résultats scalaires (« resultat » numérique), chemins
        de fichiers produits, identifiants d'outils."""
        if isinstance(noeud, list):
            for el in noeud:
                SessionReact._collecte(el, listes, scalaires, fichiers,
                                       outils)
            return
        if not isinstance(noeud, dict):
            return
        vals = noeud.get("valeurs")
        if isinstance(vals, list) and vals:
            try:
                listes.append([float(v) for v in vals])
            except (TypeError, ValueError):
                pass
        res = noeud.get("resultat")
        if isinstance(res, (int, float)):
            scalaires.append(float(res))
        elif isinstance(res, str):
            try:
                scalaires.append(float(res.replace(",", ".")))
            except ValueError:
                pass
        chemin = noeud.get("chemin")
        if isinstance(chemin, str) and chemin and os.path.exists(chemin):
            fichiers.append(chemin)
        if noeud.get("id"):
            outils.append(str(noeud["id"]))
        for v in noeud.values():
            if isinstance(v, (dict, list)):
                SessionReact._collecte(v, listes, scalaires, fichiers, outils)

    @staticmethod
    def _faits(resultat):
        """Ligne factuelle d'un échange (résumé d'un tour ancien) : outils,
        verdicts, résultats clés ET valeurs en jeu (citées explicitement)."""
        if not isinstance(resultat, dict):
            return "réponse simple"

        def valeurs_en_jou(liste_outils):
            vals = []
            for o in liste_outils or []:
                if isinstance(o.get("valeurs"), list) and o.get("valeurs"):
                    vals.append(f"{o.get('id')}: " + ", ".join(
                        react_mod._fmt_v(v) for v in o["valeurs"]))
            return (" — valeurs en jeu : " + " ; ".join(vals)) if vals else ""

        if resultat.get("mode") == "react":
            parties = []
            for e in resultat.get("react", {}).get("etapes", []):
                ligne = f"{e['type']}={e['verdict']}"
                noyau = e.get("resultat", "")[:60]
                if noyau:
                    ligne += f" ({noyau})"
                parties.append(ligne)
            out = "plan ReAct (" + " ; ".join(parties) + ")"
            out += valeurs_en_jou(resultat.get("react", {}).get("outils"))
            return out
        outils = resultat.get("outils") or []
        if outils:
            parties = []
            for o in outils[:4]:
                parties.append(f"{o.get('id')}: "
                               f"{str(o.get('resultat', ''))[:70]}")
            out = "outils appelés — " + " ; ".join(parties)
            out += valeurs_en_jou(outils)
            return out
        return "réponse directe sans outil"

    def resume_progressif(self):
        """Compression déterministe : le DERNIER échange reste complet, les
        tours précédents sont résumés factuellement (outils appelés, résultats
        clés, fichiers produits) par extraction directe des dicts résultats.
        Retourne {resume, dernier, valeurs_liste, valeurs_scalaires, fichiers,
        outils} — injecté au contexte du bus pour le tour suivant."""
        if not self.echanges:
            return {"resume": "", "dernier": None, "valeurs_liste": [],
                    "valeurs_scalaires": [], "fichiers": [], "outils": []}
        anciens, dernier = self.echanges[:-1], self.echanges[-1]
        lignes = [f"Tour {e['tour']} (« {e['demande'][:70]} ») : "
                  f"{self._faits(e['resultat'])}" for e in anciens]
        listes, scalaires, fichiers, outils = [], [], [], []
        for e in self.echanges:
            self._collecte(e["resultat"], listes, scalaires, fichiers, outils)
        # la liste de valeurs la plus récente sert à l'anaphore ; les
        # scalaires (calculs, conversions) restent traçables dans le résumé
        valeurs_liste = listes[-1] if listes else []
        return {"resume": "\n".join(lignes), "dernier": dict(dernier),
                "valeurs_liste": valeurs_liste,
                "valeurs_scalaires": list(dict.fromkeys(scalaires)),
                "fichiers": fichiers, "outils": outils}

    @staticmethod
    def _chunk_session(resume, tour):
        """Chunk canal « session » injecté au contexte du bus (résumé factuel
        des tours anciens + dernier échange complet)."""
        if not (resume.get("resume") or resume.get("dernier")):
            return None
        parties = []
        if resume.get("resume"):
            parties.append("RÉSUMÉ FACTUEL DES TOURS PRÉCÉDENTS "
                           "(déterministe) :\n" + resume["resume"])
        d = resume.get("dernier")
        if d:
            parties.append(f"DERNIER ÉCHANGE (tour {d['tour']}, complet) :\n"
                           f"Utilisateur : {d['demande']}\n"
                           f"gen3 : {str(d['reponse'])[:400]}")
        texte = "\n\n".join(parties)[:1500]
        return {"texte": texte, "canal": "session", "priorite": 5,
                "source": f"J{tour}", "url": "", "licence": "interne",
                "date": "", "type": "session", "couverture": 1.0}

    # ---- voies de traitement -----------------------------------------------------
    def _voie_simple(self, demande, resume):
        """Chemin court (plan < 2 étapes) : orchestrateur complet si le
        moteur 135M est disponible (résumé de session injecté au contexte du
        bus), sinon voie déterministe seule (mode dégradé assumé)."""
        chunk = self._chunk_session(resume, self.tour)
        chunks_session = [chunk] if chunk else []
        try:
            from pipeline.unifie import orchestrator
            r = orchestrator.repondre(demande, online=self.online, cfg=self.cfg,
                                      chunks_session=chunks_session)
            acq = r.get("acquisition") or {}
            outils = acq.get("outils", []) if isinstance(acq, dict) else []
            fichiers = [o["chemin"] for o in outils if o.get("chemin")]
            return {"mode": "complet", "reponse": r["reponse"],
                    "chunks": r["chunks"], "outils": outils,
                    "fichiers": fichiers}
        except Exception as e:
            from pipeline.adc import intent
            from pipeline.acquisition import engine as acq_engine
            a = intent.analyze(demande)
            a["requete"] = demande
            acq = acq_engine.enrichir(demande, a, chunks_session,
                                      online=self.online)
            fichiers = [o["chemin"] for o in acq["outils"] if o.get("chemin")]
            return {"mode": "determine",
                    "reponse": acq["synthese"], "chunks": acq["chunks"],
                    "outils": acq["outils"], "fichiers": fichiers,
                    "motif_degrade": type(e).__name__}

    def traiter(self, demande):
        """Traite un tour de session : plan ReAct si ≥ 2 étapes détectées,
        sinon chemin court. Retourne la réponse (str) ; le détail du tour est
        dans self.dernier_resultat. Le résumé progressif des tours précédents
        est injecté au contexte (bus + résolution anaphorique)."""
        t0 = time.time()
        self.tour += 1
        self.historique.append({"tour": self.tour, "role": "utilisateur",
                                "texte": demande})
        resume = self.resume_progressif()
        demande_eff = react_mod.resoudre_anaphore(
            demande, resume.get("valeurs_liste") or [])
        plan = react_mod.planifier(demande_eff, contexte=resume)
        seuil = int(self.cfg.get("react", {}).get("seuil_etapes", 2))
        if len(plan) >= seuil:
            res = react_mod.executer_plan(plan, {"cfg": self.cfg,
                                                 "online": self.online,
                                                 "valeurs": resume.get(
                                                     "valeurs_liste") or []})
            reponse = react_mod.synthese(res)
            self.dernier_resultat = {"mode": "react", "tour": self.tour,
                                     "plan": plan, "react": res,
                                     "chunks": res["chunks"],
                                     "outils": res["outils"],
                                     "fichiers": res["fichiers"],
                                     "duree_s": round(time.time() - t0, 2)}
        else:
            r = self._voie_simple(demande_eff, resume)
            reponse = r["reponse"]
            self.dernier_resultat = {"mode": r["mode"], "tour": self.tour,
                                     "plan": [], "chunks": r["chunks"],
                                     "outils": r["outils"],
                                     "fichiers": r["fichiers"],
                                     "duree_s": round(time.time() - t0, 2)}
            if r.get("motif_degrade"):
                self.dernier_resultat["motif_degrade"] = r["motif_degrade"]
        self.echanges.append({"tour": self.tour, "demande": demande,
                              "reponse": reponse,
                              "resultat": self.dernier_resultat})
        self.historique.append({"tour": self.tour, "role": "assistant",
                                "texte": reponse})
        return reponse
