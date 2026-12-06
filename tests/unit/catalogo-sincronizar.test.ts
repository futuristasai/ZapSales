/**
 * A DECISÃO da sincronização — onde o catálogo pode encolher sozinho.
 *
 * O risco desta peça não é errar uma linha: é apagar em massa. Três formas de
 * fazer isso, todas silenciosas para quem só olha a tela:
 *
 *  1. varrer a tabela inteira e levar junto a curadoria semeada por migration;
 *  2. acreditar numa resposta parcial da origem e depreciar o catálogo todo;
 *  3. deletar em vez de depreciar, e levar junto o preço com que a conta do mês
 *     passado foi somada.
 */
import { describe, expect, it } from "vitest";

import type { LinhaDeCatalogo } from "@/lib/ai/catalogo/openrouter";
import {
  CatalogoSuspeitoError,
  planejarSincronizacao,
  type ModeloExistente,
} from "@/lib/ai/catalogo/sincronizar";

const linha = (model_id: string): LinhaDeCatalogo => ({
  provider: "openrouter",
  model_id,
  display_name: model_id,
  description: null,
  context_window: null,
  input_price_per_million_cents: 10,
  output_price_per_million_cents: 20,
  supports_tools: true,
  supports_vision: false,
  source: "openrouter",
  retires_at: null,
  cache_read_price_per_million_cents: null,
  metadata: {
    capabilities: { v: 1, reasoning: null, sampling: null, max_output_tokens: null, forced_tool_choice: null },
  },
});

const existente = (model_id: string, deprecated = false): ModeloExistente => ({
  model_id,
  deprecated_at: deprecated ? "2026-01-01T00:00:00Z" : null,
});

describe("o caminho normal", () => {
  it("grava tudo que veio da origem", () => {
    const p = planejarSincronizacao([linha("a"), linha("b")], [existente("a")]);
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["a", "b"]);
  });

  it("deprecia o que sumiu da origem", () => {
    const p = planejarSincronizacao([linha("a"), linha("b")], [existente("a"), existente("b"), existente("c")]);
    expect(p.paraDepreciar).toEqual(["c"]);
  });

  it("ressuscita o que voltou", () => {
    // Sem isto, uma indisponibilidade momentânea da origem enterraria
    // permanentemente parte do catálogo, e a lista encolheria sozinha na tela
    // sem nada explicando.
    const p = planejarSincronizacao([linha("a"), linha("c")], [existente("a"), existente("c", true)]);
    expect(p.paraRessuscitar).toEqual(["c"]);
    expect(p.paraDepreciar).toEqual([]);
  });

  it("não deprecia quem já estava depreciado e continua fora", () => {
    // Depreciar de novo reescreveria `deprecated_at` a cada rodada, e a data
    // deixaria de significar "quando saiu do catálogo".
    const p = planejarSincronizacao([linha("a")], [existente("a"), existente("z", true)]);
    expect(p.paraDepreciar).toEqual([]);
    expect(p.paraRessuscitar).toEqual([]);
  });
});

