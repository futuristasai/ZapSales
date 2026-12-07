/**
 * Cost computation for AI invocations.
 *
 * Looks up `ai_pricing` (rarely changing global table) and converts token
 * usage to cost in *cents*, FRACIONADO — igual ao `costCents` do seam
 * (`lib/agent-engine/edge/llm/pricing.ts`) e às colunas `numeric` de
 * `llm_calls`/`ai_invocations`.
 *
 * Arredondava para cima até o centavo inteiro "para errar cobrando a mais".
 * Numa chamada de classificador (~250 tokens de entrada no gpt-5.6-luna, custo
 * real ≈ 0,01 centavo) isso gravava 1 centavo: 100× o real. Medido numa VPS em
 * set/2026: o `sentiment_classify` somava 5.278 de 5.714 centavos do mês — o
 * teto de orçamento via um gasto que não existiu, e ligado teria travado a IA
 * da organização por um número falso.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { lerEmPaginas } from "@/lib/supabase/ler-em-paginas";

interface PricingRow {
  model: string;
  prompt_cents_per_million_tokens: string | number | null;
  completion_cents_per_million_tokens: string | number | null;
  embedding_cents_per_million_tokens: string | number | null;
}

let _pricingCache: Map<string, PricingRow> | null = null;
let _pricingFetchedAt = 0;
const PRICING_TTL_MS = 5 * 60 * 1000; // 5 minutes — enough for hot reload + cheap if missed.

async function loadPricing(): Promise<Map<string, PricingRow>> {
  const now = Date.now();
  if (_pricingCache && now - _pricingFetchedAt < PRICING_TTL_MS) {
    return _pricingCache;
  }
  const admin = createAdminClient();
  // Em páginas: `ai_pricing` é derivada do catálogo a cada atualização do
  // sistema (bloco "ai_pricing backfill" do `baseline.sql`), uma linha por id de
  // modelo. Tinha 634 linhas em produção em 07/12/2026 e passa de 1000 quando a
  // lista da Requesty entra — e o PostgREST corta em 1000 sem avisar.
  const { data, error } = await lerEmPaginas<PricingRow>((de, ate) =>
    admin
      .from("ai_pricing")
      .select(
        "model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens, embedding_cents_per_million_tokens",
        { count: "exact" },
      )
      .is("superseded_at", null)
      .order("model", { ascending: true })
      .range(de, ate),
  );

  if (error) {
    // Surface but don't crash — cost will be 0 and the row stays auditable.
    return _pricingCache ?? new Map();
  }

  const map = new Map<string, PricingRow>();
  for (const row of data) {
    map.set(row.model, row);
  }
  _pricingCache = map;
  _pricingFetchedAt = now;
  return map;
}

function toNumber(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export interface ComputeCostInput {
  model: string;
  /**
   * O provedor que atendeu a chamada, quando quem chama sabe. Só muda a conta
   * para id de ROTEADOR (`fabricante/modelo`) — ver `precoDoProvedor`.
   */
  provider?: string;
  promptTokens?: number;
  completionTokens?: number;
  /** For embedding-only models, treat tokens as embedding tokens. */
  embeddingTokens?: number;
}

/**
 * Preço do catálogo (`ai_models`), a tabela que o cron `sync-model-catalog`
 * mantém e a ÚNICA onde chega preço de modelo da OpenRouter.
 *
 * `ai_pricing` é uma lista curta e escrita à mão, com os ids SEM prefixo de
 * provider. Os workers consultam com prefixo (`anthropic/claude-…`,
 * `meta-llama/llama-3.3-70b-instruct`), então o `get` exato errava sempre e o
 * custo ia 0 para `bot_respond` e para todo modelo OpenRouter — a tela de Uso
 * e a de Execuções mostrando R$ 0,00 com o dinheiro saindo, que é literalmente
 * o sintoma citado pela 0130 como motivo da unificação.
 */
async function precoDoCatalogo(
  modelo: string,
): Promise<{ prompt: number; completion: number } | null> {
  const admin = createAdminClient();
  // Duas formas do mesmo id: como veio, e sem o prefixo de provider. O catálogo
  // guarda `model_id` como o provedor o nomeia — com prefixo na OpenRouter, sem
  // ele na Anthropic/OpenAI.
  const semPrefixo = modelo.includes("/") ? modelo.slice(modelo.indexOf("/") + 1) : modelo;
  // Sem filtrar `deprecated_at`: o agente que ainda roda num modelo que saiu do
  // seletor continua pagando por ele, e custo zero aqui o tiraria do teto de
  // orçamento. A linha viva só vence a aposentada no desempate.
  const { data } = await admin
    .from("ai_models")
    .select("model_id, deprecated_at, input_price_per_million_cents, output_price_per_million_cents")
    .in("model_id", [modelo, semPrefixo])
    .limit(20);

  const linhas = (data ?? []) as Array<{
    model_id: string;
    deprecated_at: string | null;
    input_price_per_million_cents: number | null;
    output_price_per_million_cents: number | null;
  }>;
  // Preferir a correspondência EXATA: `llama-3.3-70b-instruct` pode existir em
  // mais de um provedor com preços diferentes, e o id completo é quem desempata.
  const nota = (l: (typeof linhas)[number]) =>
    (l.model_id === modelo ? 2 : 0) + (l.deprecated_at === null ? 1 : 0);
  const linha = [...linhas].sort((a, b) => nota(b) - nota(a))[0];
  if (!linha) return null;
  const prompt = toNumber(linha.input_price_per_million_cents);
  const completion = toNumber(linha.output_price_per_million_cents);
  // Catálogo que conhece o modelo mas não tem preço não é melhor que ausência:
  // devolver 0 aqui seria inventar "de graça".
  if (prompt === 0 && completion === 0) return null;
  return { prompt, completion };
}

