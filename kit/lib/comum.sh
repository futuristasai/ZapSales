# shellcheck shell=bash
# Funções comuns do kit: mensagens e o `.env` da instalação.
#
# O `.env` é o cofre da instalação: senha do banco, JWT_SECRET, chaves de cifra.
# Por isso há DUAS formas de escrever nele, e a diferença é o contrato do kit:
#
#   env_garantir — só escreve chave AUSENTE ou VAZIA. É como todo segredo entra.
#                  Rodar o kit de novo nunca troca um segredo: trocar a senha do
#                  banco ou o JWT_SECRET deixaria a instalação sem acesso ao que
#                  ela mesma gravou.
#   env_definir  — sobrescreve. Só para CONFIGURAÇÃO derivada (domínio, URLs,
#                  porta, imagens), que o kit recalcula a cada rodada.
#
# As duas escrevem via awk com o valor em ENVIRON: nenhum caractere do valor
# (`/`, `&`, `|`, `$`, aspas) é interpretado — o `sed s///` que costuma estar
# aqui quebra com a primeira URL que tem `&`.

msg()   { printf '%s\n' "$*"; }
passo() { printf '\n\033[32m▶ %s\033[0m\n' "$*"; }
aviso() { printf '\033[33m⚠ %s\033[0m\n' "$*" >&2; }
falha() { printf '\n\033[31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

# env_ler ARQUIVO CHAVE — imprime o valor (vazio se ausente). Nunca falha.
env_ler() {
  local arq="$1" chave="$2"
  [ -f "$arq" ] || return 0
  CHAVE="$chave" awk '
    index($0, ENVIRON["CHAVE"] "=") == 1 { v = substr($0, length(ENVIRON["CHAVE"]) + 2) }
    END { if (v != "") print v }
  ' "$arq"
}

# env_definir ARQUIVO CHAVE VALOR — grava (substitui a linha ou acrescenta).
env_definir() {
  local arq="$1" chave="$2" valor="$3" tmp
  [ -f "$arq" ] || { (umask 077 && : > "$arq"); }
  tmp="$(mktemp "${arq}.XXXXXX")"
  CHAVE="$chave" VALOR="$valor" awk '
    BEGIN { feito = 0 }
    index($0, ENVIRON["CHAVE"] "=") == 1 {
      if (!feito) { print ENVIRON["CHAVE"] "=" ENVIRON["VALOR"]; feito = 1 }
      next
    }
    { print }
    END { if (!feito) print ENVIRON["CHAVE"] "=" ENVIRON["VALOR"] }
  ' "$arq" > "$tmp"
  # Mantém dono e modo do arquivo original (o .env é 600 e precisa continuar).
  chmod --reference="$arq" "$tmp" 2>/dev/null || chmod 600 "$tmp"
  mv "$tmp" "$arq"
}

# env_garantir ARQUIVO CHAVE VALOR — grava só se a chave estiver ausente ou vazia.
env_garantir() {
  local arq="$1" chave="$2" valor="$3"
  [ -n "$(env_ler "$arq" "$chave")" ] && return 0
  env_definir "$arq" "$chave" "$valor"
}

# env_remover ARQUIVO CHAVE — tira a linha da chave. Só para configuração que
# deixou de valer (ex.: APP_VERSION de uma imagem construída na VPS, que o
# `env_file` do compose passaria por cima da versão gravada na imagem).
env_remover() {
  local arq="$1" chave="$2" tmp
  [ -f "$arq" ] || return 0
  [ -n "$(env_ler "$arq" "$chave")" ] || grep -q "^${chave}=" "$arq" || return 0
  tmp="$(mktemp "${arq}.XXXXXX")"
  CHAVE="$chave" awk 'index($0, ENVIRON["CHAVE"] "=") != 1' "$arq" > "$tmp"
  chmod --reference="$arq" "$tmp" 2>/dev/null || chmod 600 "$tmp"
  mv "$tmp" "$arq"
}

# classificar_sistema ID VERSION_ID [ID_LIKE] — onde o kit foi (ou não) provado. Imprime UMA palavra:
#   testado        instalação fresca, atualização e backup provados nesta versão
#   a-testar       suportado de nome, ainda sem a prova numa VM real (hoje nenhuma versão está aqui: a 26.04 saiu em 10/11/2026, issue #226)
#   nao-testado    Ubuntu/Debian de outra versão: o kit usa apt e costuma funcionar, mas ninguém provou
#   nao-suportado  nem Ubuntu nem Debian nem derivado: o kit instala pacotes com apt
# A matriz mora aqui e em docs/runbooks/instalacao-vps-limpa.md (seção «Sistemas»); o teste
# tests/shell/kit-funcoes.test.sh cobra que as duas dizem o mesmo.
classificar_sistema() {
  local id="${1:-}" versao="${2:-}" like="${3:-}"
  case "$id:$versao" in
    ubuntu:24.04) printf 'testado' ;;
    ubuntu:26.04) printf 'testado' ;;
    ubuntu:*|debian:*) printf 'nao-testado' ;;
    *) case " $like " in *" debian "*|*" ubuntu "*) printf 'nao-testado' ;; *) printf 'nao-suportado' ;; esac ;;
  esac
}

