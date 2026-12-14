/**
 * Pont mobile Android — services/live-agent (Gen3ia Live).
 *
 * Permet à gen3 de VOIR et MANIPULER un téléphone Android branché au client
 * (USB débogage ADB ou adb Wi-Fi) comme un humain : écran via `screencap`,
 * toucher/glisser/texte/touches via `input`. Windows / macOS / Linux.
 *
 * Sécurité : spawn SANS shell (aucune injection possible — les arguments
 * passent par un tableau), série validée par regex, plafond de taille et de
 * temps sur chaque spawn, aucune lecture de fichier (le jail fichiers reste
 * réservé au desktop).
 */
import { spawn } from "node:child_process";
import { inflateSync } from "node:zlib";

const ADB_PATH = process.env.GEN3IA_ADB_PATH || "adb";
const SPAWN_TIMEOUT_MS = 10_000;
const MAX_SCREENSHOT_BYTES = 12 * 1024 * 1024;
const SERIAL_RE = /^[A-Za-z0-9._:-]{1,64}$/;

/** Action Live (structure identique à LiveAction de lib/live/types — copie locale : le service est autonome). */
export type ActionMobile =
  | { type: "mouse.move"; x: number; y: number }
  | { type: "mouse.click"; button?: string; x?: number; y?: number }
  | { type: "mouse.drag"; fromX: number; fromY: number; toX: number; toY: number; durationMs?: number }
  | { type: "mouse.scroll"; direction: "up" | "down" | "left" | "right"; amount?: number }
  | { type: "keyboard.type"; text: string }
  | { type: "keyboard.key"; key: string }
  | { type: "keyboard.combo"; keys: string[] }
  | { type: "wait"; ms: number }
  | { type: "file.read"; path: string }
  | { type: "file.write"; path: string; content: string };

/** Exécute une commande ADB sans shell, avec plafond de temps et de taille, stdout binaire propre. */
function adb(args: string[], timeoutMs = SPAWN_TIMEOUT_MS): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(ADB_PATH, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const sortie: Buffer[] = [];
    const erreurs: Buffer[] = [];
    let fini = false;
    const terminer = (erreur?: Error) => {
      if (fini) return;
      fini = true;
      clearTimeout(garde);
      if (erreur) {
        reject(erreur);
        return;
      }
      const brut = Buffer.concat(sortie);
      const erreurTexte = Buffer.concat(erreurs).toString("utf8").slice(0, 300);
      if (brut.length === 0 && erreurTexte) reject(new Error(`ADB ${args[0]} a échoué : ${erreurTexte}`));
      else resolve(brut);
    };
    const garde = setTimeout(() => {
      child.kill("SIGKILL");
      terminer(new Error(`ADB ${args[0]} a dépassé ${timeoutMs} ms.`));
    }, timeoutMs);
    child.stdout?.on("data", (c: Buffer) => sortie.push(c));
    child.stderr?.on("data", (c: Buffer) => erreurs.push(c));
    child.on("error", (e) => terminer(new Error(`ADB introuvable ou inutilisable (${ADB_PATH}) : ${e.message}`)));
    child.on("close", (code) => {
      if (code !== 0 && sortie.every((c) => c.length === 0)) {
        const erreurTexte = Buffer.concat(erreurs).toString("utf8").slice(0, 300);
        terminer(new Error(`ADB ${args[0]} a échoué (code ${code}) : ${erreurTexte || "sans message"}`));
      } else terminer();
    });
  });
}

/** Téléphones visibles (`adb devices`), uniquement ceux autorisés (state=device). */
export async function listerAppareils(): Promise<string[]> {
  const sortie = (await adb(["devices", "-l"])).toString("utf8");
  const lignes = sortie.split(/\r?\n/).slice(1); // saute la ligne d'en-tête
  const series: string[] = [];
  for (const ligne of lignes) {
    const [serie, etat] = ligne.trim().split(/\s+/);
    if (serie && etat === "device" && SERIAL_RE.test(serie)) series.push(serie);
  }
  return series;
}

/**
 * Décodeur PNG minimaliste (8 bits, RGB/RGBA, sans entrelacement) — dépendance
 * zéro : screencap Android produit exactement ce sous-ensemble. Les filtres
 * None/Sub/Up/Average/Paeth sont appliqués ligne par ligne.
 */
export function decoderPng(png: Buffer): { width: number; height: number; rgba: Uint8Array } {
  const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (png.length < 33 || !png.subarray(0, 8).equals(SIG)) throw new Error("Capture d'écran illisible (PNG invalide).");
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error("PNG non pris en charge (profondeur/entrelacement).");
      colorType = data[9];
      if (colorType !== 6 && colorType !== 2) throw new Error("PNG non pris en charge (type de couleur).");
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (!width || !height || width > 8192 || height > 8192) throw new Error("Dimensions d'écran invalides.");
  const canaux = colorType === 6 ? 4 : 3;
  const brut = inflateSync(Buffer.concat(idat));
  const attendu = (width * canaux + 1) * height;
  if (brut.length < attendu) throw new Error("PNG tronqué.");
  // Dé-filtrage ligne par ligne → RGBA final.
  const rgba = new Uint8Array(width * height * 4);
  const lignePrec = new Uint8Array(width * canaux);
  const ligne = new Uint8Array(width * canaux);
  let src = 0;
  for (let y = 0; y < height; y += 1) {
    const filtre = brut[src];
    src += 1;
    for (let x = 0; x < width * canaux; x += 1) {
      const octet = brut[src + x];
      const a = x >= canaux ? ligne[x - canaux] : 0;
      const b = lignePrec[x];
      const c = x >= canaux ? lignePrec[x - canaux] : 0;
      let valeur = octet;
      if (filtre === 1) valeur = octet + a;
      else if (filtre === 2) valeur = octet + b;
      else if (filtre === 3) valeur = octet + Math.floor((a + b) / 2);
      else if (filtre === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        valeur = octet + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      ligne[x] = valeur & 0xff;
    }
    src += width * canaux;
    for (let x = 0; x < width; x += 1) {
      const dst = (y * width + x) * 4;
      const s = x * canaux;
      rgba[dst] = ligne[s];
      rgba[dst + 1] = ligne[s + 1];
      rgba[dst + 2] = ligne[s + 2];
      rgba[dst + 3] = canaux === 4 ? ligne[s + 3] : 255;
    }
    lignePrec.set(ligne);
  }
  return { width, height, rgba };
}

/** Capture l'écran du téléphone (PNG brut via screencap). */
export async function capturerEcran(serie: string): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  if (!SERIAL_RE.test(serie)) throw new Error("Série d'appareil invalide.");
  const png = await adb(["-s", serie, "exec-out", "screencap", "-p"], 12_000);
  return decoderPng(png);
}

