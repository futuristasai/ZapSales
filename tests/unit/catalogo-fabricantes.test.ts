/**
 * OS MODELOS DE CADA FABRICANTE, DERIVADOS DA LISTA PÚBLICA — contra a lista REAL.
 *
 * O erro caro aqui é oferecer no seletor um id que o fabricante não reconhece:
 * o dono escolhe, publica, e o agente fica mudo com "model not found". O
 * segundo erro caro é o contrário — esconder um modelo que funciona.
 *
 * Por isso este arquivo não usa lista inventada. `openrouter-2026-12-06.json` é
 * o recorte da lista pública capturado em 06/12/2026 (os quatro fabricantes,
 * com a resposta de `/endpoints` de cada modelo), e as listas esperadas abaixo
 * foram conferidas, modelo a modelo, contra a documentação oficial de cada
 * fabricante no mesmo dia:
 *   OpenAI    developers.openai.com/api/docs/models e /deprecations
 *   Google    ai.google.dev/gemini-api/docs/models e /deprecations
 *   Anthropic platform.claude.com/docs/en/about-claude/models
 *   DeepSeek  api-docs.deepseek.com/quick_start/pricing
 *
 * Quando a regra mudar, estas listas dizem exatamente o que entrou ou saiu.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  REGRA_DA_ANTHROPIC,
  REGRA_DA_DEEPSEEK,
  REGRA_DA_OPENAI,
  REGRA_DO_GOOGLE,
  candidatosDoFabricante,
  derivarDoFabricante,
  type LinhaDerivada,
  type RegraDoFabricante,
} from "@/lib/ai/catalogo/fabricantes";
import type { EndpointDaOpenRouter, ModeloDaOpenRouter } from "@/lib/ai/catalogo/openrouter";

const FOTO = JSON.parse(
  readFileSync(join(__dirname, "..", "fixtures", "catalogo", "openrouter-2026-12-06.json"), "utf8"),
) as { modelos: ModeloDaOpenRouter[]; endpoints: Record<string, EndpointDaOpenRouter[]> };

const ENDPOINTS = new Map<string, EndpointDaOpenRouter[] | null>(Object.entries(FOTO.endpoints));

/** A derivação inteira de um fabricante sobre a foto, dado o que já existe no banco. */
function derivar(regra: RegraDoFabricante, noBanco: readonly string[] = []) {
  const candidatos = candidatosDoFabricante(regra, FOTO.modelos, new Set(noBanco));
  return derivarDoFabricante(regra, candidatos, ENDPOINTS);
}

const ids = (linhas: readonly LinhaDerivada[]) => linhas.map((l) => l.model_id).sort();
const achar = (linhas: readonly LinhaDerivada[], id: string) => {
  const linha = linhas.find((l) => l.model_id === id);
  if (!linha) throw new Error(`${id} não foi derivado`);
  return linha;
};

/** O que a produção tinha em 06/12/2026, antes desta mudança. */
const NO_BANCO = {
  openai: [
    "gpt-4o",
    "gpt-5",
    "gpt-5-mini",
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-5.4-nano",
    "gpt-5.4-pro",
    "gpt-5.5",
    "gpt-5.5-pro",
    "gpt-5.6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
  ],
  google: [
    "gemini-2.0-flash",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.5-pro",
    "gemini-3.1-pro-preview",
    "gemini-3.5-flash",
    "gemini-3.6-flash",
  ],
  anthropic: [
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-fable-5-2",
    "claude-haiku-4-5",
    "claude-haiku-5-5",
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-opus-5",
    "claude-opus-5-5",
    "claude-sonnet-4-6",
    "claude-sonnet-5",
    "claude-sonnet-5-5",
  ],
  deepseek: ["deepseek-flash", "deepseek-v4-pro"],
} as const;

