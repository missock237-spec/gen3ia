import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyFirebaseAuth } from "@/lib/firebase/auth-server";
import { assertLiveSessionOwner, modifierActionEnAttente, recordLiveEvent } from "@/lib/live/repository";
import { LiveActionSchema } from "@/lib/live/types";

type Params = { params: Promise<{ id: string; actionId: string }> };

/**
 * MODIFICATION D'ACTION (HITL avancé) : le propriétaire édite les arguments
 * d'une action EN ATTENTE de validation (coordonnées, texte, direction…) puis
 * peut l'approuver dans la foulée. Garde identique à /approve : owner-only,
 * transactionnel, refuse si l'action n'est plus pending.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const token = await verifyFirebaseAuth(request);
    const { id, actionId } = await params;
    const body = z.object({ action: LiveActionSchema }).parse(await request.json());
    await assertLiveSessionOwner(id, token.uid);
    await modifierActionEnAttente(id, actionId, token.uid, body.action);
    await recordLiveEvent(id, { type: "action.modified", actionId, ownerId: token.uid });
    return NextResponse.json({ ok: true, actionId, action: body.action });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to modify live action";
    const status = /access denied|unauthorized|token/i.test(message) ? 401 : /not found|expired/i.test(message) ? 404 : 409;
    return NextResponse.json({ error: message }, { status });
  }
}
