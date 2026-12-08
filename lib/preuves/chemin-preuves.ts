/**
 * DESTINATION DES PREUVES — portable par construction.
 *
 * Plusieurs tests et bancs écrivent leurs preuves JSON dans le dossier de
 * téléchargement de la machine de travail. Le chemin absolu d'une seule
 * machine (sandbox) a cassé la CI (ENOENT au copyFile sur le runner).
 * Désormais : premier emplacement EXISTANT parmi les candidats, sinon
 * var/preuves (toujours créable). Jamais de chemin absolu inventé.
 */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const CANDIDATS = [
  "/home/z/my-project/download", // sandbox de travail (si présent)
  join(process.cwd(), "download"), // dépôt local
  join(process.cwd(), "var", "preuves"), // repli CI toujours créable
];

export function destinationPreuves(): string {
  for (const candidat of CANDIDATS) {
    if (existsSync(candidat)) {
      mkdirSync(candidat, { recursive: true });
      return candidat;
    }
  }
  const repli = join(process.cwd(), "var", "preuves");
  mkdirSync(repli, { recursive: true });
  return repli;
}
