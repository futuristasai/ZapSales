#!/usr/bin/env bash
# Gate do upgrade do ZapSales Lite para o ZapSales pelo kit/obter.sh (issue #8 do zapsales-lite).
#
# Na VPS do Lite, /opt/zapsales não é um repositório: é o pacote de instalação do Lite (o kit dele, o
# compose e o baseline) mais o .env. O banco mora em volumes do Docker com o nome do projeto `zapsales`, o
# mesmo nos dois produtos, então trocar a pasta não toca nos dados. O que este arquivo cobra:
#
#  1. NADA MUDA ANTES DE A COMPRA DO ZAPSALES VALER. Sem a compra, com a compra recusada, com o servidor de
#     licenças fora do ar ou com o download do ZapSales falhando, o Lite fica exatamente como estava, e o
#     programa do servidor do Lite volta a rodar.
#  2. O .ENV FICA (é ele que guarda a senha do banco, as chaves e o INSTALACAO_ID); o pacote do Lite vira
#     cópia em /var/backups/zapsales, e o kit do ZapSales recebe a MARCA do upgrade.
#  3. A COMPRA NÃO VAI PARA A LINHA DE COMANDO, e a credencial que o servidor devolve não fica em lugar nenhum
#     (quem grava a do ZapSales é o kit, pela ativação de sempre).
#
# Programas falsos no PATH (git, curl, systemctl) registram o que o obter.sh pediu e respondem o que o
# GitHub e o servidor de licenças responderiam.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
REPO_DIR="$(pwd)"

fail=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ok()  { printf '  ✓ %s\n' "$1"; }
nok() { printf '  ✗ %s\n' "$1"; fail=1; }
igual() { if [ "$2" = "$3" ]; then ok "$1"; else nok "$1 — esperado [$2], veio [$3]"; fi; }
contem()  { if grep -qF -- "$2" "$3" 2>/dev/null; then ok "$1"; else nok "$1 — não achei [$2] em $3"; fi; }
ausente() { if grep -qF -- "$2" "$3" 2>/dev/null; then nok "$1 — achei [$2] em $3"; else ok "$1"; fi; }
existe()  { if [ -e "$2" ]; then ok "$1"; else nok "$1 — $2 não existe"; fi; }
nao_existe() { if [ -e "$2" ]; then nok "$1 — $2 existe"; else ok "$1"; fi; }

EMAIL='comprador.do.zapsales@exemplo.com'
CODIGO='HP11112222333344'
ID='3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'
CREDENCIAL='zpl_CredencialQueNaoPodeFicar123'

# ─── os programas falsos ─────────────────────────────────────────────────────
mkdir -p "$TMP/bin"
cat > "$TMP/bin/git" <<'FALSO'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_DIR/git"
if [ "${1:-}" = "clone" ]; then
  [ "${FAKE_GIT_FALHA:-}" != "1" ] || { echo "fatal: unable to access" >&2; exit 128; }
  destino="${!#}"
  mkdir -p "$destino/.git" "$destino/kit/lib"
  printf '#!/usr/bin/env bash\necho kit do zapsales\n' > "$destino/kit/instalar.sh"
  : > "$destino/kit/lib/licenca.sh"
  if [ "${FAKE_GIT_ANTIGO:-}" != "1" ]; then mkdir -p "$destino/kit/sql" && : > "$destino/kit/sql/retirar-travas-do-lite.sql"; fi
  exit 0
fi
exit 0
FALSO
cat > "$TMP/bin/curl" <<'FALSO'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$FAKE_DIR/curl-argv"
saida=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) saida="$2"; shift ;;
    --data-binary) [ "$2" != "@-" ] || cat > "$FAKE_DIR/corpo" ;;
  esac
  shift
done
[ -z "$saida" ] || printf '%s' "${FAKE_RESPOSTA:-}" > "$saida"
printf '%s' "${FAKE_HTTP:-200}"
FALSO
cat > "$TMP/bin/systemctl" <<'FALSO'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_DIR/systemctl"
exit 0
FALSO
chmod +x "$TMP/bin/git" "$TMP/bin/curl" "$TMP/bin/systemctl"
# O chmod não pega em todo sistema de arquivos (Windows): o modo e o dono do arquivo da compra vêm de um
# `stat` falso, como em kit-ativar-licenca.test.sh.
cat > "$TMP/bin/stat" <<'FALSO'
#!/usr/bin/env bash
case "$*" in
  *"%a"*) printf '%s\n' "${FAKE_MODO:-600}" ;;
  *"%u"*) printf '%s\n' "${FAKE_DONO:-$(id -u)}" ;;
