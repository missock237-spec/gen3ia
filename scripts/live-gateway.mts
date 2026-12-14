/**
 * GEN3IA LIVE GATEWAY — POINT D'ENTRÉE PM2 (miroir de genapi-daemon.mts).
 *
 * Serveur WebSocket (:8787) qui relie les clients installés (PC Windows/
 * macOS/Linux via @nut-tree/nut-js, téléphones Android via le pont ADB) au
 * cerveau gen3 : flux d'écran, actions souris/clavier/touch, HITL, relais
 * « voir en direct » vers l'application Next (jeton interne partagé).
 *
 *   pm2 start ecosystem.config.cjs --env production   # app gen3ia-live-gateway
 *
 * Variables requises (fichier .env.genapi chargé ici, ou environnement PM2) :
 *   NODE_OPTIONS=--conditions=react-server  # neutralise le garde server-only
 *   FIREBASE_PROJECT_ID / CLIENT_EMAIL / PRIVATE_KEY  (Firestore sessions Live)
 *   LIVE_GATEWAY_PORT=8787
 *   GEN3IA_LIVE_RELAY_TOKEN=…   # identique côté Next (ecosystem.config.cjs)
 */
import path from "node:path";

// Chargement de .env.genapi sans dépendance dotenv — n'écrase JAMAIS une
// variable déjà présente (l'environnement PM2 prime, ex. GEN3IA_LIVE_RELAY_TOKEN).
const CHEMIN_ENV = path.resolve(process.cwd(), ".env.genapi");
try {
  const contenu = await import("node:fs").then((fs) => fs.promises.readFile(CHEMIN_ENV, "utf8"));
  for (const ligne of contenu.split(/\r?\n/)) {
    const propre = ligne.trim();
    if (!propre || propre.startsWith("#")) continue;
    const egal = propre.indexOf("=");
    if (egal === -1) continue;
    const cle = propre.slice(0, egal).trim();
    let valeur = propre.slice(egal + 1).trim();
    if ((valeur.startsWith('"') && valeur.endsWith('"')) || (valeur.startsWith("'") && valeur.endsWith("'"))) {
      valeur = valeur.slice(1, -1);
    }
    if (process.env[cle] === undefined) process.env[cle] = valeur;
  }
  console.log("[live-gateway] .env.genapi chargé.");
} catch {
  console.log("[live-gateway] .env.genapi absent — variables attendues dans l'environnement PM2.");
}

// Neutralise le garde server-only hors Next (même convention que le daemon).
if (!process.env.NODE_OPTIONS?.includes("react-server")) {
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --conditions=react-server`.trim();
}

const { startLiveGateway } = await import("@/lib/live/gateway");
const port = startLiveGateway();
console.log(`[live-gateway] gateway Live démarré sur :${port} — relais voir-en-direct ${process.env.GEN3IA_LIVE_RELAY_TOKEN ? "ACTIF" : "inactif (jeton absent)"}`);
