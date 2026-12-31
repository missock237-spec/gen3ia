/**
 * SESSION SERVEUR ORDINATEUR — l'instance gen3 côté serveur qui pilote le
 * pont local de l'utilisateur (GEN3IA_PONT_ORDINATEUR_URL).
 *
 * Le transport attaque l'API HTTP du pont (scripts/pont-ordinateur.mjs) :
 * capture → POST /capture (via /action), actions → POST /action. Sans URL
 * de pont configurée, la session est HONNÊTEMENT indisponible (aucune
 * action simulée : on ne prétend pas contrôler une machine fantôme).
 */
import { OrchestrateurOrdinateur, type TransportOrdinateur } from "./orchestrateur-ordinateur";

export function pontConfigure(): boolean {
  return Boolean(process.env.GEN3IA_PONT_ORDINATEUR_URL);
}

function transportHttp(urlBase: string): TransportOrdinateur {
  const appel = async (route: string, corps: unknown) => {
    const r = await fetch(`${urlBase}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
      signal: AbortSignal.timeout(60_000),
    });
    return (await r.json()) as Record<string, unknown>;
  };
  return {
    async capture() {
      const r = await appel("/action", { type: "capture" });
      return { octets: Number(r.octets ?? 0), description: "capture écran utilisateur (pont local)" };
    },
    async extraireTexte() {
      const r = await appel("/action", { type: "extraire-texte" });
      return String(r.texte ?? "");
    },
    async cliquer(x: number, y: number) {
      await appel("/action", { type: "clic", params: { x, y } });
    },
    async saisir(texte: string) {
      await appel("/action", { type: "saisir", params: { texte } });
    },
    async touche(touche: string) {
      await appel("/action", { type: "touche", params: { touche } });
    },
    async defiler(px: number) {
      await appel("/action", { type: "defiler", params: { px } });
    },
    async naviguer(url: string) {
      await appel("/action", { type: "naviguer", params: { url } });
    },
  };
}

/** La confirmation humaine passe par le pont : POST /confirmation — la page
 *  live l'appelle pour chaque action en attente. Ici, côté gen3, la
 *  confirmation est TOUJOURS false par défaut (le silence ne vaut jamais
 *  oui) ; seule la décision explicite de l'utilisateur (via la page) la
 *  débloque côté pont. */
async function confirmationDefaut(): Promise<boolean> {
  return false;
}

/** Singleton de session (un orchestrateur par process serveur). */
declare global {
  var __sessionOrdinateurGen3ia: OrchestrateurOrdinateur | undefined;
}

export function sessionOrdinateur(): OrchestrateurOrdinateur | null {
  if (!pontConfigure()) return null;
  if (!globalThis.__sessionOrdinateurGen3ia) {
    const urlBase = process.env.GEN3IA_PONT_ORDINATEUR_URL!.replace(/\/$/, "");
    globalThis.__sessionOrdinateurGen3ia = new OrchestrateurOrdinateur(
      transportHttp(urlBase),
      confirmationDefaut,
      24,
      `ord-${Date.now().toString(36)}`,
    );
  }
  return globalThis.__sessionOrdinateurGen3ia;
}
