/**
 * GET/POST /api/v1/cron/sync-model-catalog — o catálogo que se atualiza sozinho.
 *
 * A OpenRouter publica ~400 modelos de ~58 fabricantes e a lista muda sozinha.
 * Até aqui, `ai_models` era semeada por migration: a cada modelo novo do
 * mercado, o self-hoster precisava esperar uma release do ZapSales para
 * poder escolhê-lo — e o preço da tabela envelhecia junto, o que não é
 * cosmético: é o número que faz o teto de orçamento da organização disparar na
 * hora certa, ou não disparar.
 *
 * Este cron busca o catálogo público (sem chave — o endpoint de modelos da
 * OpenRouter é aberto), traduz e concilia. A regra da conciliação vive em
 * `lib/ai/catalogo/sincronizar.ts`; aqui é só borda e I/O.
 *
 * Do MESMO download saem cinco fontes:
 *  - `openrouter` — o catálogo inteiro, em `provider = 'openrouter'`;
 *  - uma por fabricante (`FABRICANTES`, em `lib/ai/catalogo/fabricantes.ts`):
 *    Anthropic, OpenAI, Google e DeepSeek, cada uma no seu `provider`, com o id
 *    da API do fabricante. É o que faz o seletor de quem usa a chave do próprio
 *    fabricante receber modelo novo, preço em dia e aposentadoria sem release.
 *
 * E de um SEGUNDO download, a sexta: `requesty`, a lista que a própria Requesty
 * publica (`lib/ai/catalogo/requesty.ts`). As duas origens são independentes —
 * a Requesty fora do ar não impede a OpenRouter de sincronizar, nem o contrário.
 *
 * As fontes dos fabricantes fazem uma SEGUNDA consulta, por modelo
 * (`/models/{id}/endpoints`): a lista geral diz que o modelo existe em algum
 * hospedeiro; só essa diz se o próprio fabricante ainda o serve, a que preço e
 * com que parâmetros. Consulta que não responde não aposenta ninguém — a linha
 * fica como está até a rodada seguinte.
 *
 * Por fim, o padrão de cada provedor é conferido (`fn_reparar_padrao_do_catalogo`):
 * se o modelo padrão foi aposentado, o padrão passa ao mais novo da mesma
 * família. Só nesse caso — escolher o padrão continua sendo decisão de gente.
 *
 * O que ele deliberadamente NÃO faz:
 *
 *  - **não apaga nada.** Modelo que sai da origem recebe `deprecated_at`. A
 *    linha continua referenciada pelo histórico de custo, e apagá-la faria o
 *    relatório do mês passado perder o preço com que a conta foi somada.
 *  - **não toca em linha de outra origem automática**, e nunca muda o nome, a
 *    descrição ou o padrão que a curadoria das migrations escreveu. O que as
 *    fontes dos fabricantes assumem das linhas curadas são os FATOS — preço,
 *    capacidades, data de saída.
 *  - **não troca o modelo de nenhum agente.** Aposentar uma linha a tira do
 *    seletor; quem já a usa segue usando. Quem avisa o dono desse agente é
 *    outra rodada, `modelo-saindo-do-ar`, vinte minutos depois desta — separada
 *    para o aviso sair mesmo no dia em que a lista do provedor não respondeu.
 *  - **não aceita resposta suspeita.** Origem devolvendo menos da metade do que
 *    já conhecíamos aborta a rodada — ver o piso de sanidade. Catálogo
 *    desatualizado é recuperável; catálogo esvaziado por um soluço de rede
 *    custa a confiança na tela.
 *
 * Auth: mesmo contrato dos demais crons (Bearer `INTERNAL_CRON_SECRET` |
 * `INTERNAL_SECRET`, fail-closed).
 *
 * NOTA DE DEPLOY: o agendamento vive no serviço `scheduler` do
 * `docker-compose.prod.yml`, como os outros crons — não há `vercel.json` neste
 * repo. Cadência diária basta: modelo novo que demora um dia para aparecer no
 * seletor não quebra ninguém.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autorizaCron } from "@/lib/auth/cron-auth";
import { fail, ok } from "@/lib/api/wrappers";
import {
  FABRICANTES,
  candidatosDoFabricante,
  derivarDoFabricante,
  type RegraDoFabricante,
} from "@/lib/ai/catalogo/fabricantes";
import {
  FONTE_OPENROUTER,
  traduzirCatalogo,
  type EndpointDaOpenRouter,
  type ModeloDaOpenRouter,
} from "@/lib/ai/catalogo/openrouter";
import {
  FONTE_REQUESTY,
  traduzirCatalogoDaRequesty,
  type ModeloDaRequesty,
} from "@/lib/ai/catalogo/requesty";
import {
  CatalogoSuspeitoError,
  FONTE_DA_CURADORIA,
  PISO_DE_SANIDADE,
  planejarSincronizacao,
  type LinhaDaOrigem,
  type ModeloExistente,
  type OpcoesDoPlano,
} from "@/lib/ai/catalogo/sincronizar";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { lerEmPaginas } from "@/lib/supabase/ler-em-paginas";
import { guardaDeLicenca } from "@/lib/licenca/recusa";

export const dynamic = "force-dynamic";

const ENDPOINT_DO_CATALOGO = "https://openrouter.ai/api/v1/models";
/** A lista pública da Requesty: aberta, sem chave, 1,2 MB em 07/12/2026. */
const ENDPOINT_DA_REQUESTY = "https://router.requesty.ai/v1/models";
const TIMEOUT_MS = 20_000;
/** Cada conferência de `/endpoints` é pequena; quinze segundos já é a origem com problema. */
const TIMEOUT_DA_CONFERENCIA_MS = 15_000;
const CONFERENCIAS_EM_PARALELO = 6;
/**
 * O teto de TODAS as conferências da rodada, dos quatro fabricantes juntos. O
 * agendador corta a requisição em 180 s (`docker/scheduler/entrypoint.sh`); o
 * que não couber em 90 s fica "sem confirmação" e é conferido amanhã, em vez de
 * derrubar a rodada inteira. O prazo nasce UMA vez, em `conferenciasComPrazo`.
 */
