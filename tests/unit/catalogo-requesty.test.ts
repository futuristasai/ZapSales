/**
 * A LISTA DA REQUESTY, TRADUZIDA — medida contra um retrato REAL dela.
 *
 * O retrato (`tests/fixtures/catalogo/requesty-2026-12-07.json`) é a resposta de
 * `GET https://router.requesty.ai/v1/models` em 07/12/2026, com a descrição
 * encurtada. Os números esperados abaixo foram contados por fora deste código
 * (um script em Python sobre o mesmo arquivo), para o teste não conferir a
 * tradução contra ela mesma.
 *
 * O que motivou: o sistema conhecia CINCO modelos da Requesty, escritos à mão.
 * No dia do retrato a lista tinha 799; dos cinco, um não era mais listado e
 * outro tinha saído do ar seis dias antes — e o seletor oferecia os dois.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lerParticularidades } from "@/lib/ai/catalogo/particularidades";
import {
  FONTE_REQUESTY,
  traduzirCatalogoDaRequesty,
  traduzirModeloDaRequesty,
  type ModeloDaRequesty,
} from "@/lib/ai/catalogo/requesty";
import { planejarSincronizacao } from "@/lib/ai/catalogo/sincronizar";

const RETRATO = JSON.parse(
  readFileSync(join(process.cwd(), "tests/fixtures/catalogo/requesty-2026-12-07.json"), "utf8"),
) as { capturado_em: string; modelos: ModeloDaRequesty[] };

const linhas = traduzirCatalogoDaRequesty(RETRATO.modelos);
const linha = (id: string) => linhas.find((l) => l.model_id === id);
const doRetrato = (id: string) => RETRATO.modelos.find((m) => m.id === id);

/** O relógio da rodada do dia do retrato. */
const NO_DIA_DO_RETRATO = new Date("2026-12-07T04:15:00.000Z");

describe("o retrato da lista", () => {
  it("é o que foi medido: 799 modelos, todos de conversa", () => {
    expect(RETRATO.capturado_em).toBe("2026-12-07");
    expect(RETRATO.modelos).toHaveLength(799);
    expect(RETRATO.modelos.every((m) => m.api === "chat")).toBe(true);
  });
});

describe("quem entra no catálogo", () => {
  it("entram os 778 que conversam; os 21 geradores de imagem ficam de fora", () => {
    expect(linhas).toHaveLength(778);
    expect(doRetrato("google/gemini-3-pro-image")).toBeDefined();
    expect(linha("google/gemini-3-pro-image")).toBeUndefined();
    expect(linha("vertex/gemini-3.1-flash-image")).toBeUndefined();
  });

  it("toda linha é do provedor e da fonte `requesty`, com o id como nome", () => {
    for (const l of linhas) {
      expect(l.provider).toBe("requesty");
      expect(l.source).toBe(FONTE_REQUESTY);
      expect(l.display_name).toBe(l.model_id);
    }
  });

  it("não há id repetido — o upsert por (provider, model_id) estouraria", () => {
    expect(new Set(linhas.map((l) => l.model_id)).size).toBe(linhas.length);
    const dobrada = traduzirCatalogoDaRequesty([
      ...RETRATO.modelos.slice(0, 3),
      ...RETRATO.modelos.slice(0, 3),
    ]);
    expect(dobrada.length).toBeLessThanOrEqual(3);
  });

  it("740 dos que entram usam ferramentas — é o que a escolha automática exige", () => {
    expect(linhas.filter((l) => l.supports_tools)).toHaveLength(740);
  });

  it("variante de região e de faixa é modelo próprio, com o id inteiro", () => {
    // O id é o que distingue hospedeiro e região: cortar no `@` ou no `:`
    // fundiria modelos com preço e disponibilidade diferentes.
    const comSufixo = linhas.filter((l) => /[@:]/.test(l.model_id));
    expect(comSufixo.length).toBeGreaterThan(300);
    expect(linha("vertex/gemini-3.1-flash-image:flex")).toBeUndefined();
  });
});

describe("o que não é modelo de conversa não vira linha", () => {
  const base: ModeloDaRequesty = {
    id: "openai/gpt-5.6-luna",
    api: "chat",
    input_price: 2e-7,
    output_price: 1.2e-6,
  };

  it("sem `api: chat` não entra — nem ausente, nem outro valor", () => {
    expect(traduzirModeloDaRequesty({ ...base, api: "embedding" })).toBeNull();
    expect(traduzirModeloDaRequesty({ ...base, api: null })).toBeNull();
    const { api: _api, ...semApi } = base;
    expect(traduzirModeloDaRequesty(semApi)).toBeNull();
  });

  it("quem não devolve texto, ou gera imagem, não entra", () => {
    expect(traduzirModeloDaRequesty({ ...base, supports_output_text: false })).toBeNull();
    expect(traduzirModeloDaRequesty({ ...base, supports_image_generation: true })).toBeNull();
  });

  it("id vazio ou absurdo não entra", () => {
    expect(traduzirModeloDaRequesty({ ...base, id: "   " })).toBeNull();
    expect(traduzirModeloDaRequesty({ ...base, id: "x".repeat(201) })).toBeNull();
    expect(traduzirModeloDaRequesty({ ...base, id: 42 as unknown as string })).toBeNull();
  });

  it("entrada que não é objeto é ignorada, e a lista segue", () => {
    const comLixo = [null, "texto", base] as unknown as ModeloDaRequesty[];
    expect(traduzirCatalogoDaRequesty(comLixo)).toHaveLength(1);
  });
});

