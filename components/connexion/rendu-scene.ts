"use client";

/**
 * CONNEXION COGNITIVE — RENDU CANVAS ISOMORPHE (Phase 2, mission).
 *
 * Dessine sur Canvas 2D la scène produite par le moteur déterministe :
 * une même scène (graine) produit exactement les mêmes trajectoires,
 * vitesses, positions relatives sur mobile comme sur ordinateur — le
 * rendu est une fonction PURE de (scène, t), toutes les positions
 * passent par position()/angle()/pulsation() du moteur de scène.
 * Coordonnées normalisées 0-1 multipliées par la taille du canvas.
 */

import type { SceneCognitive, ObjetScene } from "@/lib/connexion-cognitive/moteur-scene";
import { position, angle, pulsation, teinte } from "@/lib/connexion-cognitive/moteur-scene";

/** Ordre de dessin par profondeur (arrière → avant). */
const ORDRE_PROFONDEUR: Record<string, number> = { arriere: 0, milieu: 1, avant: 2 };

/** Dessine la scène à l'instant t (secondes). */
export function dessinerScene(ctx: CanvasRenderingContext2D, scene: SceneCognitive, t: number, largeur: number, hauteur: number): void {
  ctx.clearRect(0, 0, largeur, hauteur);
  // Fond sombre stable (lisibilité des luminances).
  ctx.fillStyle = "#0b1020";
  ctx.fillRect(0, 0, largeur, hauteur);

  const objetsTries = [...scene.objets].sort((a, b) => ORDRE_PROFONDEUR[a.attributs.profondeur] - ORDRE_PROFONDEUR[b.attributs.profondeur]);
  for (const objet of objetsTries) {
    dessinerObjet(ctx, objet, t, largeur, hauteur);
  }

  // SIGNAL LPN — micro-pulsation du cadre, DEUX flashs (convention d'enrôlement).
  if (scene.signalLpn) {
    for (const moment of scene.signalLpn.momentsS) {
      const delta = t - moment;
      if (delta >= 0 && delta < 0.28) {
        const intensite = 1 - delta / 0.28;
        ctx.strokeStyle = `rgba(250, 204, 21, ${(0.85 * intensite).toFixed(3)})`;
        ctx.lineWidth = 4 + 3 * intensite;
        ctx.strokeRect(3, 3, largeur - 6, hauteur - 6);
      }
    }
  }
}

function dessinerObjet(ctx: CanvasRenderingContext2D, objet: ObjetScene, t: number, largeur: number, hauteur: number): void {
  const { x, y } = position(objet, t);
  const cx = x * largeur;
  const cy = y * hauteur;
  const r = objet.rayon * Math.min(largeur, hauteur);
  const intensite = pulsation(objet, t);
  const couleur = teinte(objet.luminance);

  ctx.save();
  ctx.globalAlpha = Math.min(1, objet.opacite * intensite);
  ctx.translate(cx, cy);
  ctx.rotate(angle(objet, t));
  ctx.fillStyle = couleur;
  ctx.strokeStyle = couleur;

  const forme = objet.attributs.forme;
  switch (forme) {
    case "cercle":
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.25, r * 0.75, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "carre":
      ctx.fillRect(-r * 0.9, -r * 0.9, r * 1.8, r * 1.8);
      break;
    case "triangle":
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.1);
      ctx.lineTo(r, r * 0.75);
      ctx.lineTo(-r, r * 0.75);
      ctx.closePath();
      ctx.fill();
      break;
    case "etoile":
      dessinerEtoile(ctx, r);
      ctx.fill();
      break;
  }

  // TEXTURE de surface (lisse / rayures / points) — en niveau sombre.
  if (objet.attributs.texture === "rayures") {
    ctx.save();
    ctx.beginPath();
    ctx.rect(-r, -r, 2 * r, 2 * r);
    ctx.clip();
    ctx.strokeStyle = "rgba(0,0,0,0.5)";
    ctx.lineWidth = Math.max(1, r * 0.09);
    for (let i = -r; i < r; i += Math.max(3, r * 0.32)) {
      ctx.beginPath();
      ctx.moveTo(i, -r);
      ctx.lineTo(i, r);
      ctx.stroke();
    }
    ctx.restore();
  } else if (objet.attributs.texture === "points") {
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, Math.max(1, r * 0.11), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Étoile 5 branches (forme la plus anguleuse). */
function dessinerEtoile(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rayon = i % 2 === 0 ? r * 1.15 : r * 0.5;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const px = Math.cos(a) * rayon;
    const py = Math.sin(a) * rayon;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Résolution d'un objet au pointeur (hit-test) — le client renvoie des
 * IDENTIFIANTS D'OBJETS résolus + vecteurs normalisés 0-1 + horodatages
 * ms (jamais de pixels bruts, mission Phase 2).
 */
export function objetAuPoint(scene: SceneCognitive, t: number, xn: number, yn: number, largeur: number, hauteur: number): ObjetScene | null {
  let meilleur: { objet: ObjetScene; distance: number } | null = null;
  for (const objet of scene.objets) {
    const { x, y } = position(objet, t);
    const dx = xn - x;
    const dy = yn - y;
    const distance = Math.hypot(dx * largeur, dy * hauteur);
    const rayonPx = objet.rayon * Math.min(largeur, hauteur) * 1.35;
    if (distance <= rayonPx && (!meilleur || distance < meilleur.distance)) {
      meilleur = { objet, distance };
    }
  }
  return meilleur?.objet ?? null;
}