describe("a foto é a lista real, não um resumo (guarda de vacuidade)", () => {
  it("tem os quatro fabricantes e a conferência de quem serve", () => {
    expect(FOTO.modelos.length).toBeGreaterThan(150);
    expect(ENDPOINTS.size).toBeGreaterThan(100);
    for (const prefixo of ["openai/", "google/", "anthropic/", "deepseek/"]) {
      expect(FOTO.modelos.some((m) => m.id.startsWith(prefixo))).toBe(true);
    }
  });
});

describe("OpenAI", () => {
  it("num catálogo vazio entra só a geração 5 em diante, com o id da API", () => {
    expect(ids(derivar(REGRA_DA_OPENAI).linhas)).toEqual([
      "gpt-5.1",
      "gpt-5.2",
      "gpt-5.4",
      "gpt-5.4-mini",
      "gpt-5.4-nano",
      "gpt-5.5",
      "gpt-5.6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-6-astra",
      "gpt-6-luna",
      "gpt-6-sol",
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6.2-astra",
      "gpt-6.2-sol",
    ]);
  });

  it("as dez entradas `-pro` do GPT-5.6/6.x NUNCA viram modelo", () => {
    // Elas existem na lista e têm endpoint da OpenAI, mas são o modelo base com
    // `reasoning.mode: pro`. Pedir `gpt-6.2-sol-pro` à OpenAI é "model not found".
    const naFoto = FOTO.modelos.filter((m) => /^openai\/gpt-(5\.6|6)[\w.-]*-pro$/.test(m.id));
    expect(naFoto.length).toBe(10);
    // Nem com o id já no banco — só atualizaria uma linha que alguém semeasse.
    const linhas = derivar(REGRA_DA_OPENAI).linhas;
    expect(linhas.some((l) => l.model_id.endsWith("-pro"))).toBe(false);
  });

  it("não entra programação, imagem, uso restrito nem modelo sem endpoint da OpenAI", () => {
    const linhas = ids(derivar(REGRA_DA_OPENAI).linhas);
    for (const fora of [
      "gpt-5.3-codex", // programação — tem endpoint da OpenAI, a palavra o barra
      "gpt-5.2-codex", // só na Azure: a OpenAI o desligou em 23/07/2026
      "gpt-5.6-cyber", // uso restrito, nenhum endpoint
      "gpt-5.2-chat",
      "gpt-chat-latest",
      "gpt-oss-120b", // peso aberto em hospedeiro de terceiro
      "o3",
    ]) {
      expect(linhas).not.toContain(fora);
    }
  });

  it("modelo com data para sair do ar não entra como novidade", () => {
    // `gpt-5-nano` sai em 11/12/2026 — cinco dias depois da foto.
    expect(ids(derivar(REGRA_DA_OPENAI).linhas)).not.toContain("gpt-5-nano");
  });

  it("o que já está no banco é mantido em dia — inclusive o que não entraria sozinho", () => {
    const linhas = derivar(REGRA_DA_OPENAI, NO_BANCO.openai).linhas;
    // gpt-4o (geração 4), os `-pro` da 5.4/5.5 (ids reais) e o gpt-5 que está saindo.
    for (const mantido of ["gpt-4o", "gpt-5", "gpt-5-mini", "gpt-5.4-pro", "gpt-5.5-pro"]) {
      expect(ids(linhas)).toContain(mantido);
      expect(achar(linhas, mantido).entraSozinho).toBe(false);
    }
  });

  it("a data de saída anunciada acompanha a linha", () => {
    const linhas = derivar(REGRA_DA_OPENAI, NO_BANCO.openai).linhas;
    expect(achar(linhas, "gpt-5").retires_at).toBe("2026-12-11T00:00:00.000Z");
    expect(achar(linhas, "gpt-5-mini").retires_at).toBe("2026-12-11T00:00:00.000Z");
    expect(achar(linhas, "gpt-5.6-terra").retires_at).toBeNull();
  });

  it("o preço é o da OpenAI, com o da leitura do cache", () => {
    const linhas = derivar(REGRA_DA_OPENAI, NO_BANCO.openai).linhas;
    // A produção anunciava o gpt-5 a 500/4000 e o gpt-5.6-sol a 400/2000.
    expect(achar(linhas, "gpt-5")).toMatchObject({
      input_price_per_million_cents: 125,
      output_price_per_million_cents: 1000,
    });
    expect(achar(linhas, "gpt-5.6-sol")).toMatchObject({
      input_price_per_million_cents: 500,
      output_price_per_million_cents: 3000,
      cache_read_price_per_million_cents: 50,
    });
    expect(achar(linhas, "gpt-6.2-sol")).toMatchObject({
      display_name: "GPT-6.2 Sol",
      description: null,
      provider: "openai",
      source: "openrouter-openai",
      input_price_per_million_cents: 200,
      output_price_per_million_cents: 1000,
      cache_read_price_per_million_cents: 10,
      supports_tools: true,
      supports_vision: true,
    });
  });

  it("as particularidades vêm do endpoint da OpenAI", () => {
    const linhas = derivar(REGRA_DA_OPENAI, NO_BANCO.openai).linhas;
    // Raciocínio obrigatório: `none` não está entre os níveis.
    expect(achar(linhas, "gpt-6.2-sol").metadata.capabilities).toEqual({
      v: 1,
      reasoning: {
        mandatory: true,
        efforts: ["max", "xhigh", "high", "medium", "low"],
        default: "medium",
      },
      sampling: "rejected",
      max_output_tokens: 128000,
      forced_tool_choice: true,
    });
    // Pode desligar.
    expect(achar(linhas, "gpt-6-luna").metadata.capabilities.reasoning).toEqual({
      mandatory: false,
      efforts: ["max", "xhigh", "high", "medium", "low", "none"],
      default: "medium",
    });
    // O único com `minimal`, e sem `none`.
    expect(achar(linhas, "gpt-5").metadata.capabilities.reasoning?.efforts).toEqual([
      "high",
      "medium",
      "low",
      "minimal",
    ]);
    // Não raciocina, e aceita temperatura.
    expect(achar(linhas, "gpt-4o").metadata.capabilities).toMatchObject({
      reasoning: null,
      sampling: "accepted",
    });
  });
});

