"""Compétence web déterministe de gen3 : échafaudage de pages responsives
(template par règles, SANS LLM ni API) — header/nav, grille de contenu,
formulaire validé par JavaScript, media queries.

Honnêteté assumée : c'est un générateur d'échafaudages paramétrique —
structuré, valide, responsive — PAS une conception créative."""
import hashlib
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
MEDIAS = os.path.join(REPO, "data", "medias")

_TPL = """<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{titre}</title>
<style>
  :root {{ --c1: {c1}; --c2: {c2}; }}
  * {{ box-sizing: border-box; margin: 0; }}
  body {{ font-family: system-ui, sans-serif; color: #1c2430; }}
  header {{ background: var(--c1); color: #fff; padding: 1rem; display: flex;
           justify-content: space-between; align-items: center; flex-wrap: wrap; }}
  nav a {{ color: #fff; margin-left: 1rem; text-decoration: none; }}
  nav a:hover {{ text-decoration: underline; }}
  main {{ max-width: 1000px; margin: 0 auto; padding: 1rem; }}
  h1 {{ color: var(--c2); margin: .5rem 0; }}
  .grille {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
            gap: 1rem; margin: 1rem 0; }}
  figure {{ background: #f4f6f8; border-radius: 8px; padding: .6rem; }}
  figure img {{ max-width: 100%; height: auto; border-radius: 4px; }}
  form {{ display: grid; gap: .6rem; max-width: 420px; background: #f4f6f8;
         padding: 1rem; border-radius: 8px; }}
  input, textarea {{ padding: .5rem; border: 1px solid #ccd; border-radius: 4px;
                    width: 100%; }}
  button {{ background: var(--c2); color: #fff; border: 0; padding: .6rem;
           border-radius: 4px; cursor: pointer; }}
  footer {{ text-align: center; padding: 1rem; color: #667; font-size: .85rem; }}
  @media (max-width: 640px) {{
    header {{ flex-direction: column; gap: .5rem; }}
    .grille {{ grid-template-columns: 1fr 1fr; }}
  }}
</style>
</head>
<body>
<header>
  <strong>{titre}</strong>
  <nav><a href="#galerie">Galerie</a><a href="#contact">Contact</a></nav>
</header>
<main>
  <h1 id="galerie">{titre}</h1>
  <div class="grille">
{items}
  </div>
  <h2 id="contact">Contact</h2>
  <form id="formulaire" onsubmit="return valider(this);">
    <input name="nom" placeholder="Votre nom" required>
    <input name="email" type="email" placeholder="Votre e-mail" required>
    <textarea name="message" rows="4" placeholder="Votre message" required></textarea>
    <button type="submit">Envoyer</button>
    <p id="erreur" style="color:#c00"></p>
  </form>
</main>
<footer>Page générée par gen3 — échafaudage déterministe</footer>
<script>
function valider(f) {{
  var msg = "";
  if (!f.nom.value.trim()) msg = "Nom requis.";
  else if (!f.email.value.includes("@")) msg = "E-mail invalide.";
  else if (f.message.value.trim().length < 5) msg = "Message trop court.";
  document.getElementById("erreur").textContent = msg;
  return msg === "";
}}
</script>
</body>
</html>
"""


def generer_page_web(titre="Ma galerie", n_items=6, chemin=None):
    """Génère une page complète (HTML/CSS/JS responsive) — déterministe."""
    n_items = max(2, min(int(n_items), 12))
    h = hashlib.sha1(str(titre).encode()).hexdigest()
    c1 = "#" + h[0:6]
    c2 = "#" + h[6:12]
    items = []
    for i in range(n_items):
        teinte = h[(i % 16) * 2:(i % 16) * 2 + 2]
        items.append(f'    <figure><div style="aspect-ratio:4/3;background:'
                     f'#{teinte}{h[10:12]};border-radius:4px"></div>'
                     f'<figcaption>Élément {i + 1}</figcaption></figure>')
    page = _TPL.format(titre=titre, c1=c1, c2=c2,
                       items="\n".join(items))
    os.makedirs(MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(
        MEDIAS, "page_" + re.sub(r"[^a-z0-9]+", "-", str(titre).lower())[:30]
        + ".html")
    with open(chemin, "w", encoding="utf-8") as f:
        f.write(page)
    elements = [e for e in ("doctype", "<html", "<header", "<nav", "grid",
                            "<form", "<script", "@media", "<figure")
                if e.lower() in page.lower()]
    return {"resultat": f"page web responsive → {chemin}", "chemin": chemin,
            "elements": elements, "octets": len(page),
            "avoue": "échafaudage déterministe (template paramétrique), "
                     "PAS une conception créative"}


_RE_Q = re.compile(r"[«\"'](.+?)[»\"']")
_RE_N = re.compile(r"\d+")


def _r_web(query):
    if not re.search(r"site|page\s+(web|internet)|\bhtml\b|galerie", query.lower()):
        return None
    titre = _RE_Q.search(query).group(1) if _RE_Q.search(query) \
        else " ".join(query.split())[:40]
    n = _RE_N.findall(query)
    return {"titre": titre,
            "n_items": int(n[0]) if n and 2 <= int(n[0]) <= 12 else 6}


SKILLS_WEB = [
    {"id": "page_web", "matcher": _r_web,
     "run": lambda p: generer_page_web(p["titre"], p["n_items"])},
]
