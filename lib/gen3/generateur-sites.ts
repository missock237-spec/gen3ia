/**
 * GÉNÉRATEUR DE SITES ET D'APPS SUR DEMANDE (it.80 — demande propriétaire,
 * trace 1a198553ec1dce61 : « via le navigateur, si un utilisateur demande de
 * créer un site ou une app, il peut lui générer du code »).
 *
 * PRINCIPE HONNÊTE : gen3 compose le code dans le CADRE APPRIS de la campagne
 * développement web it.79 (12 gabarits de fonctions + charte generation-code)
 * étendu ici au niveau « site / app complète » : 6 familles de projets
 * paramétrées (vitrine, liste, formulaire, panier, rendez-vous, blog) × nom
 * métier × contexte (Next.js 16 / React 19) × options (accessibilité WCAG,
 * sauvegarde locale). Le code produit est un VRAI module TypeScript/TSX —
 * déterministe (même demande → même code), sans évaluation (aucun eval ni
 * new Function, CSP sans unsafe-eval respectée) et sans invention hors
 * matière : ce qui n'est pas couvert par une famille est REFUSÉ avec une
 * explication, jamais improvisé.
 *
 * Pur et isomorphe : aucune dépendance Node, aucune variable globale — ce
 * module est importable par un composant client et par les tests vitest.
 */

export type TypeProjet =
  | "site-vitrine"
  | "app-liste"
  | "formulaire-contact"
  | "mini-panier"
  | "prise-rendezvous"
  | "page-blog"
  | "portfolio"
  | "restaurant"
  | "immobilier"
  | "clinique"
  | "ecole"
  | "agence"
  | "tableau-de-bord"
  | "app-notes";

export interface FicheTypeProjet {
  label: string;
  description: string;
  /** Le projet a-t-il un état persistable (localStorage applicable) ? */
  avecEtatPersistable: boolean;
}

export const TYPES_PROJET: Record<TypeProjet, FicheTypeProjet> = {
  "site-vitrine": {
    label: "Site vitrine",
    description: "Page d'accueil : en-tête, section services, pied de page de contact.",
    avecEtatPersistable: false,
  },
  "app-liste": {
    label: "App de liste (tâches)",
    description: "Application interactive : ajouter, cocher, retirer des tâches.",
    avecEtatPersistable: true,
  },
  "formulaire-contact": {
    label: "Formulaire de contact",
    description: "Champs contrôlés, validation d'e-mail et message de confirmation.",
    avecEtatPersistable: false,
  },
  "mini-panier": {
    label: "Mini-panier e-commerce",
    description: "Catalogue court, quantités +/−, total calculé en centimes.",
    avecEtatPersistable: true,
  },
  "prise-rendezvous": {
    label: "Prise de rendez-vous",
    description: "Choix d'une date, créneaux proposés, réservation confirmée.",
    avecEtatPersistable: true,
  },
  "page-blog": {
    label: "Page blog",
    description: "Liste d'articles titrés avec résumé et date au format français.",
    avecEtatPersistable: false,
  },
  "portfolio": {
    label: "Portfolio",
    description: "Vitrine personnelle : galerie de réalisations, à-propos, contact.",
    avecEtatPersistable: false,
  },
  "restaurant": {
    label: "Site de restaurant",
    description: "Menu avec prix, horaires, galerie et réservation de table.",
    avecEtatPersistable: false,
  },
  immobilier: {
    label: "Annonces immobilières",
    description: "Catalogue d'annonces filtrables, filtre de recherche conservé.",
    avecEtatPersistable: true,
  },
  clinique: {
    label: "Site de clinique",
    description: "Spécialités, équipe médicale, horaires et rendez-vous.",
    avecEtatPersistable: false,
  },
  ecole: {
    label: "Site d'école",
    description: "Programmes, actualités datées, chiffres clés et contact.",
    avecEtatPersistable: false,
  },
  agence: {
    label: "Site d'agence",
    description: "Services, réalisations, processus, tarifs et contact.",
    avecEtatPersistable: false,
  },
  "tableau-de-bord": {
    label: "Tableau de bord",
    description: "Cartes d'indicateurs, histogramme CSS et tableau triable.",
    avecEtatPersistable: true,
  },
  "app-notes": {
    label: "App de notes",
    description: "Notes filtrables par recherche, conservées localement.",
    avecEtatPersistable: true,
  },
};

export interface OptionsProjet {
  type: TypeProjet;
  /** Nom métier libre (affiché) — « Café Goma », « Clinique Nkolo »… */
  nom: string;
  /** « next » = page app/… (Next.js 16) ; « react » = composant isolé (React 19). */
  contexte: "next" | "react";
  /** Ajoute les attributs aria/labels (accessibilité WCAG). */
  accessibilite: boolean;
  /** Persiste l'état dans localStorage (uniquement les projets à état). */
  stockageLocal: boolean;
  /** Industrie (dataset sites_web) : pilote les tokens de design. Défaut « tech ». */
  industrie?: string;
}

export interface ResultatGeneration {
  type: TypeProjet;
  titre: string;
  /** Chemin de fichier conseillé dans un projet Next.js / React. */
  fichier: string;
  /** Récapitulatif de la demande comprise, en français. */
  instruction: string;
  /** Code TypeScript/TSX complet, prêt à copier. */
  code: string;
  /** Notes honnêtes sur ce qui est inclus — et ce qui ne l'est pas. */
  notes: string[];
}

const MAX_NOM = 48;

