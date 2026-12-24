"""gen3-tts — Tacotron2 complet from scratch (~30 M paramètres), pur PyTorch.

Architecture (valeur Tacotron2 canonique) :
  - encodeur : 3 convs 1D k=5 (512 canaux) + BatchNorm + ReLU + dropout,
    puis BLSTM (512 → 2×256, sortie 512) ;
  - attention location-sensitive (conv sur 2 canaux d'alignements : 32
    filtres k=31 ; projections query/mémoire/location en 128, énergie
    scalaire) ;
  - décodeur : prenet (256, dropout 0,5) → 2 couches LSTM 1024 déroulées
    pas à pas → projection mel 80*r (r = 2 frames par pas) + stop-token
    sigmoïde ;
  - postnet : 5 convs k=5 (512 canaux) résiduel (tanh, BN, dropout).

API :
  - forward(ids, mels, ...) : entraînement en teacher forcing → mel brut,
    mel postnet, stop-logits, longueurs ;
  - inference(ids, seuil=0.5, max_frames=1000) : génération pas à pas,
    arrêt sur stop-token ;
  - perte_tacotron(...) : mel L1 masquée + BCE stop-token.
"""
import torch
import torch.nn as nn
import torch.nn.functional as F

from models.tts.g2p import N_SYM, PAD_ID

E = 512            # dimension encodeur / mémoire d'attention
DEC = 1024         # dimension des LSTM de décodeur (standard Tacotron2)
N_MELS = 80        # bins mel
R = 2              # frames mel prédites par pas de décodeur
PRENET = 256       # dimension du prenet
ATT_CACHE = 128    # dimension des projections d'attention
ATT_FILTRES = 32   # filtres de la conv location
ATT_KERNEL = 31    # kernel de la conv location
MAX_FRAMES = 1000  # plafond de frames en inférence (~23 s)


class Encodeur(nn.Module):
    """3 convs k=5 (512, padding 2) + BLSTM 256 (sortie 512)."""

    def __init__(self, n_sym=N_SYM, dim=E):
        super().__init__()
        self.convs = nn.ModuleList()
        for _ in range(3):
            self.convs.append(nn.Sequential(
                nn.Conv1d(dim, dim, 5, 1, 2), nn.BatchNorm1d(dim),
                nn.ReLU(inplace=True), nn.Dropout(0.5)))
        self.blstm = nn.LSTM(dim, dim // 2, batch_first=True,
                             bidirectional=True)

    def forward(self, emb, in_lens=None):
        # emb : (B, T, E) → mémoire (B, T, E)
        h = emb.transpose(1, 2)
        for c in self.convs:
            h = c(h)
        h = h.transpose(1, 2)
        if in_lens is not None:
            emp = nn.utils.rnn.pack_padded_sequence(
                h, in_lens.cpu(), batch_first=True, enforce_sorted=False)
            out, _ = self.blstm(emp)
            out, _ = nn.utils.rnn.pad_packed_sequence(
                out, batch_first=True, total_length=h.shape[1])
        else:
            out, _ = self.blstm(h)
        return out


class Prenet(nn.Module):
    """2 couches linéaires 256 + ReLU + dropout 0,5 (dropout volontairement
    maintenu à l'inférence — robustesse, convention Tacotron2)."""

    def __init__(self, entree=N_MELS * R, dim=PRENET, p=0.5):
        super().__init__()
        self.l1 = nn.Linear(entree, dim)
        self.l2 = nn.Linear(dim, dim)
        self.drop = nn.Dropout(p)

    def forward(self, x):
        x = self.drop(F.relu(self.l1(x)))
        return self.drop(F.relu(self.l2(x)))


