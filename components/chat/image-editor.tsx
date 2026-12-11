"use client";

/**
 * ÉDITEUR D'IMAGE gen3 (demande propriétaire 2026-12-11 : « chaque image que
 * gen3 crée, l'utilisateur doit pouvoir la modifier ») : rotation, miroir,
 * luminosité/contraste/saturation, recadrage à la souris — aperçu live sur
 * canvas, export PNG réel. « Joindre à mon prochain message » remet le
 * fichier modifié dans le flux d'attachements du chat (ajouterFichiers).
 * Zéro dépendance externe.
 */

import React from "react";

interface Reglages {
  rotation: 0 | 90 | 180 | 270;
  miroirH: boolean;
  miroirV: boolean;
  luminosite: number; // 0.4 – 1.6
  contraste: number; // 0.4 – 1.8
  saturation: number; // 0 – 2
}

const REGLAGES_NEUTRES: Reglages = { rotation: 0, miroirH: false, miroirV: false, luminosite: 1, contraste: 1, saturation: 1 };

export function EditeurImage({
  src,
  titre,
  onClose,
  onApplique,
}: {
  src: string;
  titre?: string;
  onClose: () => void;
  /** Reçoit le fichier PNG modifié (joindre au prochain message). */
  onApplique: (fichier: File) => void;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const imageRef = React.useRef<HTMLImageElement | null>(null);
  const [reglages, setReglages] = React.useState<Reglages>(REGLAGES_NEUTRES);
  const [recadrage, setRecadrage] = React.useState<{ x: number; y: number; l: number; h: number } | null>(null);
  const glisse = React.useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [, forcerRendu] = React.useReducer((n: number) => n + 1, 0);

  React.useEffect(() => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      imageRef.current = img;
      forcerRendu();
      dessiner();
    };
    img.src = src;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const dessiner = React.useCallback(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // dimensions cibles selon rotation
    const permuté = reglages.rotation === 90 || reglages.rotation === 270;
    const lMax = Math.min(1280, permuté ? img.height : img.width);
    const hMax = Math.min(1280, permuté ? img.width : img.height);
    canvas.width = lMax;
    canvas.height = hMax;

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.filter = `brightness(${reglages.luminosite}) contrast(${reglages.contraste}) saturate(${reglages.saturation})`;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((reglages.rotation * Math.PI) / 180);
    ctx.scale(reglages.miroirH ? -1 : 1, reglages.miroirV ? -1 : 1);
    const echelle = Math.min(lMax / (permuté ? img.height : img.width), hMax / (permuté ? img.width : img.height));
    ctx.drawImage(img, (-img.width * echelle) / 2, (-img.height * echelle) / 2, img.width * echelle, img.height * echelle);
    ctx.restore();

    // rectangle de recadrage (aperçu)
    if (recadrage) {
      ctx.save();
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(recadrage.x, recadrage.y, recadrage.l, recadrage.h);
      ctx.restore();
    }
  }, [reglages, recadrage]);

  React.useEffect(() => {
    dessiner();
  }, [dessiner]);

  /** Export PNG réel de l'aperçu (sans le cadre de recadrage). */
  const exporter = async (télécharger: boolean): Promise<void> => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const blob = await new Promise<Blob | null>((resoudre) => canvas.toBlob(resoudre, "image/png"));
    if (!blob) return;
    const nom = `${(titre ?? "image-gen3").replace(/[^\w-]+/g, "-").slice(0, 40)}-modifiee.png`;
    const fichier = new File([blob], nom, { type: "image/png" });
    if (télécharger) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = nom;
      a.click();
      URL.revokeObjectURL(a.href);
    }
    onApplique(fichier);
  };

  return (
    <div
      role="dialog"
      aria-label="Éditeur d'image gen3"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col gap-3 overflow-auto rounded-xl bg-[#14141a] p-4 text-white shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">✏️ Modifier l&apos;image{titre ? ` — ${titre}` : ""}</h2>
          <button type="button" className="rounded px-2 py-1 text-sm hover:bg-white/10" onClick={onClose}>
            ✕ fermer
          </button>
        </div>

        <canvas
          ref={canvasRef}
          className="mx-auto max-h-[52vh] rounded-lg border border-white/10 bg-black/40"
          onMouseDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            glisse.current = {
              x0: Math.round(((e.clientX - rect.left) / rect.width) * e.currentTarget.width),
              y0: Math.round(((e.clientY - rect.top) / rect.height) * e.currentTarget.height),
              x1: 0,
              y1: 0,
            };
          }}
          onMouseMove={(e) => {
            if (!glisse.current || !canvasRef.current) return;
            const rect = e.currentTarget.getBoundingClientRect();
            glisse.current.x1 = Math.round(((e.clientX - rect.left) / rect.width) * e.currentTarget.width);
            glisse.current.y1 = Math.round(((e.clientY - rect.top) / rect.height) * e.currentTarget.height);
            const g = glisse.current;
            setRecadrage({
              x: Math.max(0, Math.min(g.x0, g.x1)),
              y: Math.max(0, Math.min(g.y0, g.y1)),
              l: Math.abs(g.x1 - g.x0),
              h: Math.abs(g.y1 - g.y0),
            });
          }}
          onMouseUp={() => {
            glisse.current = null;
          }}
          onDoubleClick={() => setRecadrage(null)}
        />
        <p className="text-xs text-white/50">Glissez sur l&apos;image pour tracer un recadrage · double-clic pour l&apos;annuler</p>

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button type="button" className="rounded bg-white/10 px-3 py-1 hover:bg-white/20" onClick={() => setReglages((r) => ({ ...r, rotation: (((r.rotation + 90) % 360) as 0 | 90 | 180 | 270) }))}>
            ↻ tourner
          </button>
          <button type="button" className="rounded bg-white/10 px-3 py-1 hover:bg-white/20" onClick={() => setReglages((r) => ({ ...r, miroirH: !r.miroirH }))}>
            ↔ miroir
          </button>
          <button type="button" className="rounded bg-white/10 px-3 py-1 hover:bg-white/20" onClick={() => setReglages((r) => ({ ...r, miroirV: !r.miroirV }))}>
            ↕ retourner
          </button>
          <label className="flex items-center gap-1">
            ☀️
            <input type="range" min={0.4} max={1.6} step={0.05} value={reglages.luminosite}
              onChange={(e) => setReglages((r) => ({ ...r, luminosite: Number(e.target.value) }))} />
          </label>
          <label className="flex items-center gap-1">
            ◐
            <input type="range" min={0.4} max={1.8} step={0.05} value={reglages.contraste}
              onChange={(e) => setReglages((r) => ({ ...r, contraste: Number(e.target.value) }))} />
          </label>
          <label className="flex items-center gap-1">
            🎨
            <input type="range" min={0} max={2} step={0.05} value={reglages.saturation}
              onChange={(e) => setReglages((r) => ({ ...r, saturation: Number(e.target.value) }))} />
          </label>
          <button type="button" className="rounded bg-white/10 px-3 py-1 hover:bg-white/20" onClick={() => { setReglages(REGLAGES_NEUTRES); setRecadrage(null); }}>
            réinitialiser
          </button>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="rounded bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20" onClick={() => void exporter(true)}>
            ⬇️ télécharger
          </button>
          <button type="button" className="rounded bg-cyan-600 px-3 py-1.5 text-sm font-medium hover:bg-cyan-500" onClick={() => void exporter(false)}>
            📎 joindre à mon prochain message
          </button>
        </div>
      </div>
    </div>
  );
}