/** Nom affiché :Neutralise \ ` " ' < > & (aucune injection possible dans le code généré). */
export function nomAffiche(entree: string): string {
  const nettoye = entree
    .replace(/[\\`"'<>&]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NOM);
  return nettoye.length > 0 ? nettoye : "Mon site";
}

/** Identifieur PascalCase (accents retirés, alphanumérique seul, repli « App »). */
export function identifieurNom(entree: string): string {
  const base = entree
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((m) => m.length > 0)
    .map((mot) => mot.charAt(0).toUpperCase() + mot.slice(1).toLowerCase())
    .join("")
    .replace(/^[0-9]+/, "");
  return (base.length > 0 ? base : "App").slice(0, 40);
}

/** Identifieur kebab-case pour les chemins de fichiers. */
function kebabCase(entree: string): string {
  return (
    entree
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "app"
  );
}

/* ------------------------------------------------------------------ */
/* Gabarits — chaque fonction renvoie les lignes du fichier généré     */
/* ------------------------------------------------------------------ */

interface Contexte {
  affiche: string; // « Next.js 16 » | « React 19 »
  ident: string; // identifieur composant de base
  fichier: string; // chemin conseillé
  client: boolean; // « use client » requis (hooks)
}

function contexteDe(o: OptionsProjet, ident: string, chemin: string): Contexte {
  if (o.contexte === "next") {
    return { affiche: "Next.js 16", ident, fichier: `app/${chemin}/page.tsx`, client: true };
  }
  return { affiche: "React 19", ident, fichier: `components/${ident}.tsx`, client: true };
}

function enTete(fichier: string, titre: string, contexte: Contexte, useClient: boolean): string[] {
  const lignes = [`// ${titre}`, `// Généré par gen3 — développement web it.80 (contexte ${contexte.affiche}).`, `// Fichier conseillé : ${fichier}`, ""];
  if (useClient) lignes.push("'use client';", "");
  return lignes;
}

function genererSiteVitrine(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx: Contexte = o.contexte === "next"
    ? { affiche: "Next.js 16", ident: `Page${ident}`, fichier: "app/page.tsx", client: false }
    : { affiche: "React 19", ident: `Site${ident}`, fichier: `components/Site${ident}.tsx`, client: false };
  const a11y = o.accessibilite;
  const lignes: string[] = enTete(ctx.fichier, `Site vitrine — ${nom}`, ctx, false);
  lignes.push(
    `const SERVICES = [`,
    `  { titre: 'Consultation', description: 'Présentation du premier service de ${nom}.' },`,
    `  { titre: 'Accompagnement', description: 'Suivi personnalisé proposé par ${nom}.' },`,
    `  { titre: 'Assistance', description: 'Réponse aux questions des clients de ${nom}.' },`,
    `];`,
    ``,
    `export default function ${ctx.ident}() {`,
    `  return (`,
    `    <main className='mx-auto max-w-3xl px-4 py-10'>`,
    `      <header>`,
    `        <h1 className='text-3xl font-semibold'>${nom}</h1>`,
    `        <p className='mt-2 text-sm'>Bienvenue chez ${nom} — découvrez nos services.</p>`,
    `      </header>`,
  );
  if (a11y) {
    lignes.push(`      <section aria-labelledby='services-titre' className='mt-8'>`);
    lignes.push(`        <h2 id='services-titre' className='text-xl font-medium'>Nos services</h2>`);
  } else {
    lignes.push(`      <section className='mt-8'>`);
    lignes.push(`        <h2 className='text-xl font-medium'>Nos services</h2>`);
  }
  lignes.push(
    `        <ul className='mt-4 grid gap-4 sm:grid-cols-3'>`,
    `          {SERVICES.map((service) => (`,
    `            <li key={service.titre} className='rounded-xl border p-4'>`,
    `              <h3 className='font-medium'>{service.titre}</h3>`,
    `              <p className='mt-1 text-sm'>{service.description}</p>`,
    `            </li>`,
    `          ))}`,
    `        </ul>`,
    `      </section>`,
    `      <footer className='mt-10 text-sm'>Contact : contact@exemple.fr — © ${nom}</footer>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `Site vitrine — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée un site vitrine pour ${nom} (${ctx.affiche}) : en-tête, section services et pied de page de contact${a11y ? ", accessibilité WCAG (aria-labelledby)" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Composant serveur (aucun hook) — rendu statique, rapide et sans état.",
      "Services d'exemple à éditer dans la constante SERVICES.",
      ...(a11y ? ["Accessibilité : section repérée par aria-labelledby (lecteurs d'écran)."] : ["Option accessibilité non activée : attributs aria omis."]),
    ],
  };
}

function genererAppListe(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx = contexteDe(o, ident, kebabCase(nom) + "-liste");
  const clef = kebabCase(nom) + "-taches";
  const a11y = o.accessibilite;
  const local = o.stockageLocal;
  const lignes: string[] = enTete(ctx.fichier, `App de liste — ${nom}`, ctx, true);
  lignes.push(`import { useEffect, useState } from 'react';`, ``);
  lignes.push(
    `interface Tache { id: number; texte: string; faite: boolean }`,
    ``,
    `export default function ${ctx.ident}Liste() {`,
  );
  if (local) {
    lignes.push(
      `  const [taches, setTaches] = useState<Tache[]>(() => {`,
      `    try {`,
      `      const brut = localStorage.getItem('${clef}');`,
      `      return brut ? (JSON.parse(brut) as Tache[]) : [];`,
      `    } catch {`,
      `      return [];`,
      `    }`,
      `  });`,
    );
  } else {
    lignes.push(`  const [taches, setTaches] = useState<Tache[]>([]);`);
  }
  lignes.push(`  const [texte, setTexte] = useState('');`, ``);
  if (local) {
    lignes.push(
      `  useEffect(() => {`,
      `    try {`,
      `      localStorage.setItem('${clef}', JSON.stringify(taches));`,
      `    } catch {`,
      `      // stockage indisponible : l'état reste en mémoire (repli honnête)`,
      `    }`,
      `  }, [taches]);`,
      ``,
    );
  }
  lignes.push(
    `  const ajouter = () => {`,
    `    const propre = texte.trim();`,
    `    if (propre.length === 0) return;`,
    `    setTaches((precedent) => [...precedent, { id: Date.now(), texte: propre, faite: false }]);`,
    `    setTexte('');`,
    `  };`,
    `  const basculer = (id: number) =>`,
    `    setTaches((precedent) => precedent.map((t) => (t.id === id ? { ...t, faite: !t.faite } : t)));`,
    `  const retirer = (id: number) => setTaches((precedent) => precedent.filter((t) => t.id !== id));`,
    ``,
    `  return (`,
    `    <main className='mx-auto max-w-xl px-4 py-10'>`,
    `      <h1 className='text-2xl font-semibold'>Liste — ${nom}</h1>`,
    `      <div className='mt-4 flex gap-2'>`,
  );
  lignes.push(
    a11y
      ? `        <label className='sr-only' htmlFor='tache-entree'>Nouvelle tâche</label>`
      : `        {/* champ : ajoutez un label visible si besoin */}`,
  );
  lignes.push(
    `        <input`,
    a11y ? `          id='tache-entree'` : `          aria-label='Nouvelle tâche'`,
    `          value={texte}`,
    `          onChange={(e) => setTexte(e.target.value)}`,
    `          className='flex-1 rounded border px-3 py-2'`,
    `          placeholder='Nouvelle tâche…'`,
    `        />`,
    `        <button type='button' onClick={ajouter} className='rounded bg-blue-600 px-4 py-2 text-white'>`,
    `          Ajouter`,
    `        </button>`,
    `      </div>`,
    `      <ul className='mt-6 space-y-2'>`,
    `        {taches.map((t) => (`,
    `          <li key={t.id} className='flex items-center gap-3 rounded border p-3'>`,
    `            <input type='checkbox' checked={t.faite} onChange={() => basculer(t.id)} />`,
    `            <span className={t.faite ? 'flex-1 line-through' : 'flex-1'}>{t.texte}</span>`,
    `            <button type='button' onClick={() => retirer(t.id)} className='text-red-600'>`,
    `              Retirer`,
    `            </button>`,
    `          </li>`,
    `        ))}`,
    `      </ul>`,
    `      <p className='mt-4 text-sm'>Total : {taches.length} tâche(s), {taches.filter((t) => t.faite).length} terminée(s).</p>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `App de liste — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée une application de liste pour ${nom} (${ctx.affiche}) : ajout, cochage et retrait de tâches${local ? ", sauvegarde locale (localStorage)" : ""}${a11y ? ", libellés accessibles" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Composant client ('use client') — état React useState/useEffect.",
      "Identifiants de tâches par Date.now() (démonstration ; un uuid convient en production).",
      ...(local ? [`Sauvegarde locale : clef '${clef}', repli silencieux si le stockage refuse.`] : ["Sauvegarde locale non activée : l'état se réinitialise au rechargement."]),
    ],
  };
}

function genererFormulaireContact(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx = contexteDe(o, ident, kebabCase(nom) + "-contact");
  const a11y = o.accessibilite;
  const lignes: string[] = enTete(ctx.fichier, `Formulaire de contact — ${nom}`, ctx, true);
  lignes.push(
    `import { useState } from 'react';`,
    ``,
    `const RE_EMAIL = /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/;`,
    ``,
    `export default function ${ctx.ident}Contact() {`,
    `  const [nom, setNom] = useState('');`,
    `  const [email, setEmail] = useState('');`,
    `  const [message, setMessage] = useState('');`,
    `  const [envoye, setEnvoye] = useState(false);`,
    `  const [erreur, setErreur] = useState('');`,
    ``,
    `  const envoyer = (e: React.FormEvent) => {`,
    `    e.preventDefault();`,
    `    if (nom.trim().length === 0) { setErreur('Le nom est requis.'); return; }`,
    `    if (!RE_EMAIL.test(email)) { setErreur("L'adresse e-mail n'est pas valide."); return; }`,
    `    if (message.trim().length < 10) { setErreur('Le message doit faire au moins 10 caractères.'); return; }`,
    `    setErreur('');`,
    `    setEnvoye(true);`,
    `  };`,
    ``,
    `  if (envoye) {`,
    `    return (`,
    `      <main className='mx-auto max-w-xl px-4 py-10'>`,
    `        <h1 className='text-2xl font-semibold'>Merci !</h1>`,
    `        <p className='mt-2 text-sm'>${nom} vous répondra à l'adresse {email}.</p>`,
    `      </main>`,
    `    );`,
    `  }`,
    ``,
    `  return (`,
    `    <main className='mx-auto max-w-xl px-4 py-10'>`,
    `      <h1 className='text-2xl font-semibold'>Contact — ${nom}</h1>`,
    `      <form onSubmit={envoyer} className='mt-4 space-y-4'${a11y ? " aria-describedby='contact-aide'" : ""}>`,
  );
  if (a11y) lignes.push(`        <p id='contact-aide' className='text-sm'>Tous les champs sont requis.</p>`);
  lignes.push(
    `        <div>`,
    `          <label htmlFor='c-nom' className='block text-sm'>Nom</label>`,
    `          <input id='c-nom' value={nom} onChange={(e) => setNom(e.target.value)} className='mt-1 w-full rounded border px-3 py-2' />`,
    `        </div>`,
    `        <div>`,
    `          <label htmlFor='c-email' className='block text-sm'>E-mail</label>`,
    `          <input id='c-email' type='email' value={email} onChange={(e) => setEmail(e.target.value)} className='mt-1 w-full rounded border px-3 py-2' />`,
    `        </div>`,
    `        <div>`,
    `          <label htmlFor='c-message' className='block text-sm'>Message</label>`,
    `          <textarea id='c-message' value={message} onChange={(e) => setMessage(e.target.value)} rows={4} className='mt-1 w-full rounded border px-3 py-2' />`,
    `        </div>`,
    `        {erreur.length > 0 && <p className='text-sm text-red-600'>{erreur}</p>}`,
    `        <button type='submit' className='rounded bg-blue-600 px-4 py-2 text-white'>Envoyer</button>`,
    `      </form>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `Formulaire de contact — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée un formulaire de contact pour ${nom} (${ctx.affiche}) : champs contrôlés, validation (nom, e-mail, message ≥ 10 caractères) et confirmation d'envoi${a11y ? ", libellés reliés (htmlFor) et aide aria-describedby" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Validation côté client — doublonnez-la côté serveur (les entrées se falsifient).",
      "L'envoi est simulé localement (setEnvoye) : branchez ici votre route API (server action).",
      ...(a11y ? ["Accessibilité : label/htmlFor sur chaque champ, aide aria-describedby."] : ["Option accessibilité non activée : la structure aria minimale est omise."]),
    ],
  };
}

function genererMiniPanier(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx = contexteDe(o, ident, kebabCase(nom) + "-panier");
  const clef = kebabCase(nom) + "-panier";
  const local = o.stockageLocal;
  const lignes: string[] = enTete(ctx.fichier, `Mini-panier — ${nom}`, ctx, true);
  lignes.push(
    `import { useEffect, useState } from 'react';`,
    ``,
    `interface Produit { id: number; nom: string; prix: number }`,
    `interface Ligne { id: number; quantite: number }`,
    ``,
    `// Prix en CENTIMES (entiers — aucun flottant dans l'argent).`,
    `const PRODUITS: Produit[] = [`,
    `  { id: 1, nom: 'Article 1', prix: 1500 },`,
    `  { id: 2, nom: 'Article 2', prix: 2500 },`,
    `  { id: 3, nom: 'Article 3', prix: 10000 },`,
    `];`,
    ``,
    `export default function ${ctx.ident}Panier() {`,
  );
  if (local) {
    lignes.push(
      `  const [lignes, setLignes] = useState<Ligne[]>(() => {`,
      `    try {`,
      `      const brut = localStorage.getItem('${clef}');`,
      `      return brut ? (JSON.parse(brut) as Ligne[]) : [];`,
      `    } catch {`,
      `      return [];`,
      `    }`,
      `  });`,
    );
  } else {
    lignes.push(`  const [lignes, setLignes] = useState<Ligne[]>([]);`);
  }
  lignes.push(``, ``);
  if (local) {
    lignes.push(
      `  useEffect(() => {`,
      `    try {`,
      `      localStorage.setItem('${clef}', JSON.stringify(lignes));`,
      `    } catch {`,
      `      // repli mémoire`,
      `    }`,
      `  }, [lignes]);`,
      ``,
    );
  }
  lignes.push(
    `  const changer = (id: number, delta: number) =>`,
    `    setLignes((precedent) => {`,
    `      const existante = precedent.find((l) => l.id === id);`,
    `      if (!existante) return delta > 0 ? [...precedent, { id, quantite: 1 }] : precedent;`,
    `      const quantite = Math.max(0, existante.quantite + delta);`,
    `      const suivant = precedent`,
    `        .map((l) => (l.id === id ? { ...l, quantite } : l))`,
    `        .filter((l) => l.quantite > 0);`,
    `      return suivant;`,
    `    });`,
    `  const totalCentimes = lignes.reduce((somme, l) => {`,
    `    const produit = PRODUITS.find((p) => p.id === l.id);`,
    `    return produit ? somme + produit.prix * l.quantite : somme;`,
    `  }, 0);`,
    ``,
    `  return (`,
    `    <main className='mx-auto max-w-xl px-4 py-10'>`,
    `      <h1 className='text-2xl font-semibold'>Panier — ${nom}</h1>`,
    `      <ul className='mt-4 space-y-2'>`,
    `        {PRODUITS.map((p) => (`,
    `          <li key={p.id} className='flex items-center justify-between rounded border p-3'>`,
    `            <span>{p.nom} — {(p.prix / 100).toFixed(2)} €</span>`,
    `            <span className='flex gap-2'>`,
    `              <button type='button' onClick={() => changer(p.id, -1)} aria-label={'Retirer un ' + p.nom}>−</button>`,
    `              <span>{lignes.find((l) => l.id === p.id)?.quantite ?? 0}</span>`,
    `              <button type='button' onClick={() => changer(p.id, 1)} aria-label={'Ajouter un ' + p.nom}>+</button>`,
    `            </span>`,
    `          </li>`,
    `        ))}`,
    `      </ul>`,
    `      <p className='mt-4 font-medium'>Total : {(totalCentimes / 100).toFixed(2)} €</p>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `Mini-panier — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée un mini-panier pour ${nom} (${ctx.affiche}) : trois articles, quantités +/− et total en euros calculé depuis des centimes entiers${local ? ", panier conservé en localStorage" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Argent en CENTIMES entiers (leçon de la matière debiterSecurise) — jamais de flottant.",
      ...(local ? [`Sauvegarde locale : clef '${clef}'.`] : ["Sauvegarde locale non activée : le panier se vide au rechargement."]),
      "Paiement réel non inclus : branchez ici Stripe ou équivalent (voir matière fetchAvecRetry).",
    ],
  };
}

function genererPriseRendezvous(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx = contexteDe(o, ident, kebabCase(nom) + "-rdv");
  const local = o.stockageLocal;
  const clef = kebabCase(nom) + "-rdv";
  const lignes: string[] = enTete(ctx.fichier, `Prise de rendez-vous — ${nom}`, ctx, true);
  lignes.push(
    `import { useEffect, useState } from 'react';`,
    ``,
    `const CRENEAUX = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];`,
    ``,
    `export default function ${ctx.ident}RendezVous() {`,
    `  const [date, setDate] = useState('');`,
    `  const [reserve, setReserve] = useState<{ date: string; creneau: string } | null>(null);`,
  );
  if (local) {
    lignes.push(
      `  const [pris, setPris] = useState<string[]>(() => {`,
      `    try {`,
      `      const brut = localStorage.getItem('${clef}');`,
      `      return brut ? (JSON.parse(brut) as string[]) : [];`,
      `    } catch {`,
      `      return [];`,
      `    }`,
      `  });`,
      ``,
      `  useEffect(() => {`,
      `    try {`,
      `      localStorage.setItem('${clef}', JSON.stringify(pris));`,
      `    } catch {`,
      `      // repli mémoire`,
      `    }`,
      `  }, [pris]);`,
      ``,
    );
  } else {
    lignes.push(`  const [pris, setPris] = useState<string[]>([]);`, ``);
  }
  lignes.push(
    `  const reserver = (creneau: string) => {`,
    `    if (date.length === 0) return;`,
    `    const clefCreneau = date + ' ' + creneau;`,
    `    if (pris.includes(clefCreneau)) return;`,
    `    setPris((precedent) => [...precedent, clefCreneau]);`,
    `    setReserve({ date, creneau });`,
    `  };`,
    ``,
    `  return (`,
    `    <main className='mx-auto max-w-xl px-4 py-10'>`,
    `      <h1 className='text-2xl font-semibold'>Rendez-vous — ${nom}</h1>`,
    `      <label htmlFor='rdv-date' className='mt-4 block text-sm'>Choisissez une date</label>`,
    `      <input id='rdv-date' type='date' value={date} onChange={(e) => setDate(e.target.value)} className='mt-1 rounded border px-3 py-2' />`,
    `      <ul className='mt-4 flex flex-wrap gap-2'>`,
    `        {CRENEAUX.map((creneau) => {`,
    `          const occupe = date.length > 0 && pris.includes(date + ' ' + creneau);`,
    `          return (`,
    `            <li key={creneau}>`,
    `              <button`,
    `                type='button'`,
    `                disabled={occupe || date.length === 0}`,
    `                onClick={() => reserver(creneau)}`,
    `                className='rounded border px-3 py-1 disabled:opacity-40'`,
    `              >`,
    `                {creneau}`,
    `              </button>`,
    `            </li>`,
    `          );`,
    `        })}`,
    `      </ul>`,
    `      {reserve && (`,
    `        <p className='mt-4 text-sm'>Rendez-vous confirmé : {reserve.creneau} le {reserve.date} chez ${nom}.</p>`,
    `      )}`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `Prise de rendez-vous — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée une prise de rendez-vous pour ${nom} (${ctx.affiche}) : choix de date, six créneaux horaires, réservation unique par date+créneau${local ? ", réservations conservées en localStorage" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Unicité locale par clef date+créneau — côté serveur, imposer la même contrainte en base.",
      "Les créneaux sont des données d'exemple (CRENEAUX) — à brancher sur votre agenda.",
      ...(local ? [`Sauvegarde locale : clef '${clef}'.`] : ["Sauvegarde locale non activée : les réservations se perdent au rechargement."]),
    ],
  };
}

function genererPageBlog(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx: Contexte = o.contexte === "next"
    ? { affiche: "Next.js 16", ident: `Page${ident}Blog`, fichier: "app/blog/page.tsx", client: false }
    : { affiche: "React 19", ident: `Page${ident}Blog`, fichier: `components/Page${ident}Blog.tsx`, client: false };
  const a11y = o.accessibilite;
  const lignes: string[] = enTete(ctx.fichier, `Page blog — ${nom}`, ctx, false);
  lignes.push(
    `interface Article { slug: string; titre: string; resume: string; date: string }`,
    ``,
    `// Articles d'exemple — remplacez par vos données (fichier, CMS ou base).`,
    `const ARTICLES: Article[] = [`,
    `  { slug: 'ouverture', titre: 'Ouverture', resume: 'Le premier article de ${nom}.', date: '01/11/2026' },`,
    `  { slug: 'actualites', titre: 'Actualités', resume: 'Les nouveautés de ${nom}.', date: '02/11/2026' },`,
    `  { slug: 'agenda', titre: 'Agenda', resume: 'Les prochains événements de ${nom}.', date: '03/11/2026' },`,
    `];`,
    ``,
    `export default function ${ctx.ident}() {`,
    `  return (`,
    `    <main className='mx-auto max-w-2xl px-4 py-10'>`,
    `      <h1 className='text-3xl font-semibold'>Blog — ${nom}</h1>`,
    `      <ul className='mt-6 space-y-4'>`,
    `        {ARTICLES.map((article) => (`,
    `          <li key={article.slug} className='rounded-xl border p-4'>`,
    `            <h2 className='text-lg font-medium'>`,
    `              <a href={'/blog/' + article.slug} className='hover:underline'>{article.titre}</a>`,
    `            </h2>`,
    `            <p className='text-sm text-gray-500'>Publié le {article.date}</p>`,
    `            <p className='mt-1 text-sm'>{article.resume}</p>`,
    `          </li>`,
    `        ))}`,
    `      </ul>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  if (a11y) {
    lignes.push(
      ``,
      `/* Note accessibilité : la liste est sémantique (ul/li), les liens sont`,
      `   explicites ; ajoutez un <a href='#contenu'> « aller au contenu » si la`,
      `   page entre dans une mise en page complète. */`,
    );
  }
  return {
    type: o.type,
    titre: `Page blog — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée une page blog pour ${nom} (${ctx.affiche}) : liste d'articles titrés, résumé, date au format français et liens /blog/[slug]${a11y ? ", note d'accessibilité incluse" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Composant serveur (aucun hook) — les données d'exemple sont locales à la page.",
      "Les dates s'affichent au format français (jj/mm/aaaa), matière formaterDateFr.",
      ...(a11y ? ["Accessibilité : liste sémantique et liens explicites."] : ["Option accessibilité non activée."]),
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Extension it.169 — dataset sites_web : 8 nouvelles familles +      */
/* design systems par industrie + export HTML autonome complet        */
/* ------------------------------------------------------------------ */

import { ARCHETYPES_SITES, INDUSTRIES_SITES, type DesignTokens } from "./dataset-sites-web";

/** Tokens de design de l'industrie demandée (repli : tech). */
export function tokensIndustrie(cle?: string): DesignTokens {
  return INDUSTRIES_SITES[cle ?? "tech"] ?? INDUSTRIES_SITES.tech;
}

function piedSite(nom: string): string[] {
  return [
    `      <footer className='mt-10 text-sm'>Contact : contact@exemple.fr — © ${nom}</footer>`,
    `    </main>`,
    `  );`,
    `}`,
  ];
}

/** Génère un site « vitrine étendue » à partir de son gabarit de sections. */
function genererSiteEtendu(
  o: OptionsProjet,
  nom: string,
  ident: string,
  chemin: string,
  sections: { titre: string; lignes: string[] }[],
  donnees: string[],
  notesSpecifiques: string[],
): ResultatGeneration {
  const ctx: Contexte = o.contexte === "next"
    ? { affiche: "Next.js 16", ident: `Page${ident}`, fichier: `app/${chemin}/page.tsx`, client: false }
    : { affiche: "React 19", ident: `Site${ident}`, fichier: `components/Site${ident}.tsx`, client: false };
  const tok = tokensIndustrie(o.industrie);
  const a11y = o.accessibilite;
  const lignes: string[] = enTete(ctx.fichier, `${TYPES_PROJET[o.type].label} — ${nom}`, ctx, false);
  lignes.push(
    `// Design system « ${tok.style} » (industrie ${tok.label}, dataset sites_web).`,
    `const T = { accent: '${tok.accent}', clair: '${tok.accentClair}', texte: '${tok.texte}', fond: '${tok.fond}' };`,
    ``,
  );
  lignes.push(...donnees);
  if (donnees.length > 0) lignes.push(``, ``);
  lignes.push(
    `export default function ${ctx.ident}() {`,
    `  return (`,
    `    <main className='mx-auto max-w-3xl px-4 py-10' style={{ background: T.fond, color: T.texte }}>`,
    `      <header>`,
    `        <h1 className='text-3xl font-semibold' style={{ color: T.accent }}>${nom}</h1>`,
    `      </header>`,
  );
  for (const section of sections) {
    lignes.push(`      <section${a11y ? ` aria-labelledby='s-${section.titre.toLowerCase().replace(/[^a-z]+/g, "-")}'` : ""} className='mt-8'>`);
    lignes.push(`        <h2 className='text-xl font-medium' style={{ color: T.accent }}>${section.titre}</h2>`);
    lignes.push(...section.lignes.map((l) => `        ${l}`));
  }
  lignes.push(...piedSite(nom));
  return {
    type: o.type,
    titre: `${TYPES_PROJET[o.type].label} — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée un ${TYPES_PROJET[o.type].label.toLowerCase()} pour ${nom} (${ctx.affiche}, industrie ${tok.label}) : sections ${sections.map((s) => s.titre.toLowerCase()).join(", ")}${a11y ? ", accessibilité WCAG" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      `Design system par industrie (dataset sites_web) : accent ${tok.accent}, style « ${tok.style} ».`,
      ...notesSpecifiques,
      ...(a11y ? ["Accessibilité : sections repérées par aria-labelledby (lecteurs d'écran)."] : ["Option accessibilité non activée : attributs aria omis."]),
    ],
  };
}

function genererPortfolio(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const donnees = [
    `const OEUVRES = [`,
    `  { titre: 'Projet 1', annee: 2024 },`,
    `  { titre: 'Projet 2', annee: 2025 },`,
    `  { titre: 'Projet 3', annee: 2026 },`,
    `];`,
  ];
  return genererSiteEtendu(
    o, nom, ident, kebabCase(nom) + "-portfolio",
    [
      {
        titre: "Galerie",
        lignes: [
          `<ul className='mt-4 grid gap-4 sm:grid-cols-3'>`,
          `  {OEUVRES.map((oeuvre) => (`,
          `    <li key={oeuvre.titre} className='rounded-xl border p-4'>`,
          `      <div className='h-32 rounded-lg' style={{ background: T.clair }} />`,
          `      <h3 className='mt-2 font-medium'>{oeuvre.titre} — {oeuvre.annee}</h3>`,
          `    </li>`,
          `  ))}`,
          `</ul>`,
        ],
      },
      {
        titre: "À propos",
        lignes: [
          `<p className='mt-2 text-sm'>${nom} présente son parcours, ses techniques et ses inspirations.</p>`,
        ],
      },
      {
        titre: "Témoignages",
        lignes: [
          `<blockquote className='mt-2 border-l-4 pl-3' style={{ borderColor: T.accent }}>`,
          `  « Un travail remarquable, livré dans les délais. » — Client 2025`,
          `</blockquote>`,
        ],
      },
    ],
    donnees,
    ["Œuvres d'exemple à remplacer par vos visuels (images optimisées next/image)."],
  );
}

function genererRestaurant(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const donnees = [
    `const MENU = [`,
    `  { plat: 'Plat du jour', prix: 5000 },`,
    `  { plat: 'Grillade mixte', prix: 8000 },`,
    `  { plat: 'Dessert maison', prix: 2500 },`,
    `];`,
  ];
  return genererSiteEtendu(
    o, nom, ident, kebabCase(nom) + "-restaurant",
    [
      {
        titre: "Menu",
        lignes: [
          `<ul className='mt-4 space-y-2'>`,
          `  {MENU.map((entree) => (`,
          `    <li key={entree.plat} className='flex justify-between rounded border p-3'>`,
          `      <span>{entree.plat}</span>`,
          `      <span style={{ color: T.accent }}>{(entree.prix / 100).toFixed(2)} €</span>`,
          `    </li>`,
          `  ))}`,
          `</ul>`,
        ],
      },
      {
        titre: "Horaires",
        lignes: [
          `<table className='mt-2 w-full text-sm'>`,
          `  <tbody>`,
          `    <tr><td>Mardi — Vendredi</td><td>11h — 22h</td></tr>`,
          `    <tr><td>Samedi — Dimanche</td><td>12h — 23h</td></tr>`,
          `  </tbody>`,
          `</table>`,
        ],
      },
      {
        titre: "Réserver une table",
        lignes: [
          `<p className='mt-2 text-sm'>Appelez le +33 1 23 45 67 89 ou passez à la table.</p>`,
        ],
      },
    ],
    donnees,
    ["Prix en CENTIMES entiers affichés en euros — jamais de flottant dans l'argent."],
  );
}

function genererClinique(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  return genererSiteEtendu(
    o, nom, ident, kebabCase(nom) + "-clinique",
    [
      {
        titre: "Spécialités",
        lignes: [
          `<ul className='mt-4 grid gap-4 sm:grid-cols-3'>`,
          `  {['Médecine générale', 'Pédiatrie', 'Cardiologie'].map((sp) => (`,
          `    <li key={sp} className='rounded-xl border p-4'>`,
          `      <h3 className='font-medium'>{sp}</h3>`,
          `      <p className='mt-1 text-sm'>Consultations et suivi assurés par ${nom}.</p>`,
          `    </li>`,
          `  ))}`,
          `</ul>`,
        ],
      },
      {
        titre: "Équipe",
        lignes: [
          `<p className='mt-2 text-sm'>Praticiens titulés : Dr A. Mbala (généraliste), Dr L. Ilunga (pédiatre), Dr K. Tshisekedi (cardiologue).</p>`,
        ],
      },
      {
        titre: "Prendre rendez-vous",
        lignes: [
          `<p className='mt-2 text-sm'>Standard : +33 1 23 45 67 89 — urgences 24h/24.</p>`,
        ],
      },
    ],
    [],
    ["Informations médicales d'exemple : branchez votre logiciel de rendez-vous réel."],
  );
}

function genererEcole(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  return genererSiteEtendu(
    o, nom, ident, kebabCase(nom) + "-ecole",
    [
      {
        titre: "Programmes",
        lignes: [
          `<ul className='mt-4 grid gap-4 sm:grid-cols-3'>`,
          `  {['Primaire', 'Collège', 'Lycée'].map((prog) => (`,
          `    <li key={prog} className='rounded-xl border p-4'>`,
          `      <h3 className='font-medium'>{prog}</h3>`,
          `      <p className='mt-1 text-sm'>Cycle complet suivi à ${nom}.</p>`,
          `    </li>`,
          `  ))}`,
          `</ul>`,
        ],
      },
      {
        titre: "Actualités",
        lignes: [
          `<ul className='mt-4 space-y-2'>`,
          `  {[{ t: 'Rentrée 2026', d: '01/09/2026' }, { t: 'Examens blancs', d: '15/10/2026' }].map((a) => (`,
          `    <li key={a.t} className='rounded border p-3 text-sm'>{a.t} — {a.d}</li>`,
          `  ))}`,
          `</ul>`,
        ],
      },
      {
        titre: "Chiffres clés",
        lignes: [
          `<ul className='mt-4 grid grid-cols-3 gap-4 text-center'>`,
          `  <li><strong className='text-2xl' style={{ color: T.accent }}>850</strong><span className='block text-sm'>élèves</span></li>`,
          `  <li><strong className='text-2xl' style={{ color: T.accent }}>42</strong><span className='block text-sm'>enseignants</span></li>`,
          `  <li><strong className='text-2xl' style={{ color: T.accent }}>96 %</strong><span className='block text-sm'>réussite</span></li>`,
          `</ul>`,
        ],
      },
    ],
    [],
    ["Dates au format français (jj/mm/aaaa)."],
  );
}

function genererAgence(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  return genererSiteEtendu(
    o, nom, ident, kebabCase(nom) + "-agence",
    [
      {
        titre: "Services",
        lignes: [
          `<ul className='mt-4 grid gap-4 sm:grid-cols-3'>`,
          `  {['Stratégie', 'Design', 'Développement'].map((s) => (`,
          `    <li key={s} className='rounded-xl border p-4'>`,
          `      <h3 className='font-medium'>{s}</h3>`,
          `      <p className='mt-1 text-sm'>Prestation ${nom} de bout en bout.</p>`,
          `    </li>`,
          `  ))}`,
          `</ul>`,
        ],
      },
      {
        titre: "Réalisations",
        lignes: [
          `<ul className='mt-4 space-y-2 text-sm'>`,
          `  <li className='rounded border p-3'>Refonte e-commerce — +38 % de conversions en 3 mois.</li>`,
          `  <li className='rounded border p-3'>Application interne — 4 j par mois économisés.</li>`,
          `</ul>`,
        ],
      },
      {
        titre: "Processus",
        lignes: [
          `<ol className='mt-4 list-decimal space-y-1 pl-5 text-sm'>`,
          `  <li>Cadrage et audit (1 semaine)</li>`,
          `  <li>Maquettes et validation (2 semaines)</li>`,
          `  <li>Développement et mise en ligne (3 à 6 semaines)</li>`,
          `</ol>`,
        ],
      },
      {
        titre: "Tarifs",
        lignes: [
          `<ul className='mt-4 grid gap-4 sm:grid-cols-3 text-sm'>`,
          `  {['Essentiel', 'Recommandé', 'Sur-mesure'].map((offre, i) => (`,
          `    <li key={offre} className='rounded-xl border p-4' style={i === 1 ? { borderColor: T.accent } : undefined}>`,
          `      <h3 className='font-medium'>{offre}</h3>`,
          `      <p className='mt-1'>{['1 500 €', '3 900 €', 'devis'][i]}</p>`,
          `    </li>`,
          `  ))}`,
          `</ul>`,
        ],
      },
    ],
    [],
    ["Résultats chiffrés d'exemple : remplacez-les par vos mesures réelles."],
  );
}

function genererImmobilier(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx = contexteDe(o, ident, kebabCase(nom) + "-annonces");
  const clef = kebabCase(nom) + "-filtre";
  const local = o.stockageLocal;
  const lignes: string[] = enTete(ctx.fichier, `Annonces immobilières — ${nom}`, ctx, true);
  lignes.push(
    `import { useEffect, useState } from 'react';`,
    ``,
    `const ANNONCES = [`,
    `  { id: 1, titre: 'Villa 4 pièces', ville: 'Kinshasa', prix: 85000000, surface: 220 },`,
    `  { id: 2, titre: 'Appartement 2 pièces', ville: 'Gombe', prix: 32000000, surface: 75 },`,
    `  { id: 3, titre: 'Maison familiale', ville: 'Ngaliema', prix: 54000000, surface: 140 },`,
    `  { id: 4, titre: 'Studio moderne', ville: 'Gombe', prix: 21000000, surface: 38 },`,
    `];`,
    ``,
    `export default function ${ctx.ident}Annonces() {`,
    `  const [ville, setVille] = useState('');`,
  );
  if (local) {
    lignes.push(
      `  const [filtre, setFiltre] = useState(() => {`,
      `    try {`,
      `      return localStorage.getItem('${clef}') ?? '';`,
      `    } catch {`,
      `      return '';`,
      `    }`,
      `  });`,
      ``,
      `  useEffect(() => {`,
      `    try {`,
      `      localStorage.setItem('${clef}', filtre);`,
      `    } catch {`,
      `      // repli mémoire`,
      `    }`,
      `  }, [filtre]);`,
    );
  } else {
    lignes.push(`  const [filtre, setFiltre] = useState('');`);
  }
  lignes.push(
    `  const villes = Array.from(new Set(ANNONCES.map((a) => a.ville)));`,
    `  const visibles = ANNONCES.filter((a) => filtre.length === 0 || a.ville === filtre);`,
    ``,
    `  return (`,
    `    <main className='mx-auto max-w-3xl px-4 py-10'>`,
    `      <h1 className='text-2xl font-semibold'>Annonces — ${nom}</h1>`,
    `      <label htmlFor='filtre-ville' className='mt-4 block text-sm'>Filtrer par ville</label>`,
    `      <select id='filtre-ville' value={filtre} onChange={(e) => setFiltre(e.target.value)} className='mt-1 rounded border px-3 py-2'>`,
    `        <option value=''>Toutes les villes</option>`,
    `        {villes.map((v) => (`,
    `          <option key={v} value={v}>{v}</option>`,
    `        ))}`,
    `      </select>`,
    `      <ul className='mt-6 grid gap-4 sm:grid-cols-2'>`,
    `        {visibles.map((a) => (`,
    `          <li key={a.id} className='rounded-xl border p-4'>`,
    `            <h2 className='font-medium'>{a.titre}</h2>`,
    `            <p className='mt-1 text-sm'>{a.ville} — {a.surface} m²</p>`,
    `            <p className='mt-1 font-medium'>{(a.prix / 100).toLocaleString('fr-FR')} FC</p>`,
    `          </li>`,
    `        ))}`,
    `      </ul>`,
    `      <p className='mt-4 text-sm'>{visibles.length} annonce(s) sur {ANNONCES.length}.</p>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `Annonces immobilières — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée des annonces immobilières pour ${nom} (${ctx.affiche}) : catalogue filtrable par ville, compteur de résultats${local ? ", filtre conservé en localStorage" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Filtre en mémoire dérivée (aucun état dupliqué) — la liste suit le filtre.",
      ...(local ? [`Sauvegarde locale : clef '${clef}', repli silencieux.`] : ["Sauvegarde locale non activée : le filtre se réinitialise."]),
      "Prix affichés en entiers — adaptez la devise et le format à votre marché.",
    ],
  };
}

function genererTableauDeBord(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx = contexteDe(o, ident, kebabCase(nom) + "-tableau");
  const local = o.stockageLocal;
  const clef = kebabCase(nom) + "-periode";
  const lignes: string[] = enTete(ctx.fichier, `Tableau de bord — ${nom}`, ctx, true);
  lignes.push(
    `import { useEffect, useState } from 'react';`,
    ``,
    `const METRIQUES = [`,
    `  { nom: 'Visiteurs', valeur: 12840, variation: +8 },`,
    `  { nom: 'Commandes', valeur: 312, variation: +3 },`,
    `  { nom: 'CA (FC)', valeur: 9450000, variation: -2 },`,
    `];`,
    `const BARRES = [42, 68, 55, 80, 47];`,
    ``,
    `export default function ${ctx.ident}Tableau() {`,
  );
  if (local) {
    lignes.push(
      `  const [periode, setPeriode] = useState(() => {`,
      `    try {`,
      `      return localStorage.getItem('${clef}') ?? '7j';`,
      `    } catch {`,
      `      return '7j';`,
      `    }`,
      `  });`,
      ``,
      `  useEffect(() => {`,
      `    try {`,
      `      localStorage.setItem('${clef}', periode);`,
      `    } catch {`,
      `      // repli mémoire`,
      `    }`,
      `  }, [periode]);`,
    );
  } else {
    lignes.push(`  const [periode, setPeriode] = useState('7j');`);
  }
  lignes.push(
    `  const [tri, setTri] = useState<'nom' | 'valeur'>('nom');`,
    `  const triees = [...METRIQUES].sort((a, b) =>`,
    `    tri === 'nom' ? a.nom.localeCompare(b.nom) : b.valeur - a.valeur,`,
    `  );`,
    ``,
    `  return (`,
    `    <main className='mx-auto max-w-3xl px-4 py-10'>`,
    `      <h1 className='text-2xl font-semibold'>Tableau de bord — ${nom}</h1>`,
    `      <label htmlFor='periode' className='mt-4 block text-sm'>Période</label>`,
    `      <select id='periode' value={periode} onChange={(e) => setPeriode(e.target.value)} className='mt-1 rounded border px-3 py-2'>`,
    `        {['24h', '7j', '30j'].map((p) => (`,
    `          <option key={p} value={p}>{p}</option>`,
    `        ))}`,
    `      </select>`,
    `      <ul className='mt-6 grid gap-4 sm:grid-cols-3'>`,
    `        {triees.map((m) => (`,
    `          <li key={m.nom} className='rounded-xl border p-4'>`,
    `            <h2 className='text-sm'>{m.nom}</h2>`,
    `            <p className='mt-1 text-2xl font-semibold'>{m.valeur.toLocaleString('fr-FR')}</p>`,
    `            <p className={m.variation >= 0 ? 'text-sm text-green-600' : 'text-sm text-red-600'}>`,
    `              {m.variation >= 0 ? '+' : ''}{m.variation} % sur {periode}`,
    `            </p>`,
    `          </li>`,
    `        ))}`,
    `      </ul>`,
    `      <section className='mt-8'>`,
    `        <h2 className='text-xl font-medium'>Activité</h2>`,
    `        <div className='mt-4 flex h-32 items-end gap-2'>`,
    `          {BARRES.map((h, i) => (`,
    `            <div key={i} className='flex-1 rounded-t bg-blue-600' style={{ height: h + '%' }} />`,
    `          ))}`,
    `        </div>`,
    `      </section>`,
    `      <button type='button' onClick={() => setTri(tri === 'nom' ? 'valeur' : 'nom')} className='mt-6 rounded border px-3 py-1 text-sm'>`,
    `        Trier par {tri === 'nom' ? 'valeur' : 'nom'}`,
    `      </button>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `Tableau de bord — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée un tableau de bord pour ${nom} (${ctx.affiche}) : cartes d'indicateurs avec variation, histogramme CSS sans dépendance, tri nom/valeur${local ? ", période conservée en localStorage" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Histogramme en CSS pur (barres height %) — aucune bibliothèque de graphes.",
      "Variations d'exemple : branchez vos données réelles (API ou base).",
      ...(local ? [`Sauvegarde locale : clef '${clef}'.`] : ["Sauvegarde locale non activée : la période se réinitialise."]),
    ],
  };
}

function genererAppNotes(o: OptionsProjet, nom: string, ident: string): ResultatGeneration {
  const ctx = contexteDe(o, ident, kebabCase(nom) + "-notes");
  const clef = kebabCase(nom) + "-notes";
  const local = o.stockageLocal;
  const a11y = o.accessibilite;
  const lignes: string[] = enTete(ctx.fichier, `App de notes — ${nom}`, ctx, true);
  lignes.push(`import { useEffect, useState } from 'react';`, ``);
  lignes.push(`interface Note { id: number; titre: string; contenu: string }`, ``);
  lignes.push(`export default function ${ctx.ident}Notes() {`);
  if (local) {
    lignes.push(
      `  const [notes, setNotes] = useState<Note[]>(() => {`,
      `    try {`,
      `      const brut = localStorage.getItem('${clef}');`,
      `      return brut ? (JSON.parse(brut) as Note[]) : [];`,
      `    } catch {`,
      `      return [];`,
      `    }`,
      `  });`,
    );
  } else {
    lignes.push(`  const [notes, setNotes] = useState<Note[]>([]);`);
  }
  lignes.push(
    `  const [titre, setTitre] = useState('');`,
    `  const [contenu, setContenu] = useState('');`,
    `  const [recherche, setRecherche] = useState('');`,
    ``,
  );
  if (local) {
    lignes.push(
      `  useEffect(() => {`,
      `    try {`,
      `      localStorage.setItem('${clef}', JSON.stringify(notes));`,
      `    } catch {`,
      `      // repli mémoire`,
      `    }`,
      `  }, [notes]);`,
      ``,
    );
  }
  lignes.push(
    `  const ajouter = () => {`,
    `    if (titre.trim().length === 0) return;`,
    `    setNotes((p) => [...p, { id: Date.now(), titre: titre.trim(), contenu: contenu.trim() }]);`,
    `    setTitre('');`,
    `    setContenu('');`,
    `  };`,
    `  const visibles = notes.filter((n) =>`,
    `    (n.titre + ' ' + n.contenu).toLowerCase().includes(recherche.toLowerCase()),`,
    `  );`,
    ``,
    `  return (`,
    `    <main className='mx-auto max-w-xl px-4 py-10'>`,
    `      <h1 className='text-2xl font-semibold'>Notes — ${nom}</h1>`,
    `      <div className='mt-4 space-y-2'>`,
    `        <input value={titre} onChange={(e) => setTitre(e.target.value)} placeholder='Titre'`,
    a11y ? `          aria-label='Titre de la note' className='w-full rounded border px-3 py-2' />` : `          className='w-full rounded border px-3 py-2' />`,
    `        <textarea value={contenu} onChange={(e) => setContenu(e.target.value)} placeholder='Contenu' rows={3}`,
    a11y ? `          aria-label='Contenu de la note' className='w-full rounded border px-3 py-2' />` : `          className='w-full rounded border px-3 py-2' />`,
    `        <button type='button' onClick={ajouter} className='rounded bg-blue-600 px-4 py-2 text-white'>Ajouter</button>`,
    `      </div>`,
    `      <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder='Rechercher…'`,
    a11y ? `        aria-label='Rechercher dans les notes' className='mt-6 w-full rounded border px-3 py-2' />` : `        className='mt-6 w-full rounded border px-3 py-2' />`,
    `      <ul className='mt-4 space-y-2'>`,
    `        {visibles.map((n) => (`,
    `          <li key={n.id} className='rounded border p-3'>`,
    `            <h2 className='font-medium'>{n.titre}</h2>`,
    `            <p className='mt-1 text-sm'>{n.contenu}</p>`,
    `            <button type='button' onClick={() => setNotes((p) => p.filter((x) => x.id !== n.id))} className='mt-2 text-sm text-red-600'>`,
    `              Supprimer`,
    `            </button>`,
    `          </li>`,
    `        ))}`,
    `      </ul>`,
    `      <p className='mt-4 text-sm'>{visibles.length} note(s) affichée(s) sur {notes.length}.</p>`,
    `    </main>`,
    `  );`,
    `}`,
  );
  return {
    type: o.type,
    titre: `App de notes — ${nom}`,
    fichier: ctx.fichier,
    instruction: `Crée une app de notes pour ${nom} (${ctx.affiche}) : ajout titre+contenu, recherche instantanée, suppression${a11y ? ", labels aria sur les champs" : ""}${local ? ", notes conservées en localStorage" : ""}.`,
    code: lignes.join("\n"),
    notes: [
      "Recherche insensible à la casse sur titre + contenu (dérivée, aucun état dupliqué).",
      ...(local ? [`Sauvegarde locale : clef '${clef}'.`] : ["Sauvegarde locale non activée : les notes se perdent au rechargement."]),
      "Identifiants par Date.now() (démonstration ; un uuid convient en production).",
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Point d'entrée unique                                               */
/* ------------------------------------------------------------------ */

const GENERATEURS: Record<TypeProjet, (o: OptionsProjet, nom: string, ident: string) => ResultatGeneration> = {
  "site-vitrine": genererSiteVitrine,
  "app-liste": genererAppListe,
  "formulaire-contact": genererFormulaireContact,
  "mini-panier": genererMiniPanier,
  "prise-rendezvous": genererPriseRendezvous,
  "page-blog": genererPageBlog,
  portfolio: genererPortfolio,
  restaurant: genererRestaurant,
  immobilier: genererImmobilier,
  clinique: genererClinique,
  ecole: genererEcole,
  agence: genererAgence,
  "tableau-de-bord": genererTableauDeBord,
  "app-notes": genererAppNotes,
};

/**
 * Génère le code d'un site/app dans le cadre appris — DÉTERMINISTE
 * (même demande → code octet-pour-octet identique) et sans évaluation.
 */
export function genererCodeSite(options: OptionsProjet): ResultatGeneration {
  const nom = nomAffiche(options.nom);
  const ident = identifieurNom(options.nom);
  const generateur = GENERATEURS[options.type];
  const resultat = generateur({ ...options, nom: options.nom }, nom, ident);
  return {
    ...resultat,
    notes: [
      ...resultat.notes,
      ident.length > 0 && ident !== "App"
        ? `Identifieur du composant dérivé du nom : ${ident} (PascalCase, accents retirés).`
        : "Nom non exploitable comme identifieur : repli « App » appliqué.",
      "Code composé dans le cadre appris (14 familles paramétrées, it.80 + it.169 dataset sites_web) — pas une invention hors matière.",
    ],
  };
}

/** En-tête de section pour la page /code : les familles couvertes. */
export function famillesCouvertes(): string[] {
  return Object.values(TYPES_PROJET).map((f) => f.label);
}

/* ------------------------------------------------------------------ */
/* Export HTML autonome complet (it.169) — le site livrable tel quel   */
/* ------------------------------------------------------------------ */

export interface OptionsHtmlSite {
  type: TypeProjet;
  nom: string;
  /** Industrie du dataset sites_web (tokens de design). Défaut « tech ». */
  industrie?: string;
  /** Description libre (SEO) — neutralisée (échappement HTML complet). */
  description?: string;
}

export interface ResultatHtml {
  titre: string;
  fichier: string;
  /** Document HTML complet, autonome, responsive — prêt à publier. */
  html: string;
  tokens: DesignTokens;
  notes: string[];
}

/** Échappement HTML complet (& < > " ') pour toute entrée utilisateur. */
export function echapperHtml(entree: string): string {
  return entree
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MAX_DESCRIPTION = 160;

const STYLES_CSS = (tok: DesignTokens): string => `
  :root {
    --accent: ${tok.accent};
    --accent-clair: ${tok.accentClair};
    --texte: ${tok.texte};
    --fond: ${tok.fond};
    --muted: ${tok.muted};
  }
  @media (prefers-color-scheme: dark) {
    :root { --texte: #f1f5f9; --fond: #0f172a; --accent-clair: #1e293b; }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--fond); color: var(--texte);
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    font-size: clamp(1rem, 2.5vw, 1.0625rem); line-height: 1.6;
  }
  main { max-width: 60rem; margin: 0 auto; padding: clamp(1rem, 4vw, 2.5rem); }
  h1 { font-size: clamp(1.8rem, 6vw, 2.6rem); color: var(--accent); margin: 0 0 .5rem; }
  h2 { font-size: clamp(1.3rem, 4vw, 1.6rem); color: var(--accent); margin-top: 2rem; }
  h3 { font-size: 1.05rem; margin: 0 0 .25rem; }
  a { color: var(--accent); }
  a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
    outline: 3px solid var(--accent); outline-offset: 2px;
  }
  .grille { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); padding: 0; list-style: none; }
  .carte { border: 1px solid var(--muted); border-radius: .75rem; padding: 1rem; }
  .visuel { height: 8rem; border-radius: .5rem; background: var(--accent-clair); }
  .prix { color: var(--accent); font-weight: 600; }
  .bouton {
    display: inline-block; background: var(--accent); color: #fff; border: none;
    padding: .6rem 1.2rem; border-radius: .5rem; cursor: pointer; font-size: 1rem;
  }
  .sauter { position: absolute; left: -999px; }
  .sauter:focus { left: 1rem; top: 1rem; background: var(--accent-clair); padding: .5rem 1rem; }
  input, select, textarea {
    font: inherit; padding: .5rem .75rem; border: 1px solid var(--muted);
    border-radius: .4rem; width: 100%; max-width: 26rem;
  }
  label { display: block; margin-top: 1rem; font-size: .95rem; }
  table { border-collapse: collapse; width: 100%; font-size: .95rem; }
  td, th { text-align: left; padding: .4rem .6rem; border-bottom: 1px solid var(--muted); }
  details { border: 1px solid var(--muted); border-radius: .5rem; padding: .6rem 1rem; margin-top: .5rem; }
  summary { cursor: pointer; font-weight: 600; }
  footer { margin-top: 2.5rem; font-size: .9rem; color: var(--muted); }
  .barres { display: flex; align-items: flex-end; gap: .4rem; height: 8rem; margin-top: 1rem; }
  .barres span { flex: 1; background: var(--accent); border-radius: .3rem .3rem 0 0; }
`;

function enteteHtml(titre: string, description: string, nom: string, tok: DesignTokens): string[] {
  const d = echapperHtml(description.slice(0, MAX_DESCRIPTION));
  return [
    "<!DOCTYPE html>",
    '<html lang="fr">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${echapperHtml(titre)}</title>`,
    `  <meta name="description" content="${d}">`,
    `  <meta property="og:title" content="${echapperHtml(titre)}">`,
    `  <meta property="og:description" content="${d}">`,
    '  <meta property="og:type" content="website">',
    "  <style>" + STYLES_CSS(tok).replace(/\n/g, "\n  ") + "</style>",
    "</head>",
    "<body>",
    `  <a class="sauter" href="#contenu">Aller au contenu</a>`,
    `  <main id="contenu">`,
    `    <header>`,
    `      <h1>${nom}</h1>`,
    `    </header>`,
  ];
}

function piedHtml(nom: string): string[] {
  return [
    `    </main>`,
    `    <footer>Contact : contact@exemple.fr — © ${nom} — <a href="#contenu">haut de page</a></footer>`,
    "  </body>",
    "</html>",
  ];
}

/** Sections « site » du dataset → HTML statique (a11y par défaut). */
function sectionsHtml(type: TypeProjet, nom: string): string[] {
  const clefs = ARCHETYPES_SITES[type]?.sections ?? [];
  const lignes: string[] = [];
  let compteur = 0;
  for (const clef of clefs) {
    compteur += 1;
    const id = "section-" + compteur;
    const t = (txt: string) => `      <h2 id="${id}">${txt}</h2>`;
    switch (clef) {
      case "en-tete":
      case "pied":
        continue; // gérés par l'enveloppe
      case "hero":
        lignes.push(
          `    <section aria-labelledby="section-hero">`,
          t("Bienvenue"),
          `      <p>${nom} — présentation, services et contact, tout sur une seule page rapide et accessible.</p>`,
          `      <p><a class="bouton" href="#contact">Nous contacter</a></p>`,
          `    </section>`,
        );
        continue;
      case "services":
      case "specialites":
      case "programmes":
        lignes.push(
          `    <section aria-labelledby="section-services">`,
          t(clef === "services" ? "Nos services" : clef === "specialites" ? "Spécialités" : "Programmes"),
          `      <ul class="grille">`,
          ...["Consultation", "Accompagnement", "Suivi personnalisé"].map(
            (s) => `        <li class="carte"><h3>${s}</h3><p>Description du ${s.toLowerCase()} proposé par ${nom}.</p></li>`,
          ),
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "temoignages":
        lignes.push(
          `    <section aria-labelledby="section-temoignages">`,
          t("Témoignages"),
          `      <blockquote>« Un service remarquable, livré dans les délais. » — Client 2025</blockquote>`,
          `    </section>`,
        );
        continue;
      case "faq":
        lignes.push(
          `    <section aria-labelledby="section-faq">`,
          t("Questions fréquentes"),
          `      <details><summary>Quels sont vos délais ?</summary><p>Réponse sous 24 h ouvrées.</p></details>`,
          `      <details><summary>Proposez-vous un devis ?</summary><p>Oui, devis gratuit sur simple demande.</p></details>`,
          `    </section>`,
        );
        continue;
      case "contact":
        lignes.push(
          `    <section id="contact" aria-labelledby="section-contact">`,
          t("Contact"),
          `      <form id="form-contact">`,
          `        <label for="c-nom">Nom</label>`,
          `        <input id="c-nom" name="nom" required>`,
          `        <label for="c-email">E-mail</label>`,
          `        <input id="c-email" name="email" type="email" required>`,
          `        <label for="c-message">Message</label>`,
          `        <textarea id="c-message" name="message" rows="4" required></textarea>`,
          `        <p id="contact-erreur" role="alert" style="color:#dc2626"></p>`,
          `        <button class="bouton" type="submit">Envoyer</button>`,
          `      </form>`,
          `    </section>`,
        );
        continue;
      case "galerie":
      case "realisations":
        lignes.push(
          `    <section aria-labelledby="section-galerie">`,
          t(clef === "galerie" ? "Galerie" : "Réalisations"),
          `      <ul class="grille">`,
          ...[1, 2, 3].map((i) => `        <li class="carte"><div class="visuel"></div><h3>Projet ${i}</h3></li>`),
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "a-propos":
        lignes.push(
          `    <section aria-labelledby="section-apropos">`,
          t("À propos"),
          `      <p>${nom} : parcours, techniques et valeurs présentés en trois paragraphes courts.</p>`,
          `    </section>`,
        );
        continue;
      case "menu":
        lignes.push(
          `    <section aria-labelledby="section-menu">`,
          t("Menu"),
          `      <ul>`,
          ...[
            ["Plat du jour", 5000],
            ["Grillade mixte", 8000],
            ["Dessert maison", 2500],
          ].map(
            ([plat, prix]) =>
              `        <li>${plat} — <span class="prix">${(Number(prix) / 100).toFixed(2)} €</span></li>`,
          ),
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "horaires":
        lignes.push(
          `    <section aria-labelledby="section-horaires">`,
          t("Horaires"),
          `      <table>`,
          `        <tr><th scope="row">Mardi — Vendredi</th><td>11h — 22h</td></tr>`,
          `        <tr><th scope="row">Samedi — Dimanche</th><td>12h — 23h</td></tr>`,
          `      </table>`,
          `    </section>`,
        );
        continue;
      case "reservation":
      case "rendezvous":
        lignes.push(
          `    <section aria-labelledby="section-rendezvous">`,
          t(clef === "reservation" ? "Réserver" : "Rendez-vous"),
          `      <p>Appelez le +33 1 23 45 67 89 ou réservez en ligne via notre standard.</p>`,
          `    </section>`,
        );
        continue;
      case "annonces":
      case "catalogue":
        lignes.push(
          `    <section aria-labelledby="section-annonces">`,
          t(clef === "annonces" ? "Annonces" : "Catalogue"),
          `      <ul class="grille" id="liste-annonces">`,
          `        <li class="carte"><div class="visuel"></div><h3>Bien / article 1</h3><p class="prix">120 000</p></li>`,
          `        <li class="carte"><div class="visuel"></div><h3>Bien / article 2</h3><p class="prix">85 000</p></li>`,
          `        <li class="carte"><div class="visuel"></div><h3>Bien / article 3</h3><p class="prix">210 000</p></li>`,
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "recherche":
        lignes.push(
          `    <section aria-labelledby="section-recherche">`,
          t("Recherche"),
          `      <label for="q">Filtrer</label>`,
          `      <input id="q" type="search" placeholder="Votre recherche…">`,
          `    </section>`,
        );
        continue;
      case "actualites":
      case "articles":
        lignes.push(
          `    <section aria-labelledby="section-actualites">`,
          t(clef === "actualites" ? "Actualités" : "Articles"),
          `      <ul>`,
          `        <li>Titre de l'article — 01/11/2026</li>`,
          `        <li>Autre actualité — 15/10/2026</li>`,
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "statistiques":
        lignes.push(
          `    <section aria-labelledby="section-stats">`,
          t("Chiffres clés"),
          `      <ul class="grille">`,
          `        <li class="carte"><strong>850</strong> clients</li>`,
          `        <li class="carte"><strong>42</strong> partenaires</li>`,
          `        <li class="carte"><strong>96 %</strong> de satisfaction</li>`,
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "processus":
        lignes.push(
          `    <section aria-labelledby="section-processus">`,
          t("Processus"),
          `      <ol><li>Cadrage</li><li>Réalisation</li><li>Livraison et suivi</li></ol>`,
          `    </section>`,
        );
        continue;
      case "tarifs":
        lignes.push(
          `    <section aria-labelledby="section-tarifs">`,
          t("Tarifs"),
          `      <ul class="grille">`,
          `        <li class="carte"><h3>Essentiel</h3><p class="prix">1 500 €</p></li>`,
          `        <li class="carte"><h3>Recommandé</h3><p class="prix">3 900 €</p></li>`,
          `        <li class="carte"><h3>Sur-mesure</h3><p>Devis</p></li>`,
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "equipe":
        lignes.push(
          `    <section aria-labelledby="section-equipe">`,
          t("Équipe"),
          `      <ul class="grille">`,
          `        <li class="carte"><h3>Dr A. Mbala</h3><p>Médecine générale</p></li>`,
          `        <li class="carte"><h3>Dr L. Ilunga</h3><p>Spécialiste</p></li>`,
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "saisie":
      case "liste":
      case "compteurs": {
        if (clef === "saisie" && type === "app-liste") {
          lignes.push(
            `    <section aria-labelledby="section-saisie">`,
            t("Ajouter une tâche"),
            `      <form id="form-tache">`,
            `        <label for="tache">Nouvelle tâche</label>`,
            `        <input id="tache" required>`,
            `        <p><button class="bouton" type="submit">Ajouter</button></p>`,
            `      </form>`,
            `    </section>`,
          );
        } else if (clef === "liste" && type === "app-liste") {
          lignes.push(
            `    <section aria-labelledby="section-liste">`,
            t("Mes tâches"),
            `      <ul class="grille" id="liste-taches"></ul>`,
            `    </section>`,
          );
        } else if (clef === "compteurs") {
          lignes.push(
            `    <section aria-labelledby="section-compteurs">`,
            t("Récapitulatif"),
            `      <p id="compteur-taches">Aucune tâche pour l'instant — ajoutez la première.</p>`,
            `    </section>`,
          );
        } else {
          lignes.push(
            `    <section aria-labelledby="${id}">`,
            t(clef.replace(/-/g, " ")),
            `      <p>Section « ${clef} » — contenu à personnaliser (voir dataset sites_web).</p>`,
            `    </section>`,
          );
        }
        continue;
      }
      case "panier":
        lignes.push(
          `    <section aria-labelledby="section-panier">`,
          t("Panier"),
          `      <ul class="grille">`,
          ...[["Article 1", 1500], ["Article 2", 2500], ["Article 3", 10000]].map(
            ([art, prix]) =>
              `        <li class="carte"><h3>${art}</h3><p class="prix">${(Number(prix) / 100).toFixed(2)} €</p><p><button class="bouton" type="button" data-prix="${prix}">Ajouter</button></p></li>`,
          ),
          `      </ul>`,
          `    </section>`,
        );
        continue;
      case "total":
        lignes.push(
          `    <section aria-labelledby="section-total">`,
          t("Total"),
          `      <p class="prix" style="font-size:1.4rem" id="total">0,00 €</p>`,
          `    </section>`,
        );
        continue;
      case "cartes-notes":
        lignes.push(
          `    <section aria-labelledby="section-notes">`,
          t("Mes notes"),
          `      <form id="form-note">`,
          `        <label for="n-titre">Titre</label>`,
          `        <input id="n-titre" required>`,
          `        <label for="n-contenu">Contenu</label>`,
          `        <textarea id="n-contenu" rows="3"></textarea>`,
          `        <p><button class="bouton" type="submit">Ajouter</button></p>`,
          `      </form>`,
          `      <ul class="grille" id="liste-notes"></ul>`,
          `    </section>`,
        );
        continue;
      case "calendrier":
        lignes.push(
          `    <section aria-labelledby="section-calendrier">`,
          t("Choisir une date"),
          `      <label for="rdv-date">Date</label>`,
          `      <input id="rdv-date" type="date">`,
          `    </section>`,
        );
        continue;
      case "creneaux":
        lignes.push(
          `    <section aria-labelledby="section-creneaux">`,
          t("Créneaux"),
          `      <p>`,
          ...["09:00", "10:00", "11:00", "14:00", "15:00", "16:00"].map(
            (c) => `        <button class="bouton" type="button" data-creneau="${c}" style="margin:.2rem">${c}</button>`,
          ),
          `      </p>`,
          `      <p id="rdv-message" role="status"></p>`,
          `    </section>`,
        );
        continue;
      case "confirmation":
        lignes.push(
          `    <section aria-labelledby="section-confirmation">`,
          t("Confirmation"),
          `      <p role="status">Le récapitulatif s'affiche ici après votre réservation.</p>`,
          `    </section>`,
        );
        continue;
      case "cartes-metrics":
      case "graphique":
      case "table": {
        if (clef === "cartes-metrics") {
          lignes.push(
            `    <section aria-labelledby="section-metrics">`,
            t("Indicateurs"),
            `      <ul class="grille">`,
            `        <li class="carte"><h3>Visiteurs</h3><p class="prix">12 840</p><p>+8 %</p></li>`,
            `        <li class="carte"><h3>Commandes</h3><p class="prix">312</p><p>+3 %</p></li>`,
            `        <li class="carte"><h3>Chiffre d'affaires</h3><p class="prix">9 450 000</p><p>−2 %</p></li>`,
            `      </ul>`,
            `    </section>`,
          );
        } else if (clef === "graphique") {
          lignes.push(
            `    <section aria-labelledby="section-graphique">`,
            t("Activité"),
            `      <div class="barres" role="img" aria-label="Histogramme des cinq dernières périodes">`,
            `        <span style="height:42%"></span>`,
            `        <span style="height:68%"></span>`,
            `        <span style="height:55%"></span>`,
            `        <span style="height:80%"></span>`,
            `        <span style="height:47%"></span>`,
            `      </div>`,
            `    </section>`,
          );
        } else {
          lignes.push(
            `    <section aria-labelledby="section-tableau">`,
            t("Détail"),
            `      <table>`,
            `        <thead><tr><th scope="col">Indicateur</th><th scope="col">Valeur</th></tr></thead>`,
            `        <tbody id="corps-tableau">`,
            `          <tr data-nom="1" data-valeur="2"><td>Visiteurs</td><td>12 840</td></tr>`,
            `          <tr data-nom="2" data-valeur="1"><td>Commandes</td><td>312</td></tr>`,
            `          <tr data-nom="3" data-valeur="3"><td>Chiffre d'affaires</td><td>9 450 000</td></tr>`,
            `        </tbody>`,
            `      </table>`,
            `      <p><button class="bouton" type="button" id="tri-nom">Trier par nom</button>`,
            `      <button class="bouton" type="button" id="tri-valeur">Trier par valeur</button></p>`,
            `    </section>`,
          );
        }
        continue;
      }
      default:
        // section sans gabarit dédié : paragraphe honnête (rôle du dataset)
        lignes.push(
          `    <section aria-labelledby="${id}">`,
          t(clef.replace(/-/g, " ")),
          `      <p>Section « ${clef} » — contenu à personnaliser (voir dataset sites_web).</p>`,
          `    </section>`,
        );
        continue;
    }
  }
  return lignes;
}

/** Script inline CSP-sûr (aucun eval, aucun gestionnaire d'attribut) pour les apps. */
function scriptHtml(type: TypeProjet): string {
  const APPS: Partial<Record<TypeProjet, string>> = {
    "app-liste": `
      (function () {
        var form = document.getElementById('form-tache');
        var champ = document.getElementById('tache');
        var liste = document.getElementById('liste-taches');
        if (!form) return;
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var texte = champ.value.trim();
          if (texte.length === 0) return;
          var li = document.createElement('li');
          li.className = 'carte';
          var coche = document.createElement('input');
          coche.type = 'checkbox';
          var span = document.createElement('span');
          span.textContent = texte;
          span.style.marginLeft = '.5rem';
          coche.addEventListener('change', function () { span.style.textDecoration = coche.checked ? 'line-through' : 'none'; });
          li.appendChild(coche); li.appendChild(span); liste.appendChild(li);
          champ.value = '';
        });
      })();`,
    "mini-panier": `
      (function () {
        var total = document.getElementById('total');
        var boutons = document.querySelectorAll('[data-prix]');
        var somme = 0;
        boutons.forEach(function (b) {
          b.addEventListener('click', function () {
            somme += Number(b.getAttribute('data-prix'));
            total.textContent = (somme / 100).toFixed(2) + ' €';
          });
        });
      })();`,
    "app-notes": `
      (function () {
        var form = document.getElementById('form-note');
        var titre = document.getElementById('n-titre');
        var contenu = document.getElementById('n-contenu');
        var recherche = document.getElementById('q');
        var liste = document.getElementById('liste-notes');
        if (!form) return;
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          if (titre.value.trim().length === 0) return;
          var li = document.createElement('li');
          li.className = 'carte';
          var h = document.createElement('h3'); h.textContent = titre.value;
          var p = document.createElement('p'); p.textContent = contenu.value;
          li.appendChild(h); li.appendChild(p); liste.appendChild(li);
          titre.value = ''; contenu.value = '';
        });
        recherche.addEventListener('input', function () {
          var q = recherche.value.toLowerCase();
          liste.querySelectorAll('li').forEach(function (li) {
            li.style.display = li.textContent.toLowerCase().includes(q) ? '' : 'none';
          });
        });
      })();`,
    "prise-rendezvous": `
      (function () {
        var date = document.getElementById('rdv-date');
        var message = document.getElementById('rdv-message');
        var boutons = document.querySelectorAll('[data-creneau]');
        boutons.forEach(function (b) {
          b.addEventListener('click', function () {
            if (date.value.length === 0) { message.textContent = 'Choisissez d\\'abord une date.'; return; }
            message.textContent = 'Rendez-vous confirmé : ' + b.getAttribute('data-creneau') + ' le ' + date.value + '.';
          });
        });
      })();`,
    immobilier: `
      (function () {
        var q = document.getElementById('q');
        var liste = document.getElementById('liste-annonces');
        if (!q || !liste) return;
        q.addEventListener('input', function () {
          var filtre = q.value.toLowerCase();
          liste.querySelectorAll('li').forEach(function (li) {
            li.style.display = li.textContent.toLowerCase().includes(filtre) ? '' : 'none';
          });
        });
      })();`,
    "tableau-de-bord": `
      (function () {
        var corps = document.getElementById('corps-tableau');
        if (!corps) return;
        var triNom = document.getElementById('tri-nom');
        var triValeur = document.getElementById('tri-valeur');
        function appliquer(cle) {
          var lignes = Array.prototype.slice.call(corps.querySelectorAll('tr'));
          lignes.sort(function (a, b) {
            var va = Number(a.getAttribute('data-' + cle));
            var vb = Number(b.getAttribute('data-' + cle));
            return cle === 'nom' ? va - vb : vb - va;
          });
          lignes.forEach(function (l) { corps.appendChild(l); });
        }
        if (triNom) triNom.addEventListener('click', function () { appliquer('nom'); });
        if (triValeur) triValeur.addEventListener('click', function () { appliquer('valeur'); });
      })();`,
    "formulaire-contact": `
      (function () {
        var form = document.getElementById('form-contact');
        if (!form) return;
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var message = document.getElementById('c-message');
          var erreur = document.getElementById('contact-erreur');
          if (message && message.value.trim().length < 10) {
            erreur.textContent = 'Le message doit faire au moins 10 caractères.';
            return;
          }
          erreur.textContent = '';
          form.reset();
          erreur.textContent = 'Merci ! Votre message a été préparé (branchez ici votre backend).';
        });
      })();`,
  };
  return APPS[type] ?? "";
}

/**
 * Génère le SITE WEB COMPLET, autonome (un seul fichier HTML), responsive,
 * accessible, SEO — déterministe et sans évaluation. C'est le livrable direct
 * « site web » de gen3 (it.169, dataset sites_web).
 */
export function genererSiteHtmlComplet(options: OptionsHtmlSite): ResultatHtml {
  const nom = nomAffiche(options.nom);
  const tok = tokensIndustrie(options.industrie);
  const fiche = ARCHETYPES_SITES[options.type];
  const titre = nom + " — " + (fiche?.label ?? "site web");
  const description = (options.description ?? "").trim().slice(0, MAX_DESCRIPTION) || nom + " : " + (fiche?.label ?? "site web").toLowerCase() + " complet, responsive et accessible.";
  const lignes: string[] = [...enteteHtml(titre, description, nom, tok)];
  const sections = sectionsHtml(options.type, nom);
  if (sections.length === 0) {
    lignes.push(`    <section><h2>Contenu</h2><p>${nom} — page d'exemple.</p></section>`);
  } else {
    lignes.push(...sections);
  }
  lignes.push(...piedHtml(nom));
  const script = scriptHtml(options.type);
  if (script.length > 0) lignes.splice(lignes.length - 4, 0, "  <script>" + script + "</script>");
  const html = lignes.join("\n");
  return {
    titre,
    fichier: kebabCase(nom) + "-" + (options.type.replace(/-/g, "-")) + ".html",
    html,
    tokens: tok,
    notes: [
      "HTML autonome : un seul fichier, aucune dépendance externe — publiable tel quel.",
      "Responsive (viewport + clamp() + grilles auto-fit) et dark mode (prefers-color-scheme).",
      "Design system « " + tok.style + " » (industrie " + tok.label + ", dataset sites_web).",
      "Le script inline n'utilise NI eval NI de gestionnaires d'événements en attribut (CSP sans unsafe-eval).",
      "Les formulaires sont préparés côté client : branchez votre backend pour l'envoi réel.",
    ],
  };
}