class AttentionLocation(nn.Module):
    """Location-sensitive : e = v^T tanh(Wq·q + Wk·k + Wl·conv(aligns))."""

    def __init__(self, dim_mem=E, dim_q=DEC, cache=ATT_CACHE):
        super().__init__()
        self.conv = nn.Conv1d(2, ATT_FILTRES, ATT_KERNEL, 1,
                              padding=ATT_KERNEL // 2)
        self.lin_loc = nn.Linear(ATT_FILTRES, cache, bias=False)
        self.lin_q = nn.Linear(dim_q, cache, bias=False)
        self.lin_mem = nn.Linear(dim_mem, cache, bias=False)
        self.v = nn.Linear(cache, 1, bias=False)

    def forward(self, query, memoire, prev_align, cum_align, mask=None):
        loc = torch.stack([prev_align, cum_align], dim=1)      # (B, 2, T)
        trait = self.lin_loc(self.conv(loc).transpose(1, 2))    # (B, T, C)
        e = self.v(torch.tanh(self.lin_q(query).unsqueeze(1)
                              + self.lin_mem(memoire) + trait)).squeeze(-1)
        if mask is not None:
            # finof du dtype courant : -1e9 déborde en Half (max 65504) —
            # crash c10::Half constaté sur T4 sous AMP (kernel v1)
            e = e.masked_fill(mask, torch.finfo(e.dtype).min)
        align = torch.softmax(e, dim=-1)
        contexte = torch.bmm(align.unsqueeze(1), memoire).squeeze(1)
        return contexte, align


class Postnet(nn.Module):
    """5 convs k=5 (512) + BN + tanh + dropout, résiduel : retourne le
    delta à ajouter au mel brut."""

    def __init__(self, n_mels=N_MELS, dim=512):
        super().__init__()
        dims = [n_mels] + [dim] * 4 + [n_mels]
        self.convs = nn.ModuleList()
        for i in range(5):
            self.convs.append(nn.Sequential(
                nn.Conv1d(dims[i], dims[i + 1], 5, 1, 2),
                nn.BatchNorm1d(dims[i + 1]),
                nn.Tanh() if i < 4 else nn.Identity(),
                nn.Dropout(0.5)))

    def forward(self, x):
        y = x
        for c in self.convs:
            y = c(y)
        return y


class Tacotron2(nn.Module):
    """Tacotron2 complet : ids de phonèmes (g2p gen3) → mel normalisé [0,1]."""

    def __init__(self, n_sym=N_SYM, n_mels=N_MELS, r=R, dim=E):
        super().__init__()
        self.r = r
        self.n_mels = n_mels
        self.embed = nn.Embedding(n_sym, dim, padding_idx=PAD_ID)
        self.encodeur = Encodeur(n_sym, dim)
        self.prenet = Prenet(n_mels * r)
        self.att = AttentionLocation(dim, DEC)
        # nn.LSTM seq_len=1 (pas à pas) : LSTMCell batched est cassée sous
        # torch 2.16 (hidden retournés en 1D / c manquant)
        self.lstm1 = nn.LSTM(PRENET + dim, DEC, batch_first=True)
        self.lstm2 = nn.LSTM(DEC + dim, DEC, batch_first=True)
        self.mel_proj = nn.Linear(DEC, n_mels * r)
        self.stop_proj = nn.Linear(DEC, 1)
        self.postnet = Postnet(n_mels)
        self._init_poids()

    def _init_poids(self):
        """Init déterministe : xavier uniform (convs/linears), normal sur
        l'embedding (padding forcé à zéro)."""
        for m in self.modules():
            if isinstance(m, (nn.Conv1d, nn.Conv2d, nn.Linear)):
                nn.init.xavier_uniform_(m.weight)
                if m.bias is not None:
                    nn.init.zeros_(m.bias)
        nn.init.normal_(self.embed.weight, 0.0, 0.3)
        with torch.no_grad():
            self.embed.weight[PAD_ID].fill_(0.0)

    def _etats(self, memoire):
        """États du décodeur pour une utterance du batch (h/c de shape
        (1, B, DEC) — nn.LSTM à une couche)."""
        b = memoire.shape[0]
        z = memoire.new_zeros
        return {"memoire": memoire,
                "l1": (z(1, b, DEC), z(1, b, DEC)),
                "l2": (z(1, b, DEC), z(1, b, DEC)),
                "ctx": z(b, E),
                "align": z(b, memoire.shape[1]),
                "cum": z(b, memoire.shape[1])}

    def decode_pas(self, mel_r, s, mask):
        """Un pas : prenet → LSTM1 → attention → LSTM2 → (mel r frames,
        stop-logit). Met à jour les états in-place (align, cum, ctx)."""
        pre = self.prenet(mel_r)
        x1, s["l1"] = self.lstm1(
            torch.cat([pre, s["ctx"]], dim=1).unsqueeze(1), s["l1"])
        x1 = x1.squeeze(1)
        ctx, align = self.att(x1, s["memoire"], s["align"], s["cum"], mask)
        s["align"] = align
        s["cum"] = s["cum"] + align
        s["ctx"] = ctx
        x2, s["l2"] = self.lstm2(
            torch.cat([x1, ctx], dim=1).unsqueeze(1), s["l2"])
        x2 = x2.squeeze(1)
        return self.mel_proj(x2), self.stop_proj(x2)

    def forward(self, ids, mels, in_lens=None, out_lens=None):
        """Teacher forcing. ids (B, T_in), mels (B, 80, T_mel) →
        (mel_lin (B,80,T), mel_post, stop_logits (B, T_dec), out_lens)."""
        b = ids.shape[0]
        t_mel = (mels.shape[2] // self.r) * self.r
        mels = mels[:, :, :t_mel]
        memoire = self.encodeur(self.embed(ids), in_lens)
        mask = None
        if in_lens is not None:
            mask = (torch.arange(memoire.shape[1], device=ids.device)
                    .unsqueeze(0) >= in_lens.to(ids.device).unsqueeze(1))
        s = self._etats(memoire)
        t_dec = t_mel // self.r
        # cibles découpées en chunks de r frames : (B, T_dec, 80*r)
        cibles_r = mels.view(b, self.n_mels * self.r, t_dec).transpose(1, 2)
        preds, stops = [], []
        for t in range(t_dec):
            mel_p, stop = self.decode_pas(cibles_r[:, t], s, mask)
            preds.append(mel_p)
            stops.append(stop)
        mel_lin = torch.stack(preds, dim=1)              # (B, T_dec, 80*r)
        mel_lin = mel_lin.reshape(b, t_dec * self.r, self.n_mels).transpose(1, 2)
        stop_logits = torch.cat(stops, dim=1)            # (B, T_dec)
        mel_post = mel_lin + self.postnet(mel_lin)
        if out_lens is None:
            out_lens = torch.full((b,), t_dec, dtype=torch.long)
        else:
            out_lens = (out_lens // self.r).clamp(max=t_dec)
        return mel_lin, mel_post, stop_logits, out_lens

    @torch.no_grad()
    def inference(self, ids, seuil=0.5, max_frames=MAX_FRAMES):
        """Génération pas à pas : arrêt quand sigmoid(stop) > seuil, plafond
        max_frames. Retourne (mel postnet (80, T), scores stop (T,))."""
        precedent = self.training
        self.eval()
        self.prenet.train()   # dropout du prenet maintenu (robustesse)
        assert ids.shape[0] == 1, "inférence mono-utterance (batch 1)"
        device = ids.device
        memoire = self.encodeur(self.embed(ids))
        s = self._etats(memoire)
        go = memoire.new_zeros(1, self.n_mels * self.r)
        mels, stops = [], []
        for _ in range(max_frames // self.r):
            mel_p, stop = self.decode_pas(go, s, None)
            mels.append(mel_p)
            stops.append(torch.sigmoid(stop))
            go = mel_p
            if stops[-1].item() > seuil:
                break
        self.train(precedent)
        mel = torch.cat(mels, dim=1).reshape(-1, self.n_mels).t()  # (80, T)
        return mel, torch.cat(stops, dim=1).squeeze(-1)


def perte_tacotron(mel_lin, mel_post, stop_logits, mels, out_lens):
    """Perte : L1 mel (brut + postnet) masquée sur les frames valides +
    BCE stop-token (0 partout, 1 sur la dernière frame valide de chaque
    utterance). Retourne (perte totale, détails par terme)."""
    b, _, t_mel = mels.shape
    device = mels.device
    t_dec = stop_logits.shape[1]
    t_valid = min(mel_lin.shape[2], t_mel)
    masque = (torch.arange(t_valid, device=device).unsqueeze(0)
              < out_lens.to(device).unsqueeze(1)).float()
    l_mel = (F.l1_loss(mel_lin[:, :, :t_valid], mels[:, :, :t_valid],
                       reduction="none")
             * masque.unsqueeze(1)).sum() / (masque.sum() * N_MELS + 1e-8)
    l_post = (F.l1_loss(mel_post[:, :, :t_valid], mels[:, :, :t_valid],
                        reduction="none")
              * masque.unsqueeze(1)).sum() / (masque.sum() * N_MELS + 1e-8)
    cibles = torch.zeros_like(stop_logits)
    idx = (out_lens.to(device) - 1).clamp(min=0, max=t_dec - 1)
    cibles[torch.arange(b, device=device), idx] = 1.0
    l_stop = F.binary_cross_entropy_with_logits(stop_logits, cibles)
    total = l_mel + l_post + l_stop
    return total, {"mel": l_mel.item(), "post": l_post.item(),
                   "stop": l_stop.item()}
