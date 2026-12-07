/**
 * As fichas do topo da ficha do agente: número de WhatsApp e modelo de IA à
 * vista logo ao abrir, e trocáveis ali mesmo (pedido do dono, 07/12/2026).
 *
 * O que se cobra pela tela: o que aparece, quem pode trocar, a troca chegando à
 * ação com a versão que a tela viu, a recusa de número desconectado e a trava
 * quando há alteração não salva na Configuração (para não atropelá-la).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import * as React from "react";

const AGENTE = "44444444-4444-4444-8444-444444444444";
const V1 = "00000000-0000-4000-8000-000000000001";
const CANAL_A = "22222222-2222-4222-8222-222222222222";
const CANAL_B = "55555555-5555-4555-8555-555555555555";
const CANAL_CAIU = "66666666-6666-4666-8666-666666666666";

const acoes = vi.hoisted(() => ({ trocar: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: acoes.refresh, replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("../_actions", () => ({ trocarNoCabecalhoAction: acoes.trocar }));

import { TrocasDoCabecalho } from "./TrocasDoCabecalho";
import { PonteDoEditorProvider, usePonteDoEditor } from "./ponte-do-editor";

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

beforeEach(() => {
  acoes.trocar.mockReset();
  acoes.refresh.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: {
            models: [
              {
                provider: "anthropic",
                model_id: "claude-sonnet-4-6",
                display_name: "Claude Sonnet 4.6",
                context_window: 200000,
                is_default_for_provider: true,
              },
            ],
            aposentados: [],
          },
        }),
        { status: 200 },
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const CANAIS = [
  { id: CANAL_A, display_name: "5511900000001", phone_number: "5511900000001", status: "WORKING", aceitaMensagemLivre: true },
  { id: CANAL_B, display_name: "Loja", phone_number: "5511999990000", status: "WORKING", aceitaMensagemLivre: true },
  { id: CANAL_CAIU, display_name: "Antigo", phone_number: "5511888880000", status: "FAILED", aceitaMensagemLivre: true },
];

/** Um "formulário" de mentira que diz à ponte se tem alteração não salva. */
function FormularioSujo({ sujo }: { sujo: boolean }) {
  const ponte = usePonteDoEditor();
  React.useEffect(() => ponte?.informarAlteracoes(sujo), [ponte, sujo]);
  return null;
}

function montar({ readOnly = false, sujo = false, rascunho = null as number | null } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PonteDoEditorProvider versaoPublicadaId={V1}>
        <FormularioSujo sujo={sujo} />
        <TrocasDoCabecalho
          agentId={AGENTE}
          publicada={{
            id: V1,
            version_number: 19,
            channel_session_id: CANAL_A,
            provider: "anthropic",
            model: "claude-sonnet-4-6",
            credential_id: null,
          }}
          rascunhoNumero={rascunho}
          channelSessions={CANAIS}
          credentials={[]}
          provedoresDaInstalacao={["anthropic"]}
          readOnly={readOnly}
        />
      </PonteDoEditorProvider>
    </QueryClientProvider>,
  );
}

describe("as fichas do topo", () => {
  it("mostram o número (uma vez só, quando o apelido é o telefone) e o modelo pelo nome", async () => {
    montar();
    const numero = screen.getByTestId("ficha-numero");
    expect(numero).toHaveTextContent("Número de WhatsApp");
    expect(numero).toHaveTextContent("5511900000001");
    expect(numero.textContent).not.toContain("5511900000001 · 5511900000001");
    const modelo = screen.getByTestId("ficha-modelo");
    expect(modelo).toHaveTextContent("Modelo de IA");
    expect(modelo).toHaveTextContent("Anthropic (Claude)");
    await waitFor(() => expect(modelo).toHaveTextContent("Claude Sonnet 4.6"));
  });

  it("quem só pode ver não tem botão Trocar", () => {
    montar({ readOnly: true });
    expect(screen.queryByRole("button", { name: "Trocar" })).toBeNull();
  });

  it("agente fora do ar diz isso e não oferece troca", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <TrocasDoCabecalho
          agentId={AGENTE}
          publicada={null}
          rascunhoNumero={null}
          channelSessions={CANAIS}
          credentials={[]}
          provedoresDaInstalacao={[]}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("ficha-numero")).toHaveTextContent("Nenhum número no ar");
    expect(screen.queryByRole("button", { name: "Trocar" })).toBeNull();
  });
});

describe("trocar o número pelo topo", () => {
  it("manda a troca com a versão que a tela viu e recarrega a página", async () => {
    acoes.trocar.mockResolvedValue({
      ok: true,
      data: { version_id: "nova", version_number: 20, rascunho: { situacao: "nenhum" } },
    });
    montar();
    fireEvent.click(screen.getAllByRole("button", { name: "Trocar" })[0]!);
    expect(await screen.findByText("Trocar o número de WhatsApp")).toBeInTheDocument();
    // O número que caiu aparece, mas não se escolhe.
    expect(screen.getByRole("radio", { name: /Antigo/ })).toBeDisabled();
    const confirmar = screen.getByTestId("confirmar-troca-numero");
    expect(confirmar).toBeDisabled(); // nada mudou ainda
    fireEvent.click(screen.getByRole("radio", { name: /Loja/ }));
    expect(screen.getByText(/a versão v20 é publicada igual à que está no ar/)).toBeInTheDocument();
    fireEvent.click(confirmar);
    await waitFor(() =>
      expect(acoes.trocar).toHaveBeenCalledWith(AGENTE, {
        versao_vista: V1,
        troca: { campo: "numero", channel_session_id: CANAL_B },
      }),
    );
    await waitFor(() => expect(acoes.refresh).toHaveBeenCalled());
  });

  it("avisa que o rascunho em andamento acompanha a troca", async () => {
    montar({ rascunho: 21 });
    fireEvent.click(screen.getAllByRole("button", { name: "Trocar" })[0]!);
    expect(await screen.findByText(/O rascunho v21 continua aberto/)).toBeInTheDocument();
  });

  it("com alteração não salva na Configuração, explica e não deixa trocar", async () => {
    montar({ sujo: true });
    fireEvent.click(screen.getAllByRole("button", { name: "Trocar" })[0]!);
    expect(await screen.findByRole("alert")).toHaveTextContent("alterações não salvas");
    fireEvent.click(screen.getByRole("radio", { name: /Loja/ }));
    expect(screen.getByTestId("confirmar-troca-numero")).toBeDisabled();
  });
});

describe("trocar o modelo pelo topo", () => {
  it("abre com a empresa e o modelo atuais e não deixa confirmar sem mudança", async () => {
    montar();
    fireEvent.click(screen.getAllByRole("button", { name: "Trocar" })[1]!);
    expect(await screen.findByText("Trocar o modelo de IA")).toBeInTheDocument();
    expect(screen.getByTestId("confirmar-troca-modelo")).toBeDisabled();
  });
});
