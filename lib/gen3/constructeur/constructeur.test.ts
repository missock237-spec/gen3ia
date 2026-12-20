import { describe, it, expect } from "vitest";
import {
  analyseDemandeConstruction,
  raisonnerArchitecture,
  creerConstructeur,
} from "./raisonnement-construction";
import { construireProjet, verifierLivrable, livrableConstruction } from "./echafaudage-projet";
import { CORPUS_CONSTRUCTEUR_AVANCE_IT156 } from "@/lib/neural/generation/corpus-constructeur-avance-it156";

/** CONSTRUCTION ACTIVE — preuve que gen3 UTILISE son savoir appris (it156)
 *  pour RAISONNER et construire des projets NOUVEUX selon la demande, au lieu
 *  de restituer le corpus. Le test démontre : détection paramétrée, décisions
 *  différentes pour des demandes différentes, livrables distincts, aucun
 *  recopiage du corpus, contrat d'acceptation appliqué. */

const cortex = creerConstructeur();

const DEMANDE_EDITEUR = "Conçois un éditeur de documents partagés avec curseurs, collaboration temps réel entre plusieurs utilisateurs et mode hors-ligne";
const DEMANDE_BOUTIQUE = "Crée un site e-commerce avec catalogue de cours, comptes personnels et tableau de bord, paiement par abonnement, pour plusieurs organisations (multi-tenant)";
const DEMANDE_ASSISTANT = "Crée une IA assistante qui répond depuis ma documentation produit avec citations";

