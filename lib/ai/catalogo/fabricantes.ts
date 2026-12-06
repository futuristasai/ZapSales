/**
 * OS MODELOS DE CADA FABRICANTE, DERIVADOS DA LISTA PÚBLICA — todo dia, sem chave.
 *
 * O seletor "Modelo" de um agente com a chave da OpenAI, do Google, da Anthropic
 * ou da DeepSeek lê as linhas `provider = <fabricante>` de `ai_models`. Até
 * 06/12/2026 só a Anthropic tinha alguma automação, e só para modelo NOVO; o
 * resto era lista escrita à mão em migration. Medido na produção nesse dia:
 *
 *  - OpenAI sem nenhum GPT-6 (sete modelos lançados desde setembro);
 *  - Google sem o Gemini 4 inteiro, com o `gemini-2.0-flash` (desligado em
 *    01/06/2026) ainda oferecido, e com o padrão apontando para um modelo que o
 *    Google já troca por outro por baixo;
 *  - `gpt-5` e `gpt-5-mini` oferecidos sem aviso, a cinco dias de sair do ar;
 *  - preços errados em 5 linhas (o `gpt-5` aparecia a US$ 5/40 e custa 1,25/10).
 *
 * ## Por que a lista pública da OpenRouter, e não a API de cada fabricante
 *
 * As quatro APIs de modelos (`GET /v1/models` e equivalentes) exigem chave, não
 * informam preço, e a da OpenAI devolve uma lista diferente para cada chave.
 * Sem preço o modelo rodaria fora do teto de orçamento; com a chave de uma
 * organização montaríamos um catálogo que vale para todas. A lista da
 * OpenRouter é pública, tem preço e muda sozinha.
 *
 * ## As três armadilhas dela, e a regra que cada uma virou
 *
 * **1. Ela lista o que o fabricante já não serve.** `claude-sonnet-4.5` continua
 * lá (só na Bedrock; a Anthropic o aposentou em 30/11/2026), assim como os
 * `gpt-5.x-codex` (só na Azure). Por isso este módulo só oferece o modelo que
 * tem um endpoint DO PRÓPRIO FABRICANTE, na tarifa normal — é o que
 * `/models/{id}/endpoints` responde, e é a segunda consulta do cron.
 *
 * **2. O preço e os parâmetros da lista geral são de todos os hospedeiros
 * juntos.** O preço é o do mais barato (DeepSeek Flash: 0,02 na lista, 0,15 na
 * DeepSeek) e os parâmetros são a união. Tudo que este módulo grava vem do
 * endpoint do fabricante, não do registro geral.
 *
 * **3. Nem todo id da lista é um id da API do fabricante.** As dez entradas
 * `-pro` do GPT-5.6/6.x são o modelo base com um modo ligado — pedir
 * `gpt-6.2-sol-pro` à OpenAI é "model not found". A Anthropic escreve
 * `claude-opus-5-5` onde a lista diz `claude-opus-5.5`. A DeepSeek troca o
 * modelo por trás de `deepseek-flash` sem mudar o nome.
 *
 * ## "Entra sozinho" × "só atualiza"
 *
 * Cada regra separa os dois. **Entra sozinho** o id que casa com a forma
 * ESTÁVEL do fabricante (`gpt-6.2-sol`, `gemini-4-neon`, `claude-opus-5-5`) —
 * estreita de propósito: oferecer um id que o fabricante não reconhece deixa o
 * agente mudo, e é pior que demorar um dia para oferecer um modelo novo. **Só
 * atualiza** tudo o mais que o fabricante serve: a linha que já existe no banco
 * recebe preço, capacidades e aposentadoria em dia, mas nenhuma linha nova
 * nasce de um id que ninguém conferiu.
 *
 * Pura — sem rede, sem banco. O I/O vive em
 * `app/api/v1/cron/sync-model-catalog/route.ts`.
 */
import { converterIdDaAnthropic, FONTE_ANTHROPIC_VIA_OPENROUTER } from "./anthropic";
import {
  dataDeAposentadoria,
  precoParaCentavosPorMilhao,
  traduzirModelo,
  type EndpointDaOpenRouter,
  type LinhaDeCatalogo,
  type ModeloDaOpenRouter,
} from "./openrouter";
import { extrairParticularidades, type Particularidades } from "./particularidades";

