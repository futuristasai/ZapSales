/**
 * O CATÁLOGO DOS FABRICANTES É DA SINCRONIZAÇÃO, E O PADRÃO NUNCA FICA ÓRFÃO.
 *
 * Até a migration 0574 as linhas de OpenAI, Google, Anthropic e DeepSeek eram
 * `source = 'manual'`: escritas por migration e nunca revistas. A sincronização
 * diária passou a mantê-las — e para isso o BANCO precisa entregar três coisas
 * que este arquivo mede no Postgres nascido do `baseline.sql`, que é o que o
 * self-hoster recebe:
 *
 *  1. as linhas chegam com o dono certo (senão a rodada as trata como de outro);
 *  2. o padrão de cada provedor nunca aponta para modelo aposentado — nem
 *     depois de reaplicar o baseline, que regrava os padrões das migrations
 *     antigas a cada atualização;
 *  3. as duas funções novas não são alcançáveis pela chave pública.
 */
import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const linhas = (out: string) =>
  out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

describe("catálogo dos fabricantes (0574)", () => {
  it("as colunas que a sincronização grava existem", () => {
    const out = sql(
      `select column_name || ':' || data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'ai_models'
          and column_name in ('retires_at', 'missing_since', 'cache_read_price_per_million_cents')
        order by 1;`,
    );
    expect(linhas(out)).toEqual([
      "cache_read_price_per_million_cents:integer",
      "missing_since:timestamp with time zone",
      "retires_at:timestamp with time zone",
    ]);
  });

  it("nenhum modelo de conversa dos fabricantes ficou com a curadoria como dono", () => {
    // Linha `manual` a sincronização adota no primeiro encontro, mas só se a
    // origem a conhecer. Entregá-la já com o dono certo é o que faz a carência
    // valer para ela também. O modelo de embedding fica: a lista pública não o tem.
    const out = sql(
      `select provider || '/' || model_id from public.ai_models
        where provider in ('openai', 'google', 'anthropic', 'deepseek')
          and source = 'manual' and not supports_embedding
        order by 1;`,
    );
    expect(linhas(out)).toEqual([]);
  });

  it("guarda de vacuidade: os quatro fabricantes têm linhas com o dono novo", () => {
    const out = sql(
      `select provider || '=' || source from public.ai_models
        where provider in ('openai', 'google', 'anthropic', 'deepseek') and not supports_embedding
        group by provider, source order by 1;`,
    );
    expect(linhas(out)).toEqual([
      "anthropic=openrouter-anthropic-v2",
      "deepseek=openrouter-deepseek",
      "google=openrouter-google",
      "openai=openrouter-openai",
    ]);
  });

  it("o padrão do Google é o Gemini 3.6 Flash — o 3.5 só é atendido por redirecionamento", () => {
    const out = sql(
      `select model_id || '|' || (deprecated_at is null) || '|' ||
              input_price_per_million_cents || '/' || output_price_per_million_cents
         from public.ai_models where provider = 'google' and is_default_for_provider;`,
    );
    expect(out.trim()).toBe("gemini-3.6-flash|true|75/375");
  });

  it("o Gemini 2.0 Flash, desligado pelo Google em 01/06/2026, saiu do seletor", () => {
    const out = sql(
      `select (deprecated_at is not null)::text from public.ai_models
        where provider = 'google' and model_id = 'gemini-2.0-flash';`,
    );
    expect(out.trim()).toBe("true");
  });
});

