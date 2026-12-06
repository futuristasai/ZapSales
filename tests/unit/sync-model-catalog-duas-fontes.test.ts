/**
 * A SINCRONIZAÇÃO DIÁRIA, INTEIRA, SOBRE UMA TABELA EM MEMÓRIA.
 *
 * O defeito que motivou a primeira versão (13/11/2026): com a chave da Anthropic
 * validada, o seletor "Modelo" do agente oferecia a lista de agosto. O que
 * motivou esta (06/12/2026): o mesmo defeito na OpenAI, no Google e na DeepSeek
 * — o seletor da OpenAI parava no GPT-5.6 com o GPT-6.2 já no ar —, e a
 * curadoria das migrations anunciando preço de meses atrás.
 *
 * Mede o que a rota precisa garantir junto:
 *  - o modelo novo chega ao provedor do FABRICANTE, com o id e o preço dele;
 *  - a linha curada passa a ser mantida (fatos em dia) sem perder o texto;
 *  - o que o fabricante não serve com a própria chave não entra;
 *  - sumir da origem não aposenta na hora — espera a carência;
 *  - silêncio da origem não aposenta ninguém;
 *  - a fonte da OpenRouter segue gravando o que gravava.
 */
import { describe, expect, it } from "vitest";

import {
  CARENCIA_DO_FABRICANTE_MS,
  sincronizarCatalogo,
  type BuscarEndpoints,
} from "@/app/api/v1/cron/sync-model-catalog/route";
import type { EndpointDaOpenRouter, ModeloDaOpenRouter } from "@/lib/ai/catalogo/openrouter";
import { lerParticularidades } from "@/lib/ai/catalogo/particularidades";

interface Linha {
  provider: string;
  model_id: string;
  source: string;
  display_name: string;
  description: string | null;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
  deprecated_at: string | null;
  [k: string]: unknown;
}

/** O recorte do cliente do Supabase que a rota usa, sobre um array. */
function adminEmMemoria(inicial: Linha[], padroesMovidos: unknown[] = []) {
  const tabela = inicial.map((l) => ({ ...l }));
  const chamadasDeRpc: string[] = [];
  type Filtro = (l: Linha) => boolean;

  const consulta = (filtros: Filtro[], aoFim: (linhas: Linha[]) => unknown) => {
    let faixa: [number, number] | null = null;
    let ordem: string | null = null;
    const resolver = () => {
      let linhas = tabela.filter((l) => filtros.every((f) => f(l)));
      if (ordem !== null) {
        const col = ordem;
        linhas = [...linhas].sort((a, b) => String(a[col]).localeCompare(String(b[col])));
      }
      if (faixa !== null) linhas = linhas.slice(faixa[0], faixa[1] + 1);
      return aoFim(linhas);
    };
    const b = {
      eq: (col: string, v: unknown) => {
        filtros.push((l) => l[col] === v);
        return b;
      },
      in: (col: string, vs: unknown[]) => {
        filtros.push((l) => vs.includes(l[col]));
        return b;
      },
      order: (col: string) => {
        ordem = col;
        return b;
      },
      range: (de: number, ate: number) => {
        faixa = [de, ate];
        return b;
      },
      then: (ok: (r: unknown) => unknown) => ok(resolver()),
    };
    return b;
  };

  const admin = {
    from: () => ({
      select: () =>
        consulta([], (linhas) => ({ data: linhas.map((l) => ({ ...l })), error: null })),
      upsert: async (linhas: Linha[]) => {
        for (const nova of linhas) {
          const i = tabela.findIndex(
            (l) => l.provider === nova.provider && l.model_id === nova.model_id,
          );
          if (i >= 0) tabela[i] = { ...tabela[i]!, ...nova };
          else tabela.push({ ...nova });
        }
        return { error: null };
      },
      update: (patch: Partial<Linha>) =>
        consulta([], (linhas) => {
          for (const l of linhas) Object.assign(l, patch);
          return { error: null };
        }),
    }),
    rpc: async (nome: string) => {
      chamadasDeRpc.push(nome);
      return { data: padroesMovidos, error: null };
    },
  };
  const achar = (provider: string, model_id: string) =>
    tabela.find((l) => l.provider === provider && l.model_id === model_id);
  return { admin: admin as never, tabela, achar, chamadasDeRpc };
}

const porToken = (dolaresPorMilhao: number) => String(dolaresPorMilhao / 1_000_000);

