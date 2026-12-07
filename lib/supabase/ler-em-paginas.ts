/**
 * Leitura de TODAS as linhas de uma consulta, página a página.
 *
 * O PostgREST corta toda resposta em `PGRST_DB_MAX_ROWS` linhas (1000 no
 * `docker-compose.prod.yml` e no `supabase/config.toml`) e NÃO avisa: a consulta
 * devolve 1000 linhas, sem erro, e quem lê acha que leu tudo. Numa tabela que
 * cresce sozinha — o catálogo de modelos passou de 640 para mais de 1.400 linhas
 * quando a lista da Requesty entrou — o efeito é mudo: o preço de um modelo
 * deixa de ser achado, um provedor inteiro some do seletor, a escolha automática
 * decide sobre uma amostra.
 *
 * ## Por que a contagem, e não "a página veio cheia"
 *
 * O corte é do SERVIDOR, e o cliente não sabe qual é: uma instalação com
 * `PGRST_DB_MAX_ROWS=500` devolve 500 linhas a quem pediu 1000, e o laço que
 * para em "veio menos que pedi" encerraria na primeira página. Quem sabe quantas
 * linhas existem é o `count` — por isso a consulta de quem chama pede
 * `{ count: "exact" }`, e o laço só termina quando leu esse total. Sem a
 * contagem (consulta escrita sem ela), o laço segue até uma página vazia: uma
 * ida a mais ao banco, nunca uma leitura pela metade.
 *
 * ## O que quem chama precisa garantir
 *
 *  - **Ordem total.** Paginar sem `order by` em chave única devolve linha
 *    repetida numa página e faltando na outra. Termine a ordenação por uma chave
 *    única (`provider`, `model_id` no catálogo).
 *  - **A consulta é escrita por quem chama**, e não montada aqui: casar o client
 *    do Supabase contra a interface estreita de um helper faz o checador de
 *    tipos estourar em TS2589. Mesmo desenho de `buscaEmLotes`.
 *
 * ```ts
 * const { data, error } = await lerEmPaginas<Linha>((de, ate) =>
 *   admin.from("ai_models").select("provider, model_id", { count: "exact" })
 *     .is("deprecated_at", null)
 *     .order("provider").order("model_id")
 *     .range(de, ate));
 * ```
 */

/** O tamanho pedido por página. O servidor pode devolver menos; o laço aguenta. */
export const LINHAS_POR_PAGINA = 1000;

/**
 * Trava contra laço sem fim: 200 páginas são 200 mil linhas, duas ordens de
 * grandeza acima de qualquer tabela lida inteira neste repositório. Passar daí é
 * defeito de quem chama (consulta sem `range`, por exemplo), e vira erro.
 */
const MAXIMO_DE_PAGINAS = 200;

export interface RespostaDePagina<T> {
  data: T[] | null;
  error: { message: string } | null;
  /** O total de linhas da consulta, quando ela pediu `{ count: "exact" }`. */
  count?: number | null;
}

export async function lerEmPaginas<T>(
  consulta: (de: number, ate: number) => PromiseLike<RespostaDePagina<T>>,
  tamanho: number = LINHAS_POR_PAGINA,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const todas: T[] = [];
  for (let pagina = 0; pagina < MAXIMO_DE_PAGINAS; pagina++) {
    const de = todas.length;
    const resposta = await consulta(de, de + tamanho - 1);
    if (resposta.error) return { data: [], error: resposta.error };

    const linhas = resposta.data ?? [];
    todas.push(...linhas);

    // Página vazia encerra sempre — com ou sem contagem. É também o que impede
    // o laço de girar quando a tabela encolheu entre uma página e outra.
    if (linhas.length === 0) return { data: todas, error: null };
    if (typeof resposta.count === "number" && todas.length >= resposta.count) {
      return { data: todas, error: null };
    }
  }
  return {
    data: [],
    error: { message: `leitura_paginada_sem_fim: passou de ${MAXIMO_DE_PAGINAS} páginas` },
  };
}
