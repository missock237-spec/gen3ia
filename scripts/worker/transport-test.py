#!/usr/bin/env python3
"""Transport de TEST local pour valider le chemin complet du pipeline
(daemon → JSONL → worker neuronal) sans dépendre des rate-limits externes.
Sert 3 pages HTML FR de contenu scientifique simple. Arrêt automatique."""
import http.server, threading, time, sys

PAGES = {
"/neurones": """<html><body><div id="mw-content-text"><h1>Les neurones artificiels</h1>
<p>Le neurone artificiel reçoit des signaux d'entrée, les pondère par des poids synaptiques, puis applique une fonction d'activation. La plasticité synaptique modifie les poids pendant l'apprentissage supervisé. Le réseau résonant de GEN3 route les énergies vers des pools de sortie selon l'intention détectée. Cette vidéo montre l'apprentissage visuel d'une image, le rendu d'un clip et le montage d'un storyboard.</p>
<p>La mémoire hippocampique conserve le contexte à court terme. La consolidation transfère les connaissances utiles vers l'état persistant du cerveau. Un checkpoint versionné protège contre l'oubli catastrophique.</p></div></body></html>""",
"/apprentissage": """<html><body><div id="mw-content-text"><h1>Apprentissage automatique</h1>
<p>L'apprentissage supervisé ajuste les paramètres du modèle à partir d'exemples étiquetés. La rédaction d'un document scientifique exige une recherche rigoureuse et une sonde de validation indépendante. Le développement web et la cybersécurité partagent des fondations algorithmiques communes. L'analyse de données statistiques révèle les tendances d'un marché de vente. Le conseil commercial s'appuie sur la compréhension du client et de la santé médicale des finances.</p>
<p>La construction de machines intelligentes combine recherche scientifique et multimodal : image, son, vidéo, texte. Le hacker éthique teste la robustesse des systèmes avant le déploiement.</p></div></body></html>""",
"/memoire": """<html><body><div id="mw-content-text"><h1>Mémoire et consolidation</h1>
<p>La mémoire de travail maintient les informations actives. La mémoire sémantique stocke les connaissances générales consolidées. L'indexation vectorielle permet la récupération contextuelle rapide. La génération d'images et le rendu vidéo s'appuient sur l'état appris du cerveau neuronal. La voix et l'ambiance sonore complètent la perception multimodale du monde.</p>
<p>Un storyboard de film guide le montage du rendu final. La test de robustesse vérifie la rétention après entraînement continu, cycle après cycle, sans régression mesurée.</p></div></body></html>"""}

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        page = PAGES.get(self.path)
        if page:
            corps = page.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, *a): pass

srv = http.server.HTTPServer(("127.0.0.1", 8734), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
print("transport de test prêt sur 127.0.0.1:8734", flush=True)
time.sleep(90)
