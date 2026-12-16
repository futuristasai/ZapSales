#!/usr/bin/env bash
# kit/obter.sh — o comando único: baixa o ZapSales para /opt/zapsales e instala.
#
#   curl -fsSL https://zapinstalador.futuristas.app/obter.sh | sudo bash
#
# Feito para a VPS que ainda não tem nada (issue #12): ele é baixado SOZINHO,
# então não pode depender de nenhum outro arquivo do kit. O que faz:
#
#   1. instala o git, se faltar;
#   2. escolhe a versão: a última release publicada (a tag vX.Y.Z); sem release
#      nenhuma, o topo da `main`, com as imagens construídas na própria VPS
#      (ver abaixo);
#   3. clona em /opt/zapsales — ou, se já existe, atualiza para essa versão;
#   4. chama kit/instalar.sh, que pergunta o que precisa e faz o resto.
#
# Rodar de novo é a atualização: traz a versão nova e roda o kit outra vez.
#
# Variáveis (passe DEPOIS do sudo: `curl … | sudo ZAPSALES_DOMINIO=x bash`):
#   ZAPSALES_REF     tag ou ramo a instalar (padrão: a última release)
#   ZAPSALES_PASTA   onde fica o código (padrão: /opt/zapsales)
#   ZAPSALES_REPO    de onde clonar (padrão: o repositório público do projeto)
#   + todas as do kit/instalar.sh (ZAPSALES_DOMINIO, ZAPSALES_EMAIL, …)
#
# ─── Numa VPS com o ZapSales Lite: o upgrade ───────────────────────────────
#
# O Lite (o produto de entrada, instalado pelo instalador dele) deixa em /opt/zapsales o pacote de
# instalação dele — sem repositório — e o .env. O banco mora nos volumes do Docker do projeto `zapsales`,
# o mesmo nome nos dois produtos. Rodado ali, este arquivo troca o Lite pelo ZapSales sem tocar nos dados
# (`trocar_o_lite`, abaixo):
#
#   1. confere a compra do ZapSales no servidor de licenças ANTES de mexer em qualquer coisa — é a mesma
#      ativação do kit, com o identificador da instalação do Lite, e o servidor passa a instalação para a
#      licença do ZapSales. Sem compra válida, o Lite fica como estava;
#   2. guarda o pacote do Lite em /var/backups/zapsales/lite-<data>, põe o ZapSales no lugar e devolve o
#      MESMO .env (senha do banco, chaves, identificador da instalação);
#   3. deixa a marca /etc/zapsales/upgrade-do-lite, e o kit/instalar.sh faz o resto como numa atualização:
#      cópia do banco, as travas dos limites do Lite saem (kit/sql/retirar-travas-do-lite.sql), o baseline
#      do ZapSales entra por cima e a licença passa a ser a do ZapSales (kit/lib/licenca.sh).
#
# A compra vem das mesmas fontes do kit: ZAPSALES_LICENCA_EMAIL e ZAPSALES_LICENCA_TRANSACAO, o arquivo
# /etc/zapsales/licenca-compra (duas linhas, modo 600 — é o que o instalador por SSH grava) ou o terminal.
#
# ─── Por que a `main` constrói as imagens ──────────────────────────────────
#
# A doutrina de packaging (docs/doctrine/packaging.md) diz que instalação de
# cliente aponta para NÚMERO de versão, nunca para tag móvel — e as imagens com
# número só existem a partir da primeira release. Antes dela, o único jeito de
# instalar sem apontar para `latest` é construir na VPS (ZAPSALES_IMAGENS=
# construir), que é exceção documentada. Com uma release publicada, este
# arquivo nunca toma esse caminho.
set -Eeuo pipefail

