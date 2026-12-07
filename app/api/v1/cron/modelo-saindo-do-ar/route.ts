/**
 * O AGENTE PUBLICADO NUM MODELO QUE ESTÁ SAINDO DO AR.
 *
 * A sincronização diária do catálogo (`sync-model-catalog`, issue #385) sabe
 * quando um provedor marca data para desligar um modelo (`retires_at`) e quando
 * ele sai da lista (`deprecated_at`). Até aqui esse saber parava no catálogo: o
 * seletor deixava de oferecer o modelo, e o agente JÁ publicado nele seguia
 * chamando um identificador que o provedor ia recusar. Nenhum erro na tela,
 * nenhum aviso — a descoberta era o cliente sem resposta.
 *
 * Esta rodada liga as duas pontas. Para cada agente publicado (modelo que
 * conversa e modelo do Operador) e para o modelo padrão de cada organização,
 * ela pergunta ao catálogo (`lib/ai/catalogo/saida-do-modelo.ts`) e abre UM
 * aviso na Central quando o modelo já saiu da lista ou sai nos próximos
 * `DIAS_DE_ANTECEDENCIA_DO_AVISO` dias.
 *
 * ═══ ELA RECONCILIA, NÃO SÓ DENUNCIA ═══
 *
 * Mesmo laço do `followup-sem-agente` (invariante 7 do Sistema Vivo): quem
 * trocou o modelo não fica com um aviso permanente pedindo algo já feito — o
 * aviso que perdeu o assunto é fechado aqui, inclusive o que alguém marcou como
 * visto.
 *
 * ═══ ELA NÃO INSISTE ═══
 *
 * Diferente do irmão, o estado aqui pode ser uma escolha consciente: "eu sei
 * que sai em janeiro, troco na semana que vem". Por isso o aviso nasce UMA vez
 * por situação. A situação é o próprio título (agente, modelo e o que vai
 * acontecer): se já existe um aviso com esse título — aberto, visto ou
 * resolvido à mão —, a rodada não abre outro. Quando a situação muda (a data
 * chegou e o modelo saiu; o agente foi para outro modelo que também sai), o
 * título muda e um aviso novo nasce.
 *
 * ═══ O QUE ELA NÃO OLHA ═══
 *
 *  • Modelo fora do catálogo (provedor personalizado, identificador digitado à
 *    mão): `saidaDoModelo` devolve "em dia", que ali quer dizer "não sei".
 *  • Os modelos escolhidos ponto a ponto em Provedores de IA: aparecem na
 *    própria tela, no cartão de cada ponto, e não na Central.
 *  • Agente arquivado ou sem versão publicada: não atende ninguém.
 *
 * Separada da sincronização de propósito: a sincronização depende de rede e
 * pode falhar; este aviso lê só o banco e tem de sair mesmo no dia em que a
 * lista do provedor não respondeu.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import {
  dataDaSaida,
  idNoCatalogo,
  pedeAvisoNaCentral,
  saidaDoModelo,
  type DatasDeSaida,
  type SaidaDoModelo,
} from "@/lib/ai/catalogo/saida-do-modelo";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { leitorDeIdiomaPeloCliente, preencher } from "@/lib/i18n/aviso-no-idioma";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { guardaDeLicenca } from "@/lib/licenca/recusa";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { lerEmPaginas } from "@/lib/supabase/ler-em-paginas";

export const dynamic = "force-dynamic";

const KIND = "modelo_saindo_do_ar";

interface ModeloDoCatalogo extends DatasDeSaida {
  provider: string;
  model_id: string;
  display_name: string | null;
}

interface VersaoPublicada {
  provider: string;
  model: string;
  operator_model: string | null;
}

interface AgentePublicado {
  id: string;
  organization_id: string;
  name: string;
  /**
   * A versão publicada, pelo vínculo `published_version_id`. O PostgREST a
   * devolve como objeto (é um-para-um); o tipo gerado a descreve como lista.
   * `versaoDe` aceita as duas formas em vez de confiar em uma.
   */
  versao: VersaoPublicada | VersaoPublicada[] | null;
}

interface OrganizacaoComPadrao {
  id: string;
  /** `organizations.settings->llm`, cru: jsonb pode ser qualquer coisa. */
  llm: unknown;
}