const TETO_DAS_CONFERENCIAS_MS = 90_000;
/**
 * Quanto tempo um modelo de fabricante pode ficar fora da origem antes de sair
 * do seletor. Uma semana cobre indisponibilidade e reorganização da lista
 * pública; quem tem data de saída anunciada não espera a carência.
 */
export const CARENCIA_DO_FABRICANTE_MS = 7 * 24 * 60 * 60 * 1000;
/** Ids por `in(...)`: a lista vai na URL, e URL tem limite. */
const LOTE_DE_IDS = 100;

type Admin = ReturnType<typeof createAdminClient>;

export interface ResultadoDaSincronizacao {
  fonte: string;
  recebidos: number;
  gravados: number;
  depreciados: number;
  ressuscitados: number;
  /** Vieram da origem, mas a linha é de outra fonte automática — ficaram como estavam. */
  preservados: number;
  /** Linhas da curadoria das migrations que passaram a ser mantidas por esta fonte. */
  adotados?: number;
  /** Fora da origem, dentro da carência: seguem no seletor por enquanto. */
  ausentes?: number;
  /** Modelos cuja conferência não respondeu: ficaram como estavam. */
  semConfirmacao?: number;
  /** A rodada desta fonte foi recusada pelo piso de sanidade. */
  recusado?: true;
  /** A origem desta fonte não respondeu (ou a gravação falhou): nada mudou nela. */
  falhou?: true;
  motivo?: string;
}

export interface PadraoMovido {
  provider: string;
  de: string;
  para: string;
}

export interface ResultadoDoCatalogo {
  fontes: ResultadoDaSincronizacao[];
  /** Provedores cujo padrão foi aposentado e passou ao sucessor da mesma família. */
  padroesMovidos: PadraoMovido[];
}

/** Quem serve cada modelo: id da lista pública → `/endpoints`, ou `null` se não respondeu. */
export type BuscarEndpoints = (
  idsDaOpenRouter: readonly string[],
) => Promise<Map<string, EndpointDaOpenRouter[] | null>>;

interface LinhaNoBanco extends ModeloExistente {
  source: string;
}

/**
 * Separado do handler para o teste exercitar a REGRA sem montar request/auth —
 * mesmo padrão de `recover-stuck-messages`.
 */
