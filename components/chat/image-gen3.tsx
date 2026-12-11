"use client";

/**
 * CARTE IMAGE GEN3 — chaque image créée par gen3 est VIVANTE (demande
 * propriétaire 2026-12-11) : clic → plein écran + zoom (ImageViewer),
 * bouton modifier → éditeur canvas (EditeurImage), bouton télécharger.
 * « Joindre à mon prochain message » émet un événement global
 * `gen3:joindre-fichier` que le chat écoute pour réutiliser son propre
 * flux d'attachements (sans prop drilling à travers tout le fil).
 */

import React from "react";
import { ImageViewer } from "./image-viewer";
import { EditeurImage } from "./image-editor";

export function CarteImageGen3({ src, titre }: { src: string; titre?: string }) {
  const [pleinEcran, setPleinEcran] = React.useState(false);
  const [edition, setEdition] = React.useState(false);

  const telecharger = () => {
    const a = document.createElement("a");
    a.href = src;
    a.download = `${(titre ?? "image-gen3").replace(/[^\w-]+/g, "-").slice(0, 40)}.png`;
    a.target = "_blank";
    a.rel = "noopener";
    a.click();
  };

  return (
    <div className="nova-carte-image relative inline-block">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={titre ?? "Image générée par Gen3ia"}
        className="nova-image-generee cursor-zoom-in"
        onClick={() => setPleinEcran(true)}
      />
      <div className="mt-1 flex items-center gap-2 text-xs">
        <button type="button" className="rounded bg-white/10 px-2 py-1 hover:bg-white/20" onClick={() => setPleinEcran(true)}>
          🔍 plein écran
        </button>
        <button type="button" className="rounded bg-white/10 px-2 py-1 hover:bg-white/20" onClick={() => setEdition(true)}>
          ✏️ modifier
        </button>
        <button type="button" className="rounded bg-white/10 px-2 py-1 hover:bg-white/20" onClick={telecharger}>
          ⬇️ télécharger
        </button>
      </div>
      {pleinEcran ? <ImageViewer src={src} titre={titre} onClose={() => setPleinEcran(false)} /> : null}
      {edition ? (
        <EditeurImage
          src={src}
          titre={titre}
          onClose={() => setEdition(false)}
          onApplique={(fichier) => {
            window.dispatchEvent(new CustomEvent("gen3:joindre-fichier", { detail: { fichiers: [fichier] } }));
            setEdition(false);
          }}
        />
      ) : null}
    </div>
  );
}
