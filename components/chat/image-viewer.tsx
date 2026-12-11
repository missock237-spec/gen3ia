"use client";

/**
 * VISIONNEUSE D'IMAGE gen3 — plein écran + ZOOM (réserve au plein écran,
 * demande propriétaire 2026-12-11) : ouverture en overlay, molette/pincement
 * pour zoomer, glisser pour déplacer, plein écran natif du navigateur.
 * Aucune dépendance externe — canvas + events natifs.
 */

import React from "react";

export function ImageViewer({
  src,
  titre,
  onClose,
}: {
  src: string;
  titre?: string;
  onClose: () => void;
}) {
  const conteneurRef = React.useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = React.useState(1);
  const [offset, setOffset] = React.useState({ x: 0, y: 0 });
  const glisse = React.useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const pincement = React.useRef<number | null>(null);

  React.useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "+") setZoom((z) => Math.min(6, z + 0.25));
      if (e.key === "-") setZoom((z) => Math.max(1, z - 0.25));
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, [onClose]);

  const pleinEcran = () => {
    void conteneurRef.current?.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div
      ref={conteneurRef}
      role="dialog"
      aria-label={`Image en plein écran${titre ? ` : ${titre}` : ""}`}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/95 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onWheel={(e) => {
        // ZOOM — uniquement dans la visionneuse plein écran (contrat UI).
        e.preventDefault();
        const delta = e.deltaY > 0 ? -0.15 : 0.15;
        setZoom((z) => Math.min(6, Math.max(1, z + delta)));
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 2) {
          const d = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
          const precedent = pincement.current;
          if (precedent !== null && precedent > 0) {
            setZoom((z) => Math.min(6, Math.max(1, z * (d / precedent))));
          }
          pincement.current = d;
        }
      }}
      onTouchEnd={() => {
        pincement.current = null;
      }}
      onMouseMove={(e) => {
        if (glisse.current && zoom > 1) {
          setOffset({
            x: glisse.current.ox + (e.clientX - glisse.current.x),
            y: glisse.current.oy + (e.clientY - glisse.current.y),
          });
        }
      }}
      onMouseUp={() => {
        glisse.current = null;
      }}
      onMouseLeave={() => {
        glisse.current = null;
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={titre ?? "Image gen3 en plein écran"}
        draggable={false}
        className="max-h-[88vh] max-w-[94vw] select-none rounded-lg shadow-2xl transition-transform duration-100"
        style={{
          transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
          cursor: zoom > 1 ? "grab" : "default",
        }}
        onMouseDown={(e) => {
          if (zoom > 1) glisse.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
        }}
        onDoubleClick={() => {
          setZoom(1);
          setOffset({ x: 0, y: 0 });
        }}
      />
      <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-white shadow-xl">
        <button
          type="button"
          aria-label="Réduire"
          className="px-2 text-lg hover:text-white/80"
          onClick={() => setZoom((z) => Math.max(1, z - 0.25))}
        >
          −
        </button>
        <span className="min-w-[3.2rem] text-center text-sm tabular-nums">{Math.round(zoom * 100)} %</span>
        <button
          type="button"
          aria-label="Agrandir"
          className="px-2 text-lg hover:text-white/80"
          onClick={() => setZoom((z) => Math.min(6, z + 0.25))}
        >
          +
        </button>
        <span className="mx-1 h-5 w-px bg-white/20" />
        <button type="button" className="px-2 text-sm hover:text-white/80" onClick={pleinEcran}>
          ⛶ plein écran
        </button>
        <button type="button" className="px-2 text-sm hover:text-white/80" onClick={onClose}>
          ✕ fermer
        </button>
      </div>
      {titre ? <div className="absolute top-4 left-1/2 -translate-x-1/2 text-sm text-white/70">{titre}</div> : null}
    </div>
  );
}
