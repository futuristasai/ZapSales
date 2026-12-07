/**
 * O SELETOR "MODELO PADRÃO" SÓ OFERECE MODELO QUE CONVERSA.
 *
 * Medido em produção em 06/12/2026: com a lista da OpenAI já automática, o
 * seletor de Provedores de IA › Modelo padrão terminava em "Text Embedding 3
 * Small" — o modelo que indexa o material, e que não conversa.
 */
import { describe, expect, it } from "vitest";

import { modelosDoPadrao } from "@/lib/ai/pontos/modelos-do-padrao";

const CATALOGO = [
  { provider: "openai", model_id: "gpt-6.2-sol", supports_tools: true },
  { provider: "openai", model_id: "text-embedding-3-small", supports_tools: false },
  { provider: "google", model_id: "gemini-3.6-flash", supports_tools: true },
];

describe("modelosDoPadrao", () => {
  it("fica só com os do provedor escolhido que têm ferramenta", () => {
    expect(modelosDoPadrao(CATALOGO, "openai", "gpt-6.2-sol").map((m) => m.model_id)).toEqual([
      "gpt-6.2-sol",
    ]);
  });

  it("o padrão já gravado continua na lista mesmo sem ferramenta", () => {
    // Escondê-lo deixaria o campo vazio numa tela que afirma qual é o padrão.
    expect(
      modelosDoPadrao(CATALOGO, "openai", "text-embedding-3-small").map((m) => m.model_id),
    ).toEqual(["gpt-6.2-sol", "text-embedding-3-small"]);
  });

  it("provedor sem modelo no catálogo devolve vazio (a tela vira campo livre)", () => {
    expect(modelosDoPadrao(CATALOGO, "custom", null)).toEqual([]);
  });
});