describe("preço: dólares por token (número) → centavos por milhão", () => {
  it("o modelo padrão curado bate com o que a migration 0575 semeia", () => {
    expect(linha("openai/gpt-5.6-luna")).toMatchObject({
      input_price_per_million_cents: 20,
      output_price_per_million_cents: 120,
      cache_read_price_per_million_cents: 2,
      context_window: 1_050_000,
      supports_tools: true,
      supports_vision: true,
      retires_at: null,
    });
  });

  it("os quatro da migration 0410 que a lista ainda traz", () => {
    expect(linha("openai/gpt-4o-mini")).toMatchObject({
      input_price_per_million_cents: 15,
      output_price_per_million_cents: 60,
      context_window: 128_000,
    });
    expect(linha("openai/gpt-4.1-mini")).toMatchObject({
      input_price_per_million_cents: 40,
      output_price_per_million_cents: 160,
    });
    expect(linha("google/gemini-2.5-flash")).toMatchObject({
      input_price_per_million_cents: 30,
      output_price_per_million_cents: 250,
    });
    expect(linha("anthropic/claude-haiku-4-5")).toMatchObject({
      input_price_per_million_cents: 100,
      output_price_per_million_cents: 500,
    });
  });

  it("o quinto da 0410 não é mais listado", () => {
    expect(doRetrato("anthropic/claude-sonnet-4-5")).toBeUndefined();
    expect(linha("anthropic/claude-sonnet-4-5")).toBeUndefined();
  });

  it("preço que não fecha em centavo inteiro arredonda PARA CIMA — nunca cobra a menos", () => {
    // tencent/hy4: 83,4 centavos por milhão na origem.
    expect(doRetrato("tencent/hy4")?.input_price).toBeCloseTo(8.34e-7, 12);
    expect(linha("tencent/hy4")?.input_price_per_million_cents).toBe(84);
    // deepinfra/deepseek-v4.1-flash-1017: 9,8.
    expect(linha("deepinfra/deepseek-v4.1-flash-1017")?.input_price_per_million_cents).toBe(10);
  });

  it("gratuito é zero, não nulo — e nenhum modelo do retrato ficou sem preço", () => {
    expect(linha("nvidia/nemotron-3-ultra-550b-a55b")).toMatchObject({
      input_price_per_million_cents: 0,
      output_price_per_million_cents: 0,
    });
    expect(linhas.filter((l) => l.input_price_per_million_cents === null)).toHaveLength(0);
  });

  it("o mesmo id custa diferente em cada roteador — aqui vale o preço da Requesty", () => {
    // Na OpenRouter, no mesmo dia: 75 / 375.
    expect(linha("google/gemini-3.6-flash")).toMatchObject({
      input_price_per_million_cents: 150,
      output_price_per_million_cents: 700,
    });
  });
});

describe("data de saída", () => {
  it("vem em segundos e vira o começo do dia anunciado, em UTC", () => {
    expect(doRetrato("openai/gpt-4o-mini")?.retires).toBe(1_799_884_800);
    expect(linha("openai/gpt-4o-mini")?.retires_at).toBe("2027-01-14T00:00:00.000Z");
    expect(linha("google/gemini-2.5-flash")?.retires_at).toBe("2026-12-01T00:00:00.000Z");
  });

  it("184 dos que entram têm data; 40 já tinham vencido no dia do retrato", () => {
    const comData = linhas.filter((l) => l.retires_at != null);
    expect(comData).toHaveLength(184);
    const fimDoDia = (iso: string) => new Date(iso).getTime() + 24 * 60 * 60 * 1000;
    expect(
      comData.filter((l) => fimDoDia(l.retires_at as string) <= NO_DIA_DO_RETRATO.getTime()),
    ).toHaveLength(40);
  });

  it("valor que não é data não inventa uma", () => {
    const base: ModeloDaRequesty = { id: "a/b", api: "chat" };
    for (const retires of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
      expect(traduzirModeloDaRequesty({ ...base, retires })?.retires_at ?? null).toBeNull();
    }
  });
});

