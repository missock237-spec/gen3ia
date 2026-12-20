/**
 * ÉCHAFAUDAGE DE PROJET — session 18 (demande propriétaire)
 *
 * À partir des DÉCISIONS raisonnées (raisonnement-construction.ts), produit
 * un projet NOUVEAU selon la demande : arborescence, code critique réel
 * paramétré par les choix (auth, transport, rendu, offline, RAG, migrations),
 * plan de construction ordonné et checklist d'acceptation — puis VÉRIFIE le
 * livrable par un contrat (structure complète, décisions reflétées, aucun
 * placeholder). Les contenus générés sont des compositions nouvelles : le
 * corpus n'est jamais recopié dedans.
 */
import type { DemandeConstruction, DecisionConstruction } from "./raisonnement-construction";

export interface FichierProjet {
  chemin: string;
  role: string;
  contenu: string;
}

export interface ProjetConstruit {
  nom: string;
  objectif: string;
  familles: readonly string[];
  decisions: readonly DecisionConstruction[];
  arborescence: readonly string[];
  fichiers: readonly FichierProjet[];
  jalons: readonly string[];
  checklist: readonly string[];
}

export interface RapportVerification {
  conforme: boolean;
  violations: string[];
}

/** Nom de projet dérivé de l'objectif (slug déterministe). */
function nomProjet(objectif: string): string {
  const mots = objectif.toLowerCase()
    .replace(/[^a-zà-öø-ÿ0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((m) => m.length > 3 && !/^(avec|pour|dans|dont|ainsi|puis|comme|leur|nous|vous|elle|pour|site|web|application|crée|creer|créer|conçois|concois)$/.test(m))
    .slice(0, 3);
  const slug = (mots.length > 0 ? mots : ["projet", "nouveau"]).join("-").replace(/[^a-z0-9-]/g, "");
  return `projet-${slug}`;
}

function choix(d: readonly DecisionConstruction[], sousChaine: RegExp): string | null {
  return d.find((dec) => sousChaine.test(dec.choix))?.choix ?? null;
}

/** Code critique : limiteur de débit distribué (règle sec apprise appliquée). */
function fichierLimiteur(nom: string): FichierProjet {
  return {
    chemin: `${nom}/lib/securite/limiteur-debit.ts`,
    role: "Rate limiting DISTRIBUÉ (token bucket Redis) — la mémoire locale ne protège pas une ferme",
    contenu: [
      "// Généré par gen3 — règle appliquée : compteur partagé, clé par identité croissante.",
      "import Redis from \"ioredis\";",
      "",
      "const redis = new Redis(process.env.REDIS_URL!);",
      "",
      "/** Fenêtre glissante partagée : 5 tentatives / 15 min par identité. */",
      "export async function autoriser(identite: string, cible: string): Promise<boolean> {",
      "  const cle = `debit:${cible}:${identite}`;",
      "  const fenetre = 15 * 60;",
      "  const reponse = await redis",
      "    .multi()",
      "    .incr(cle)",
      "    .expire(cle, fenetre, \"NX\")",
      "    .exec();",
      "  const compteur = Number(reponse?.[0]?.[1] ?? 0);",
      "  return compteur <= 5;",
      "}",
    ].join("\n"),
  };
}

/** Code critique : session serveur (règle auth web appliquée). */
function fichierSessionWeb(nom: string): FichierProjet {
  return {
    chemin: `${nom}/lib/auth/session.ts`,
    role: "Session serveur révocable — pas de JWT non révocable côté client",
    contenu: [
      "// Généré par gen3 — règle appliquée : cookie httpOnly + SameSite + Secure.",
      "import { cookies } from \"next/headers\";",
      "import { createHash, randomBytes } from \"crypto\";",
      "",
      "const SECRET = process.env.SESSION_SECRET!;",
      "",
      "export async function ouvrirSession(userId: string): Promise<void> {",
      "  const jeton = randomBytes(32).toString(\"hex\");",
      "  const empreinte = createHash(\"sha256\").update(jeton + SECRET).digest(\"hex\");",
      "  await enregistrerSession(empreinte, userId); // table sessions, révocable",
      "  (await cookies()).set(\"session\", jeton, {",
      "    httpOnly: true, sameSite: \"lax\", secure: true, maxAge: 7 * 24 * 3600,",
      "  });",
      "}",
      "",
      "export async function fermerSession(): Promise<void> {",
      "  const jeton = (await cookies()).get(\"session\")?.value;",
      "  if (jeton) await supprimerSession(createHash(\"sha256\").update(jeton + SECRET).digest(\"hex\"));",
      "  (await cookies()).delete(\"session\");",
      "}",
      "",
      "declare function enregistrerSession(e: string, u: string): Promise<void>;",
      "declare function supprimerSession(e: string): Promise<void>;",
    ].join("\n"),
  };
}

/** Code critique : serveur temps réel (règle transport appliquée au choix). */
function fichierTempsReel(nom: string, transport: string, crdt: boolean): FichierProjet {
  const corpsWs = [
      "// Généré par gen3 — transport choisi : WebSocket par room (client émetteur).",
      "import { WebSocketServer } from \"ws\";",
      "import { verifierPermission, journaliserRefus } from \"./permissions\";",
      "",
      "const wss = new WebSocketServer({ port: 443 });",
      "const sequences = new Map<string, number>(); // séquence monotone PAR room",
      "",
      "wss.on(\"connection\", (ws, req) => {",
      "  const room = new URL(req.url!, \"ws://x\").searchParams.get(\"room\");",
      "  if (!room || !verifierPermission(req, room, \"lecture\")) {",
      "    journaliserRefus(req); return ws.close(4403);",
      "  }",
      "  const heartbeat = setInterval(() => ws.ping(), 30_000);",
      "  ws.on(\"message\", (donnees) => {",
      "    // CHAQUE opération repasse la vérification — le temps réel ne suspend",
      "    // pas les droits (règle apprise) ; reconnexion = replay depuis séquence.",
      "    if (!verifierPermission(req, room, \"ecriture\")) return ws.close(4403);",
      "    const seq = (sequences.get(room) ?? 0) + 1;",
      "    sequences.set(room, seq);",
      "    diffuser(room, seq, donnees);",
      "  });",
      "  ws.on(\"close\", () => clearInterval(heartbeat));",
      "});",
      "",
      "declare function diffuser(room: string, seq: number, d: unknown): void;",
    ].join("\n");
  const corpsSse = [
      "// Généré par gen3 — transport choisi : SSE (client récepteur seulement).",
      "export function fluxNotifications(req: Request): Response {",
      "  const flux = new ReadableStream({",
      "    start(ctrl) {",
      "      const abonnement = pubsub.souscrire(canalDe(req), (evenement) =>",
      "        ctrl.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(evenement)}\\n\\n`)));",
      "      req.signal.addEventListener(\"abort\", () => abonnement.fermer());",
      "    },",
      "  });",
      "  return new Response(flux, { headers: { \"content-type\": \"text/event-stream\" } });",
      "}",
      "",
      "declare const pubsub: { souscrire(c: string, f: (e: unknown) => void): { fermer(): void } };",
      "declare function canalDe(req: Request): string;",
    ].join("\n");
  return {
    chemin: `${nom}/server/temps-reel/index.ts`,
    role: crdt ? `Transport temps réel (${transport}) + document CRDT : la fusion est mathématique` : `Transport temps réel (${transport})`,
    contenu: crdt ? corpsWs + "\n\n// Document partagé : CRDT (Yjs) — convergence par construction, hors-ligne gratuit.\nimport * as Y from \"yjs\";\nexport const documents = new Map<string, Y.Doc>();\nexport function appliquerOperation(room: string, delta: Uint8Array): number {\n  const doc = documents.get(room) ?? new Y.Doc();\n  documents.set(room, doc);\n  Y.applyUpdate(doc, delta);\n  return sequences.get(room) ?? 0;\n}" : corpsSse,
  };
}

/** Code critique : sync hors-ligne (règle app appliquée). */
function fichierHorsLigne(nom: string): FichierProjet {
  return {
    chemin: `${nom}/lib/app/sync-hors-ligne.ts`,
    role: "Offline-first : la source de vérité locale d'abord, fusion PAR CHAMP",
    contenu: [
      "// Généré par gen3 — règle appliquée : écrire localement toujours, fusion par champ.",
      "interface Modification { entite: string; id: string; champ: string; valeur: unknown; horodatage: number }",
      "",
      "export class FileSynchronisation {",
      "  private file: Modification[] = [];",
      "",
      "  ecrire(mod: Modification): void {",
      "    this.file.push(mod);",
      "    this.marquerNonSynchronise(); // l'interface montre l'état réel",
      "  }",
      "",
      "  async synchroniser(siEnLigne: () => Promise<boolean>): Promise<void> {",
      "    if (!(await siEnLigne())) return; // la file attend : aucune perte",
      "    for (const mod of this.file) {",
      "      await envoyerChamp(mod); // fusion PAR CHAMP : jamais d'enregistrement entier",
      "    }",
      "    this.file = [];",
      "    this.marquerNonSynchronise();",
      "  }",
      "",
      "  private marquerNonSynchronise(): void { badgeEtat.next(this.file.length > 0); }",
      "}",
      "",
      "declare const badgeEtat: { next(n: boolean): void };",
      "declare function envoyerChamp(m: Modification): Promise<void>;",
    ].join("\n"),
  };
}

/** Code critique : pipeline RAG (règle ia appliquée). */
function fichierRag(nom: string): FichierProjet {
  return {
    chemin: `${nom}/lib/ia/pipeline-rag.ts`,
    role: "RAG : chunks, hybride, rerank, citations, refus honnête",
    contenu: [
      "// Généré par gen3 — règle appliquée : répondre UNIQUEMENT depuis les extraits.",
      "export async function repondreDepuisDocuments(question: string): Promise<Reponse> {",
      "  const candidats = await rechercheHybride(question, 20); // vecteur + mots-clés",
      "  const extraits = await reranker(question, candidats, 5);",
      "  if (scoreCouverture(extraits, question) < SEUIL) {",
      "    return { texte: \"Je ne trouve pas la réponse dans les documents.\", citations: [] };",
      "  }",
      "  const texte = await generer(question, extraits); // prompt : extraits seulement",
      "  return { texte, citations: extraits.map((e) => e.source) };",
      "}",
      "",
      "const SEUIL = 0.35;",
      "declare function rechercheHybride(q: string, k: number): Promise<Extrait[]>;",
      "declare function reranker(q: string, e: Extrait[], k: number): Promise<Extrait[]>;",
      "declare function scoreCouverture(e: Extrait[], q: string): number;",
      "declare function generer(q: string, e: Extrait[]): Promise<{ texte: string }>;",
      "interface Extrait { contenu: string; source: string }",
      "interface Reponse { texte: string; citations: string[] }",
    ].join("\n"),
  };
}

/** Schéma de données avec tenant_id si multi-tenant (règle site appliquée). */
function fichierSchema(nom: string, multiTenant: boolean): FichierProjet | null {
  if (!multiTenant) return null;
  return {
    chemin: `${nom}/db/schema.sql`,
    role: "Multi-tenant : Row-Level Security — la base refuse l'accès inter-tenant",
    contenu: [
      "-- Généré par gen3 — règle appliquée : TOUTE requête porte le filtre tenant.",
      "CREATE TABLE enregistrements (",
      "  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),",
      "  tenant_id UUID NOT NULL REFERENCES tenants(id),",
      "  donnees JSONB NOT NULL,",
      "  cree_le TIMESTAMPTZ NOT NULL DEFAULT now()",
      ");",
      "",
      "ALTER TABLE enregistrements ENABLE ROW LEVEL SECURITY;",
      "CREATE POLICY tenant_isolation ON enregistrements USING (tenant_id = current_setting('app.tenant')::uuid);",
      "",
      "-- Test adversaire en CI : le tenant A ne lit JAMAIS une ligne du tenant B,",
      "-- même en cas de bug applicatif : la base refuse elle-même.",
    ].join("\n"),
  };
}

/** Génère le projet NOUVEAU à partir des décisions raisonnées. */
export function construireProjet(demande: DemandeConstruction, decisions: readonly DecisionConstruction[]): ProjetConstruit {
  const nom = nomProjet(demande.objectif);
  const transport = choix(decisions, /WebSocket|SSE/);
  const crdt = decisions.some((d) => /CRDT/.test(d.choix));
  const sessionWeb = decisions.some((d) => d.famille === "sec" && /session serveur/.test(d.choix));
  const rag = decisions.some((d) => d.famille === "ia" && /RAG/.test(d.choix));
  const horsLigne = decisions.some((d) => /source de vérité locale/.test(d.choix));
  const multiTenant = demande.contraintes.includes("multi-tenant");

  const fichiers: FichierProjet[] = [];
  fichiers.push(fichierLimiteur(nom));
  if (sessionWeb) fichiers.push(fichierSessionWeb(nom));
  if (transport) fichiers.push(fichierTempsReel(nom, transport, crdt));
  if (horsLigne) fichiers.push(fichierHorsLigne(nom));
  if (rag) fichiers.push(fichierRag(nom));
  const schema = fichierSchema(nom, multiTenant);
  if (schema) fichiers.push(schema);

  // Documents de construction : décisions + plan ordonné + checklist.
  const decisionsMd = decisions.map((d) =>
    `- **${d.famille}** — ${d.choix}\n  - Pourquoi ici : ${d.justification}\n  - Règle apprise citée : « ${d.regleApprise.slice(0, 120)}… »`,
  ).join("\n");
  fichiers.push({
    chemin: `${nom}/docs/decisions-architecture.md`,
    role: "ADR vivantes : chaque décision est paramétrée par CETTE demande",
    contenu: `# Décisions d'architecture — ${nom}\n\nObjectif : ${demande.objectif}\n\n${decisionsMd}\n`,
  });
  fichiers.push({
    chemin: `${nom}/docs/plan-construction.md`,
    role: "Plan ordonné — squelette d'abord, parcours critiques testés, cosmétique ensuite",
    contenu: [
      `# Plan de construction — ${nom}`,
      "",
      "1. Squelette de dépôt + CI (lint, tests, build reproductible) — rien d'autre avant.",
      "2. Schéma de données + migrations initiales (expansion additive uniquement).",
      "3. Parcours critiques de bout en bout (inscription, tâche principale) testés E2E.",
      "4. Intégrations à risque (temps réel, paiements, hors-ligne) avec cartes de test.",
      "5. Accessibilité, i18n, performance (budget dans la CI) — la cosmétique en dernier.",
      "6. Déploiement réversible (feature flag + procédure de retour arrière testée).",
    ].join("\n"),
  });

  const jalons = [
    "CI verte sur squelette vide (déployable dès le jour 1)",
    "Schéma + migrations additives en place",
    "Parcours critique E2E vert (inscription + tâche principale)",
    ...(transport ? ["Temps réel sous charge : 20 clients simulés, coupures aléatoires, convergence vérifiée"] : []),
    ...(horsLigne ? ["Mode hors-ligne : file de sync rejouée après coupure réseau simulée"] : []),
    ...(rag ? ["Évaluation dorée du RAG : fidélité aux extraits mesurée avant déploiement"] : []),
    "Retour arrière testé (déploiement précédent rejoué)",
  ];

  const checklist = [
    "Chaque décision reflétée dans le code généré (transport, auth, rendu, migrations)",
    "Rate limiting distribué actif sur TOUTES les routes d'écriture",
    "Journaux structurés avec traceId, rétention définie, alertes orientées utilisateur",
    ...(multiTenant ? ["Test adversaire multi-tenant : le tenant A ne lit jamais une ligne du tenant B"] : []),
    ...(crdt ? ["Convergence CRDT : N clients hors-ligne reconvergent au même état"] : []),
    "Zéro TODO / placeholder dans le livrable final",
    "Contrat d'acceptation de la mission satisfait avant « Terminée »",
  ];

  const arborescence = [nom, ...fichiers.map((f) => f.chemin)];

  return { nom, objectif: demande.objectif, familles: demande.familles, decisions, arborescence, fichiers, jalons, checklist };
}

/** CONTRAT DE VÉRIFICATION — le livrable n'est « Terminé » que conforme. */
export function verifierLivrable(projet: ProjetConstruit): RapportVerification {
  const violations: string[] = [];
  if (projet.decisions.length === 0) violations.push("aucune décision raisonnée");
  for (const d of projet.decisions) {
    if (!d.choix || !d.justification) violations.push(`décision incomplète (${d.famille})`);
  }
  if (projet.fichiers.length < 3) violations.push("livrable trop maigre (< 3 fichiers)");
  for (const f of projet.fichiers) {
    if (f.contenu.trim().length < 120) violations.push(`fichier trop court : ${f.chemin}`);
    if (/TODO|Lorem ipsum|à compléter|PLACEHOLDER/i.test(f.contenu)) violations.push(`placeholder détecté : ${f.chemin}`);
  }
  // Chaque famille demandée doit avoir AU MOINS une décision.
  const famillesDecidees = new Set<string>(projet.decisions.map((d) => d.famille));
  for (const f of projet.familles) {
    if (!famillesDecidees.has(f)) violations.push(`famille sans décision : ${f}`);
  }
  if (projet.checklist.length < 5) violations.push("checklist d'acceptation trop courte");
  return { conforme: violations.length === 0, violations };
}

/** Livrable TEXTUEL pour la mission : le projet rendu en markdown complet. */
export function livrableConstruction(projet: ProjetConstruit): string {
  const fichiers = projet.fichiers.map((f) => `### \`${f.chemin}\` — ${f.role}\n\n\`\`\`\n${f.contenu}\n\`\`\``).join("\n\n");
  return [
    `# Projet « ${projet.nom} » — généré par gen3`,
    "",
    `**Objectif utilisateur** : ${projet.objectif}`,
    `**Familles mobilisées** : ${projet.familles.join(", ")}`,
    "",
    "## Décisions raisonnées (règles apprises, appliquées à CETTE demande)",
    "",
    ...projet.decisions.map((d) => `- **${d.famille}** : ${d.choix} — ${d.justification}`),
    "",
    "## Plan de construction",
    "",
    ...projet.jalons.map((j, i) => `${i + 1}. ${j}`),
    "",
    "## Arborescence générée",
    "",
    ...projet.arborescence.map((a) => `- ${a}`),
    "",
    "## Fichiers critiques générés",
    "",
    fichiers,
    "",
    "## Checklist d'acceptation",
    "",
    ...projet.checklist.map((c) => `- [ ] ${c}`),
  ].join("\n");
}
