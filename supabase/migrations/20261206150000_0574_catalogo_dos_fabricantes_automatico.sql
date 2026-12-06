-- manifest: catálogo de OpenAI, Google, Anthropic e DeepSeek passa a ser mantido pela sincronização diária (preço, capacidades, data de saída) — colunas retires_at, missing_since e cache_read_price_per_million_cents em ai_models, linhas curadas entregues às fontes dos fabricantes, gemini-2.0-flash (desligado em 01/06/2026) aposentado, padrão do Google no gemini-3.6-flash, e fn_reparar_padrao_do_catalogo para o padrão seguir a família quando o modelo padrão é aposentado
--
-- O QUE ESTAVA ERRADO (medido na produção em 06/12/2026)
--
-- O seletor "Modelo" do agente lê só `ai_models`. As linhas de OpenAI, Google e
-- DeepSeek vinham só de migration, e as da Anthropic só ganhavam linha NOVA
-- pela sincronização — as curadas nunca eram revistas. O efeito:
--   • OpenAI sem a família GPT-6 (sete modelos); Google sem o Gemini 4 inteiro;
--   • `gemini-2.0-flash` oferecido seis meses depois de o Google desligá-lo;
--   • `gpt-5` e `gpt-5-mini` oferecidos, sem aviso, a 5 dias de sair do ar;
--   • o padrão do Google (`gemini-3.5-flash`) é um id que o Google já atende
--     entregando OUTRO modelo, o 3.6 Flash;
--   • preço errado em 5 linhas (`gpt-5` a US$ 5/40, custa 1,25/10; DeepSeek V4
--     Pro a 0,44/0,87, custa 0,66/1,98).
--
-- O QUE ESTA MIGRATION FAZ
--
-- 1. Três colunas em `ai_models`:
--      retires_at    — a data que o fabricante anunciou para desligar o modelo;
--      missing_since — desde quando a origem não traz a linha (carência de 7
--                      dias antes de aposentar: indisponibilidade de um dia da
--                      lista pública não pode esconder um modelo que funciona);
--      cache_read_price_per_million_cents — preço do token lido do cache. Sem
--                      ele, modelo que a tabela de `pricing.ts` não conhece era
--                      cobrado com o cache a preço cheio: 20× a mais no GPT-6.2
--                      Sol, e o teto de orçamento disparava cedo demais.
--    As particularidades de cada modelo (níveis de raciocínio aceitos, se
--    recusa temperatura, teto de resposta) vão em `metadata.capabilities`, lidas
--    só por `lib/ai/catalogo/particularidades.ts`.
--
-- 2. As linhas curadas de conversa de OpenAI, Google, Anthropic e DeepSeek
--    passam a pertencer à fonte do fabricante (`source = 'openrouter-<fab>'`).
--    É o que permite à sincronização aposentar a que o fabricante desligou.
--    O texto curado (nome, descrição) e o padrão do provedor NÃO mudam: a
--    sincronização só escreve fatos. O modelo de embedding fica `manual`.
--
--    ⚠️ PARA QUEM ESCREVER A PRÓXIMA MIGRATION DE CATÁLOGO: uma linha semeada
--    com `source = 'manual'` (o default) é entregue à sincronização na próxima
--    atualização, e ela aposenta o que a lista pública não trouxer por 7 dias.
--    Para semear um modelo que a lista pública AINDA não tem e mantê-lo fora da
--    automação, grave outro valor em `source` (por exemplo `'curadoria'`): a
--    sincronização nunca toca em linha de origem que ela não conhece.
--
-- 3. `gemini-2.0-flash` é aposentado: o Google o desligou em 01/06/2026.
--
-- 4. O padrão do Google passa do `gemini-3.5-flash` para o `gemini-3.6-flash`,
--    que esta migration semeia (US$ 0,75 / 3,75 por milhão). Não muda o que o
--    Google entrega — ele já responde com o 3.6 Flash a quem pede o 3.5 —, só
--    passa a dizer o nome certo e o preço certo. Agente com modelo já gravado
--    não muda.
--
-- 5. `fn_reparar_padrao_do_catalogo()`: se o modelo padrão de um provedor foi
--    aposentado (ou ganhou data de saída), o padrão passa ao mais novo da MESMA
--    família (`gpt-5.6-terra` → o `-terra` mais novo). Escolher o padrão segue
--    sendo decisão de gente; a função só impede que o padrão aponte para um
--    modelo que está saindo. Chamada pelo cron `sync-model-catalog` e no fim do
--    apêndice do baseline — o baseline reaplica, a cada atualização, os padrões
--    das migrations 0104 e 0568, e sem a chamada o padrão voltaria a um modelo
--    aposentado até a sincronização do dia seguinte.
--
-- Idempotente. Espelhada no apêndice do baseline.

