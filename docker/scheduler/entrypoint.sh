#!/bin/sh
# Entrypoint do zapsales-scheduler: escreve o crontab e entrega o PID 1 ao crond.
#
# Por que gerar em runtime em vez de assar o arquivo na imagem: o INTERNAL_SECRET
# só existe no .env do cliente, e o busybox crond não expande variáveis dentro da
# linha do cron. Então a expansão acontece aqui, uma vez, no start.
#
# O que MUDOU em relação ao `command:` inline do compose: não há mais
# `apk add --no-cache curl tzdata` a cada start. curl e tzdata vêm na imagem. O
# cron do cliente deixa de depender de a VPS ter internet e de o mirror do Alpine
# estar de pé no momento de um restart — que é justamente o momento em que a
# máquina está se recuperando de alguma coisa.
set -eu

if [ -z "${INTERNAL_SECRET:-}" ]; then
  echo "scheduler: INTERNAL_SECRET vazio — os crons responderiam 401 em silêncio." >&2
  echo "scheduler: confira a chave no .env e suba de novo." >&2
  exit 1
fi

# Constante, não configuração: `app` é o nome do serviço na rede interna do
# compose, e o scheduler não fala com mais nada. A primeira versão disto lia um
# `SCHEDULER_APP_ORIGIN` que o compose nunca repassava e nenhum template
# documentava — controle decorativo, que é pior que controle nenhum: quem o
# encontrasse no código o definiria no `.env` e não veria efeito.
APP_ORIGIN="http://app:3000"

# O crond executa cada linha por `/bin/sh -c`, então o segredo é REAVALIADO pelo
# shell na hora de disparar. Interpolá-lo cru dentro de aspas duplas fazia com
# que um `$` no valor virasse expansão de variável (o header sairia truncado, e
# todo cron responderia 401 em silêncio) e uma crase virasse substituição de
# comando — execução arbitrária a cada minuto. Medido com um segredo hostil: a
# versão com aspas duplas entregava `segfulanoredo/home/fulano…`,
# com o `whoami` EXECUTADO. Aqui o valor vai entre aspas SIMPLES, com as aspas
# simples internas escapadas — dentro delas o sh não interpreta nada.
SEGREDO_SEGURO="$(printf '%s' "$INTERNAL_SECRET" | sed "s/'/'\\\\''/g")"

