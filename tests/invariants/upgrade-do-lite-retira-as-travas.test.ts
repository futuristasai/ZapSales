import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_CONTACT_1,
  GOV_CONV_UNASSIGNED,
  GOV_ORG,
  GOV_SESSION,
  lastLine,
  seedGov,
  sql,
} from "./gov-helpers";

/**
 * O UPGRADE DO LITE TIRA AS TRAVAS DO BANCO E NÃO TOCA NOS DADOS.
 *
 * O ZapSales Lite é o mesmo banco do ZapSales com uma diferença: o schema
 * `lite_limites`, com uma função `security definer` e gatilhos `lite_limite_*`
 * em `ai_agents`, `channel_sessions`, `user_organizations` e `organizations`,
 * criados por `fn_garantir_gatilho` (por isso anotados em
 * `private.baseline_objetos`). Acima do limite, a escrita sai com SQLSTATE LT001.
 *
 * Quando o `kit/obter.sh` troca o Lite pelo ZapSales, o `aplicar_schema` roda
 * `kit/sql/retirar-travas-do-lite.sql` antes do baseline. Este arquivo prova,
 * no banco do produto, as três coisas que a issue #8 do Lite (com o critério da
 * #13) cobra:
 *   1. depois da retirada, o 3º agente, o 3º número e a 4ª pessoa entram;
 *   2. `select count(*) from pg_trigger where tgname like 'lite_limite_%'` dá 0;
 *   3. re-aplicar o baseline inteiro em seguida, com ON_ERROR_STOP=1 como o kit
 *      faz, sai limpo e não mexe nos dados.
 *
 * As travas abaixo reproduzem a forma do `supabase/lite-limites.sql` do Lite
 * (função com o mesmo nome, mesmos argumentos, mesmo errcode, gatilhos pelo
 * mesmo `fn_garantir_gatilho`), os quatro: o de `organizations` entra depois do
 * `seedGov`, que cria a organização, como no Lite (a organização nasce antes do limite).
 */

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const RETIRADA = readFileSync(join(process.cwd(), "kit", "sql", "retirar-travas-do-lite.sql"), "utf8");

const TRAVAS_DO_LITE = `
create schema if not exists lite_limites;
revoke all on schema lite_limites from public, anon, authenticated, service_role;

create or replace function lite_limites.recusar_acima_do_limite()
returns trigger language plpgsql security definer set search_path = '' as $f$
declare
  v_recurso text := tg_argv[0];
  v_limite int := tg_argv[1]::int;
  v_coluna text := tg_argv[2];
  v_novo jsonb := to_jsonb(new);
  v_total int;
begin
  if tg_table_name = 'organizations' then
    -- Uma empresa por instalação: conta todas.
    select count(*) into v_total from public.organizations;
  else
    if v_novo ->> v_coluna is not null then
      return new;
    end if;
    execute format('select count(*) from public.%I where organization_id = $1 and %I is null', tg_table_name, v_coluna)
      into v_total using (v_novo ->> 'organization_id')::uuid;
  end if;
  if v_total >= v_limite then
    raise exception 'lite_limit_reached' using errcode = 'LT001',
      detail = format('recurso=%s;limite=%s', v_recurso, v_limite);
  end if;
  return new;
end
$f$;
revoke execute on function lite_limites.recusar_acima_do_limite() from public, anon, authenticated, service_role;

do $zps$ begin perform public.fn_garantir_gatilho('public.ai_agents', 'lite_limite_agentes', $zps_def$
CREATE OR REPLACE TRIGGER "lite_limite_agentes" BEFORE INSERT OR UPDATE OF "archived_at", "organization_id" ON "public"."ai_agents" FOR EACH ROW EXECUTE FUNCTION "lite_limites"."recusar_acima_do_limite"('agentes', '2', 'archived_at');
$zps_def$); end $zps$;

do $zps$ begin perform public.fn_garantir_gatilho('public.channel_sessions', 'lite_limite_numeros', $zps_def$
CREATE OR REPLACE TRIGGER "lite_limite_numeros" BEFORE INSERT OR UPDATE OF "archived_at", "organization_id" ON "public"."channel_sessions" FOR EACH ROW EXECUTE FUNCTION "lite_limites"."recusar_acima_do_limite"('numeros', '2', 'archived_at');
$zps_def$); end $zps$;

do $zps$ begin perform public.fn_garantir_gatilho('public.user_organizations', 'lite_limite_pessoas', $zps_def$
CREATE OR REPLACE TRIGGER "lite_limite_pessoas" BEFORE INSERT OR UPDATE OF "revoked_at", "organization_id" ON "public"."user_organizations" FOR EACH ROW EXECUTE FUNCTION "lite_limites"."recusar_acima_do_limite"('pessoas', '3', 'revoked_at');
$zps_def$); end $zps$;
`;

