/**
 * O SEAM MANDA AO MODELO SÓ O QUE ELE ACEITA.
 *
 * O catálogo se atualiza todo dia e oferece no seletor um modelo que o SDK
 * empacotado na imagem pode ainda não conhecer. Quem diz o que esse modelo
 * aceita é `ai_models.metadata.capabilities`, e é o seam que aplica: a
 * temperatura do agente não vai para quem a recusa, o teto não passa do que o
 * modelo entrega, e a chamada auxiliar com teto baixo ganha a reserva de
 * raciocínio.
 *
 * O ponto de verdade é o que chega ao `doGenerate` do modelo — o último lugar
 * antes da rede. A regra pura tem o próprio arquivo
 * (`catalogo-ajustes-da-chamada.test.ts`); este guarda a FIAÇÃO.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import { RESERVA_PARA_RACIOCINIO } from "@/lib/ai/catalogo/ajustes-da-chamada";
import { esquecerParticularidades } from "@/lib/ai/catalogo/particularidades-do-modelo";

const ORG = "11111111-1111-4111-8111-111111111111";

type Capacidades = Record<string, unknown> | null;

const RECUSA_TEMPERATURA_E_RACIOCINA = {
  v: 1,
  reasoning: {
    mandatory: true,
    efforts: ["max", "xhigh", "high", "medium", "low"],
    default: "medium",
  },
  sampling: "rejected",
  max_output_tokens: 128000,
  forced_tool_choice: true,
};
const ACEITA_TEMPERATURA = {
  v: 1,
  reasoning: null,
  sampling: "accepted",
  max_output_tokens: 16384,
  forced_tool_choice: true,
};

function poolFalso(opts: {
  params?: Record<string, unknown>;
  capacidades: Capacidades;
  catalogoForaDoAr?: boolean;
}) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "openai",
              default_model: "modelo-do-teste",
              params: opts.params ?? {},
              enabled_models: [],
              monthly_budget_cents: null,
            },
          },
        ],
      };
    }
    // A leitura das particularidades — e só ela — pede a coluna `metadata`.
    if (sql.includes("public.ai_models") && sql.includes("select metadata")) {
      if (opts.catalogoForaDoAr) throw new Error("connection refused");
      return {
        rows: opts.capacidades === null ? [] : [{ metadata: { capabilities: opts.capacidades } }],
      };
    }
    if (sql.includes("insert into llm_calls")) return { rows: [{ id: "call-1" }] };
    return { rows: [] };
  });
  return { query } as never;
}

/** Registry que guarda as opções com que o modelo foi chamado. */
function registrySpiao() {
  const recebido: Array<Record<string, unknown>> = [];
  const fabrica = (_apiKey: string, modelId: string) =>
    ({
      specificationVersion: "v3",
      provider: "openai",
      modelId,
      doGenerate: async (opcoes: Record<string, unknown>) => {
        recebido.push(opcoes);
        return {
          content: [{ type: "text", text: "ok" }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        };
      },
    }) as never;
  return { recebido, registry: { openai: fabrica } };
}

const cfg = { openaiApiKey: "chave-openai", cacheTtl: "1h" as const };

async function chamar(
  opts: Parameters<typeof poolFalso>[0],
  input: { temperature?: number | null; maxOutputTokens?: number } = {},
) {
  const { registry, recebido } = registrySpiao();
  const info = vi.fn();
  const log = { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  await runModelCall(
    poolFalso(opts),
    cfg,
    { tenantId: ORG, messages: [{ role: "user", content: "oi" }], ...input },
    { registry, log: log as never },
  );
  const concluida = info.mock.calls.find((c) => c[0] === "llm: chamada concluída")?.[1] as
    Record<string, unknown> | undefined;
  return { enviado: recebido[0]!, concluida };
}

beforeEach(() => {
  esquecerParticularidades();
  vi.stubEnv("OPENAI_REASONING_EFFORT", "");
});

describe("temperatura do agente e da organização", () => {
  it("modelo que recusa não recebe temperatura, topP nem topK — e o log diz", async () => {
    const { enviado, concluida } = await chamar(
      { capacidades: RECUSA_TEMPERATURA_E_RACIOCINA, params: { topP: 0.9, topK: 40 } },
      { temperature: 0.3 },
    );
    expect(enviado["temperature"]).toBeUndefined();
    expect(enviado["topP"]).toBeUndefined();
    expect(enviado["topK"]).toBeUndefined();
    expect(concluida?.["ajustes_ao_modelo"]).toEqual(["amostragem_retirada"]);
  });

  it("modelo que aceita recebe a do agente, que vence a da organização", async () => {
    const { enviado, concluida } = await chamar(
      { capacidades: ACEITA_TEMPERATURA, params: { temperature: 0.9 } },
      { temperature: 0.3 },
    );
    expect(enviado["temperature"]).toBe(0.3);
    expect(concluida).toBeDefined();
    expect(concluida).not.toHaveProperty("ajustes_ao_modelo");
  });

  it("modelo fora do catálogo: a chamada sai como sempre saiu", async () => {
    const { enviado } = await chamar(
      { capacidades: null, params: { topP: 0.9 } },
      { temperature: 0.3 },
    );
    expect(enviado["temperature"]).toBe(0.3);
    expect(enviado["topP"]).toBe(0.9);
  });

  it("catálogo fora do ar não derruba a chamada nem muda o que ela manda", async () => {
    const { enviado } = await chamar(
      { capacidades: null, catalogoForaDoAr: true },
      { temperature: 0.3 },
    );
    expect(enviado["temperature"]).toBe(0.3);
  });
});

describe("teto de resposta", () => {
  it("o limite da organização desce ao máximo que o modelo entrega", async () => {
    const { enviado, concluida } = await chamar({
      capacidades: ACEITA_TEMPERATURA,
      params: { maxOutputTokens: 32000 },
    });
    expect(enviado["maxOutputTokens"]).toBe(16384);
    expect(concluida?.["ajustes_ao_modelo"]).toEqual(["teto_limitado_ao_modelo"]);
  });

  it("chamada auxiliar com teto baixo ganha a reserva num modelo que raciocina", async () => {
    const { enviado, concluida } = await chamar(
      { capacidades: RECUSA_TEMPERATURA_E_RACIOCINA },
      { maxOutputTokens: 256 },
    );
    expect(enviado["maxOutputTokens"]).toBe(256 + RESERVA_PARA_RACIOCINIO);
    expect(concluida?.["ajustes_ao_modelo"]).toEqual(["reserva_para_raciocinio"]);
  });

  it("a reserva não passa do limite que a organização escolheu", async () => {
    const { enviado } = await chamar(
      { capacidades: RECUSA_TEMPERATURA_E_RACIOCINA, params: { maxOutputTokens: 1000 } },
      { maxOutputTokens: 256 },
    );
    expect(enviado["maxOutputTokens"]).toBe(1000);
  });

  it("sem raciocínio, o teto do chamador vai como pedido", async () => {
    const { enviado } = await chamar({ capacidades: ACEITA_TEMPERATURA }, { maxOutputTokens: 256 });
    expect(enviado["maxOutputTokens"]).toBe(256);
  });
});