/** O id na API do fabricante, e se ele pode virar linha nova sem ninguém conferir. */
export interface Conversao {
  id: string;
  entraSozinho: boolean;
}

export interface RegraDoFabricante {
  /** O que vai em `ai_models.source`. */
  fonte: string;
  /** O que vai em `ai_models.provider`. */
  provider: string;
  /** Prefixo do id na lista pública, com a barra: `openai/`. */
  prefixo: string;
  /** `provider_name` do endpoint do próprio fabricante em `/endpoints`. */
  servidoPor: string;
  /**
   * Recebe a lista inteira (a DeepSeek precisa dos apelidos `~…-latest`) e
   * devolve a conversão de UM id, já sem o prefixo. `null`: não é um modelo
   * deste fabricante que saibamos nomear.
   */
  converter(modelos: readonly ModeloDaOpenRouter[]): (idSemPrefixo: string) => Conversao | null;
  /** Exceção documentada do fabricante sobre o que o endpoint declara. */
  ajustar?(particularidades: Particularidades, id: string): Particularidades;
  /**
   * `false` fixa `supports_vision = false` seja o que for que a lista diga.
   * Existe para o provedor em que o MOTOR não manda imagem nativa: a coluna é o
   * que a tela lê para dizer "este modelo enxerga", e dizer isso onde o motor
   * não anexa a imagem é o silêncio sem sintoma descrito em
   * `lib/ai/pontos/capacidade-em-vigor.ts`.
   */
  enxergaImagem?: false;
}

/** Uma linha do catálogo e a permissão de nascer sem existir antes. */
export interface LinhaDerivada extends LinhaDeCatalogo {
  entraSozinho: boolean;
}

export interface Candidato {
  /** O id inteiro na lista pública — é o que `/endpoints` recebe. */
  idDaOpenRouter: string;
  /** O id na API do fabricante. */
  id: string;
  entraSozinho: boolean;
  modelo: ModeloDaOpenRouter;
}

// ─── OpenAI ──────────────────────────────────────────────────────────────────

export const FONTE_OPENAI_VIA_OPENROUTER = "openrouter-openai";

/** Tudo que tem cara de modelo de conversa da OpenAI: `gpt-<número>…` e a série `o<número>…`. */
const OPENAI_AMPLO = /^(?:gpt-\d|o\d)[a-z0-9.-]*$/;
/** `gpt-6.2-sol`, `gpt-5.4-mini`, `gpt-5`: versão e, no máximo, UMA palavra. */
const OPENAI_ESTAVEL = /^gpt-(\d+)(?:\.\d+)?(?:-([a-z]+))?$/;
/**
 * Palavras que fazem de um `gpt-N-<palavra>` outra coisa que não um atendente:
 * modo caro e lento (`pro`), programação, imagem, voz, busca, uso restrito — e
 * versão de teste ou apelido móvel, que mudam por baixo de quem os escolheu.
 */
const NAO_E_VERSAO_ESTAVEL = ["preview", "beta", "alpha", "exp", "experimental", "latest", "test"];
const OPENAI_NAO_E_ATENDENTE = new Set([
  ...NAO_E_VERSAO_ESTAVEL,
  "pro",
  "codex",
  "chat",
  "image",
  "audio",
  "realtime",
  "search",
  "cyber",
  "transcribe",
  "tts",
]);
/** Abaixo disto a OpenAI já publicou data de desligamento para a família inteira. */
const OPENAI_GERACAO_MINIMA = 5;

export const REGRA_DA_OPENAI: RegraDoFabricante = {
  fonte: FONTE_OPENAI_VIA_OPENROUTER,
  provider: "openai",
  prefixo: "openai/",
  servidoPor: "OpenAI",
  converter: () => (id) => {
    if (!OPENAI_AMPLO.test(id)) return null;
    const m = OPENAI_ESTAVEL.exec(id);
    const entraSozinho =
      m !== null &&
      Number(m[1]) >= OPENAI_GERACAO_MINIMA &&
      (m[2] === undefined || !OPENAI_NAO_E_ATENDENTE.has(m[2]));
    // O id da OpenAI é o da lista sem o prefixo — conferido modelo a modelo
    // contra developers.openai.com/api/docs/models em 06/12/2026.
    return { id, entraSozinho };
  },
};