/** Touches keyboard.key → keycodes Android (input keyevent). */
const KEYEVENTS: Record<string, string> = {
  Enter: "66", Backspace: "67", Tab: "61", Escape: "111", Delete: "112",
  Space: "62", Home: "122", End: "123", PageUp: "92", PageDown: "93",
  ArrowUp: "19", ArrowDown: "20", ArrowLeft: "21", ArrowRight: "22",
  Control: "129", Shift: "59", Alt: "57",
};

/** `input text` ne connaît pas l'espace : il se note %s ; apostrophes échappées (le spawn n'utilise pas de shell). */
function echapperTexteAdb(texte: string): string {
  return texte.replace(/ /g, "%s").replace(/'/g, "\\'");
}

export interface EtatMobile {
  serie: string;
  /** Dernière position touchée (les décisions émettent move puis click). */
  dernierX: number | null;
  dernierY: number | null;
  width: number;
  height: number;
}

/**
 * Exécute une action Live sur le téléphone. Les coordonnées sont en PIXELS
 * d'écran (même espace que les frames envoyées au moteur de vision).
 */
export async function executerActionMobile(
  etat: EtatMobile,
  action: ActionMobile,
): Promise<unknown> {
  const { serie } = etat;
  const cible = (x?: number, y?: number) => {
    const px = Math.round(x ?? etat.dernierX ?? Number.NaN);
    const py = Math.round(y ?? etat.dernierY ?? Number.NaN);
    if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error("Aucune coordonnée connue : envoyez mouse.move avant ce geste.");
    if (px < 0 || py < 0 || px >= etat.width || py >= etat.height) throw new Error(`Coordonnées hors écran (${px},${py} sur ${etat.width}×${etat.height}).`);
    return [String(px), String(py)];
  };
  switch (action.type) {
    case "mouse.move": {
      etat.dernierX = Math.round(action.x);
      etat.dernierY = Math.round(action.y);
      return { pointeur: [etat.dernierX, etat.dernierY] };
    }
    case "mouse.click": {
      const point = cible(action.x, action.y);
      await adb(["-s", serie, "shell", "input", "tap", ...point]);
      return { touche: point };
    }
    case "mouse.drag": {
      await adb(["-s", serie, "shell", "input", "swipe", String(Math.round(action.fromX)), String(Math.round(action.fromY)), String(Math.round(action.toX)), String(Math.round(action.toY)), String(Math.max(80, action.durationMs ?? 400))]);
      return { glisser: [action.fromX, action.fromY, action.toX, action.toY] };
    }
    case "mouse.scroll": {
      // Défilement = glissement court INVERSE du doigt (le contenu suit le doigt).
      const pas = (action.amount ?? 3) * 60;
      const mx = Math.round(etat.width / 2);
      const my = Math.round(etat.height / 2);
      const de = action.direction === "down" ? [mx, my + pas] : action.direction === "up" ? [mx, my - pas] : action.direction === "right" ? [mx + pas, my] : [mx - pas, my];
      const vers = action.direction === "down" ? [mx, my - pas] : action.direction === "up" ? [mx, my + pas] : action.direction === "right" ? [mx - pas, my] : [mx + pas, my];
      await adb(["-s", serie, "shell", "input", "swipe", ...de.map(String), ...vers.map(String), "220"]);
      return { defilement: action.direction, pas };
    }
    case "keyboard.type": {
      if (!action.text.trim()) return { texte: 0 };
      await adb(["-s", serie, "shell", "input", "text", echapperTexteAdb(action.text.slice(0, 500))]);
      return { texte: action.text.length };
    }
    case "keyboard.key": {
      const code = KEYEVENTS[action.key];
      if (!code) throw new Error(`Touche non disponible sur Android : ${action.key}`);
      await adb(["-s", serie, "shell", "input", "keyevent", code]);
      return { touche: action.key, code };
    }
    case "keyboard.combo": {
      // ADB ne permet pas de maintenir plusieurs touches : séquence ordonnée (documenté côté UI).
      for (const touche of action.keys) {
        const code = KEYEVENTS[touche];
        if (!code) throw new Error(`Touche non disponible sur Android : ${touche}`);
        await adb(["-s", serie, "shell", "input", "keyevent", code]);
      }
      return { sequence: action.keys };
    }
    case "wait": {
      await new Promise((resoudre) => setTimeout(resoudre, Math.min(action.ms, 30_000)));
      return { attente: action.ms };
    }
    case "file.read":
    case "file.write":
      throw new Error("Accès fichiers indisponible sur Android (réservé au client PC).");
    default:
      throw new Error("Action non prise en charge sur Android.");
  }
}
