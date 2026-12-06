/**
 * A REGRA da sincronização do catálogo. Sem HTTP, sem Supabase — só a decisão.
 *
 * O que ela decide: dada a lista que veio da origem e a lista que está no
 * banco, o que INSERIR, o que ATUALIZAR e o que marcar como OBSOLETO.
 *
 * ## As três garantias que essa decisão precisa dar
 *
 * **Não pisar no que é de outro dono.** `ai_models` mistura linhas semeadas por
 * migration (`source = 'manual'`) com as sincronizadas. Um sincronizador que
 * varresse a tabela inteira apagaria a curadoria que veio nas migrations — e o
 * operador perderia os defaults recomendados sem nunca saber por quê. Por isso
 * toda decisão é escopada a `source = <a fonte desta execução>`.
 *
 * **Sumir da origem é depreciar, nunca apagar.** A linha continua referenciada
 * pelo histórico de custo; um DELETE faria o relatório do mês passado perder o
 * preço com que a conta foi somada. `deprecated_at` some da tela e preserva a
 * contabilidade.
 *
 * **Voltar à origem é ressuscitar.** Modelo depreciado que reaparece precisa
 * voltar a ser oferecido — sem isso, uma indisponibilidade momentânea da origem
 * enterraria permanentemente metade do catálogo, e o operador veria a lista
 * encolher sozinha sem explicação.
 *
 * ## O que mudou em 06/12/2026: a curadoria passou a ser MANTIDA
 *
 * A primeira garantia foi escrita quando a curadoria das migrations era a única
 * fonte dos modelos de OpenAI, Google, Anthropic e DeepSeek. Ela protegia a
 * lista — e a congelava: preço errado por meses, modelo desligado ainda
 * oferecido, modelo novo ausente. As fontes dos fabricantes
 * (`lib/ai/catalogo/fabricantes.ts`) ligam três opções que a fonte da
 * OpenRouter não usa:
 *
 *  - **`adotaCuradoria`** — a linha `source = 'manual'` que a origem conhece
 *    passa a ser desta fonte: recebe preço, capacidades e aposentadoria em dia.
 *    Outra origem AUTOMÁTICA continua intocável (`preservados`).
 *  - **`preservaTextos`** — nome e descrição da linha que já existe ficam como
 *    estão. A curadoria escreveu em português; a origem escreve em inglês.
 *  - **`carenciaMs`** — sumir da origem não aposenta na hora. A linha recebe
 *    `missing_since` e só é aposentada se continuar ausente depois da carência.
 *    Com a lista do fabricante saindo de DUAS consultas, uma indisponibilidade
 *    de um dia não pode esconder do seletor um modelo que funciona.
 *
 * E uma regra nova que vale sempre: **data de aposentadoria vencida aposenta
 * já**, sem carência — é o fabricante dizendo o dia, não a origem oscilando.
 *
 * ## Por que uma função pura e não um `upsert` direto
 *
 * O `upsert` sabe gravar, não sabe decidir. As três garantias acima são regra
 * de negócio, e regra que vive dentro de uma query só é exercitável com um
 * banco de pé — que é como se chega a "testo depois".
 */
import type { LinhaDeCatalogo } from "./openrouter";

/** O que o banco já tem que esta fonte pode tocar: as linhas dela e, se adota, as curadas. */
export interface ModeloExistente {
  model_id: string;
  deprecated_at: string | null;
  /** Ausente = "é desta fonte" (o contrato de antes da adoção existir). */
  source?: string;
  /** Desde quando a origem não traz esta linha; `null` enquanto ela vem. */
  missing_since?: string | null;
  /** A data de saída que a origem informou numa rodada anterior, gravada na linha. */
  retires_at?: string | null;
  display_name?: string;
  description?: string | null;
}

/** Uma linha da origem; `entraSozinho: false` só atualiza linha que já existe. */
export type LinhaDaOrigem = LinhaDeCatalogo & { entraSozinho?: boolean };