describe("particularidades: o que a lista diz, e o que ela não diz", () => {
  const particularidades = (id: string) => lerParticularidades(linha(id)?.metadata);

  it("temperatura é `não sei` em TODOS — a lista não informa, e `não sei` é `não mexa`", () => {
    for (const l of linhas) {
      const p = lerParticularidades(l.metadata);
      expect(p, l.model_id).not.toBeNull();
      expect(p?.sampling, l.model_id).toBeNull();
      expect(p?.forced_tool_choice, l.model_id).toBeNull();
    }
  });

  it("quem pode desligar o raciocínio (`none` na lista) não é obrigatório", () => {
    expect(particularidades("openai/gpt-5.6-luna")).toEqual({
      v: 1,
      reasoning: {
        mandatory: false,
        efforts: ["none", "low", "medium", "high", "xhigh", "max"],
        default: null,
      },
      sampling: null,
      max_output_tokens: 128_000,
      forced_tool_choice: null,
    });
  });

  it("sem `none` entre os níveis, raciocinar é obrigatório", () => {
    expect(particularidades("google/gemini-3.6-flash")?.reasoning).toEqual({
      mandatory: true,
      efforts: ["low", "medium", "high", "max"],
      default: null,
    });
  });

  it("os níveis ficam com o nome que a Requesty usa (`min`, não `minimal`)", () => {
    expect(particularidades("anthropic/claude-haiku-4-5")?.reasoning?.efforts).toEqual([
      "none",
      "min",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
  });

  it("modelo que não raciocina fica sem bloco de raciocínio", () => {
    expect(doRetrato("openai/gpt-4o-mini")?.supports_reasoning).toBe(false);
    expect(particularidades("openai/gpt-4o-mini")?.reasoning).toBeNull();
    expect(particularidades("openai/gpt-4o-mini")?.max_output_tokens).toBe(16_384);
  });

  it("raciocina mas a lista não traz os níveis: raciocina, sem obrigar e sem níveis", () => {
    expect(doRetrato("bedrock/ergo-1.0@us-west-2")?.supports_reasoning).toBe(true);
    expect(particularidades("bedrock/ergo-1.0@us-west-2")?.reasoning).toEqual({
      mandatory: false,
      efforts: [],
      default: null,
    });
  });

  it("teto de resposta ausente fica `não sei`, não zero", () => {
    expect(particularidades("sference/mammoth-1")?.max_output_tokens).toBeNull();
  });

  it("as contas batem com o retrato: 322 obrigam, 363 deixam desligar, 38 sem níveis, 55 não raciocinam", () => {
    const r = linhas.map((l) => lerParticularidades(l.metadata)?.reasoning ?? null);
    expect(r.filter((x) => x?.mandatory === true)).toHaveLength(322);
    expect(r.filter((x) => x !== null && !x.mandatory && x.efforts.length > 0)).toHaveLength(363);
    expect(r.filter((x) => x !== null && x.efforts.length === 0)).toHaveLength(38);
    expect(r.filter((x) => x === null)).toHaveLength(55);
  });
});

describe("a primeira rodada sobre as cinco linhas da migration 0410", () => {
  // Como a 0575 as deixa: da fonte `requesty`, com o texto em português.
  const cinco = [
    ["openai/gpt-4o-mini", "GPT-4o mini (Requesty)"],
    ["openai/gpt-4.1-mini", "GPT-4.1 mini (Requesty)"],
    ["google/gemini-2.5-flash", "Gemini 2.5 Flash (Requesty)"],
    ["anthropic/claude-haiku-4-5", "Claude Haiku 4.5 (Requesty)"],
    ["anthropic/claude-sonnet-4-5", "Claude Sonnet 4.5 (Requesty)"],
  ].map(([model_id, display_name]) => ({
    model_id: model_id as string,
    display_name: display_name as string,
    description: "Texto em português da migration.",
    source: FONTE_REQUESTY,
    deprecated_at: null,
    missing_since: null,
    retires_at: null,
  }));

  const plano = planejarSincronizacao(linhas, cinco, new Set(), {
    agora: NO_DIA_DO_RETRATO,
    carenciaMs: 7 * 24 * 60 * 60 * 1000,
    adotaCuradoria: true,
    preservaTextos: true,
  });

  it("grava os 738 vivos — os 40 vencidos não entram", () => {
    expect(plano.paraGravar).toHaveLength(738);
  });

  it("o que saiu do ar há seis dias é aposentado NA HORA", () => {
    expect(plano.paraDepreciar).toEqual(["google/gemini-2.5-flash"]);
  });

  it("o que a lista deixou de trazer espera a carência: marca a ausência, não aposenta", () => {
    expect(plano.paraMarcarAusencia).toEqual(["anthropic/claude-sonnet-4-5"]);
  });

  it("os que seguem na lista ganham os fatos em dia e MANTÊM o nome em português", () => {
    const gravada = plano.paraGravar.find((l) => l.model_id === "openai/gpt-4o-mini");
    expect(gravada).toMatchObject({
      display_name: "GPT-4o mini (Requesty)",
      description: "Texto em português da migration.",
      retires_at: "2027-01-14T00:00:00.000Z",
      input_price_per_million_cents: 15,
    });
  });

  it("modelo novo entra com o id como nome", () => {
    expect(plano.paraGravar.find((l) => l.model_id === "openai/gpt-5.6-luna")).toMatchObject({
      display_name: "openai/gpt-5.6-luna",
    });
  });
});