describe("Google", () => {
  it("num catálogo vazio entram o Gemini 4 e os Flash correntes", () => {
    expect(ids(derivar(REGRA_DO_GOOGLE).linhas)).toEqual([
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-3.6-flash",
      "gemini-3.8-flash",
      "gemini-4-carbon",
      "gemini-4-hydrogen",
      "gemini-4-neon",
    ]);
  });

  it("id que o Google só atende redirecionando não é oferecido como novo", () => {
    // 3.5 Flash → 3.6 Flash, 3.7 Flash → 3.8 Flash, 4 Argon → 4 Carbon. Os três
    // têm endpoint do Google na foto; quem barra é a lista de redirecionados.
    const linhas = ids(derivar(REGRA_DO_GOOGLE).linhas);
    for (const fora of ["gemini-3.5-flash", "gemini-3.7-flash", "gemini-4-argon"]) {
      expect(linhas).not.toContain(fora);
    }
  });

  it("prévia, imagem e variante não entram", () => {
    const linhas = ids(derivar(REGRA_DO_GOOGLE).linhas);
    for (const fora of [
      "gemini-3-flash-preview",
      "gemini-3.1-pro-preview",
      "gemini-3.1-pro-preview-customtools",
      "gemini-3.1-flash-lite-preview",
      "gemini-3.1-flash-image",
      "gemini-2.5-flash-lite", // geração 2
    ]) {
      expect(linhas).not.toContain(fora);
    }
  });

  it("do que está no banco, só segue quem o Google ainda serve", () => {
    const linhas = ids(derivar(REGRA_DO_GOOGLE, NO_BANCO.google).linhas);
    for (const mantido of [
      "gemini-2.5-flash-lite",
      "gemini-3.1-pro-preview",
      "gemini-3.5-flash",
      "gemini-3.6-flash",
    ]) {
      expect(linhas).toContain(mantido);
    }
    // 2.0 Flash foi desligado em 01/06/2026; 2.5 Flash e 2.5 Pro saíram da lista
    // (o Google os redireciona). Nenhum dos três vem — a carência os aposenta.
    for (const ausente of ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-pro"]) {
      expect(linhas).not.toContain(ausente);
    }
  });

  it("o preço é o do Google, não o do registro geral", () => {
    // O registro geral diz 0,825 / 4,125 para o 3.8 Flash; o Google cobra 0,75 / 3,75.
    expect(achar(derivar(REGRA_DO_GOOGLE).linhas, "gemini-3.8-flash")).toMatchObject({
      input_price_per_million_cents: 75,
      output_price_per_million_cents: 375,
    });
    expect(achar(derivar(REGRA_DO_GOOGLE).linhas, "gemini-4-hydrogen")).toMatchObject({
      display_name: "Gemini 4 Hydrogen",
      input_price_per_million_cents: 150,
      output_price_per_million_cents: 750,
    });
  });

  it("do 3.6 em diante a temperatura é IGNORADA, não aceita", () => {
    const linhas = derivar(REGRA_DO_GOOGLE, NO_BANCO.google).linhas;
    expect(achar(linhas, "gemini-3.6-flash").metadata.capabilities.sampling).toBe("ignored");
    expect(achar(linhas, "gemini-4-neon").metadata.capabilities.sampling).toBe("ignored");
    // Antes do 3.6 ela vale.
    expect(achar(linhas, "gemini-2.5-flash-lite").metadata.capabilities.sampling).toBe("accepted");
    expect(achar(linhas, "gemini-3.1-pro-preview").metadata.capabilities.sampling).toBe("accepted");
  });

  it("no Gemini 4 raciocinar é obrigatório", () => {
    expect(
      achar(derivar(REGRA_DO_GOOGLE).linhas, "gemini-4-hydrogen").metadata.capabilities.reasoning,
    ).toEqual({ mandatory: true, efforts: ["xhigh", "high", "medium", "low"], default: "medium" });
  });
});

