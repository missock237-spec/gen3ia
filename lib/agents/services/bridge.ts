/**
 * Pont « services du projet » pour les agents.
 *
 * Les agents IA doivent pouvoir exécuter les tâches des utilisateurs avec
 * TOUS les services de la plateforme, pas seulement répondre : documents
 * (PDF/DOCX/XLSX/PPTX), fichiers et archives, code (exécution + simulation),
 * terminal isolé, recherche web, mémoire, base de connaissances, connecteurs
 * externes (Composio), serveurs MCP, messagerie et email.
 *
 * Deux fonctions :
 *  1. PROJECT_SERVICE_TOOLS — la liste canonique des outils-services sûrs,
 *     ajoutée aux politiques des agents (niveau standard et +) : un agent
 *     « universel » obtient par défaut l'accès aux services de production
 *     sans que le propriétaire doive déclarer chaque outil.
 *  2. describeProjectServicesForPrompt — le catalogue injecté dans le
 *     contexte du planificateur : il SAIT quels services existent, à quoi
 *     ils servent, et comment les nommer dans un plan.
 */

/** Outils-services sûrs (aucun effet externe irréversible) offerts à tout agent standard. */
export const PROJECT_SERVICE_TOOLS: string[] = [
  "web.search",
  "web.open",
  "file.read",
  "file.create",
  // v2 (2026-11-27) — purge des fantômes retirés du catalogue en it.58 :
  // file.modify (aucun exécuteur — la modification passe par file.create)
  // et artifact.download (ID réel : artifact.get). Les garder ici autorisait
  // des plans voués à « Unknown tool security definition » à l'exécution.
  "artifact.create",
  "zip.analyze",
  "zip.create",
  "zip.extract",
  "memory.read",
  "memory.write",
  "code.simulate",
  "knowledge.search",
  // API personnelles : lecture directe (GET) des API déclarées par
  // l'utilisateur — l'écriture (custom_api.write) reste gated par activation
  // + validation humaine.
  "custom_api.call",
  // API directe par URL : lecture directe (GET) de n'importe quelle API
  // publique désignée par URL — l'écriture (web.api.write) reste gated par
  // validation humaine.
  "web.api",
  // Sous-services du projet sous autorité des agents : les agents peuvent
  // créer/lister/modifier les tâches planifiées et les workflows de leur
  // propriétaire (suppressions = risque high → validation humaine).
  "schedule.create",
  "schedule.list",
  "schedule.update",
  "workflow.create",
  "workflow.list",
  "workflow.run",
];

export interface ProjectServiceDescriptor {
  /** Nom d'outil(s) à utiliser dans un plan. */
  tools: string[];

  service: string;

  usage: string;
}

/** Catalogue des services du projet, tel que vu par les agents. */
export const PROJECT_SERVICES: ProjectServiceDescriptor[] = [
  {
    tools: ["web.search", "web.open"],
    service: "Recherche et lecture web",
    usage: "Trouver des informations à jour, ouvrir une page et en extraire le contenu.",
  },
  {
    tools: ["file.read", "file.create"],
    service: "Fichiers du workspace",
    usage: "Lire et créer les fichiers du workspace autorisé de l'utilisateur (la modification passe par file.create en écrasement).",
  },
  {
    tools: ["artifact.create", "artifact.download"],
    service: "Documents entreprise",
    usage: "Générer des documents finaux (PDF, DOCX, XLSX, PPTX, texte) et fournir un lien de téléchargement.",
  },
  {
    tools: ["zip.analyze", "zip.create", "zip.extract"],
    service: "Archives ZIP",
    usage: "Analyser, créer ou extraire des archives ZIP dans le workspace.",
  },
  {
    tools: ["code.simulate"],
    service: "Simulation de code",
    usage: "Valider du code sans effet externe : Node (VM restreinte), Python/Shell (analyse statique).",
  },
  {
    tools: ["code.execute", "terminal.execute", "terminal.run"],
    service: "Exécution de code et terminal",
    usage: "Exécuter du code dans le sandbox isolé ou des commandes réelles dans le terminal intégré (terminal.run : Docker > serverless > simulation annoncée ; agents de code ou si la politique le permet).",
  },
  {
    tools: ["memory.read", "memory.write"],
    service: "Mémoire",
    usage: "Consulter et persister les informations durables de l'utilisateur (préférences, décisions, faits).",
  },
  {
    tools: ["knowledge.search"],
    service: "Base de connaissances",
    usage: "Chercher dans les documents indexés du projet (recherche vectorielle du réseau mnésique local, repli Firestore).",
  },
  {
    tools: ["web.api"],
    service: "API directe par URL",
    usage: "Appeler RÉELLEMENT n'importe quelle API publique désignée par URL, sans connecteur préalable. Exemple : l'utilisateur donne https://api.exemple.com/users → étape toolName='web.api' avec input { url }. La réponse réelle (statut + corps, JSON parsé) est restituée.",
  },
  {
    tools: ["composio.execute"],
    service: "Connecteurs externes",
    usage: "Agir sur les apps connectées de l'utilisateur (Gmail, Google Drive, GitHub, Notion, CRM, réseaux sociaux…).",
  },
  {
    tools: ["mcp.call"],
    service: "Serveurs MCP",
    usage: "Appeler les outils exposés par les serveurs MCP déclarés par l'utilisateur.",
  },
  {
    tools: ["messaging.send"],
    service: "Messagerie",
    usage: "Envoyer un message WhatsApp, Telegram ou Slack au nom de l'agent.",
  },
  {
    tools: ["email.send"],
    service: "Email",
    usage: "Envoyer un email transactionnel au nom de la plateforme.",
  },
  {
    tools: ["schedule.create", "schedule.list", "schedule.update"],
    service: "Tâches planifiées",
    usage: "Créer une automatisation récurrente RÉELLE (l'agent s'exécutera selon la récurrence demandée : jours + fenêtre horaire, webhook ou veille). Exemple : l'utilisateur dit « chaque lundi à 9h… » → étape toolName='schedule.create' avec daysOfWeek/startTime/objective repris EXACTEMENT de sa demande.",
  },
  {
    tools: ["workflow.create", "workflow.list", "workflow.run"],
    service: "Workflows",
    usage: "Créer et exécuter des automatisations multi-étapes RÉELLES (graphe d'agents enchaînés). Exemple : « crée un workflow en 3 étapes… » → étape toolName='workflow.create' avec steps repris de la demande.",
  },
];

/**
 * Note de contexte pour le planificateur : catalogue complet des services,
 * borné et sans coût LLM (texte statique généré localement).
 */
export function describeProjectServicesForPrompt(options?: { includeExternal?: boolean }): string {
  const includeExternal = options?.includeExternal ?? true;
  const lines: string[] = [
    "SERVICES DE LA PLATEFORME GEN3IA DISPONIBLES POUR CETTE MISSION —",
    "Tu peux et DOIS utiliser ces services en créant des étapes de plan nommées exactement avec ces outils :",
  ];
  for (const descriptor of PROJECT_SERVICES) {
    if (!includeExternal && ["composio.execute", "mcp.call", "messaging.send", "email.send"].includes(descriptor.tools[0])) continue;
    lines.push(`- ${descriptor.service} (${descriptor.tools.join(", ")}) : ${descriptor.usage}`);
  }
  lines.push("N'invente JAMAIS un nom d'outil hors de cette liste et de la liste des connecteurs actifs.");
  return lines.join("\n");
}