export async function sincronizarCatalogo(
  admin: Admin,
  buscar: () => Promise<ModeloDaOpenRouter[]>,
  buscarEndpoints: BuscarEndpoints,
  agora: Date = new Date(),
  /** A lista da Requesty. Ausente, a fonte não roda — é como os testes das outras a isolam. */
  buscarRequesty?: () => Promise<ModeloDaRequesty[]>,
): Promise<ResultadoDoCatalogo> {
  const fontes: ResultadoDaSincronizacao[] = [];

  // A Requesty vem ANTES e isolada: uma falha dela vira um resultado
  // (`falhou`), nunca uma exceção — e uma falha da OpenRouter, logo abaixo,
  // continua derrubando a rodada com o mesmo erro de sempre, mas já sem levar a
  // Requesty junto.
  if (buscarRequesty) {
    fontes.push(await isolandoAFonte(() => sincronizarRequesty(admin, buscarRequesty, agora)));
  }

  try {
    const modelos = await buscar();
    fontes.push(
      await recusandoOSuspeito(FONTE_OPENROUTER, () => sincronizarOpenRouter(admin, modelos, agora)),
    );
    for (const regra of FABRICANTES) {
      fontes.push(
        await recusandoOSuspeito(regra.fonte, () =>
          sincronizarFabricante(admin, regra, modelos, buscarEndpoints, agora),
        ),
      );
    }
  } catch (err) {
    // Quem chama recebe o erro, como antes. O que as fontes anteriores fizeram
    // já está gravado, e fica registrado aqui porque o chamador não vai vê-lo.
    for (const r of fontes) registrarFonte(r);
    throw err;
  }

  return { fontes, padroesMovidos: await repararPadroes(admin) };
}

/** Uma linha de log por fonte, no nível que o desfecho pede. */
function registrarFonte(r: ResultadoDaSincronizacao, requestId?: string): void {
  const campos = requestId === undefined ? { ...r } : { ...r, request_id: requestId };
  if (r.falhou) {
    logger.error("[sync-model-catalog] fonte falhou — nada mudou nela", campos);
  } else if (r.recusado) {
    // Não é erro do servidor: a origem respondeu, e nós recusamos. 200 com o
    // motivo, para o agendador não tratar como incidente e ficar retentando
    // contra uma origem que está tendo problema.
    logger.warn("[sync-model-catalog] rodada recusada pelo piso de sanidade", campos);
  } else {
    logger.info("[sync-model-catalog] concluído", campos);
  }
}

/**
 * Uma fonte recusada não derruba as outras: o piso de sanidade é POR fonte,
 * porque cada uma conhece o próprio tamanho.
 */
async function recusandoOSuspeito(
  fonte: string,
  rodar: () => Promise<ResultadoDaSincronizacao>,
): Promise<ResultadoDaSincronizacao> {
  try {
    return await rodar();
  } catch (err) {
    if (!(err instanceof CatalogoSuspeitoError)) throw err;
    return {
      fonte,
      recebidos: err.recebidos,
      gravados: 0,
      depreciados: 0,
      ressuscitados: 0,
      preservados: 0,
      recusado: true,
      motivo: err.message,
    };
  }
}

/**
 * A fonte da Requesty nunca derruba a rodada: a origem dela é outra, e um dia
 * ruim lá não pode custar a atualização de Anthropic, OpenAI, Google e DeepSeek.
 * O piso de sanidade continua sendo "recusado"; qualquer outra falha é
 * "falhou", com o motivo.
 */
