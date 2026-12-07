/**
 * O SELETOR DE MODELO AVISA QUANDO O MODELO ESTÁ SAINDO DO AR (#385, entrega 4).
 *
 * Dois defeitos que esta tela tinha, e que o teste segura:
 *
 *  • O agente publicado num modelo APOSENTADO abria com o campo "Modelo" em
 *    branco: a rota só devolve modelo vivo, nenhum item casava com o valor
 *    salvo, e a pessoa não tinha como saber que o agente estava num modelo
 *    desligado.
 *  • O modelo com DATA de saída era oferecido como qualquer outro. Quem o
 *    escolhia descobria semanas depois, com o agente mudo.
 *
 * E o caso de controle: modelo em dia não ganha aviso nenhum.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import type * as ClienteDeApi from "@/lib/api/client";

const rota = vi.hoisted(() => ({ models: [] as unknown[], aposentados: undefined as unknown[] | undefined }));
vi.mock("@/lib/api/client", async (original) => {
  const real = await original<typeof ClienteDeApi>();
  return {
    ...real,
    apiClient: {
      ...real.apiClient,
      get: () =>
        Promise.resolve({
          data: rota.aposentados ? { models: rota.models, aposentados: rota.aposentados } : { models: rota.models },
        }),
    },
  };
});

import { ModelPicker } from "@/app/app/ai/agents/[id]/_components/ModelPicker";

const EM_UM_ANO = new Date(Date.now() + 365 * 86_400_000);
/** Meio-dia UTC: o dia não muda com o fuso de quem roda o teste. */
const dataDeSaida = `${EM_UM_ANO.getUTCFullYear()}-03-15T12:00:00Z`;

function modelo(model_id: string, extra: Record<string, unknown> = {}) {
  return {
    provider: "openai",
    model_id,
    display_name: model_id.toUpperCase(),
    context_window: 200000,
    is_default_for_provider: false,
    sampling: null,
    retires_at: null,
    ...extra,
  };
}

function abrir(value: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ModelPicker provider="openai" value={value} onChange={vi.fn()} id="model" />
    </QueryClientProvider>,
  );
}

const aviso = () => screen.queryByTestId("modelo-saindo-do-ar");
/** O seletor só existe depois que a lista chegou — antes disso o campo está "Carregando…". */
const listaCarregou = () => waitFor(() => expect(screen.getByRole("combobox")).not.toBeDisabled());

beforeEach(() => {
  rota.models = [];
  rota.aposentados = undefined;
});

describe("ModelPicker — modelo saindo do ar", () => {
  it("modelo em dia não ganha aviso", async () => {
    rota.models = [modelo("gpt-6.2")];
    rota.aposentados = [];
    abrir("gpt-6.2");
    await listaCarregou();

    expect(aviso()).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveTextContent("GPT-6.2");
  });

  it("modelo com data de saída: avisa, com a data por extenso", async () => {
    rota.models = [modelo("gpt-5", { retires_at: dataDeSaida })];
    rota.aposentados = [];
    abrir("gpt-5");

    await waitFor(() => expect(aviso()).toBeInTheDocument());
    expect(aviso()).toHaveTextContent(`sai do ar em 15 de março de ${EM_UM_ANO.getUTCFullYear()}`);
    expect(aviso()).toHaveTextContent("Escolha outro modelo antes disso");
  });

  it("o aviso é do modelo ESCOLHIDO, não de um vizinho da lista", async () => {
    rota.models = [modelo("gpt-6.2"), modelo("gpt-5", { retires_at: dataDeSaida })];
    rota.aposentados = [];
    abrir("gpt-6.2");
    await listaCarregou();

    expect(aviso()).not.toBeInTheDocument();
  });

  it("modelo salvo que saiu da lista: o campo mostra o nome dele e o aviso diz o que fazer", async () => {
    rota.models = [modelo("gpt-6.2")];
    rota.aposentados = [{ model_id: "gpt-4o", display_name: "GPT-4o" }];
    abrir("gpt-4o");

    await waitFor(() => expect(aviso()).toBeInTheDocument());
    expect(aviso()).toHaveTextContent("saiu da lista do provedor");
    expect(aviso()).toHaveTextContent("Escolha outro modelo");
    // Antes o campo abria em branco: nenhum item casava com o valor salvo.
    expect(screen.getByRole("combobox")).toHaveTextContent("GPT-4o");
    expect(screen.getByRole("combobox")).toHaveTextContent("saiu do ar");
  });

  it("resposta de uma versão anterior da rota (sem `aposentados`) não quebra o seletor", async () => {
    rota.models = [modelo("gpt-6.2")];
    rota.aposentados = undefined;
    abrir("gpt-6.2");
    await listaCarregou();

    expect(aviso()).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveTextContent("GPT-6.2");
  });
});