const daOpenRouter = (
  id: string,
  nome: string,
  entrada: number,
  saida: number,
  extra: Partial<ModeloDaOpenRouter> = {},
): ModeloDaOpenRouter => ({
  id,
  name: nome,
  context_length: 1_000_000,
  architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
  pricing: { prompt: porToken(entrada), completion: porToken(saida) },
  supported_parameters: ["tools", "temperature"],
  ...extra,
});

const endpoint = (
  provider_name: string,
  entrada: number,
  saida: number,
  extra: Partial<EndpointDaOpenRouter> = {},
): EndpointDaOpenRouter => ({
  provider_name,
  tag: provider_name.toLowerCase(),
  service_tier: null,
  pricing: { prompt: porToken(entrada), completion: porToken(saida) },
  context_length: 1_000_000,
  max_completion_tokens: 64_000,
  supported_parameters: ["tools", "temperature"],
  supports_tool_choice: { required: true, function: true },
  ...extra,
});

const ORIGEM: ModeloDaOpenRouter[] = [
  daOpenRouter("anthropic/claude-opus-5.5", "Anthropic: Claude Opus 5.5", 4, 20),
  daOpenRouter("anthropic/claude-opus-5", "Anthropic: Claude Opus 5", 5, 25),
  daOpenRouter("anthropic/claude-fable-5.1", "Anthropic: Claude Fable 5.1", 10, 50),
  // O preço da lista geral é o do hospedeiro mais barato; o da OpenAI é outro.
  daOpenRouter("openai/gpt-6.2-sol", "OpenAI: GPT-6.2 Sol", 3, 15, {
    reasoning: {
      mandatory: true,
      supported_efforts: ["low", "medium", "high"],
      default_effort: "medium",
    },
  }),
  daOpenRouter("openai/gpt-5.6-sol", "OpenAI: GPT-5.6 Sol", 4, 20),
  // Só a Azure serve: com a chave da OpenAI este id não existe.
  daOpenRouter("openai/gpt-6.1-terra", "OpenAI: GPT-6.1 Terra", 2, 8),
  daOpenRouter("google/gemini-3.6-flash", "Google: Gemini 3.6 Flash", 0.75, 3.75),
];

const QUEM_SERVE: Record<string, EndpointDaOpenRouter[]> = {
  "anthropic/claude-opus-5.5": [endpoint("Anthropic", 4, 20), endpoint("Amazon Bedrock", 4, 20)],
  "anthropic/claude-opus-5": [endpoint("Anthropic", 5, 25)],
  "anthropic/claude-fable-5.1": [endpoint("Anthropic", 10, 50)],
  "openai/gpt-6.2-sol": [
    endpoint("Azure", 3, 15),
    // A faixa prioritária não é o preço que a chave comum paga.
    endpoint("OpenAI", 10, 60, { service_tier: "priority" }),
    endpoint("OpenAI", 5, 30, {
      pricing: { prompt: porToken(5), completion: porToken(30), input_cache_read: porToken(0.5) },
      supported_parameters: ["tools", "reasoning"],
      max_completion_tokens: 128_000,
    }),
  ],
  "openai/gpt-5.6-sol": [endpoint("OpenAI", 4, 20)],
  "openai/gpt-6.1-terra": [endpoint("Azure", 2, 8)],
  "google/gemini-3.6-flash": [
    endpoint("Google AI Studio", 0.75, 3.75),
    endpoint("Google", 0.75, 3.75),
  ],
};

/** Responde por quem serve cada id; `mudos` não respondem (rede, 5xx). */
const conferencia =
  (
    quemServe: Record<string, EndpointDaOpenRouter[]> = QUEM_SERVE,
    mudos: string[] = [],
  ): BuscarEndpoints =>
  async (ids) =>
    new Map(ids.map((id) => [id, mudos.includes(id) ? null : (quemServe[id] ?? [])]));

const CURADA: Linha = {
  provider: "anthropic",
  model_id: "claude-opus-5",
  source: "manual",
  display_name: "Claude Opus 5",
  description: "O mais capaz da Anthropic para trabalho agêntico complexo.",
  // O preço que a migration gravou em agosto — e que ninguém revia.
  input_price_per_million_cents: 1500,
  output_price_per_million_cents: 7500,
  deprecated_at: null,
  is_default_for_provider: false,
};

const HOJE = new Date("2026-12-06T04:15:00.000Z");
const emDias = (n: number) => new Date(HOJE.getTime() + n * 24 * 60 * 60 * 1000);