esac
FALSO
chmod +x "$TMP/bin/stat"

RESPOSTA_OK="{\"credencial\":\"$CREDENCIAL\",\"selo\":\"x.y.z\",\"tipo\":\"temporario\"}"

# vps_do_lite — a VPS de um Lite instalado: o pacote dele em opt/zapsales, o .env, o arquivo da ativação.
vps_do_lite() {
  rm -rf "$TMP/vps" "$TMP/fake"; mkdir -p "$TMP/fake" "$TMP/vps/opt/zapsales/kit/lib" "$TMP/vps/estado"
  local raiz="$TMP/vps/opt/zapsales"
  : > "$raiz/kit/lib/lite.sh"
  printf '#!/usr/bin/env bash\necho kit do lite\n' > "$raiz/kit/instalar.sh"
  : > "$raiz/docker-compose.prod.yml"
  printf '1.2.0\n' > "$raiz/.zapsales-versao"
  printf 'COMPOSE_PROJECT_NAME=zapsales\nDOMAIN=atendimento.exemplo.com\nINSTALACAO_ID=%s\nPOSTGRES_PASSWORD=senha-do-banco-do-lite\nAPP_IMAGE=licencas.futuristas.app/futuristasai/zapsales-lite:1.2.0\n' "$ID" > "$raiz/.env"
  printf '{"credencial":"zpl_DoLiteQueMorre"}\n' > "$TMP/vps/estado/licenca-ativacao"
}

# trocar [VAR=valor …] — roda `trocar_o_lite v1.10.3` sem terminal, como o instalador por SSH roda.
trocar() {
  env -i PATH="$TMP/bin:$PATH" HOME="$TMP" FAKE_DIR="$TMP/fake" \
    ZAPSALES_PASTA="$TMP/vps/opt/zapsales" ZAPSALES_ESTADO="$TMP/vps/estado" \
    ZAPSALES_BACKUPS="$TMP/vps/backups" ZAPSALES_TRAVA_DAS_ATUALIZACOES="$TMP/vps/trava" \
    ZAPSALES_LICENCA_SERVIDOR="https://licencas.exemplo.test" "$@" \
    timeout 30 bash -c '
      ZAPSALES_OBTER_SO_FUNCOES=1 . "$1/kit/obter.sh"
      trocar_o_lite v1.10.3
      echo "VOLTOU=$?"
    ' _ "$REPO_DIR" < /dev/null > "$TMP/saida" 2>&1
  echo $? > "$TMP/rc"
}
RAIZ="$TMP/vps/opt/zapsales"
copia() { find "$TMP/vps/backups" -mindepth 1 -maxdepth 1 -name 'lite-*' 2>/dev/null | head -1; }
nada_mudou() { # CASO
  existe "$1: o Lite continua em /opt/zapsales" "$RAIZ/kit/lib/lite.sh"
  nao_existe "$1: e não virou repositório" "$RAIZ/.git"
  igual "$1: o .env do Lite está intacto" "senha-do-banco-do-lite" "$(sed -n 's/^POSTGRES_PASSWORD=//p' "$RAIZ/.env")"
  igual "$1: nenhuma sobra do download" "" "$(find "$TMP/vps/opt" -maxdepth 1 -name '.zapsales-*' | head -1)"
  nao_existe "$1: sem marca de upgrade" "$TMP/vps/estado/upgrade-do-lite"
  igual "$1: sem cópia (nada foi movido)" "" "$(copia)"
  igual "$1: o obter.sh parou" "1" "$(cat "$TMP/rc")"
}