REPO="${ZAPSALES_REPO:-https://github.com/futuristasai/ZapSales}"
PASTA="${ZAPSALES_PASTA:-/opt/zapsales}"
# Só o upgrade do Lite usa estas (as variáveis existem para o teste de shell).
ESTADO="${ZAPSALES_ESTADO:-/etc/zapsales}"
BACKUPS="${ZAPSALES_BACKUPS:-/var/backups/zapsales}"
SERVIDOR_DE_LICENCAS="${ZAPSALES_LICENCA_SERVIDOR:-https://licencas.futuristas.app}"
# A trava do programa do servidor e da implantação contínua: quem a segura está atualizando.
TRAVA_DAS_ATUALIZACOES="${ZAPSALES_TRAVA_DAS_ATUALIZACOES:-/run/zapsales-implantar.lock}"
# O mesmo arquivo que o kit lê (kit/lib/licenca.sh, ler_compra_do_arquivo), com a mesma variável.
ARQ_COMPRA="${ZAPSALES_LICENCA_ARQUIVO:-$ESTADO/licenca-compra}"
# Sem terminal (SSH sem tty), um diálogo do apt/debconf esperaria para sempre.
export DEBIAN_FRONTEND=noninteractive

msg()   { printf '%s\n' "$*"; }
passo() { printf '\n\033[32m▶ %s\033[0m\n' "$*"; }
aviso() { printf '\033[33m⚠ %s\033[0m\n' "$*" >&2; }
falha() { printf '\n\033[31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

# tag_da_ultima_release — lê o JSON de /releases/latest da API do GitHub na
# entrada e imprime o tag_name (vazio se não há release). Sem jq: a VPS nova
# não o tem, e o campo é uma linha simples.
tag_da_ultima_release() {
  sed -nE 's/^[[:space:]]*"tag_name":[[:space:]]*"([^"]+)".*/\1/p' | head -1
}

# api_do_repo — https://github.com/dono/repo → https://api.github.com/repos/dono/repo
api_do_repo() {
  printf '%s\n' "$1" | sed -E 's#^https://github\.com/#https://api.github.com/repos/#; s#\.git$##; s#/$##'
}

# ref_pela_resposta CODIGO_HTTP TAG_ATUAL — decide a ref pela resposta da API
# (o corpo vem na entrada). Pura, para o gate de shell.
#
# Só o 404 quer dizer "não há release": aí vale a `main`. Qualquer outra falha
# (sem rede, limite de 60 consultas/hora da API anônima, 5xx) NÃO pode virar
# `main` — uma instalação fixada numa versão iria parar na tag móvel e começar
# a construir na VPS por causa de um soluço do GitHub (packaging, invariante
# 3). Nesse caso fica a tag que já está em uso, ou o kit para.
ref_pela_resposta() {
  local codigo="$1" atual="$2" tag
  tag="$(tag_da_ultima_release)"
  if [ "$codigo" = "200" ] && [ -n "$tag" ]; then printf '%s\n' "$tag"; return; fi
  if [ "$codigo" = "404" ]; then printf 'main\n'; return; fi
  if [ -n "$atual" ]; then printf '%s\n' "$atual"; return; fi
  printf 'erro:Não consegui perguntar ao GitHub qual é a última versão (resposta %s). Tente de novo em alguns minutos, ou fixe a versão com ZAPSALES_REF=vX.Y.Z.\n' "${codigo:-sem rede}"
}

escolher_ref() {
  if [ -n "${ZAPSALES_REF:-}" ]; then printf '%s\n' "$ZAPSALES_REF"; return; fi
  local corpo codigo atual=""
  corpo="$(mktemp)"
  codigo="$(curl -sSL --max-time 20 -o "$corpo" -w '%{http_code}' "$(api_do_repo "$REPO")/releases/latest" 2>/dev/null || true)"
  [ -d "$PASTA/.git" ] && atual="$(git -C "$PASTA" describe --tags --exact-match 2>/dev/null || true)"
  ref_pela_resposta "$codigo" "$atual" < "$corpo"
  rm -f "$corpo"
}

obter_codigo() { # REF
  local ref="$1"
  if [ -d "$PASTA/.git" ]; then
    passo "Atualizando o código em $PASTA para $ref"
    if [ -n "$(git -C "$PASTA" status --porcelain --untracked-files=no)" ]; then
      falha "$PASTA tem arquivos do projeto alterados à mão (git status). O kit não os sobrescreve: guarde a alteração e rode de novo."
    fi
    git -C "$PASTA" fetch --quiet --tags origin
    if git -C "$PASTA" rev-parse --verify --quiet "refs/tags/$ref" >/dev/null; then
      git -C "$PASTA" -c advice.detachedHead=false checkout --quiet "refs/tags/$ref"
    else
      git -C "$PASTA" checkout --quiet -B "$ref" "origin/$ref"
    fi
  elif [ -e "$PASTA" ] && [ -n "$(ls -A "$PASTA" 2>/dev/null)" ]; then
    falha "$PASTA já existe e não é uma cópia do repositório. Escolha outra pasta com ZAPSALES_PASTA=… ou esvazie esta."
  else
    passo "Baixando o ZapSales ($ref) para $PASTA"
    # `blob:none`: o histórico vem só como índice, e cada arquivo quando é
    # preciso — o clone de uma VPS nova não carrega anos de blobs.
    git clone --quiet --filter=blob:none --branch "$ref" "$REPO" "$PASTA"
  fi
  msg "  $(git -C "$PASTA" log -1 --format='%h %s' | cut -c1-90)"
}

# ─── O upgrade do ZapSales Lite (issue #8 do zapsales-lite) ──────────────────

# eh_lite PASTA — a pasta tem o ZapSales Lite: o kit dele (kit/lib/lite.sh) e nenhum repositório.
eh_lite() { [ ! -e "$1/.git" ] && [ -f "$1/kit/lib/lite.sh" ]; }

# env_ler ARQUIVO CHAVE — o valor de CHAVE=… no .env (vazio se não há). Este arquivo não carrega o kit.
env_ler() {
  [ -f "$1" ] || return 0
  sed -nE "s/^$2=(.*)$/\\1/p" "$1" | tail -1 | tr -d '\r"'"'"
}

UUID_V4='^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
# A compra: a mesma régua de licenca_email_ok e licenca_codigo_ok (kit/lib/licenca.sh) — o obter.sh roda
# antes de o kit existir na máquina, e uma compra que o kit aceita não pode ser recusada aqui. A única
# diferença: o e-mail não leva aspas, barra invertida nem caractere de controle, porque entra no JSON.
EMAIL_DA_COMPRA='^[^@[:space:][:cntrl:]"\\]+@[^@[:space:][:cntrl:]"\\]+\.[^@[:space:][:cntrl:]"\\]+$'
email_valido() { [[ "${1:-}" =~ $EMAIL_DA_COMPRA ]]; }
transacao_valida() { [[ "${1:-}" =~ ^[A-Za-z0-9_-]{4,64}$ ]]; }
dominio_valido() { [[ "${1:-}" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; }
tem_terminal() { { : < /dev/tty; } 2>/dev/null; }

# corpo_da_ativacao EMAIL TRANSACAO ID VERSAO DOMINIO — o JSON da ativação do contrato, o mesmo que o kit
# manda (sem o campo `produto`: para o servidor, ausente é o ZapSales). Cada valor já passou pela validação
# de formato, e nenhum deles tem aspas nem barra invertida.
corpo_da_ativacao() {
  printf '{"email":"%s","codigo_transacao":"%s","instalacao_id":"%s","versao":"%s","dominio":"%s"}' \
    "$1" "$2" "$3" "$4" "$5"
}

# codigo_do_erro < RESPOSTA — o `error.code` da resposta do servidor (vazio se não há).
codigo_do_erro() {
  grep -oE '"code"[[:space:]]*:[[:space:]]*"[a-z_]+"' | head -1 | sed -E 's/.*"([a-z_]+)"$/\1/'
}

# tem_credencial < RESPOSTA — a resposta é a de uma ativação que valeu.
tem_credencial() { grep -qE '"credencial"[[:space:]]*:[[:space:]]*"zpl_[A-Za-z0-9_-]+"'; }

# recusa_da_ativacao HTTP CODIGO — o que dizer, em português, a quem está trocando o Lite.
recusa_da_ativacao() {
  case "$2" in
    licenca_de_outro_produto) msg "Esta é a compra do ZapSales Lite. Para o upgrade, use os dados da compra do ZapSales." ;;
    compra_nao_encontrada) msg "Não encontrei essa compra do ZapSales. Confira o e-mail e o código da transação (começa com HP) que a Hotmart mandou." ;;
    compra_nao_aprovada) msg "A compra do ZapSales ainda não foi aprovada. Espere a confirmação do pagamento e rode o comando de novo." ;;
    licenca_bloqueada) msg "A licença dessa compra do ZapSales está bloqueada (compra reembolsada ou cancelada)." ;;
    instalacao_bloqueada) msg "Esta instalação está bloqueada no servidor de licenças, e o upgrade não a desbloqueia." ;;
    rate_limited) msg "Muitas tentativas seguidas. Espere alguns minutos e rode o comando de novo." ;;
    *)
      case "$1" in
        000 | "") msg "Não consegui falar com o servidor de licenças ($SERVIDOR_DE_LICENCAS). Confira a internet da VPS e tente de novo em alguns minutos." ;;
        5*) msg "O servidor de licenças está com problema agora (resposta $1). Tente de novo em alguns minutos." ;;
        *) msg "O servidor de licenças recusou a compra (resposta $1${2:+, $2}). Confira os dados da compra do ZapSales." ;;
      esac ;;
  esac
}

