/**
 * MOTEUR PHOTORÉALISTE LOCAL — exports propres.
 *
 * Point d'entrée du module photoréaliste de Gen3ia :
 *   - `rendrePhotoreal` : moteur de rendu raster de scènes naturelles
 *     (ciel Rayleigh, relief parallaxe, eau fresnel + sun glitter,
 *     arbres/sujets analytiques, météo, post-traitement photo) ;
 *   - `encoderPng` : encodeur PNG pur (node:zlib + CRC32 à la main) ;
 *   - `Bruit` & co : champs de bruit déterministes (valeur 2D/3D, fbm,
 *     ridged, domaine warping) réutilisables.
 *
 * Module PUR : aucune dépendance externe (uniquement node:zlib et
 * node:perf_hooks), aucun appel réseau, déterminisme bit-à-bit à graine
 * égale.
 */

export { encoderPng } from "./png";
export {
  Bruit,
  bruitBlanc2D,
  bruitBlanc3D,
  creerGraine,
  mulberry32,
} from "./bruit";
export { rendrePhotoreal } from "./rendu";
export type {
  CadrePhotoreal,
  MetaPhotoreal,
  MomentPhotoreal,
  MeteoPhotoreal,
  OptionsPhotoreal,
  ResultatPhotoreal,
  RGB,
  ScenePhotoreal,
} from "./rendu";
