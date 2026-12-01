"use client";

/**
 * CONNEXION COGNITIVE — SCÈNE INTERACTIVE (Phase 2, mission).
 *
 * Canvas animé par requestAnimationFrame (t = secondes réelles) ;
 * capture NORMALISÉE des interactions :
 *  - identifiant d'objet RÉSOLU par hit-test (jamais de pixels bruts) ;
 *  - vecteur normalisé (x, y) dans [0,1] ;
 *  - horodatage précis en ms depuis le début de la scène ;
 *  - DURÉE D'APPUI (ms) — canal cinématique invisible (Phase 3).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { SceneCognitive } from "@/lib/connexion-cognitive/moteur-scene";
import { dessinerScene, objetAuPoint } from "./rendu-scene";

export interface ClicCapture {
  objetId: number;
  x: number;
  y: number;
  tMs: number;
  dureeAppuiMs: number;
}

interface Props {
  scene: SceneCognitive;
  onTermine: (clics: ClicCapture[]) => void;
  /** Nombre de clics attendus (2 réels ; 3 avec le clic leurre LPN). */
  clicsAttendus: number;
  largeur?: number;
  hauteur?: number;
  /** Texte d'aide affiché sous la scène (rappel de la convention, pas de la règle). */
  aide?: string;
}

export function SceneCognitive({ scene, onTermine, clicsAttendus, largeur = 640, hauteur = 400, aide }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const debutRef = useRef<number>(performance.now());
  const clicsRef = useRef<ClicCapture[]>([]);
  const appuiRef = useRef<{ objetId: number; x: number; y: number; tMs: number; debutAppui: number } | null>(null);
  const [nClics, setNClics] = useState(0);
  const [fini, setFini] = useState(false);

  useEffect(() => {
    debutRef.current = performance.now();
    clicsRef.current = [];
    setNClics(0);
    setFini(false);
    let raf = 0;
    const boucle = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const t = (performance.now() - debutRef.current) / 1000;
        dessinerScene(ctx, scene, t, canvas.width, canvas.height);
      }
      raf = requestAnimationFrame(boucle);
    };
    raf = requestAnimationFrame(boucle);
    return () => cancelAnimationFrame(raf);
  }, [scene]);

  const terminerSiComplet = useCallback(() => {
    if (clicsRef.current.length >= clicsAttendus) {
      setFini(true);
      onTermine([...clicsRef.current]);
    }
  }, [clicsAttendus, onTermine]);

  const coordonnees = (e: React.PointerEvent<HTMLCanvasElement>): { xn: number; yn: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { xn: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)), yn: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)) };
  };

  const surPression = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (fini) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { xn, yn } = coordonnees(e);
    const t = performance.now() - debutRef.current;
    const objet = objetAuPoint(scene, t / 1000, xn, yn, canvas.width, canvas.height);
    if (!objet) return;
    appuiRef.current = { objetId: objet.id, x: xn, y: yn, tMs: Math.round(t), debutAppui: t };
  };

  const surRelachement = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (fini || !appuiRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { xn, yn } = coordonnees(e);
    const maintenant = performance.now() - debutRef.current;
    // L'objet résolu est celui du RELÂCHEMENT (l'appui peut glisser) ;
    // le temps de départ et l'horodatage restent ceux de la pression.
    const objet = objetAuPoint(scene, maintenant / 1000, xn, yn, canvas.width, canvas.height) ?? { id: appuiRef.current.objetId };
    clicsRef.current = [...clicsRef.current, {
      objetId: objet.id,
      x: xn,
      y: yn,
      tMs: Math.round(maintenant),
      dureeAppuiMs: Math.max(20, Math.round(maintenant - appuiRef.current.debutAppui)),
    }];
    appuiRef.current = null;
    setNClics(clicsRef.current.length);
    terminerSiComplet();
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <canvas
        ref={canvasRef}
        width={largeur}
        height={hauteur}
        className="w-full max-w-full rounded-xl border border-slate-700 touch-none select-none"
        style={{ aspectRatio: `${largeur}/${hauteur}` }}
        onPointerDown={surPression}
        onPointerUp={surRelachement}
        aria-label="Scène du défi cognitif"
      />
      <div className="flex items-center gap-2 text-sm text-slate-300">
        <span>Clics : {nClics}/{clicsAttendus}</span>
        {aide && <span className="text-slate-400">— {aide}</span>}
      </div>
    </div>
  );
}
