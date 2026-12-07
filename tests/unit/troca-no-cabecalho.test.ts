/**
 * A TROCA RÁPIDA DO TOPO DA FICHA DO AGENTE — número de WhatsApp e modelo de IA.
 *
 * O dono do produto pediu (07/12/2026) que as duas coisas se troquem no topo da
 * ficha, valendo na hora. O que este arquivo cobra, na ação do servidor
 * (`trocarNoCabecalhoAction`) e na regra pura (`lib/ai/agents/troca-no-cabecalho.ts`):
 *
 *   1. A versão nova é a PUBLICADA copiada inteira, com SÓ o campo trocado — nada
 *      do rascunho em andamento vaza para o que o cliente recebe.
 *   2. O rascunho em andamento não some: passa para depois da versão nova e
 *      recebe a mesma troca (senão o próximo Publicar dele a desfaria).
 *   3. Se outra pessoa publicou enquanto a tela estava aberta, a troca é recusada.
 *   4. Se a publicação falha, a cópia não fica para trás como lixo.
 *   5. Toda leitura e escrita filtra a organização (service role ignora RLS).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  camposDaTroca,
  conteudoDaVersao,
  trocaNoCabecalhoSchema,
  trocaSemEfeito,
} from "@/lib/ai/agents/troca-no-cabecalho";

const ORG = "33333333-3333-4333-8333-333333333333";
const OUTRA_ORG = "99999999-9999-4999-8999-999999999999";
const AGENTE = "44444444-4444-4444-8444-444444444444";
const CANAL_A = "22222222-2222-4222-8222-222222222222";
const CANAL_B = "55555555-5555-4555-8555-555555555555";
const CRED = "11111111-1111-4111-8111-111111111111";
const V1 = "00000000-0000-4000-8000-000000000001";
const V2 = "00000000-0000-4000-8000-000000000002";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: "user-1", email: "u@example.com" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Org", role: "admin" })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/agents/publish", () => ({ publishAgentVersion: vi.fn() }));

import { trocarNoCabecalhoAction } from "@/app/app/ai/agents/[id]/_actions";
import { publishAgentVersion } from "@/lib/ai/agents/publish";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

// ---------------------------------------------------------------------------
// Dublê: tabelas em memória, com os filtros aplicados de verdade — o que se mede
// é QUAL linha é lida e escrita.
// ---------------------------------------------------------------------------

type Linha = Record<string, unknown>;

function banco(tabelas: Record<string, Linha[]>) {
  let seq = 100;
  const filtrosVistos: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];

  function consulta(tabela: string) {
    const filtros: Array<[string, unknown]> = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let corpo: Linha | null = null;
    let ordem: { col: string; asc: boolean } | null = null;
    let limite: number | null = null;

    const casa = () =>
      (tabelas[tabela] ?? []).filter((l) => filtros.every(([c, v]) => l[c] === v));

    function executar(): { data: unknown; error: unknown } {
      // Insert não filtra: a organização vai no CORPO (conferida nos casos acima).
      if (op !== "insert") filtrosVistos.push({ tabela, filtros: [...filtros] });
      if (op === "insert") {
        const linha: Linha = { id: `00000000-0000-4000-8000-000000000${seq++}`, ...corpo };
        const t = (tabelas[tabela] ??= []);
        if (
          tabela === "ai_agent_versions" &&
          t.some((l) => l.agent_id === linha.agent_id && l.version_number === linha.version_number)
        ) {
          return { data: null, error: { code: "23505", message: "dup" } };
        }
        t.push(linha);
        return { data: [linha], error: null };
      }
      if (op === "update") {
        const alvo = casa();
        alvo.forEach((l) => Object.assign(l, corpo));
        return { data: alvo, error: null };
      }
      if (op === "delete") {
        const alvo = new Set(casa());
        tabelas[tabela] = (tabelas[tabela] ?? []).filter((l) => !alvo.has(l));
        return { data: [...alvo], error: null };
      }
      let r = casa();
      if (ordem) {
        const { col, asc } = ordem;
        r = [...r].sort((a, b) => ((a[col] as number) - (b[col] as number)) * (asc ? 1 : -1));
      }
      if (limite !== null) r = r.slice(0, limite);
      return { data: r, error: null };
    }

    const q: Record<string, unknown> = {
      select: () => q,
      insert: (c: Linha) => ((op = "insert"), (corpo = c), q),
      update: (c: Linha) => ((op = "update"), (corpo = c), q),
      delete: () => ((op = "delete"), q),
      eq: (c: string, v: unknown) => (filtros.push([c, v]), q),
      order: (col: string, o?: { ascending?: boolean }) => (
        (ordem = { col, asc: o?.ascending ?? true }), q
      ),
      limit: (n: number) => ((limite = n), q),
      maybeSingle: async () => {
        const { data, error } = executar();
        return { data: (data as Linha[] | null)?.[0] ?? null, error };
      },
      single: async () => {
        const { data, error } = executar();
        return { data: (data as Linha[] | null)?.[0] ?? null, error };
      },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(ok, ko),
    };
    return q;
  }

  return { cliente: { from: consulta }, tabelas, filtrosVistos };
}

function versao(id: string, n: number, status: string, extra: Linha = {}): Linha {
  return {
    id,
    organization_id: ORG,
    agent_id: AGENTE,
    version_number: n,
    status,
    system_prompt: "Você atende a loja com educação.",
    provider: "anthropic",
    model: "claude-sonnet-4-6",
    credential_id: null,
    channel_session_id: CANAL_A,
    tool_ids: [],
    multimodal_input: true,
    created_at: "2026-12-01T00:00:00Z",
    created_by: "outra-pessoa",
    published_at: status === "published" ? "2026-12-01T00:00:00Z" : null,
    superseded_at: null,
    ...extra,
  };
}

let db: ReturnType<typeof banco>;

function montar(versoes: Linha[], publicada = V1) {
  db = banco({
    ai_agents: [
      { id: AGENTE, organization_id: ORG, archived_at: null, published_version_id: publicada },
    ],
    ai_agent_versions: versoes,
    event_log: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.cliente as never);
}

beforeEach(() => {
  vi.mocked(publishAgentVersion).mockReset();
  vi.mocked(audit).mockReset();
  vi.mocked(publishAgentVersion).mockImplementation(async (_admin, p) => {
    // Simula `fn_publish_ai_agent_version`: marca a versão e move o ponteiro.
    const t = db.tabelas.ai_agent_versions!;
    const alvo = t.find((l) => l.id === p.versionId)!;
    const anterior = db.tabelas.ai_agents![0]!.published_version_id as string;
    t.filter((l) => l.status === "published").forEach((l) => (l.status = "superseded"));
    alvo.status = "published";
    db.tabelas.ai_agents![0]!.published_version_id = alvo.id;
    return {
      ok: true,
      agent_id: AGENTE,
      version_id: alvo.id as string,
      previous_version_id: anterior,
      published_at: "2026-12-07T00:00:00Z",
    } as never;
  });
});

const trocarNumero = (versaoVista = V1) =>
  trocarNoCabecalhoAction(AGENTE, {
    versao_vista: versaoVista,
    troca: { campo: "numero", channel_session_id: CANAL_B },
  });

describe("a troca pelo topo publica a versão no ar com só o campo novo", () => {
  it("copia a publicada inteira, troca o número e publica como versão seguinte", async () => {
    montar([versao(V1, 1, "published")]);
    const res = await trocarNumero();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data!.version_number).toBe(2);
    expect(res.data!.rascunho).toEqual({ situacao: "nenhum" });

    const nova = db.tabelas.ai_agent_versions!.find((l) => l.version_number === 2)!;
    expect(nova.status).toBe("published");
    expect(nova.channel_session_id).toBe(CANAL_B);
    // O resto é o da publicada — inclusive coluna que a lista do revert esquece.
    expect(nova.system_prompt).toBe("Você atende a loja com educação.");
    expect(nova.model).toBe("claude-sonnet-4-6");
    expect(nova.multimodal_input).toBe(true);
    // A linha é nova: autoria de quem trocou, sem herdar datas da origem.
    expect(nova.created_by).toBe("user-1");
    expect(nova.created_at).toBeUndefined();
    expect(nova.organization_id).toBe(ORG);
    expect(db.tabelas.ai_agents![0]!.published_version_id).toBe(nova.id);
  });

  it("troca empresa, modelo e chave juntos", async () => {
    montar([versao(V1, 1, "published")]);
    const res = await trocarNoCabecalhoAction(AGENTE, {
      versao_vista: V1,
      troca: { campo: "modelo", provider: "openai", model: "gpt-5", credential_id: CRED },
    });
    expect(res.ok).toBe(true);
    const nova = db.tabelas.ai_agent_versions!.find((l) => l.version_number === 2)!;
    expect([nova.provider, nova.model, nova.credential_id]).toEqual(["openai", "gpt-5", CRED]);
    expect(nova.channel_session_id).toBe(CANAL_A);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({
      action: "ai_agent.quick_switched",
      organizationId: ORG,
      metadata: { campo: "modelo", antes: { provider: "anthropic", model: "claude-sonnet-4-6" } },
    });
  });

  it("o rascunho em andamento não vaza para a publicada, passa para depois dela e recebe a troca", async () => {
    montar([
      versao(V1, 1, "published"),
      versao(V2, 2, "draft", { system_prompt: "Texto novo que ainda não foi publicado." }),
    ]);
    const res = await trocarNumero();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data!.version_number).toBe(3);
    expect(res.data!.rascunho).toEqual({ situacao: "acompanhou", version_number: 4 });

    const publicada = db.tabelas.ai_agent_versions!.find((l) => l.version_number === 3)!;
    expect(publicada.system_prompt).toBe("Você atende a loja com educação.");
    const rascunho = db.tabelas.ai_agent_versions!.find((l) => l.id === V2)!;
    expect(rascunho.status).toBe("draft");
    expect(rascunho.version_number).toBe(4);
    expect(rascunho.channel_session_id).toBe(CANAL_B);
    expect(rascunho.system_prompt).toBe("Texto novo que ainda não foi publicado.");
  });
});

describe("as recusas", () => {
  it("recusa quando outra versão foi publicada depois que a tela abriu", async () => {
    montar([versao(V1, 1, "superseded"), versao(V2, 2, "published")], V2);
    const res = await trocarNumero(V1);
    expect(res).toMatchObject({ ok: false, error: "versao_mudou" });
    expect(db.tabelas.ai_agent_versions).toHaveLength(2);
    expect(publishAgentVersion).not.toHaveBeenCalled();
  });

  it("recusa agente que não está no ar", async () => {
    montar([versao(V1, 1, "draft")]);
    db.tabelas.ai_agents![0]!.published_version_id = null;
    expect(await trocarNumero()).toMatchObject({ ok: false, error: "sem_versao_publicada" });
  });

  it("troca que não muda nada não cria versão", async () => {
    montar([versao(V1, 1, "published", { channel_session_id: CANAL_B })]);
    expect(await trocarNumero()).toMatchObject({ ok: false, error: "sem_mudanca" });
    expect(db.tabelas.ai_agent_versions).toHaveLength(1);
  });

  it("publicação recusada pelo banco não deixa a cópia para trás", async () => {
    montar([versao(V1, 1, "published")]);
    vi.mocked(publishAgentVersion).mockResolvedValueOnce({
      ok: false,
      code: "channel_session_offline",
      message: "channel_session_offline",
    } as never);
    expect(await trocarNumero()).toMatchObject({ ok: false, error: "channel_session_offline" });
    expect(db.tabelas.ai_agent_versions!.map((l) => l.id)).toEqual([V1]);
  });

  it("entrada fora da forma é recusada antes de tocar no banco", async () => {
    montar([versao(V1, 1, "published")]);
    const res = await trocarNoCabecalhoAction(AGENTE, {
      versao_vista: V1,
      troca: { campo: "numero", channel_session_id: "não é uuid" },
    });
    expect(res).toMatchObject({ ok: false, error: "validation_failed" });
    expect(db.filtrosVistos).toHaveLength(0);
  });
});

describe("isolamento de organização (service role ignora RLS)", () => {
  it("versão de OUTRA organização com o mesmo agente não é lida nem copiada", async () => {
    montar([
      versao(V1, 1, "published"),
      versao(V2, 7, "draft", { organization_id: OUTRA_ORG, system_prompt: "de outra empresa" }),
    ]);
    const res = await trocarNumero();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // A v7 da outra organização não conta para a sequência nem é "o rascunho".
    expect(res.data!.version_number).toBe(2);
    expect(res.data!.rascunho).toEqual({ situacao: "nenhum" });
    // Toda consulta às tabelas da organização filtrou `organization_id = ORG`.
    for (const { tabela, filtros } of db.filtrosVistos) {
      if (tabela === "event_log") continue;
      const org = filtros.find(([c]) => c === "organization_id");
      if (org) expect(org[1]).toBe(ORG);
      else expect.fail(`consulta em ${tabela} sem filtro de organização`);
    }
  });
});

describe("a regra pura", () => {
  it("só aceita os dois campos, na forma do contrato da versão", () => {
    const ok = trocaNoCabecalhoSchema.safeParse({
      versao_vista: V1,
      troca: { campo: "modelo", provider: "anthropic", model: "x", credential_id: null },
    });
    expect(ok.success).toBe(true);
    const outroCampo = trocaNoCabecalhoSchema.safeParse({
      versao_vista: V1,
      troca: { campo: "numero", channel_session_id: CANAL_A, system_prompt: "injetado" },
    });
    expect(outroCampo.success).toBe(false);
    const provedorInventado = trocaNoCabecalhoSchema.safeParse({
      versao_vista: V1,
      troca: { campo: "modelo", provider: "inventado", model: "x", credential_id: null },
    });
    expect(provedorInventado.success).toBe(false);
  });

  it("a cópia tira as colunas da linha e mantém o conteúdo", () => {
    const c = conteudoDaVersao(versao(V1, 1, "published", { updated_at: "x", provisioning_origin: "onboarding" }));
    for (const k of ["id", "organization_id", "agent_id", "version_number", "status", "published_at", "superseded_at", "created_at", "created_by", "updated_at", "provisioning_origin"]) {
      expect(c).not.toHaveProperty(k);
    }
    expect(c).toMatchObject({ system_prompt: "Você atende a loja com educação.", multimodal_input: true });
  });

  it("camposDaTroca e trocaSemEfeito", () => {
    const t = { campo: "numero" as const, channel_session_id: CANAL_B };
    expect(camposDaTroca(t)).toEqual({ channel_session_id: CANAL_B });
    expect(trocaSemEfeito(t, { channel_session_id: CANAL_B })).toBe(true);
    expect(trocaSemEfeito(t, { channel_session_id: CANAL_A })).toBe(false);
    const m = { campo: "modelo" as const, provider: "anthropic" as const, model: "m", credential_id: null };
    expect(trocaSemEfeito(m, { provider: "anthropic", model: "m", credential_id: null })).toBe(true);
    expect(trocaSemEfeito(m, { provider: "anthropic", model: "m", credential_id: CRED })).toBe(false);
  });
});
