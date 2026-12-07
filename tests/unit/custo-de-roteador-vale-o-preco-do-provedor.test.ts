/**
 * O MESMO ID CUSTA DIFERENTE EM CADA ROTEADOR — e a conta usa o preço de quem
 * atendeu a chamada (issue #385).
 *
 * `google/gemini-3.6-flash` é vendido pela OpenRouter e pela Requesty. Medido em
 * 07/12/2026: 75/375 centavos por milhão numa, 150/700 na outra; 64 ids em comum
 * entre as duas listas, 9 com preço diferente. `ai_pricing` guarda UMA linha por
 * id — a do provedor mais barato — e `computeCost` não sabia de quem tinha sido
 * a chamada: quem usava a Requesty era cobrado pelo preço da OpenRouter (metade),
 * e o teto de gastos da organização contava a menos.
 *
 * Enquanto a Requesty tinha cinco modelos escritos à mão, o defeito alcançava no
 * máximo cinco ids. Com a lista inteira dela no catálogo, alcança todos os comuns.
 *
 * O que NÃO pode mudar: a conta dos provedores diretos (id sem barra), a de quem
 * chama sem dizer o provedor, e a de embedding.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface LinhaDoCatalogo {
  provider: string;
  model_id: string;
  deprecated_at: string | null;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
}

const estado = {
  catalogo: [] as LinhaDoCatalogo[],
  precos: [] as Array<Record<string, unknown>>,
  /** Consultas por (provider, model_id) feitas a `ai_models`. */
  porProvedor: [] as string[],
  /** Quando ligado, a consulta por (provider, model_id) falha. */
  falhaNoProvedor: false,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      if (tabela === "ai_pricing") {
        return {
          select: () => ({
            is: () => ({
              order: () => ({
                range: async () => ({
                  data: estado.precos,
                  error: null,
                  count: estado.precos.length,
                }),
              }),
            }),
          }),
        };
      }
      const filtros: Record<string, unknown> = {};
      const consulta = {
        // O caminho de antes: por id, em qualquer provedor.
        in: (_coluna: string, ids: string[]) => ({
          limit: async () => ({
            data: estado.catalogo.filter((l) => ids.includes(l.model_id)),
            error: null,
          }),
        }),
        // O caminho novo: a linha DAQUELE provedor.
        eq: (coluna: string, valor: unknown) => {
          filtros[coluna] = valor;
          return consulta;
        },
        limit: () => consulta,
        maybeSingle: async () => {
          estado.porProvedor.push(`${String(filtros.provider)}|${String(filtros.model_id)}`);
          if (estado.falhaNoProvedor) return { data: null, error: { message: "fora do ar" } };
          const linha = estado.catalogo.find(
            (l) => l.provider === filtros.provider && l.model_id === filtros.model_id,
          );
          return { data: linha ?? null, error: null };
        },
      };
      return { select: () => consulta };
    },
  }),
}));

import { _resetPricingCacheForTests, computeCost } from "@/lib/ai/cost";

const UM_MILHAO_DE_CADA = { promptTokens: 1_000_000, completionTokens: 1_000_000 };
const GEMINI = "google/gemini-3.6-flash";

const linha = (
  provider: string,
  model_id: string,
  entrada: number | null,
  saida: number | null,
): LinhaDoCatalogo => ({
  provider,
  model_id,
  deprecated_at: null,
  input_price_per_million_cents: entrada,
  output_price_per_million_cents: saida,
});

beforeEach(() => {
  _resetPricingCacheForTests();
  estado.porProvedor = [];
  estado.falhaNoProvedor = false;
  estado.catalogo = [linha("openrouter", GEMINI, 75, 375), linha("requesty", GEMINI, 150, 700)];
  // `ai_pricing`: uma linha por id, a do provedor mais barato (a da OpenRouter).
  estado.precos = [
    {
      model: GEMINI,
      prompt_cents_per_million_tokens: "75.0000",
      completion_cents_per_million_tokens: "375.0000",
      embedding_cents_per_million_tokens: null,
    },
    {
      model: "gpt-5.6-luna",
      prompt_cents_per_million_tokens: "20.0000",
      completion_cents_per_million_tokens: "120.0000",
      embedding_cents_per_million_tokens: null,
    },
  ];
});

