/**
 * O MODELO ESTÁ SAINDO DO AR?
 *
 * O catálogo (`ai_models`) sabe duas coisas sobre a saída de um modelo, e as
 * duas vêm da sincronização diária (`lib/ai/catalogo/sincronizar.ts`):
 *
 *  - `retires_at`    — a data que o provedor anunciou para desligá-lo;
 *  - `deprecated_at` — ele já saiu da lista: ou a data passou, ou o provedor
 *                      deixou de listá-lo por mais tempo que a carência.
 *
 * Até a entrega 4 da issue #385 ninguém LIA isso a favor de quem usa o modelo:
 * o seletor simplesmente deixava de oferecê-lo, e o agente publicado nele
 * seguia chamando um identificador que o provedor ia recusar — a descoberta era
 * o cliente sem resposta. Esta é a regra única das três superfícies que agora
 * avisam: a Central (cron `modelo-saindo-do-ar`), o seletor de modelo do agente
 * e a tela de Provedores de IA.
 *
 * Função pura, sem banco e sem relógio próprio: quem chama passa o `agora`.
 *
 * ═══ O QUE ELA NÃO AFIRMA ═══
 *
 * Modelo que não está no catálogo (`linha` ausente) devolve `em_dia`. Não é
 * "está tudo bem", é "não sei": provedor personalizado, identificador digitado
 * à mão e catálogo ainda não baixado caem aqui, e avisar no escuro ensinaria a
 * equipe a ignorar o aviso. E `fora_da_lista` não quer dizer "parou de
 * responder": quem saiu por ausência pode ainda ser atendido pelo provedor por
 * um tempo. Por isso o texto diz "saiu da lista", nunca "parou".
 */
import { tagDeIdioma } from "@/lib/i18n/datas";
import type { Idioma } from "@/lib/i18n/idiomas";

/** Com quantos dias de antecedência a Central passa a avisar da data de saída. */
export const DIAS_DE_ANTECEDENCIA_DO_AVISO = 30;

const DIA_EM_MS = 86_400_000;

/** O que se lê de uma linha de `ai_models` para decidir. */
export interface DatasDeSaida {
  deprecated_at: string | null;
  retires_at?: string | null;
}

export type SaidaDoModelo =
  | { situacao: "em_dia" }
  /** O provedor anunciou a data e ela ainda não chegou. `dias` arredonda para cima. */
  | { situacao: "com_data"; saiEm: string; dias: number }
  /**
   * Já saiu da lista. `porData` separa o certo do provável: `true` é a data
   * anunciada que venceu; `false` é ausência prolongada na lista do provedor.
   */
  | { situacao: "fora_da_lista"; porData: boolean };

const EM_DIA: SaidaDoModelo = { situacao: "em_dia" };

function instante(iso: string | null | undefined): number | null {
  if (typeof iso !== "string" || iso === "") return null;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function saidaDoModelo(
  linha: DatasDeSaida | null | undefined,
  agora: Date = new Date(),
): SaidaDoModelo {
  if (!linha) return EM_DIA;
  const sai = instante(linha.retires_at);
  const venceu = sai !== null && sai <= agora.getTime();
  // Data vencida vale como saída mesmo antes de a sincronização marcar a linha:
  // entre a meia-noite da data e a rodada seguinte o modelo já pode ter caído.
  if (linha.deprecated_at !== null || venceu) return { situacao: "fora_da_lista", porData: venceu };
  if (sai === null) return EM_DIA;
  return {
    situacao: "com_data",
    saiEm: linha.retires_at as string,
    dias: Math.ceil((sai - agora.getTime()) / DIA_EM_MS),
  };
}

/**
 * A Central avisa quando já saiu ou quando falta pouco. Data distante NÃO abre
 * aviso — um item aberto por seis meses é ruído —, mas aparece no seletor, que
 * é onde a pessoa está escolhendo.
 */
export function pedeAvisoNaCentral(saida: SaidaDoModelo): boolean {
  if (saida.situacao === "fora_da_lista") return true;
  return saida.situacao === "com_data" && saida.dias <= DIAS_DE_ANTECEDENCIA_DO_AVISO;
}

/**
 * A data por extenso, no idioma de quem lê ("14 de janeiro de 2027").
 *
 * Por extenso de propósito: `11/12/2026` é 11 de dezembro para um brasileiro e
 * 12 de novembro para um americano, e errar o mês de um desligamento é o tipo
 * de engano que este aviso existe para evitar. Em UTC, que é como o provedor
 * publica a data — o dia não muda conforme o fuso de quem abre a tela.
 */
export function dataDaSaida(iso: string, idioma: Idioma): string {
  return dataDaSaidaPelaEtiqueta(iso, tagDeIdioma(idioma));
}

/** A mesma data, para quem já tem a etiqueta BCP-47 na mão (`useTagDeIdioma` na tela). */
export function dataDaSaidaPelaEtiqueta(iso: string, etiqueta: string): string {
  const ms = instante(iso);
  if (ms === null) return iso;
  return new Intl.DateTimeFormat(etiqueta, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(ms));
}

/**
 * O identificador como o catálogo o guarda.
 *
 * O modelo padrão da organização pode estar gravado com o prefixo do provedor
 * (`openai/gpt-5`); o catálogo guarda só `gpt-5`. Mesma regra de
 * `modeloDoProvedor` em `lib/ai/gateway-binding.ts`: num roteador o prefixo FAZ
 * parte do identificador e fica.
 */
export function idNoCatalogo(provider: string, modelo: string): string {
  return provider !== "openrouter" && modelo.startsWith(`${provider}/`)
    ? modelo.slice(provider.length + 1)
    : modelo;
}
