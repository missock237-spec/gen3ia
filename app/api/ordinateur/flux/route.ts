import { sessionOrdinateur } from "@/lib/ordinateur/session-serveur";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/ordinateur/flux — flux SSE des événements temps réel :
 *  l'utilisateur voit chaque capture, décision, verdict et action pendant
 *  qu'ils se produisent. Sans pont : message honnête en SSE. */
export async function GET(): Promise<Response> {
  const session = sessionOrdinateur();
  const flux = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      const envoyer = (objet: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(objet)}\n\n`));
        } catch {
          // flux fermé — l'abonné est parti
        }
      };
      if (!session) {
        envoyer({
          type: "indisponible",
          detail: "aucun pont configuré (GEN3IA_PONT_ORDINATEUR_URL) — gen3 n'a rien à observer",
        });
        controller.close();
        return;
      }
      envoyer({ type: "connecte", detail: "flux temps réel gen3 ↔ pont" });
      const desabonner = session.abonnerFlux(envoyer);
      // audit complet au départ (reprise de vue)
      envoyer({ type: "audit", entrees: session.entreesAudit() });
      const fin = setTimeout(() => {
        desabonner();
        controller.close();
      }, 600_000); // flux de 10 min max — la page se reconnecte (EventSource)
      try {
        (controller as unknown as { ___fin?: typeof fin }).___fin = fin;
      } catch {
        // pas critique
      }
    },
    cancel() {
      // EventSource déconnecté — le setTimeout clôturera proprement
    },
  });
  return new Response(flux, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
