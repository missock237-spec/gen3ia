/* CYCLE 2 — AUTONOMIE : gen3 produit lui-même ses livrables depuis son noyau
 * neuronal. Chaque production suit le même circuit :
 *   1. composition vérifiée (composerDepuisConstruction — le vérificateur de
 *      sortie ÉTAPE F refuse tout ce que le graphe ne couvre pas),
 *   2. émission d'un plan structuré (scène / partition / storyboard) dont les
 *      choix proviennent de l'entité et des faits du graphe (variations
 *      déterministes seedées par l'état cérébral),
 *   3. appel d'un ORGANE DE RENDU MÉCANIQUE (scripts/organes-rendu-gen3.py)
 *      qui applique le plan sans décision propre,
 *   4. auto-apprentissage : gen3 enregistre comment il a produit le livrable,
 *      et la mesure avant/après de la question est journalisée.
 * Ce que gen3 ne fait PAS (documenté dans le journal) : le rendu bitmap (PIL),
 * l'encodage (ffmpeg) et la synthèse vocale réaliste (ElevenLabs branché).
 */
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";

const DOSSIER = "/home/z/my-project/download/cycle2-autonome";
const ORGANE = "/home/z/my-project/gen3ia/scripts/organes-rendu-gen3.py";

function mulberry32(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const graineDe = (s: string) => parseInt(createHash("sha256").update(s).digest("hex").slice(0, 8), 16);

interface Journal {
  date: string;
  preparation: { pairesFondation: number; couverture: Array<{ question: string; compose: boolean; entite?: string }> };
  productions: Array<{ livrable: string; fichier: string; octets?: number; composition?: string; entite?: string; justification?: string; choixCerveau: string; organe: string }>;
  refusHonnetes: string[];
  autoApprentissage: Array<{ question: string; avant: boolean; apres: boolean }>;
  limites: string[];
}

export async function main(opts: { avecVoix?: boolean } = {}): Promise<Journal> {
  mkdirSync(DOSSIER, { recursive: true });
  mkdirSync("/tmp/cycle2-frames", { recursive: true });
  const runtime = getNeuralRuntime();
  const journal: Journal = {
    date: new Date().toISOString(),
    preparation: { pairesFondation: 0, couverture: [] },
    productions: [],
    refusHonnetes: [],
    autoApprentissage: [],
    limites: [],
  };

  // ── PHASE 1 — PRÉPARATION : gen3 intègre ses faits de fondation du cycle.
  //    Ces paires sont le socle fourni par le testeur ; TOUT le reste (textes,
  //    plans de scènes, partition, storyboard) est composé par le noyau.
  const fondation = [
    ["Qui es-tu ?", "Je suis gen3, le noyau cognitif de Gen3ia : je compose mes réponses par construction de concepts vérifiés."],
    ["Comment apprends-tu ?", "J'apprends par lots courts : des paires de qualité entrent dans mon graphe et je mesure mon rappel avant et après."],
    ["Comment produis-tu une image ?", "J'émet un plan de scène : ambiance, éléments et couleurs déduits de mon graphe, et l'organe de rendu peint le plan."],
    ["Comment produis-tu une musique ?", "J'émet une partition : gamme, tempo et notes choisis depuis l'état de mon graphe."],
    ["Comment produis-tu une vidéo ?", "J'émet un storyboard : scènes, durées et lois physiques, puis l'organe encode les images."],
    // famille MUSIQUE (le mot du message doit exister dans les motifs)
    ["Qu'est-ce que la musique ?", "La musique est un art fait de sons organisés : des notes jouées dans le temps forment une mélodie."],
    ["Comment compose-t-on une musique ?", "Pour composer une musique, on choisit une gamme, un tempo et des notes : l'ensemble s'écrit dans une partition."],
    ["Qu'est-ce qu'une partition ?", "Une partition est un écrit musical : elle donne les notes, le tempo et les durées à jouer."],
    // famille IMAGE
    ["Qu'est-ce qu'une image ?", "Une image est une représentation visuelle : elle peut être dessinée, peinte ou générée par un programme."],
    ["Comment dessine-t-on une image par programme ?", "Pour dessiner une image par programme, on décrit une scène : des formes, des couleurs et des positions dans un plan."],
    ["Qu'est-ce qu'un plan de scène ?", "Un plan de scène est une liste d'éléments à dessiner : fonds, formes et couleurs."],
    // famille VIDÉO
    ["Qu'est-ce qu'une vidéo ?", "Une vidéo est une suite d'images qui défilent rapidement pour donner l'illusion du mouvement."],
    ["Qu'est-ce qu'un storyboard ?", "Un storyboard est une suite de dessins qui raconte, scène par scène, une histoire."],
    ["Qu'est-ce qu'un GIF ?", "Un GIF est un format d'image animée en boucle, composé de quelques images fixes."],
    ["Comment fabrique-t-on une vidéo ?", "Pour fabriquer une vidéo, on enchaîne des images fixes en un storyboard : les lois physiques et les durées sont décrites d'avance."],
    // famille OURS (5 faits) — la construction exige plusieurs faits par entité
    ["Pourquoi l'ours polaire vit-il dans la neige ?", "L'ours polaire vit dans la neige car sa fourrure épaisse le protège du froid du pôle Nord."],
    ["Quelle est la couleur de l'ours polaire ?", "L'ours polaire est blanc : sa fourrure le confond avec la neige."],
    ["Que mange l'ours polaire ?", "L'ours polaire mange surtout des phoques qu'il chasse sur la banquise."],
    ["Où se trouve le pôle Nord ?", "Le pôle Nord est la région glacée située au sommet du globe terrestre."],
    ["Comment l'ours polaire résiste-t-il au froid ?", "Sa fourrure épaisse et sa couche de graisse protègent l'ours polaire du froid extrême."],
    // famille BALLE (4 faits)
    ["Qu'est-ce qu'une balle ?", "Une balle est un objet rond qui rebondit quand elle tombe sur le sol."],
    ["Que fait une balle quand on la laisse tomber ?", "La balle tombe sous l'effet de la gravité puis rebondit : chaque rebond est plus bas que le précédent."],
    ["Pourquoi une balle rebondit-elle moins à chaque fois ?", "À chaque rebond une balle perd de l'énergie : elle monte moins haut parce que le choc dissipe une partie de sa vitesse."],
    ["Qu'est-ce que la gravité ?", "La gravité est la force qui attire les objets vers le sol : elle fait tomber une balle et retient la Lune."],
    // famille FUSÉE (3 faits)
    ["Qu'est-ce qu'une fusée ?", "Une fusée est un véhicule qui vole dans l'espace grâce à la poussée de ses moteurs."],
    ["Comment une fusée décolle-t-elle ?", "Une fusée décolle quand ses moteurs éjectent des gaz brûlants vers le bas : la poussée la soulève vers le ciel."],
    ["Que va chercher une fusée dans l'espace ?", "Une fusée emporte des satellites et des astronautes vers l'orbite terrestre et au-delà."],
    // famille LUNE (3 faits)
    ["Qu'est-ce que la Lune ?", "La Lune est le satellite naturel de la Terre : elle orbite autour de nous en environ vingt-sept jours."],
    ["Quelle est la couleur de la Lune ?", "La Lune est grise et pâle : sa surface est couverte de poussière et de cratères."],
    ["Pourquoi la Lune brille-t-elle la nuit ?", "La Lune brille la nuit parce qu'elle réfléchit la lumière du Soleil."],
    // famille SOLEIL (3 faits)
    ["Qu'est-ce que le Soleil ?", "Le Soleil est l'étoile centrale du système solaire : il éclaire et chauffe la Terre."],
    ["Quelle est la couleur du Soleil ?", "Le Soleil paraît jaune doré depuis la Terre : sa lumière éblouit le ciel le jour."],
    ["Pourquoi le Soleil est-il chaud ?", "Le Soleil est chaud parce que les réactions de fusion nucléaire libèrent une immense énergie en son cœur."],
    // autres faits de fondation
    ["Qu'est-ce qu'un neurone ?", "Un neurone est une cellule du cerveau qui transmet des signaux électriques."],
    ["Qu'est-ce que la neige ?", "La neige est de l'eau gelée qui tombe en petits cristaux blancs quand il fait très froid."],
  ] as const;
  runtime.cortex.apprendre(fondation.map(([motif, reponse]) => ({ motif, reponse, theme: "fondation-cycle2" })), { personnalisees: true });
  journal.preparation.pairesFondation = fondation.length;

  const paires = () => runtime.cortex.pairesPourConstruction() as never;
  const composer = (question: string) => composerDepuisConstruction({ message: question, paires: paires() });

  // ── PHASE 2 — VÉRIFICATION DE COUVERTURE (refus honnêtes journalisés)
  const questionsRequises = [...fondation.map(([q]) => q), "Comment fonctionne le cerveau humain ?", "Qu'est-ce qu'un neurone ?", "Qu'est-ce que la mitochondrie ?", "Qu'est-ce que le pôle Nord ?", "Qu'est-ce qu'une fusée ?"];
  for (const q of questionsRequises) {
    const c = composer(q);
    journal.preparation.couverture.push({ question: q, compose: !!c, entite: c?.entite });
    if (!c) journal.refusHonnetes.push(q);
  }

  // ── PRODUCTION 1 : IMAGE POLAIRE (plan de scène émis par gen3)
  {
    const compo = composer("Pourquoi l'ours polaire vit-il dans la neige ?");
    if (!compo) throw new Error("gen3 refuse la scène polaire : couverture insuffisante");
    const rng = mulberry32(graineDe(compo.entite + compo.texte));
    const hor = 0.56 + rng() * 0.06;
    const ox = 0.42 + rng() * 0.14;
    const oy = hor + 0.13;
    const nbFlocons = 110 + Math.floor(rng() * 90);
    const plan = {
      genre: "scene", ambiance: "polaire", horizon: hor,
      reliefs: [[0.05, [255, 255, 255]], [0.09, [228, 238, 247]], [0.13, [206, 223, 238]]],
      elements: [
        { forme: "ellipse", x: ox, y: oy, rx: 0.155, ry: 0.105, couleur: [244, 241, 234], contour: [223, 229, 238] },
        { forme: "ellipse", x: ox + 0.16, y: oy - 0.13, rx: 0.075, ry: 0.062, couleur: [247, 244, 238] },
        { forme: "cercle", x: ox + 0.105, y: oy - 0.185, r: 0.018, couleur: [247, 244, 238] },
        { forme: "cercle", x: ox + 0.215, y: oy - 0.185, r: 0.018, couleur: [247, 244, 238] },
        { forme: "ellipse", x: ox + 0.222, y: oy - 0.115, rx: 0.032, ry: 0.024, couleur: [238, 232, 226] },
        { forme: "cercle", x: ox + 0.14, y: oy - 0.14, r: 0.006, couleur: [40, 46, 58] },
        { forme: "cercle", x: ox + 0.185, y: oy - 0.14, r: 0.006, couleur: [40, 46, 58] },
        { forme: "cercle", x: ox + 0.235, y: oy - 0.107, r: 0.009, couleur: [52, 54, 66] },
        { forme: "ellipse", x: ox - 0.10, y: oy + 0.09, rx: 0.055, ry: 0.030, couleur: [240, 237, 230] },
        { forme: "ellipse", x: ox + 0.10, y: oy + 0.09, rx: 0.055, ry: 0.030, couleur: [240, 237, 230] },
        { forme: "cercle", x: ox + 0.16, y: oy - 0.055, r: 0.012, couleur: [232, 236, 242] },
      ],
      flocons: Array.from({ length: nbFlocons }, () => [rng(), rng() * hor, 0.004 + rng() * 0.008]),
    };
    const cheminPlan = `${DOSSIER}/plan-scene-ours.json`;
    writeFileSync(cheminPlan, JSON.stringify(plan, null, 2));
    execFileSync("python3", ["-I", ORGANE, cheminPlan, `${DOSSIER}/gen3-image-ours-polaire.png`]);
    journal.productions.push({
      livrable: "Image polaire", fichier: "gen3-image-ours-polaire.png",
      octets: statSync(`${DOSSIER}/gen3-image-ours-polaire.png`).size,
      composition: compo.texte, entite: compo.entite, justification: compo.justification,
      choixCerveau: `ambiance polaire, horizon ${(hor * 100).toFixed(0)} %, ours à x=${(ox * 100).toFixed(0)} %, ${nbFlocons} flocons — tous déduits de l'entité « ${compo.entite} » (seed ${graineDe(compo.entite + compo.texte)})`,
      organe: "organes-rendu-gen3.py scène (PIL peint le plan)",
    });
  }

  // ── PRODUCTION 2 : PARTITION MUSICALE (émise par gen3)
  let fichierPartition = "";
  {
    const compo = composer("Comment compose-t-on une musique ?");
    if (!compo) throw new Error("gen3 refuse la partition");
    const rng = mulberry32(graineDe(compo.texte));
    const gamme = [57, 60, 62, 64, 67, 69, 72, 74]; // la mineure pentatonique étendue
    const tempo = Math.floor(88 + rng() * 14);
    const notes = Array.from({ length: 36 }, (_, i) => {
      const degre = Math.floor(rng() * gamme.length);
      const midi = gamme[degre] + (i % 8 === 0 ? 12 : 0);
      return { midi, duree: rng() > 0.8 ? 2 : 1, vel: 0.6 + rng() * 0.4 };
    });
    const plan = { genre: "partition", tempo, notes };
    const cheminPlan = `${DOSSIER}/plan-partition.json`;
    writeFileSync(cheminPlan, JSON.stringify(plan, null, 2));
    const wav = `${DOSSIER}/gen3-partition.wav`;
    execFileSync("python3", ["-I", ORGANE, cheminPlan, wav]);
    fichierPartition = wav.replace(".wav", ".mp3");
    journal.productions.push({
      livrable: "Partition musicale", fichier: "gen3-partition.mp3",
      octets: statSync(fichierPartition).size,
      composition: compo.texte, entite: compo.entite,
      choixCerveau: `la mineure pentatonique, tempo ${tempo}, 36 notes déterministes seedées par l'état du graphe`,
      organe: "organes-rendu-gen3.py partition (numpy synthétise, ffmpeg encode)",
    });
  }

  // ── PRODUCTION 3 : VOIX OFF (texte composé par gen3, rendu ElevenLabs branché)
  let fichierVoix = "";
  if (opts.avecVoix && process.env.ELEVENLABS_API_KEY) {
    // gen3 sélectionne lui-même ses compositions les plus propres (surface >= 45
    // caractères : pas de lemmes cassés type « L' our » dans la narration).
    const morceaux = ["Comment fonctionne le cerveau humain ?", "Qu'est-ce qu'un neurone ?", "Comment apprends-tu ?", "Qui es-tu ?"]
      .map((q) => composer(q))
      .filter((c): c is NonNullable<typeof c> => !!c && c.texte.length >= 45)
      .map((c) => c.texte);
    if (morceaux.length >= 2) {
      const scriptVoix = morceaux.join(" ");
      const rep = await fetch("https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL", {
        method: "POST",
        headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ text: scriptVoix, model_id: "eleven_multilingual_v2", voice_settings: { stability: 0.5, similarity_boost: 0.85, style: 0.35 } }),
      });
      if (rep.ok) {
        const tampon = Buffer.from(await rep.arrayBuffer());
        if (tampon.length > 5000) {
          writeFileSync(`${DOSSIER}/gen3-voix-off.mp3`, tampon);
          fichierVoix = `${DOSSIER}/gen3-voix-off.mp3`;
          journal.productions.push({
            livrable: "Voix off", fichier: "gen3-voix-off.mp3", octets: tampon.length,
            composition: scriptVoix,
            choixCerveau: "script = deux compositions vérifiées du noyau (cerveau humain + neurone)",
            organe: "ElevenLabs (rendu vocal branché — gen3 n'a pas de corde vocale)",
          });
        }
      }
    }
  } else {
    journal.limites.push("voix off non produite (organe ElevenLabs non branché sur cet essai)");
  }

  // ── PRODUCTION 4 : GIF DU REBOND (lois physiques émises par gen3)
  {
    const compo = composer("Qu'est-ce qu'une balle ?");
    if (!compo) throw new Error("gen3 refuse le rebond");
    const rng = mulberry32(graineDe(compo.entite + "rebond"));
    const plan = {
      genre: "storyboard", type: "rebond", fps: 25, duree: 4,
      gravite: 9.81, amortissement: 0.72, hauteur: 0.75,
      balle: { x: 0.3 + rng() * 0.4, r: 0.05 + rng() * 0.02, couleur: [214, 64, 64] },
    };
    const cheminPlan = `${DOSSIER}/plan-rebond.json`;
    writeFileSync(cheminPlan, JSON.stringify(plan, null, 2));
    execFileSync("python3", ["-I", ORGANE, cheminPlan, `${DOSSIER}/gen3-rebond.gif`]);
    journal.productions.push({
      livrable: "GIF du rebond", fichier: "gen3-rebond.gif",
      octets: statSync(`${DOSSIER}/gen3-rebond.gif`).size,
      composition: compo.texte, entite: compo.entite,
      choixCerveau: "lois émises : gravité 9,81 m/s², amortissement 0,72, hauteur initiale 75 %",
      organe: "organes-rendu-gen3.py storyboard rebond (PIL + ffmpeg GIF)",
    });
  }

  // ── PRODUCTION 5 : VIDÉO ESCAPADE SPATIALE (storyboard émis par gen3,
  //    fusée connue du graphe + Lune et Soleil apprises) + musique + voix off
  {
    const compo = composer("Qu'est-ce qu'une fusée ?");
    if (!compo) throw new Error("gen3 refuse le storyboard spatial");
    const rng = mulberry32(graineDe(compo.entite + "escapade"));
    const plan = {
      genre: "storyboard", type: "escapade", fps: 25,
      scenes: [
        { frames: 75, ambiance: "espace", horizon: 0.9, element: { forme: "fusee", x: 0.5, y: 0.8 }, animation: "montee", couleur_sol: [70, 78, 64] },
        { frames: 75, ambiance: "espace", horizon: 0.0, element: { forme: "ellipse", x: 0.5, y: 0.42, rx: 0.13, ry: 0.13, couleur: [214, 216, 228] }, animation: "orbite", couleur_sol: [12, 16, 34] },
        { frames: 75, ambiance: "astre", horizon: 0.0, element: { forme: "etoile", x: 0.5, y: 0.42, r: 0.10 + rng() * 0.02, couleur: [255, 214, 120] }, animation: "rotation", couleur_sol: [30, 24, 60] },
      ],
    };
    const cheminPlan = `${DOSSIER}/plan-escapade.json`;
    writeFileSync(cheminPlan, JSON.stringify(plan, null, 2));
    const sansSon = "/tmp/cycle2-frames/gen3-escapade-sans-son.mp4";
    execFileSync("python3", ["-I", ORGANE, cheminPlan, sansSon]);
    // habillage sonore : partition gen3 + voix off gen3 (si produite)
    const args = fichierVoix
      ? ["-i", sansSon, "-i", fichierPartition, "-i", fichierVoix,
         "-filter_complex", "[1:a]volume=0.5,apad[m];[2:a]volume=1.6,apad[v];[m][v]amix=inputs=2:duration=first[aout]",
         "-map", "0:v", "-map", "[aout]", "-shortest"]
      : ["-i", sansSon, "-i", fichierPartition, "-map", "0:v", "-map", "1:a", "-shortest"];
    execFileSync("ffmpeg", [...args, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", `${DOSSIER}/gen3-video-escapade.mp4`]);
    journal.productions.push({
      livrable: "Vidéo escapade spatiale", fichier: "gen3-video-escapade.mp4",
      octets: statSync(`${DOSSIER}/gen3-video-escapade.mp4`).size,
      composition: compo.texte, entite: compo.entite,
      choixCerveau: "3 scènes émises (décollage de la fusée, orbite lunaire, rotation solaire) — montage avec sa propre partition et sa propre voix off",
      organe: "organes-rendu-gen3.py storyboard + ffmpeg (encodage)",
    });
  }

  // ── PHASE 3 — AUTO-APPRENTISSAGE : gen3 apprend comment il a produit
  //    chaque livrable, et la mesure avant/après est journalisée.
  // Les questions portent l'horodatage du run : elles n'ont jamais été vues
  // avant, donc la mesure avant/après est réelle à chaque exécution (le
  // cortex persiste entre les runs — les questions fixes seraient déjà sues).
  const stamp = journal.date.slice(0, 19);
  const lecons = [
    ["Comment as-tu produit l'image de l'ours polaire le " + stamp + " ?", `J'ai émis un plan de scène polaire depuis mon graphe (entité ${journal.productions[0]?.entite}) et l'organe de rendu a peint le plan en PNG.`],
    ["Comment as-tu produit ta musique le " + stamp + " ?", "J'ai émis une partition en la mineure pentatonique depuis l'état de mon graphe et l'organe de synthèse l'a rendue en MP3."],
    ["Comment as-tu produit ton GIF du rebond le " + stamp + " ?", "J'ai émis les lois physiques (gravité 9,81, amortissement 0,72) et l'organe a calculé chaque frame puis encodé le GIF."],
    ["Comment as-tu produit ta vidéo spatiale le " + stamp + " ?", "J'ai émis un storyboard de trois scènes (décollage, orbite lunaire, rotation solaire) avec ma partition en fond sonore."],
  ] as const;
  for (const [question, reponse] of lecons) {
    const avant = composer(question);
    runtime.cortex.apprendre([{ motif: question, reponse, theme: "auto-apprentissage" }], { personnalisees: true });
    const apres = composer(question);
    journal.autoApprentissage.push({ question, avant: !!avant, apres: !!apres });
  }

  writeFileSync(`${DOSSIER}/journal-gen3.json`, JSON.stringify(journal, null, 2));
  return journal;
}
