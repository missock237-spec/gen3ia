"""gen3-tts — g2p déterministe (graphe → phonèmes) par RÈGLES, sans modèle.

Extension des règles phonétiques maison de pipeline/acquisition/tools_media.py
(synthèse par formants, segmentation lettre à lettre) : ici on gère de vrais
digrammes et trigrammes, les voyelles nasales françaises avec dénasalisation,
et un anglais minimal pour LJSpeech. Rien n'est réimporté de tools_media.py.

Honnêteté assumée : un g2p à règles ne couvre pas l'irrégularité complète du
français ni de l'anglais (pas de lexique exhaustif, PAS de liaisons — assumé).
Approximations documentées : e caduc ≈ ə non final, e final muet sauf dans
le schéma consonne+e (→ ə) ou après voyelle (→ e), y français ≈ i.

API pure et testable :
    g2p(texte, langue="fr")          -> liste de symboles (avec silences)
    symboles_vers_ids(syms, ...)     -> liste d'ids
    texte_vers_ids(texte, langue)    -> ids avec <sos>/<eos>
Vocabulaire FIXÉ (48 symboles, l'ordre définit les ids — ne jamais changer) :
spéciaux + voyelles FR + nasales FR + voyelles EN + consonnes FR +
consonnes EN + silences.
"""
import re

# ---- vocabulaire fixé --------------------------------------------------------
SPECIAUX = ["<pad>", "<unk>", "<sos>", "<eos>"]
VOYELLES_FR = ["a", "e", "i", "o", "u", "y", "ɔ", "ɛ", "ø", "ə"]
NASALES_FR = ["ɑ̃", "ɛ̃", "ɔ̃", "œ̃"]
VOYELLES_EN = ["æ", "ʌ", "ʊ"]
CONSONNES_FR = ["p", "t", "k", "b", "d", "g", "f", "v", "s", "z",
                "ʃ", "ʒ", "m", "n", "ɲ", "l", "r", "w", "j"]
CONSONNES_EN = ["θ", "ð", "ŋ", "dʒ", "h"]
SILENCES = [" ", ",", "."]

VOCAB = (SPECIAUX + VOYELLES_FR + NASALES_FR + VOYELLES_EN
         + CONSONNES_FR + CONSONNES_EN + SILENCES)
SYM2ID = {s: i for i, s in enumerate(VOCAB)}
N_SYM = len(VOCAB)   # 48
PAD_ID, UNK_ID, SOS_ID, EOS_ID = (SYM2ID[s] for s in SPECIAUX)

_VOY = set("aeiouy\x01\x02\x04")          # voyelles orales (chaîne interne)
_CONS = set("bcdfghjklmnpqrstvwxz")       # consonnes (chaîne interne)

# Marqueurs privés pour conserver l'info phonétique à travers les règles :
#   \x01 = é (e fermé), \x02 = ɛ (è/ê), \x03 = ç (s), \x04 = œ (ø)
_MARQUES = {"\x01": "e", "\x02": "ɛ", "\x03": "s", "\x04": "ø"}


def _a_z(mot):
    """Minuscules + lettres accentuées → base ou marqueur privé. Sortie en
    [a-z\\x01-\\x04] uniquement (les autres caractères sont ignorés)."""
    base = {"à": "a", "â": "a", "ä": "a", "î": "i", "ï": "i", "ô": "o",
            "ö": "o", "û": "u", "ù": "u", "ü": "y", "ÿ": "y", "ë": "e",
            "é": "\x01", "è": "\x02", "ê": "\x02", "ç": "\x03",
            "œ": "\x04", "æ": "e"}
    out = []
    for ch in mot.lower():
        if ch in base:
            out.append(base[ch])
        elif "a" <= ch <= "z" or ch in "\x01\x02\x03\x04":
            out.append(ch)
    return "".join(out)


def _doubles(t):
    """Consonnes doubles → simples (« annee »→« ane », « elle »→« ele »)."""
    out = []
    for ch in t:
        if out and ch == out[-1] and ch in _CONS:
            continue
        out.append(ch)
    return "".join(out)


def _semi(t, i):
    """La lettre à i est suivie d'une voyelle (diphtongue possible)."""
    return i + 1 < len(t) and t[i + 1] in _VOY


def _nasal(t, i, motif):
    """Groupe nasale vraiment nasal : PAS suivi d'une voyelle du mot
    (« an » de « annee » se dénasalise en a+n)."""
    j = i + len(motif)
    return not (j < len(t) and t[j] in _VOY)