echo "1. quem é Lite"
ZAPSALES_OBTER_SO_FUNCOES=1 . kit/obter.sh
set +e +u
vps_do_lite
igual "o pacote do Lite (kit/lib/lite.sh, sem .git) é Lite" "sim" "$(eh_lite "$RAIZ" && echo sim || echo nao)"
mkdir -p "$TMP/zs/kit/lib" "$TMP/zs/.git" && : > "$TMP/zs/kit/lib/lite.sh"
igual "um repositório do ZapSales não é Lite (mesmo com um arquivo de nome parecido)" "nao" "$(eh_lite "$TMP/zs" && echo sim || echo nao)"
igual "pasta vazia não é Lite" "nao" "$(eh_lite "$TMP/nada" && echo sim || echo nao)"
igual "o corpo da ativação é o do kit do ZapSales: sem o campo produto" \
  '{"email":"a@b.co","codigo_transacao":"HP1","instalacao_id":"'"$ID"'","versao":"1.10.3","dominio":"x.exemplo.com"}' \
  "$(corpo_da_ativacao a@b.co HP1 "$ID" 1.10.3 x.exemplo.com)"
igual "lê o código do erro do servidor" "licenca_de_outro_produto" \
  "$(printf '{"error":{"code":"licenca_de_outro_produto","message":"x"}}' | codigo_do_erro)"

echo "2. a troca: compra válida"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
igual "termina bem" "0" "$(cat "$TMP/rc")"
contem "a ativação vai ao servidor de licenças" "https://licencas.exemplo.test/api/v1/licenca/ativar" "$TMP/fake/curl-argv"
contem "com o identificador da instalação do Lite (o mesmo do .env)" "\"instalacao_id\":\"$ID\"" "$TMP/fake/corpo"
contem "com a versão do ZapSales que vai entrar" '"versao":"1.10.3"' "$TMP/fake/corpo"
contem "com o domínio da instalação" '"dominio":"atendimento.exemplo.com"' "$TMP/fake/corpo"
ausente "como instalação do ZapSales (sem produto)" '"produto"' "$TMP/fake/corpo"
ausente "o e-mail da compra não vai na linha de comando" "$EMAIL" "$TMP/fake/curl-argv"
ausente "nem o código da compra" "$CODIGO" "$TMP/fake/curl-argv"
existe "agora /opt/zapsales é o ZapSales (repositório)" "$RAIZ/.git"
nao_existe "e o kit do Lite saiu de lá" "$RAIZ/kit/lib/lite.sh"
igual "o .env é o MESMO (senha do banco, chaves, identificador)" "senha-do-banco-do-lite" "$(sed -n 's/^POSTGRES_PASSWORD=//p' "$RAIZ/.env")"
igual "o identificador da instalação não muda" "$ID" "$(sed -n 's/^INSTALACAO_ID=//p' "$RAIZ/.env")"
c="$(copia)"
existe "o pacote do Lite vira cópia em /var/backups/zapsales" "$c/kit/lib/lite.sh"
existe "com o .env de antes" "$c/.env"
contem "a marca do upgrade conta de qual versão do Lite veio" "versao_do_lite=1.2.0" "$TMP/vps/estado/upgrade-do-lite"
contem "e onde ficou a cópia" "copia=$c" "$TMP/vps/estado/upgrade-do-lite"
nao_existe "o arquivo da ativação do Lite (credencial que morreu) sai" "$TMP/vps/estado/licenca-ativacao"
igual "a credencial devolvida pelo servidor não fica em lugar nenhum" "" "$(grep -rl "$CREDENCIAL" "$TMP/vps" 2>/dev/null | head -1)"
contem "o programa do servidor do Lite para antes de mexer" "stop zapsales-agente.timer" "$TMP/fake/systemctl"
contem "e fica desligado: o do ZapSales o substitui no fim do kit" "disable zapsales-agente.timer" "$TMP/fake/systemctl"
ausente "e não volta a rodar o do Lite sobre o ZapSales" "start zapsales-agente.timer" "$TMP/fake/systemctl"
contem "diz na tela o que está fazendo" "ZapSales Lite" "$TMP/saida"
igual "baixou o ZapSales na versão pedida" "1" "$(grep -c -- '--branch v1.10.3' "$TMP/fake/git")"

