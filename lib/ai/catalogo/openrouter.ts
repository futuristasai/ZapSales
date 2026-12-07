/**
 * O CATÁLOGO DA OPENROUTER, TRADUZIDO PARA O QUE O SISTEMA SABE GUARDAR.
 *
 * A OpenRouter publica ~400 modelos de ~58 fabricantes num endpoint público, e
 * a lista muda sozinha: modelo novo aparece, modelo velho sai, preço muda. Uma
 * lista mantida à mão em migration envelhece entre um deploy e outro — e
 * envelhecer aqui não é cosmético: o preço errado faz o teto de orçamento da
 * organização disparar na hora errada, ou não disparar.
 *
 * Este módulo faz a tradução PURA (resposta da API → linhas do catálogo). O I/O
 * — buscar e gravar — vive no worker, pelo mesmo motivo de sempre neste repo: a
 * parte que erra é a tradução, e ela precisa ser exercitável sem rede.
 *
 * ## Três decisões que valem explicação
 *
 * **Preço em centavos por milhão de tokens, com arredondamento para cima.** A
 * OpenRouter publica dólares por token (`"0.00001"`). A conversão perde
 * precisão em qualquer direção; para BAIXO ela subestima o gasto, e um teto de
 * orçamento que subestima é um teto que não segura. Para cima, o pior caso é o
 * cliente ser avisado um pouco antes.
 *
 * **`tools` vem de `supported_parameters`, não de heurística sobre o nome.** É
 * o dado que impede o operador de escolher, para o ponto que cria o lead, um
 * modelo que não sabe chamar ferramenta — o defeito que faria o agente
 * conversar normalmente e não registrar nada no funil.
 *
 * **Modelo que sai do catálogo é DEPRECIADO, nunca apagado.** A linha continua
 * referenciada pelo histórico de custo; apagá-la faria o relatório do mês
 * passado perder o preço com que a conta foi somada.
 */

import { extrairParticularidades, type Particularidades } from "./particularidades";

/** O recorte da resposta da OpenRouter que este módulo consome. */
export interface ModeloDaOpenRouter {
  id: string;
  name?: string | null;
  description?: string | null;
  context_length?: number | null;
  architecture?: {
    input_modalities?: string[] | null;
    output_modalities?: string[] | null;
  } | null;
  pricing?: {
    prompt?: string | null;
    completion?: string | null;
    /** Token de entrada lido do cache — quase sempre uma fração do preço cheio. */
    input_cache_read?: string | null;
  } | null;
  supported_parameters?: string[] | null;
  /** `AAAA-MM-DD`: a data depois da qual o modelo pode sair do ar. */
  expiration_date?: string | null;
  /** Presente só em modelo que raciocina. */
  reasoning?: {
    mandatory?: boolean | null;
    supported_efforts?: string[] | null;
    default_effort?: string | null;
  } | null;
  top_provider?: {
    max_completion_tokens?: number | null;
  } | null;
  /** Só nos apelidos `~autor/familia-latest`: para qual modelo o apelido aponta hoje. */
  alias_target?: { slug?: string | null } | null;
}

/**
 * Quem serve um modelo, e em que condições — `GET /api/v1/models/{id}/endpoints`.
 *
 * A lista geral junta todos os hospedeiros de um modelo num registro só: o
 * preço é o do mais barato e os parâmetros são a união do que cada um aceita.
 * Para oferecer o modelo com a chave do PRÓPRIO fabricante, o que vale é o que
 * o endpoint do fabricante declara — e é isto que este recorte carrega.
 */
export interface EndpointDaOpenRouter {
  provider_name?: string | null;
  tag?: string | null;
  /** `null` na tarifa normal; `priority`, `flex` etc. nas faixas especiais. */
  service_tier?: string | null;
  pricing?: {
    prompt?: string | null;
    completion?: string | null;
    input_cache_read?: string | null;
  } | null;
  context_length?: number | null;
  max_completion_tokens?: number | null;
  supported_parameters?: string[] | null;
  supports_tool_choice?: {
    required?: boolean | null;
    function?: boolean | null;
  } | null;
}

/** Uma linha pronta para o upsert em `ai_models`. */
export interface LinhaDeCatalogo {
  provider: string;
  model_id: string;
  display_name: string;
  description: string | null;
  context_window: number | null;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
  supports_tools: boolean;
  supports_vision: boolean;
  source: string;
  /** Data anunciada para o modelo sair do ar; `null` quando não há anúncio. */
  retires_at: string | null;
  /** Preço do token de entrada lido do cache; `null` quando a origem não informa. */
  cache_read_price_per_million_cents: number | null;
  /** O que o modelo aceita e recusa — lido só por `particularidades.ts`. */
  metadata: { capabilities: Particularidades };
}

export const FONTE_OPENROUTER = "openrouter";