/** A origem das linhas semeadas por migration — a única que uma fonte pode adotar. */
export const FONTE_DA_CURADORIA = "manual";

const UM_DIA_MS = 24 * 60 * 60 * 1000;

export interface OpcoesDoPlano {
  /** O relógio da rodada — injetado para a carência ser testável. */
  agora?: Date;
  /** Quanto tempo ausente antes de aposentar. `0` (padrão): aposenta na hora. */
  carenciaMs?: number;
  adotaCuradoria?: boolean;
  preservaTextos?: boolean;
  /** Ids que a origem não conseguiu conferir nesta rodada: nem presentes, nem ausentes. */
  semConfirmacao?: ReadonlySet<string>;
}

export interface PlanoDeSincronizacao {
  /** Entram ou são atualizados (upsert por `(provider, model_id)`). */
  paraGravar: LinhaDeCatalogo[];
  /** Estavam ativos e saem agora → recebem `deprecated_at`. */
  paraDepreciar: string[];
  /** Estavam depreciados e voltaram → `deprecated_at = null`. */
  paraRessuscitar: string[];
  /**
   * Vieram da origem, mas o mesmo `(provider, model_id)` já existe com OUTRA
   * origem automática. Ficam como estão: o upsert por `(provider, model_id)`
   * trocaria o dono da linha.
   */
  preservados: string[];
  /** Linhas da curadoria que passaram a ser desta fonte nesta rodada. */
  adotados: string[];
  /** Sumiram da origem agora: recebem `missing_since` e entram na carência. */
  paraMarcarAusencia: string[];
  /** Já estavam ausentes e ainda dentro da carência — nada muda. */
  emCarencia: string[];
}

/**
 * Quando a origem devolve MENOS que esta fração do que já conhecíamos, a
 * execução é abortada em vez de depreciar em massa.
 *
 * Não é paranoia: a origem já respondeu lista parcial durante incidente, e o
 * desfecho de acreditar nela seria o operador abrindo o painel e encontrando o
 * catálogo vazio, sem nada na tela explicando que foi um soluço de rede de
 * cinco minutos. Recusar a rodada custa um catálogo desatualizado até a próxima
 * — recuperável e silencioso; aceitar custa a confiança na tela.
 */
export const PISO_DE_SANIDADE = 0.5;

export class CatalogoSuspeitoError extends Error {
  constructor(
    readonly recebidos: number,
    readonly conhecidos: number,
  ) {
    super(
      `origem devolveu ${recebidos} modelos contra ${conhecidos} já conhecidos — ` +
        `abaixo do piso de ${Math.round(PISO_DE_SANIDADE * 100)}%; rodada abortada para não depreciar o catálogo em massa`,
    );
    this.name = "CatalogoSuspeitoError";
  }
}

