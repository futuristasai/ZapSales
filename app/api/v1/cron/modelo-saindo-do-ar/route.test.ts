/**
 * O agente publicado num modelo que está saindo do ar vira aviso — e o aviso
 * some quando o modelo é trocado (#385, entrega 4).
 *
 * Os casos que mais importam são os de SILÊNCIO:
 *
 *  • **Data distante, modelo desconhecido e leitura que falhou não avisam nem
 *    fecham nada.** Aviso no escuro ensina a ignorar a Central; fechamento no
 *    escuro apaga o único sinal que a equipe tinha.
 *  • **O aviso nasce UMA vez por situação.** Quem resolveu à mão ("eu sei, troco
 *    semana que vem") não recebe o mesmo aviso de novo todo dia.
 *  • **O aviso FECHA sozinho.** Quem trocou o modelo não fica com um pedido
 *    permanente de algo já feito.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET, tituloDoAviso } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";
const AGENTE = "33333333-3333-4333-8333-333333333333";
const OUTRO_AGENTE = "44444444-4444-4444-8444-444444444444";

const AGORA = new Date("2026-12-07T04:35:00Z");
const EM_4_DIAS = "2026-12-11T00:00:00Z";
const EM_38_DIAS = "2027-01-14T00:00:00Z";

type Linha = Record<string, unknown>;

interface Estado {
  ai_models: Linha[];
  ai_agents: Linha[];
  organizations: Linha[];
  agent_inbox_items: Linha[];
  /** Tabela cuja leitura falha — para o caso "não toca em nada". */
  falhaEm?: string;
}

/**
 * Banco em memória das quatro tabelas que a rodada toca. Ele HONRA os filtros
 * (`eq`, `is null`, `not is null`) e a paginação — um dublê que devolvesse tudo
 * deixaria passar uma rota que esquecesse de pular agente arquivado.
 */
function banco(estado: Estado) {
  return {
    from(tabela: keyof Omit<Estado, "falhaEm">) {
      const filtros: Array<(l: Linha) => boolean> = [];
      let faixa: [number, number] | null = null;
      let patch: Linha | null = null;
      const escolhidas = () => estado[tabela].filter((l) => filtros.every((f) => f(l)));
      const c = {
        select: () => c,
        order: () => c,
        eq: (col: string, val: unknown) => (filtros.push((l) => l[col] === val), c),
        is: (col: string, val: unknown) => (filtros.push((l) => (l[col] ?? null) === val), c),
        not: (col: string) => (filtros.push((l) => (l[col] ?? null) !== null), c),
        range: (de: number, ate: number) => ((faixa = [de, ate]), c),
        maybeSingle: async () => ({ data: escolhidas()[0] ?? null, error: null }),
        insert: async (linha: Linha) => {
          estado[tabela].push({ id: `novo-${estado[tabela].length + 1}`, status: "open", ...linha });
          return { error: null };
        },
        update: (p: Linha) => ((patch = p), c),
        then: (aoOk: (v: unknown) => unknown, aoErr?: (e: unknown) => unknown) => {
          if (patch) {
            for (const l of escolhidas()) Object.assign(l, patch);
            return Promise.resolve({ error: null }).then(aoOk, aoErr);
          }
          if (estado.falhaEm === tabela) {
            return Promise.resolve({ data: null, error: { message: "banco fora" }, count: null }).then(aoOk, aoErr);
          }
          const todas = escolhidas();
          const [de, ate] = faixa ?? [0, todas.length];
          return Promise.resolve({ data: todas.slice(de, ate + 1), error: null, count: todas.length }).then(
            aoOk,
            aoErr,
          );
        },
      };
      return c;
    },
  };
}

const modelo = (model_id: string, datas: { deprecated_at?: string | null; retires_at?: string | null }, nome?: string) => ({
  provider: "openai",
  model_id,
  display_name: nome ?? model_id.toUpperCase(),
  deprecated_at: datas.deprecated_at ?? null,
  retires_at: datas.retires_at ?? null,
});

const agente = (id: string, model: string, extra: Linha = {}) => ({
  id,
  organization_id: ORG,
  name: "Ana",
  archived_at: null,
  published_version_id: `versao-de-${id}`,
  versao: { provider: "openai", model, operator_model: null },
  ...extra,
});