describe("id de roteador, com o provedor informado", () => {
  it("pela Requesty custa o preço da Requesty — não o da OpenRouter", async () => {
    expect(await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA })).toBe(
      150 + 700,
    );
  });

  it("pela OpenRouter custa o preço da OpenRouter", async () => {
    expect(await computeCost({ model: GEMINI, provider: "openrouter", ...UM_MILHAO_DE_CADA })).toBe(
      75 + 375,
    );
  });

  it("a conta segue fracionada, sem arredondar", async () => {
    const centavos = await computeCost({
      model: GEMINI,
      provider: "requesty",
      promptTokens: 256,
      completionTokens: 41,
    });
    expect(centavos).toBeCloseTo((256 * 150 + 41 * 700) / 1_000_000, 10);
  });

  it("gratuito de verdade (0/0) custa zero — e não cai no preço de outro provedor", async () => {
    estado.catalogo = [linha("openrouter", GEMINI, 75, 375), linha("requesty", GEMINI, 0, 0)];
    expect(await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA })).toBe(0);
  });

  it("a segunda chamada do mesmo par não volta ao banco", async () => {
    await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA });
    await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA });
    expect(estado.porProvedor).toEqual([`requesty|${GEMINI}`]);
  });
});

describe("quando o catálogo do provedor não responde a pergunta, vale a conta de antes", () => {
  it("o provedor não tem linha para o id", async () => {
    estado.catalogo = [linha("openrouter", GEMINI, 75, 375)];
    expect(await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA })).toBe(
      75 + 375,
    );
  });

  it("a linha existe mas sem preço nenhum", async () => {
    estado.catalogo = [linha("openrouter", GEMINI, 75, 375), linha("requesty", GEMINI, null, null)];
    expect(await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA })).toBe(
      75 + 375,
    );
  });

  it("a leitura falha: não derruba a conta, e a falha NÃO fica guardada", async () => {
    estado.falhaNoProvedor = true;
    expect(await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA })).toBe(
      75 + 375,
    );
    estado.falhaNoProvedor = false;
    expect(await computeCost({ model: GEMINI, provider: "requesty", ...UM_MILHAO_DE_CADA })).toBe(
      150 + 700,
    );
    expect(estado.porProvedor).toHaveLength(2);
  });
});

describe("o que não muda (controles)", () => {
  it("sem provedor informado: a conta de sempre, e nenhuma pergunta por provedor", async () => {
    expect(await computeCost({ model: GEMINI, ...UM_MILHAO_DE_CADA })).toBe(75 + 375);
    expect(estado.porProvedor).toEqual([]);
  });

  it("provedor direto (id sem barra): a conta de sempre, mesmo com o provedor informado", async () => {
    estado.catalogo.push(linha("openai", "gpt-5.6-luna", 999, 999));
    expect(
      await computeCost({ model: "gpt-5.6-luna", provider: "openai", ...UM_MILHAO_DE_CADA }),
    ).toBe(20 + 120);
    expect(estado.porProvedor).toEqual([]);
  });

  it("embedding não passa pelo preço do provedor", async () => {
    estado.precos.push({
      model: "fabricante/embedding-x",
      prompt_cents_per_million_tokens: null,
      completion_cents_per_million_tokens: null,
      embedding_cents_per_million_tokens: "2.0000",
    });
    estado.catalogo.push(linha("requesty", "fabricante/embedding-x", 500, 500));
    expect(
      await computeCost({
        model: "fabricante/embedding-x",
        provider: "requesty",
        embeddingTokens: 1_000_000,
      }),
    ).toBe(2);
    expect(estado.porProvedor).toEqual([]);
  });
});
