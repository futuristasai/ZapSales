import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, indexExists, lastLine, seedGov, sql } from "./gov-helpers";

/**
 * O BANCO ACEITA O AVISO DE MODELO SAINDO DO AR (migration 0576, issue #385).
 *
 * `agent_inbox_items.kind` tem vocabulário FECHADO por CHECK, e `add constraint`
 * SUBSTITUI a lista inteira: quem a reconstrói sem um valor o apaga em silêncio,
 * e o aviso passa a ser recusado pelo banco dentro de um cron — onde o único
 * sintoma é uma linha de log que ninguém lê.
 *
 * O par com o TypeScript é de `vocabulario-banco-x-typescript.test.ts`; aqui a
 * régua é o banco sozinho, e nas duas formas em que o cron grava: com
 * referência a um agente e sem referência (o modelo padrão da organização).
 */

const KIND = "modelo_saindo_do_ar";

/** Os valores que o CHECK aceita hoje, lidos do catálogo do Postgres. */
function valoresDoCheck(): string[] {
  const bruto = sql(
    `select pg_get_constraintdef(k.oid)
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
      where k.contype = 'c'
        and c.relname = 'agent_inbox_items'
        and k.conname = 'agent_inbox_items_kind_check'`,
  );
  return [...bruto.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
}

/**
 * Tenta gravar um aviso e DESFAZ: o `raise` depois do insert derruba o bloco
 * interno, e o Postgres reverte o que ele fez. Devolve `ok` (o banco aceitou a
 * linha) ou `recusado` (o CHECK a barrou). O `select` é a última instrução para
 * ser a última linha da saída — `rollback` imprimiria a própria etiqueta.
 */
function tentaGravar(kind: string, refKind: string | null): string {
  const ref = refKind ? `'${refKind}', gen_random_uuid()` : "null, null";
  return lastLine(
    sql(`
      do $$
      begin
        begin
          insert into public.agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
          values ('${GOV_ORG}', '${kind}', 'warn', 'título', 'corpo', ${ref});
          raise exception 'desfaz' using errcode = 'P0001';
        exception
          when check_violation then perform set_config('prova.resultado', 'recusado', false);
          when raise_exception then perform set_config('prova.resultado', 'ok', false);
        end;
      end $$;
      select current_setting('prova.resultado', true);
    `),
  );
}

describe("o aviso de modelo saindo do ar cabe no vocabulário do banco", () => {
  beforeAll(() => seedGov());

  it("o CHECK existe e não veio vazio (controle de vivacidade)", () => {
    expect(valoresDoCheck().length).toBeGreaterThan(20);
  });

  it(`aceita '${KIND}'`, () => {
    expect(valoresDoCheck()).toContain(KIND);
  });

  it("a lista não encolheu: os kinds vizinhos continuam aceitos", () => {
    // Os que a 0573 deixou e os que mais se parecem com este. Se um deles sumir,
    // a reconstrução da constraint nesta migration apagou o aviso de alguém.
    const vizinhos = [
      "external_api_notice",
      "regra_proposta_pelo_agente",
      "followup_sem_agente",
      "canal_mudo_sem_numero",
      "midia_nao_lida",
      "other",
    ];
    const agora = valoresDoCheck();
    expect(vizinhos.filter((v) => !agora.includes(v))).toEqual([]);
  });

  it("grava o aviso de um agente (com referência) e o do modelo padrão (sem referência)", () => {
    expect(tentaGravar(KIND, "ai_agent")).toBe("ok");
    expect(tentaGravar(KIND, null)).toBe("ok");
  });

  it("recusa um kind inventado — a mesma sonda sabe dizer não", () => {
    // Sem este caso, uma sonda que engolisse o erro passaria nos dois de cima.
    expect(tentaGravar("kind_que_nao_existe", null)).toBe("recusado");
  });

  it("o índice da rodada diária existe", () => {
    expect(indexExists("agent_inbox_items_modelo_saindo_do_ar_idx")).toBe(true);
  });

  it("nada da 0576 deixou aviso gravado — a migration só abre o vocabulário", () => {
    expect(sql(`select count(*) from public.agent_inbox_items where kind = '${KIND}'`)).toBe("0");
  });
});