export function planejarSincronizacao(
  daOrigem: readonly LinhaDaOrigem[],
  noBanco: readonly ModeloExistente[],
  /**
   * Ids que já existem, no MESMO provedor, com outra origem que esta fonte não
   * pode tocar. Sem `adotaCuradoria` isso inclui a curadoria das migrations;
   * com ela, só outra fonte automática.
   */
  idsDeOutraOrigem: ReadonlySet<string> = new Set(),
  opcoes: OpcoesDoPlano = {},
): PlanoDeSincronizacao {
  const agora = opcoes.agora ?? new Date();
  const carenciaMs = opcoes.carenciaMs ?? 0;
  const semConfirmacao = opcoes.semConfirmacao ?? new Set<string>();

  const ehCurada = (m: ModeloExistente) => m.source === FONTE_DA_CURADORIA;
  // Linha curada só entra na conta quando a fonte a adota; sem isso ela é de
  // outro dono, e quem chama a manda em `idsDeOutraOrigem`.
  const proprias = noBanco.filter((m) => !ehCurada(m));
  const curadas = opcoes.adotaCuradoria ? noBanco.filter(ehCurada) : [];
  const existentes = new Map([...proprias, ...curadas].map((m) => [m.model_id, m]));

  const ativosConhecidos = proprias.filter((m) => m.deprecated_at === null).length;

  // O piso só se aplica quando JÁ havia catálogo — a primeira execução parte de
  // zero e qualquer quantidade é progresso.
  if (ativosConhecidos > 0 && daOrigem.length < ativosConhecidos * PISO_DE_SANIDADE) {
    throw new CatalogoSuspeitoError(daOrigem.length, ativosConhecidos);
  }

  // Data de saída vencida: o fabricante disse o dia. A linha deixa de contar
  // como presente, mesmo que a origem ainda a liste. O corte é o FIM do dia
  // anunciado (a origem define a data como "depois da qual o modelo pode sair"):
  // aposentar no começo dele tiraria do seletor um modelo que ainda atende.
  const passou = (data: string | null | undefined) => {
    if (!data) return false;
    const t = new Date(data).getTime();
    return !Number.isNaN(t) && t + UM_DIA_MS <= agora.getTime();
  };
  const vencida = (l: LinhaDaOrigem) => passou(l.retires_at);
  const vivas = daOrigem.filter((l) => !vencida(l));
  const idsVivos = new Set(vivas.map((l) => l.model_id));
  const idsVencidos = new Set(daOrigem.filter(vencida).map((l) => l.model_id));

  const preservados: string[] = [];
  const adotados: string[] = [];
  const paraGravar: LinhaDeCatalogo[] = [];
  for (const l of vivas) {
    if (idsDeOutraOrigem.has(l.model_id)) {
      preservados.push(l.model_id);
      continue;
    }
    const existente = existentes.get(l.model_id);
    if (existente === undefined && l.entraSozinho === false) continue;
    if (existente !== undefined && ehCurada(existente)) adotados.push(l.model_id);

    const { entraSozinho: _so, ...linha } = l;
    paraGravar.push(
      existente !== undefined && opcoes.preservaTextos && existente.display_name !== undefined
        ? {
            ...linha,
            display_name: existente.display_name,
            description: existente.description ?? null,
          }
        : linha,
    );
  }
  const idsGravados = new Set(paraGravar.map((l) => l.model_id));

  const paraDepreciar: string[] = [];
  const paraMarcarAusencia: string[] = [];
  const emCarencia: string[] = [];
  for (const m of proprias) {
    if (m.deprecated_at !== null || idsVivos.has(m.model_id)) continue;
    // A data gravada na própria linha vale mesmo depois de a origem parar de
    // listar o modelo — que é o desfecho comum de uma data de saída. Sem isto
    // ele entraria na carência e ficaria mais uma semana no seletor, já desligado.
    if (idsVencidos.has(m.model_id) || passou(m.retires_at) || carenciaMs <= 0) {
      paraDepreciar.push(m.model_id);
      continue;
    }
    // Sem resposta da origem sobre este id: não é ausência, é silêncio.
    if (semConfirmacao.has(m.model_id)) continue;
    const desde = m.missing_since ? new Date(m.missing_since).getTime() : null;
    if (desde === null || Number.isNaN(desde)) paraMarcarAusencia.push(m.model_id);
    else if (agora.getTime() - desde >= carenciaMs) paraDepreciar.push(m.model_id);
    else emCarencia.push(m.model_id);
  }

  // A linha curada não é aposentada por SUMIR da origem (a origem nunca
  // prometeu conhecê-la), mas data de saída vencida é o fabricante falando — e
  // vale para ela também.
  for (const m of curadas) {
    if (m.deprecated_at === null && idsVencidos.has(m.model_id)) paraDepreciar.push(m.model_id);
  }

  // Ressuscita só o que de fato vai ser gravado: uma linha "só atualiza" que
  // não existe não ressuscita nada.
  const paraRessuscitar = [...proprias, ...curadas]
    .filter((m) => m.deprecated_at !== null && idsGravados.has(m.model_id))
    .map((m) => m.model_id);

  return {
    paraGravar,
    paraDepreciar,
    paraRessuscitar,
    preservados,
    adotados,
    paraMarcarAusencia,
    emCarencia,
  };
}