/** O 4º gatilho vai depois do `seedGov`: no Lite, a organização nasce antes do limite valer para ela. */
const TRAVA_DA_ORGANIZACAO = `
do $zps$ begin perform public.fn_garantir_gatilho('public.organizations', 'lite_limite_organizacoes', $zps_def$
CREATE OR REPLACE TRIGGER "lite_limite_organizacoes" BEFORE INSERT ON "public"."organizations" FOR EACH ROW EXECUTE FUNCTION "lite_limites"."recusar_acima_do_limite"('organizacoes', '1', '');
$zps_def$); end $zps$;
`;

const AGENTE = "dddddddd-2222-4000-8000-000000000001";
const ORGANIZACAO_NOVA = "dddddddd-3333-4000-8000-000000000001";

/** O acervo de um Lite em uso, além do que o `seedGov` já põe: agente, conhecimento, mensagem e agenda. */
const ACERVO_DO_LITE = `
insert into public.ai_agents (id, organization_id, name, system_prompt, kind, is_default)
  values ('${AGENTE}', '${GOV_ORG}', 'Atendente do Lite', 'p', 'mcp_agent', false);
insert into public.ai_knowledge_sources (organization_id, agent_id, source_type, name, status, is_active)
  values ('${GOV_ORG}', '${AGENTE}', 'documento', 'Catálogo', 'ready', true);
insert into public.messages
  (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, sent_at)
  values ('${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', '${GOV_SESSION}', '${GOV_CONTACT_1}', 'text', 'inbound', 'received', 'ai', now());
insert into public.calendar_appointments (organization_id, contact_id, owner_user_id, title, starts_at, ends_at)
  values ('${GOV_ORG}', '${GOV_CONTACT_1}', '${GOV_ADMIN}', 'Consulta', now() + interval '1 day', now() + interval '1 day 30 minutes');
`;

/** Pessoas novas para a 4ª vaga — o `seedGov` já põe 5 na organização. */
const PESSOA_NOVA = "dddddddd-1111-4000-8000-000000000001";

/**
 * Tenta, cada um na sua subtransação e tudo desfeito no fim, criar o 3º agente,
 * o 3º número, mais uma pessoa e uma 2ª empresa. Devolve `recurso=ok` ou `recurso=<sqlstate>`.
 */
function tentarPassarDosLimites(): string {
  const saida = sql(`begin;
    create temporary table desfecho (recurso text, resultado text) on commit drop;
    do $$
    declare i int;
    begin
      begin
        for i in 1..3 loop
          insert into public.ai_agents (organization_id, name, system_prompt, kind, is_default)
            values ('${GOV_ORG}', 'Agente ' || i, 'p', 'mcp_agent', false);
        end loop;
        insert into pg_temp.desfecho values ('agentes', 'ok');
      exception when others then insert into pg_temp.desfecho values ('agentes', sqlstate); end;
      begin
        for i in 1..3 loop
          insert into public.channel_sessions (organization_id, waha_session_name, webhook_secret_encrypted)
            values ('${GOV_ORG}', 'lite-upgrade-' || i, '\\x00'::bytea);
        end loop;
        insert into pg_temp.desfecho values ('numeros', 'ok');
      exception when others then insert into pg_temp.desfecho values ('numeros', sqlstate); end;
      begin
        insert into auth.users (id, email) values ('${PESSOA_NOVA}', 'lite-upgrade@invariant.test');
        insert into public.user_organizations (user_id, organization_id, role, accepted_at)
          values ('${PESSOA_NOVA}', '${GOV_ORG}', 'agent', now());
        insert into pg_temp.desfecho values ('pessoas', 'ok');
      exception when others then insert into pg_temp.desfecho values ('pessoas', sqlstate); end;
      begin
        insert into public.organizations (id, slug, legal_name, display_name)
          values ('${ORGANIZACAO_NOVA}', 'lite-upgrade-2', 'Segunda empresa', 'Segunda');
        insert into pg_temp.desfecho values ('organizacoes', 'ok');
      exception when others then insert into pg_temp.desfecho values ('organizacoes', sqlstate); end;
    end $$;
    select string_agg(recurso || '=' || resultado, ' ' order by recurso) from pg_temp.desfecho;
    rollback;`);
  return lastLine(saida.replace(/\nROLLBACK$/, ""));
}

