/**
 * MOTEUR OCR LOCAL — tesseract.js (wasm empaqueté npm, exécution 100 % VPS).
 *
 * BRANCHE l'adaptateur gen3 (lib/live/vision/ocr-engine.ts via
 * definirMoteurOcrLocal) : les captures Live deviennent de vrais textes LUS
 * (boutons, titres, menus, champs, messages d'erreur) avec zones et
 * confiance — la base d'une description exacte de l'écran et d'actions
 * ciblées (coordonnées issues du contenu, jamais fabriquées).
 *
 * HONNÊTETÉ : aucune donnée ne quitte le serveur (wasm npm + traineddata
 * provisionné au déploiement dans GEN3IA_OCR_LANG_PATH, défaut
 * /opt/gen3ia/var/ocr). Si les données de langue sont absentes →
 * indisponible avec raison claire — JAMAIS de texte inventé.
 */
import { access, mkdir } from "node:fs/promises";
import path from "node:path";
import type { ElementInterfaceOcr, MoteurOcrLocal, TexteOcr, ZoneOcr } from "./ocr-engine";

const LANG_PATH = process.env.GEN3IA_OCR_LANG_PATH || "/opt/gen3ia/var/ocr";
const LANGUES = process.env.GEN3IA_OCR_LANGUES || "fra+eng";
const DONNEES_MIN_OCTETS = 200_000; // tessdata_fast fra ≈ 1,2 Mo — un fichier plus petit est corrompu

export class MoteurTesseract implements MoteurOcrLocal {
  readonly nom = "tesseract.js-local";

  private worker: import("tesseract.js").Worker | null = null;
  private initPromesse: Promise<import("tesseract.js").Worker> | null = null;
  private cheminLangues = "";

  /** Données de langue présentes et plausibles ? (fra.traineddata etc.) */
  private async donneesLangueDisponibles(): Promise<boolean> {
    for (const langue of LANGUES.split("+")) {
      const fichier = path.join(LANG_PATH, `${langue.trim()}.traineddata`);
      try {
        await access(fichier);
        // La taille est vérifiée par le provisionnement au déploiement ; ici
        // on exige au moins l'existence — un fichier vide produit une
        // erreur tesseract captée ci-dessous (indisponible honnête).
        this.cheminLangues = LANG_PATH;
      } catch {
        return false;
      }
    }
    return true;
  }

  private async initialiser(): Promise<import("tesseract.js").Worker> {
    if (this.worker) return this.worker;
    if (this.initPromesse) return this.initPromesse;
    this.initPromesse = (async () => {
      const tesseract = await import("tesseract.js");
      // langPath local : AUCUN téléchargement au runtime (données provisionnées).
      const ouvrier = await tesseract.createWorker(LANGUES, 1, {
        langPath: this.cheminLangues,
        gzip: false,
        cachePath: LANG_PATH,
        logger: () => {}, // silence : pas de bruit de progression dans les logs pm2
      });
      this.worker = ouvrier;
      return ouvrier;
    })();
    return this.initPromesse;
  }