describe("Anthropic", () => {
  it("num catálogo vazio entra só a geração 5 em diante, sem Mythos", () => {
    expect(ids(derivar(REGRA_DA_ANTHROPIC).linhas)).toEqual([
      "claude-fable-5",
      "claude-fable-5-1",
      "claude-fable-5-2",
      "claude-haiku-5-5",
      "claude-opus-5",
      "claude-opus-5-5",
      "claude-sonnet-5",
      "claude-sonnet-5-5",
    ]);
  });

  it("a geração 4.5+ que já está no banco passa a ser mantida", () => {
    const linhas = derivar(REGRA_DA_ANTHROPIC, NO_BANCO.anthropic).linhas;
    expect(ids(linhas)).toEqual([...NO_BANCO.anthropic].sort());
    expect(achar(linhas, "claude-haiku-4-5").entraSozinho).toBe(false);
    expect(achar(linhas, "claude-opus-4-7")).toMatchObject({
      input_price_per_million_cents: 500,
      output_price_per_million_cents: 2500,
    });
  });

  it("modelo que só sobrou em revendedor não vem — a Anthropic o aposentou", () => {
    // `claude-sonnet-4.5` segue na lista, mas só na Bedrock (aposentado em 30/11/2026).
    expect(FOTO.modelos.some((m) => m.id === "anthropic/claude-sonnet-4.5")).toBe(true);
    const linhas = derivar(REGRA_DA_ANTHROPIC, [...NO_BANCO.anthropic, "claude-sonnet-4-5"]).linhas;
    expect(ids(linhas)).not.toContain("claude-sonnet-4-5");
  });

  it("o preço de leitura do cache é o da tabela, não a regra de 10%", () => {
    // Fable 5.2: entrada 8,00, cache 0,20 (a regra de 10% daria 0,80).
    expect(achar(derivar(REGRA_DA_ANTHROPIC).linhas, "claude-fable-5-2")).toMatchObject({
      input_price_per_million_cents: 800,
      output_price_per_million_cents: 4000,
      cache_read_price_per_million_cents: 20,
    });
  });

  it("as particularidades batem com a documentação da Anthropic", () => {
    const linhas = derivar(REGRA_DA_ANTHROPIC, NO_BANCO.anthropic).linhas;
    // Sonnet 5.5: recusa temperatura, raciocínio obrigatório, não aceita forçar ferramenta.
    expect(achar(linhas, "claude-sonnet-5-5").metadata.capabilities).toEqual({
      v: 1,
      reasoning: {
        mandatory: true,
        efforts: ["max", "xhigh", "high", "medium", "low"],
        default: "high",
      },
      sampling: "rejected",
      max_output_tokens: 128000,
      forced_tool_choice: false,
    });
    // Sonnet 4.6 e Haiku 4.5 aceitam temperatura e forçar ferramenta.
    expect(achar(linhas, "claude-sonnet-4-6").metadata.capabilities).toMatchObject({
      sampling: "accepted",
      forced_tool_choice: true,
    });
    expect(achar(linhas, "claude-haiku-4-5").metadata.capabilities.sampling).toBe("accepted");
    // Opus 4.7 recusa temperatura, mas aceita forçar ferramenta.
    expect(achar(linhas, "claude-opus-4-7").metadata.capabilities).toMatchObject({
      sampling: "rejected",
      forced_tool_choice: true,
    });
  });
});

