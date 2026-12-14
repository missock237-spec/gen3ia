/**
 * genAPI — CONFIGURATION PM2 du master daemon gen3 (VPS souverain AlmaLinux).
 *
 * Déploiement :
 *   pm2 start ecosystem.config.cjs --env production
 *   pm2 save           # persistance après redémarrage du VPS
 *   pm2 logs gen3-daemon
 *
 * Le daemon genAPI ne tourne JAMAIS sur Vercel : il pilote OpenSSL
 * (terminal intégré) et le serveur gRPC mTLS gen3 — deux briques qui
 * exigent un hôte persistant avec système de fichiers réel.
 */
module.exports = {
  apps: [
    {
      // Nom du process PM2 (logs, sondes : pm2 logs gen3-daemon).
      name: "gen3-daemon",
      // Point d'entrée TypeScript du daemon (exécuté via tsx, cf. interpreter).
      script: "scripts/genapi-daemon.mts",
      // tsx charge les .mts + résout les alias "@/…" du tsconfig — appelé
      // via npx pour ne rien installer au niveau global du VPS.
      interpreter: "npx",
      interpreter_args: "--yes tsx",
      // FORK (un seul processus) : le daemon est stateful (serveur gRPC sur
      // un port unique, terminal intégré OpenSSL) — le mode cluster est
      // interdit ici (conflit de port + double provisionnement).
      exec_mode: "fork",
      instances: 1,
      // Garde-fou mémoire : le daemon tient des buffers de paquets (base64)
      // et des connexions gRPC — au-delà de 1 Go, PM2 redémarre proprement.
      max_memory_restart: "1G",
      // Le master daemon se relève automatiquement après un incident.
      autorestart: true,
      // NODE_OPTIONS=--conditions=react-server neutralise le garde
      // `server-only` hors Next (même convention que video-worker.mts).
      env: {
        NODE_OPTIONS: "--conditions=react-server",
        NODE_ENV: "production",
      },
      // NOTE HONNÊTE : PM2 n'interprète PAS `env_file` (option
      // documentaire). Le script scripts/genapi-daemon.mts charge lui-même
      // .env.genapi (FIREBASE_*, GENAPI_CA_*, GENAPI_GRPC_PORT…) à
      // l'amorçage — voir l'entête de ce script pour la liste des variables.
      env_file: ".env.genapi",
    },
    {
      // GEN3IA AUTONOMOUS BRAIN (Lot 02, mission « finalisation
      // opérationnelle ») : le serveur Next.js PERMANENT héberge le cerveau
      // central — armé par l'instrumentation au boot (pas de serverless).
      // Cycles 5 min (collecte → pipeline → vérification → mémoire →
      // apprentissage continu → compétences), état persisté var/autonomous,
      // reprise des tâches orphelines au redémarrage (RETRY→QUEUED).
      name: "gen3ia",
      script: "node_modules/next/dist/bin/next",
      args: "start",
      // FORK — UN SEUL process : le cerveau central est unique (Règles
      // architecturales) ; la concurrence interne est bornée par le core
      // (maxTicksConcurrents, RAM 2 cœurs).
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      // Garde de mémoire : recyclage au-delà de 2 Go. La session UNet fp16 du
      // photoréalisme local culmine ~2 Go (sessions éphémères — un seul modèle
      // chargé à la fois) ; l'ancienne garde 900 M tuait le daemon en pleine
      // génération. Les données externes ONNX sont mappées (page cache).
      max_memory_restart: "3G",
      // Laisse le tick en cours finir + persister l'état avant l'arrêt.
      kill_timeout: 10_000,
      env: {
        NODE_ENV: "production",
        PORT: "3000",
        // Interrupteurs du cerveau autonome (documentés .env.example) :
        AUTO_CORE: "1", // cœur central armé (cycles 5 min)
        AUTO_COLLECTE: "1", // acquisition + pipeline
        AUTO_CONTINU: "1", // apprentissage continu branché au cerveau réel
        AUTO_SKILLS: "1", // développement des compétences en sandbox
        // Photoréalisme local (SD-Turbo ONNX CPU, poids cache-modeles/sd-turbo) :
        GEN3_PHOTOREAL: "1", // 1 pas turbo ; GEN3_PHOTOREAL_PAS surchargé au besoin
        // Seuil de la garde RAM du moteur local (défaut 1400) : 1000 Mo —
        // constat 16:49 : drop_caches laisse ~1055 Mo disponibles sur le VPS
        // 2 Go (l'app occupe ~910 Mo) ; le plafond ulimit enfant, le
        // single-flight et le swap 3G amortissent l'exécution prouvée à 10:46.
        GEN3_PHOTOREAL_MEM_MIN: "1000",
        // Relais « voir en direct » : jeton interne partagé avec le gateway
        // Live (pousse la dernière frame vers /api/live/sessions/:id/frames/latest).
        GEN3IA_LIVE_RELAY_TOKEN: "mppdQirxorUgYxNYHKxdWCm26OBvUcu864DnosrkmCI",
      },
    },
    {
      // GEN3IA LIVE GATEWAY — WebSocket interne (:8787) qui relie les clients
      // installés (PC Windows/macOS/Linux, Android via ADB) au cerveau : frames,
      // actions souris/clavier/touch, HITL. pm2 FORK obligatoire (état WS).
      name: "gen3ia-live-gateway",
      script: "scripts/live-gateway.mts",
      interpreter: "npx",
      interpreter_args: "--yes tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      max_memory_restart: "500M",
      kill_timeout: 5000,
      env: {
        NODE_ENV: "production",
        NODE_OPTIONS: "--conditions=react-server",
        LIVE_GATEWAY_PORT: "8787",
        GEN3IA_LIVE_RELAY_TOKEN: "mppdQirxorUgYxNYHKxdWCm26OBvUcu864DnosrkmCI",
      },
    },
  ],
};