# ---- français -----------------------------------------------------------------
LEXIQUE_FR = {
    "femme": ["f", "a", "m"], "femmes": ["f", "a", "m"],
    "monsieur": ["m", "ə", "s", "j", "ø"],
    "madame": ["m", "a", "d", "a", "m"],
    "mademoiselle": ["m", "a", "d", "m", "w", "a", "z", "ɛ", "l"],
    "ville": ["v", "i", "l"], "mille": ["m", "i", "l"],
    "tranquille": ["t", "ʁ", "ɑ̃", "k", "i", "l"],
    "elle": ["ɛ", "l"], "elles": ["ɛ", "l"],
    "second": ["s", "ə", "g", "ɔ̃"], "sept": ["s", "ɛ", "t"],
    "est": ["ɛ", "s", "t"], "mais": ["m", "ɛ"],
    "merci": ["m", "ɛ", "r", "s", "i"],
    "gen": ["ʒ", "ɛ", "n"],
}


def fr_mot(mot):
    """Mot français → liste de symboles, par règles uniquement."""
    mot = mot.strip().lower()
    if not mot:
        return []
    if mot in LEXIQUE_FR:
        return list(LEXIQUE_FR[mot])
    t = _doubles(_a_z(mot))
    out, i, n = [], 0, len(t)
    while i < n:
        ch, deux, trois = t[i], t[i:i + 2], t[i:i + 3]
        # --- trigrammes ---
        if trois == "eau":
            out.append("o"); i += 3; continue
        if trois in ("ain", "aim", "ein") and _nasal(t, i, trois):
            out.append("ɛ̃"); i += 3; continue
        if trois == "oin":
            out.extend(["w", "ɛ̃"]); i += 3; continue
        if trois == "ill":
            out.append("j"); i += 3; continue
        # --- nasales (2 lettres, dénasalisées devant voyelle) ---
        if deux in ("an", "am", "en", "em"):
            if _nasal(t, i, deux):
                out.append("ɑ̃"); i += 2; continue
            out.extend(["a" if deux[0] == "a" else "ə",
                        "m" if deux[1] == "m" else "n"])
            i += 2; continue
        if deux in ("in", "im", "yn", "ym") and _nasal(t, i, deux):
            out.append("ɛ̃"); i += 2; continue
        if deux in ("on", "om") and _nasal(t, i, deux):
            out.append("ɔ̃"); i += 2; continue
        if deux in ("un", "um"):
            if _nasal(t, i, deux):
                out.append("œ̃"); i += 2; continue
            out.extend(["y", "m" if deux[1] == "m" else "n"])
            i += 2; continue
        # --- digrammes ---
        if deux == "ou":
            if i == 0 and _semi(t, i + 1):
                out.append("w"); i += 2; continue   # « oui/ouest » → w
            out.append("u"); i += 2; continue
        if deux == "oi":
            out.extend(["w", "a"]); i += 2; continue
        if deux == "au":
            out.append("o"); i += 2; continue
        if deux in ("ai", "ei"):
            out.append("ɛ"); i += 2; continue
        if deux in ("eu", "œu"):
            out.append("ø"); i += 2; continue
        if deux == "ch":
            out.append("ʃ"); i += 2; continue
        if deux == "ph":
            out.append("f"); i += 2; continue
        if deux == "gn":
            out.append("ɲ"); i += 2; continue
        if deux == "qu":
            out.append("k"); i += 2; continue
        if deux == "gu" and _semi(t, i + 1) and t[i + 2] in "eiy":
            out.append("g"); i += 2; continue
        if deux == "ss":
            out.append("s"); i += 2; continue
        if deux == "sc" and i + 2 < n and t[i + 2] in "eiy":
            out.append("s"); i += 2; continue
        if deux == "th":
            out.append("t"); i += 2; continue
        # --- lettres simples ---
        if ch == "c":
            out.append("s" if _semi(t, i) and t[i + 1] in "eiy" else "k")
            i += 1; continue
        if ch == "g":
            out.append("ʒ" if _semi(t, i) and t[i + 1] in "eiy" else "g")
            i += 1; continue
        if ch == "s":
            entre = 0 < i < n - 1 and t[i - 1] in _VOY and t[i + 1] in _VOY
            out.append("z" if entre else "s"); i += 1; continue
        if ch == "h":
            i += 1; continue                                  # h muet
        if ch == "x":
            out.extend(["k", "s"]); i += 1; continue
        if ch == "j":
            out.append("ʒ"); i += 1; continue
        if ch == "y":
            out.append("i"); i += 1; continue
        if ch == "i" and _semi(t, i):
            out.append("j"); i += 1; continue                 # « bien » → bjɛ̃
        if ch == "u" and _semi(t, i):
            out.append("w"); i += 1; continue                 # « huit » → wit
        if ch == "e":
            out.append("\x05"); i += 1; continue              # e à trancher
        if ch in "aiou":
            out.append(ch); i += 1; continue
        if ch in _MARQUES:
            out.append(_MARQUES[ch]); i += 1; continue
        if ch in _CONS:
            out.append(ch); i += 1; continue                  # p t k b d … r
        i += 1                                                # sécurité
    # --- e final : après voyelle orale → e, sinon (consonne+e) → ə ---
    if out and out[-1] == "\x05":
        avant = {"\x01": "e", "\x02": "ɛ", "\x04": "ø"}.get(
            out[-2] if len(out) >= 2 else "", out[-2] if len(out) >= 2 else "")
        out[-1] = "e" if avant in set("aeiouyɛø") else "ə"
    # e caduc non final → ə
    out = ["ə" if s == "\x05" else s for s in out]
    return out