describe("DeepSeek", () => {
  it("nenhum modelo entra sozinho — ela não tem regra de nome", () => {
    expect(derivar(REGRA_DA_DEEPSEEK).linhas).toEqual([]);
  });

  it("os dois que existem recebem o preço DA DEEPSEEK, não o do revendedor mais barato", () => {
    const linhas = derivar(REGRA_DA_DEEPSEEK, NO_BANCO.deepseek).linhas;
    expect(ids(linhas)).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
    // O registro geral diz 0,02 / 0,20 para o Flash. A DeepSeek cobra 0,15 / 0,60.
    expect(achar(linhas, "deepseek-flash")).toMatchObject({
      provider: "deepseek",
      source: "openrouter-deepseek",
      input_price_per_million_cents: 15,
      output_price_per_million_cents: 60,
      entraSozinho: false,
    });
    expect(achar(linhas, "deepseek-v4-pro")).toMatchObject({
      input_price_per_million_cents: 66,
      output_price_per_million_cents: 198,
    });
  });

  it("a tela não diz que o Flash enxerga imagem — o motor não a manda", () => {
    // A lista diz que o Flash aceita imagem, e é verdade na API da DeepSeek. Mas
    // o motor não anexa imagem nativa para este provedor, e a coluna é o que a
    // tela lê: `true` aqui seria prometer a leitura de um comprovante que não
    // acontece.
    const flash = achar(derivar(REGRA_DA_DEEPSEEK, NO_BANCO.deepseek).linhas, "deepseek-flash");
    expect(flash.supports_vision).toBe(false);
  });

  it("as fotos de terceiros com nome parecido não viram modelo da DeepSeek", () => {
    // `deepseek/deepseek-chat` é o V3 de peso aberto, não o apelido antigo da API;
    // `deepseek/deepseek-v4-flash` é a prévia de abril, hospedada por terceiros.
    const candidatos = candidatosDoFabricante(
      REGRA_DA_DEEPSEEK,
      FOTO.modelos,
      new Set(["deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-v4-flash"]),
    );
    expect(candidatos.map((c) => c.idDaOpenRouter).sort()).toEqual([
      "deepseek/deepseek-v4-pro-0813",
      "deepseek/deepseek-v4.1-flash-1017",
    ]);
  });
});

