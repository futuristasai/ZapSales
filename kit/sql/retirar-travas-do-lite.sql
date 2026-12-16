-- O upgrade do ZapSales Lite para o ZapSales (issue #8 do zapsales-lite): tira as travas dos limites do Lite.
--
-- O banco do Lite é o banco do ZapSales (o mesmo baseline) com UM acréscimo: o schema `lite_limites`, com a
-- função `lite_limites.recusar_acima_do_limite` e os gatilhos `lite_limite_*` em `ai_agents`,
-- `channel_sessions`, `user_organizations` e `organizations`. Eles recusam o 3º agente, o 3º número, a 4ª
-- pessoa e a 2ª empresa (SQLSTATE LT001). O ZapSales não tem esses limites: sem tirá-los, quem comprou o
-- upgrade continuaria limitado como no Lite.
--
-- O kit do ZapSales aplica este arquivo ANTES do baseline, a cada rodada (`aplicar_schema`,
-- kit/lib/stack.sh). Numa instalação que nunca foi Lite ele não encontra nada e não faz nada: o schema não
-- existe e nenhuma linha casa. Por isso não depende de saber se a instalação veio do Lite — vale também para
-- uma rodada que parou no meio do upgrade e para a restauração de um backup feito no Lite.
--
-- `cascade` porque os gatilhos dependem da função do schema: derrubar o schema leva os gatilhos junto, e
-- nada além deles (nenhuma tabela do ZapSales depende de `lite_limites`).
--
-- O registro `private.baseline_objetos` guardava a impressão desses gatilhos (o Lite os criava por
-- `fn_garantir_gatilho`). Sobrar ali não quebraria nada — o registro não é fonte de verdade —, mas é linha de
-- objeto que não existe mais. Banco anterior ao registro não tem a tabela: daí a pergunta antes.

drop schema if exists lite_limites cascade;

do $retirar$
begin
  if to_regclass('private.baseline_objetos') is not null then
    delete from private.baseline_objetos where nome like 'lite\_limite\_%';
  end if;
end
$retirar$;
