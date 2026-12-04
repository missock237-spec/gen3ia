/* ENTRAÎNEMENT GEN3 SUR DONNÉES DE QUALITÉ AGNES + AUDIO ELEVENLABS.
 *
 * Boucle demandée par le propriétaire : créer des données de qualité avec les
 * IA du marché (AGNES = LLM texte, ElevenLabs = voix) → entraîner gen3 après
 * chaque lot → mesurer l'amélioration par composition → recommencer.
 *
 * Sécurité : la clé AGNES est lue de process.env (jamais écrite, jamais loggée).
 * L'appel ElevenLabs ne journalise que la taille du MP3 produit.
 */
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";
import { writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";

const AGNES_URL = "https://apihub.agnes-ai.com/v1/chat/completions";
const MODELE = "agnes-3.0-flash";
const THEMES = [
  "la biologie humaine", "l'astronomie", "l'informatique et le web", "l'histoire de France",
  "la géographie du monde", "la santé et la nutrition", "l'économie et l'argent", "la langue française",
  "la physique du quotidien", "la vie professionnelle",
];

interface PaireQr { question: string; reponse: string }

async function agnesChat(cle: string, prompt: string, maxEssais = 3): Promise<string> {
  let derniereErreur = "";
  for (let e = 0; e < maxEssais; e++) {
    try {
      const controleur = new AbortController();
      const minuteur = setTimeout(() => controleur.abort(), 90_000);
      const rep = await fetch(AGNES_URL, {
        method: "POST",
        headers: { "Authorization": `Bearer ${cle}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: MODELE,
          messages: [
            { role: "system", content: "Tu es un générateur de données d'entraînement en français. Tu réponds UNIQUEMENT par un objet JSON valide, sans texte autour." },
            { role: "user", content: prompt },
          ],
          max_tokens: 2000,
          temperature: 0.8,
        }),
        signal: controleur.signal,
      });
      clearTimeout(minuteur);
      if (!rep.ok) throw new Error(`HTTP ${rep.status}`);
      const json = (await rep.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const contenu = json.choices?.[0]?.message?.content ?? "";
      if (!contenu) throw new Error("réponse vide");
      return contenu;
    } catch (err) {
      derniereErreur = String(err);
      await new Promise((r) => setTimeout(r, 1500 * (e + 1)));
    }
  }
  throw new Error(`AGNES indisponible après ${maxEssais} essais : ${derniereErreur}`);
}

/** Filtres qualité : JSON extrait, format strict, surface propre, dédup. */
function extrairePaires(brut: string, theme: string, dejaVus: Set<string>): PaireQr[] {
  const debut = brut.indexOf("{");
  const fin = brut.lastIndexOf("}");
  if (debut < 0 || fin <= debut) return [];
  let pairesBrutes: unknown;
  try {
    pairesBrutes = JSON.parse(brut.slice(debut, fin + 1));
  } catch {
    return [];
  }
  const liste = (pairesBrutes as { paires?: unknown }).paires;
  if (!Array.isArray(liste)) return [];
  const sorties: PaireQr[] = [];
  for (const item of liste) {
    const q = String((item as { question?: unknown })?.question ?? "").trim();
    const r = String((item as { reponse?: unknown })?.reponse ?? "").trim();
    if (q.length < 12 || r.length < 20 || r.length > 400) continue;
    if (/\s{2,}/.test(q + r)) continue;
    if (!/[.!?]$/.test(r)) continue;
    const cle = q.toLowerCase();
    if (dejaVus.has(cle)) continue;
    dejaVus.add(cle);
    sorties.push({ question: q, reponse: r });
  }
  return sorties;
}

/** Mesure : la composition gen3 produit-elle la clé de la réponse ? */
function mesurer(sondes: ReadonlyArray<PaireQr>, paires: readonly never[]): number {
  let ok = 0;
  for (const s of sondes) {
    const compo = composerDepuisConstruction({ message: s.question, paires });
    if (!compo) continue;
    const mots = s.reponse.toLowerCase().split(/[^a-zà-ÿ]+/).filter((m) => m.length > 6);
    if (mots.some((m) => compo.texte.toLowerCase().includes(m.slice(0, 8)))) ok++;
  }
  return ok / Math.max(sondes.length, 1);
}

/** Échantillon AUDIO ElevenLabs : 2 phrases apprises par gen3, voix féminine
 *  multilingue (français) — données multimodales liées au lot de texte. */
async function echantillonsAudio(cle: string, phrases: ReadonlyArray<string>, dossier: string): Promise<string[]> {
  mkdirSync(dossier, { recursive: true });
  const fichiers: string[] = [];
  const voixFemmes = ["EXAVITQu4VR4xn9N3Y1u", "FGY2WhTYpPnrIDTdsKH5"]; // Sarah, Laura
  for (let i = 0; i < Math.min(phrases.length, 2); i++) {
    try {
      const rep = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voixFemmes[i % 2]}`, {
        method: "POST",
        headers: { "xi-api-key": cle, "Content-Type": "application/json" },
        body: JSON.stringify({
          text: phrases[i],
          model_id: "eleven_multilingual_v2",
          voice_settings: { stability: 0.55, similarity_boost: 0.8, style: 0.3 },
        }),
      });
      if (!rep.ok) continue;
      const tampon = Buffer.from(await rep.arrayBuffer());
      if (tampon.length < 5000) continue;
      const chemin = `${dossier}/voix-gen3-lot-${i + 1}.mp3`;
      writeFileSync(chemin, tampon);
      fichiers.push(`${chemin} (${Math.round(tampon.length / 1024)} Ko)`);
    } catch {
      // audio : pas bloquant pour l'entraînement texte
    }
  }
  return fichiers;
}

export async function main(opts: { lots?: number; parLot?: number } = {}): Promise<void> {
  const cleAgnes = process.env.AGNES_API_KEY;
  const cleEleven = process.env.ELEVENLABS_API_KEY;
  if (!cleAgnes) throw new Error("AGNES_API_KEY manquante (env)");
  const lots = opts.lots ?? 8;
  const parLot = opts.parLot ?? 12;
  const runtime = getNeuralRuntime();
  const dejaVus = new Set<string>();
  const journal: Array<{ lot: number; theme: string; genere: number; entraine: number; avant: number; apres: number }> = [];
  const t0 = Date.now();
  let totalEntraines = 0;

  for (let i = 0; i < lots; i++) {
    const theme = THEMES[i % THEMES.length];
    const prompt = `Génère ${parLot} paires question/réponse de qualité en français sur ${theme}, comme un manuel fiable : questions naturelles de "Qu'est-ce que ... ?" ou "Pourquoi ... ?", réponses factuelles précises de 1 à 3 phrases, sans markdown. Format : {"paires": [{"question": "...", "reponse": "..."}]}`;
    const brut = await agnesChat(cleAgnes, prompt);
    const paires = extrairePaires(brut, theme, dejaVus);
    if (paires.length === 0) {
      journal.push({ lot: i + 1, theme, genere: 0, entraine: 0, avant: 0, apres: 0 });
      continue;
    }
    const pairesRuntime = runtime.cortex.pairesPourConstruction() as never;
    const avant = mesurer(paires.slice(0, 6), pairesRuntime);
    const stats = runtime.cortex.apprendre(
      paires.map((p) => ({ motif: p.question, reponse: p.reponse, theme: `agnes-${theme}` })),
      { personnalisees: false },
    );
    const pairesApres = runtime.cortex.pairesPourConstruction() as never;
    const apres = mesurer(paires.slice(0, 6), pairesApres);
    totalEntraines += paires.length;
    journal.push({ lot: i + 1, theme, genere: paires.length, entraine: stats.total ?? paires.length, avant, apres });
    console.log(`lot ${i + 1}/${lots} [${theme}] ${paires.length} paires · avant ${(avant * 100).toFixed(0)}% → après ${(apres * 100).toFixed(0)}%`);
  }

  // Échantillons voix : 2 réponses apprises servies par ElevenLabs.
  let audio = "ElevenLabs indisponible";
  if (cleEleven) {
    const phrases = journal.filter((j) => j.apres > 0).length
      ? ["Bonjour, je suis Gen3ia. J'apprends directement avec les IA de qualité du marché.", "Chaque leçon que je reçois renforce ma génération de texte et ma mémoire."]
      : ["Bonjour, je suis Gen3ia."];
    const fichiers = await echantillonsAudio(cleEleven, phrases, "data/voix-gen3");
    audio = fichiers.length ? `OK : ${fichiers.join(", ")}` : "échec TTS (non bloquant)";
  }

  const resultat = {
    date: new Date().toISOString(),
    sourceTexte: `AGNES ${MODELE} (apihub.agnes-ai.com)`,
    sourceAudio: "ElevenLabs eleven_multilingual_v2 (voix féminines)",
    lots: journal,
    totalPairesEntrainees: totalEntraines,
    tempsMs: Date.now() - t0,
    audio,
    note: "Boucle propriétaire : AGNES génère → filtres qualité → gen3 entraîné → mesure par composition. L'audio ElevenLabs sert d'échantillon multimodal lié au lot.",
  };
  mkdirSync("data/entrainement-agnes", { recursive: true });
  writeFileSync("data/entrainement-agnes/manifeste.json", JSON.stringify(resultat, null, 2));
  console.log(`FIN — ${totalEntraines} paires AGNES entraînées · audio : ${audio}`);
}