-- ---------------------------------------------------------------------------
-- 1. colunas
-- ---------------------------------------------------------------------------
alter table public.ai_models add column if not exists retires_at timestamptz;
alter table public.ai_models add column if not exists missing_since timestamptz;
alter table public.ai_models add column if not exists cache_read_price_per_million_cents integer;

comment on column public.ai_models.retires_at is
  'Migration 0574: a data que o fabricante anunciou para desligar o modelo. Nulo = sem anúncio. Passada a data, a sincronização o aposenta (deprecated_at) sem esperar carência.';
comment on column public.ai_models.missing_since is
  'Migration 0574: desde quando a origem não traz esta linha. Nulo = veio na última sincronização. Linha de fabricante ausente por 7 dias seguidos é aposentada.';
comment on column public.ai_models.cache_read_price_per_million_cents is
  'Migration 0574: preço, em centavos por milhão, do token de entrada lido do cache. Nulo = a origem não informa (o custo cai na regra conservadora de pricing.ts).';
comment on column public.ai_models.source is
  'Migration 0127, revista na 0574: ''manual'' (semeada por migration) ou o nome do sincronizador (''openrouter'', ''openrouter-openai'', ''openrouter-google'', ''openrouter-anthropic-v2'', ''openrouter-deepseek''). As fontes dos fabricantes adotam as linhas ''manual'' do seu provedor; nenhuma fonte toca em linha de outra origem.';

-- ---------------------------------------------------------------------------
-- 2. o Gemini 3.6 Flash, que vira o padrão do Google
--
-- `do nothing` no conflito: se a sincronização já trouxe a linha, ela está mais
-- em dia do que este literal.
-- ---------------------------------------------------------------------------
insert into public.ai_models
  (provider, model_id, display_name, description, context_window,
   input_price_per_million_cents, output_price_per_million_cents,
   supports_tools, supports_vision, source)
values
  ('google', 'gemini-3.6-flash', 'Gemini 3.6 Flash',
   'Rápido e barato, com contexto muito longo. É o que o Google entrega hoje a quem pede o 3.5 Flash.',
   1048576, 75, 375, true, true, 'openrouter-google')
on conflict (provider, model_id) do nothing;

insert into public.ai_pricing
  (model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens, notes)
values
  ('gemini-3.6-flash', 75, 375, 'catálogo 0574')
on conflict (model) do nothing;

-- ---------------------------------------------------------------------------
-- 3. modelo que o fabricante já desligou
-- ---------------------------------------------------------------------------
update public.ai_models
   set deprecated_at = now()
 where provider = 'google' and model_id = 'gemini-2.0-flash' and deprecated_at is null;

-- ---------------------------------------------------------------------------
-- 4. as linhas curadas de conversa passam à fonte do fabricante
-- ---------------------------------------------------------------------------
update public.ai_models set source = 'openrouter-openai'
 where provider = 'openai' and source = 'manual' and not supports_embedding;
update public.ai_models set source = 'openrouter-google'
 where provider = 'google' and source = 'manual' and not supports_embedding;
-- A Anthropic muda de nome de fonte (`-v2`), e as linhas que a fonte antiga já
-- mantinha vêm junto: assim o código da versão anterior, se voltar, não acha
-- linha nenhuma que reconheça como sua (ver `lib/ai/catalogo/anthropic.ts`).
update public.ai_models set source = 'openrouter-anthropic-v2'
 where provider = 'anthropic' and source in ('manual', 'openrouter-anthropic') and not supports_embedding;
update public.ai_models set source = 'openrouter-deepseek'
 where provider = 'deepseek' and source = 'manual' and not supports_embedding;

-- ---------------------------------------------------------------------------
-- 5. o padrão segue a família
-- ---------------------------------------------------------------------------