# ler_compra_do_upgrade — COMPRA_EMAIL e COMPRA_TRANSACAO: das variáveis, do arquivo 600 do root ou do
# terminal (o que vier do terminal é gravado no arquivo, para o kit ativar sem perguntar de novo; ele o
# apaga depois da tentativa). Devolve 1 se faltar.
COMPRA_EMAIL=""
COMPRA_TRANSACAO=""
ler_compra_do_upgrade() {
  COMPRA_EMAIL="${ZAPSALES_LICENCA_EMAIL:-}"
  COMPRA_TRANSACAO="${ZAPSALES_LICENCA_TRANSACAO:-}"
  if { [ -z "$COMPRA_EMAIL" ] || [ -z "$COMPRA_TRANSACAO" ]; } && [ -f "$ARQ_COMPRA" ] && [ ! -L "$ARQ_COMPRA" ]; then
    local modo dono e="" c=""
    modo="$(stat -c %a "$ARQ_COMPRA" 2>/dev/null || true)"
    dono="$(stat -c %u "$ARQ_COMPRA" 2>/dev/null || true)"
    if { [ "$modo" = "600" ] || [ "$modo" = "400" ]; } && [ "$dono" = "$(id -u)" ]; then
      { IFS= read -r e || true; IFS= read -r c || true; } < "$ARQ_COMPRA"
      [ -n "$COMPRA_EMAIL" ] || COMPRA_EMAIL="${e%$'\r'}"
      [ -n "$COMPRA_TRANSACAO" ] || COMPRA_TRANSACAO="${c%$'\r'}"
    else
      aviso "Ignorei $ARQ_COMPRA: ele precisa ser do root e ter modo 600 (chmod 600)."
    fi
  fi
  if { [ -z "$COMPRA_EMAIL" ] || [ -z "$COMPRA_TRANSACAO" ]; } && tem_terminal; then
    msg "  Informe os dados da compra do ZapSales (estão no e-mail da Hotmart)."
    if [ -z "$COMPRA_EMAIL" ]; then
      printf 'E-mail da compra do ZapSales: ' > /dev/tty
      IFS= read -r COMPRA_EMAIL < /dev/tty || true
    fi
    if [ -z "$COMPRA_TRANSACAO" ]; then
      printf 'Código da transação (começa com HP; não aparece na tela): ' > /dev/tty
      IFS= read -r -s COMPRA_TRANSACAO < /dev/tty || true
      printf '\n' > /dev/tty
    fi
    COMPRA_EMAIL="$(printf '%s' "$COMPRA_EMAIL" | tr -d '[:space:]')"
    COMPRA_TRANSACAO="$(printf '%s' "$COMPRA_TRANSACAO" | tr -d '[:space:]')"
    if [ -n "$COMPRA_EMAIL" ] && [ -n "$COMPRA_TRANSACAO" ]; then
      (umask 077 && printf '%s\n%s\n' "$COMPRA_EMAIL" "$COMPRA_TRANSACAO" > "$ARQ_COMPRA")
    fi
  fi
  COMPRA_EMAIL="$(printf '%s' "$COMPRA_EMAIL" | tr -d '[:space:]')"
  COMPRA_TRANSACAO="$(printf '%s' "$COMPRA_TRANSACAO" | tr -d '[:space:]')"
  [ -n "$COMPRA_EMAIL" ] && [ -n "$COMPRA_TRANSACAO" ]
}