describe("o piso de sanidade", () => {
  it("recusa a rodada quando a origem devolve muito menos que o conhecido", () => {
    const noBanco = Array.from({ length: 400 }, (_, i) => existente(`m${i}`));
    expect(() => planejarSincronizacao([linha("m0"), linha("m1")], noBanco)).toThrow(
      CatalogoSuspeitoError,
    );
  });

  it("a mensagem do erro diz os DOIS números", () => {
    // Um erro que só diz "abortado" manda o operador adivinhar. Os dois números
    // dizem se foi soluço da origem ou mudança real de catálogo.
    const noBanco = Array.from({ length: 100 }, (_, i) => existente(`m${i}`));
    try {
      planejarSincronizacao([linha("m0")], noBanco);
      expect.unreachable("deveria ter recusado");
    } catch (e) {
      expect(String((e as Error).message)).toContain("1 modelos");
      expect(String((e as Error).message)).toContain("100");
    }
  });

  it("aceita redução DENTRO do piso — catálogo encolhe de verdade às vezes", () => {
    // Se qualquer redução abortasse, uma limpeza legítima da origem travaria a
    // sincronização para sempre, e ninguém entenderia por que parou.
    const noBanco = Array.from({ length: 10 }, (_, i) => existente(`m${i}`));
    const daOrigem = Array.from({ length: 6 }, (_, i) => linha(`m${i}`));
    const p = planejarSincronizacao(daOrigem, noBanco);
    expect(p.paraDepreciar.sort()).toEqual(["m6", "m7", "m8", "m9"]);
  });

  it("a PRIMEIRA execução parte de zero e nunca é recusada", () => {
    // O piso comparado contra zero recusaria a primeira sincronização de toda
    // instalação nova — o catálogo nasceria vazio e o painel não teria o que
    // oferecer no dia da instalação.
    expect(() => planejarSincronizacao([linha("a")], [])).not.toThrow();
  });

  it("o piso só conta os ATIVOS, não os depreciados", () => {
    // Um banco com 400 depreciados e 3 ativos não pode exigir 200 da origem —
    // o histórico não é catálogo vigente.
    const noBanco = [
      ...Array.from({ length: 400 }, (_, i) => existente(`velho${i}`, true)),
      existente("a"),
      existente("b"),
      existente("c"),
    ];
    expect(() => planejarSincronizacao([linha("a"), linha("b")], noBanco)).not.toThrow();
  });

  it("origem vazia com catálogo cheio é sempre recusada", () => {
    // O caso extremo e o mais provável num incidente de rede.
    const noBanco = Array.from({ length: 10 }, (_, i) => existente(`m${i}`));
    expect(() => planejarSincronizacao([], noBanco)).toThrow(CatalogoSuspeitoError);
  });
});

describe("o plano nunca manda apagar", () => {
  it("não existe caminho que produza DELETE", () => {
    // A garantia é estrutural: o plano só tem gravar/depreciar/ressuscitar, a
    // marca de ausência (que é o contrário de apagar: é esperar) e os contadores
    // do que NÃO foi tocado. Um campo `paraApagar` que aparecesse aqui
    // levaria junto o preço com que a conta do mês passado foi somada.
    const p = planejarSincronizacao([linha("a")], [existente("b")]);
    expect(Object.keys(p).sort()).toEqual([
      "adotados",
      "emCarencia",
      "paraDepreciar",
      "paraGravar",
      "paraMarcarAusencia",
      "paraRessuscitar",
      "preservados",
    ]);
  });
});

describe("a linha de outro dono", () => {
  // A fonte da Anthropic grava em `provider = 'anthropic'`, ao lado da curadoria
  // das migrations. O upsert é por `(provider, model_id)`: sem o filtro, a
  // sincronização tomaria para si a linha curada (`claude-opus-5`), trocando a
  // descrição em português pela ausência dela e o dono da linha.
  it("não grava o que já existe com outra origem", () => {
    const p = planejarSincronizacao(
      [linha("claude-opus-5"), linha("claude-fable-5-1")],
      [],
      new Set(["claude-opus-5"]),
    );
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["claude-fable-5-1"]);
    expect(p.preservados).toEqual(["claude-opus-5"]);
  });

  it("o piso de sanidade conta a origem INTEIRA, antes de preservar", () => {
    // Preservar não é sumir da origem: 3 vindos, 3 conhecidos, nada recusado
    // mesmo que 2 deles sejam da curadoria.
    const p = planejarSincronizacao(
      [linha("a"), linha("b"), linha("c")],
      [existente("a"), existente("b"), existente("c")],
      new Set(["a", "b"]),
    );
    expect(p.paraDepreciar).toEqual([]);
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["c"]);
  });

  it("sem o terceiro argumento, tudo segue como antes", () => {
    const p = planejarSincronizacao([linha("a")], []);
    expect(p.preservados).toEqual([]);
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["a"]);
  });
});

