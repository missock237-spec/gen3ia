import { NextResponse } from "next/server";

import { sessionOrdinateur } from "@/lib/ordinateur/session-serveur";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/ordinateur/consigne — soumet une consigne à l'orchestrateur.
 *  Sans pont configuré : 503 honnête (aucune action simulée). */
export async function POST(request: Request): Promise<NextResponse> {
  const session = sessionOrdinateur();
  if (!session) {
    return NextResponse.json(
      {
        ok: false,
        detail:
          "aucun pont ordinateur configuré (GEN3IA_PONT_ORDINATEUR_URL) — lancez scripts/pont-ordinateur.mjs sur votre machine, puis configurez l'URL du pont",
      },
      { status: 503 },
    );
  }
  const { consigne } = (await request.json()) as { consigne?: string };
  if (!consigne?.trim()) {
    return NextResponse.json({ ok: false, detail: "consigne vide" }, { status: 400 });
  }
  const resultat = await session.traiterConsigne(consigne.trim());
  return NextResponse.json({ ok: true, ...resultat, audit: session.entreesAudit() });
}
