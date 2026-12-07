/**
 * O CAMINHO LEGADO DE CUSTO (`lib/ai/cost.ts`) CONTINUA COBRANDO MODELO APOSENTADO.
 *
 * Com o catálogo dos fabricantes mantido pela rodada diária, modelo passa a ser
 * aposentado sozinho. Um agente publicado segue rodando nele — e o filtro
 * `deprecated_at is null` que havia em `precoDoCatalogo` fazia a chamada sair
 * com custo zero, fora do teto de orçamento. A linha viva só vence a aposentada
 * no desempate.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface LinhaDoCatalogo {
  model_id: string;
  deprecated_at: string | null;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
}

const estado: { catalogo: LinhaDoCatalogo[]; filtros: string[] } = { catalogo: [], filtros: [] };

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      if (tabela === "ai_pricing") {
        // Tabela de preços vazia: é o caso em que o catálogo decide.
        // Lida em páginas (`lerEmPaginas`): filtra, ordena e pede a faixa.
        return {
          select: () => ({
            is: () => ({
              order: () => ({ range: async () => ({ data: [], error: null, count: 0 }) }),
            }),
          }),
        };
      }
      const consulta = {
        in: (_coluna: string, ids: string[]) => {
          estado.filtros.push("in");
          const linhas = estado.catalogo.filter((l) => ids.includes(l.model_id));
          return {
            is: () => {
              estado.filtros.push("is");
              return consulta;
            },
            limit: async () => ({ data: linhas, error: null }),
          };
        },
      };
      return { select: () => consulta };
    },
  }),
}));

import { _resetPricingCacheForTests, computeCost } from "@/lib/ai/cost";

const UM_MILHAO = { promptTokens: 1_000_000, completionTokens: 0 };

describe("computeCost pelo catálogo", () => {
  beforeEach(() => {
    _resetPricingCacheForTests();
    estado.catalogo = [];
    estado.filtros = [];
  });

  it("modelo aposentado sai com o preço dele, não com zero", async () => {
    estado.catalogo = [
      {
        model_id: "gpt-5",
        deprecated_at: "2026-12-12T04:15:00Z",
        input_price_per_million_cents: 125,
        output_price_per_million_cents: 1000,
      },
    ];
    expect(await computeCost({ model: "openai/gpt-5", ...UM_MILHAO })).toBeCloseTo(125, 6);
    // A consulta não filtra mais por `deprecated_at`.
    expect(estado.filtros).toEqual(["in"]);
  });

  it("havendo a linha viva e a aposentada do mesmo id, vale a viva", async () => {
    estado.catalogo = [
      {
        model_id: "gpt-5",
        deprecated_at: "2026-12-12T04:15:00Z",
        input_price_per_million_cents: 999,
        output_price_per_million_cents: 999,
      },
      {
        model_id: "gpt-5",
        deprecated_at: null,
        input_price_per_million_cents: 125,
        output_price_per_million_cents: 1000,
      },
    ];
    expect(await computeCost({ model: "gpt-5", ...UM_MILHAO })).toBeCloseTo(125, 6);
  });

  it("o id exato vence o id sem prefixo, mesmo aposentado", async () => {
    // `openai/gpt-5` na OpenRouter e `gpt-5` na OpenAI têm preços diferentes;
    // quem pagou foi o id que veio na chamada.
    estado.catalogo = [
      {
        model_id: "gpt-5",
        deprecated_at: null,
        input_price_per_million_cents: 125,
        output_price_per_million_cents: 1000,
      },
      {
        model_id: "openai/gpt-5",
        deprecated_at: "2026-12-12T04:15:00Z",
        input_price_per_million_cents: 140,
        output_price_per_million_cents: 1100,
      },
    ];
    expect(await computeCost({ model: "openai/gpt-5", ...UM_MILHAO })).toBeCloseTo(140, 6);
  });
});
