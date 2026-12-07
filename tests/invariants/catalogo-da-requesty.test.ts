/**
 * O CATÁLOGO DA REQUESTY É DA SINCRONIZAÇÃO — E A ATUALIZAÇÃO DO SISTEMA NÃO
 * DESFAZ O QUE ELA FEZ (migration 0575, issue #385).
 *
 * As cinco linhas da Requesty eram `source = 'manual'` (migration 0410): escritas
 * à mão e nunca revistas. A 0575 as entrega à fonte `requesty`, que a
 * sincronização diária mantém a partir da lista pública do provedor, e dá ao
 * provedor um modelo padrão curado — sem ele, a escolha automática cairia no
 * mais barato de uma lista de centenas.
 *
 * O que o BANCO precisa entregar, medido no Postgres nascido do `baseline.sql`
 * (o que o self-hoster recebe):
 *
 *  1. as cinco linhas chegam com o dono certo, na instalação e na atualização;
 *  2. o provedor tem exatamente um padrão, vivo;
 *  3. reaplicar o baseline — é o que TODA atualização faz — não ressuscita o que
 *     a sincronização aposentou, não devolve as linhas à curadoria e não troca o
 *     padrão que alguém escolheu.
 *
 * Os blocos são lidos do `baseline.sql` e reaplicados dentro de uma transação
 * desfeita no fim: é o mesmo texto que a atualização roda.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const BASELINE = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");

/** O bloco do apêndice que começa em `cabecalho`, até o próximo bloco. */
function bloco(cabecalho: string): string {
  const inicio = BASELINE.indexOf(cabecalho);
  if (inicio === -1) throw new Error(`bloco não encontrado no baseline: ${cabecalho}`);
  const resto = BASELINE.slice(inicio + cabecalho.length);
  const fim = [resto.indexOf("\n-- ---- "), resto.indexOf("\nnotify pgrst")]
    .filter((i) => i !== -1)
    .sort((a, b) => a - b)[0];
  return cabecalho + (fim === undefined ? resto : resto.slice(0, fim));
}

const BLOCO_0410 = bloco("-- ---- Catálogo da Requesty (migration 0410) ----");
const BLOCO_0575 = bloco(
  "-- ---- catálogo da Requesty mantido pela sincronização diária (migration 0575) ----",
);
/** O que a atualização do sistema roda, na ordem em que roda. */
const A_ATUALIZACAO = `${BLOCO_0410}\n${BLOCO_0575}`;

const CINCO = [
  "anthropic/claude-haiku-4-5",
  "anthropic/claude-sonnet-4-5",
  "google/gemini-2.5-flash",
  "openai/gpt-4.1-mini",
  "openai/gpt-4o-mini",
];

const linhas = (out: string) =>
  out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
const com = (out: string, prefixo: string) => linhas(out).filter((l) => l.startsWith(prefixo));

describe("os blocos lidos do baseline são os que a atualização roda (controles)", () => {
  it("o bloco da 0410 semeia as cinco linhas e nada além dele veio junto", () => {
    expect(BLOCO_0410).toContain("insert into public.ai_models");
    for (const id of CINCO) expect(BLOCO_0410).toContain(`'${id}'`);
    expect(BLOCO_0410).not.toContain("interface_settings");
  });

  it("o bloco da 0575 troca o dono, semeia o padrão e o marca", () => {
    expect(BLOCO_0575).toContain("set source = 'requesty'");
    expect(BLOCO_0575).toContain("'openai/gpt-5.6-luna'");
    expect(BLOCO_0575).toContain("set is_default_for_provider = true");
    expect(BLOCO_0575).not.toContain("notify pgrst");
  });

  it("o bloco da 0575 vem DEPOIS do da 0410 — numa instalação nova é ele quem dá o dono às cinco", () => {
    expect(BASELINE.indexOf(BLOCO_0575)).toBeGreaterThan(BASELINE.indexOf(BLOCO_0410));
  });
});

