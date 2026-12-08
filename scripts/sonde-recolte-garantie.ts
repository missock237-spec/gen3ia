/** Sonde : garantie de récolte réelle hors web (conditions CI simulées). */
import { recolter } from "../lib/agent-entraineur/recolte";

async function principale(): Promise<void> {
const lacunes = [
  {
    theme: "domaine-inconnu-xyz",
    requetesRecherche: ["zzz qwerty inconnu xyzzy"],
    motsCles: ["zzzqwertyxyz"],
  } as never,
];
const r = await recolter(lacunes);
console.log(JSON.stringify({ bruts: r.bruts, acceptes: r.acceptes, pertinents: r.pertinents, sources: r.sources }));
if (r.pertinents === 0) {
  console.error("ECHEC : récolte vide même avec corpus-general");
  process.exit(1);
}
console.log("OK : la récolte n'est jamais vide");
}

void principale();