function gatilhosDoLite(): string {
  return lastLine(sql(`select count(*) from pg_trigger where tgname like 'lite_limite_%';`));
}

function registroDoLite(): string {
  return lastLine(sql(`select count(*) from private.baseline_objetos where nome like 'lite_limite_%';`));
}

/** O que o upgrade promete preservar, numa linha. */
function dadosDaOrganizacao(): string {
  return lastLine(
    sql(`select (select count(*) from public.contacts where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.conversations where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.user_organizations where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.channel_sessions where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.crm_leads where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.messages where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.ai_agents where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.ai_knowledge_sources where organization_id = '${GOV_ORG}')
         || '|' || (select count(*) from public.calendar_appointments where organization_id = '${GOV_ORG}');`),
  );
}

beforeAll(() => {
  seedGov();
  sql(ACERVO_DO_LITE);
  sql(TRAVAS_DO_LITE);
  sql(TRAVA_DA_ORGANIZACAO);
}, 60_000);

afterAll(() => {
  // Rede de segurança: um caso que falhe no meio não deixa trava para trás.
  sql(RETIRADA);
});

describe("upgrade do Lite: retirar as travas e re-aplicar o baseline", () => {
  it("controle: com as travas do Lite, o 3º agente, o 3º número, a 4ª pessoa e a 2ª empresa são recusados", () => {
    // Sem este controle, travas que deixassem de recusar (fixture errada) fariam
    // o caso de baixo passar sem a retirada fazer nada.
    expect(gatilhosDoLite()).toBe("4");
    expect(registroDoLite()).toBe("4");
    expect(tentarPassarDosLimites()).toBe("agentes=LT001 numeros=LT001 organizacoes=LT001 pessoas=LT001");
  });

  it(
    "a retirada tira gatilhos, função e registro; o baseline re-aplicado em seguida sai limpo e não toca nos dados",
    () => {
      const antes = dadosDaOrganizacao();
      // Mensagem, agente, conhecimento e agenda existem: comparar zero com zero não provaria nada.
      expect(antes.split("|").slice(-4), "o acervo do Lite não foi semeado").toEqual(["1", "1", "1", "1"]);

      sql(RETIRADA);
      // Rodar de novo é o que acontece em toda atualização seguinte do ZapSales.
      sql(RETIRADA);

      expect(gatilhosDoLite(), "o critério da #13: nenhum gatilho lite_limite_* depois do upgrade").toBe("0");
      expect(registroDoLite()).toBe("0");
      expect(lastLine(sql(`select count(*) from pg_namespace where nspname = 'lite_limites';`))).toBe("0");
      expect(dadosDaOrganizacao(), "a retirada mexeu nos dados").toBe(antes);

      // O kit aplica o baseline logo depois, com ON_ERROR_STOP=1.
      const r = spawnSync(
        "docker",
        [
          "exec",
          "-i",
          "-e",
          "PGOPTIONS=-c client_min_messages=warning",
          process.env.TEST_DB_CONTAINER!,
          "psql",
          "-U",
          "postgres",
          "-d",
          "postgres",
          "-v",
          "ON_ERROR_STOP=1",
          "-q",
          "-f",
          "-",
        ],
        { input: BASELINE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      );
      expect(r.error, "não consegui rodar o psql no contêiner").toBeUndefined();
      expect(r.status, `o baseline não re-aplicou depois da retirada:\n${r.stderr.slice(-2000)}`).toBe(0);

      expect(gatilhosDoLite(), "o baseline trouxe de volta um gatilho do Lite").toBe("0");
      expect(dadosDaOrganizacao(), "re-aplicar o baseline mexeu nos dados").toBe(antes);
      expect(tentarPassarDosLimites()).toBe("agentes=ok numeros=ok organizacoes=ok pessoas=ok");
    },
    300_000,
  );
});