# ativar_a_compra_do_zapsales ID VERSAO DOMINIO — a ativação do contrato, com a compra do ZapSales e o
# identificador da instalação do Lite: o servidor passa a instalação para a licença do ZapSales. A compra
# vai pela ENTRADA PADRÃO do curl (na linha de comando ela apareceria no `ps`), e a resposta — que traz uma
# credencial — é apagada assim que lida: quem grava a credencial do ZapSales no banco é o kit, que ativa de
# novo pelo caminho de sempre. Devolve 0 se valeu; senão diz por quê na saída e devolve 1.
ativar_a_compra_do_zapsales() {
  local id="$1" versao="$2" dominio="$3" resp codigo erro
  resp="$(umask 077 && mktemp "$ESTADO/.ativacao.XXXXXX")" || { msg "Não consegui gravar em $ESTADO."; return 1; }
  codigo="$(corpo_da_ativacao "$COMPRA_EMAIL" "$COMPRA_TRANSACAO" "$id" "$versao" "$dominio" \
    | curl -sS --max-time 30 --retry 2 -o "$resp" -w '%{http_code}' \
        -H 'content-type: application/json' --data-binary @- \
        "$SERVIDOR_DE_LICENCAS/api/v1/licenca/ativar" 2>/dev/null || true)"
  if [ "$codigo" = "200" ] && tem_credencial < "$resp"; then
    rm -f "$resp"
    return 0
  fi
  erro="$(codigo_do_erro < "$resp" || true)"
  rm -f "$resp"
  recusa_da_ativacao "$codigo" "$erro"
  return 1
}