/**
 * Dólares por token → centavos por milhão de tokens, arredondando para CIMA.
 *
 * Devolve `null` quando o preço não veio ou não é numérico — e `null` é
 * deliberado, não zero: zero significaria "de graça" para o somatório de custo,
 * e um modelo caro entrando na conta como gratuito é o erro que só aparece na
 * fatura. A doutrina do repo já diz isso em `llm_calls.cost_cents` ("null =
 * preço desconhecido — nunca inventar 0").
 */
export function precoParaCentavosPorMilhao(
  valor: string | number | null | undefined,
): number | null {
  if (valor === null || valor === undefined) return null;
  // A OpenRouter publica o preço como texto (`"0.00001"`); a Requesty, como
  // número. O texto vazio é "não informado"; o número já chega pronto.
  if (typeof valor === "string" && valor.trim() === "") return null;
  const dolaresPorToken = Number(valor);
  if (!Number.isFinite(dolaresPorToken) || dolaresPorToken < 0) return null;
  // Modelo gratuito é 0 de verdade e precisa continuar sendo 0 — distinto de
  // desconhecido, que é null.
  if (dolaresPorToken === 0) return 0;
  // O ruído do ponto flutuante vem ANTES do teto: `0.00000198 × 10⁸` dá
  // 198,00000000000003, e o teto cru cobraria 199 por um preço que é 198 exato.
  // Seis casas é mais fino que qualquer preço publicado e mais grosso que o
  // ruído. O `max(1)` impede o caminho inverso: um preço minúsculo, mas pago,
  // arredondado para zero entraria na conta como gratuito.
  const centavosPorMilhao = Number((dolaresPorToken * 1_000_000 * 100).toFixed(6));
  return Math.max(1, Math.ceil(centavosPorMilhao));
}

/** Traduz UM modelo. `null` quando a entrada não é utilizável. */
export function traduzirModelo(m: ModeloDaOpenRouter): LinhaDeCatalogo | null {
  const id = (m.id ?? "").trim();
  if (id === "") return null;

  const parametros = m.supported_parameters ?? [];
  const modalidades = m.architecture?.input_modalities ?? [];

  return {
    provider: FONTE_OPENROUTER,
    model_id: id,
    // O nome de exibição cai para o id quando falta: uma linha sem rótulo
    // apareceria em branco na tela, e o operador não saberia o que escolheu.
    display_name: (m.name ?? "").trim() || id,
    description: primeiraFrase(m.description),
    context_window: Number.isFinite(m.context_length) ? (m.context_length as number) : null,
    input_price_per_million_cents: precoParaCentavosPorMilhao(m.pricing?.prompt),
    output_price_per_million_cents: precoParaCentavosPorMilhao(m.pricing?.completion),
    supports_tools: parametros.includes("tools"),
    supports_vision: modalidades.includes("image"),
    source: FONTE_OPENROUTER,
    retires_at: dataDeAposentadoria(m.expiration_date),
    cache_read_price_per_million_cents: precoParaCentavosPorMilhao(m.pricing?.input_cache_read),
    // Com a chave da OpenRouter quem atende é o roteador, e ele aceita a união
    // do que os hospedeiros aceitam — a lista geral é a régua certa AQUI.
    metadata: { capabilities: extrairParticularidades(m, null) },
  };
}

/**
 * `"2026-12-11"` → `"2026-12-11T00:00:00.000Z"`. `null` para ausente ou para
 * qualquer coisa que não seja uma data — data inventada aposentaria um modelo
 * vivo, e é melhor não saber do que saber errado.
 */
export function dataDeAposentadoria(valor: string | null | undefined): string | null {
  if (typeof valor !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor.trim());
  if (!m) return null;
  const data = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  return Number.isNaN(data.getTime()) ? null : data.toISOString();
}

/**
 * Traduz o catálogo inteiro, descartando o que não dá para usar e removendo
 * duplicata de id (a origem já mandou o mesmo id duas vezes no passado, e o
 * upsert por `(provider, model_id)` estouraria com
 * "ON CONFLICT DO UPDATE command cannot affect row a second time").
 */
export function traduzirCatalogo(modelos: readonly ModeloDaOpenRouter[]): LinhaDeCatalogo[] {
  const porId = new Map<string, LinhaDeCatalogo>();
  for (const m of modelos) {
    const linha = traduzirModelo(m);
    if (linha === null) continue;
    porId.set(linha.model_id, linha);
  }
  return [...porId.values()];
}

/**
 * A descrição da OpenRouter é longa e vem com markdown e links. A tela mostra
 * uma linha; guardar o texto inteiro só engorda a resposta da API do painel.
 */
export function primeiraFrase(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const limpo = texto
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // link markdown → só o texto
    .replace(/\s+/g, " ")
    .trim();
  if (limpo === "") return null;
  const corte = limpo.slice(0, 300);
  const fim = corte.search(/\.\s|$/);
  return (fim > 0 ? corte.slice(0, fim + 1) : corte).trim();
}