# minuto|timeout|caminho — uma linha por cron. O caminho vai COMPLETO de
# propósito: o literal `api/v1/cron/<rota>` é o contrato que
# tests/unit/cron-routes-scheduled.test.ts (e mais dois) leem por grep — esse
# teste compara a lista com o diretório app/api/v1/cron, e rota criada sem
# agendamento reprova o CI.
# A agenda do Google entra com DUAS cadências, e elas são diferentes de propósito.
#
# RENOVAÇÃO a cada 10 min: o access_token do Google expira em cerca de 1h, e a
# rodada só renova quem está a menos de 15 min do vencimento. Dez minutos deixa
# pelo menos uma tentativa de folga dentro da janela — a 15 min, um tick atrasado
# já deixaria o token vencer. É barata: só toca conexão perto de expirar, e
# rodada vazia não audita.
#
# SYNC a cada 15 min, e NÃO na mesma cadência. Os custos são diferentes: renovar
# é uma requisição por conexão que está vencendo; sincronizar é uma por
# calendário, sempre. Colar as duas obrigaria a escolher entre renovar raro
# demais (e a agenda morre) ou sincronizar caro demais (e gasta cota do cliente).
#
# ⚠️ E o comentário fica AQUI, fora da string: dentro de CRONS= ele não seria
# comentário, seria DADO — e crase em prosa dentro de aspas duplas o shell
# EXECUTA. Foi o que quebrou o entrypoint na primeira tentativa desta linha.
CRONS="
* * * * *|240|api/v1/cron/prospecting
* * * * *|25|api/v1/cron/agent-dispatcher
* * * * *|25|api/v1/cron/followup-flow-worker
* * * * *|45|api/v1/cron/event-log-drain
* * * * *|25|api/v1/cron/routing-worker
* * * * *|25|api/v1/cron/recover-stuck-messages
* * * * *|25|api/v1/cron/proposta-travada
* * * * *|45|api/v1/cron/webhook-replay
*/5 * * * *|25|api/v1/cron/storage-redaction?limit=50
*/5 * * * *|25|api/v1/cron/snooze-watcher
*/5 * * * *|60|api/v1/cron/handoff-devolucao
# A CAMPANHA. Minuto a minuto, e a rodada manda no máximo uma mensagem por
# número: é o cron que dá a cadência base, e o ritmo da campanha e do canal
# (channel_knobs + pacing_ledger) só sabem torná-la mais lenta.
* * * * *|45|api/v1/cron/campaign-worker
*/5 * * * *|60|api/v1/cron/webhook-log-retention
# A LICENÇA. A cada 5 minutos o cron só LÊ o lembrete proxima_consulta_em; a conversa de verdade com o
# servidor de licenças acontece cerca de 1 vez por hora (variação de ±20 %, sugerida pelo servidor). Cinco
# minutos é o menor intervalo que o contrato aceita entre consultas: depois de uma falha (rede fora, servidor
# em manutenção) a tentativa seguinte não espera uma hora inteira, e nada dá erro enquanto o selo vigente vale.
*/5 * * * *|30|api/v1/cron/licenca-renovar
*/5 * * * *|45|api/v1/cron/channel-health
*/10 * * * *|60|api/v1/cron/contact-avatars
*/10 * * * *|60|api/v1/cron/agenda-google-refresh
*/15 * * * *|90|api/v1/cron/agenda-google-sync
# A IDA. Cadência mais curta que a volta de propósito: quem marcou pela tela
# espera ver o compromisso no celular dele em minutos, e a ida é barata (só
# manda o que mudou). A volta é cara — varre calendário inteiro — e por isso
# roda a cada 15.
*/5 * * * *|60|api/v1/cron/agenda-google-push
# O LEMBRETE. A cada 5 minutos porque a antecedência é escolhida pelo dono no
# tipo de agendamento; uma varredura mais lenta transformaria avisar 30 minutos
# antes em avisar entre 30 e 45 minutos antes. Barato: só olha compromisso
# confirmado, futuro e ainda não avisado.
*/5 * * * *|45|api/v1/cron/agenda-reminder
*/15 * * * *|45|api/v1/cron/agenda-expira-pendentes
*/15 * * * *|60|api/v1/cron/risk-watcher
# O CASO PARADO. De hora em hora, e não a cada 5 minutos: o prazo é de 24h, e
# uma varredura mais frequente só gastaria consulta para descobrir o mesmo nada.
7 * * * *|60|api/v1/cron/case-stale-watcher
*/30 * * * *|60|api/v1/cron/contact-phones
17 * * * *|60|api/v1/cron/contact-proposals-watcher
# Pedido de ação externa do agente sem decisão além do prazo (24 h por padrão) expira. A cada 15 min:
# o prazo é de horas, e o agente só lê o estado do pedido no turno seguinte — quinze minutos de atraso não mudam nada.
*/15 * * * *|30|api/v1/cron/external-tool-requests-expiry
23 * * * *|60|api/v1/cron/followup-sem-agente
# O ANIVERSÁRIO. De hora em hora, e não uma vez ao dia, porque quem decide o
# momento é o relógio de parede de CADA organização: a rodada só age naquela
# cujo fuso marca a hora de parabenizar. Uma varredura diária em UTC felicitaria
# no dia errado metade do mundo e de madrugada boa parte do resto. Barato: quem
# não configurou a automação não chega a ser varrido.
7 * * * *|60|api/v1/cron/contact-birthdays
# A DATA DO FUNIL (#989). Mesma cadência e mesmo motivo do aniversário: de hora
# em hora, e quem decide o momento é o relógio de parede de CADA organização —
# a rodada só age naquela que marca a hora da varredura. Minuto diferente do
# aniversário para as duas não disputarem a mesma batida num self-host pequeno.
23 * * * *|60|api/v1/cron/lead-date-field-due
# #1540 — silêncio e etapa parada: gatilhos por TEMPO (ausência de evento), então
# rodam de hora em hora e a trava no event_log (regra:negócio:âncora) segura a
# repetição enquanto a âncora não mudar. Minuto 37, e não o 23 da data do funil:
# as duas varrem crm_leads e não devem disputar a mesma batida num self-host pequeno.
37 * * * *|60|api/v1/cron/lead-time-triggers
# O canal mudo (doc 11, decisão B): varredura de banco, sem rede, com régua em
# DIAS. Diária e de madrugada porque o estado que ela lê muda em dias — de 5 em
# 5 minutos seriam 288 varreduras para nada, e o aviso chegaria na mesma hora.
50 5 * * *|60|api/v1/cron/canal-mudo-watcher
0 12 * * *|60|api/v1/cron/lgpd-sla-watcher
30 3 * * *|120|api/v1/cron/kb-conversations-batch
# O CATÁLOGO DE MODELOS. Uma vez ao dia: lançamento, preço e aposentadoria de
# modelo mudam em dias. 180 s porque a rodada confere, modelo a modelo, quem o
# fabricante serve com a própria chave (cerca de 60 consultas, 6 por vez, com
# teto de 90 s dentro da rota) — com 60 s a rodada era cortada pela metade.
15 4 * * *|180|api/v1/cron/sync-model-catalog
# O MODELO SAINDO DO AR. Vinte minutos depois da sincronização, para ler o
# catálogo do dia: avisa na Central o agente publicado num modelo com data de
# saída ou fora da lista, e fecha o aviso de quem já trocou. Só banco, sem rede —
# roda mesmo no dia em que a sincronização falhou.
35 4 * * *|60|api/v1/cron/modelo-saindo-do-ar
40 4 * * *|120|api/v1/cron/data-retention
0 8 * * *|60|api/v1/cron/proposal-expiry
30 8 * * *|60|api/v1/cron/proposal-promised-not-created
0 6 * * 0|60|api/v1/cron/proposal-acceptance-rate
20 5 * * *|120|api/v1/cron/media-retention
# AS RECORRÊNCIAS. Uma vez ao dia é o bastante: o que ela gera é uma conta a
# pagar, e a diferença entre nascer às 5h ou às 17h não muda nada para quem paga.
# Barato: uma consulta por instalação, e quem não tem molde nenhum sai na hora.
50 5 * * *|60|api/v1/cron/recurring-entries
"