// ─── Google ──────────────────────────────────────────────────────────────────

export const FONTE_GOOGLE_VIA_OPENROUTER = "openrouter-google";

const GOOGLE_AMPLO = /^gemini-\d[a-z0-9.-]*$/;
/** `gemini-4-neon`, `gemini-3.8-flash`, `gemini-3.5-flash-lite`: versão, UMA palavra e `-lite` opcional. */
const GOOGLE_ESTAVEL = /^gemini-(\d+)(?:\.(\d+))?-([a-z]+)(?:-lite)?$/;
/** Palavras que fazem de um `gemini-N-<palavra>` outra coisa que não um atendente estável. */
const GOOGLE_NAO_E_ATENDENTE = new Set([
  ...NAO_E_VERSAO_ESTAVEL,
  "image",
  "live",
  "tts",
  "audio",
  "embedding",
]);
const GOOGLE_GERACAO_MINIMA = 3;
/**
 * Ids que o Google ainda atende, mas entregando OUTRO modelo no lugar
 * (ai.google.dev/gemini-api/docs/deprecations, lido em 06/12/2026). A lista
 * pública não sinaliza o redirecionamento, então é a única exceção escrita à
 * mão deste arquivo. Envelhecer aqui é inofensivo: o pior caso é um id
 * redirecionado não ser oferecido como novo — quem já o usa segue atendido.
 */
const GOOGLE_REDIRECIONADOS = new Set(["gemini-3.5-flash", "gemini-3.7-flash", "gemini-4-argon"]);

/** `[maior, menor]` de um id do Gemini, ou `null`. */
function versaoDoGemini(id: string): [number, number] | null {
  const m = /^gemini-(\d+)(?:\.(\d+))?/.exec(id);
  return m ? [Number(m[1]), m[2] === undefined ? 0 : Number(m[2])] : null;
}

export const REGRA_DO_GOOGLE: RegraDoFabricante = {
  fonte: FONTE_GOOGLE_VIA_OPENROUTER,
  provider: "google",
  prefixo: "google/",
  servidoPor: "Google AI Studio",
  converter: () => (id) => {
    if (!GOOGLE_AMPLO.test(id)) return null;
    const m = GOOGLE_ESTAVEL.exec(id);
    const entraSozinho =
      m !== null &&
      Number(m[1]) >= GOOGLE_GERACAO_MINIMA &&
      !GOOGLE_NAO_E_ATENDENTE.has(m[3]!) &&
      !GOOGLE_REDIRECIONADOS.has(id);
    return { id, entraSozinho };
  },
  /**
   * O endpoint do Google declara `temperature`, e a API de fato a recebe sem
   * erro — mas do Gemini 3.6 em diante ela é IGNORADA, e o Google avisou que
   * vai passar a recusar. "Aceita" seria prometer um botão que não faz nada.
   */
  ajustar: (p, id) => {
    const v = versaoDoGemini(id);
    const ignora = v !== null && (v[0] > 3 || (v[0] === 3 && v[1] >= 6));
    return ignora && p.sampling === "accepted" ? { ...p, sampling: "ignored" } : p;
  },
};

// ─── Anthropic ───────────────────────────────────────────────────────────────

export const REGRA_DA_ANTHROPIC: RegraDoFabricante = {
  fonte: FONTE_ANTHROPIC_VIA_OPENROUTER,
  provider: "anthropic",
  prefixo: "anthropic/",
  servidoPor: "Anthropic",
  converter: () => (id) => converterIdDaAnthropic(`anthropic/${id}`),
};

// ─── DeepSeek ────────────────────────────────────────────────────────────────

export const FONTE_DEEPSEEK_VIA_OPENROUTER = "openrouter-deepseek";

/** O apelido da lista pública que aponta para o modelo atrás de `deepseek-flash`. */
const APELIDO_DO_FLASH = "~deepseek/deepseek-flash-latest";
/** E o que aponta para a foto corrente do Pro. */
const APELIDO_DO_PRO = "~deepseek/deepseek-pro-latest";