-- O modelo vivo mais novo da MESMA família de `p_model_id`, no mesmo provedor.
-- Família = o id sem os números de versão: `gpt-5.6-terra` e `gpt-6.1-terra`
-- viram `gpt-#-terra`; `claude-sonnet-5` e `claude-sonnet-5-5`, `claude-sonnet-#`;
-- `gemini-3.5-flash` e `gemini-3.5-flash-lite` são famílias DIFERENTES.
-- Nulo quando não há sucessor — quem chama decide o que fazer sem ele.
create or replace function public.fn_sucessor_no_catalogo(p_provider text, p_model_id text)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select m.model_id
    from public.ai_models m
   where m.provider = p_provider
     and m.model_id <> p_model_id
     and m.deprecated_at is null
     and m.retires_at is null
     and m.supports_tools
     and m.input_price_per_million_cents is not null
     and m.output_price_per_million_cents is not null
     and regexp_replace(m.model_id, '[0-9]+([.-][0-9]+)*', '#', 'g')
       = regexp_replace(p_model_id, '[0-9]+([.-][0-9]+)*', '#', 'g')
   order by coalesce((regexp_match(m.model_id, '([0-9]{1,6})'))[1]::int, 0) desc,
            coalesce((regexp_match(m.model_id, '[0-9]{1,6}[.-]([0-9]{1,6})'))[1]::int, 0) desc,
            m.model_id desc
   limit 1
$$;

revoke execute on function public.fn_sucessor_no_catalogo(text, text) from public, anon, authenticated;
grant  execute on function public.fn_sucessor_no_catalogo(text, text) to service_role;

-- Para cada provedor cujo padrão foi aposentado ou tem data de saída: o padrão
-- passa ao sucessor da família. Devolve uma linha por troca feita. Sem sucessor,
-- nada muda (e nada é devolvido): um padrão velho ainda é melhor que nenhum.
create or replace function public.fn_reparar_padrao_do_catalogo()
returns table (provider text, previous_model text, new_model text)
language plpgsql
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  r record;
  v_sucessor text;
begin
  for r in
    select m.provider as provedor, m.model_id as modelo
      from public.ai_models m
     where m.is_default_for_provider
       and (m.deprecated_at is not null or m.retires_at is not null)
     order by m.provider
  loop
    v_sucessor := public.fn_sucessor_no_catalogo(r.provedor, r.modelo);
    if v_sucessor is null then
      continue;
    end if;
    -- O índice `ai_models_one_default_per_provider` é UNIQUE parcial e imediato:
    -- limpar o anterior vem ANTES de marcar o novo.
    update public.ai_models m set is_default_for_provider = false
     where m.provider = r.provedor and m.is_default_for_provider;
    update public.ai_models m set is_default_for_provider = true
     where m.provider = r.provedor and m.model_id = v_sucessor;
    provider := r.provedor;
    previous_model := r.modelo;
    new_model := v_sucessor;
    return next;
  end loop;
end
$$;

revoke execute on function public.fn_reparar_padrao_do_catalogo() from public, anon, authenticated;
grant  execute on function public.fn_reparar_padrao_do_catalogo() to service_role;

-- A atualização reaplica os blocos antigos deste arquivo, e alguns deles devolvem
-- `deprecated_at = null` a linhas que a sincronização já tinha aposentado. O que
-- já tinha vencido — pela data de saída ou pela carência de sete dias — volta a
-- sair aqui, sem esperar a próxima rodada (e antes de o padrão ser conferido).
update public.ai_models
   set deprecated_at = now()
 where deprecated_at is null
   and provider in ('openai', 'google', 'anthropic', 'deepseek')
   and source like 'openrouter-%'
   and (retires_at <= now() - interval '1 day' or missing_since <= now() - interval '7 days');

-- O padrão do Google. As migrations 0104 e o baseline marcam `gemini-3.5-flash`;
-- esta passa o padrão ao 3.6 Flash enquanto ele estiver vivo e, quando não
-- estiver mais, ao mais novo da família — nunca de volta ao 3.5, que o Google
-- só atende redirecionando.
do $$
declare
  v_destino text;
begin
  if exists (
    select 1 from public.ai_models m
     where m.provider = 'google' and m.model_id = 'gemini-3.5-flash' and m.is_default_for_provider
  ) then
    select m.model_id into v_destino
      from public.ai_models m
     where m.provider = 'google' and m.model_id = 'gemini-3.6-flash'
       and m.deprecated_at is null and m.retires_at is null;
    if v_destino is null then
      v_destino := public.fn_sucessor_no_catalogo('google', 'gemini-3.5-flash');
    end if;
    if v_destino is not null then
      update public.ai_models m set is_default_for_provider = false
       where m.provider = 'google' and m.is_default_for_provider;
      update public.ai_models m set is_default_for_provider = true
       where m.provider = 'google' and m.model_id = v_destino;
    end if;
  end if;
  -- E o reparo geral, para os outros provedores e para as atualizações futuras.
  perform public.fn_reparar_padrao_do_catalogo();
end
$$;

notify pgrst, 'reload schema';