echo "3. a compra é recusada: nada muda"
for par in "403|licenca_de_outro_produto|compra do ZapSales Lite" "404|compra_nao_encontrada|Não encontrei essa compra" \
           "409|compra_nao_aprovada|ainda não foi aprovada" "403|licenca_bloqueada|bloqueada" \
           "403|instalacao_bloqueada|bloqueada" "422|validation_error|recusou"; do
  IFS='|' read -r http codigo frase <<<"$par"
  vps_do_lite
  trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_HTTP="$http" \
    FAKE_RESPOSTA="{\"error\":{\"code\":\"$codigo\",\"message\":\"x\"}}"
  nada_mudou "recusa $codigo"
  contem "recusa $codigo: a razão em português" "$frase" "$TMP/saida"
  contem "recusa $codigo: diz que o Lite segue como estava" "continua funcionando" "$TMP/saida"
  contem "recusa $codigo: o programa do servidor do Lite volta a rodar" "start zapsales-agente.timer" "$TMP/fake/systemctl"
done

echo "4. servidor de licenças fora do ar: nada muda"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_HTTP=000 FAKE_RESPOSTA=""
nada_mudou "sem rede"
contem "sem rede: diz que não falou com o servidor" "Não consegui falar com o servidor de licenças" "$TMP/saida"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_HTTP=200 FAKE_RESPOSTA='{"ok":true}'
nada_mudou "200 sem credencial"

echo "5. sem a compra e sem terminal: para antes de baixar qualquer coisa"
vps_do_lite
trocar
nada_mudou "sem compra"
contem "sem compra: pede a compra do ZapSales" "compra do ZapSales" "$TMP/saida"
nao_existe "sem compra: nem baixa o ZapSales" "$TMP/fake/git"
nao_existe "sem compra: nem fala com o servidor" "$TMP/fake/curl-argv"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL="nao-e-email" ZAPSALES_LICENCA_TRANSACAO="$CODIGO"
nada_mudou "e-mail torto"
nao_existe "e-mail torto: nem fala com o servidor" "$TMP/fake/curl-argv"

echo "6. o download do ZapSales falha: nada muda, e a compra nem é gasta"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_GIT_FALHA=1 FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
nada_mudou "git falhou"
nao_existe "git falhou: não ativou (a credencial do Lite continua valendo)" "$TMP/fake/curl-argv"

echo "6b. versão do ZapSales anterior ao upgrade (ZAPSALES_REF antigo): recusada antes de ativar"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_GIT_ANTIGO=1 FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
nada_mudou "versão antiga"
contem "versão antiga: diz por quê" "anterior ao upgrade do Lite" "$TMP/saida"
nao_existe "versão antiga: não ativou" "$TMP/fake/curl-argv"

echo "7. a compra pelo arquivo protegido (o que o instalador por SSH grava): usada e deixada para o kit"
vps_do_lite
printf '%s\n%s\n' "$EMAIL" "$CODIGO" > "$TMP/vps/estado/licenca-compra"
trocar FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
igual "o arquivo basta" "0" "$(cat "$TMP/rc")"
contem "o e-mail do arquivo vai ao servidor (pelo corpo)" "\"email\":\"$EMAIL\"" "$TMP/fake/corpo"
existe "o arquivo fica: o kit ativa a licença com ele e o apaga" "$TMP/vps/estado/licenca-compra"
vps_do_lite
printf '%s\n%s\n' "$EMAIL" "$CODIGO" > "$TMP/vps/estado/licenca-compra"
trocar FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK" FAKE_MODO=644
nada_mudou "arquivo legível por outros"
contem "arquivo legível por outros: avisa por quê" "modo 600" "$TMP/saida"
vps_do_lite
printf '%s\n%s\n' "$EMAIL" "$CODIGO" > "$TMP/vps/estado/licenca-compra"
trocar FAKE_HTTP=404 FAKE_RESPOSTA='{"error":{"code":"compra_nao_encontrada","message":"x"}}'
nada_mudou "arquivo com compra recusada"
nao_existe "compra recusada: o arquivo é apagado, como o kit faz depois de uma tentativa" "$TMP/vps/estado/licenca-compra"
vps_do_lite
printf '%s\n%s\n' "$EMAIL" "$CODIGO" > "$TMP/compra-em-outro-lugar"
trocar ZAPSALES_LICENCA_ARQUIVO="$TMP/compra-em-outro-lugar" FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
igual "ZAPSALES_LICENCA_ARQUIVO vale aqui como no kit" "0" "$(cat "$TMP/rc")"
contem "e o e-mail dele vai ao servidor" "\"email\":\"$EMAIL\"" "$TMP/fake/corpo"
rm -f "$TMP/compra-em-outro-lugar"

