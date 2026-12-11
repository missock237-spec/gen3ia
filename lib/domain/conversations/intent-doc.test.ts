import { describe, it, expect } from "vitest";
import { detectExplicitToolIntent } from "@/lib/domain/conversations/engine-intent";
import { conversationToolCatalog } from "@/lib/domain/conversations/engine-tools";

describe("détection livrable — message réel de l'utilisateur", () => {
  it("artifact.create détecté avec le vrai catalogue", () => {
    const catalog = conversationToolCatalog();
    const names = catalog.map((t) => t.name);
    console.log("catalogue:", names.length, "outils — artifact.create présent:", names.includes("artifact.create"));
    const r = detectExplicitToolIntent(
      "Donne moi un rapport détaillé sur l'IA dans un fichier pdf",
      catalog,
      [],
    );
    console.log("détection:", JSON.stringify(r));
    expect(r?.toolName).toBe("artifact.create");
    expect(r?.document?.format).toBe("pdf");
  });
});
