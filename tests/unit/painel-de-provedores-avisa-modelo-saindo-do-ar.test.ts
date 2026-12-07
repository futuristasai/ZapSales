/**
 * GET /api/v1/ai/providers — a tela diz quando o modelo em uso está saindo do ar
 * (#385, entrega 4).
 *
 * O catálogo já sabia a data em que o provedor desliga um modelo; a tela que
 * mostra "o que está em uso" não dizia nada. Aqui:
 *
 *  • o MODELO PADRÃO com data de saída (ou fora da lista) ganha um aviso próprio,
 *    no cartão onde se troca;
 *  • os pontos que HERDAM o padrão não repetem o aviso — seriam vinte e tantas
 *    cópias da mesma frase;
 *  • modelo aposentado não é oferecido para escolha, mas continua RECONHECIDO
 *    quando é ele que está gravado.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";

type Linha = Record<string, unknown>;

const banco = vi.hoisted(() => ({
  modelos: [] as Linha[],
  settings: null as Linha | null,
  bindings: [] as Linha[],
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (tabela: string) => {
      const dados =
        tabela === "ai_models" ? banco.modelos : tabela === "ai_purpose_bindings" ? banco.bindings : [];
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({
          data: tabela === "organizations" ? { settings: banco.settings } : null,
          error: null,
        }),
        then: (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) =>
          Promise.resolve({ data: dados, error: null, count: dados.length }).then(ok, erro),
      };
      for (const m of ["select", "eq", "is", "not", "order", "limit", "range"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

import { GET } from "@/app/api/v1/ai/providers/route";

const AGORA = new Date("2026-12-07T12:00:00Z");

function modelo(model_id: string, nome: string, datas: { deprecated_at?: string; retires_at?: string } = {}) {
  return {
    provider: "openai",
    model_id,
    display_name: nome,
    supports_tools: true,
    supports_vision: true,
    input_price_per_million_cents: 100,
    output_price_per_million_cents: 400,
    context_window: 200000,
    deprecated_at: datas.deprecated_at ?? null,
    retires_at: datas.retires_at ?? null,
  };
}

interface Painel {
  padrao: { provider: string; defaultModel: string | null; aviso: string | null };
  modelos: Array<{ model_id: string; retires_at?: string | null }>;
  pontos: Array<{ id: string; avisos: string[]; efetivo: { origem: string } }>;
}

async function painel(): Promise<Painel> {
  const res = await GET();
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Painel }).data;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "actor", idioma: "pt-BR" },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
  banco.modelos = [
    modelo("gpt-6.2", "GPT-6.2"),
    modelo("gpt-5", "GPT-5", { retires_at: "2026-12-11T00:00:00Z" }),
    modelo("gpt-4o", "GPT-4o", { deprecated_at: "2026-11-01T04:15:00Z" }),
  ];
  banco.settings = null;
  banco.bindings = [];
  return () => vi.useRealTimers();
});

describe("GET /api/v1/ai/providers — modelo saindo do ar", () => {
  it("padrão em dia: nenhum aviso (controle)", async () => {
    banco.settings = { llm: { provider: "openai", default_model: "gpt-6.2" } };
    const dados = await painel();

    expect(dados.padrao.aviso).toBeNull();
    expect(dados.pontos.flatMap((p) => p.avisos).filter((a) => /sai do ar|saiu da lista/.test(a))).toEqual([]);
  });

  it("padrão com data de saída: o aviso nomeia o modelo e a data por extenso", async () => {
    banco.settings = { llm: { provider: "openai", default_model: "gpt-5" } };
    const dados = await painel();

    expect(dados.padrao.aviso).toBe(
      "O modelo em uso (GPT-5) sai do ar em 11 de dezembro de 2026. Escolha outro antes disso.",
    );
  });

  it("padrão gravado com o prefixo do provedor é reconhecido do mesmo jeito", async () => {
    banco.settings = { llm: { provider: "openai", default_model: "openai/gpt-5" } };
    expect((await painel()).padrao.aviso).toContain("GPT-5");
  });

  it("padrão que já saiu da lista: o aviso diz isso, sem afirmar que parou", async () => {
    banco.settings = { llm: { provider: "openai", default_model: "gpt-4o" } };
    const dados = await painel();

    expect(dados.padrao.aviso).toBe(
      "O modelo em uso (GPT-4o) saiu da lista do provedor e pode parar de responder a qualquer momento. Escolha outro.",
    );
  });

  it("modelo aposentado não é oferecido para escolha", async () => {
    const dados = await painel();
    expect(dados.modelos.map((m) => m.model_id)).toEqual(["gpt-6.2", "gpt-5"]);
  });

  it("a lista de escolha leva a data de saída de cada modelo, para a tela marcar quem vai sair", async () => {
    const dados = await painel();
    expect(dados.modelos.map((m) => [m.model_id, m.retires_at])).toEqual([
      ["gpt-6.2", null],
      ["gpt-5", "2026-12-11T00:00:00Z"],
    ]);
  });

  it("quem herda o padrão não repete o aviso — ele aparece uma vez, no cartão do padrão", async () => {
    banco.settings = { llm: { provider: "openai", default_model: "gpt-5" } };
    const dados = await painel();

    const herdam = dados.pontos.filter((p) => p.efetivo.origem === "padrao_da_organizacao");
    // Controle de vivacidade: sem ponto herdando, o caso passaria sobre nada.
    expect(herdam.length).toBeGreaterThan(5);
    expect(herdam.flatMap((p) => p.avisos).filter((a) => a.includes("sai do ar"))).toEqual([]);
  });

  it("ponto com modelo PRÓPRIO que está saindo avisa no cartão do ponto", async () => {
    banco.settings = { llm: { provider: "openai", default_model: "gpt-6.2" } };
    banco.bindings = [
      {
        purpose: "sentiment_classify",
        provider: "openai",
        credential_id: null,
        model_id: "gpt-5",
        base_url: null,
        is_enabled: true,
      },
    ];
    const dados = await painel();

    const ponto = dados.pontos.find((p) => p.id === "sentiment_classify");
    expect(ponto?.efetivo.origem).toBe("binding");
    expect(ponto?.avisos).toContain(
      "O modelo em uso (GPT-5) sai do ar em 11 de dezembro de 2026. Escolha outro antes disso.",
    );
    // O padrão está em dia: o aviso é só do ponto.
    expect(dados.padrao.aviso).toBeNull();
  });

  it("modelo padrão que o catálogo não conhece não ganha aviso — é «não sei»", async () => {
    banco.settings = { llm: { provider: "openai", default_model: "modelo-digitado-a-mao" } };
    expect((await painel()).padrao.aviso).toBeNull();
  });
});