describe("os modelos novos chegam ao seletor de cada fabricante", () => {
  it("Anthropic: id da API dela, preço e dono", async () => {
    const { admin, achar } = adminEmMemoria([CURADA]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(achar("anthropic", "claude-opus-5-5")).toMatchObject({
      display_name: "Claude Opus 5.5",
      source: "openrouter-anthropic-v2",
      input_price_per_million_cents: 400,
      output_price_per_million_cents: 2000,
      supports_tools: true,
      deprecated_at: null,
    });
    expect(achar("anthropic", "claude-fable-5-1")).toBeDefined();
  });

  it("OpenAI: o preço é o da PRÓPRIA OpenAI na tarifa normal — nem o do hospedeiro mais barato, nem o da faixa prioritária", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(achar("openai", "gpt-6.2-sol")).toMatchObject({
      display_name: "GPT-6.2 Sol",
      source: "openrouter-openai",
      input_price_per_million_cents: 500,
      output_price_per_million_cents: 3000,
      cache_read_price_per_million_cents: 50,
      description: null,
    });
  });

  it("OpenAI: as particularidades vêm do endpoint da OpenAI", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    // A lista geral diz que aceita temperatura (algum hospedeiro aceita e
    // descarta); o endpoint da OpenAI não a lista.
    expect(lerParticularidades(achar("openai", "gpt-6.2-sol")?.["metadata"])).toEqual({
      v: 1,
      reasoning: { mandatory: true, efforts: ["low", "medium", "high"], default: "medium" },
      sampling: "rejected",
      max_output_tokens: 128_000,
      forced_tool_choice: true,
    });
  });

  it("o que só outro hospedeiro serve NÃO entra — com a chave do fabricante o id não existe", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(achar("openai", "gpt-6.1-terra")).toBeUndefined();
    // …mas pela OpenRouter ele existe, e lá continua.
    expect(achar("openrouter", "openai/gpt-6.1-terra")).toBeDefined();
  });

  it("Google: entra quem o Google AI Studio serve", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(achar("google", "gemini-3.6-flash")).toMatchObject({
      source: "openrouter-google",
      input_price_per_million_cents: 75,
      output_price_per_million_cents: 375,
    });
  });

  it("cada fonte presta contas em separado", async () => {
    const { admin } = adminEmMemoria([CURADA]);
    const r = await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(r.fontes.map((f) => f.fonte)).toEqual([
      "openrouter",
      "openrouter-anthropic-v2",
      "openrouter-openai",
      "openrouter-google",
      "openrouter-deepseek",
    ]);
    expect(r.fontes.find((f) => f.fonte === "openrouter-openai")).toMatchObject({
      gravados: 2,
      depreciados: 0,
    });
    expect(r.fontes.every((f) => f.recusado === undefined)).toBe(true);
  });
});

describe("a curadoria passa a ser mantida", () => {
  it("o preço fica em dia, o dono muda — e o texto em português fica", async () => {
    const { admin, tabela, achar } = adminEmMemoria([CURADA]);
    const r = await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(
      tabela.filter((l) => l.provider === "anthropic" && l.model_id === "claude-opus-5"),
    ).toHaveLength(1);
    expect(achar("anthropic", "claude-opus-5")).toMatchObject({
      source: "openrouter-anthropic-v2",
      input_price_per_million_cents: 500,
      output_price_per_million_cents: 2500,
      display_name: CURADA.display_name,
      description: CURADA.description,
      // O que a sincronização não informa, fica como estava.
      is_default_for_provider: false,
    });
    expect(r.fontes.find((f) => f.fonte === "openrouter-anthropic-v2")?.adotados).toBe(1);
  });

  it("linha curada que a origem não conhece não é tocada (o modelo de embedding)", async () => {
    const embedding: Linha = {
      ...CURADA,
      provider: "openai",
      model_id: "text-embedding-3-small",
      display_name: "Embedding",
    };
    const { admin, achar } = adminEmMemoria([embedding]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), emDias(30));

    expect(achar("openai", "text-embedding-3-small")).toEqual(embedding);
  });

  it("outra origem que não é a curadoria é de outro dono, e fica", async () => {
    const deOutroDono: Linha = { ...CURADA, model_id: "claude-opus-5-5", source: "curadoria-fixa" };
    const { admin, achar } = adminEmMemoria([deOutroDono]);
    const r = await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(achar("anthropic", "claude-opus-5-5")).toEqual(deOutroDono);
    expect(r.fontes.find((f) => f.fonte === "openrouter-anthropic-v2")?.preservados).toBe(1);
  });
});

