/**
 * OS MODELOS DA ANTHROPIC DERIVADOS DA LISTA DA OPENROUTER.
 *
 * O erro caro aqui é oferecer no seletor um id que a Anthropic não reconhece:
 * o dono escolhe, publica, e o agente fica mudo com "model not found". Por isso
 * a conversão é estreita, e os casos abaixo cobram mais o que ela RECUSA do que
 * o que ela aceita.
 *
 * A derivação inteira (preço, capacidades, quem entra) é medida contra a lista
 * real em `catalogo-fabricantes.test.ts`; aqui fica só a conversão do id.
 */
import { describe, expect, it } from "vitest";

import { converterIdDaAnthropic, idNaAnthropic } from "@/lib/ai/catalogo/anthropic";

describe("conversão do id", () => {
  it.each([
    ["anthropic/claude-opus-5.5", "claude-opus-5-5"],
    ["anthropic/claude-sonnet-5.5", "claude-sonnet-5-5"],
    ["anthropic/claude-haiku-5.5", "claude-haiku-5-5"],
    ["anthropic/claude-fable-5.2", "claude-fable-5-2"],
    ["anthropic/claude-opus-5", "claude-opus-5"],
    ["anthropic/claude-fable-5", "claude-fable-5"],
  ])("%s → %s", (daOpenRouter, naAnthropic) => {
    expect(idNaAnthropic(daOpenRouter)).toBe(naAnthropic);
  });

  it.each([
    // variante de lote: preço de lote, e não é um id da API síncrona
    "anthropic/claude-opus-5.5:batch",
    // geração 4: a curadoria já cobre o que importa dela (piso de geração)
    "anthropic/claude-opus-4.8",
    "anthropic/claude-sonnet-4.6",
    "anthropic/claude-sonnet-4",
    // restrito a organizações verificadas: oferecer a todos é prometer o que a chave não abre
    "anthropic/claude-mythos-5.2",
    // outro fabricante com nome parecido
    "openai/claude-opus-5.5",
    // sem prefixo, ou com forma desconhecida — na dúvida, não oferecer
    "claude-opus-5.5",
    "anthropic/claude-opus-5.5-20261101",
    "anthropic/claude-opus-5.5.1",
    "anthropic/claude-3.5-sonnet",
    "",
  ])("recusa %s", (id) => {
    expect(idNaAnthropic(id)).toBeNull();
  });
});

describe("a conversão usada pela sincronização", () => {
  it("geração 5 em diante entra sozinha", () => {
    expect(converterIdDaAnthropic("anthropic/claude-opus-5.5")).toEqual({
      id: "claude-opus-5-5",
      entraSozinho: true,
    });
    expect(converterIdDaAnthropic("anthropic/claude-fable-5")).toEqual({
      id: "claude-fable-5",
      entraSozinho: true,
    });
  });

  it.each([
    ["anthropic/claude-haiku-4.5", "claude-haiku-4-5"],
    ["anthropic/claude-opus-4.7", "claude-opus-4-7"],
    ["anthropic/claude-sonnet-4.6", "claude-sonnet-4-6"],
  ])("%s só ATUALIZA a linha que já existe (%s)", (daOpenRouter, naAnthropic) => {
    // A geração 4.5+ estava no banco por migration e nunca era revista: o Opus
    // 4.7 anunciou o triplo do preço por meses. Ela passa a ser mantida, mas
    // não nasce — ninguém deve escolher um 4.x para um agente novo.
    expect(converterIdDaAnthropic(daOpenRouter)).toEqual({ id: naAnthropic, entraSozinho: false });
  });

  it.each([
    // Na Anthropic os ids da geração 4.0/4.1 têm data; o apelido sem ela não existe.
    "anthropic/claude-opus-4",
    "anthropic/claude-sonnet-4",
    "anthropic/claude-opus-4.1",
    // E tudo que a conversão estreita já recusava.
    "anthropic/claude-opus-5.5:batch",
    "anthropic/claude-mythos-5.2",
    "anthropic/claude-3.5-sonnet",
    "openai/claude-opus-5.5",
    "",
  ])("recusa %s", (id) => {
    expect(converterIdDaAnthropic(id)).toBeNull();
  });
});
