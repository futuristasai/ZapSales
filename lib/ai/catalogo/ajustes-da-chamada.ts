/**
 * O QUE MUDA NUMA CHAMADA POR CAUSA DO MODELO — regra pura, sem banco nem SDK.
 *
 * `./particularidades.ts` guarda o que cada modelo aceita e recusa. Este arquivo
 * é quem USA: recebe os parâmetros que a chamada ia mandar e devolve os que ela
 * pode mandar para aquele modelo.
 *
 * ## Por que isto existe se o SDK já retira o que o modelo recusa
 *
 * O SDK conhece os modelos que existiam quando a imagem foi construída. O
 * catálogo se atualiza todo dia (`app/api/v1/cron/sync-model-catalog`) e passa a
 * oferecer no seletor um modelo que o SDK empacotado ainda não conhece. Nesse
 * intervalo o SDK manda o parâmetro e o fabricante devolve erro 400 — o agente
 * fica mudo num modelo que a própria tela ofereceu. E há três casos em que o SDK
 * nunca ajudou, porque a decisão é nossa:
 *
 *  1. **Nível de raciocínio.** O knob `OPENAI_REASONING_EFFORT` é injetado no
 *     corpo DEPOIS do SDK, igual para todo modelo. `none` num modelo que não
 *     desliga o raciocínio (`gpt-6.2-sol`) é erro 400 em todo turno.
 *  2. **Teto de resposta baixo num modelo que raciocina.** O raciocínio é
 *     descontado do teto. Uma chamada auxiliar que pede 256 tokens a um modelo
 *     que pensa antes de responder gasta os 256 pensando e devolve texto vazio.
 *  3. **Teto acima do que o modelo entrega.** Pedir 32 mil tokens a um modelo
 *     cujo teto é 16 mil é erro 400.
 *
 * ## `null` é "não sei" — e "não sei" é "não mexa"
 *
 * Sem particularidades (modelo fora do catálogo, linha antiga, provedor
 * personalizado) a chamada sai exatamente como saía. Retirar um parâmetro por
 * falta de informação mudaria o comportamento de um agente que funciona.
 */
import type { Particularidades } from "./particularidades";

/**
 * Do menos ao mais raciocínio, como os fabricantes nomeiam. Nível fora desta
 * lista não entra na conta de "mais próximo" (não sabemos onde ele fica).
 */
export const ORDEM_DOS_ESFORCOS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

/**
 * Tokens a mais que uma chamada com teto pedido pelo chamador ganha quando o
 * modelo vai raciocinar. É teto, não gasto: o modelo só usa o que precisar.
 * 4096 cobre o raciocínio de uma tarefa curta (classificar, resumir, montar um
 * JSON pequeno) no nível médio; o pior caso custa centavos e o caso que ele
 * evita é a resposta vazia.
 */
export const RESERVA_PARA_RACIOCINIO = 4096;

/**
 * O nível de raciocínio a mandar para este modelo, dado o que foi pedido.
 *
 *  - sem particularidades → o pedido, intacto (quem chama decide se manda);
 *  - modelo que não raciocina → `null`: não mande o campo (é erro 400);
 *  - o modelo aceita o pedido → o pedido;
 *  - não aceita → o nível aceito MAIS PRÓXIMO; no empate, o menor. O knob existe
 *    para cortar latência: quem pediu `none` num modelo que não desliga quer o
 *    mínimo que ele aceitar, não o padrão dele.
 */
export function esforcoParaOModelo(pedido: string, p: Particularidades | null): string | null {
  if (p === null) return pedido;
  if (p.reasoning === null) return null;
  const aceitos = p.reasoning.efforts;
  if (aceitos.length === 0 || aceitos.includes(pedido)) return pedido;

  const ordem = ORDEM_DOS_ESFORCOS as readonly string[];
  const alvo = ordem.indexOf(pedido);
  if (alvo === -1) return pedido;

  let melhor: string | null = null;
  let melhorDistancia = Infinity;
  for (const nivel of ordem) {
    if (!aceitos.includes(nivel)) continue;
    const distancia = Math.abs(ordem.indexOf(nivel) - alvo);
    // `<` e não `<=`: a lista é percorrida do menor ao maior, então no empate
    // fica o primeiro que apareceu — o menor.
    if (distancia < melhorDistancia) {
      melhor = nivel;
      melhorDistancia = distancia;
    }
  }
  // Nenhum nível aceito tem lugar na ordem que conhecemos: não dá para escolher.
  return melhor ?? pedido;
}

