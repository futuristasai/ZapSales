/**
 * O custo de uma chamada cujo modelo a tabela de `pricing.ts` não conhece,
 * pelo preço do catálogo (`ai_models`).
 *
 * O catálogo se atualiza sozinho (`app/api/v1/cron/sync-model-catalog`): um
 * modelo novo da Anthropic entra no seletor no dia seguinte ao lançamento, sem
 * PR. A tabela de `pricing.ts` é escrita à mão e só conhece o modelo quando
 * alguém acrescenta a linha. Entre um e outro, a chamada saía com
 * `cost_cents = null` — e o teto de orçamento soma `coalesce(cost_cents, 0)`,
 * então o modelo mais novo (e quase sempre o mais caro) rodava FORA do teto.
 *
 * A tabela continua vencendo: é preço conferido à mão na página do fabricante.
 * Este caminho só roda quando ela devolveu null.
 *
 * Duas coisas mudaram em 06/12/2026, com o catálogo dos fabricantes automático:
 *
 *  - **O preço de leitura do cache vem junto**, quando a origem o informa. Antes
 *    o cache era cobrado como entrada cheia fora da Anthropic — conservador
 *    quando ninguém usava modelo fora da tabela, e errado em 20× no GPT-6.2 Sol
 *    (US$ 0,10 lido do cache contra US$ 2,00 de entrada): numa conversa longa a
 *    maior parte da entrada vem do cache, o gasto contado triplicava e o teto de
 *    orçamento calava o agente antes da hora.
 *  - **Modelo aposentado continua com preço.** O filtro `deprecated_at is null`
 *    fazia a chamada de um agente que ainda roda num modelo retirado do seletor
 *    sair com custo nulo — fora do teto. A linha viva vence a aposentada quando
 *    há as duas; a aposentada vale mais que nenhuma.
 *
 * Nunca lança: a chamada ao modelo já aconteceu e foi paga, e uma falha aqui
 * não pode impedir a linha de `llm_calls` de ser gravada. Na dúvida, null —
 * o mesmo "desconhecido" de antes.
 */
import type pg from 'pg';

import type { CacheTtl } from './stable-prefix';
import { custoComPreco, precoDerivadoDoCatalogo, type TokenUsage } from './pricing';

export async function custoPeloCatalogo(
  db: Pick<pg.Pool, 'query'>,
  provider: string,
  model: string,
  usage: TokenUsage,
  cacheTtl: CacheTtl,
): Promise<number | null> {
  try {
    // O catálogo guarda o id como o provedor o nomeia: com prefixo na
    // OpenRouter (`anthropic/claude-…`), sem ele na Anthropic. O provedor entra
    // no filtro porque o MESMO id pode existir em dois provedores com preços
    // diferentes, e quem pagou foi o provedor da chamada.
    const semPrefixo = model.includes('/') ? model.slice(model.indexOf('/') + 1) : model;
    const { rows } = await db.query<{
      entrada: string | number | null;
      saida: string | number | null;
      leitura_do_cache?: string | number | null;
    }>(
      `select input_price_per_million_cents as entrada,
              output_price_per_million_cents as saida,
              cache_read_price_per_million_cents as leitura_do_cache
         from public.ai_models
        where provider = $1
          and model_id = any($2::text[])
        order by (deprecated_at is null) desc, (model_id = $3) desc
        limit 1`,
      [provider, [model, semPrefixo], model],
    );
    const linha = rows[0];
    if (!linha) return null;
    const preco = precoDerivadoDoCatalogo(
      provider,
      linha.entrada === null ? null : Number(linha.entrada),
      linha.saida === null ? null : Number(linha.saida),
      linha.leitura_do_cache === null || linha.leitura_do_cache === undefined
        ? null
        : Number(linha.leitura_do_cache),
    );
    return preco === null ? null : custoComPreco(preco, usage, cacheTtl);
  } catch {
    return null;
  }
}
