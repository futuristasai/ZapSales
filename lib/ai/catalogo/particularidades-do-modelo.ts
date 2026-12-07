/**
 * LER AS PARTICULARIDADES DE UM MODELO NA HORA DA CHAMADA.
 *
 * `./particularidades.ts` sabe a FORMA; este arquivo sabe ONDE buscar: a linha
 * de `ai_models` do par (provedor, modelo). São dois leitores porque o sistema
 * fala com o banco de dois jeitos — o motor do agente por `pg`, os workers e as
 * rotas pelo cliente do Supabase — e os dois precisam da mesma resposta.
 *
 * ## Guardado em memória por dez minutos
 *
 * O motor chama o modelo várias vezes por turno, e o catálogo muda uma vez por
 * dia. Uma consulta por chamada seria custo puro no caminho quente. O "não
 * achei" também é guardado: modelo fora do catálogo é o caso comum do provedor
 * personalizado, e perguntar de novo a cada chamada não mudaria a resposta.
 *
 * ## Nunca lança
 *
 * Isto roda antes de a chamada sair. Banco fora do ar, coluna que ainda não
 * existe num clone a meio de uma atualização, forma desconhecida: `null`, e a
 * chamada sai como sempre saiu. Um ajuste de compatibilidade não pode ser o
 * motivo de o agente não responder.
 *
 * A linha aposentada também vale: agente publicado num modelo que saiu do
 * seletor continua rodando nele, e o modelo continua recusando o que recusava.
 */
import { lerParticularidades, type Particularidades } from "./particularidades";

const VALIDADE_MS = 10 * 60 * 1000;

const guardadas = new Map<string, { valor: Particularidades | null; expira: number }>();

function chave(provider: string, modelId: string): string {
  return `${provider}\u0000${modelId}`;
}

function daMemoria(provider: string, modelId: string): Particularidades | null | undefined {
  const g = guardadas.get(chave(provider, modelId));
  if (g === undefined) return undefined;
  if (g.expira <= Date.now()) {
    guardadas.delete(chave(provider, modelId));
    return undefined;
  }
  return g.valor;
}

function guardar(provider: string, modelId: string, valor: Particularidades | null): void {
  guardadas.set(chave(provider, modelId), { valor, expira: Date.now() + VALIDADE_MS });
}

/** Esvazia a memória. Para testes — em produção a validade cuida disso. */
export function esquecerParticularidades(): void {
  guardadas.clear();
}

/** O mínimo de `pg.Pool`/`pg.PoolClient` que este leitor usa. */
export interface BancoPg {
  query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>;
}

/** Pelo `pg` — o caminho do motor do agente. */
export async function particularidadesPeloBanco(
  db: BancoPg,
  provider: string,
  modelId: string,
): Promise<Particularidades | null> {
  const jaLida = daMemoria(provider, modelId);
  if (jaLida !== undefined) return jaLida;
  try {
    const { rows } = await db.query(
      `select metadata
         from public.ai_models
        where provider = $1
          and model_id = $2
        limit 1`,
      [provider, modelId],
    );
    const linha = rows[0] as { metadata?: unknown } | undefined;
    const valor = linha ? lerParticularidades(linha.metadata) : null;
    guardar(provider, modelId, valor);
    return valor;
  } catch {
    // Falha de leitura NÃO é guardada: o banco volta, e a pergunta seguinte
    // merece resposta de verdade.
    return null;
  }
}

/**
 * Pelo cliente do Supabase — o caminho dos workers e das rotas.
 *
 * Recebe a CONSULTA pronta (`ler`), e não o cliente, de propósito: casar o
 * cliente do Supabase contra a interface estreita de um helper faz o checador
 * estourar em TS2589 de forma desigual (`tsc` passa, `next build` reprova) — a
 * mesma armadilha descrita em `workers/media-derive-worker.ts`. Quem chama
 * escreve a consulta; a regra (memória, leitura da forma, nunca lançar) é única:
 *
 * ```ts
 * particularidadesComLeitura(provider, modelId, () =>
 *   admin.from("ai_models").select("metadata")
 *     .eq("provider", provider).eq("model_id", modelId).maybeSingle())
 * ```
 */
export async function particularidadesComLeitura(
  provider: string,
  modelId: string,
  ler: () => PromiseLike<{ data: unknown; error?: unknown }>,
): Promise<Particularidades | null> {
  const jaLida = daMemoria(provider, modelId);
  if (jaLida !== undefined) return jaLida;
  try {
    const { data, error } = await ler();
    if (error) return null;
    const linha = data as { metadata?: unknown } | null;
    const valor = linha ? lerParticularidades(linha.metadata) : null;
    guardar(provider, modelId, valor);
    return valor;
  } catch {
    return null;
  }
}