// ─── As fontes dos fabricantes (06/12/2026) ──────────────────────────────────

const AGORA = new Date("2026-12-06T04:15:00.000Z");
const DIA = 24 * 60 * 60 * 1000;
const SEMANA = 7 * DIA;
const haDias = (n: number) => new Date(AGORA.getTime() - n * DIA).toISOString();

const curada = (model_id: string, extra: Partial<ModeloExistente> = {}): ModeloExistente => ({
  model_id,
  deprecated_at: null,
  source: "manual",
  display_name: `Nome curado de ${model_id}`,
  description: "Descrição em português.",
  ...extra,
});
const propria = (model_id: string, extra: Partial<ModeloExistente> = {}): ModeloExistente => ({
  model_id,
  deprecated_at: null,
  source: "openrouter-openai",
  missing_since: null,
  display_name: model_id,
  description: null,
  ...extra,
});
const DO_FABRICANTE = { agora: AGORA, carenciaMs: SEMANA, adotaCuradoria: true, preservaTextos: true };

describe("a curadoria passa a ser mantida", () => {
  it("a linha curada que a origem conhece é ADOTADA — e recebe os fatos em dia", () => {
    const p = planejarSincronizacao([linha("gpt-5")], [curada("gpt-5")], new Set(), DO_FABRICANTE);
    expect(p.adotados).toEqual(["gpt-5"]);
    expect(p.paraGravar).toHaveLength(1);
    expect(p.paraGravar[0]).toMatchObject({ model_id: "gpt-5", input_price_per_million_cents: 10 });
  });

  it("o texto que a curadoria escreveu fica — a origem escreve em inglês", () => {
    const p = planejarSincronizacao([linha("gpt-5")], [curada("gpt-5")], new Set(), DO_FABRICANTE);
    expect(p.paraGravar[0]).toMatchObject({
      display_name: "Nome curado de gpt-5",
      description: "Descrição em português.",
    });
  });

  it("linha NOVA recebe o nome que veio da origem", () => {
    const p = planejarSincronizacao([linha("gpt-6.2-sol")], [], new Set(), DO_FABRICANTE);
    expect(p.paraGravar[0]?.display_name).toBe("gpt-6.2-sol");
  });

  it("sem a opção, a curadoria continua de outro dono (a fonte da OpenRouter)", () => {
    // Quem chama sem `adotaCuradoria` manda a linha curada em `idsDeOutraOrigem`,
    // como sempre mandou — e mesmo que a mande em `noBanco`, ela não é tocada.
    const p = planejarSincronizacao([linha("a")], [curada("a")], new Set(["a"]));
    expect(p.paraGravar).toEqual([]);
    expect(p.adotados).toEqual([]);
    expect(p.preservados).toEqual(["a"]);
  });

  it("a linha curada que a origem NÃO conhece não é aposentada", () => {
    // É o modelo de embedding, e qualquer linha semeada para um modelo que a
    // lista pública ainda não tem.
    const p = planejarSincronizacao(
      [linha("gpt-5")],
      [propria("gpt-5"), curada("text-embedding-3-small")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraDepreciar).toEqual([]);
    expect(p.paraMarcarAusencia).toEqual([]);
  });

  it("outra origem AUTOMÁTICA continua intocável", () => {
    const p = planejarSincronizacao([linha("a"), linha("b")], [], new Set(["a"]), DO_FABRICANTE);
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["b"]);
    expect(p.preservados).toEqual(["a"]);
  });

  it("o campo que só serve ao plano não vai para o banco", () => {
    const p = planejarSincronizacao([{ ...linha("a"), entraSozinho: true }], [], new Set(), DO_FABRICANTE);
    expect(Object.keys(p.paraGravar[0]!)).not.toContain("entraSozinho");
  });
});

