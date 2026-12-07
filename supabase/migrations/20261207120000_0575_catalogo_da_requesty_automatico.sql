-- manifest: catálogo da Requesty passa a ser mantido pela sincronização diária, a partir da lista pública dela — as cinco linhas da 0410 são entregues à fonte `requesty` e o provedor ganha um modelo padrão curado (openai/gpt-5.6-luna), para a escolha automática não cair no mais barato de uma lista de centenas
--
-- O QUE ESTAVA ERRADO (medido em 07/12/2026)
--
-- A Requesty publica a própria lista de modelos (`GET
-- https://router.requesty.ai/v1/models`, aberta, sem chave): 799 modelos, com
-- preço, teto de resposta e data de saída. O sistema conhecia CINCO, escritos à
-- mão na migration 0410 e nunca revistos. Dos cinco:
--   • `anthropic/claude-sonnet-4-5` já não estava na lista;
--   • `google/gemini-2.5-flash` tinha a saída anunciada para 01/12/2026;
--   • `openai/gpt-4o-mini` e `openai/gpt-4.1-mini` saem em 14/01/2027.
-- O seletor oferecia os cinco sem nenhum aviso.
--
-- O QUE ESTA MIGRATION FAZ
--
-- 1. As cinco linhas da 0410 passam a pertencer à fonte `requesty`. É o que
--    permite à sincronização (`app/api/v1/cron/sync-model-catalog`) mantê-las:
--    preço e data de saída em dia, e aposentadoria quando a Requesty deixa de
--    listá-las (com a carência de 7 dias da 0574). Nome e descrição em português
--    ficam como estão — a sincronização só escreve fatos.
--
--    Só essas cinco, pelo id. Uma linha `manual` que alguém cadastrou à mão para
--    a Requesty (um modelo privado da conta, que a lista pública não traz)
--    continua de quem a cadastrou e nunca é aposentada por não estar na lista.
--
-- 2. A Requesty ganha um modelo padrão: `openai/gpt-5.6-luna`.
--
--    Sem padrão marcado, quem escolhe o modelo do primeiro agente é a regra "o
--    mais barato que usa ferramentas" (`lib/ai/agents/escolher-modelo.ts`). Com
--    cinco modelos ela escolhia o `openai/gpt-4o-mini`. Com a lista inteira ela
--    escolheria `deepinfra/meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo` — um
--    modelo de 8 bilhões de parâmetros para atender cliente e operar o funil.
--    O padrão curado vence essa regra.
--
--    Por que o Luna e não o `gpt-4o-mini` que era escolhido: o 4o mini sai do
--    ar em 14/01/2027 e a família dele não tem sucessor na lista, então o padrão
--    ficaria órfão em cinco semanas. O GPT-5.6 Luna está na mesma faixa de preço
--    (US$ 0,20 / 1,20 por milhão, contra 0,15 / 0,60), usa ferramentas, enxerga
--    imagem, não tem data de saída e a família continua (`openai/gpt-6-luna`):
--    quando ele for aposentado, `fn_reparar_padrao_do_catalogo()` passa o padrão
--    ao Luna mais novo.
--
--    Vale para o que nasce daqui em diante (organização nova na Requesty,
--    primeira publicação sem modelo escolhido). Organização e agente com modelo
--    já gravado não mudam. Quem já marcou outro padrão para a Requesty fica com
--    o dele.
--
-- Idempotente. Espelhada no apêndice do baseline. Sem coluna e sem função nova.

-- ---------------------------------------------------------------------------
-- 1. as cinco linhas da 0410 passam à fonte da Requesty
-- ---------------------------------------------------------------------------
update public.ai_models
   set source = 'requesty'
 where provider = 'requesty'
   and source = 'manual'
   and model_id in (
     'openai/gpt-4o-mini',
     'openai/gpt-4.1-mini',
     'google/gemini-2.5-flash',
     'anthropic/claude-haiku-4-5',
     'anthropic/claude-sonnet-4-5'
   );

-- ---------------------------------------------------------------------------
-- 2. o padrão curado
-- ---------------------------------------------------------------------------
-- A linha nasce já da fonte `requesty`: se a Requesty deixar de listar o modelo,
-- ele é aposentado e o padrão passa ao sucessor. Como `manual` ele nunca sairia.
-- Preço, contexto e capacidades conferidos na lista em 07/12/2026; a primeira
-- sincronização os põe em dia.
insert into public.ai_models
  (provider, model_id, display_name, description, context_window,
   input_price_per_million_cents, output_price_per_million_cents,
   supports_tools, supports_vision, source)
values
  ('requesty', 'openai/gpt-5.6-luna', 'GPT-5.6 Luna (Requesty)',
   'Rápido e barato, para atendimento de volume. Usa as ferramentas do CRM e enxerga imagem.',
   1050000, 20, 120, true, true, 'requesty')
on conflict (provider, model_id) do nothing;

-- O índice `ai_models_one_default_per_provider` é UNIQUE parcial: só marca se a
-- Requesty ainda não tem padrão — o de quem já escolheu um, ou o sucessor para
-- onde `fn_reparar_padrao_do_catalogo()` já tenha levado este.
update public.ai_models m
   set is_default_for_provider = true
 where m.provider = 'requesty'
   and m.model_id = 'openai/gpt-5.6-luna'
   and m.deprecated_at is null
   and m.retires_at is null
   and not exists (
     select 1 from public.ai_models o
      where o.provider = 'requesty' and o.is_default_for_provider
   );
