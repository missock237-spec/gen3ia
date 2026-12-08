/**
 * SONDE GÉNÉRATION PHOTORÉALISTE RÉELLE (professeur média, HF) — relance 478451.
 * Génère 1 image + 1 voix via les fournisseurs réels si disponibles ;
 * journal honnête (disponible / indisponible avec la raison).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { professeurImageDisponibleAsync, professeurImage, professeurVoix } from "../lib/neural/professeur-media";

async function principale(): Promise<void> {
  const rapport: Record<string, unknown> = { date: new Date().toISOString(), job: "478451-relance" };

  const imgDispo = await professeurImageDisponibleAsync().catch((e) => String(e));
  rapport.imageDisponible = imgDispo;
  if (imgDispo === true) {
    try {
      const t0 = Date.now();
      const rendu = await professeurImage({
        prompt: "Portrait photoréaliste d'une chercheuse africaine en laboratoire, lumière naturelle dorée, regard concentré",
      });
      const chemin = join(process.cwd(), "var", "rapports", "image-photorealiste-relance.jpg");
      writeFileSync(chemin, rendu.buffer);
      rapport.image = { genere: true, octets: rendu.buffer.length, mime: rendu.mime, chemin, ms: Date.now() - t0, meta: rendu.meta };
    } catch (e) {
      rapport.image = { genere: false, erreur: String(e).slice(0, 200) };
    }
  } else {
    rapport.image = { genere: false, raison: `professeur indisponible : ${imgDispo}` };
  }

  try {
    const t0 = Date.now();
    const renduVoix = await professeurVoix({
      texte: "Bonjour. La vérification de la relance quatre mille sept cent quarante et un confirme la chaîne multimodale de gen3.",
      sexe: "feminin",
    } as never);
    const detail = renduVoix as { buffer?: Buffer; chemin?: string; mime?: string } | undefined;
    let cheminVoix: string | null = null;
    if (detail?.buffer) {
      cheminVoix = join(process.cwd(), "var", "rapports", "voix-photoreal-relance.mp3");
      writeFileSync(cheminVoix, detail.buffer);
    }
    rapport.voix = {
      genere: Boolean(detail?.buffer),
      octets: detail?.buffer?.length ?? null,
      chemin: cheminVoix,
      mime: detail?.mime ?? null,
      ms: Date.now() - t0,
    };
  } catch (e) {
    rapport.voix = { genere: false, erreur: String(e).slice(0, 200) };
  }

  const cheminRapport = join(process.cwd(), "var", "rapports", "sonde-photoreal-relance.json");
  mkdirSync(join(process.cwd(), "var", "rapports"), { recursive: true });
  writeFileSync(cheminRapport, JSON.stringify(rapport, null, 1), "utf8");
  console.log(JSON.stringify(rapport, null, 1));
}

void principale();