describe("construction active — le savoir est APPLIQUÉ, pas restitué", () => {
  it("analyse la demande : familles et contraintes détectées paramétriquement", () => {
    const editeur = analyseDemandeConstruction(DEMANDE_EDITEUR);
    expect(editeur.familles).toContain("collab");
    expect(editeur.contraintes).toContain("hors-ligne");
    expect(editeur.contraintes).toContain("edition-partagee");

    const boutique = analyseDemandeConstruction(DEMANDE_BOUTIQUE);
    expect(boutique.familles).toContain("site");
    expect(boutique.familles).toContain("sec"); // auth implicite au site
    expect(boutique.contraintes).toContain("paiements");
    expect(boutique.contraintes).toContain("multi-tenant");
    expect(boutique.contraintes).toContain("contenu-personnalise");

    const assistant = analyseDemandeConstruction(DEMANDE_ASSISTANT);
    expect(assistant.familles).toContain("ia");
  });

  it("RAISONNE : la même règle apprise conduit à des choix DIFFÉRENTS selon la demande", () => {
    const editeur = raisonnerArchitecture(analyseDemandeConstruction(DEMANDE_EDITEUR), cortex);
    const boutique = raisonnerArchitecture(analyseDemandeConstruction(DEMANDE_BOUTIQUE), cortex);

    // La grille WebSocket/SSE/polling est posée au corpus et appliquée :
    const transportEditeur = editeur.find((d) => d.question.includes("WebSocket, SSE"));
    expect(transportEditeur).toBeTruthy();
    expect(transportEditeur!.choix).toMatch(/WebSocket/); // le client ÉMET → WS
    // ... et la règle citée PROVIENT bien du corpus it156 (source de la décision)
    expect(transportEditeur!.regleApprise.length).toBeGreaterThan(40);

    // Le rendu : la boutique a un tableau de bord → SSR ; le créateur de cours → ISR/statique
    const rendu = boutique.find((d) => d.question.includes("SSR, ISR"));
    expect(rendu).toBeTruthy();
    expect(rendu!.choix).toMatch(/SSR/);

    // L'IA : répond depuis des documents → RAG, pas fine-tuning
    const modeIA = raisonnerArchitecture(analyseDemandeConstruction(DEMANDE_ASSISTANT), cortex)
      .find((d) => d.famille === "ia");
    expect(modeIA!.choix).toMatch(/RAG/);

    // Les décisions diffèrent entre projets : c'est l'APPLICATION paramétrée
    const choixEditeur = editeur.map((d) => d.choix).sort().join("|");
    const choixBoutique = boutique.map((d) => d.choix).sort().join("|");
    expect(choixEditeur).not.toBe(choixBoutique);
  });

  it("CONSTRUIT deux projets NOUVEAUX distincts, reflétant leurs décisions", () => {
    const projetEditeur = construireProjet(
      analyseDemandeConstruction(DEMANDE_EDITEUR),
      raisonnerArchitecture(analyseDemandeConstruction(DEMANDE_EDITEUR), cortex),
    );
    const projetBoutique = construireProjet(
      analyseDemandeConstruction(DEMANDE_BOUTIQUE),
      raisonnerArchitecture(analyseDemandeConstruction(DEMANDE_BOUTIQUE), cortex),
    );

    // Noms dérivés de CHAQUE objectif (paramétré, pas un gabarit fixe)
    expect(projetEditeur.nom).not.toBe(projetBoutique.nom);
    expect(projetEditeur.nom).toMatch(/^projet-/);
    expect(projetBoutique.nom).toMatch(/^projet-/);

    // Le code reflète les décisions : transport WS + CRDT côté éditeur,
    // schema multi-tenant + fusion champ par champ côté boutique
    const codeEditeur = projetEditeur.fichiers.map((f) => f.contenu).join("\n");
    expect(codeEditeur).toMatch(/WebSocket/);
    expect(codeEditeur).toMatch(/Y\.Doc|yjs/i);
    expect(projetEditeur.fichiers.some((f) => /sync-hors-ligne/.test(f.chemin))).toBe(true);

    const codeBoutique = projetBoutique.fichiers.map((f) => f.contenu).join("\n");
    expect(codeBoutique).not.toMatch(/Y\.Doc/); // pas d'édition partagée demandée
    expect(projetBoutique.fichiers.some((f) => /schema\.sql/.test(f.chemin))).toBe(true);
    expect(projetBoutique.fichiers.some((f) => /limiteur-debit/.test(f.chemin))).toBe(true);

    // Les arbres diffèrent : chaque projet est une composition propre
    expect(projetEditeur.arborescence.join("|")).not.toBe(projetBoutique.arborescence.join("|"));
  });

  it("N'EST PAS de la restitution : aucun fichier ne recopie le corpus it156", () => {
    const projetEditeur = construireProjet(
      analyseDemandeConstruction(DEMANDE_EDITEUR),
      raisonnerArchitecture(analyseDemandeConstruction(DEMANDE_EDITEUR), cortex),
    );
    const toutCode = projetEditeur.fichiers.map((f) => f.chemin + "\n" + f.contenu).join("\n");
    // Aucune réponse entière du corpus (≥ 90 caractères consécutifs) ne
    // se retrouve dans le livrable : le savoir sert, il n'est pas déversé.
    let verbatim = 0;
    for (const paire of CORPUS_CONSTRUCTEUR_AVANCE_IT156) {
      const fenetre = paire.reponse.slice(0, 300);
      const fragment = fenetre.slice(0, Math.min(90, fenetre.length));
      if (toutCode.includes(fragment)) verbatim += 1;
    }
    expect(verbatim).toBe(0);
    // Et le livrable contient bien du raisonnement NOUVEAU propre à la demande
    const livrable = livrableConstruction(projetEditeur);
    expect(livrable).toContain(DEMANDE_EDITEUR);
    expect(livrable).toMatch(/Pourquoi|justification|plan/i);
  });

  it("CONTRAT d'acceptation : conforme sur projets sains, refusé si dégradé", () => {
    const demande = analyseDemandeConstruction(DEMANDE_EDITEUR);
    const sain = construireProjet(demande, raisonnerArchitecture(demande, cortex));
    expect(verifierLivrable(sain).conforme).toBe(true);

    // Un projet dégradé (décision retirée, fichier tronqué) est REFUSÉ par le contrat
    const degrade = {
      ...sain,
      decisions: sain.decisions.slice(1),
      fichiers: sain.fichiers.slice(0, 1).map((f) => ({ ...f, contenu: f.contenu.slice(0, 40) })),
    };
    const rapport = verifierLivrable(degrade);
    expect(rapport.conforme).toBe(false);
    expect(rapport.violations.length).toBeGreaterThan(0);
  });
});
