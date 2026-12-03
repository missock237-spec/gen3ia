#!/usr/bin/env node
/** Vérification de la LIVRAISON DIRECTE audio (scénario 3 tours — Task 123) :
 *  le message assistant ne porte PLUS de lien markdown (expirable) ; l'audio
 *  est livré par l'ARTEFACT audio (storagePath = clé R2 permanente) que le
 *  lecteur intégré du fil résout en URL signée à la demande. */
const BASE = process.env.BASE_URL || "https://gen3ia.online";
const API_KEY = process.env.GEN3IA_E2E_FIREBASE_API_KEY || "";
const EMAIL = `check-audio-${Date.now()}@gen3ia.test`;

(async () => {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: process.env.GEN3IA_E2E_PASSWORD || "", returnSecureToken: true }),
  });
  const a = await r.json();
  const s = await fetch(`${BASE}/api/auth/session`, { method: "POST", headers: { authorization: `Bearer ${a.idToken}` } });
  const cookie = (s.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");

  const conv = await fetch(`${BASE}/api/workspace/conversations`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ title: "Check livraison audio directe" }),
  }).then((x) => x.json());
  const conversationId = conv.conversation?.id ?? conv.id;

  const send = (message) =>
    fetch(`${BASE}/api/workspace/conversations/${conversationId}/messages`, {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ message }),
    }).then((x) => x.json());

  await send("Peut tu me générer un audio de 5s");
  const tour2 = await send("Bienvenue à tous dans cette présentation");
  const msg = tour2.assistantMessage ?? {};
  console.log("CONTENU COMPLET DU MESSAGE ASSISTANT:");
  console.log(JSON.stringify(msg.content, null, 2));
  console.log("\nLien markdown expirable ABSENT (attendu):", !/\[Écouter l'audio\]\(https?:\/\//.test(msg.content ?? ""));
  console.log("Artefacts audio (livraison directe — storagePath permanent):", JSON.stringify((tour2.artifacts ?? []).filter((x) => x.type === "audio").map((x) => ({ type: x.type, storagePath: x.storagePath })), null, 2));
})();
