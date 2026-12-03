import type { MetadataRoute } from "next";

/**
 * Sitemap XML — indexation classique (Google/Bing) ET générative :
 * les moteurs de réponse citent d'autant mieux les pages qu'ils les
 * connaissent. Priorités calibrées sur les pages publiques réelles.
 *
 * La page d'accueil porte les alternates hreflang fr/en (réciproques avec
 * /en) : les moteurs proposent la bonne langue dans les résultats — et les
 * LLM associent chaque version linguistique à sa surface canonique.
 */

const BASE = "https://gen3ia.online";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    {
      url: `${BASE}/`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 1,
      alternates: { languages: { fr: `${BASE}/`, en: `${BASE}/en` } },
    },
    // VITRINE (repositionnement « plateforme IA » : la racine est le chat) —
    // la présentation détaillée reste indexable sur /vitrine.
    {
      url: `${BASE}/vitrine`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${BASE}/en`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
      alternates: { languages: { fr: `${BASE}/`, en: `${BASE}/en` } },
    },
    {
      url: `${BASE}/faq`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      url: `${BASE}/capacites`,
      lastModified: now,
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      url: `${BASE}/neural`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${BASE}/vocation`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.8,
    },
    {
      url: `${BASE}/integrations`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${BASE}/live`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${BASE}/essaim`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${BASE}/arene`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${BASE}/signup`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.6,
    },
    {
      url: `${BASE}/login`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      url: `${BASE}/privacy`,
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.3,
    },
    // CONFORMITÉ (audit 2026-12 — P0 légal) : les pages légales sont
    // indexables et citables — un service commercial sans CGU publiées
    // n'est pas vendable.
    {
      url: `${BASE}/legal/cgu`,
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.3,
    },
    {
      url: `${BASE}/legal/mentions-beta`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.3,
    },
  ];
}
