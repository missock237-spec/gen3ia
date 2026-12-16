import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  generateStream: vi.fn(),
}));

vi.mock("../neural/runtime", () => ({
  getNeuralRuntime: () => ({
    engine: {
      generate: mocks.generate,
      generateStream: mocks.generateStream,
    },
  }),
}));

vi.mock("@/lib/billing/execution-meter", () => ({
  recordLLMCallForBilling: vi.fn(),
}));

import { generate, generateStream } from "./router";

const request = {
  task: "image" as const,
  messages: [{
    role: "user" as const,
    content: "Décris cette photo",
    images: [{
      mediaType: "image/png" as const,
      source: { type: "url" as const, url: "https://images.example.test/photo.png" },
    }],
  }],
  requiresVision: true,
};

describe("router — capacités de vision non disponibles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refuse une requête vision avant l'inférence", async () => {
    await expect(generate(request)).rejects.toThrow(
      "La compréhension visuelle n'est pas disponible avec le moteur Gen3 actuel",
    );
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("refuse aussi le flux avant d'émettre des fragments", async () => {
    await expect(generateStream(request, { onDelta: vi.fn() })).rejects.toThrow(
      "La compréhension visuelle n'est pas disponible avec le moteur Gen3 actuel",
    );
    expect(mocks.generateStream).not.toHaveBeenCalled();
  });
});
