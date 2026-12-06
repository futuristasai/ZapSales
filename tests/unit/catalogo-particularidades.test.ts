/**
 * O QUE CADA MODELO ACEITA — a leitura e a montagem de `metadata.capabilities`.
 *
 * O erro caro aqui tem duas direções. Ler uma forma desconhecida como se fosse
 * "não aceita" tiraria um parâmetro de um agente que funciona; e montar
 * "aceita" a partir do silêncio da origem mandaria ao modelo um parâmetro que
 * ele recusa com erro 400. Por isso o que mais se mede abaixo é o `null`.
 */
import { describe, expect, it } from "vitest";

import { extrairParticularidades, lerParticularidades } from "@/lib/ai/catalogo/particularidades";

const COMPLETA = {
  v: 1,
  reasoning: { mandatory: true, efforts: ["low", "medium", "high"], default: "medium" },
  sampling: "rejected",
  max_output_tokens: 128_000,
  forced_tool_choice: true,
};

describe("lerParticularidades", () => {
  it("devolve o que foi gravado", () => {
    expect(lerParticularidades({ capabilities: COMPLETA })).toEqual(COMPLETA);
  });

  it.each([
    ["metadata nulo", null],
    ["metadata vazio — toda linha anterior a 06/12/2026", {}],
    ["metadata que não é objeto", "texto"],
    ["versão que este código não conhece", { capabilities: { ...COMPLETA, v: 2 } }],
    ["amostragem fora do vocabulário", { capabilities: { ...COMPLETA, sampling: "talvez" } }],
    ["teto que não é inteiro positivo", { capabilities: { ...COMPLETA, max_output_tokens: 0 } }],
    ["campo faltando", { capabilities: { v: 1, sampling: "accepted" } }],
  ])("%s → null (não sei), sem lançar", (_caso, metadata) => {
    expect(lerParticularidades(metadata)).toBeNull();
  });

  it("aceita cada campo como desconhecido, um a um", () => {
    const tudoDesconhecido = {
      v: 1,
      reasoning: null,
      sampling: null,
      max_output_tokens: null,
      forced_tool_choice: null,
    };
    expect(lerParticularidades({ capabilities: tudoDesconhecido })).toEqual(tudoDesconhecido);
  });
});

describe("extrairParticularidades", () => {
  it("sem endpoint, vale a lista geral — a régua de quem chama pelo roteador", () => {
    const p = extrairParticularidades(
      {
        id: "openai/gpt-6.2-sol",
        supported_parameters: ["tools", "temperature"],
        top_provider: { max_completion_tokens: 64_000 },
      },
      null,
    );
    expect(p).toEqual({
      v: 1,
      reasoning: null,
      sampling: "accepted",
      max_output_tokens: 64_000,
      // Só o endpoint diz se dá para obrigar uma ferramenta.
      forced_tool_choice: null,
    });
  });

  it("com o endpoint do fabricante, é ELE que manda — a lista geral é a união dos hospedeiros", () => {
    const p = extrairParticularidades(
      {
        id: "openai/gpt-6.2-sol",
        supported_parameters: ["tools", "temperature"],
        top_provider: { max_completion_tokens: 64_000 },
        reasoning: { mandatory: true, supported_efforts: ["low", "high"], default_effort: "low" },
      },
      {
        supported_parameters: ["tools", "reasoning"],
        max_completion_tokens: 128_000,
        supports_tool_choice: { required: true, function: true },
      },
    );
    expect(p).toEqual({
      v: 1,
      reasoning: { mandatory: true, efforts: ["low", "high"], default: "low" },
      sampling: "rejected",
      max_output_tokens: 128_000,
      forced_tool_choice: true,
    });
  });

  it("obrigar ferramenta só conta quando as DUAS formas são aceitas", () => {
    const modelo = { id: "anthropic/claude-fable-5.2" };
    const com = (required: boolean, fn: boolean) =>
      extrairParticularidades(modelo, {
        supported_parameters: ["tools"],
        supports_tool_choice: { required, function: fn },
      }).forced_tool_choice;
    expect(com(true, true)).toBe(true);
    expect(com(true, false)).toBe(false);
    expect(com(false, false)).toBe(false);
  });

  it('origem que não informa parâmetros não vira "recusa"', () => {
    const p = extrairParticularidades({ id: "x/y" }, null);
    expect(p.sampling).toBeNull();
    expect(p.max_output_tokens).toBeNull();
    expect(p.reasoning).toBeNull();
  });

  it("o que a função monta é o que o leitor aceita", () => {
    const p = extrairParticularidades(
      { id: "x/y", supported_parameters: ["tools"], reasoning: { mandatory: false } },
      null,
    );
    expect(lerParticularidades({ capabilities: p })).toEqual(p);
    expect(p.reasoning).toEqual({ mandatory: false, efforts: [], default: null });
  });
});