/**
 * Esta chamada vai gastar tokens raciocinando?
 *
 * `esforcoInjetado` é o nível que a própria chamada manda (o knob), quando
 * manda. Sem ele vale o padrão do modelo; padrão desconhecido conta como "vai":
 * reservar tokens que não serão usados não custa nada, e não reservar devolve
 * resposta vazia.
 */
export function vaiRaciocinar(
  p: Particularidades | null,
  esforcoInjetado: string | null = null,
): boolean {
  if (p === null || p.reasoning === null) return false;
  if (p.reasoning.mandatory) return true;
  return (esforcoInjetado ?? p.reasoning.default) !== "none";
}

/** O que foi mudado, para quem registra saber dizer. */
export type MudancaDaChamada =
  /** `temperature`/`topP`/`topK` não foram enviados: o modelo recusa ou ignora. */
  | "amostragem_retirada"
  /** O teto pedido pelo chamador ganhou a reserva de raciocínio. */
  | "reserva_para_raciocinio"
  /** O teto foi reduzido ao máximo que o modelo entrega. */
  | "teto_limitado_ao_modelo";

export interface ChamadaAjustada {
  temperature: number | undefined;
  topP: number | undefined;
  topK: number | undefined;
  maxOutputTokens: number | undefined;
  mudancas: MudancaDaChamada[];
}

/**
 * Os parâmetros que a chamada pode mandar a este modelo.
 *
 * O teto segue a regra de sempre — o do chamador nunca passa do da organização
 * — com dois acréscimos: a reserva de raciocínio (só sobre teto pedido pelo
 * CHAMADOR; o limite que a organização escolheu nunca é aumentado) e o máximo
 * do próprio modelo.
 */
export function ajustarChamada(args: {
  particularidades: Particularidades | null;
  temperature?: number | null | undefined;
  topP?: number | undefined;
  topK?: number | undefined;
  /** `settings.llm.params.maxOutputTokens` — limite que a organização escolheu. */
  tetoDaOrganizacao?: number | undefined;
  /** Teto pedido por quem chama (chamada auxiliar: classificar, resumir…). */
  tetoDoChamador?: number | undefined;
  /** Nível de raciocínio que esta chamada injeta, quando injeta. */
  esforcoInjetado?: string | null | undefined;
}): ChamadaAjustada {
  const p = args.particularidades;
  const mudancas: MudancaDaChamada[] = [];

  let temperature = args.temperature ?? undefined;
  let topP = args.topP;
  let topK = args.topK;
  const semAmostragem = p?.sampling === "rejected" || p?.sampling === "ignored";
  if (semAmostragem && (temperature !== undefined || topP !== undefined || topK !== undefined)) {
    temperature = undefined;
    topP = undefined;
    topK = undefined;
    mudancas.push("amostragem_retirada");
  }

  const daOrganizacao = args.tetoDaOrganizacao;
  const doChamador = args.tetoDoChamador;
  let teto =
    doChamador === undefined ? daOrganizacao : Math.min(daOrganizacao ?? Infinity, doChamador);

  if (doChamador !== undefined && vaiRaciocinar(p, args.esforcoInjetado ?? null)) {
    const comReserva = Math.min(daOrganizacao ?? Infinity, doChamador + RESERVA_PARA_RACIOCINIO);
    if (teto !== undefined && comReserva > teto) {
      teto = comReserva;
      mudancas.push("reserva_para_raciocinio");
    }
  }

  const maximoDoModelo = p?.max_output_tokens ?? null;
  if (teto !== undefined && maximoDoModelo !== null && teto > maximoDoModelo) {
    teto = maximoDoModelo;
    mudancas.push("teto_limitado_ao_modelo");
  }

  return { temperature, topP, topK, maxOutputTokens: teto, mudancas };
}