describe("o que a derivação nunca aceita, em qualquer fabricante", () => {
  it("variante de tarifa (`:batch`, `:free`, `:tee`) e apelido (`~…-latest`)", () => {
    for (const regra of [REGRA_DA_OPENAI, REGRA_DO_GOOGLE, REGRA_DA_ANTHROPIC, REGRA_DA_DEEPSEEK]) {
      const candidatos = candidatosDoFabricante(regra, FOTO.modelos, new Set());
      expect(candidatos.some((c) => c.idDaOpenRouter.includes(":"))).toBe(false);
      expect(candidatos.some((c) => c.idDaOpenRouter.startsWith("~"))).toBe(false);
    }
  });

  it("conferência que não respondeu não é ausência: o id fica SEM CONFIRMAÇÃO", () => {
    const candidatos = candidatosDoFabricante(
      REGRA_DA_OPENAI,
      FOTO.modelos,
      new Set(NO_BANCO.openai),
    );
    const semUm = new Map(ENDPOINTS);
    semUm.set("openai/gpt-5.6-terra", null);
    const { linhas, semConfirmacao } = derivarDoFabricante(REGRA_DA_OPENAI, candidatos, semUm);
    expect(semConfirmacao).toEqual(["gpt-5.6-terra"]);
    expect(ids(linhas)).not.toContain("gpt-5.6-terra");
  });

  it("modelo sem endpoint do fabricante não é derivado nem fica sem confirmação", () => {
    // É a diferença entre "o fabricante não serve" (sai) e "não sei" (fica).
    const candidatos = candidatosDoFabricante(
      REGRA_DA_OPENAI,
      FOTO.modelos,
      new Set(["gpt-4.1-nano"]),
    );
    const { linhas, semConfirmacao } = derivarDoFabricante(REGRA_DA_OPENAI, candidatos, ENDPOINTS);
    expect(ids(linhas)).not.toContain("gpt-4.1-nano");
    expect(semConfirmacao).toEqual([]);
  });

  it("endpoint do fabricante em faixa especial (prioridade, flex) não conta", () => {
    const candidatos = candidatosDoFabricante(REGRA_DA_OPENAI, FOTO.modelos, new Set());
    const soPrioridade = new Map(ENDPOINTS);
    soPrioridade.set("openai/gpt-6.2-sol", [
      {
        provider_name: "OpenAI",
        tag: "openai/fast",
        service_tier: "priority",
        pricing: { prompt: "0.000004", completion: "0.00002" },
        supported_parameters: ["tools"],
      },
    ]);
    expect(
      ids(derivarDoFabricante(REGRA_DA_OPENAI, candidatos, soPrioridade).linhas),
    ).not.toContain("gpt-6.2-sol");
  });

  it("sem ferramenta ou sem preço no endpoint do fabricante, não entra", () => {
    const candidatos = candidatosDoFabricante(REGRA_DA_OPENAI, FOTO.modelos, new Set());
    const quebrado = new Map(ENDPOINTS);
    quebrado.set("openai/gpt-6.2-sol", [
      {
        provider_name: "OpenAI",
        tag: "openai",
        service_tier: null,
        pricing: { prompt: "0.000002", completion: "0.00001" },
        supported_parameters: ["max_tokens"],
      },
    ]);
    quebrado.set("openai/gpt-6.1-sol", [
      {
        provider_name: "OpenAI",
        tag: "openai",
        service_tier: null,
        pricing: {},
        supported_parameters: ["tools"],
      },
    ]);
    const linhas = ids(derivarDoFabricante(REGRA_DA_OPENAI, candidatos, quebrado).linhas);
    expect(linhas).not.toContain("gpt-6.2-sol");
    expect(linhas).not.toContain("gpt-6.1-sol");
  });
});

