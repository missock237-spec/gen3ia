import { describe, it, expect } from "vitest";
import { CortexLangagierGen3, type PaireLangage, type StatsApprentissageLangage } from "./language";
import { CORPUS_ML_EXTERNES_IT154, TAILLE_CORPUS_ML_IT154 } from "./corpus-ml-externes-it154";
import { CORPUS_MULTIDOMAINE_IT153 } from "./corpus-multidomaine-it153";
import { CORPUS_IMAGE_AUDIO_OPEN_SOURCE } from "./corpus-image-audio-it152";
import { CORPUS_CODE_WEB_SOURCES_REELLES } from "./corpus-code-web-it151";

/** ENTRAÎNEMENT RÉEL À GRANDE ÉCHELLE — mesuré, pas affirmé :
 *  le cortex apprend TOUS les corpus durables (dont it154 = savoir réel des
 *  9 dépôts ML : kandinsky-5, diffusers, PixArt-alpha, litgpt, espnet,
 *  StyleTTS2, audiocraft, torchtune, Megatron-LM) puis le TEST vérifie la
 *  restitution sur des questions réelles de génération/entraînement. */

const PRESENCE_CORPUS: ReadonlyArray<readonly [string, number]> = [
  ["it152 image/audio", CORPUS_IMAGE_AUDIO_OPEN_SOURCE.length],
  ["it153 multidomaine", CORPUS_MULTIDOMAINE_IT153.length],
  ["it154 ML externes", TAILLE_CORPUS_ML_IT154],
];

describe("entraînement à grande échelle — corpus ML externes it154", () => {
  it("le corpus est substantiel et traçable (étiquettes [ml:dépôt])", () => {
    expect(TAILLE_CORPUS_ML_IT154).toBeGreaterThanOrEqual(1000);
    expect(CORPUS_ML_EXTERNES_IT154.length).toBe(TAILLE_CORPUS_ML_IT154);
    const etiquettes = new Set(
      CORPUS_ML_EXTERNES_IT154.map((p: PaireLangage) => /^\[ml:[^\]]+\]/.exec(p.reponse)?.[0] ?? "absent"),
    );
    etiquettes.delete("absent");
    // les 9 dépôts sont représentés
    for (const depot of ["kandinsky-5", "diffusers", "PixArt-alpha", "litgpt", "espnet", "StyleTTS2", "audiocraft", "torchtune", "Megatron-LM"]) {
      expect(etiquettes.has(`[ml:${depot}]`)).toBe(true);
    }
    console.info("[grande échelle] tailles corpus:", PRESENCE_CORPUS.map(([n, t]) => `${n}=${t}`).join(" · "));
  });

  it("entraîne le cortex sur TOUS les corpus durables en temps borné", () => {
    const cortex = new CortexLangagierGen3();
    const debut = performance.now();
    const stats: StatsApprentissageLangage[] = [
      cortex.apprendre(CORPUS_CODE_WEB_SOURCES_REELLES),
      cortex.apprendre(CORPUS_IMAGE_AUDIO_OPEN_SOURCE),
      cortex.apprendre(CORPUS_MULTIDOMAINE_IT153),
      cortex.apprendre(CORPUS_ML_EXTERNES_IT154),
    ];
    const dureeMs = performance.now() - debut;
    const ajoutees = stats.reduce((s, st) => s + st.pairesAjoutees, 0);
    // idempotence : un second passage n'ajoute RIEN (corpus durable déterministe)
    const stats2 = cortex.apprendre(CORPUS_ML_EXTERNES_IT154);
    expect(stats2.pairesAjoutees).toBe(0);
    expect(ajoutees).toBeGreaterThanOrEqual(3000);
    // borne raisonnable pour un boot CPU (sandbox 2 cœurs / VPS 1,9 Go) :
    expect(dureeMs).toBeLessThan(120_000);
    console.info(
      `[grande échelle] entraînement réel : ${ajoutees} paires apprises en ${(dureeMs / 1000).toFixed(1)} s`,
    );
  });

  it("RESTITUTION réelle du savoir ML — génération d'images", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(CORPUS_ML_EXTERNES_IT154);
    const questions = [
      "Comment fonctionne un modèle de diffusion pour générer une image ?",
      "Qu'est-ce qu'un DiT diffusion transformer ?",
      "À quoi sert le scheduler DDIM dans la génération d'image ?",
    ];
    const succes = questions.filter((q) => {
      const r = cortex.repondre(q);
      return r && /diffus|denois|laten|transformer|scheduler|noise|schedule/i.test(r.texte);
    });
    expect(succes.length).toBeGreaterThanOrEqual(1);
  });

  it("RESTITUTION réelle du savoir ML — audio et TTS", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(CORPUS_ML_EXTERNES_IT154);
    const r = cortex.repondre("Comment fonctionne StyleTTS2 pour la synthèse vocale ?")
      ?? cortex.repondre("Comment générer de la musique avec MusicGen ?")
      ?? cortex.repondre("Que fait espnet pour la reconnaissance vocale ?");
    expect(r).not.toBeNull();
    expect(r!.texte).toMatch(/\[ml:(StyleTTS2|audiocraft|espnet)\]/);
  });

  it("RESTITUTION réelle du savoir ML — entraînement de LLM", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(CORPUS_ML_EXTERNES_IT154);
    const r = cortex.repondre("Comment faire un finetune LoRA d'un modèle de langage ?")
      ?? cortex.repondre("À quoi sert le parallélisme tensoriel dans Megatron-LM ?");
    expect(r).not.toBeNull();
    expect(/lora|finetune|fine-tune|tensor|parallel|megatron|litgpt|torchtune/i.test(r!.texte)).toBe(true);
  });
});
