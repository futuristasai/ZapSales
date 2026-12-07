/**
 * A LISTA DA REQUESTY, TRADUZIDA PARA O QUE O SISTEMA SABE GUARDAR.
 *
 * A Requesty é um roteador, como a OpenRouter: uma chave dá acesso a modelos de
 * vários fabricantes e hospedeiros, com ids `hospedeiro/modelo`. Ela publica a
 * própria lista num endpoint aberto (`GET https://router.requesty.ai/v1/models`),
 * com preço, tamanho de contexto, teto de resposta, níveis de raciocínio e a
 * data em que cada modelo sai do ar.
 *
 * Até a entrega 3 da issue #385, o sistema conhecia CINCO modelos da Requesty,
 * escritos à mão na migration 0410. Medido contra a lista em 07/12/2026: ela
 * tinha 799 modelos; dos cinco, um já não era listado
 * (`anthropic/claude-sonnet-4-5`) e outro tinha a saída anunciada para
 * 01/12/2026, seis dias antes (`google/gemini-2.5-flash`). O seletor oferecia os
 * dois.
 *
 * Tradução PURA (resposta da API → linhas do catálogo). Buscar e gravar ficam
 * em `app/api/v1/cron/sync-model-catalog`, como nas outras fontes.
 *
 * ## O que a lista NÃO diz, e por isso fica como "não sei"
 *
 *  - **Temperatura.** Não há campo dizendo se o modelo aceita, recusa ou ignora
 *    `temperature`. `sampling` fica `null`, e `null` é "não mexa": o agente manda
 *    à Requesty exatamente o que mandava. Deduzir pelo nome do fabricante seria
 *    adivinhar o que o ROTEADOR faz com o parâmetro — ele pode descartá-lo antes
 *    de o fabricante ver.
 *  - **Obrigar uma ferramenta.** Sem campo; `forced_tool_choice` fica `null`.
 *  - **O nível de raciocínio padrão.** A lista traz os níveis aceitos, não qual
 *    vale quando nada é pedido.
 *
 * ## O nome do modelo é o id
 *
 * A lista não traz nome de exibição. O id (`bedrock/claude-sonnet-4-5@eu-west-1`)
 * é o que distingue hospedeiro e região — exatamente o que quem escolhe a
 * Requesty quer ver. As cinco linhas da migration 0410 mantêm o nome em
 * português que já tinham (`preservaTextos`, na sincronização).
 */
import {
  dataDeAposentadoria,
  precoParaCentavosPorMilhao,
  primeiraFrase,
  type LinhaDeCatalogo,
} from "./openrouter";
import type { Particularidades } from "./particularidades";

/** O recorte da resposta da Requesty que este módulo consome. */
export interface ModeloDaRequesty {
  id: string;
  /** `chat` em todo modelo de conversa. Outro valor (ou ausência) não entra. */
  api?: string | null;
  /** Dólares POR TOKEN, como número. */
  input_price?: number | null;
  output_price?: number | null;
  /** Token de entrada lido do cache. */
  cached_price?: number | null;
  max_output_tokens?: number | null;
  context_window?: number | null;
  supports_vision?: boolean | null;
  supports_tool_calling?: boolean | null;
  supports_reasoning?: boolean | null;
  reasoning?: { supported_efforts?: string[] | null } | null;
  supports_image_generation?: boolean | null;
  supports_output_text?: boolean | null;
  description?: string | null;
  /** Segundos desde 1970: o dia depois do qual o modelo sai do ar. */
  retires?: number | null;
}

export const FONTE_REQUESTY = "requesty";

/** Um id maior que isto não é um id: é lixo na resposta, e não vira linha. */
const TAMANHO_MAXIMO_DO_ID = 200;

function inteiroPositivo(valor: number | null | undefined): number | null {
  return typeof valor === "number" && Number.isInteger(valor) && valor > 0 ? valor : null;
}

/**
 * `retires` (segundos) → o começo do dia anunciado, em UTC. Mesma forma que a
 * data da OpenRouter, para a regra "aposenta quando o dia anunciado TERMINA"
 * (`planejarSincronizacao`) valer igual nas duas origens.
 */
function dataDeSaida(segundos: number | null | undefined): string | null {
  if (typeof segundos !== "number" || !Number.isFinite(segundos) || segundos <= 0) return null;
  const data = new Date(segundos * 1000);
  return Number.isNaN(data.getTime()) ? null : dataDeAposentadoria(data.toISOString());
}

/**
 * O que a lista informa sobre raciocínio.
 *
 * `supports_reasoning: false` é o modelo que não raciocina (`null` na nossa
 * forma). Quando raciocina, raciocinar é OBRIGATÓRIO se a lista de níveis
 * existe e não traz `none` — não há como pedir "sem raciocínio". Os níveis
 * ficam como a Requesty os nomeia (`min`, `max`): são as palavras que a API
 * dela aceita.
 */
function raciocinio(m: ModeloDaRequesty): Particularidades["reasoning"] {
  const niveis = (m.reasoning?.supported_efforts ?? []).filter(
    (e): e is string => typeof e === "string",
  );
  if (m.supports_reasoning !== true && niveis.length === 0) return null;
  return {
    mandatory: niveis.length > 0 && !niveis.includes("none"),
    efforts: niveis,
    default: null,
  };
}

/** Traduz UM modelo. `null` quando a entrada não é um modelo de conversa utilizável. */
export function traduzirModeloDaRequesty(m: ModeloDaRequesty): LinhaDeCatalogo | null {
  const id = typeof m.id === "string" ? m.id.trim() : "";
  if (id === "" || id.length > TAMANHO_MAXIMO_DO_ID) return null;

  // Só modelo de CONVERSA. `api` ausente não entra: se a origem mudar de forma,
  // é melhor a rodada ser recusada pelo piso de sanidade do que o seletor
  // receber o que não sabemos o que é.
  if (m.api !== "chat") return null;
  if (m.supports_output_text === false) return null;
  // Gerador de imagem responde texto, mas não é um atendente — e a lista o
  // marca explicitamente.
  if (m.supports_image_generation === true) return null;

  return {
    provider: FONTE_REQUESTY,
    model_id: id,
    display_name: id,
    description: primeiraFrase(m.description),
    context_window: inteiroPositivo(m.context_window),
    input_price_per_million_cents: precoParaCentavosPorMilhao(m.input_price),
    output_price_per_million_cents: precoParaCentavosPorMilhao(m.output_price),
    supports_tools: m.supports_tool_calling === true,
    supports_vision: m.supports_vision === true,
    source: FONTE_REQUESTY,
    retires_at: dataDeSaida(m.retires),
    cache_read_price_per_million_cents: precoParaCentavosPorMilhao(m.cached_price),
    metadata: {
      capabilities: {
        v: 1,
        reasoning: raciocinio(m),
        sampling: null,
        max_output_tokens: inteiroPositivo(m.max_output_tokens),
        forced_tool_choice: null,
      },
    },
  };
}

/**
 * Traduz a lista inteira, descartando o que não é modelo de conversa e
 * removendo id repetido (o upsert por `(provider, model_id)` estouraria com
 * "ON CONFLICT DO UPDATE command cannot affect row a second time").
 */
export function traduzirCatalogoDaRequesty(
  modelos: readonly ModeloDaRequesty[],
): LinhaDeCatalogo[] {
  const porId = new Map<string, LinhaDeCatalogo>();
  for (const m of modelos) {
    if (m === null || typeof m !== "object") continue;
    const linha = traduzirModeloDaRequesty(m);
    if (linha === null) continue;
    porId.set(linha.model_id, linha);
  }
  return [...porId.values()];
}
