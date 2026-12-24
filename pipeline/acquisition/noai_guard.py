"""Garde anti-API-IA : garantit qu'aucune API de modèle d'IA externe n'est
importée ni appelée par le mécanisme d'acquisition (ni à l'import, ni au
runtime, ni via une URL de fetch).

Ce qui est AUTORISÉ : transformers/huggingface_hub/peft/torch LOCAUX (le
moteur gen3 charge un modèle sur disque — aucun appel réseau de génération),
et les sources de DOCUMENTS non-IA (Wikipedia REST, DuckDuckGo HTML, RSS,
REST JSON whitelistées).
Ce qui est INTERDIT : toute API d'inférence distante (génération, routage,
reformulation, résumé, embeddings distants)."""
import ast
import os
import sys
from urllib.parse import urlparse

FORBIDDEN_HOSTS = {
    "api.openai.com", "api.anthropic.com", "generativelanguage.googleapis.com",
    "api.mistral.ai", "api.cohere.ai", "api.cohere.com", "api-inference.huggingface.co",
    "router.huggingface.co", "openrouter.ai", "api.deepseek.com", "api.x.ai",
    "dashscope.aliyuncs.com", "api.together.xyz", "api.groq.com",
    "ai71.net", "api.perplexity.ai", "openai.azure.com",
}

# Modules SDK d'API IA : import = violation (même sans appel réseau).
FORBIDDEN_MODULES = {
    "openai", "anthropic", "google.generativeai", "google.genai", "mistralai",
    "cohere", "groq", "openrouter", "litellm", "dashscope", "together",
    "deepseek", "perplexity", "xai", "azure_openai", "huggingface_inference",
}

# Modules locaux de gén3 AUTORISÉS explicitement (modèle sur disque).
ALLOWED_LOCAL_ML = {"torch", "transformers", "peft", "huggingface_hub",
                    "datasets", "bitsandbytes", "sentencepiece", "safetensors"}


def host_of(url):
    try:
        return (urlparse(url).hostname or "").lower()
    except Exception:
        return ""


def assert_url_ok(url):
    """Lève ValueError si l'URL pointe vers une API d'IA interdite."""
    h = host_of(url)
    if h in FORBIDDEN_HOSTS or any(h.endswith("." + d) for d in FORBIDDEN_HOSTS):
        raise ValueError(f"URL interdite (API IA) : {url}")
    return True


def scan_imports(roots):
    """Scan AST de tous les .py sous roots → liste des violations d'import."""
    violations = []
    for root in roots:
        for dirpath, _dirs, files in os.walk(root):
            if "__pycache__" in dirpath:
                continue
            for name in files:
                if not name.endswith(".py"):
                    continue
                path = os.path.join(dirpath, name)
                try:
                    tree = ast.parse(open(path, encoding="utf-8").read())
                except (SyntaxError, OSError):
                    continue
                for node in ast.walk(tree):
                    mods = []
                    if isinstance(node, ast.Import):
                        mods = [a.name for a in node.names]
                    elif isinstance(node, ast.ImportFrom) and node.module:
                        mods = [node.module]
                    for m in mods:
                        base = m.split(".")[0]
                        if m in FORBIDDEN_MODULES or base in FORBIDDEN_MODULES:
                            violations.append(f"{path}: import {m}")
    return violations


def runtime_check():
    """Modules interdits présents dans sys.modules (appelé par les tests)."""
    present = []
    for m in FORBIDDEN_MODULES:
        if m in sys.modules or m.split(".")[0] in sys.modules:
            present.append(m)
    return present