function versaoDe(agente: AgentePublicado): VersaoPublicada | null {
  const v = Array.isArray(agente.versao) ? agente.versao[0] : agente.versao;
  return v && typeof v.provider === "string" && typeof v.model === "string" ? v : null;
}

function padraoDe(org: OrganizacaoComPadrao): { provider: string; modelo: string } | null {
  if (org.llm === null || typeof org.llm !== "object") return null;
  const llm = org.llm as { provider?: unknown; default_model?: unknown };
  // Sem modelo gravado o padrão vem do catálogo, que a sincronização mantém vivo.
  if (typeof llm.default_model !== "string" || llm.default_model === "") return null;
  // Mesma leitura de `GET /api/v1/ai/providers`: provedor ausente vale `anthropic`.
  return {
    provider: typeof llm.provider === "string" ? llm.provider : "anthropic",
    modelo: llm.default_model,
  };
}

interface AvisoExistente {
  id: string;
  organization_id: string;
  ref_id: string | null;
  title: string;
  status: string;
}

/** O que a rodada quer ver aberto: um por agente e um pelo padrão da organização. */
interface AvisoDevido {
  organization_id: string;
  /** `null` = o aviso é sobre o modelo padrão, sem referência a um agente. */
  agente: { id: string; nome: string } | null;
  modelo: string;
  saida: Exclude<SaidaDoModelo, { situacao: "em_dia" }>;
}

/** O título é também a IDENTIDADE da situação — ver "ela não insiste" no cabeçalho. */
export function tituloDoAviso(devido: Omit<AvisoDevido, "organization_id">, idioma: Idioma = "pt-BR"): string {
  const { agente, modelo, saida } = devido;
  if (saida.situacao === "com_data") {
    const data = dataDaSaida(saida.saiEm, idioma);
    return agente
      ? preencher(traduzir("O modelo «{modelo}» do agente «{agente}» sai do ar em {data}", idioma), {
          modelo,
          agente: agente.nome,
          data,
        })
      : preencher(traduzir("O modelo padrão «{modelo}» sai do ar em {data}", idioma), { modelo, data });
  }
  return agente
    ? preencher(traduzir("O modelo «{modelo}» do agente «{agente}» saiu da lista do provedor", idioma), {
        modelo,
        agente: agente.nome,
      })
    : preencher(traduzir("O modelo padrão «{modelo}» saiu da lista do provedor", idioma), { modelo });
}

/** No idioma da organização: a Central mostra o aviso como foi gravado. */
export function corpoDoAviso(devido: Omit<AvisoDevido, "organization_id">, idioma: Idioma = "pt-BR"): string {
  const { agente, modelo, saida } = devido;
  if (agente) {
    return saida.situacao === "com_data"
      ? preencher(
          traduzir(
            "O agente «{agente}» está publicado com o modelo «{modelo}», e o provedor avisou que vai desligá-lo em {data}. Depois dessa data o agente pode parar de responder os clientes. Abra o agente, escolha outro modelo e publique a versão. Este aviso se resolve sozinho quando o agente estiver em um modelo sem data de saída próxima.",
            idioma,
          ),
          { agente: agente.nome, modelo, data: dataDaSaida(saida.saiEm, idioma) },
        )
      : preencher(
          traduzir(
            "O agente «{agente}» está publicado com o modelo «{modelo}», que saiu da lista do provedor. Ele pode parar de responder os clientes a qualquer momento. Abra o agente, escolha outro modelo e publique a versão. Este aviso se resolve sozinho quando o agente estiver em um modelo da lista.",
            idioma,
          ),
          { agente: agente.nome, modelo },
        );
  }
  return saida.situacao === "com_data"
    ? preencher(
        traduzir(
          "O modelo padrão é o que a IA usa em todo ponto que não tem um modelo próprio. Ele está em «{modelo}», e o provedor avisou que vai desligá-lo em {data}. Abra Provedores de IA, escolha outro em «Modelo padrão» e salve. Este aviso se resolve sozinho depois da troca.",
          idioma,
        ),
        { modelo, data: dataDaSaida(saida.saiEm, idioma) },
      )
    : preencher(
        traduzir(
          "O modelo padrão é o que a IA usa em todo ponto que não tem um modelo próprio. Ele está em «{modelo}», que saiu da lista do provedor e pode parar de responder a qualquer momento. Abra Provedores de IA, escolha outro em «Modelo padrão» e salve. Este aviso se resolve sozinho depois da troca.",
          idioma,
        ),
        { modelo },
      );
}