describe("só atualiza × entra sozinho", () => {
  it("linha que só atualiza NÃO nasce — id que ninguém conferiu não vira modelo", () => {
    const p = planejarSincronizacao(
      [{ ...linha("gpt-5.4-pro"), entraSozinho: false }],
      [],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraGravar).toEqual([]);
  });

  it("linha que só atualiza mantém em dia o que já existe", () => {
    const p = planejarSincronizacao(
      [{ ...linha("gpt-5.4-pro"), entraSozinho: false }],
      [propria("gpt-5.4-pro")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["gpt-5.4-pro"]);
  });

  it("linha que só atualiza e não existe não ressuscita nada", () => {
    const p = planejarSincronizacao(
      [linha("a"), { ...linha("b"), entraSozinho: false }],
      [propria("a")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraRessuscitar).toEqual([]);
  });
});

describe("a carência", () => {
  it("sumir hoje não aposenta: marca a ausência e espera", () => {
    const p = planejarSincronizacao([linha("a")], [propria("a"), propria("b")], new Set(), DO_FABRICANTE);
    expect(p.paraDepreciar).toEqual([]);
    expect(p.paraMarcarAusencia).toEqual(["b"]);
  });

  it("ausente há menos que a carência: nada muda, e a marca não é regravada", () => {
    // Regravar `missing_since` a cada rodada empurraria o prazo para sempre.
    const p = planejarSincronizacao(
      [linha("a")],
      [propria("a"), propria("b", { missing_since: haDias(3) })],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraDepreciar).toEqual([]);
    expect(p.paraMarcarAusencia).toEqual([]);
    expect(p.emCarencia).toEqual(["b"]);
  });

  it("ausente há uma semana: aposenta", () => {
    const p = planejarSincronizacao(
      [linha("a")],
      [propria("a"), propria("b", { missing_since: haDias(7) })],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraDepreciar).toEqual(["b"]);
  });

  it("quem voltou a tempo é gravado de novo — a marca de ausência sai pelo upsert", () => {
    const p = planejarSincronizacao(
      [linha("a"), linha("b")],
      [propria("a"), propria("b", { missing_since: haDias(5) })],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["a", "b"]);
    expect(p.paraDepreciar).toEqual([]);
    expect(p.emCarencia).toEqual([]);
  });

  it("conferência que não respondeu não é ausência — nem começa a contar", () => {
    const p = planejarSincronizacao(
      [linha("a")],
      [propria("a"), propria("b")],
      new Set(),
      { ...DO_FABRICANTE, semConfirmacao: new Set(["b"]) },
    );
    expect(p.paraMarcarAusencia).toEqual([]);
    expect(p.paraDepreciar).toEqual([]);
  });

  it("conferência que não respondeu não aposenta nem quem já venceu a carência", () => {
    // O dia em que a origem está fora do ar não pode ser o dia em que metade do
    // catálogo é aposentada.
    const p = planejarSincronizacao(
      [linha("a")],
      [propria("a"), propria("b", { missing_since: haDias(30) })],
      new Set(),
      { ...DO_FABRICANTE, semConfirmacao: new Set(["b"]) },
    );
    expect(p.paraDepreciar).toEqual([]);
  });

  it("sem carência (a fonte da OpenRouter) sumir aposenta na hora, como antes", () => {
    const p = planejarSincronizacao([linha("a")], [existente("a"), existente("b")]);
    expect(p.paraDepreciar).toEqual(["b"]);
    expect(p.paraMarcarAusencia).toEqual([]);
  });
});

describe("data de saída anunciada", () => {
  const comData = (model_id: string, retires_at: string) => ({ ...linha(model_id), retires_at });

  it("data futura: o modelo segue vivo, e a data é gravada", () => {
    const p = planejarSincronizacao(
      [comData("gpt-5", "2026-12-11T00:00:00.000Z")],
      [propria("gpt-5")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraGravar[0]?.retires_at).toBe("2026-12-11T00:00:00.000Z");
    expect(p.paraDepreciar).toEqual([]);
  });

  it("data vencida aposenta JÁ, sem carência, mesmo com a origem ainda listando", () => {
    const p = planejarSincronizacao(
      [linha("a"), comData("gpt-5", "2026-12-01T00:00:00.000Z")],
      [propria("a"), propria("gpt-5")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraDepreciar).toEqual(["gpt-5"]);
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["a"]);
  });

  it("data vencida não ressuscita quem já foi aposentado", () => {
    const p = planejarSincronizacao(
      [linha("a"), comData("gpt-5", "2026-12-01T00:00:00.000Z")],
      [propria("a"), propria("gpt-5", { deprecated_at: haDias(2) })],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraRessuscitar).toEqual([]);
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["a"]);
  });

  it("data vencida aposenta também a linha curada — é o fabricante falando", () => {
    const p = planejarSincronizacao(
      [linha("a"), comData("gpt-5", "2026-12-01T00:00:00.000Z")],
      [propria("a"), curada("gpt-5")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraDepreciar).toEqual(["gpt-5"]);
    expect(p.adotados).toEqual([]);
  });

  it("o corte é o FIM do dia anunciado — no próprio dia o modelo ainda atende", () => {
    // AGORA é 06/12 às 04:15 UTC. Data de saída 06/12: ainda vivo; 05/12: vencido.
    const noDia = planejarSincronizacao(
      [linha("a"), comData("gpt-5", "2026-12-06T00:00:00.000Z")],
      [propria("a"), propria("gpt-5")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(noDia.paraDepreciar).toEqual([]);
    expect(noDia.paraGravar.map((l) => l.model_id)).toEqual(["a", "gpt-5"]);

    const naVespera = planejarSincronizacao(
      [linha("a"), comData("gpt-5", "2026-12-05T00:00:00.000Z")],
      [propria("a"), propria("gpt-5")],
      new Set(),
      DO_FABRICANTE,
    );
    expect(naVespera.paraDepreciar).toEqual(["gpt-5"]);
  });

  it("a data gravada na linha vale depois que a origem para de listar o modelo", () => {
    // O desfecho comum de uma data de saída: no dia, o modelo some da lista.
    // Sem ler a data da própria linha ele entraria na carência de sete dias.
    const p = planejarSincronizacao(
      [linha("a")],
      [propria("a"), propria("gpt-5", { retires_at: "2026-12-01T00:00:00.000Z" })],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraDepreciar).toEqual(["gpt-5"]);
    expect(p.paraMarcarAusencia).toEqual([]);
  });

  it("data gravada que ainda não chegou: sumir da origem segue a carência normal", () => {
    const p = planejarSincronizacao(
      [linha("a")],
      [propria("a"), propria("gpt-5", { retires_at: "2026-12-20T00:00:00.000Z" })],
      new Set(),
      DO_FABRICANTE,
    );
    expect(p.paraDepreciar).toEqual([]);
    expect(p.paraMarcarAusencia).toEqual(["gpt-5"]);
  });

  it("modelo novo com data vencida não nasce", () => {
    const p = planejarSincronizacao([comData("velho", "2026-01-01T00:00:00.000Z")], [], new Set(), DO_FABRICANTE);
    expect(p.paraGravar).toEqual([]);
  });
});

describe("o piso de sanidade nas fontes dos fabricantes", () => {
  it("conta só as linhas da fonte — a curadoria não exige nada da origem", () => {
    // Três curadas que a origem não conhece e uma própria: a origem trazendo uma
    // linha não está "abaixo do piso".
    expect(() =>
      planejarSincronizacao(
        [linha("a")],
        [propria("a"), curada("x"), curada("y"), curada("z")],
        new Set(),
        DO_FABRICANTE,
      ),
    ).not.toThrow();
  });
});
