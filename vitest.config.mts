import path from "node:path";
import { generateKeyPairSync } from "node:crypto";

import { configDefaults, defineConfig } from "vitest/config";

// A throwaway but cryptographically valid RSA key: firebase-admin `cert()`
// parses the PEM at import time, so a malformed dummy would throw.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const dummyPrivateKeyPem = privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "."),
      // `server-only` is a build-time guard that throws outside React Server
      // Components. Unit tests run in plain Node, so stub it out.
      "server-only": path.resolve(import.meta.dirname, "vitest/stubs/server-only.ts"),
    },
  },
  // Diffusion locale (ONNX) : le module natif onnxruntime-node doit rester
  // EXTERNAL à Vite — sinon son binding .node n'est pas résolu
  // (« no available backend found ») dans les tests d'inférence.
  ssr: {
    external: ["onnxruntime-node", "onnxruntime-common"],
  },
  test: {
    environment: "node",
    include: [
      "lib/**/*.test.ts",
      "lib/__tests__/**/*.test.ts",
      "app/**/*.test.ts",
      // Règles Firestore — isolation multi-tenant (Task I, Pilier 3 Zero
      // Trust) : s'auto-désactive sans émulateur, tourne dans
      // `firebase emulators:exec --only firestore`.
      // Tests unitaires transverses (restructuration Phase 1) : les tests
      // non co-localisés avec leur module vivent dans tests/unit/ — dont la
      // spécification OpenAPI exécutable (tests/unit/openapi.test.ts,
      // ex-docs/openapi.test.ts — docs/ ne contient plus de code).
      "tests/**/*.test.ts",
      // Primitifs UI partagés (Task 1-c : cadre de progression média) —
      // tests Node sans jsdom (logique pure + verrous structurels).
      "components/**/*.test.{ts,tsx}",
      // Services annexes (logique pure + comportemental inject) — Tâche 56.
      "services/live-agent/src/**/*.test.ts",
      "services/sandbox/src/**/*.test.ts",
      // SDK public @gen3ia/sdk (client, erreurs, SSE, suivi missions) — Tâche 61.
      "services/sdk/test/**/*.test.ts",
      // Helpers des sondes de production — Tâche 57.
      "scripts/lib/**/*.test.mjs",
    ],
    exclude: [
      // e2e Firebase (tests/e2e/, ex-racine e2e/ — Phase 2) : ils exigent les
      // émulateurs et tournent UNIQUEMENT via `npm run test:e2e`
      // (vitest.e2e.config.mts) — jamais dans le run principal ni la couverture.
      ...configDefaults.exclude,
      "tests/e2e/**",
    ],
    env: {
      // Dummy Firebase Admin credentials so server modules that initialize
      // Firestore at import time can be loaded without network access.
      FIREBASE_PROJECT_ID: "test-project",
      FIREBASE_CLIENT_EMAIL: "test@test-project.iam.gserviceaccount.com",
      FIREBASE_PRIVATE_KEY: dummyPrivateKeyPem,
      // Task 161 : le DÉFAUT de BILLING_ENABLED est désormais le mode libre
      // (absence de variable = gratuit, en production). Les tests valident
      // les garanties de la facturation ARMÉE en la déclarant explicitement
      // (lib/billing/free-mode.test.ts override à false localement).
      GEN3IA_BILLING_ENABLED: "true",
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      // Périmètre soumis au seuil minimal : les fichiers couverts par la
      // suite actuelle (facturation pure, routage IA, garde de route).
      // Étendre cette liste à mesure que de nouveaux modules sont testés.
      include: [
        "lib/billing/cost-engine.ts",
        "lib/billing/tool-meter.ts",
        "lib/ai/router.ts",
        "lib/ai/prompt-template.ts",
        "lib/security/route-guard.ts",
        "lib/tenants/resource-access.ts",
        "lib/knowledge/triggers.ts",
        "lib/skills/runtime-bridge.ts",
        "lib/capabilities/catalog.ts",
      ],
      exclude: ["**/*.test.ts", "**/*.d.ts", "lib/security/rate-limit.ts"],
      thresholds: {
        lines: 70,
        functions: 60,
        branches: 60,
        statements: 70,
      },
    },
  },
});
