"""gen3-tts — synthèse vocale neuronale 100 % from scratch (pur PyTorch,
aucun poids pré-entraîné) :
  - g2p : graphe → phonèmes DÉTERMINISTE par règles (FR étendu + EN minimal) ;
  - audio : mel 80 bins (convention Tacotron2) + Griffin-Lim + WAV ;
  - tacotron2 : symboles → mel normalisé [0, 1] ;
  - hifigan : vocodeur neuronal mel → audio (étape 2, kernel séparé).
Architecture honnête gen3 : aucun appel à une API d'IA distante à
l'inférence ; entraînement sur datasets publics (LJSpeech, Kaggle GPU).
"""
from models.tts.g2p import (VOCAB, N_SYM, SYM2ID, PAD_ID, UNK_ID, SOS_ID,
                            EOS_ID, g2p, fr_mot, en_mot, symboles_vers_ids,
                            texte_vers_ids, ids_vers_symboles)
from models.tts.audio import (SR, N_FFT, HOP, WIN, N_MELS, FMIN, FMAX,
                              MIN_MEL, MAX_MEL, lire_wav, extraire_mel,
                              denormaliser_mel, griffin_lim, ecrire_wav)
from models.tts.tacotron2 import (Tacotron2, Encodeur, Prenet,
                                  AttentionLocation, Postnet,
                                  perte_tacotron, R, DEC, MAX_FRAMES)
from models.tts.hifigan import (GenerateurHiFi, MultiPeriodDiscriminator,
                                MultiScaleDiscriminator, ResBloc, MRF,
                                perte_hinge, perte_hinge_gen,
                                perte_feature_matching, perte_mel)

__all__ = [
    # g2p
    "VOCAB", "N_SYM", "SYM2ID", "PAD_ID", "UNK_ID", "SOS_ID", "EOS_ID",
    "g2p", "fr_mot", "en_mot", "symboles_vers_ids", "texte_vers_ids",
    "ids_vers_symboles",
    # audio
    "SR", "N_FFT", "HOP", "WIN", "N_MELS", "FMIN", "FMAX",
    "MIN_MEL", "MAX_MEL", "lire_wav", "extraire_mel", "denormaliser_mel",
    "griffin_lim", "ecrire_wav",
    # tacotron2
    "Tacotron2", "Encodeur", "Prenet", "AttentionLocation", "Postnet",
    "perte_tacotron", "R", "DEC", "MAX_FRAMES",
    # hifigan
    "GenerateurHiFi", "MultiPeriodDiscriminator", "MultiScaleDiscriminator",
    "ResBloc", "MRF", "perte_hinge", "perte_hinge_gen",
    "perte_feature_matching", "perte_mel",
]
