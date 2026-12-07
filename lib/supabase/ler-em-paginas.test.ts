/**
 * A LEITURA PAGINADA LÊ TUDO, MESMO QUANDO O SERVIDOR CORTA ANTES DO PEDIDO.
 *
 * O dublê se comporta como o PostgREST: aplica a faixa pedida, corta a página
 * num teto PRÓPRIO (o `PGRST_DB_MAX_ROWS` da instalação, que o cliente não
 * conhece) e devolve a contagem total quando a consulta a pede. Um dublê que
 * devolvesse tudo de uma vez aprovaria o código que não pagina.
 */
import { describe, expect, it } from "vitest";

import { lerEmPaginas } from "./ler-em-paginas";

function servidor(total: number, tetoDoServidor: number, comContagem = true) {
  const linhas = Array.from({ length: total }, (_, i) => ({ n: i }));
  const pedidos: Array<[number, number]> = [];
  const consulta = async (de: number, ate: number) => {
    pedidos.push([de, ate]);
    const pagina = linhas.slice(de, Math.min(ate + 1, de + tetoDoServidor));
    return { data: pagina, error: null, count: comContagem ? total : null };
  };
  return { consulta, pedidos };
}

describe("lerEmPaginas", () => {
  it("lê as 1.460 linhas de um catálogo que passa do teto de 1000", async () => {
    const { consulta, pedidos } = servidor(1460, 1000);
    const { data, error } = await lerEmPaginas(consulta);
    expect(error).toBeNull();
    expect(data.map((l) => l.n)).toEqual(Array.from({ length: 1460 }, (_, i) => i));
    expect(pedidos).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("tabela pequena custa uma ida só ao banco", async () => {
    const { consulta, pedidos } = servidor(12, 1000);
    const { data } = await lerEmPaginas(consulta);
    expect(data).toHaveLength(12);
    expect(pedidos).toHaveLength(1);
  });

  it("servidor com teto MENOR que o pedido não encerra a leitura na primeira página", async () => {
    // O defeito do laço que para em "veio menos que pedi": pediu 1000, o
    // servidor devolve 500, e a leitura acabava com um terço da tabela.
    const { consulta, pedidos } = servidor(1460, 500);
    const { data } = await lerEmPaginas(consulta);
    expect(data).toHaveLength(1460);
    expect(new Set(data.map((l) => l.n)).size).toBe(1460);
    expect(pedidos.map(([de]) => de)).toEqual([0, 500, 1000]);
  });

  it("sem contagem, segue até a página vazia em vez de parar cedo", async () => {
    const { consulta, pedidos } = servidor(1460, 500, false);
    const { data } = await lerEmPaginas(consulta);
    expect(data).toHaveLength(1460);
    // Três páginas com linhas e a vazia que encerra.
    expect(pedidos).toHaveLength(4);
  });

  it("tabela vazia devolve lista vazia, sem erro", async () => {
    const { consulta } = servidor(0, 1000);
    expect(await lerEmPaginas(consulta)).toEqual({ data: [], error: null });
  });

  it("erro em qualquer página devolve o erro e NENHUMA linha", async () => {
    // Meia tabela lida não é melhor que nenhuma: quem chama decidiria sobre uma
    // amostra achando que é o todo.
    let chamadas = 0;
    const { data, error } = await lerEmPaginas<{ n: number }>(async (de) => {
      chamadas++;
      if (de > 0) return { data: null, error: { message: "caiu" }, count: 2500 };
      return { data: Array.from({ length: 1000 }, (_, i) => ({ n: i })), error: null, count: 2500 };
    });
    expect(chamadas).toBe(2);
    expect(data).toEqual([]);
    expect(error).toEqual({ message: "caiu" });
  });

  it("contagem maior que o que o banco entrega não gira para sempre", async () => {
    // A tabela encolheu entre a contagem e a página: a página vazia encerra.
    const { data, error } = await lerEmPaginas<{ n: number }>(async (de) => ({
      data: de === 0 ? [{ n: 1 }, { n: 2 }] : [],
      error: null,
      count: 10,
    }));
    expect(error).toBeNull();
    expect(data).toHaveLength(2);
  });

  it("consulta que ignora a faixa vira erro, não laço sem fim", async () => {
    const { data, error } = await lerEmPaginas<{ n: number }>(async () => ({
      data: [{ n: 1 }],
      error: null,
    }));
    expect(data).toEqual([]);
    expect(error?.message).toContain("leitura_paginada_sem_fim");
  });
});
