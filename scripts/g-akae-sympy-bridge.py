#!/usr/bin/env python3
"""G-AKAE — pont SymPy (Module 6).

Reçoit UNE commande JSON sur stdin, répond UNE réponse JSON sur stdout.
Exécution : python3 -I <ce_fichier>  (isolé : ni cwd ni env dans sys.path).

Commandes :
  {"op":"verifier_identite","expr_gauche":"(x+1)**2","expr_droite":"x**2+2*x+1","variable":"x"}
  {"op":"simplifier","expr":"sin(x)**2+cos(x)**2"}
  {"op":"resoudre","equation":"x**2-4","variable":"x"}
  {"op":"contre_exemple","expr_gauche":"n**2+n+41","predicat":"est_premier"," borne_max":1000}
  {"op":"deriver","expr":"x**3","variable":"x"}
"""
import json
import sys


def reponse(ok: bool, **kw) -> None:
    print(json.dumps({"ok": ok, **kw}))
    sys.stdout.flush()


def main() -> None:
    try:
        import sympy as sp
    except ImportError:
        reponse(False, erreur="sympy indisponible")
        return
    try:
        cmd = json.loads(sys.stdin.read())
        op = cmd.get("op", "")

        if op == "verifier_identite":
            var = sp.Symbol(cmd.get("variable", "x"))
            gauche = sp.sympify(cmd["expr_gauche"], locals={cmd.get("variable", "x"): var})
            droite = sp.sympify(cmd["expr_droite"], locals={cmd.get("variable", "x"): var})
            diff = sp.simplify(gauche - droite)
            identique = diff == 0
            reponse(True, identique=identique, difference=str(diff), niveau="demo_formelle" if identique else "conjecture")

        elif op == "simplifier":
            expr = sp.sympify(cmd["expr"])
            simplifiee = sp.simplify(expr)
            reponse(True, original=str(expr), simplifiee=str(simplifiee), identique=sp.simplify(expr - simplifiee) == 0)

        elif op == "resoudre":
            var = sp.Symbol(cmd.get("variable", "x"))
            eq = sp.sympify(cmd["equation"], locals={cmd.get("variable", "x"): var})
            solutions = sp.solve(eq, var)
            reponse(True, solutions=[str(s) for s in solutions])

        elif op == "deriver":
            var = sp.Symbol(cmd.get("variable", "x"))
            expr = sp.sympify(cmd["expr"], locals={cmd.get("variable", "x"): var})
            reponse(True, derivee=str(sp.diff(expr, var)))

        elif op == "contre_exemple":
            # Cherche le premier n violant le prédicat sur expr_gauche.
            borne = int(cmd.get("borne_max", 1000))
            n = sp.Symbol("n", integer=True)
            gauche = sp.sympify(cmd["expr_gauche"], locals={"n": n})
            predicat = cmd.get("predicat", "est_premier")
            trouve = None
            for k in range(0, borne):
                val = gauche.subs(n, k)
                if predicat == "est_premier" and not sp.isprime(int(val)):
                    trouve = {"n": k, "valeur": int(val)}
                    break
                if predicat == "positif" and int(val) <= 0:
                    trouve = {"n": k, "valeur": int(val)}
                    break
            reponse(True, contre_exemple=trouve, borne=borne)

        elif op == "verifier_conjecture_numerique":
            # Vérifie une égalité f(n)==g(n) pour n dans [0, borne).
            # Fonctions d'aide enregistrées pour rester parsable par sympify
            # (les générateurs Python ne le sont pas).
            borne = int(cmd.get("borne_max", 200))
            n = sp.Symbol("n", integer=True)
            def somme_entiers(m): return m * (m + 1) // 2
            def somme_impairs(m): return (m + 1) ** 2  # 1+3+…+(2m+1) = (m+1)²
            def factoriel(m): return sp.factorial(m)
            locaux = {"n": n, "somme_entiers": somme_entiers, "somme_impairs": somme_impairs, "factoriel": factoriel}
            gauche = sp.sympify(cmd["expr_gauche"], locals=locaux)
            droite = sp.sympify(cmd["expr_droite"], locals=locaux)
            echecs = []
            for k in range(0, borne):
                if int(gauche.subs(n, k)) != int(droite.subs(n, k)):
                    echecs.append(k)
                    break
            reponse(True, verifie_jusqua=borne if not echecs else echecs[0], echec=echecs[0] if echecs else None)

        else:
            reponse(False, erreur=f"op inconnue : {op}")
    except Exception as exc:  # honnêteté : toute erreur est renvoyée, jamais masquée
        reponse(False, erreur=f"{type(exc).__name__}: {exc}")


if __name__ == "__main__":
    main()