const org = (id: string, llm: unknown = null, locale = "pt-BR") => ({ id, llm, locale });

const aviso = (extra: Linha) => ({
  id: "aviso-1",
  organization_id: ORG,
  kind: "modelo_saindo_do_ar",
  ref_kind: "ai_agent",
  ref_id: AGENTE,
  status: "open",
  title: "?",
  ...extra,
});

function monta(parcial: Partial<Estado>): Estado {
  const estado: Estado = {
    ai_models: [],
    ai_agents: [],
    organizations: [org(ORG)],
    agent_inbox_items: [],
    ...parcial,
  };
  vi.mocked(createAdminClient).mockReturnValue(banco(estado) as never);
  return estado;
}

const req = (segredo = "segredo") =>
  new NextRequest("http://localhost/x", { headers: { authorization: `Bearer ${segredo}` } });
const corpo = async (res: Response) => (await res.json()).data as Record<string, number>;
const abertosDe = (estado: Estado) => estado.agent_inbox_items.filter((a) => a.status === "open");

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/v1/cron/modelo-saindo-do-ar", () => {
  it("recusa quem não traz o segredo do agendador", async () => {
    const estado = monta({});
    const res = await GET(req("errado"));
    expect(res.status).toBe(403);
    expect(estado.agent_inbox_items).toHaveLength(0);
  });

  it("abre aviso para o agente publicado num modelo que sai em poucos dias", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS }, "GPT-5")],
      ai_agents: [agente(AGENTE, "gpt-5")],
    });

    const res = await GET(req());

    expect(res.status).toBe(200);
    expect(await corpo(res)).toMatchObject({ abertos: 1, fechados: 0, ja_avisados: 0, agentes_examinados: 1 });
    expect(estado.agent_inbox_items).toHaveLength(1);
    expect(estado.agent_inbox_items[0]).toMatchObject({
      organization_id: ORG,
      kind: "modelo_saindo_do_ar",
      severity: "warn",
      ref_kind: "ai_agent",
      ref_id: AGENTE,
      title: "O modelo «GPT-5» do agente «Ana» sai do ar em 11 de dezembro de 2026",
    });
    // O corpo diz o que fazer, e que o aviso se fecha sozinho.
    expect(estado.agent_inbox_items[0]!.body).toContain("escolha outro modelo e publique a versão");
    expect(estado.agent_inbox_items[0]!.body).toContain("se resolve sozinho");
  });

  it("data distante NÃO abre aviso", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-4o-mini", { retires_at: EM_38_DIAS })],
      ai_agents: [agente(AGENTE, "gpt-4o-mini")],
    });

    expect(await corpo(await GET(req()))).toMatchObject({ abertos: 0, fechados: 0 });
    expect(estado.agent_inbox_items).toHaveLength(0);
  });

  it("modelo que o catálogo não conhece NÃO abre aviso — é «não sei»", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
      ai_agents: [agente(AGENTE, "modelo-digitado-a-mao")],
    });

    await GET(req());

    expect(estado.agent_inbox_items).toHaveLength(0);
  });

  it("modelo que saiu da lista por ausência: aviso de atenção, sem afirmar que parou", async () => {
    const estado = monta({
      ai_models: [modelo("gemini-2.5-flash", { deprecated_at: "2026-12-06T04:15:00Z" }, "Gemini 2.5 Flash")],
      ai_agents: [agente(AGENTE, "gemini-2.5-flash")],
    });

    await GET(req());

    expect(estado.agent_inbox_items[0]).toMatchObject({
      severity: "warn",
      title: "O modelo «Gemini 2.5 Flash» do agente «Ana» saiu da lista do provedor",
    });
    expect(estado.agent_inbox_items[0]!.body).toContain("pode parar de responder");
  });

  it("data anunciada que já venceu: aviso crítico", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { deprecated_at: "2026-12-06T04:15:00Z", retires_at: "2026-12-05T00:00:00Z" })],
      ai_agents: [agente(AGENTE, "gpt-5")],
    });

    await GET(req());

    expect(estado.agent_inbox_items[0]).toMatchObject({ severity: "critical" });
  });

  it("o modelo do Operador também é olhado, quando o que conversa está em dia", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5-mini", { retires_at: EM_4_DIAS }, "GPT-5 Mini")],
      ai_agents: [
        agente(AGENTE, "gpt-6.2", { versao: { provider: "openai", model: "gpt-6.2", operator_model: "gpt-5-mini" } }),
      ],
    });

    await GET(req());

    expect(estado.agent_inbox_items).toHaveLength(1);
    expect(estado.agent_inbox_items[0]!.title).toContain("«GPT-5 Mini»");
  });

  it("aceita a versão publicada como lista, que é como o tipo gerado a descreve", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
      ai_agents: [agente(AGENTE, "gpt-5", { versao: [{ provider: "openai", model: "gpt-5", operator_model: null }] })],
    });

    await GET(req());

    expect(estado.agent_inbox_items).toHaveLength(1);
  });

  it("agente arquivado não é examinado, e o aviso antigo dele é fechado", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
      ai_agents: [agente(AGENTE, "gpt-5", { archived_at: "2026-12-01T00:00:00Z" })],
      agent_inbox_items: [aviso({ title: "antigo" })],
    });

    expect(await corpo(await GET(req()))).toMatchObject({ agentes_examinados: 0, abertos: 0, fechados: 1 });
    expect(abertosDe(estado)).toHaveLength(0);
  });

  it("o modelo padrão da organização vira aviso sem referência, com o prefixo do provedor tirado", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS }, "GPT-5")],
      organizations: [org(ORG, { provider: "openai", default_model: "openai/gpt-5" })],
    });

    await GET(req());

    expect(estado.agent_inbox_items).toHaveLength(1);
    expect(estado.agent_inbox_items[0]).toMatchObject({
      organization_id: ORG,
      ref_kind: null,
      ref_id: null,
      title: "O modelo padrão «GPT-5» sai do ar em 11 de dezembro de 2026",
    });
    expect(estado.agent_inbox_items[0]!.body).toContain("Provedores de IA");
  });

  it("organização sem modelo padrão gravado não gera aviso", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
      organizations: [org(ORG, { provider: "openai" }), org(OUTRA_ORG, null)],
    });

    await GET(req());

    expect(estado.agent_inbox_items).toHaveLength(0);
  });

  it("cada aviso nasce na organização do seu agente", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
      organizations: [org(ORG), org(OUTRA_ORG)],
      ai_agents: [agente(AGENTE, "gpt-5"), agente(OUTRO_AGENTE, "gpt-5", { organization_id: OUTRA_ORG, name: "Bia" })],
    });

    await GET(req());

    expect(estado.agent_inbox_items.map((a) => [a.organization_id, a.ref_id])).toEqual([
      [ORG, AGENTE],
      [OUTRA_ORG, OUTRO_AGENTE],
    ]);
  });

  it("escreve o aviso no idioma da organização", async () => {
    const estado = monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS }, "GPT-5")],
      organizations: [org(ORG, null, "es")],
      ai_agents: [agente(AGENTE, "gpt-5")],
    });

    await GET(req());

    expect(estado.agent_inbox_items[0]!.title).toBe(
      "El modelo «GPT-5» del agente «Ana» deja de funcionar el 11 de diciembre de 2026",
    );
  });

  describe("não insiste", () => {
    const situacao = {
      agente: { id: AGENTE, nome: "Ana" },
      modelo: "GPT-5",
      saida: { situacao: "com_data" as const, saiEm: EM_4_DIAS, dias: 4 },
    };

    it("não abre de novo o aviso que já está aberto — e rodada sem efeito não audita", async () => {
      const estado = monta({
        ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS }, "GPT-5")],
        ai_agents: [agente(AGENTE, "gpt-5")],
        agent_inbox_items: [aviso({ title: tituloDoAviso(situacao) })],
      });

      expect(await corpo(await GET(req()))).toMatchObject({ abertos: 0, fechados: 0, ja_avisados: 1 });
      expect(estado.agent_inbox_items).toHaveLength(1);
      expect(audit).not.toHaveBeenCalled();
    });

    it("não reabre o aviso que alguém resolveu à mão com a situação igual", async () => {
      const estado = monta({
        ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS }, "GPT-5")],
        ai_agents: [agente(AGENTE, "gpt-5")],
        agent_inbox_items: [aviso({ title: tituloDoAviso(situacao), status: "resolved" })],
      });

      expect(await corpo(await GET(req()))).toMatchObject({ abertos: 0, ja_avisados: 1 });
      expect(estado.agent_inbox_items).toHaveLength(1);
      expect(estado.agent_inbox_items[0]!.status).toBe("resolved");
    });

    it("quando a situação muda (a data chegou), fecha o aviso antigo e abre um novo", async () => {
      const estado = monta({
        ai_models: [modelo("gpt-5", { deprecated_at: "2026-12-07T04:15:00Z", retires_at: "2026-12-06T00:00:00Z" }, "GPT-5")],
        ai_agents: [agente(AGENTE, "gpt-5")],
        agent_inbox_items: [aviso({ title: tituloDoAviso(situacao) })],
      });

      expect(await corpo(await GET(req()))).toMatchObject({ abertos: 1, fechados: 1 });
      expect(estado.agent_inbox_items.map((a) => [a.status, a.title])).toEqual([
        ["resolved", tituloDoAviso(situacao)],
        ["open", "O modelo «GPT-5» do agente «Ana» saiu da lista do provedor"],
      ]);
    });
  });

  describe("fecha sozinho", () => {
    it("fecha o aviso quando o agente foi para um modelo em dia — inclusive o já visto", async () => {
      const estado = monta({
        ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
        ai_agents: [agente(AGENTE, "gpt-6.2")],
        agent_inbox_items: [aviso({ id: "a1", status: "open" }), aviso({ id: "a2", status: "ack" })],
      });

      expect(await corpo(await GET(req()))).toMatchObject({ abertos: 0, fechados: 2 });
      expect(estado.agent_inbox_items.map((a) => a.status)).toEqual(["resolved", "resolved"]);
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "ai.modelo_saindo_do_ar_reconciliado",
          metadata: expect.objectContaining({ abertos: 0, fechados: 2 }),
        }),
      );
    });

    it("não mexe em aviso de OUTRO tipo, nem no que já estava resolvido", async () => {
      const estado = monta({
        ai_agents: [agente(AGENTE, "gpt-6.2")],
        agent_inbox_items: [
          aviso({ id: "outro", kind: "followup_sem_agente", status: "open" }),
          aviso({ id: "velho", status: "resolved" }),
        ],
      });

      expect(await corpo(await GET(req()))).toMatchObject({ fechados: 0 });
      expect(estado.agent_inbox_items.map((a) => a.status)).toEqual(["open", "resolved"]);
      expect(audit).not.toHaveBeenCalled();
    });
  });

  it.each(["ai_models", "ai_agents", "organizations", "agent_inbox_items"])(
    "leitura de %s que falha encerra a rodada sem abrir nem fechar nada",
    async (tabela) => {
      const estado = monta({
        ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
        ai_agents: [agente(AGENTE, "gpt-5")],
        // Um aviso que, sem o catálogo, pareceria ter perdido o assunto.
        agent_inbox_items: [aviso({ ref_id: OUTRO_AGENTE, title: "de outro agente" })],
        falhaEm: tabela,
      });

      const res = await GET(req());

      expect(res.status).toBe(500);
      expect(estado.agent_inbox_items).toHaveLength(1);
      expect(estado.agent_inbox_items[0]!.status).toBe("open");
      expect(audit).not.toHaveBeenCalled();
    },
  );

  it("audita a rodada que abriu aviso, com as contagens", async () => {
    monta({
      ai_models: [modelo("gpt-5", { retires_at: EM_4_DIAS })],
      ai_agents: [agente(AGENTE, "gpt-5")],
    });

    await GET(req());

    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.modelo_saindo_do_ar_reconciliado",
        metadata: { abertos: 1, fechados: 0, agentes_examinados: 1, organizacoes_examinadas: 1 },
      }),
    );
  });
});