const _precoDoProvedor = new Map<
  string,
  { em: number; preco: { prompt: number; completion: number } | null }
>();

/**
 * O preço da linha do catálogo DAQUELE provedor, para id de roteador.
 *
 * O mesmo id (`openai/gpt-5.6-sol`, `google/gemini-3.6-flash`) é vendido pela
 * OpenRouter e pela Requesty, e nem sempre pelo mesmo preço. Medido em
 * 07/12/2026: 64 ids em comum entre as duas listas, 9 com preço diferente — o
 * `google/gemini-3.6-flash` custava o dobro numa delas. `ai_pricing` tem UMA
 * linha por id (a do provedor mais barato) e `precoDoCatalogo` não sabe de quem
 * foi a chamada; os dois cobravam de um provedor o preço do outro. Enquanto a
 * Requesty tinha cinco modelos escritos à mão, o defeito alcançava no máximo
 * cinco ids; com a lista inteira dela no catálogo, alcança todos os comuns.
 *
 * Só para id com barra: nos provedores diretos o id não se repete entre
 * provedores, e a conta deles segue exatamente como era.
 *
 * `null` é "não achei" (sem linha, ou linha sem preço) — quem chama segue pelo
 * caminho de antes. Nunca lança.
 */
async function precoDoProvedor(
  provider: string,
  modelo: string,
): Promise<{ prompt: number; completion: number } | null> {
  const chave = `${provider}|${modelo}`;
  const agora = Date.now();
  const guardado = _precoDoProvedor.get(chave);
  if (guardado && agora - guardado.em < PRICING_TTL_MS) return guardado.preco;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("ai_models")
      .select("input_price_per_million_cents, output_price_per_million_cents")
      .eq("provider", provider)
      .eq("model_id", modelo)
      .limit(1)
      .maybeSingle();
    // Falha de leitura não é guardada: a próxima chamada tenta de novo.
    if (error) return null;
    const linha = data as {
      input_price_per_million_cents: number | null;
      output_price_per_million_cents: number | null;
    } | null;
    const semPreco =
      !linha ||
      (linha.input_price_per_million_cents === null &&
        linha.output_price_per_million_cents === null);
    const preco = semPreco
      ? null
      : {
          prompt: toNumber(linha.input_price_per_million_cents),
          completion: toNumber(linha.output_price_per_million_cents),
        };
    _precoDoProvedor.set(chave, { em: agora, preco });
    return preco;
  } catch {
    return null;
  }
}

/**
 * Returns cost in **cents** (fracionado, sem arredondar). Zero when pricing missing.
 */
export async function computeCost(input: ComputeCostInput): Promise<number> {
  if (input.provider && input.model.includes("/") && !input.embeddingTokens) {
    const doProvedor = await precoDoProvedor(input.provider, input.model);
    if (doProvedor) {
      return (
        ((input.promptTokens ?? 0) * doProvedor.prompt) / 1_000_000 +
        ((input.completionTokens ?? 0) * doProvedor.completion) / 1_000_000
      );
    }
  }
  const pricing = await loadPricing();
  const row = pricing.get(input.model);
  if (!row) {
    // `ai_pricing` não conhece: tenta o catálogo, que é onde o cron grava e
    // onde a OpenRouter chega. Embedding não passa por aqui — o catálogo não
    // guarda preço de embedding —, e nesse caso o desfecho é o mesmo de antes.
    const doCatalogo = await precoDoCatalogo(input.model);
    if (!doCatalogo) return 0;
    const cents =
      ((input.promptTokens ?? 0) * doCatalogo.prompt) / 1_000_000 +
      ((input.completionTokens ?? 0) * doCatalogo.completion) / 1_000_000;
    return cents;
  }

  const promptRate = toNumber(row.prompt_cents_per_million_tokens);
  const completionRate = toNumber(row.completion_cents_per_million_tokens);
  const embeddingRate = toNumber(row.embedding_cents_per_million_tokens);

  const promptTokens = input.promptTokens ?? 0;
  const completionTokens = input.completionTokens ?? 0;
  const embeddingTokens = input.embeddingTokens ?? 0;

  const cents =
    (promptTokens * promptRate) / 1_000_000 +
    (completionTokens * completionRate) / 1_000_000 +
    (embeddingTokens * embeddingRate) / 1_000_000;

  return cents;
}

/** Test-only: drop the in-memory pricing cache. */
export function _resetPricingCacheForTests(): void {
  _pricingCache = null;
  _pricingFetchedAt = 0;
  _precoDoProvedor.clear();
}