/**
 * A DeepSeek não tem regra de nome que dê para derivar: a API dela aceita
 * `deepseek-flash` e `deepseek-v4-pro`, e ela troca o modelo por trás do nome
 * sem mudar o nome (em 17/10/2026 o Flash passou do V4.1-0910 para o
 * V4.1-1017). A lista pública nomeia cada foto (`deepseek-v4.1-flash-1017`).
 *
 * Então nenhum id da DeepSeek ENTRA SOZINHO — os dois nascem da migration, e
 * este módulo só mantém preço, capacidades e aposentadoria deles em dia:
 *  - `deepseek-flash` é a foto para a qual o apelido `…-flash-latest` aponta;
 *  - `deepseek-v<N>-pro` é a foto `deepseek-v<N>-pro-<mês e dia>` para a qual o
 *    apelido `…-pro-latest` aponta. Sem o apelido não há como saber qual de
 *    duas fotos é a corrente: o sufixo não tem ano, e `-0115` (janeiro) é mais
 *    nova que `-1120` (novembro do ano anterior).
 *
 * Um nome de modelo realmente novo da DeepSeek não aparece aqui: ela não
 * publica lista sem chave. É o único fabricante com essa lacuna.
 */
export const REGRA_DA_DEEPSEEK: RegraDoFabricante = {
  fonte: FONTE_DEEPSEEK_VIA_OPENROUTER,
  provider: "deepseek",
  prefixo: "deepseek/",
  servidoPor: "DeepSeek",
  converter: (modelos) => {
    const alvoDe = (apelido: string) =>
      modelos.find((m) => m.id === apelido)?.alias_target?.slug ?? null;
    const alvoDoFlash = alvoDe(APELIDO_DO_FLASH);
    const alvoDoPro = alvoDe(APELIDO_DO_PRO);
    return (id) => {
      if (
        alvoDoFlash !== null &&
        alvoDoFlash === `deepseek/${id}` &&
        /^deepseek-v\d+(?:\.\d+)?-flash-\d{4}$/.test(id)
      ) {
        return { id: "deepseek-flash", entraSozinho: false };
      }
      const pro = /^deepseek-v(\d+)-pro-\d{4}$/.exec(id);
      if (pro && alvoDoPro === `deepseek/${id}`) {
        return { id: `deepseek-v${pro[1]}-pro`, entraSozinho: false };
      }
      return null;
    };
  },
  // O motor não anexa imagem nativa para a DeepSeek (ela não está no registro
  // de capacidades), então a tela não pode dizer que o Flash enxerga.
  enxergaImagem: false,
};

export const FABRICANTES: readonly RegraDoFabricante[] = [
  REGRA_DA_ANTHROPIC,
  REGRA_DA_OPENAI,
  REGRA_DO_GOOGLE,
  REGRA_DA_DEEPSEEK,
];

// ─── A derivação, igual para todos ───────────────────────────────────────────

/**
 * Do catálogo inteiro, os modelos deste fabricante que vale a pena conferir em
 * `/endpoints`: os que podem entrar sozinhos e os que já têm linha no banco.
 *
 * Conferir tudo custaria uma requisição por entrada do fabricante (mais de cem);
 * o que não entra sozinho e não existe no banco não mudaria nada.
 */
export function candidatosDoFabricante(
  regra: RegraDoFabricante,
  modelos: readonly ModeloDaOpenRouter[],
  idsNoBanco: ReadonlySet<string>,
): Candidato[] {
  const converter = regra.converter(modelos);
  const candidatos: Candidato[] = [];
  for (const modelo of modelos) {
    const idDaOpenRouter = (modelo.id ?? "").trim();
    // `:batch`, `:free`, `:tee` são tarifas ou hospedagens especiais, não ids da
    // API síncrona; os apelidos começam com `~` e não casam com o prefixo.
    if (!idDaOpenRouter.startsWith(regra.prefixo) || idDaOpenRouter.includes(":")) continue;
    // Modelo que devolve imagem ou áudio não é um atendente de texto.
    const saida = modelo.architecture?.output_modalities;
    if (Array.isArray(saida) && !(saida.length === 1 && saida[0] === "text")) continue;

    const conversao = converter(idDaOpenRouter.slice(regra.prefixo.length));
    if (conversao === null) continue;
    // Modelo com data para sair do ar não é oferecido como novidade.
    const entraSozinho =
      conversao.entraSozinho && dataDeAposentadoria(modelo.expiration_date) === null;
    if (!entraSozinho && !idsNoBanco.has(conversao.id)) continue;

    candidatos.push({ idDaOpenRouter, id: conversao.id, entraSozinho, modelo });
  }
  // Ordem estável, para a rodada de hoje e a de amanhã derivarem o mesmo.
  return candidatos.sort((a, b) => a.idDaOpenRouter.localeCompare(b.idDaOpenRouter));
}