describe("casos que a foto de hoje não tem, mas a regra precisa recusar", () => {
  const modelo = (id: string, extra: Partial<ModeloDaOpenRouter> = {}): ModeloDaOpenRouter => ({
    id,
    name: id,
    context_length: 400_000,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    pricing: { prompt: "0.000002", completion: "0.000008", input_cache_read: "0.0000001" },
    supported_parameters: ["tools"],
    ...extra,
  });
  const endpoint = (
    provider_name: string,
    extra: Partial<EndpointDaOpenRouter> = {},
  ): EndpointDaOpenRouter => ({
    provider_name,
    service_tier: null,
    pricing: { prompt: "0.000005", completion: "0.00003" },
    context_length: 400_000,
    supported_parameters: ["tools"],
    ...extra,
  });

  it.each([
    [REGRA_DA_OPENAI, "openai/gpt-7-preview"],
    [REGRA_DA_OPENAI, "openai/gpt-7-latest"],
    [REGRA_DA_OPENAI, "openai/gpt-7.1-beta"],
    [REGRA_DO_GOOGLE, "google/gemini-5-exp"],
    [REGRA_DO_GOOGLE, "google/gemini-5-preview"],
    [REGRA_DO_GOOGLE, "google/gemini-5-live"],
  ])("%#: versão de teste ou apelido móvel não entra sozinho (%s → %s)", (regra, id) => {
    expect(candidatosDoFabricante(regra, [modelo(id)], new Set())).toEqual([]);
  });

  it("…mas o nome estável da mesma geração entra", () => {
    expect(
      candidatosDoFabricante(REGRA_DA_OPENAI, [modelo("openai/gpt-7-sol")], new Set()),
    ).toHaveLength(1);
    expect(
      candidatosDoFabricante(REGRA_DO_GOOGLE, [modelo("google/gemini-5-flash")], new Set()),
    ).toHaveLength(1);
    expect(
      candidatosDoFabricante(REGRA_DO_GOOGLE, [modelo("google/gemini-5.1-flash-lite")], new Set()),
    ).toHaveLength(1);
  });

  it("DeepSeek: de duas fotos do Pro, vale a que o apelido aponta — não a de sufixo maior", () => {
    // O sufixo é mês e dia, sem ano: `-0115` (janeiro) é MAIS NOVA que `-1120`.
    const lista = [
      modelo("deepseek/deepseek-v4-pro-1120"),
      modelo("deepseek/deepseek-v4-pro-0115"),
      modelo("~deepseek/deepseek-pro-latest", {
        alias_target: { slug: "deepseek/deepseek-v4-pro-0115" },
      }),
    ];
    const candidatos = candidatosDoFabricante(
      REGRA_DA_DEEPSEEK,
      lista,
      new Set(["deepseek-v4-pro"]),
    );
    expect(candidatos.map((c) => c.idDaOpenRouter)).toEqual(["deepseek/deepseek-v4-pro-0115"]);
  });

  it("DeepSeek: sem o apelido do Pro, nenhuma foto é escolhida no chute", () => {
    const lista = [
      modelo("deepseek/deepseek-v4-pro-1120"),
      modelo("deepseek/deepseek-v4-pro-0115"),
    ];
    expect(candidatosDoFabricante(REGRA_DA_DEEPSEEK, lista, new Set(["deepseek-v4-pro"]))).toEqual(
      [],
    );
  });

  it("preço de cache que o fabricante não declara fica nulo — não herda o do hospedeiro mais barato", () => {
    const lista = [modelo("openai/gpt-7-sol")];
    const candidatos = candidatosDoFabricante(REGRA_DA_OPENAI, lista, new Set());
    const { linhas } = derivarDoFabricante(
      REGRA_DA_OPENAI,
      candidatos,
      new Map([["openai/gpt-7-sol", [endpoint("OpenAI")]]]),
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({
      input_price_per_million_cents: 500,
      cache_read_price_per_million_cents: null,
    });
  });
});