echo "6c. a compra já valeu e a troca dos arquivos falha: manda rodar de novo, não diz que nada mudou"
vps_do_lite
rm -rf "$TMP/vps/backups"
: > "$TMP/vps/backups"
trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
igual "mv falhou: termina com erro" "1" "$(cat "$TMP/rc")"
existe "mv falhou: o Lite fica na pasta" "$RAIZ/kit/lib/lite.sh"
contem "mv falhou: manda rodar de novo" "Rode este mesmo comando de novo" "$TMP/saida"
ausente "mv falhou: não promete que o Lite segue como estava" "continua funcionando como estava" "$TMP/saida"
rm -f "$TMP/vps/backups"

echo "7b. a régua da compra é a do kit (licenca_codigo_ok): o que o kit aceita, o upgrade aceita"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="abc-123_X" FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
igual "código sem HP, aceito pelo kit, segue" "0" "$(cat "$TMP/rc")"
vps_do_lite
trocar ZAPSALES_LICENCA_EMAIL='a"b@exemplo.com' ZAPSALES_LICENCA_TRANSACAO="$CODIGO"
nada_mudou "e-mail com aspas (quebraria o JSON)"
nao_existe "e-mail com aspas: nem fala com o servidor" "$TMP/fake/curl-argv"

echo "8. Lite que nunca terminou de instalar (sem .env): não há banco a guardar nem licença a trocar"
vps_do_lite
rm -f "$RAIZ/.env"
trocar
igual "segue sem pedir compra" "0" "$(cat "$TMP/rc")"
nao_existe "sem .env: não fala com o servidor" "$TMP/fake/curl-argv"
existe "sem .env: o ZapSales entra" "$RAIZ/.git"
nao_existe "sem .env: sem marca (o kit instala do zero)" "$TMP/vps/estado/upgrade-do-lite"

echo "9. uma atualização do Lite em andamento: espera, não mexe"
if command -v flock >/dev/null 2>&1; then
  vps_do_lite
  ( flock 7; sleep 5 ) 7>"$TMP/vps/trava" &
  segura=$!
  sleep 0.5
  trocar ZAPSALES_LICENCA_EMAIL="$EMAIL" ZAPSALES_LICENCA_TRANSACAO="$CODIGO" FAKE_HTTP=200 FAKE_RESPOSTA="$RESPOSTA_OK"
  kill "$segura" 2>/dev/null; wait "$segura" 2>/dev/null
  nada_mudou "atualização em andamento"
  contem "atualização em andamento: diz o que esperar" "atualização" "$TMP/saida"
  nao_existe "atualização em andamento: nem para o programa do servidor" "$TMP/fake/systemctl"
else
  ok "sem flock nesta máquina — coberto no CI Linux"
fi

echo "10. o encaixe no obter.sh"
p_lite="$(grep -nE '^\s+if eh_lite "\$PASTA"; then$' kit/obter.sh | head -1 | cut -d: -f1)"
p_codigo="$(grep -nE '^\s+obter_codigo "\$ref"$' kit/obter.sh | head -1 | cut -d: -f1)"
if [ -n "$p_lite" ] && [ -n "$p_codigo" ] && [ "$p_lite" -lt "$p_codigo" ]; then
  ok "a troca do Lite vem antes de obter o código (que recusaria a pasta do Lite)"
else
  nok "ordem: troca do Lite na linha [${p_lite:-nenhuma}], obter_codigo na linha [${p_codigo:-nenhuma}]"
fi
igual "o obter.sh continua sem depender de outro arquivo do kit" "" "$(grep -nE '^[[:space:]]*(\.|source) ' kit/obter.sh)"
igual "todo read de teclado do obter.sh lê do terminal (/dev/tty)" "0" \
  "$(grep -E '(^|[^[:alnum:]_])read([^[:alnum:]_]|$)' kit/obter.sh | grep -vE '^\s*#' | grep -vE '< /dev/tty|< "\$ARQ_COMPRA"|<<<' | wc -l | tr -d ' ')"
if bash -n kit/obter.sh; then ok "bash -n kit/obter.sh"; else nok "bash -n kit/obter.sh"; fi

if [ "$fail" -ne 0 ]; then echo "FALHOU: kit-obter-lite"; exit 1; fi
echo "OK: kit-obter-lite"
