#!/usr/bin/env node
/**
 * PONT ORDINATEUR — le programme qui tourne SUR l'ordinateur de
 * l'utilisateur et exécute réellement les actions de gen3.
 *
 * PRÉREQUIS (ordinateur de l'utilisateur) :
 *   npm i playwright && npx playwright install chromium
 *   node scripts/pont-ordinateur.mjs --port 8799
 *
 * gen3 (VPS) configure GEN3IA_PONT_ORDINATEUR_URL=http://<machine>:8799 —
 * son orchestrateur envoie les actions ici. Le pont est le SEUL exécutant.
 *
 * DOUBLE GARDE DESTRUCTIVE :
 *  · côté gen3 : la garde du protocole exige la confirmation humaine ;
 *  · côté pont : une action destructive reste EN ATTENTE jusqu'à
 *    POST /confirmation {id, ok:true} (l'utilisateur confirme localement,
 *    ou depuis la page live gen3). Rien ne s'exécute sans les deux.
 *
 * OBSERVATION TEMPS RÉEL : GET /flux (SSE) diffuse chaque capture et
 * action — la page app/ordinateur (ou un simple navigateur sur
 * http://localhost:8799/flux) montre ce que gen3 fait, en direct.
 */
import http from "node:http";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const arg = (nom, defaut) => {
  const i = args.indexOf(`--${nom}`);
  return i >= 0 ? args[i + 1] : defaut;
};
const port = Number(arg("port", "8799"));
const visible = arg("visible", "1") !== "0"; // --visible 0 : headless

// ── Navigateur réel (Playwright) ────────────────────────────────────────────
const navigateur = await chromium.launch({ headless: !visible });
const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 800 } });
const page = await contexte.newPage();
const pagePromise = page.goto("https://exemple.fr", { waitUntil: "domcontentloaded" });
await pagePromise.catch(() => {});

// ── File d'attente des actions destructives (double garde) ──────────────────
const enAttente = new Map(); // id → { action, resolve }

const DESTRUCTIVES = new Set(["supprimer", "payer", "envoyer", "commande-shell", "formater"]);
let compteur = 0;
const evenements = []; // journal live (SSE)
function publier(e) {
  e.horodatage = new Date().toISOString();
  evenements.push(e);
  if (evenements.length > 500) evenements.shift();
  console.log("[pont]", e.type, e.detail ?? "");
}

async function executer(action) {
  const { type, params = {} } = action;
  switch (type) {
    case "capture": {
      const buffer = await page.screenshot({ type: "png" });
      publier({ type: "capture", detail: `${buffer.length} octets` });
      return { ok: true, octets: buffer.length, image: buffer.toString("base64") };
    }
    case "extraire-texte": {
      const texte = await page.evaluate(() => document.body?.innerText?.slice(0, 8000) ?? "");
      return { ok: true, texte };
    }
    case "naviguer":
      await page.goto(String(params.url), { waitUntil: "domcontentloaded", timeout: 30_000 });
      publier({ type: "naviguer", detail: String(params.url) });
      return { ok: true };
    case "clic":
      await page.mouse.click(Number(params.x), Number(params.y));
      publier({ type: "clic", detail: `${params.x},${params.y}` });
      return { ok: true };
    case "saisir":
      await page.keyboard.type(String(params.texte), { delay: 30 });
      publier({ type: "saisir", detail: String(params.texte).slice(0, 60) });
      return { ok: true };
    case "touche":
      await page.keyboard.press(String(params.touche));
      publier({ type: "touche", detail: String(params.touche) });
      return { ok: true };
    case "defiler":
      await page.mouse.wheel(0, Number(params.px));
      return { ok: true };
    case "attendre":
      await page.waitForTimeout(Number(params.ms ?? 500));
      return { ok: true };
    case "supprimer":
    case "payer":
    case "envoyer":
    case "commande-shell":
    case "formater":
      // DESTRUCTIVE — mise en attente jusqu'à confirmation humaine locale.
      compteur += 1;
      const id = `d${compteur}`;
      publier({ type: "attente-confirmation", detail: `${type} (${id})` });
      return await new Promise((resolve) => {
        enAttente.set(id, { action, resolve });
        setTimeout(() => {
          if (enAttente.has(id)) {
            enAttente.delete(id);
            resolve({ ok: false, detail: "confirmation absente — action annulée (90 s)" });
          }
        }, 90_000);
      });
    default:
      return { ok: false, detail: `type inconnu : ${type}` };
  }
}

// ── Serveur HTTP local ──────────────────────────────────────────────────────
const serveur = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const corps = await new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
  const repondre = (code, objet) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(objet));
  };
  if (url.pathname === "/sante") return repondre(200, { ok: true, page: page.url(), visible });
  if (url.pathname === "/action") {
    try {
      const action = JSON.parse(corps || "{}");
      const r = await executer(action);
      return repondre(200, r);
    } catch (e) {
      return repondre(200, { ok: false, detail: e.message });
    }
  }
  if (url.pathname === "/confirmation") {
    const { id, ok } = JSON.parse(corps || "{}");
    const attente = enAttente.get(String(id));
    if (!attente) return repondre(404, { ok: false, detail: "aucune action en attente" });
    enAttente.delete(String(id));
    if (ok) {
      publier({ type: "confirmee", detail: String(id) });
      const r = await executer(attente.action);
      attente.resolve(r);
    } else {
      publier({ type: "refusee", detail: String(id) });
      attente.resolve({ ok: false, detail: "refusée par l'utilisateur" });
    }
    return repondre(200, { ok: true });
  }
  if (url.pathname === "/flux") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    res.write(`data: ${JSON.stringify({ type: "connecte", detail: `${evenements.length} évts en mémoire` })}\n\n`);
    let vu = 0;
    const timer = setInterval(() => {
      while (vu < evenements.length) {
        res.write(`data: ${JSON.stringify(evenements[vu])}\n\n`);
        vu += 1;
      }
    }, 700);
    req.on("close", () => clearInterval(timer));
    return;
  }
  repondre(404, { ok: false, detail: "route inconnue" });
});

serveur.listen(port, "127.0.0.1", () => {
  console.log(`[pont] à l'écoute sur http://127.0.0.1:${port} (visible=${visible})`);
  console.log("[pont] flux temps réel : http://127.0.0.1:" + port + "/flux");
});