describe("o padrão segue a família", () => {
  it("padrão aposentado passa ao mais novo da MESMA família", () => {
    const out = sql(
      `begin;
       update public.ai_models set deprecated_at = now()
        where provider = 'anthropic' and model_id = 'claude-sonnet-5-5';
       select 'troca:' || provider || '|' || previous_model || '|' || new_model
         from public.fn_reparar_padrao_do_catalogo();
       select 'padrao:' || model_id from public.ai_models
        where provider = 'anthropic' and is_default_for_provider;
       select 'quantos:' || count(*) from public.ai_models
        where provider = 'anthropic' and is_default_for_provider;
       rollback;`,
    );
    expect(linhas(out).filter((l) => /^(troca|padrao|quantos):/.test(l))).toEqual([
      "troca:anthropic|claude-sonnet-5-5|claude-sonnet-5",
      "padrao:claude-sonnet-5",
      "quantos:1",
    ]);
  });

  it("data de saída anunciada também move o padrão — antes de o modelo cair", () => {
    const out = sql(
      `begin;
       update public.ai_models set retires_at = now() + interval '5 days'
        where provider = 'anthropic' and model_id = 'claude-sonnet-5-5';
       select 'troca:' || new_model from public.fn_reparar_padrao_do_catalogo();
       rollback;`,
    );
    expect(linhas(out).filter((l) => l.startsWith("troca:"))).toEqual(["troca:claude-sonnet-5"]);
  });

  it("o sucessor nunca é de outra família, nem aposentado, nem com data de saída", () => {
    const out = sql(
      `begin;
       -- O mais novo da família sai de cena de dois jeitos; sobra o seguinte.
       update public.ai_models set retires_at = now() + interval '5 days'
        where provider = 'anthropic' and model_id = 'claude-sonnet-5';
       select 'sucessor:' || coalesce(public.fn_sucessor_no_catalogo('anthropic', 'claude-sonnet-5-5'), '(nenhum)');
       update public.ai_models set deprecated_at = now()
        where provider = 'anthropic' and model_id like 'claude-sonnet-%' and model_id <> 'claude-sonnet-5-5';
       select 'sem-familia:' || coalesce(public.fn_sucessor_no_catalogo('anthropic', 'claude-sonnet-5-5'), '(nenhum)');
       rollback;`,
    );
    const lidas = linhas(out);
    const sucessor = lidas.find((l) => l.startsWith("sucessor:"))!;
    expect(sucessor).toMatch(/^sucessor:(claude-sonnet-[0-9-]+|\(nenhum\))$/);
    expect(sucessor).not.toBe("sucessor:claude-sonnet-5");
    // Sem ninguém vivo na família, não há sucessor: o Opus não substitui o Sonnet.
    expect(lidas).toContain("sem-familia:(nenhum)");
  });

  it("sem sucessor, o padrão fica onde está — padrão velho é melhor que nenhum", () => {
    const out = sql(
      `begin;
       update public.ai_models set deprecated_at = now()
        where provider = 'anthropic' and model_id like 'claude-sonnet-%';
       select 'trocas:' || count(*) from public.fn_reparar_padrao_do_catalogo();
       select 'padrao:' || model_id from public.ai_models
        where provider = 'anthropic' and is_default_for_provider;
       rollback;`,
    );
    expect(linhas(out).filter((l) => /^(trocas|padrao):/.test(l))).toEqual([
      "trocas:0",
      "padrao:claude-sonnet-5-5",
    ]);
  });

  it("padrão vivo e sem data de saída não é tocado", () => {
    const out = sql(`select 'trocas:' || count(*) from public.fn_reparar_padrao_do_catalogo();`);
    expect(out.trim()).toBe("trocas:0");
  });

  it("as duas funções não são alcançáveis por anon nem authenticated", () => {
    const out = sql(
      `select p.proname || ':' || r.papel || '=' || has_function_privilege(r.papel, p.oid, 'execute')
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        cross join (values ('anon'), ('authenticated'), ('service_role')) r(papel)
        where n.nspname = 'public'
          and p.proname in ('fn_reparar_padrao_do_catalogo', 'fn_sucessor_no_catalogo')
        order by 1;`,
    );
    expect(linhas(out)).toEqual([
      "fn_reparar_padrao_do_catalogo:anon=false",
      "fn_reparar_padrao_do_catalogo:authenticated=false",
      "fn_reparar_padrao_do_catalogo:service_role=true",
      "fn_sucessor_no_catalogo:anon=false",
      "fn_sucessor_no_catalogo:authenticated=false",
      "fn_sucessor_no_catalogo:service_role=true",
    ]);
  });
});