describe("sair da origem", () => {
  const semFable = ORIGEM.filter((m) => !m.id.includes("fable"));

  it("sumir não aposenta na hora: marca a ausência, e o modelo segue no seletor", async () => {
    const { admin, achar } = adminEmMemoria([CURADA]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    const r = await sincronizarCatalogo(admin, async () => semFable, conferencia(), emDias(1));

    expect(achar("anthropic", "claude-fable-5-1")).toMatchObject({
      deprecated_at: null,
      missing_since: emDias(1).toISOString(),
    });
    expect(r.fontes.find((f) => f.fonte === "openrouter-anthropic-v2")).toMatchObject({
      ausentes: 1,
      depreciados: 0,
    });
  });

  it("ausente a carência inteira: aposenta — e a contagem parte do PRIMEIRO dia de ausência", async () => {
    const { admin, achar } = adminEmMemoria([CURADA]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    for (let dia = 1; dia <= 7; dia++) {
      await sincronizarCatalogo(admin, async () => semFable, conferencia(), emDias(dia));
      expect(achar("anthropic", "claude-fable-5-1")?.deprecated_at).toBeNull();
    }
    await sincronizarCatalogo(admin, async () => semFable, conferencia(), emDias(8));

    expect(achar("anthropic", "claude-fable-5-1")).toMatchObject({
      deprecated_at: emDias(8).toISOString(),
      missing_since: emDias(1).toISOString(),
    });
    expect(emDias(8).getTime() - emDias(1).getTime()).toBe(CARENCIA_DO_FABRICANTE_MS);
  });

  it("quem volta dentro da carência perde a marca de ausência", async () => {
    const { admin, achar } = adminEmMemoria([CURADA]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    await sincronizarCatalogo(admin, async () => semFable, conferencia(), emDias(1));
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), emDias(2));

    expect(achar("anthropic", "claude-fable-5-1")).toMatchObject({
      deprecated_at: null,
      missing_since: null,
    });
  });

  it("o fabricante deixa de servir (só outro hospedeiro serve): mesma carência", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    const soNaAzure = { ...QUEM_SERVE, "openai/gpt-5.6-sol": [endpoint("Azure", 4, 20)] };
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(soNaAzure), emDias(1));
    expect(achar("openai", "gpt-5.6-sol")).toMatchObject({
      deprecated_at: null,
      missing_since: emDias(1).toISOString(),
    });

    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(soNaAzure), emDias(8));
    expect(achar("openai", "gpt-5.6-sol")?.deprecated_at).not.toBeNull();
  });

  it("data de saída anunciada e vencida aposenta sem esperar carência", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    const comData = ORIGEM.map((m) =>
      m.id === "openai/gpt-5.6-sol" ? { ...m, expiration_date: "2026-12-11" } : m,
    );

    await sincronizarCatalogo(admin, async () => comData, conferencia(), emDias(1));
    expect(achar("openai", "gpt-5.6-sol")).toMatchObject({
      deprecated_at: null,
      retires_at: "2026-12-11T00:00:00.000Z",
    });

    await sincronizarCatalogo(admin, async () => comData, conferencia(), emDias(6));
    expect(achar("openai", "gpt-5.6-sol")?.deprecated_at).toBe(emDias(6).toISOString());
  });

  it("no dia da data o modelo ainda está no seletor; no dia seguinte, não", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    const comData = ORIGEM.map((m) =>
      m.id === "openai/gpt-5.6-sol" ? { ...m, expiration_date: "2026-12-11" } : m,
    );

    await sincronizarCatalogo(admin, async () => comData, conferencia(), emDias(5)); // 11/12, 04:15 UTC
    expect(achar("openai", "gpt-5.6-sol")?.deprecated_at).toBeNull();
    await sincronizarCatalogo(admin, async () => comData, conferencia(), emDias(6)); // 12/12
    expect(achar("openai", "gpt-5.6-sol")?.deprecated_at).not.toBeNull();
  });

  it("a origem tira o modelo da lista no dia da saída: a data gravada aposenta sem carência", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    const comData = ORIGEM.map((m) =>
      m.id === "openai/gpt-5.6-sol" ? { ...m, expiration_date: "2026-12-11" } : m,
    );
    await sincronizarCatalogo(admin, async () => comData, conferencia(), emDias(1));
    const semEle = ORIGEM.filter((m) => m.id !== "openai/gpt-5.6-sol");

    // Sumiu antes da data: carência normal, segue no seletor.
    await sincronizarCatalogo(admin, async () => semEle, conferencia(), emDias(3));
    expect(achar("openai", "gpt-5.6-sol")).toMatchObject({
      deprecated_at: null,
      retires_at: "2026-12-11T00:00:00.000Z",
    });
    // Passou o dia anunciado: sai, mesmo com só três dias de ausência.
    await sincronizarCatalogo(admin, async () => semEle, conferencia(), emDias(6));
    expect(achar("openai", "gpt-5.6-sol")?.deprecated_at).toBe(emDias(6).toISOString());
  });

  it("modelo com data de saída não entra como novidade", async () => {
    const { admin, achar } = adminEmMemoria([]);
    const comData = ORIGEM.map((m) =>
      m.id === "openai/gpt-5.6-sol" ? { ...m, expiration_date: "2027-03-01" } : m,
    );
    await sincronizarCatalogo(admin, async () => comData, conferencia(), HOJE);

    expect(achar("openai", "gpt-5.6-sol")).toBeUndefined();
    expect(achar("openai", "gpt-6.2-sol")).toBeDefined();
  });
});