describe("catálogo da Requesty (0575)", () => {
  it("as cinco linhas da 0410 são da fonte `requesty`", () => {
    const out = sql(
      `select model_id || '=' || source from public.ai_models
        where provider = 'requesty' and model_id <> 'openai/gpt-5.6-luna'
        order by 1;`,
    );
    expect(linhas(out)).toEqual(CINCO.map((id) => `${id}=requesty`));
  });

  it("nenhuma linha da Requesty ficou com a curadoria como dona", () => {
    const out = sql(
      `select model_id from public.ai_models where provider = 'requesty' and source = 'manual';`,
    );
    expect(linhas(out)).toEqual([]);
  });

  it("o padrão é o GPT-5.6 Luna: um só, vivo, sem data de saída, com ferramentas e preço", () => {
    const out = sql(
      `select model_id || '|' || source || '|' || (deprecated_at is null) || '|' ||
              (retires_at is null) || '|' || supports_tools || '|' ||
              input_price_per_million_cents || '/' || output_price_per_million_cents
         from public.ai_models
        where provider = 'requesty' and is_default_for_provider;`,
    );
    expect(linhas(out)).toEqual(["openai/gpt-5.6-luna|requesty|true|true|true|20/120"]);
  });

  it("o preço do padrão é o mesmo do GPT-5.6 Luna vendido direto pela OpenAI", () => {
    // Mesmo modelo, dois caminhos. Se um dia divergirem na semente, alguém
    // atualizou um lado só.
    const out = sql(
      `select provider || '=' || input_price_per_million_cents || '/' || output_price_per_million_cents
         from public.ai_models
        where (provider = 'requesty' and model_id = 'openai/gpt-5.6-luna')
           or (provider = 'openai' and model_id = 'gpt-5.6-luna')
        order by 1;`,
    );
    expect(linhas(out)).toEqual(["openai=20/120", "requesty=20/120"]);
  });
});

describe("a atualização do sistema não desfaz a sincronização", () => {
  it("modelo que a sincronização aposentou continua aposentado, e da fonte `requesty`", () => {
    const out = sql(
      `begin;
       -- O que a primeira rodada faz: aposenta o que saiu do ar, marca o ausente.
       update public.ai_models set deprecated_at = now()
        where provider = 'requesty' and model_id = 'google/gemini-2.5-flash';
       update public.ai_models set missing_since = now()
        where provider = 'requesty' and model_id = 'anthropic/claude-sonnet-4-5';
       ${A_ATUALIZACAO}
       select 'linha:' || model_id || '|' || source || '|' || (deprecated_at is null) || '|' ||
              (missing_since is null)
         from public.ai_models
        where provider = 'requesty'
          and model_id in ('google/gemini-2.5-flash', 'anthropic/claude-sonnet-4-5')
        order by 1;
       rollback;`,
    );
    expect(com(out, "linha:")).toEqual([
      "linha:anthropic/claude-sonnet-4-5|requesty|true|false",
      "linha:google/gemini-2.5-flash|requesty|false|true",
    ]);
  });

  it("reaplicar não cria linha, não duplica o padrão e não muda o dono de ninguém", () => {
    const retrato = `select 'r:' || model_id || '|' || source || '|' || is_default_for_provider
                       from public.ai_models where provider = 'requesty' order by 1;`;
    const out = sql(
      `begin;
       ${retrato}
       select 'corte';
       ${A_ATUALIZACAO}
       ${A_ATUALIZACAO}
       ${retrato}
       rollback;`,
    );
    const todas = linhas(out);
    const corte = todas.indexOf("corte");
    expect(corte).toBeGreaterThan(0);
    const antes = todas.slice(0, corte).filter((l) => l.startsWith("r:"));
    const depois = todas.slice(corte + 1).filter((l) => l.startsWith("r:"));
    expect(antes).toHaveLength(6);
    expect(depois).toEqual(antes);
  });

  it("o padrão que alguém escolheu não é trocado pelo curado", () => {
    const out = sql(
      `begin;
       update public.ai_models set is_default_for_provider = false where provider = 'requesty';
       update public.ai_models set is_default_for_provider = true
        where provider = 'requesty' and model_id = 'anthropic/claude-haiku-4-5';
       ${A_ATUALIZACAO}
       select 'padrao:' || model_id from public.ai_models
        where provider = 'requesty' and is_default_for_provider order by 1;
       rollback;`,
    );
    expect(com(out, "padrao:")).toEqual(["padrao:anthropic/claude-haiku-4-5"]);
  });

  it("o curado aposentado NÃO volta a ser marcado como padrão", () => {
    const out = sql(
      `begin;
       update public.ai_models set is_default_for_provider = false where provider = 'requesty';
       update public.ai_models set deprecated_at = now()
        where provider = 'requesty' and model_id = 'openai/gpt-5.6-luna';
       ${A_ATUALIZACAO}
       select 'padroes:' || count(*) from public.ai_models
        where provider = 'requesty' and is_default_for_provider;
       select 'luna:' || (deprecated_at is null) from public.ai_models
        where provider = 'requesty' and model_id = 'openai/gpt-5.6-luna';
       rollback;`,
    );
    expect(com(out, "padroes:")).toEqual(["padroes:0"]);
    expect(com(out, "luna:")).toEqual(["luna:false"]);
  });

  it("com data de saída anunciada, o curado também não é marcado", () => {
    const out = sql(
      `begin;
       update public.ai_models set is_default_for_provider = false where provider = 'requesty';
       update public.ai_models set retires_at = now() + interval '20 days'
        where provider = 'requesty' and model_id = 'openai/gpt-5.6-luna';
       ${A_ATUALIZACAO}
       select 'padroes:' || count(*) from public.ai_models
        where provider = 'requesty' and is_default_for_provider;
       rollback;`,
    );
    expect(com(out, "padroes:")).toEqual(["padroes:0"]);
  });

  it("linha cadastrada à mão, fora das cinco, continua de quem a cadastrou", () => {
    const out = sql(
      `begin;
       insert into public.ai_models
         (provider, model_id, display_name, input_price_per_million_cents,
          output_price_per_million_cents, supports_tools, source)
       values ('requesty', 'minha-conta/modelo-privado', 'Modelo privado', 10, 20, true, 'manual');
       ${A_ATUALIZACAO}
       select 'dono:' || source from public.ai_models
        where provider = 'requesty' and model_id = 'minha-conta/modelo-privado';
       rollback;`,
    );
    expect(com(out, "dono:")).toEqual(["dono:manual"]);
  });
});