# devolver_o_lite MOTIVO — a troca parou antes de o pacote do Lite sair do lugar: apaga o ZapSales baixado
# (NOVO), religa o programa do servidor do Lite e encerra. Antes da ativação, nada mudou; depois dela, o
# caminho é rodar o comando de novo (COMPRA_ATIVADA).
NOVO=""
COMPRA_ATIVADA=""
devolver_o_lite() {
  [ -z "$NOVO" ] || rm -rf "$NOVO"
  systemctl start zapsales-agente.timer >/dev/null 2>&1 || true
  if [ -n "$COMPRA_ATIVADA" ]; then
    # A credencial do Lite já não vale (a ativação trocou a da instalação): o Lite roda, mas o caminho é
    # terminar a troca. Rodar de novo reativa a mesma instalação, sem gastar a compra.
    falha "$1 Rode este mesmo comando de novo para terminar a troca; a compra do ZapSales já vale para esta VPS."
  fi
  falha "$1 O Lite continua funcionando como estava."
}

# trocar_o_lite REF — troca o ZapSales Lite de PASTA pelo ZapSales na versão REF, mantendo o .env (e com
# ele o banco). Nada muda antes de a compra do ZapSales valer; depois que o pacote do Lite sai do lugar,
# o caminho é só para a frente (rodar este comando de novo continua de onde parou).
trocar_o_lite() {
  local ref="$1" env_do_lite="$PASTA/.env" id="" dominio="" versao_do_lite copia
  passo "Esta VPS tem o ZapSales Lite: trocando pelo ZapSales, com os dados"
  versao_do_lite="$(tr -d '[:space:]' 2>/dev/null < "$PASTA/.zapsales-versao" || true)"
  msg "  ZapSales Lite ${versao_do_lite:-?} em $PASTA → ZapSales ${ref#v}. Contatos, conversas, agentes, conhecimento, agenda e números ficam."

  # Sem .env, o Lite nunca terminou de instalar: não há banco a guardar nem licença a trocar.
  if [ -f "$env_do_lite" ]; then
    id="$(env_ler "$env_do_lite" INSTALACAO_ID | tr 'A-F' 'a-f')"
    dominio="$(env_ler "$env_do_lite" DOMAIN | tr 'A-Z' 'a-z')"
    [[ "$id" =~ $UUID_V4 ]] || falha "O .env do Lite ($env_do_lite) não tem um INSTALACAO_ID válido. Nada foi alterado."
    dominio_valido "$dominio" || falha "O .env do Lite ($env_do_lite) não tem o domínio (DOMAIN). Nada foi alterado."
    ler_compra_do_upgrade || falha "Para trocar o Lite pelo ZapSales, informe a compra do ZapSales: instale pela página do instalador do ZapSales, ou rode este comando num terminal (ele pergunta). O Lite continua funcionando como estava."
    email_valido "$COMPRA_EMAIL" || falha "O e-mail da compra do ZapSales não parece um e-mail. O Lite continua funcionando como estava."
    transacao_valida "$COMPRA_TRANSACAO" || falha "O código da transação da compra do ZapSales não parece correto (começa com HP, sem espaços). O Lite continua funcionando como estava."
  fi

  # Uma atualização do Lite pelo botão "Atualizar agora" segura esta trava do começo ao fim.
  if command -v flock >/dev/null 2>&1; then
    exec 8>"$TRAVA_DAS_ATUALIZACOES"
    flock -n 8 || falha "Uma atualização do Lite está em andamento nesta VPS. Espere ela terminar (alguns minutos) e rode o comando de novo. Nada foi alterado."
  fi
  # O programa do servidor do Lite roda a cada minuto e atende o botão de atualizar: parado durante a troca.
  systemctl stop zapsales-agente.timer >/dev/null 2>&1 || true

  # O ZapSales vem para uma pasta ao lado (o mesmo disco, para o `mv` ser só uma troca de nome).
  NOVO="$(mktemp -d "$(dirname "$PASTA")/.zapsales-novo.XXXXXX")" || devolver_o_lite "Não consegui criar a pasta do ZapSales ao lado de $PASTA."
  passo "Baixando o ZapSales ($ref)"
  git clone --quiet --filter=blob:none --branch "$ref" "$REPO" "$NOVO" \
    && [ -f "$NOVO/kit/instalar.sh" ] \
    || devolver_o_lite "Não consegui baixar o ZapSales ($ref) do GitHub. Tente de novo em alguns minutos."
  # Uma versão do ZapSales anterior ao upgrade (ZAPSALES_REF antigo) instalaria por cima sem tirar as travas
  # dos limites do Lite nem trocar a licença.
  [ -f "$NOVO/kit/sql/retirar-travas-do-lite.sql" ] \
    || devolver_o_lite "O ZapSales $ref é anterior ao upgrade do Lite. Rode sem ZAPSALES_REF (a última versão) ou com uma versão mais nova."

  if [ -n "$id" ]; then
    passo "Licença do ZapSales"
    local recusa
    if ! recusa="$(ativar_a_compra_do_zapsales "$id" "${ref#v}" "$dominio")"; then
      # Como o kit: o arquivo da compra é apagado depois de uma tentativa que não valeu.
      rm -f "$ARQ_COMPRA"
      devolver_o_lite "Licença: $recusa"
    fi
    msg "  a compra do ZapSales vale: esta instalação passa para a licença dela."
    COMPRA_ATIVADA=1
  fi
  COMPRA_EMAIL=""; COMPRA_TRANSACAO=""

  passo "Trocando os arquivos (o banco não é tocado)"
  mkdir -p "$BACKUPS" && chmod 700 "$BACKUPS" 2>/dev/null || true
  copia="$BACKUPS/lite-$(date -u +%Y%m%dT%H%M%SZ)"
  mv "$PASTA" "$copia" || devolver_o_lite "Não consegui guardar o pacote do Lite em $copia."
  if ! mv "$NOVO" "$PASTA"; then
    mv "$copia" "$PASTA" || true
    devolver_o_lite "Não consegui pôr o ZapSales em $PASTA."
  fi
  # Daqui em diante não se volta: o programa do servidor do Lite fica desligado (rodaria o Lite por cima do
  # ZapSales), e o do ZapSales o substitui no fim do kit (kit/agente.sh instalar-comando).
  systemctl disable zapsales-agente.timer >/dev/null 2>&1 || true
  if [ -f "$copia/.env" ]; then
    cp -p "$copia/.env" "$PASTA/.env"
    # A credencial que o instalador do Lite guardava já não vale (a ativação acima trocou a da instalação).
    rm -f "$ESTADO/licenca-ativacao"
    (umask 077 && printf 'versao_do_lite=%s\ncopia=%s\nem=%s\n' "${versao_do_lite:-?}" "$copia" \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$ESTADO/upgrade-do-lite")
  fi
  msg "  o pacote do Lite ficou guardado em $copia."
  exec 8>&-
}

principal() {
  [ "$(id -u)" -eq 0 ] || falha "Rode como root: curl -fsSL … | sudo bash"
  command -v apt-get >/dev/null || falha "Este kit é para Ubuntu ou Debian (não achei o apt-get)."

  passo "Preparando a máquina"
  if ! command -v git >/dev/null || ! command -v curl >/dev/null; then
    apt-get update -qq && apt-get install -y -qq git curl ca-certificates >/dev/null
  fi
  msg "  git e curl prontos."

  local ref
  ref="$(escolher_ref)"
  case "$ref" in erro:*) falha "${ref#erro:}" ;; esac
  if [ "$ref" = "main" ] && [ -z "${ZAPSALES_REF:-}" ]; then
    aviso "Ainda não há versão publicada do ZapSales: instalando o topo da main, com as imagens construídas nesta VPS (leva mais tempo — de 10 a 40 minutos, conforme a máquina)."
    export ZAPSALES_IMAGENS="${ZAPSALES_IMAGENS:-construir}"
  elif [[ "$ref" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    # Versão publicada tem imagem publicada: puxar, nunca construir. Sem isto o
    # `construir` que o .env lembra de antes da primeira release seguiria
    # valendo para sempre. Quem precisa construir passa ZAPSALES_IMAGENS.
    export ZAPSALES_IMAGENS="${ZAPSALES_IMAGENS:-registro}"
    # A VERSÃO DAS IMAGENS É A DA TAG. Sem isto o instalador cai no `version` do package.json, que segue em
    # 0.1.0 de propósito (a fonte da versão é a tag, docs/doctrine/versionamento.md) e pediria ao registro
    # uma imagem `0.1.0` que nunca existiu. É também o que faz rodar o obter.sh de novo ATUALIZAR: a tag
    # nova leva as imagens novas, sem o operador editar o .env. Quem precisa de outra passa ZAPSALES_VERSAO.
    export ZAPSALES_VERSAO="${ZAPSALES_VERSAO:-${ref#v}}"
  fi
  # Numa VPS com o ZapSales Lite, o pacote dele sai do lugar (com a compra do ZapSales conferida) antes
  # de obter o código — que recusaria uma pasta que não é repositório.
  if eh_lite "$PASTA"; then
    trocar_o_lite "$ref"
  fi
  obter_codigo "$ref"

  # O kit pergunta pelo terminal. Num `curl | bash` a entrada padrão é o próprio
  # script, então as perguntas vão para o terminal de quem rodou — quando há um.
  if [ ! -t 0 ] && { : < /dev/tty; } 2>/dev/null; then
    exec "$PASTA/kit/instalar.sh" < /dev/tty
  fi
  exec "$PASTA/kit/instalar.sh"
}

# O gate de shell carrega as funções sem rodar a instalação.
[ "${ZAPSALES_OBTER_SO_FUNCOES:-}" = "1" ] || principal "$@"