async function isolandoAFonte(
  rodar: () => Promise<ResultadoDaSincronizacao>,
): Promise<ResultadoDaSincronizacao> {
  try {
    return await recusandoOSuspeito(FONTE_REQUESTY, rodar);
  } catch (err) {
    return {
      fonte: FONTE_REQUESTY,
      recebidos: 0,
      gravados: 0,
      depreciados: 0,
      ressuscitados: 0,
      preservados: 0,
      falhou: true,
      motivo: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * A lista da própria Requesty, em `provider = 'requesty'`.
 *
 * As cinco linhas da migration 0410 já chegam aqui como desta fonte (a 0575 as
 * entregou): recebem preço e data de saída em dia, mantêm o nome em português,
 * e saem do seletor quando a Requesty deixa de listá-las — aqui a origem É o
 * provedor, e o que ele não lista a chave dele não atende. A carência é a mesma
 * semana dos fabricantes.
 *
 * Linha `manual` que alguém cadastrou à mão (um modelo privado da conta, que a
 * lista pública não traz) continua de quem a cadastrou: é atualizada se a lista
 * a conhecer, e nunca é aposentada por não estar nela.
 */
async function sincronizarRequesty(
  admin: Admin,
  buscar: () => Promise<ModeloDaRequesty[]>,
  agora: Date,
): Promise<ResultadoDaSincronizacao> {
  const modelos = await buscar();
  const noBanco = await lerLinhasDoProvedor(admin, FONTE_REQUESTY);
  const tocaveis = noBanco.filter(
    (l) => l.source === FONTE_REQUESTY || l.source === FONTE_DA_CURADORIA,
  );
  return conciliar(admin, {
    fonte: FONTE_REQUESTY,
    provider: FONTE_REQUESTY,
    daOrigem: traduzirCatalogoDaRequesty(modelos),
    proprias: tocaveis,
    idsDeOutraOrigem: new Set(noBanco.filter((l) => !tocaveis.includes(l)).map((l) => l.model_id)),
    opcoes: {
      agora,
      carenciaMs: CARENCIA_DO_FABRICANTE_MS,
      adotaCuradoria: true,
      preservaTextos: true,
    },
  });
}

/** O catálogo inteiro da OpenRouter, em `provider = 'openrouter'` — sem adoção e sem carência. */
async function sincronizarOpenRouter(
  admin: Admin,
  modelos: readonly ModeloDaOpenRouter[],
  agora: Date,
): Promise<ResultadoDaSincronizacao> {
  const noBanco = await lerLinhasDoProvedor(admin, "openrouter");
  return conciliar(admin, {
    fonte: FONTE_OPENROUTER,
    provider: "openrouter",
    daOrigem: traduzirCatalogo(modelos),
    proprias: noBanco.filter((l) => l.source === FONTE_OPENROUTER),
    // Aqui a curadoria é de outro dono, como sempre foi: nenhuma migration
    // semeia `provider = 'openrouter'`, e se semear a linha é dela.
    idsDeOutraOrigem: new Set(
      noBanco.filter((l) => l.source !== FONTE_OPENROUTER).map((l) => l.model_id),
    ),
    opcoes: { agora },
  });
}

async function sincronizarFabricante(
  admin: Admin,
  regra: RegraDoFabricante,
  modelos: readonly ModeloDaOpenRouter[],
  buscarEndpoints: BuscarEndpoints,
  agora: Date,
): Promise<ResultadoDaSincronizacao> {
  const noBanco = await lerLinhasDoProvedor(admin, regra.provider);
  const tocaveis = noBanco.filter(
    (l) => l.source === regra.fonte || l.source === FONTE_DA_CURADORIA,
  );

  const candidatos = candidatosDoFabricante(
    regra,
    modelos,
    new Set(tocaveis.map((l) => l.model_id)),
  );
  const endpoints = await buscarEndpoints(candidatos.map((c) => c.idDaOpenRouter));
  const { linhas, semConfirmacao } = derivarDoFabricante(regra, candidatos, endpoints);

  // Mais da metade das conferências sem resposta é a origem com problema, não
  // o fabricante aposentando meio catálogo. Mesma régua do piso de sanidade.
  const semResposta = candidatos.filter(
    (c) => (endpoints.get(c.idDaOpenRouter) ?? null) === null,
  ).length;
  if (candidatos.length > 0 && semResposta > candidatos.length * (1 - PISO_DE_SANIDADE)) {
    throw new CatalogoSuspeitoError(candidatos.length - semResposta, candidatos.length);
  }

  const resultado = await conciliar(admin, {
    fonte: regra.fonte,
    provider: regra.provider,
    daOrigem: linhas,
    proprias: tocaveis,
    idsDeOutraOrigem: new Set(noBanco.filter((l) => !tocaveis.includes(l)).map((l) => l.model_id)),
    opcoes: {
      agora,
      carenciaMs: CARENCIA_DO_FABRICANTE_MS,
      adotaCuradoria: true,
      preservaTextos: true,
      semConfirmacao: new Set(semConfirmacao),
    },
  });
  return { ...resultado, semConfirmacao: semConfirmacao.length };
}

/** Planeja e grava UMA fonte. Tudo que escreve em `ai_models` passa por aqui. */
async function conciliar(
  admin: Admin,
  args: {
    fonte: string;
    provider: string;
    daOrigem: readonly LinhaDaOrigem[];
    proprias: readonly ModeloExistente[];
    idsDeOutraOrigem: ReadonlySet<string>;
    opcoes: OpcoesDoPlano & { agora: Date };
  },
): Promise<ResultadoDaSincronizacao> {
  const plano = planejarSincronizacao(
    args.daOrigem,
    args.proprias,
    args.idsDeOutraOrigem,
    args.opcoes,
  );
  const agora = args.opcoes.agora.toISOString();
  // De quem são as linhas que esta fonte pode marcar ou aposentar. A curadoria
  // entra só para quem a adota — e ali o único caso é data de saída vencida.
  const donos = args.opcoes.adotaCuradoria ? [args.fonte, FONTE_DA_CURADORIA] : [args.fonte];

  if (plano.paraGravar.length > 0) {
    const { error } = await admin.from("ai_models").upsert(
      // `missing_since: null` — quem veio da origem deixa de estar ausente.
      plano.paraGravar.map((l) => ({
        ...l,
        synced_at: agora,
        deprecated_at: null,
        missing_since: null,
      })),
      { onConflict: "provider,model_id" },
    );
    if (error) throw new Error(`catalogo_upsert_falhou: ${error.message}`);
  }

  for (const ids of emLotes(plano.paraMarcarAusencia)) {
    const { error } = await admin
      .from("ai_models")
      .update({ missing_since: agora })
      .eq("provider", args.provider)
      .in("source", donos)
      .in("model_id", ids);
    if (error) throw new Error(`catalogo_ausencia_falhou: ${error.message}`);
  }

  for (const ids of emLotes(plano.paraDepreciar)) {
    const { error } = await admin
      .from("ai_models")
      .update({ deprecated_at: agora })
      .eq("provider", args.provider)
      .in("source", donos)
      .in("model_id", ids);
    if (error) throw new Error(`catalogo_depreciacao_falhou: ${error.message}`);
  }

  // Ressuscitar é feito pelo upsert acima (`deprecated_at: null`); o número é
  // reportado para o log distinguir "voltou" de "entrou agora" — sem isso, um
  // catálogo que oscila pareceria estável.
  return {
    fonte: args.fonte,
    recebidos: args.daOrigem.length,
    gravados: plano.paraGravar.length,
    depreciados: plano.paraDepreciar.length,
    ressuscitados: plano.paraRessuscitar.length,
    preservados: plano.preservados.length,
    adotados: plano.adotados.length,
    ausentes: plano.paraMarcarAusencia.length + plano.emCarencia.length,
  };
}

function emLotes(ids: readonly string[]): string[][] {
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += LOTE_DE_IDS) lotes.push(ids.slice(i, i + LOTE_DE_IDS));
  return lotes;
}

/**
 * Todas as linhas de um provedor, em páginas.
 *
 * Sem paginar, a leitura para em 1000 linhas e não avisa — e o efeito aqui é
 * mudo: a linha que ficou de fora da leitura nunca é vista como "sumiu da
 * origem", então nunca é aposentada. O catálogo da OpenRouter tinha 588 linhas
 * em 06/12/2026 e o da Requesty nasce com mais de 750.
 */
async function lerLinhasDoProvedor(admin: Admin, provider: string): Promise<LinhaNoBanco[]> {
  const { data, error } = await lerEmPaginas<LinhaNoBanco>((de, ate) =>
    admin
      .from("ai_models")
      .select(
        "model_id, source, deprecated_at, missing_since, retires_at, display_name, description",
        { count: "exact" },
      )
      .eq("provider", provider)
      .order("model_id", { ascending: true })
      .range(de, ate),
  );
  if (error) throw new Error(`catalogo_leitura_falhou: ${error.message}`);
  return data;
}

/**
 * Padrão aposentado passa ao mais novo da mesma família. A regra mora no banco
 * (`fn_reparar_padrao_do_catalogo`) porque a atualização do sistema reaplica o
 * `baseline.sql`, que regrava os padrões das migrations antigas — e a mesma
 * função é chamada no fim dele. Uma regra, dois chamadores.
 *
 * Falha aqui não desfaz a sincronização que já aconteceu: registra e segue.
 */
async function repararPadroes(admin: Admin): Promise<PadraoMovido[]> {
  const { data, error } = await admin.rpc("fn_reparar_padrao_do_catalogo");
  if (error) {
    logger.error("[sync-model-catalog] conferência do padrão falhou", { error: error.message });
    return [];
  }
  const trocas = (data ?? []) as Array<{
    provider: string;
    previous_model: string;
    new_model: string;
  }>;
  return trocas.map((l) => ({ provider: l.provider, de: l.previous_model, para: l.new_model }));
}

async function buscarDaOpenRouter(): Promise<ModeloDaOpenRouter[]> {
  const res = await fetch(ENDPOINT_DO_CATALOGO, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`catalogo_origem_status_${res.status}`);
  const json = (await res.json()) as { data?: ModeloDaOpenRouter[] };
  if (!Array.isArray(json.data)) {
    throw new Error("catalogo_origem_shape_inesperado — a resposta não trouxe `data` como lista");
  }
  return json.data;
}

async function buscarDaRequesty(): Promise<ModeloDaRequesty[]> {
  const res = await fetch(ENDPOINT_DA_REQUESTY, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`catalogo_requesty_status_${res.status}`);
  const json = (await res.json()) as { data?: ModeloDaRequesty[] };
  if (!Array.isArray(json.data)) {
    throw new Error("catalogo_requesty_shape_inesperado — a resposta não trouxe `data` como lista");
  }
  return json.data;
}

/**
 * Confere quem serve cada modelo, poucos por vez e com teto de tempo.
 *
 * Nunca lança: uma conferência que falha vira `null` ("não sei"), e quem decide
 * o que fazer com o não-saber é a sincronização — que não aposenta ninguém por
 * silêncio.
 */
export function conferenciasComPrazo(tetoMs: number = TETO_DAS_CONFERENCIAS_MS): BuscarEndpoints {
  const prazo = Date.now() + tetoMs;
  return (ids) => buscarEndpointsDaOpenRouter(ids, prazo);
}

async function buscarEndpointsDaOpenRouter(
  ids: readonly string[],
  prazo: number,
): Promise<Map<string, EndpointDaOpenRouter[] | null>> {
  const respostas = new Map<string, EndpointDaOpenRouter[] | null>();
  const fila = [...new Set(ids)];

  const trabalhador = async (): Promise<void> => {
    for (;;) {
      const id = fila.shift();
      if (id === undefined) return;
      const resta = prazo - Date.now();
      respostas.set(
        id,
        resta <= 0 ? null : await umEndpoint(id, Math.min(TIMEOUT_DA_CONFERENCIA_MS, resta)),
      );
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONFERENCIAS_EM_PARALELO, fila.length) }, () => trabalhador()),
  );
  return respostas;
}