describe("o padrão da Requesty segue a família, como o dos fabricantes", () => {
  it("o Luna aposentado passa ao Luna mais novo que a sincronização trouxe", () => {
    const out = sql(
      `begin;
       insert into public.ai_models
         (provider, model_id, display_name, input_price_per_million_cents,
          output_price_per_million_cents, supports_tools, source)
       values
         ('requesty', 'openai/gpt-6-luna', 'openai/gpt-6-luna', 10, 50, true, 'requesty'),
         -- Outra faixa de preço do mesmo modelo é OUTRA família: não é sucessor.
         ('requesty', 'openai/gpt-6.2-luna:flex', 'openai/gpt-6.2-luna:flex', 5, 25, true, 'requesty'),
         ('requesty', 'openai/gpt-6.2-terra', 'openai/gpt-6.2-terra', 200, 1200, true, 'requesty');
       update public.ai_models set deprecated_at = now()
        where provider = 'requesty' and model_id = 'openai/gpt-5.6-luna';
       select 'troca:' || provider || '|' || previous_model || '|' || new_model
         from public.fn_reparar_padrao_do_catalogo();
       select 'padrao:' || model_id from public.ai_models
        where provider = 'requesty' and is_default_for_provider;
       rollback;`,
    );
    expect(com(out, "troca:")).toEqual(["troca:requesty|openai/gpt-5.6-luna|openai/gpt-6-luna"]);
    expect(com(out, "padrao:")).toEqual(["padrao:openai/gpt-6-luna"]);
  });

  it("sem outro Luna no catálogo, o padrão fica onde está", () => {
    const out = sql(
      `begin;
       update public.ai_models set deprecated_at = now()
        where provider = 'requesty' and model_id = 'openai/gpt-5.6-luna';
       select 'trocas:' || count(*) from public.fn_reparar_padrao_do_catalogo();
       select 'padrao:' || model_id from public.ai_models
        where provider = 'requesty' and is_default_for_provider;
       rollback;`,
    );
    expect(com(out, "trocas:")).toEqual(["trocas:0"]);
    expect(com(out, "padrao:")).toEqual(["padrao:openai/gpt-5.6-luna"]);
  });
});
