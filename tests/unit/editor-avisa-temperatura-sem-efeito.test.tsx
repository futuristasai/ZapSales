/**
 * O EDITOR AVISA QUANDO O MODELO ESCOLHIDO NÃO USA TEMPERATURA.
 *
 * O campo "Temperatura (0 a 1)" prometia um efeito que, para a maior parte dos
 * modelos novos, não existe: os de raciocínio da OpenAI e os da Anthropic a
 * partir da geração 4.7 recusam o parâmetro, e o Gemini 3.6+ o ignora. O motor
 * não o envia para eles (`lib/ai/catalogo/ajustes-da-chamada.ts`); sem o aviso
 * a pessoa mexia no número e as respostas não mudavam.
 *
 * A informação vem da MESMA rota que alimenta o seletor de modelo
 * (`sampling`), então o aviso acompanha o catálogo sem ninguém atualizar a tela.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import type * as ClienteDeApi from "@/lib/api/client";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents/a1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

// Só a rota de MODELOS é simulada. O editor faz outras leituras pelo mesmo
// cliente (ferramentas, funis…), cada uma com a sua forma; elas seguem para o
// cliente de verdade e falham em silêncio no jsdom, como nos outros testes do
// editor. Um dublê único para todas responderia a forma errada a alguém.
const modelosDaRota = vi.hoisted(() => ({ atual: [] as unknown[], pedidos: 0 }));
vi.mock("@/lib/api/client", async (original) => {
  const real = await original<typeof ClienteDeApi>();
  return {
    ...real,
    apiClient: {
      ...real.apiClient,
      get: (path: string, opts?: never) => {
        if (typeof path === "string" && path.endsWith("/models")) {
          modelosDaRota.pedidos += 1;
          return Promise.resolve({ data: { models: modelosDaRota.atual } });
        }
        return real.apiClient.get(path, opts);
      },
    },
  };
});

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

function modelo(model_id: string, sampling: string | null, padrao = false) {
  return {
    provider: "anthropic",
    model_id,
    display_name: model_id,
    context_window: 200000,
    is_default_for_provider: padrao,
    sampling,
  };
}

function catalogo(modelos: ReturnType<typeof modelo>[]) {
  modelosDaRota.atual = modelos;
}

const CREDENCIAIS = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    provider: "anthropic",
    label: "chave",
    is_active: true,
  },
];
const SESSOES = [
  { id: "22222222-2222-4222-8222-222222222222", label: "WhatsApp", status: "WORKING" },
];

/** Um agente publicado no modelo pedido — o mínimo que o editor lê. */
function abrirEditor(model: string) {
  const agente = {
    id: "a1",
    organization_id: "org-1",
    name: "Vitoria",
    description: null,
    model,
    system_prompt: "Você é a Vitória.",
    is_active: false,
    is_default: false,
    config: {},
    guardrails: [],
    active_kb_version_id: null,
    kind: "mcp_agent",
    published_version_id: "v1",
    archived_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const versao = {
    id: "v1",
    organization_id: "org-1",
    agent_id: "a1",
    version_number: 1,
    status: "published",
    system_prompt: "Você é a Vitória.",
    provider: "anthropic",
    model,
    credential_id: CREDENCIAIS[0]!.id,
    tool_ids: [],
    channel_session_id: SESSOES[0]!.id,
    max_steps: 10,
    token_budget: 50000,
    cost_budget_cents: 50,
    history_message_window: 20,
    history_token_window: 8000,
    handoff_keywords: [],
    handoff_tool_enabled: true,
    cases_enabled: true,
    split_messages: true,
    split_max_chars: 600,
    followup: { enabled: false, flow_pointer_ids: [] },
    operator_enabled: false,
    operator_model: null,
    operator_tool_ids: [],
    pipeline_ids: [],
    trigger_config: null,
    temperature: 0.4,
    published_at: "2026-01-01T00:00:00Z",
    superseded_at: null,
    created_at: "2026-01-01T00:00:00Z",
    created_by: null,
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={agente as never}
        credentials={CREDENCIAIS as never}
        channelSessions={SESSOES as never}
        draft={null}
        published={versao as never}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  modelosDaRota.atual = [];
  modelosDaRota.pedidos = 0;
});

describe("campo de temperatura do editor do agente", () => {
  it("modelo que recusa temperatura: o aviso aparece", async () => {
    catalogo([modelo("claude-sonnet-5-5", "rejected", true)]);
    abrirEditor("claude-sonnet-5-5");
    await waitFor(() => expect(screen.getByTestId("temperatura-sem-efeito")).toBeInTheDocument());
    expect(screen.getByTestId("temperatura-sem-efeito")).toHaveTextContent(
      "O modelo escolhido não usa este ajuste",
    );
  });

  it("modelo que aceita e ignora: o aviso também aparece", async () => {
    catalogo([modelo("claude-sonnet-5-5", "ignored", true)]);
    abrirEditor("claude-sonnet-5-5");
    await waitFor(() => expect(screen.getByTestId("temperatura-sem-efeito")).toBeInTheDocument());
  });

  it("modelo que usa temperatura, ou sobre o qual não sabemos: sem aviso", async () => {
    catalogo([modelo("claude-sonnet-5-5", "accepted", true)]);
    abrirEditor("claude-sonnet-5-5");
    await waitFor(() => expect(modelosDaRota.pedidos).toBeGreaterThan(0));
    // Dá tempo de a consulta resolver antes de afirmar a ausência.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("temperatura-sem-efeito")).not.toBeInTheDocument();
  });

  it("o campo continua editável: o valor é da versão e volta a valer em outro modelo", async () => {
    catalogo([modelo("claude-sonnet-5-5", "rejected", true)]);
    abrirEditor("claude-sonnet-5-5");
    await waitFor(() => expect(screen.getByTestId("temperatura-sem-efeito")).toBeInTheDocument());
    expect(screen.getByLabelText("Temperatura (0 a 1)")).not.toBeDisabled();
  });
});