const chaveDoModelo = (provider: string, modelId: string) => `${provider}|${modelId}`;
const chaveDoAviso = (organizationId: string, refId: string | null) => `${organizationId}|${refId ?? "padrao"}`;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }
  // PORTA DA LICENÇA (cron): bloqueada/vencida em modo `valendo` → 503; o agendador tenta de novo.
  const bloqueioDeLicenca = await guardaDeLicenca("cron");
  if (bloqueioDeLicenca) return bloqueioDeLicenca;

  const admin = createAdminClient();
  const agora = new Date();

  // Só as linhas que têm algo a dizer — as que saíram e as que têm data. São
  // duas leituras, e não um `or`, para cada uma caber num índice e num dublê.
  const colunas = "provider, model_id, display_name, deprecated_at, retires_at";
  const [foraDaLista, comData, agentes, organizacoes, existentes] = await Promise.all([
    lerEmPaginas<ModeloDoCatalogo>((de, ate) =>
      admin
        .from("ai_models")
        .select(colunas, { count: "exact" })
        .not("deprecated_at", "is", null)
        .order("provider")
        .order("model_id")
        .range(de, ate),
    ),
    lerEmPaginas<ModeloDoCatalogo>((de, ate) =>
      admin
        .from("ai_models")
        .select(colunas, { count: "exact" })
        .not("retires_at", "is", null)
        .order("provider")
        .order("model_id")
        .range(de, ate),
    ),
    lerEmPaginas<AgentePublicado>((de, ate) =>
      admin
        .from("ai_agents")
        .select(
          "id, organization_id, name, versao:ai_agent_versions!ai_agents_published_version_id_fkey(provider, model, operator_model)",
          { count: "exact" },
        )
        .is("archived_at", null)
        .not("published_version_id", "is", null)
        .order("id")
        .range(de, ate),
    ),
    lerEmPaginas<OrganizacaoComPadrao>((de, ate) =>
      admin
        .from("organizations")
        .select("id, llm:settings->llm", { count: "exact" })
        .order("id")
        .range(de, ate),
    ),
    lerEmPaginas<AvisoExistente>((de, ate) =>
      admin
        .from("agent_inbox_items")
        .select("id, organization_id, ref_id, title, status", { count: "exact" })
        .eq("kind", KIND)
        .order("created_at")
        .order("id")
        .range(de, ate),
    ),
  ]);

  // Qualquer leitura que falhou encerra a rodada SEM tocar em aviso nenhum. Sem
  // o catálogo inteiro (ou sem a lista de agentes), "não achei o modelo" não
  // quer dizer "o modelo está em dia" — e fechar aviso no escuro é pior que não
  // abrir: apaga o único sinal que a equipe tinha.
  const falha = [foraDaLista, comData, agentes, organizacoes, existentes].find((r) => r.error);
  if (falha?.error) {
    logger.error("[modelo-saindo-do-ar] leitura falhou", { error: falha.error.message, requestId });
    return fail("internal_error", "Falha ao ler o catálogo, os agentes ou os avisos.", 500, { requestId });
  }

  const catalogo = new Map<string, ModeloDoCatalogo>();
  for (const m of [...foraDaLista.data, ...comData.data]) catalogo.set(chaveDoModelo(m.provider, m.model_id), m);

  const situacao = (provider: string, modelId: string) => {
    const linha = catalogo.get(chaveDoModelo(provider, modelId));
    const saida = saidaDoModelo(linha, agora);
    if (saida.situacao === "em_dia" || !pedeAvisoNaCentral(saida)) return null;
    // Linha sem nome legível cai no identificador, que é o que a pessoa vê no seletor.
    const nomeNoCatalogo = typeof linha?.display_name === "string" ? linha.display_name.trim() : "";
    return { saida, nome: nomeNoCatalogo === "" ? modelId : nomeNoCatalogo };
  };

  const devidos = new Map<string, AvisoDevido>();

  for (const agente of agentes.data) {
    const versao = versaoDe(agente);
    if (!versao) continue;
    // Um aviso por agente: primeiro o modelo que conversa; o do Operador só
    // quando o primeiro está em dia. Consertado um, a rodada seguinte mostra o outro.
    const achado =
      situacao(versao.provider, versao.model) ??
      (versao.operator_model ? situacao(versao.provider, versao.operator_model) : null);
    if (!achado) continue;
    devidos.set(chaveDoAviso(agente.organization_id, agente.id), {
      organization_id: agente.organization_id,
      agente: { id: agente.id, nome: agente.name },
      modelo: achado.nome,
      saida: achado.saida,
    });
  }

  for (const org of organizacoes.data) {
    const padrao = padraoDe(org);
    if (!padrao) continue;
    const achado = situacao(padrao.provider, idNoCatalogo(padrao.provider, padrao.modelo));
    if (!achado) continue;
    devidos.set(chaveDoAviso(org.id, null), {
      organization_id: org.id,
      agente: null,
      modelo: achado.nome,
      saida: achado.saida,
    });
  }

  const existentesPorChave = new Map<string, AvisoExistente[]>();
  for (const aviso of existentes.data) {
    const chave = chaveDoAviso(aviso.organization_id, aviso.ref_id);
    existentesPorChave.set(chave, [...(existentesPorChave.get(chave) ?? []), aviso]);
  }

  let abertos = 0;
  let jaAvisados = 0;
  let fechados = 0;

  const fechar = async (aviso: AvisoExistente): Promise<void> => {
    if (aviso.status === "resolved") return;
    const { error } = await admin
      .from("agent_inbox_items")
      .update({ status: "resolved" })
      .eq("id", aviso.id)
      .eq("organization_id", aviso.organization_id);
    if (error) {
      logger.error("[modelo-saindo-do-ar] aviso não pôde ser fechado", {
        aviso_id: aviso.id,
        error: error.message,
        requestId,
      });
      return;
    }
    fechados += 1;
  };

  // O aviso sai no idioma de cada organização: a Central o mostra como foi gravado.
  const idiomaDe = leitorDeIdiomaPeloCliente(admin);

  for (const [chave, devido] of devidos) {
    const idioma = await idiomaDe(devido.organization_id);
    const titulo = tituloDoAviso(devido, idioma);
    const daMesmaReferencia = existentesPorChave.get(chave) ?? [];

    // A situação mudou (outra data, outro modelo, saiu de vez): o aviso antigo
    // fala de algo que não é mais verdade.
    for (const antigo of daMesmaReferencia) if (antigo.title !== titulo) await fechar(antigo);

    if (daMesmaReferencia.some((a) => a.title === titulo)) {
      jaAvisados += 1;
      continue;
    }

    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: devido.organization_id,
      kind: KIND,
      // `critical` só para a data anunciada que já venceu — ali o provedor disse
      // que desliga, e o vermelho é para o que está fora do ar. Ausência na
      // lista e data futura são `warn`: pedem ação, não socorro.
      severity: devido.saida.situacao === "fora_da_lista" && devido.saida.porData ? "critical" : "warn",
      title: titulo,
      body: corpoDoAviso(devido, idioma),
      ref_kind: devido.agente ? "ai_agent" : null,
      ref_id: devido.agente?.id ?? null,
    });
    if (error) {
      logger.error("[modelo-saindo-do-ar] aviso não foi aberto", {
        organization_id: devido.organization_id,
        agent_id: devido.agente?.id ?? null,
        error: error.message,
        requestId,
      });
      continue;
    }
    abertos += 1;
  }

  // O modelo foi trocado, o agente foi arquivado ou despublicado: o aviso perdeu o assunto.
  for (const [chave, avisos] of existentesPorChave) {
    if (devidos.has(chave)) continue;
    for (const aviso of avisos) await fechar(aviso);
  }

  // Rodada que não mexeu em nada NÃO é mutação e não audita (CLAUDE.md §Audit
  // log, vigiado por `cron-audita-so-quando-ha-efeito.test.ts`).
  if (abertos > 0 || fechados > 0) {
    await audit({
      action: "ai.modelo_saindo_do_ar_reconciliado",
      resourceType: "ai_agent",
      requestId,
      metadata: {
        abertos,
        fechados,
        agentes_examinados: agentes.data.length,
        organizacoes_examinadas: organizacoes.data.length,
      },
    });
  }

  return ok(
    {
      agentes_examinados: agentes.data.length,
      organizacoes_examinadas: organizacoes.data.length,
      abertos,
      fechados,
      ja_avisados: jaAvisados,
    },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