/** "OpenAI: GPT-6.2 Sol" → "GPT-6.2 Sol". */
function nomeSemFabricante(nome: string): string {
  return nome.replace(/^[^:]{1,40}:\s*/, "").trim();
}

/** O endpoint do próprio fabricante na tarifa normal, se houver. */
export function endpointDoFabricante(
  regra: RegraDoFabricante,
  endpoints: readonly EndpointDaOpenRouter[],
): EndpointDaOpenRouter | null {
  return (
    endpoints.find(
      (e) => e.provider_name === regra.servidoPor && (e.service_tier ?? null) === null,
    ) ?? null
  );
}

export interface DerivacaoDoFabricante {
  linhas: LinhaDerivada[];
  /**
   * Ids cuja conferência em `/endpoints` falhou (rede, 5xx). Não são "ausentes":
   * não sabemos. A sincronização os deixa como estão nesta rodada.
   */
  semConfirmacao: string[];
}

/**
 * As linhas `provider = <fabricante>` que o catálogo deve ter hoje.
 *
 * `endpoints` mapeia o id da lista pública para a resposta de `/endpoints`;
 * `null` (ou ausente) quer dizer que a conferência não respondeu.
 */
export function derivarDoFabricante(
  regra: RegraDoFabricante,
  candidatos: readonly Candidato[],
  endpoints: ReadonlyMap<string, readonly EndpointDaOpenRouter[] | null>,
): DerivacaoDoFabricante {
  const porId = new Map<string, LinhaDerivada>();
  const semConfirmacao = new Set<string>();

  for (const c of candidatos) {
    const servidores = endpoints.get(c.idDaOpenRouter) ?? null;
    if (servidores === null) {
      semConfirmacao.add(c.id);
      continue;
    }
    const endpoint = endpointDoFabricante(regra, servidores);
    // Listado, mas o fabricante não o serve mais: fica de fora, e a carência da
    // sincronização cuida de aposentar a linha que existir.
    if (endpoint === null) continue;

    const base = traduzirModelo(c.modelo);
    if (base === null) continue;
    const entrada = precoParaCentavosPorMilhao(endpoint.pricing?.prompt);
    const saida = precoParaCentavosPorMilhao(endpoint.pricing?.completion);
    // Sem ferramenta não serve de atendente (não registra nada no funil); sem
    // preço rodaria fora do teto de orçamento. Os dois ficam de fora.
    if (!(endpoint.supported_parameters ?? []).includes("tools")) continue;
    if (entrada === null || saida === null) continue;

    const particularidades = extrairParticularidades(c.modelo, endpoint);
    porId.set(c.id, {
      ...base,
      provider: regra.provider,
      model_id: c.id,
      display_name: nomeSemFabricante(base.display_name) || c.id,
      // A descrição da lista é em inglês e de vendedor; a tela é em português.
      // Melhor sem descrição do que com a do vendedor.
      description: null,
      context_window:
        typeof endpoint.context_length === "number" && Number.isFinite(endpoint.context_length)
          ? endpoint.context_length
          : base.context_window,
      input_price_per_million_cents: entrada,
      output_price_per_million_cents: saida,
      supports_tools: true,
      supports_vision: regra.enxergaImagem === false ? false : base.supports_vision,
      source: regra.fonte,
      // Sem reserva na lista geral: o preço de lá é o do hospedeiro mais barato.
      // Nulo cai na regra conservadora de `pricing.ts`.
      cache_read_price_per_million_cents: precoParaCentavosPorMilhao(
        endpoint.pricing?.input_cache_read,
      ),
      metadata: {
        capabilities: regra.ajustar ? regra.ajustar(particularidades, c.id) : particularidades,
      },
      entraSozinho: c.entraSozinho,
    });
  }

  // Uma foto sem resposta não deixa o id "sem confirmação" se outra foto do
  // mesmo id respondeu.
  for (const id of porId.keys()) semConfirmacao.delete(id);
  return { linhas: [...porId.values()], semConfirmacao: [...semConfirmacao] };
}