  async lireTexte(jpeg: Buffer): Promise<{ textes: TexteOcr[]; elementsInterface?: ElementInterfaceOcr[]; confiance: number }> {
    if (!(await this.donneesLangueDisponibles())) {
      throw new Error(`données de langue OCR absentes (${LANG_PATH}) — provisionnées au déploiement`);
    }
    const ouvrier = await this.initialiser();
    // tesseract.js v6 : la structure `blocks` n'est REMPLIE que si demandée
    // dans les options de sortie (P0-vision 2026-12-22, mesuré : défaut =
    // texte seul → parcours(blocks) ne trouvait AUCUN mot malgré une
    // confiance de 0,79-0,95).
    const resultat = await ouvrier.recognize(jpeg, {}, { blocks: true, text: true });
    const data = resultat.data as unknown as {
      text?: string;
      confidence?: number;
      blocks?: Array<Record<string, unknown>> | null;
    };

    const textes: TexteOcr[] = [];
    const elements: ElementInterfaceOcr[] = [];

    // Collecte défensive des mots + boîtes : la structure de sortie varie
    // entre versions de tesseract.js (blocks/paragraphs/lines/words).
    const mots: Array<{ texte: string; confiance: number; boite: ZoneOcr }> = [];
    const parcours = (noeud: unknown, profondeur = 0) => {
      if (!noeud || typeof noeud !== "object" || profondeur > 6) return;
      const objet = noeud as Record<string, unknown>;
      const bbox = objet.bbox as { x0?: number; y0?: number; x1?: number; y1?: number } | undefined;
      const texte = typeof objet.text === "string" ? objet.text : undefined;
      if (bbox && typeof texte === "string" && texte.trim()) {
        const x0 = Math.max(0, Math.round(bbox.x0 ?? 0));
        const y0 = Math.max(0, Math.round(bbox.y0 ?? 0));
        const x1 = Math.max(x0, Math.round(bbox.x1 ?? x0));
        const y1 = Math.max(y0, Math.round(bbox.y1 ?? y0));
        mots.push({
          texte: texte.trim(),
          confiance: Math.min(1, Math.max(0, (typeof objet.confidence === "number" ? objet.confidence : 60) / 100)),
          boite: { x: x0, y: y0, largeur: x1 - x0, hauteur: y1 - y0 },
        });
      }
      for (const cle of ["blocks", "paragraphs", "lines", "words", "symbols"]) {
        const enfants = objet[cle];
        if (Array.isArray(enfants)) for (const enfant of enfants) parcours(enfant, profondeur + 1);
      }
    };
    if (Array.isArray(data.blocks)) for (const bloc of data.blocks) parcours(bloc);

    // Repli HONNÊTE : si la structure blocs reste vide (variante de version)
    // mais que le texte complet a été lu, il est transmis comme UNE ligne
    // pleine image — jamais inventé, jamais écarté silencieusement.
    if (textes.length === 0 && typeof data.text === "string" && data.text.trim().length >= 2) {
      const contenu = data.text.replace(/\s+/g, " ").trim();
      textes.push({
        contenu: contenu.slice(0, 300),
        zone: { x: 0, y: 0, largeur: 0, hauteur: 0 },
        confiance: Math.min(1, Math.max(0, (data.confidence ?? 60) / 100)),
      });
    }

    // Fusion des mots voisins en LIGNES lisibles (même bande verticale ±8 px)
    // : le cerveau reçoit des phrases réelles, pas un nuage de mots.
    type MotLu = { texte: string; confiance: number; boite: ZoneOcr };
    const tri: MotLu[] = [...mots].sort((a, b) => a.boite.y - b.boite.y || a.boite.x - b.boite.x);
    let ligneEnCours: MotLu[] = [];
    const lignes: MotLu[][] = [];
    for (const mot of tri) {
      const reference = ligneEnCours[0];
      if (reference && Math.abs(mot.boite.y - reference.boite.y) > 8) {
        lignes.push([...ligneEnCours]);
        ligneEnCours = [];
      }
      ligneEnCours.push(mot);
    }
    if (ligneEnCours.length > 0) lignes.push(ligneEnCours);

    for (const ligne of lignes) {
      const contenu = ligne.map((m) => m.texte).join(" ").replace(/\s+/g, " ").trim();
      if (contenu.length < 2) continue;
      const x0 = Math.min(...ligne.map((m) => m.boite.x));
      const y0 = Math.min(...ligne.map((m) => m.boite.y));
      const x1 = Math.max(...ligne.map((m) => m.boite.x + m.boite.largeur));
      const y1 = Math.max(...ligne.map((m) => m.boite.y + m.boite.hauteur));
      const confiance = ligne.reduce((s, m) => s + m.confiance, 0) / ligne.length;
      const zone = { x: x0, y: y0, largeur: x1 - x0, hauteur: y1 - y0 };
      textes.push({ contenu: contenu.slice(0, 300), zone, confiance: Math.round(confiance * 100) / 100 });

      // Classification d'éléments d'interface par mots-clés (contenu RÉEL lu).
      const bas = contenu.toLowerCase();
      let type: ElementInterfaceOcr["type"] | null = null;
      if (/^(annuler|ok|envoyer|valider|continuer|suivant|précédent|retour|créer|connexion|se connecter|save|envoyer|search|rechercher|fermer|supprimer|ajouter|oui|non)\b/.test(bas)) type = "bouton";
      else if (/erreur|error|échec|invalid|incorrect|required|obligatoire|impossible/i.test(bas)) type = "message-erreur";
      else if (/^(fichier|edition|édition|affichage|insertion|outils|aide|menu|profil|paramètres|settings)\b/.test(bas)) type = "menu";
      else if (/^(nom|email|mot de passe|password|téléphone|adresse|rechercher|pseudo|utilisateur)\b/.test(bas)) type = "champ";
      if (type) {
        elements.push({ type, texte: contenu.slice(0, 120), zone, confiance: Math.round(confiance * 100) / 100 });
      }
    }

    const confiance = data.confidence ? Math.min(1, data.confidence / 100) : textes.length > 0 ? 0.6 : 0;
    return { textes: textes.slice(0, 40), elementsInterface: elements.slice(0, 20), confiance };
  }
}

/** Provisionnement vérifiable : les données doivent exister et être plausibles. */
export async function verifierProvisionnementOcr(): Promise<{ ok: boolean; raison?: string }> {
  try {
    await mkdir(LANG_PATH, { recursive: true });
    for (const langue of LANGUES.split("+")) {
      const fichier = path.join(LANG_PATH, `${langue.trim()}.traineddata`);
      const stat = await (await import("node:fs/promises")).stat(fichier).catch(() => null);
      if (!stat || stat.size < DONNEES_MIN_OCTETS) {
        return { ok: false, raison: `${fichier} absent ou trop petit — provisionner tessdata_fast au déploiement` };
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, raison: e instanceof Error ? e.message : "provisionnement OCR illisible" };
  }
}
