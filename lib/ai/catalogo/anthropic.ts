/**
 * OS MODELOS DA ANTHROPIC, DERIVADOS DA LISTA PÚBLICA DA OPENROUTER.
 *
 * O seletor "Modelo" do agente, com o provedor "Anthropic (Claude)", lê SÓ as
 * linhas `provider = 'anthropic'` de `ai_models`. Até aqui essas linhas vinham
 * apenas de migration, e a lista parou em agosto/2026: um dono de instalação,
 * com a chave validada, não achava Opus 5.5, Sonnet 5.5 nem Fable 5.2 — que a
 * sincronização diária JÁ trazia, mas só como `provider = 'openrouter'`.
 *
 * ## Por que derivar da OpenRouter, e não perguntar à Anthropic
 *
 * A Anthropic tem `GET /v1/models`, mas ele exige uma chave e não traz preço.
 *  - **A chave** seria de uma organização, usada para montar um catálogo que
 *    vale para TODAS as organizações da instalação — chave de um cliente
 *    trabalhando para os outros. A lista da OpenRouter é pública.
 *  - **Sem preço** o modelo entraria no seletor e rodaria fora do teto de
 *    orçamento. A OpenRouter publica o preço de tabela da Anthropic (conferido
 *    linha a linha contra a tabela oficial em 13/11/2026).
 *
 * ## A conversão do id
 *
 * A OpenRouter escreve `anthropic/claude-opus-5.5`; a API da Anthropic,
 * `claude-opus-5-5`. A regra é a convenção dos aliases da Anthropic desde a
 * geração 4.5: família e versão separadas por hífen, sem data. Só converte o
 * que casa EXATAMENTE com essa forma — `:batch`, sufixos de data, `mythos`
 * (restrito a organizações verificadas) e qualquer forma desconhecida ficam de
 * fora. Na dúvida, não oferecer: um id que a Anthropic não reconhece deixaria o
 * agente mudo com a mensagem "model not found".
 *
 * ## O piso de geração, e o que ele NÃO impede mais
 *
 * Só ENTRA SOZINHO o que é da geração 5 em diante: a sincronização existe para
 * trazer o que é novo, e fazer nascer Opus 4.5/4.6 encheria o seletor de
 * modelos que ninguém deve escolher para um agente novo.
 *
 * Mas a geração 4.5+ que JÁ está no banco (semeada por migration) passou a ser
 * mantida em dia: preço, capacidades e aposentadoria. Até 06/12/2026 essas
 * linhas nunca eram revistas — o `claude-opus-4-7` ficou meses anunciando o
 * triplo do preço. Ver `converterIdDaAnthropic` e `lib/ai/catalogo/fabricantes.ts`.
 */
import type { Conversao } from "./fabricantes";

/**
 * A origem gravada em `ai_models.source` — distinta da curadoria (`manual`).
 *
 * `-v2` de propósito. Até a versão 1.6.3 a fonte se chamava
 * `openrouter-anthropic`, cuidava só da geração 5 e aposentava NA HORA o que
 * sumia da origem. A 0574 entrega a ela também as linhas da geração 4.5+; se o
 * nome fosse o mesmo, uma volta de versão (`kit/implantar.sh` volta a imagem,
 * nunca o banco) poria o código antigo diante de linhas que ele não deriva — e
 * ele as aposentaria na rodada seguinte. Com o nome novo o código antigo não
 * reconhece linha nenhuma como sua e fica inerte.
 */
export const FONTE_ANTHROPIC_VIA_OPENROUTER = "openrouter-anthropic-v2";

const FAMILIAS = ["opus", "sonnet", "haiku", "fable"] as const;
const GERACAO_MINIMA = 5;

const FORMA = /^anthropic\/claude-(opus|sonnet|haiku|fable)-(\d+)(?:\.(\d+))?$/;

/**
 * `anthropic/claude-opus-5.5` → `claude-opus-5-5`. `null` para tudo que não é
 * um alias limpo de geração 5 em diante.
 */
export function idNaAnthropic(idDaOpenRouter: string): string | null {
  const m = FORMA.exec(idDaOpenRouter.trim());
  if (!m) return null;
  const [, familia, maior, menor] = m;
  if (!FAMILIAS.includes(familia as (typeof FAMILIAS)[number])) return null;
  if (Number(maior) < GERACAO_MINIMA) return null;
  return menor === undefined ? `claude-${familia}-${maior}` : `claude-${familia}-${maior}-${menor}`;
}

/**
 * A conversão para a sincronização: o id na API da Anthropic e se ele pode
 * nascer sozinho.
 *
 * Da geração 4 só converte quem tem versão menor a partir de `.5`
 * (`claude-haiku-4.5` → `claude-haiku-4-5`): é de onde a convenção
 * "família-maior-menor" vale como apelido. `claude-opus-4` e `claude-opus-4.1`
 * têm ids com data na Anthropic, e adivinhar seria oferecer um id que ela não
 * reconhece.
 */
export function converterIdDaAnthropic(idDaOpenRouter: string): Conversao | null {
  const m = FORMA.exec(idDaOpenRouter.trim());
  if (!m) return null;
  const [, familia, maior, menor] = m;
  const geracao = Number(maior);
  if (geracao >= GERACAO_MINIMA) {
    const id = idNaAnthropic(idDaOpenRouter);
    return id === null ? null : { id, entraSozinho: true };
  }
  if (geracao === 4 && menor !== undefined && Number(menor) >= 5) {
    return { id: `claude-${familia}-${maior}-${menor}`, entraSozinho: false };
  }
  return null;
}