# exigir_root — o kit mexe em /etc, no Docker e no proxy do sistema.
exigir_root() {
  [ "$(id -u)" -eq 0 ] || falha "Rode como root (sudo $0)."
}

# assunto_do_molde MODELO IDIOMA — o assunto do e-mail de acesso do GoTrue
# (confirmation | recovery). São as mesmas frases de `COPIA` em
# lib/email/templates/acesso-gotrue.ts, sem a marca: o assunto é variável de
# ambiente, fixa, e a marca mora no banco e muda pela tela.
assunto_do_molde() {
  case "$1:$2" in
    confirmation:es) printf 'Confirma tu correo' ;;
    confirmation:en) printf 'Confirm your email' ;;
    confirmation:*)  printf 'Confirme seu e-mail' ;;
    recovery:es)     printf 'Restablece tu contraseña' ;;
    recovery:en)     printf 'Reset your password' ;;
    recovery:*)      printf 'Redefinir sua senha' ;;
  esac
}

# eh_valor_do_kit_para_molde VALOR — o valor é um que o próprio kit grava (URL
# interna do app, ou um dos assuntos acima)? Só esses o kit regrava quando o
# idioma muda; o que o operador escreveu à mão fica.
eh_valor_do_kit_para_molde() {
  local m i
  case "$1" in ""|http://app:3000/email-templates/*) return 0 ;; esac
  for m in confirmation recovery; do
    for i in pt-BR es en; do
      [ "$1" = "$(assunto_do_molde "$m" "$i")" ] && return 0
    done
  done
  return 1
}

# idioma_valido BRUTO — o código do idioma servido, ou vazio. Aceita o jeito
# como uma pessoa responde ("en", "EN", "english", "espanhol", "1"…). Os códigos
# são os idiomas visíveis do registro (lib/i18n/registro.ts), e quem garante que
# não divergem é tests/unit/instalador-oferece-os-idiomas-servidos.test.ts. O
# bootstrap-owner fecha para pt-BR diante de qualquer outra coisa, então errar
# aqui nunca grava lixo.
idioma_valido() {
  case "$(printf '%s' "$1" | tr 'A-Z' 'a-z' | tr -d '[:space:]')" in
    1|pt|pt-br|ptbr|portugues|português|portuguese) printf 'pt-BR' ;;
    2|es|espanhol|español|espanol|spanish) printf 'es' ;;
    3|en|ingles|inglês|english) printf 'en' ;;
  esac
}

# assinatura_padrao_do_webhook IMAGEM — o valor inicial de
# WAHA_WEBHOOK_REQUIRE_SIGNATURE para a imagem do WAHA da instalação. Só o
# WAHA Plus (devlikeapro/waha-plus) assina as entregas; o Core não (medido em
# 2026.7.2), e exigir assinatura dele recusa todo evento. Semente da primeira
# rodada: quem grava é env_garantir, que nunca sobrescreve (#58).
assinatura_padrao_do_webhook() {
  case "$1" in
    devlikeapro/waha-plus*) printf 'true' ;;
    *) printf 'false' ;;
  esac
}

# ---- O baseline nunca enfileira o app inteiro (issue #405) ----------------
#
# O dump começa com `SET lock_timeout = 0;` — esperar lock PARA SEMPRE. Na
# atualização o baseline roda com o app em uso, e uma DDL (`alter table …`) que
# espera um lock entra na fila com pedido EXCLUSIVO: toda consulta que chega
# depois na mesma tabela espera atrás dela, inclusive a do PostgREST. Em
# 11/12/2026 uma transação do worker parada havia 13 min segurou o
# `alter table crm_proposals` do baseline, e a produção inteira respondeu
# "Erro interno" por 14 minutos.
#
# Com teto, a DDL que não consegue o lock em poucos segundos DESISTE (o app
# espera no máximo esse tempo) e o baseline, que é idempotente, roda de novo
# depois de uma pausa — a mesma receita do deadlock.
: "${BASELINE_LOCK_TIMEOUT:=5s}"

# baseline_com_teto_de_espera ARQUIVO — o baseline com o teto de espera por
# lock no lugar do `0` do dump. Só a linha EXATA do cabeçalho muda: sem ela o
# arquivo sai igual, e quem cobra que ela existe é
# tests/shell/kit-aplicar-schema.test.sh.
baseline_com_teto_de_espera() {
  sed "s/^SET lock_timeout = 0;\$/SET lock_timeout = '$BASELINE_LOCK_TIMEOUT';/" "$1"
}

# banco_desistiu_por_disputa ARQUIVO — verdadeiro quando a saída de erro do
# psql diz que o banco DESISTIU por disputa com outra sessão, e não por defeito
# do que foi pedido: deadlock, ou o teto de espera por lock acima. A mensagem é
# a do servidor, em inglês — a imagem do banco nasce com `lc_messages` em inglês.
banco_desistiu_por_disputa() {
  grep -qE 'deadlock detected|canceling statement due to lock timeout' "$1"
}