# ---- anglais (minimal, pour LJSpeech) ------------------------------------------
LEXIQUE_EN = {
    "the": ["ð", "ə"], "a": ["ə"], "of": ["ʌ", "v"], "to": ["t", "ʊ"],
    "and": ["æ", "n", "d"], "is": ["i", "z"], "was": ["w", "ʌ", "z"],
    "he": ["h", "i"], "she": ["ʃ", "i"], "we": ["w", "i"],
    "you": ["j", "ʊ"], "i": ["a", "i"], "this": ["ð", "i", "s"],
    "that": ["ð", "æ", "t"], "these": ["ð", "i", "z"],
    "those": ["ð", "o", "z"], "there": ["ð", "ɛ", "r"],
    "then": ["ð", "ɛ", "n"], "than": ["ð", "æ", "n"],
    "them": ["ð", "ɛ", "m"], "they": ["ð", "e"],
    "be": ["b", "i"], "me": ["m", "i"], "are": ["a", "r"], "or": ["ɔ", "r"],
    "one": ["w", "ʌ", "n"], "once": ["w", "ʌ", "n", "s"],
    "some": ["s", "ʌ", "m"], "come": ["k", "ʌ", "m"],
    "done": ["d", "ʌ", "n"], "love": ["l", "ʌ", "v"],
    "have": ["h", "æ", "v"], "said": ["s", "ɛ", "d"],
    "over": ["o", "v", "ə", "r"], "here": ["h", "i", "r"],
    "were": ["w", "ə", "r"], "hello": ["h", "ə", "l", "o"],
    "world": ["w", "ə", "r", "l", "d"],
}