describe("silêncio da origem", () => {
  it("conferência que não respondeu não marca ausência nem aposenta", async () => {
    const { admin, achar } = adminEmMemoria([CURADA]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    const antes = { ...achar("anthropic", "claude-fable-5-1")! };

    const r = await sincronizarCatalogo(
      admin,
      async () => ORIGEM,
      conferencia(QUEM_SERVE, ["anthropic/claude-fable-5.1"]),
      emDias(30),
    );

    expect(achar("anthropic", "claude-fable-5-1")).toEqual(antes);
    expect(r.fontes.find((f) => f.fonte === "openrouter-anthropic-v2")?.semConfirmacao).toBe(1);
  });

  it("mais da metade das conferências muda: a rodada do fabricante é recusada, e as outras seguem", async () => {
    const { admin, tabela, achar } = adminEmMemoria([CURADA]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    const anthropicAntes = tabela.filter((l) => l.provider === "anthropic").map((l) => ({ ...l }));

    const r = await sincronizarCatalogo(
      admin,
      async () => ORIGEM,
      conferencia(QUEM_SERVE, ["anthropic/claude-fable-5.1", "anthropic/claude-opus-5.5"]),
      emDias(30),
    );

    expect(r.fontes.find((f) => f.fonte === "openrouter-anthropic-v2")).toMatchObject({
      recusado: true,
      gravados: 0,
    });
    expect(tabela.filter((l) => l.provider === "anthropic")).toEqual(anthropicAntes);
    // A OpenAI respondeu inteira e foi gravada nesta mesma rodada.
    expect(achar("openai", "gpt-6.2-sol")?.["synced_at"]).toBe(emDias(30).toISOString());
  });
});

describe("a fonte da OpenRouter", () => {
  it("segue gravando o catálogo dela, com prefixo", async () => {
    const { admin, tabela } = adminEmMemoria([CURADA]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(
      tabela
        .filter((l) => l.provider === "openrouter")
        .map((l) => l.model_id)
        .sort(),
    ).toEqual(ORIGEM.map((m) => m.id).sort());
  });

  it("ali não há carência: quem some é aposentado na hora, como sempre foi", async () => {
    const { admin, achar } = adminEmMemoria([]);
    await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);
    await sincronizarCatalogo(
      admin,
      async () => ORIGEM.filter((m) => m.id !== "openai/gpt-6.1-terra"),
      conferencia(),
      emDias(1),
    );

    expect(achar("openrouter", "openai/gpt-6.1-terra")?.deprecated_at).toBe(
      emDias(1).toISOString(),
    );
  });
});

describe("o padrão do provedor", () => {
  it("a conferência do padrão roda toda vez, e a troca é reportada", async () => {
    const { admin, chamadasDeRpc } = adminEmMemoria(
      [],
      [{ provider: "google", previous_model: "gemini-3.5-flash", new_model: "gemini-3.6-flash" }],
    );
    const r = await sincronizarCatalogo(admin, async () => ORIGEM, conferencia(), HOJE);

    expect(chamadasDeRpc).toEqual(["fn_reparar_padrao_do_catalogo"]);
    expect(r.padroesMovidos).toEqual([
      { provider: "google", de: "gemini-3.5-flash", para: "gemini-3.6-flash" },
    ]);
  });
});
