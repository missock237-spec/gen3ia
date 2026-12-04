import { FlatCompat } from "@eslint/eslintrc";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * ESLint flat config pour Gen3ia.
 *
 * RÉPARÉ 2026-12-04 : la config supposait eslint-config-next@16 (presets
 * flat natifs) alors que le dépôt épingle la v15.5.26 (format eslintrc
 * hérité) — `npx eslint` échouait pour TOUT LE MONDE (« coreWebVitals is
 * not iterable » puis résolution ESM impossible). Le pont FlatCompat
 * (déjà présent dans node_modules) traduit les presets hérités vers le
 * format flat d'ESLint 9. Quand eslint-config-next passera à v16 natif,
 * les deux lignes FlatCompat pourront redevenir des imports directs.
 */
const __repertoire = dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __repertoire });

const config = [
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "next-env.d.ts",
      "desktop/**",
      "services/**",
      "functions/**",
      "public/sw.js",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // Les tests vitest utilisent des expressions regulieres longues et
      // des caracteres d'echappement legittimes (bornes de fenetres horaires).
      "no-useless-escape": "off",
      // Data-loading effects synchronize React with external I/O. The React 19 rule
      // flags the invocation site even when the state updates happen asynchronously.
      "react-hooks/set-state-in-effect": "off",
      // Règles expérimentales du compilateur React (react-hooks@7) : les canvas
      // d'animation (essaim, ondes, production vidéo) lisent .current pendant le
      // render pour dessiner — refactor profond requis (state miroir), suivi dans
      // l'issue « Phase 3 — Logique métier ». Pas de désactivation silencieuse :
      // les autres règles du preset restent actives.
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
      "react-hooks/preserve-manual-memoization": "off",
      // Convention standard : un identifiant préfixé `_` marque une variable
      // VOLONTAIREMENT non utilisée (signature uniforme, paramètre requis par
      // une interface, déstructuration partielle) — pas du code mort.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  {
    // Scripts de diagnostic e2e production (outils d'audit éphémères, hors
    // produit) : les variables capturées pour inspection manuelle y sont
    // légitimes. Le code produit (app/, components/, lib/) reste strict.
    files: ["scripts/**/*.mjs"],
    rules: {
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
];

export default config;