def en_mot(mot):
    """Mot anglais → liste de symboles (règles minimales + petit lexique
    des mots très fréquents et irréguliers)."""
    mot = mot.strip().lower()
    if not mot:
        return []
    if mot in LEXIQUE_EN:
        return list(LEXIQUE_EN[mot])
    t = _doubles(_a_z(mot))
    out, i, n = [], 0, len(t)
    while i < n:
        ch, deux, trois = t[i], t[i:i + 2], t[i:i + 3]
        # --- trigrammes ---
        if trois == "igh":
            out.extend(["a", "i"]); i += 3; continue          # « high » → hai
        if trois == "tch":
            out.extend(["t", "ʃ"]); i += 3; continue
        if trois == "dge":
            out.append("dʒ"); i += 3; continue
        if trois in ("air", "are"):
            out.extend(["ɛ", "r"]); i += 3; continue
        if trois == "ere":
            out.extend(["i", "r"]); i += 3; continue
        if trois == "ire":
            out.extend(["a", "i", "r"]); i += 3; continue
        if trois == "ore":
            out.extend(["ɔ", "r"]); i += 3; continue
        if trois == "ure":
            out.extend(["j", "ʊ", "r"]); i += 3; continue
        # --- digrammes vocaliques ---
        if deux in ("ea", "ee", "ei"):
            out.append("i"); i += 2; continue
        if deux in ("ai", "ay"):
            out.append("e"); i += 2; continue
        if deux == "ey":
            out.append("i"); i += 2; continue
        if deux in ("au", "aw"):
            out.append("ɔ"); i += 2; continue
        if deux == "ou":
            if i == 0 and mot.startswith("you"):
                out.append("ʊ"); i += 2; continue
            out.extend(["a", "u"]); i += 2; continue          # « out » → aut
        if deux == "ow":
            out.append("o"); i += 2; continue
        if deux in ("oi", "oy"):
            out.extend(["ɔ", "i"]); i += 2; continue
        if deux in ("oo", "oa"):
            out.append("u" if deux == "oo" else "o"); i += 2; continue
        if deux == "ar":
            out.extend(["a", "r"]); i += 2; continue
        if deux == "or":
            out.extend(["ɔ", "r"]); i += 2; continue
        if deux in ("ir", "ur", "yr"):
            out.extend(["ə", "r"]); i += 2; continue
        if deux == "er":
            if i + 2 == n:
                out.append("ə")                               # « over » final
            else:
                out.extend(["ə", "r"])
            i += 2; continue
        # --- digrammes consonantiques ---
        if deux == "sh":
            out.append("ʃ"); i += 2; continue
        if deux == "th":
            out.append("θ"); i += 2; continue
        if deux == "ch":
            out.extend(["t", "ʃ"]); i += 2; continue
        if deux == "ph":
            out.append("f"); i += 2; continue
        if deux == "wh":
            out.append("w"); i += 2; continue
        if deux == "ck":
            out.append("k"); i += 2; continue
        if deux == "kn" and i == 0:
            out.append("n"); i += 2; continue
        if deux == "wr" and i == 0:
            out.append("r"); i += 2; continue
        if deux == "qu":
            out.extend(["k", "w"]); i += 2; continue
        if deux == "ng":
            out.append("ŋ"); i += 2; continue
        if deux == "nk":
            out.extend(["ŋ", "k"]); i += 2; continue
        if deux == "dg":
            out.append("dʒ"); i += 2; continue
        if deux == "gh":
            if i == 0:
                out.append("g")
            i += 2; continue
        # --- lettres simples ---
        if ch == "c":
            out.append("s" if _semi(t, i) and t[i + 1] in "eiy" else "k")
            i += 1; continue
        if ch == "g":
            out.append("dʒ" if _semi(t, i) and t[i + 1] in "eiy" else "g")
            i += 1; continue
        if ch == "s":
            entre = 0 < i < n - 1 and t[i - 1] in _VOY and t[i + 1] in _VOY
            out.append("z" if entre else "s"); i += 1; continue
        if ch == "x":
            out.extend(["k", "s"]); i += 1; continue
        if ch == "j":
            out.append("dʒ"); i += 1; continue
        if ch == "y":
            if i == 0 or _semi(t, i):
                out.append("j")
            else:
                out.append("i")
            i += 1; continue
        if ch == "i" and _semi(t, i):
            out.extend(["a", "i"]); i += 1; continue          # « radio » → ædi
        if ch == "e" and i == n - 1:
            if out and out[-1] in set("aeiouyæɛɔʌə"):
                out.append("i")                               # « movie » → i
            elif out and out[-1] == "l":
                out.append("ə")                               # « little » → lə
            elif out:
                pass                                          # consonne+e : muet
            else:
                out.append("ə")
            i += 1; continue
        if ch == "i":
            out.append("i"); i += 1; continue                 # i simple
        if ch in "aeou":
            out.append({"a": "æ", "e": "ɛ", "o": "ɔ", "u": "ʌ"}[ch])
            i += 1; continue
        if ch in _MARQUES:
            out.append(_MARQUES[ch]); i += 1; continue
        if ch in _CONS:
            out.append(ch); i += 1; continue
        i += 1                                                # sécurité
    return out


# ---- API publique -------------------------------------------------------------
_RE_MOTS = re.compile(r"([A-Za-zÀ-ÿ']+)|([,;:.!?]+)")
_FORCE_SIL = {" ": 0, ",": 1, ".": 2}


def g2p(texte, langue="fr"):
    """Texte → liste de symboles avec silences («  » = pause mot, « , » =
    pause courte, « . » = fin de phrase). Fonction pure, déterministe.
    Les chiffres sont ignorés (LJSpeech fournit le texte normalisé)."""
    fn = fr_mot if langue == "fr" else en_mot
    brut = []
    for m in _RE_MOTS.finditer(texte):
        if m.group(1):
            brut.extend(fn(m.group(1)))
            brut.append(" ")
        else:
            for c in m.group(2):
                brut.append("," if c in ",;:" else ".")
    # fusion des silences (le plus fort gagne), suppression en bordure
    syms = []
    for s in brut:
        if s in _FORCE_SIL:
            if not syms:
                continue
            if syms[-1] in _FORCE_SIL:
                if _FORCE_SIL[s] > _FORCE_SIL[syms[-1]]:
                    syms[-1] = s
                continue
        syms.append(s)
    while syms and syms[-1] in _FORCE_SIL:
        syms.pop()
    return syms


def symboles_vers_ids(syms, sos_eos=False):
    """Liste de symboles → ids (vocab fixé ; inconnu → <unk>)."""
    ids = [SYM2ID.get(s, UNK_ID) for s in syms]
    return ([SOS_ID] + ids + [EOS_ID]) if sos_eos else ids


def texte_vers_ids(texte, langue="fr", sos_eos=True):
    """Texte brut → ids pour Tacotron2 (<sos> ... <eos> par défaut)."""
    return symboles_vers_ids(g2p(texte, langue), sos_eos)


def ids_vers_symboles(ids):
    """Réciproque (diagnostic) : ids → symboles."""
    return [VOCAB[i] if 0 <= i < N_SYM else "<unk>" for i in ids]
