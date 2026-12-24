"""Adaptateurs neuronaux locaux de gen3 — diffusion (gen3-diff) et TTS
neuronal (gen3-tts) — intégrés au moteur interne.

Règles d'honnêteté (même contrat que le reste du projet) :
  - aucun appel à une API d'IA distante : tout est chargé depuis les
    checkpoints locaux entraînés sur GPU Kaggle (modèles from scratch du
    dépôt models/diffusion et models/tts) ;
  - checkpoint absent → retour None → la couche compétences retombe sur
    l'outil déterministe avec son aveu explicite ;
  - aveu assumé dans le résultat : gen3-diff 64×64 = PHOTORÉALISME
    PARTIEL (visages, statistiques photo), pas du 1024px industriel ;
    Tacotron2+Griffin-Lim = voix INTELLIGIBLE, la naturalité complète
    attend le vocodeur HiFi-GAN (étape 2).
"""
import hashlib
import os

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
CKPT = os.path.join(REPO, "checkpoints")
DIFF_CKPT = os.path.join(CKPT, "gen3ia-diff-64.pt")
TACO_CKPT = os.path.join(CKPT, "gen3ia-tts-taco.pt")
HIFI_CKPT = os.path.join(CKPT, "gen3ia-tts-hifi.pt")


def diffusion_disponible():
    return os.path.exists(DIFF_CKPT)


def tts_disponible():
    return os.path.exists(TACO_CKPT)


def generer_image_neurale(texte, chemin=None, steps=50):
    """DDIM 50 pas depuis gen3-diff (checkpoint local). None si absent."""
    if not diffusion_disponible():
        return None
    try:
        import torch
        from models.diffusion.ddpm import GaussianDiffusion, load_checkpoint
        from models.diffusion.unet import UNet
        from PIL import Image
    except ImportError:
        return None
    net = UNet()
    charg = torch.load(DIFF_CKPT, map_location="cpu", weights_only=False)
    etat = charg.get("ema") or charg.get("model") or charg
    net.load_state_dict(etat)
    net.eval()
    diffusion = GaussianDiffusion(net, T=1000)
    graine = int(hashlib.sha1(str(texte).encode()).hexdigest()[:8], 16)
    with torch.no_grad():
        img = diffusion.ddim_sample(forme=(1, 3, 64, 64), steps=steps,
                                    graine=graine)
    arr = ((img.clamp(-1, 1).squeeze(0).numpy().transpose(1, 2, 0) + 1)
           / 2 * 255).astype("uint8")
    os.makedirs(os.path.dirname(chemin or REPO) or REPO, exist_ok=True)
    chemin = chemin or os.path.join(REPO, "data", "medias", "gen3_diff.png")
    Image.fromarray(arr).save(chemin, "PNG")
    return {"chemin": chemin, "type": "diffusion_neurale_64px",
            "steps_ddim": steps, "source": "gen3-diff (from scratch)",
            "avoue": "image générée par le modèle de diffusion local "
                     "gen3-diff à 64×64 — PHOTORÉALISME PARTIEL (visages), "
                     "pas du 1024px industriel"}


def _charger_generateur_hifi():
    import torch
    from models.tts.hifigan import GenerateurHiFi
    gen = GenerateurHiFi()
    charg = torch.load(HIFI_CKPT, map_location="cpu", weights_only=False)
    etat = None
    for cle in ("generateur", "generator", "gen", "model"):
        if isinstance(charg, dict) and charg.get(cle):
            etat = charg[cle]
            break
    if etat is None and isinstance(charg, dict) and "conv_pre" in charg:
        etat = charg
    if etat is None:
        raise KeyError("poids du générateur introuvables dans le checkpoint")
    gen.load_state_dict(etat)
    gen.eval()
    return gen


def synthetiser_voix_neurale(texte, chemin=None):
    """g2p → Tacotron2 → HiFi-GAN (si checkpoint) sinon Griffin-Lim.
    None si le checkpoint Tacotron est absent."""
    if not tts_disponible():
        return None
    try:
        import torch
        from models.tts.g2p import texte_vers_ids
        from models.tts.tacotron2 import Tacotron2
    except ImportError:
        return None
    model = Tacotron2()
    charg = torch.load(TACO_CKPT, map_location="cpu", weights_only=False)
    model.load_state_dict(charg.get("model") or charg)
    model.eval()
    ids = texte_vers_ids(texte, langue="fr", sos_eos=True)
    with torch.no_grad():
        mel, _ = model.inference(torch.tensor([ids], dtype=torch.long))
    vocodeur = "griffin_lim"
    wav = None
    if os.path.exists(HIFI_CKPT):
        try:
            gen = _charger_generateur_hifi()
            with torch.no_grad():
                wav = gen(mel.unsqueeze(0)).squeeze().numpy()
            vocodeur = "hifigan"
        except Exception:
            vocodeur, wav = "griffin_lim", None
    from models.tts.audio import ecrire_wav, griffin_lim
    if wav is None:
        wav = griffin_lim(mel)
    os.makedirs(os.path.dirname(chemin or REPO) or REPO, exist_ok=True)
    chemin = chemin or os.path.join(REPO, "data", "medias", "gen3_tts.wav")
    ecrire_wav(chemin, wav)
    return {"chemin": chemin, "type": "tts_neurale", "vocodeur": vocodeur,
            "frames_mel": int(mel.shape[-1]),
            "source": "gen3-tts (from scratch)",
            "avoue": ("voix synthétisée par Tacotron2 + HiFi-GAN locaux — "
                      "intelligible, naturalité à confirmer à l'écoute"
                      if vocodeur == "hifigan" else
                      "voix synthétisée par Tacotron2 local + Griffin-Lim — "
                      "intelligible mais métallique ; naturalité complète "
                      "avec le vocodeur HiFi-GAN étape 2")}
