/** Façade de compatibilité : le noyau reconstruit vit dans lib/neural/runtime.ts
 *  après la perte du working tree ; les scripts survivants importent ici. */
export { composerDepuisConstruction, construireReponse, typeDeQuestion, racineLegere, extraireFaits } from "../runtime";
export type { PaireCorpus, CompositionConstruction, Fait, TypeQuestion } from "../runtime";