async function umEndpoint(id: string, timeoutMs: number): Promise<EndpointDaOpenRouter[] | null> {
  try {
    // O id vem da própria lista da origem; cada pedaço é codificado para que
    // nenhum caractere dele consiga mudar o caminho da requisição.
    const caminho = id.split("/").map(encodeURIComponent).join("/");
    const res = await fetch(`${ENDPOINT_DO_CATALOGO}/${caminho}/endpoints`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { endpoints?: unknown } };
    const endpoints = json.data?.endpoints;
    return Array.isArray(endpoints) ? (endpoints as EndpointDaOpenRouter[]) : null;
  } catch {
    return null;
  }
}

// Esta rota aceitava SÓ o primeiro segredo definido (`INTERNAL_CRON_SECRET ||
// INTERNAL_SECRET`), e era a única das rotas de cron a fazer isso. O efeito era
// 401 em toda instalação do kit: o `install.sh` gera os DOIS segredos com valores
// diferentes e o `crond` do serviço `scheduler` manda `Bearer $INTERNAL_SECRET`
// (`docker/scheduler/entrypoint.sh`), que não era o esperado aqui. O `curl` do
// crontab descarta a saída, então o 401 diário não aparecia em lugar nenhum.
// Agora usa o mesmo portão das outras: `lib/auth/cron-auth.ts`, que confere o
// Bearer (ou `x-cron-secret`) contra os dois segredos e falha fechado sem nenhum.
// A cerca contra o padrão voltar é `tests/unit/cron-aceita-os-dois-segredos.test.ts`.

async function handler(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("unauthorized", "cron secret ausente ou inválido", 401, { requestId });
  }
  // PORTA DA LICENÇA (cron): bloqueada/vencida em modo `valendo` → 503; o agendador tenta de novo.
  const bloqueioDeLicenca = await guardaDeLicenca("cron");
  if (bloqueioDeLicenca) return bloqueioDeLicenca;
  try {
    const resultado = await sincronizarCatalogo(
      createAdminClient(),
      buscarDaOpenRouter,
      conferenciasComPrazo(),
      new Date(),
      buscarDaRequesty,
    );
    for (const r of resultado.fontes) registrarFonte(r, requestId);
    for (const p of resultado.padroesMovidos) {
      logger.warn("[sync-model-catalog] padrão aposentado passou ao sucessor", {
        ...p,
        request_id: requestId,
      });
    }
    return ok(resultado, { requestId });
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    logger.error("[sync-model-catalog] falhou", { error: detalhe, request_id: requestId });
    return fail("cron_failed", detalhe, 500, { requestId });
  }
}

export const GET = handler;
export const POST = handler;
