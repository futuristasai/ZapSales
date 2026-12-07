/**
 * LER AS PARTICULARIDADES NA HORA DA CHAMADA: memória, e nunca lançar.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  esquecerParticularidades,
  particularidadesComLeitura,
  particularidadesPeloBanco,
} from "@/lib/ai/catalogo/particularidades-do-modelo";

const CAPACIDADES = {
  v: 1,
  reasoning: { mandatory: true, efforts: ["low", "medium"], default: "medium" },
  sampling: "rejected",
  max_output_tokens: 128000,
  forced_tool_choice: true,
};

beforeEach(() => esquecerParticularidades());

describe("pelo pg (o motor do agente)", () => {
  it("lê a linha do par (provedor, modelo) e devolve a forma validada", async () => {
    const query = vi.fn(async () => ({ rows: [{ metadata: { capabilities: CAPACIDADES } }] }));
    const p = await particularidadesPeloBanco({ query }, "openai", "gpt-6.2-sol");
    expect(p?.sampling).toBe("rejected");
    expect(query).toHaveBeenCalledWith(expect.stringContaining("public.ai_models"), [
      "openai",
      "gpt-6.2-sol",
    ]);
  });

  it("a segunda pergunta sobre o mesmo modelo não vai ao banco", async () => {
    const query = vi.fn(async () => ({ rows: [{ metadata: { capabilities: CAPACIDADES } }] }));
    await particularidadesPeloBanco({ query }, "openai", "gpt-6.2-sol");
    await particularidadesPeloBanco({ query }, "openai", "gpt-6.2-sol");
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("o mesmo id em outro provedor é outra pergunta", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    await particularidadesPeloBanco({ query }, "openai", "x");
    await particularidadesPeloBanco({ query }, "openrouter", "x");
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("modelo fora do catálogo é `null`, e o não achei também fica na memória", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    expect(await particularidadesPeloBanco({ query }, "custom", "meu-modelo")).toBeNull();
    expect(await particularidadesPeloBanco({ query }, "custom", "meu-modelo")).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("linha sem particularidades, ou em outra forma, é `null`", async () => {
    const semNada = vi.fn(async () => ({ rows: [{ metadata: {} }] }));
    expect(await particularidadesPeloBanco({ query: semNada }, "requesty", "a")).toBeNull();
    const outraForma = vi.fn(async () => ({ rows: [{ metadata: { capabilities: { v: 2 } } }] }));
    expect(await particularidadesPeloBanco({ query: outraForma }, "requesty", "b")).toBeNull();
  });

  it("banco fora do ar não lança, e a falha NÃO fica na memória", async () => {
    const query = vi
      .fn<() => Promise<{ rows: unknown[] }>>()
      .mockRejectedValueOnce(new Error("connection refused"))
      .mockResolvedValueOnce({ rows: [{ metadata: { capabilities: CAPACIDADES } }] });
    expect(await particularidadesPeloBanco({ query }, "openai", "gpt-6.2-sol")).toBeNull();
    expect((await particularidadesPeloBanco({ query }, "openai", "gpt-6.2-sol"))?.sampling).toBe(
      "rejected",
    );
  });

  it("a memória vence depois de dez minutos", async () => {
    vi.useFakeTimers();
    try {
      const query = vi.fn(async () => ({ rows: [] }));
      await particularidadesPeloBanco({ query }, "openai", "y");
      vi.advanceTimersByTime(9 * 60 * 1000);
      await particularidadesPeloBanco({ query }, "openai", "y");
      expect(query).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(2 * 60 * 1000);
      await particularidadesPeloBanco({ query }, "openai", "y");
      expect(query).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("pela consulta de quem chama (workers e rotas)", () => {
  it("lê, valida e guarda na MESMA memória do outro leitor", async () => {
    const ler = vi.fn(async () => ({
      data: { metadata: { capabilities: CAPACIDADES } },
      error: null,
    }));
    expect(
      (await particularidadesComLeitura("google", "gemini-3.6-flash", ler))?.max_output_tokens,
    ).toBe(128000);
    const query = vi.fn(async () => ({ rows: [] }));
    expect(
      (await particularidadesPeloBanco({ query }, "google", "gemini-3.6-flash"))?.sampling,
    ).toBe("rejected");
    expect(query).not.toHaveBeenCalled();
  });

  it("erro do PostgREST, exceção e linha ausente são `null`, sem lançar", async () => {
    expect(
      await particularidadesComLeitura("a", "1", async () => ({
        data: null,
        error: { message: "x" },
      })),
    ).toBeNull();
    expect(
      await particularidadesComLeitura("a", "2", async () => {
        throw new Error("rede");
      }),
    ).toBeNull();
    expect(
      await particularidadesComLeitura("a", "3", async () => ({ data: null, error: null })),
    ).toBeNull();
  });
});
