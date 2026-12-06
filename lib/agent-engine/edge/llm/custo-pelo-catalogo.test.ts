import { describe, expect, it } from "vitest";

import { custoPeloCatalogo } from "./custo-pelo-catalogo";
import type { TokenUsage } from "./pricing";

const UM_MILHAO: TokenUsage = {
  inputTokens: 1_000_000,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** Um `db.query` que devolve linhas fixas e guarda o que foi perguntado. */
function bancoCom(linhas: Array<{ entrada: unknown; saida: unknown; leitura_do_cache?: unknown }>) {
  const perguntas: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      perguntas.push({ sql, params });
      return { rows: linhas };
    },
  };
  return { db: db as never, perguntas };
}

describe("custoPeloCatalogo", () => {
  it("modelo que só o catálogo conhece sai com custo, não com null", async () => {
    // O caso que motivou: `claude-fable-5-1` entra no seletor pela sincronização
    // diária, e a tabela escrita à mão não o conhece. O pg devolve numeric como
    // string — a conversão é parte do contrato.
    const { db } = bancoCom([{ entrada: "1000", saida: "5000" }]);
    expect(await custoPeloCatalogo(db, "anthropic", "claude-fable-5-1", UM_MILHAO, "1h")).toBeCloseTo(1000, 6);
  });

  it("filtra pelo provedor da chamada e tenta o id com e sem prefixo", async () => {
    const { db, perguntas } = bancoCom([{ entrada: 400, saida: 2000 }]);
    await custoPeloCatalogo(db, "openrouter", "anthropic/claude-opus-5.5", UM_MILHAO, "1h");
    expect(perguntas[0]?.params).toEqual([
      "openrouter",
      ["anthropic/claude-opus-5.5", "claude-opus-5.5"],
      "anthropic/claude-opus-5.5",
    ]);
  });

  it("modelo aposentado continua com preço — a linha viva só vence no desempate", async () => {
    // Um agente publicado segue rodando no modelo que saiu do seletor. Com o
    // filtro `deprecated_at is null` na cláusula WHERE, a chamada dele saía com
    // custo nulo, e o teto de orçamento soma nulo como zero.
    const { db, perguntas } = bancoCom([{ entrada: 125, saida: 1000 }]);
    await custoPeloCatalogo(db, "openai", "gpt-5", UM_MILHAO, "1h");
    const sql = perguntas[0]!.sql;
    const onde = sql.slice(sql.indexOf("where"), sql.indexOf("order by"));
    expect(onde).not.toContain("deprecated_at");
    expect(sql.slice(sql.indexOf("order by"))).toContain("(deprecated_at is null) desc");
  });

  it("o preço de leitura do cache que a origem informa é o que vale", async () => {
    // GPT-6.2 Sol na OpenAI: US$ 5 de entrada, US$ 0,50 lido do cache. Cobrar o
    // cache como entrada cheia contava dez vezes o gasto de uma conversa longa.
    const { db } = bancoCom([{ entrada: "500", saida: "3000", leitura_do_cache: "50" }]);
    const tudoDoCache: TokenUsage = { ...UM_MILHAO, cacheReadTokens: 1_000_000 };
    expect(await custoPeloCatalogo(db, "openai", "gpt-6.2-sol", tudoDoCache, "1h")).toBeCloseTo(50, 6);
  });

  it("sem preço de cache informado, vale a regra conservadora de antes", async () => {
    const tudoDoCache: TokenUsage = { ...UM_MILHAO, cacheReadTokens: 1_000_000 };
    const semColuna = bancoCom([{ entrada: 500, saida: 3000 }]);
    const comNulo = bancoCom([{ entrada: 500, saida: 3000, leitura_do_cache: null }]);
    expect(await custoPeloCatalogo(semColuna.db, "openai", "gpt-x", tudoDoCache, "1h")).toBeCloseTo(500, 6);
    expect(await custoPeloCatalogo(comNulo.db, "openai", "gpt-x", tudoDoCache, "1h")).toBeCloseTo(500, 6);
  });

  it("catálogo sem a linha → null (desconhecido, nunca zero)", async () => {
    const { db } = bancoCom([]);
    expect(await custoPeloCatalogo(db, "anthropic", "claude-x", UM_MILHAO, "1h")).toBeNull();
  });

  it("linha sem preço → null", async () => {
    const { db } = bancoCom([{ entrada: null, saida: 5000 }]);
    expect(await custoPeloCatalogo(db, "anthropic", "claude-x", UM_MILHAO, "1h")).toBeNull();
  });

  it("falha do banco não derruba a contabilidade da chamada já paga", async () => {
    const db = {
      query: async () => {
        throw new Error("conexão caiu");
      },
    };
    expect(await custoPeloCatalogo(db as never, "anthropic", "claude-x", UM_MILHAO, "1h")).toBeNull();
  });
});
