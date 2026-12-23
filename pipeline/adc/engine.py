"""ADC 6/6 — Moteur interne : SmolLM2-135M-Instruct + adaptateur LoRA du Cycle 1.

L'adaptateur est chargé depuis checkpoints/gen3ia-c1-lora s'il est présent,
sinon synchronisé depuis le dépôt HF privé (Kings237/…) avec HF_TOKEN. Les
connaissances acquises sont injectées dans le prompt ChatML (RAG) et la réponse
doit citer les sources ([W1] web, [D1] dataset, F: règles acquises)."""
import os

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

BASE = "HuggingFaceTB/SmolLM2-135M-Instruct"
HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_ADAPTER = os.path.join(HERE, "..", "..", "checkpoints", "gen3ia-c1-lora")
HF_ADAPTER = "Kings237/gen3ia-c1-smollm2-135m-instruct-lora"

_state = {}


def _load():
    if _state:
        return _state["tok"], _state["model"]
    torch.set_num_threads(2)
    tok = AutoTokenizer.from_pretrained(BASE)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    model = AutoModelForCausalLM.from_pretrained(BASE, dtype=torch.float32)
    path = (LOCAL_ADAPTER if os.path.exists(
        os.path.join(LOCAL_ADAPTER, "adapter_config.json")) else None)
    if not path and os.environ.get("HF_TOKEN"):
        try:
            from huggingface_hub import snapshot_download
            path = snapshot_download(HF_ADAPTER,
                                     token=os.environ["HF_TOKEN"])
        except Exception:
            path = None
    if path:
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, path)
        _state["adapter"] = path
    else:
        _state["adapter"] = None
    model.eval()
    _state.update(tok=tok, model=model)
    return tok, model


def generate(knowledge_block, question, max_new=64, ctx_cap=1000):
    tok, model = _load()
    system = ("Tu es gen3, un assistant compact qui compense sa petite taille par "
              "une acquisition dynamique de connaissances. Réponds en 2 à 3 "
              "phrases courtes en t'appuyant STRICTEMENT sur les CONNAISSANCES "
              "fournies (ne répète pas la question). Cite les sources utilisées "
              "entre crochets ([W1] web, [D1] dataset, F: règles acquises). Si "
              "les connaissances ne suffisent pas, dis-le clairement.")
    user = f"CONNAISSANCES:\n{knowledge_block}\n\nQUESTION: {question}"
    messages = [{"role": "system", "content": system},
                {"role": "user", "content": user}]
    text = tok.apply_chat_template(messages, tokenize=False,
                                   add_generation_prompt=True)
    ids = tok(text, return_tensors="pt", truncation=True,
              max_length=ctx_cap).input_ids
    with torch.no_grad():
        out = model.generate(ids, max_new_tokens=max_new, do_sample=False,
                             pad_token_id=tok.eos_token_id)
    return tok.decode(out[0][ids.shape[1]:], skip_special_tokens=True).strip()