# CRONTAB_PATH é ponto de injeção do teste (tests/shell/scheduler-entrypoint.test.sh).
# Sem ele este script só seria exercitável dentro de um contêiner — e o único
# artefato executável novo desta entrega ficaria sem gate nenhum, que foi
# exatamente o achado da revisão adversarial.
DESTINO="${CRONTAB_PATH:-/etc/crontabs/root}"

umask 077
: > "$DESTINO"
echo "$CRONS" | while IFS='|' read -r quando timeout rota; do
  [ -n "$rota" ] || continue
  printf '%s curl -fsS -m%s -H '"'"'Authorization: Bearer %s'"'"' "%s/%s" >/dev/null 2>&1\n' \
    "$quando" "$timeout" "$SEGREDO_SEGURO" "$APP_ORIGIN" "$rota" >> "$DESTINO"
done

# A PRIMEIRA SINCRONIZAÇÃO DO CATÁLOGO, sem esperar as 04:15.
#
# Por que existe: a instalação nova nasce só com os modelos semeados no banco, e
# a atualização reaplica esse mesmo banco — quem instala à tarde passaria até
# 16 horas vendo no seletor de modelos uma lista que a rodada diária já sabe
# corrigir. É a primeira tela que o dono abre depois de colar a chave.
#
# Como: uma linha a mais no crontab, que roda a cada minuto ATÉ a rodada dar
# certo e depois não faz mais nada (a marca fica em /tmp, que nasce vazio a cada
# contêiner novo — e contêiner novo é exatamente instalação ou atualização).
#
# São no máximo CINCO tentativas. Erro passageiro (o app ainda subindo, a origem
# engasgando) merece tentar de novo; insistir a cada minuto contra uma origem
# fora do ar ou uma licença bloqueada, não — a diária cobre o resto. O crond do
# busybox não dispara a mesma linha enquanto a batida anterior ainda roda, então
# as tentativas não se empilham.
#
# Fica no crontab, e não num processo solto em segundo plano, porque o crond só
# recolhe os filhos que ele mesmo criou.
# CATALOGO_MARCA_PATH é ponto de injeção do teste, como CRONTAB_PATH: o compose
# não o repassa, e não é configuração.
MARCA_DO_CATALOGO="${CATALOGO_MARCA_PATH:-/tmp/zapsales-catalogo-sincronizado}"
printf '* * * * * [ -e %s ] || { echo x >> %s.tentativas; if curl -fsS -o /dev/null -m180 -H '"'"'Authorization: Bearer %s'"'"' "%s/api/v1/cron/sync-model-catalog" >/dev/null 2>&1 || [ "$(wc -l < %s.tentativas)" -ge 5 ]; then : > %s; fi; }\n' \
  "$MARCA_DO_CATALOGO" "$MARCA_DO_CATALOGO" "$SEGREDO_SEGURO" "$APP_ORIGIN" "$MARCA_DO_CATALOGO" "$MARCA_DO_CATALOGO" >> "$DESTINO"

exec crond -f -l 2
