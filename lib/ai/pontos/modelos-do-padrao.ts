/**
 * QUAIS MODELOS O SELETOR "MODELO PADRÃO" OFERECE.
 *
 * O padrão é o modelo que CONVERSA (e age no funil) em todo ponto que herda
 * dele, e modelo sem ferramenta não faz isso. O catálogo é o mesmo que serve os
 * pontos de busca, então ele traz `text-embedding-3-small`, que só converte
 * texto em vetor — e a tela o oferecia como padrão de conversa (medido em
 * produção em 06/12/2026, com a lista da OpenAI já automática).
 *
 * É a mesma régua do seletor do agente
 * (`app/api/v1/ai/providers/[provider]/models`): `supports_tools`.
 *
 * O padrão JÁ gravado continua na lista mesmo sem ferramenta. Escondê-lo
 * deixaria o campo vazio numa tela que afirma qual é o padrão — e a pessoa
 * salvaria outro modelo sem saber que trocou.
 */
export function modelosDoPadrao<
  M extends { provider: string; model_id: string; supports_tools: boolean },
>(modelos: readonly M[], provider: string, padraoGravado: string | null): M[] {
  return modelos.filter(
    (m) => m.provider === provider && (m.supports_tools === true || m.model_id === padraoGravado),
  );
}
