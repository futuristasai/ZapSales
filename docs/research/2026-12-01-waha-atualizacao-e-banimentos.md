# WAHA: para qual versão subir, o que muda e o que há de verdade sobre os banimentos

Pesquisa em fontes primárias feita em 2026-12-01. Ponto de partida: `devlikeapro/waha:latest-2026.7.2` (x86) e `devlikeapro/waha:noweb-arm-2026.7.2` (ARM64), engine NOWEB.

Como ler: cada afirmação traz a fonte que é dona dela. "Verificado no código" quer dizer que baixei os dois tags do repositório `devlikeapro/waha` e comparei os arquivos. Nada aqui foi provado subindo o contêiner — é leitura de código, de notas de release e de respostas de API.

## Resumo

- **Versão recomendada: `2026.10.1`** (publicada em 2026-10-28). É a última release que existe: não há `2026.11.x` nem `2026.12.x` no GitHub nem no Docker Hub.
- **Tags confirmadas na API do Docker Hub:** `latest-2026.10.1` (amd64), `noweb-2026.10.1` (amd64) e `noweb-arm-2026.10.1` (arm64). O esquema de nomes é o mesmo de `2026.7.2`.
- **Nenhuma mudança incompatível** nos contratos que o CRM usa (chave de API, webhook e HMAC, nome de sessão, `ignore`, formato de ID). Há seis mudanças de comportamento para conferir antes de subir, listadas abaixo.
- **Banimentos: nenhuma versão do WAHA "mitiga banimento".** O que os mantenedores do WAHA e do Baileys documentam é restrição da Meta contra contato frio (erros 463 e 475), que atualização nenhuma corrige. A `2026.10.1` só passa a **mostrar** essas restrições por API e evento.
- **A `2026.10.1` não corrige a queda de sessão a cada ~50 minutos** (`Stream Errored (ack)`), que começou entre setembro e novembro de 2026 por mudança de protocolo do WhatsApp. A correção está no ramo `dev` (versão `2026.11.1`), ainda sem release nem imagem.
- **Grau de confiança:** alto para versão, tags e compatibilidade de contrato (API e diff de código); médio para o comportamento em produção (não executei); baixo para qualquer promessa de "menos banimento" — não achei evidência.

## Releases depois de 2026.7.2

Fonte: `https://api.github.com/repos/devlikeapro/waha/releases?per_page=50` e as páginas de cada release. O changelog do site (`https://waha.devlike.pro/docs/overview/changelog/`) lista as mesmas versões, sem datas, e a mais nova é `2026.10.1`.

| Versão | Publicada (UTC) | O que importa para NOWEB e para o CRM |
|---|---|---|
| `2026.8.1` | 2026-08-14 | `WAHA_NOWEB_WA_VERSION=auto-web\|auto-baileys` (busca a versão do WhatsApp Web ao iniciar). **Message Capping**: `GET /api/sessions/{session}/capping`, `me.messageCapping` e evento `session.status`. **Reachout Timelock**: `GET /api/sessions/{session}/timelock`. Parada de sessão e de processo mais confiável. Correção de `group.v2.leave` no NOWEB. |
| `2026.8.2` | 2026-09-01 | `POST /api/sendSticker`. Controle fino de download de mídia (`WAHA_EVENTS_DOWNLOAD_MEDIA*`, `WAHA_API_DOWNLOAD_MEDIA*`). API de aprovação e pedidos de entrada em grupo, evento `group.v2.participants.join-request`. `GET /metrics` (Prometheus, opcional) e contexto de trace nos logs. `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` respeitados no download de mídia. |
| `2026.9.1` | 2026-09-22 | Apps de resolução de número (inclui o do 9º dígito brasileiro, que entrou na `2026.8.2`). NOWEB: mídia expirada passa a ser pedida de novo ao telefone; miniaturas no histórico; correção de download de `interactiveMessageTemplate`. Enquete com opções vazias ou repetidas devolve `400`. |
| `2026.9.2` | 2026-10-02 | NOWEB: correção de apagar mensagem de canal, editar legenda em canal e atualizar contato. `GET/PUT .../member-share-history-mode` em grupos. |
| `2026.10.1` | 2026-10-28 | NOWEB: correção de sincronização de estado do app (#2298), de pares `@lid` → telefone que o engine já conhecia (#2305), de `GET /api/{session}/lids/count` com `500` no PostgreSQL, de mensagens em conversa com mensagens temporárias, e "up proto". Segurança: Node.js 24.22 (CVE-2026-111497), `file-type` (CVE-2026-31808), `shell-quote` (CVE-2026-13311), `sharp`; `x-api-key` removida dos logs de websocket e valores não-texto de `x-api-key` recusados. Etiquetas com `type` e `isActive`; tags de membro de grupo e evento `group.v2.participants.tag`. |

Páginas: `https://github.com/devlikeapro/waha/releases/tag/2026.8.1`, `.../2026.8.2`, `.../2026.9.1`, `.../2026.9.2`, `.../2026.10.1`.

O que existe depois da `2026.10.1`, sem ser release:

- O ramo padrão `core` parou em 2026-10-28 (commit `c42f68ab2`).
- O ramo `dev` está 34 commits à frente, com `version: '2026.11.1'` em `src/version.ts` e último commit em 2026-11-26. Fonte: `https://api.github.com/repos/devlikeapro/waha/compare/2026.10.1...dev`.
- A tag Docker `dev` foi enviada pela última vez em 2026-10-29, antes das correções de novembro do ramo `dev`.

## Tags Docker confirmadas

Fonte: `https://hub.docker.com/v2/repositories/devlikeapro/waha/tags?page_size=100&name=2026.10.1` (7 resultados) e a mesma consulta com `name=2026.7.2`.

| Tag | Arquitetura | Enviada (UTC) | Digest |
|---|---|---|---|
| `latest-2026.10.1` | amd64 | 2026-10-28 09:22 | `sha256:2fc1787ddbd343ed2e7d59482846d1b22aa5ca134e29aa8d42d0e88c54e24779` |
| `noweb-2026.10.1` | amd64 | 2026-10-28 09:21 | `sha256:0d64cce14a922f61bb9a620474086d1f5695f2522e7e1088704e6eca3a085d0c` |
| `noweb-arm-2026.10.1` | arm64 | 2026-10-28 09:20 | `sha256:fce6ae58ba819221521b2673704ef9e6d87f98571d67daec62eb737edd77c2c9` |

As outras quatro tags da versão: `arm-2026.10.1` (arm64), `chrome-2026.10.1`, `gows-2026.10.1` (amd64) e `gows-arm-2026.10.1` (arm64).

- **Esquema de nomes:** não mudou. As mesmas sete formas existem em `2026.7.2`, `2026.8.1`, `2026.8.2`, `2026.9.1`, `2026.9.2` e `2026.10.1`. A documentação descreve o padrão como `devlikeapro/{image}:{browser}[-cpu][-version]` (`https://waha.devlike.pro/docs/how-to/engines/`).
- **Uma diferença no manifesto:** as tags de `2026.7.2` listam duas entradas (a arquitetura e uma `unknown/unknown`, que é o manifesto de atestação); de `2026.8.1` em diante listam só a arquitetura. O nome e a arquitetura da imagem não mudam.
- **`latest-<versão>` é a imagem com Chromium** (padrão do engine WEBJS, 1,07 GB comprimida); `noweb-<versão>` é a x86 sem navegador (757 MB). O x86 de hoje usa a primeira e o ARM usa a sem navegador. As duas formas x86 existem para `2026.10.1`.
- **Não existem:** `*-2026.11*` e `*-2026.12*` (consulta devolveu `count: 0`). O repositório `devlikeapro/waha-plus` devolve "object not found" na API pública.

## Breaking changes

Método: baixei os tags `2026.7.2` e `2026.10.1` (`https://codeload.github.com/devlikeapro/waha/tar.gz/refs/tags/<tag>`) e comparei arquivo a arquivo. São 177 commits e 326 arquivos alterados.

### O que não mudou (verificado no código)

| Contrato | Evidência |
|---|---|
| Chave de API (`WAHA_API_KEY` com hash sha512) | `src/core/auth/config.ts` não foi alterado. Em `ApiKeyAuthService.ts` e `HeaderOrQueryApiKeyStrategy.ts` só entrou a recusa de valor que não é texto. |
| Webhook global (`WHATSAPP_HOOK_URL`, `WHATSAPP_HOOK_EVENTS`, `WHATSAPP_HOOK_HMAC_KEY`, `WHATSAPP_HOOK_CUSTOM_HEADERS`…) | O código foi movido de `src/core/config/GlobalWebhookConfig.ts` para `src/modules/waha-webhook/webhook.config.ts` com as mesmas variáveis. |
| Assinatura HMAC sha512 e envio do webhook | `WebhookSender.ts` foi movido para `src/modules/waha-webhook/WebhookPlugin.sender.ts` com conteúdo idêntico (diff vazio). `src/structures/webhooks.config.dto.ts` não foi alterado. |
| Nome de sessão | `src/nestjs/validation/SessionName.ts` não foi alterado: `MaxLength(64 - 'waha_noweb'.length)` = 54 e `^[a-zA-Z0-9_-]*$`. |
| Filtro `ignore` (status, grupos, canais, broadcast) | `src/core/utils/jids.ts` não foi alterado e o trecho de `config.service.ts` que lê as variáveis de `ignore` também não. |
| Formato de ID de mensagem | `buildMessageId` foi movido para `src/core/engines/noweb/utils.ts` com a mesma forma: `false_11111111111@c.us_AAA[_participante]`. |
| `/api/sendText`, `/api/sendImage`, `/api/sendFile` | `chatting.controller.ts` só ganhou `sendSticker` e validação em `sendPoll`. Os DTOs de texto, imagem e arquivo só tiveram `mentions` exposto na documentação. |
| `/api/{session}/auth/qr` | `auth.controller.ts` não foi alterado. |
| `/api/{session}/groups` | `groups.controller.ts` só recebeu rotas novas (201 linhas a mais, 1 linha de import trocada). |
| `noweb.store` | `sessions.dto.ts` só recebeu campos novos para GOWS, capping e logout. |
| Limites Core × Plus | O Plus foi incorporado ao Core na `2026.6.1`, antes da `2026.7.2` ("every feature that used to need a Plus subscription ships in the free, public image", `https://waha.devlike.pro/blog/waha-2026-6/`, 2026-06-21). Entre os dois tags nenhuma restrição `AvailableInPlusVersion` foi acrescentada. |

### Mudanças de comportamento para conferir no CRM

1. **`GET /api/{session}/chats` passou a ter `limit=20` por padrão** (`ChatsPaginationParams` em `src/structures/chats.dto.ts`, PR #2254, na `2026.9.1`). Antes, sem `limit`, não havia padrão. Quem lista conversas sem paginar recebe só 20.
2. **`WAHA_PRESENCE_AUTO_ONLINE_DURATION_SECONDS` mudou de 25 para 90 segundos por padrão** (`src/core/env.ts` → `src/modules/waha-maintain-online-status/maintain-online-status.config.ts`). A sessão fica "online" por mais tempo depois de cada atividade, o que segura as notificações no telefone por mais tempo.
3. **`session.status` e `GET /api/sessions/{session}/me` ganharam campos**: `payload.data.messageCapping` e `me.messageCapping`, além de `reachoutTimelock`, que já existia. Só é problema se o validador do webhook recusar campo desconhecido.
4. **Dois eventos novos**: `group.v2.participants.join-request` e `group.v2.participants.tag`. Só chegam a quem assina `*`. A lista de eventos também passou a aceitar prefixo com curinga (`message.*`); nome desconhecido continua ignorado, agora com aviso no log (`src/utils/events.ts`).
5. **Validações novas que devolvem `400`**: enquete (2 a 12 opções únicas, nome até 255 caracteres), campo `event` em `POST /api/{session}/events`, e assunto de grupo vazio.
6. **`downloadMedia` em `GET .../chats/{chatId}/messages`** deixou de ter `true` fixo e passou a seguir `WAHA_API_DOWNLOAD_MEDIA`, que herda `WHATSAPP_DOWNLOAD_MEDIA` (padrão `true`). Sem variável nova, o resultado é o mesmo. `WHATSAPP_DOWNLOAD_MEDIA` e `WHATSAPP_FILES_MIMETYPES` estão marcadas como obsoletas no `.env.example`, mas continuam lidas.

### Mudanças na identidade do cliente perante o WhatsApp (NOWEB)

Não quebram contrato, mas mudam o que o servidor do WhatsApp vê. Fonte: `https://api.github.com/repos/devlikeapro/Baileys/compare/0124c8f073719727fb8db2b08d4b14b81573d82c...f6bf3cfdf9c9acab637e9807d0d069209aa83b7e` (23 commits) e o diff de `session.noweb.core.ts`.

- O NOWEB usa um fork do Baileys (`github:devlikeapro/Baileys#fork-master-2026-04-28`, versão `7.0.0-rc14`) nos dois tags. O que muda é o commit: `0124c8f` na `2026.7.2`, `f6bf3cf` na `2026.10.1`.
- Versão do WhatsApp Web embutida: `2.3000.1043857760` → `2.3000.1050293785`.
- Login: `lidDbMigrated: false` → `true`, e entrou `lc: 1`. Registro: `supportCallLogHistory` e `supportGroupHistory` passaram a `true`, e entraram `thumbnailSyncDaysLimit: 60`, `supportManusHistory` e `supportHatchHistory`.
- O aviso de "digitando" deixou de enviar o atributo `from`.
- A descrição padrão do aparelho mudou de `['Ubuntu', 'Chrome', '22.04.4']` para `['Ubuntu', 'Chrome', '22.0.4']`. Não achei commit nem nota que explique o motivo.

Nenhum desses commits nem as notas de release dizem que a mudança reduz banimento.

### Outras mudanças de base

- Node.js `24.11` → `24.22`; Chrome `140` → `152` na imagem `chrome`.
- `WAHA_NOWEB_WA_VERSION` aceita `auto-web` e `auto-baileys`, com 15 s de limite na busca e volta para a versão embutida em caso de falha (`src/core/config/NowebEngineConfigService.ts`).

## Banimentos

### (i) Causado por versão ou identidade do cliente desatualizada — atualização corrige

- **Queda geral de 28/07/2026.** Todas as sessões NOWEB foram de `STARTING` para `FAILED` porque o engine anunciava uma versão do WhatsApp Web que o servidor passou a recusar. Não era banimento: a sessão voltou sem novo QR quando a versão foi corrigida. Corrigido na `2026.7.2`, que já está em uso. Fontes: `https://github.com/devlikeapro/waha/issues/2191` e `https://github.com/WhiskeySockets/Baileys/issues/2731`.
- **Prevenção de repetição.** A partir da `2026.8.1`, `WAHA_NOWEB_WA_VERSION=auto-web` busca a versão atual em `web.whatsapp.com` a cada início do contêiner; a documentação marca como "recommended" e "safe by design" (`https://waha.devlike.pro/docs/engines/noweb/`). É o único ganho da atualização nesta categoria.
- **Queda a cada ~50 minutos com `Stream Errored (ack)`.** O WhatsApp passou a entregar status de contatos como um bloco `<status>` de primeiro nível, e o Baileys não confirma o recebimento. A sessão segue `WORKING`, mas para de receber mensagens e confirmações. Primeiro registro em 2026-09-28; num servidor com 21 sessões NOWEB chegou a todas em 2026-11-06. Fontes: `https://github.com/WhiskeySockets/Baileys/issues/2858` e `https://github.com/devlikeapro/waha/issues/2346`.
  - **A `2026.10.1` não corrige**, e a `2026.7.2` também não tem o tratamento (conferi `src/Socket/messages-recv.ts` nos commits `0124c8f` e `f6bf3cf` do fork: zero ocorrência de `CB:status`).
  - A correção existe no fork (commit `cf2ad67f4`, 2026-11-11) e no ramo `dev` do WAHA (commit `50e287906`, "fix #2350, fix #2346", 2026-11-11), sem release. No Baileys original, as PRs `#2883` e `#2866` seguem abertas, e a `v7.0.0` saiu em 2026-12-01 sem o tratamento no `master`.
  - Não é banimento, mas é o candidato mais provável para "parou depois de uma atualização da Meta" entre outubro e dezembro.
- **Sessão que para de receber com fila offline acima de 100 itens** (`https://github.com/devlikeapro/waha/issues/2349`) e **sessão `WORKING` que deixa de receber tudo** (`https://github.com/devlikeapro/waha/issues/2364`): relatadas na `2026.10.1`, abertas, sem resposta do mantenedor. O trecho apontado como causa (`offline_batch` com `count: '100'`) já existe no commit do fork usado pela `2026.7.2`, então não são regressões da versão nova.

### (ii) Política e fiscalização da Meta — atualização nenhuma corrige

- **Erro 463 (Reachout Timelock).** O mantenedor do Baileys concluiu: "we have confirmed that 463 is an account restriction error" e "the restriction itself is for new chats not for existing ones" (`https://github.com/WhiskeySockets/Baileys/issues/2441`, aberta em 2026-03-25, ainda aberta). O WAHA descreve assim: "WhatsApp shadow-restricts accounts that message too many new contacts" (`https://waha.devlike.pro/docs/how-to/sessions/`).
- **Erro 475 (Message Capping).** Cota por ciclo de mensagens para contatos novos; ao atingir `CAPPED`, o envio para contato novo falha até o ciclo virar (mesma página do WAHA).
- **O que a `2026.10.1` acrescenta aqui é visibilidade, não proteção:** os endpoints `timelock` e `capping`, e os avisos `FIRST_WARNING` e `SECOND_WARNING` em `session.status`. Com isso o CRM pode parar o contato frio antes do bloqueio.
- **`401 / device_removed` (aparelho desvinculado pelo WhatsApp).** Resposta do mantenedor do WAHA: "The session was likely flagged by WhatsApp; they will continue to do that. But try updating to the latest version; that might help" (`https://github.com/devlikeapro/waha/issues/2136`, 2026-07-08). Em outro relato, com `2026.8.1` e `auto-web`, o problema se repetiu, e a resposta foi tentar a `2026.10.1` (`https://github.com/devlikeapro/waha/issues/2331`).
- **Pedido de mecanismo "anti-ban" no WAHA** (`https://github.com/devlikeapro/waha/issues/2153`, aberto): o mantenedor respondeu apontando o guia de como evitar bloqueio e um guia de aquecimento de número, e aceitou receber uma PR. Não há mecanismo implementado.
- **Vinculação com passkey** (junho e julho de 2026): contas passaram a exigir um passo de passkey ao vincular aparelho (`https://github.com/WhiskeySockets/Baileys/issues/2672`, 93 comentários, aberta). O WAHA `2026.7.1` trouxe pareamento por passkey só para o engine GOWS.

### (iii) Relato sem fonte primária

- **"Onda de banimentos por causa de uma atualização da Meta" entre julho e dezembro de 2026:** não encontrei anúncio da Meta, nota de release nem declaração de mantenedor que descreva uma onda com data e causa. O que existe são os mecanismos acima, cada um com sua data.
- **"O WhatsApp detecta e restringe a conta só por conectar ao WAHA"** (`https://github.com/devlikeapro/waha/issues/2223`): relato de usuários, sem confirmação. A resposta do mantenedor foi o guia de aquecimento.
- **"Banido depois de 20 mensagens"** (comentário em `#2153`) e **"restrição de 24 h depois de 30 a 40 mensagens para contatos novos"** (`https://github.com/WhiskeySockets/Baileys/issues/2800`): relatos de usuários, coerentes com o Reachout Timelock, sem medição.
- **Trocar o User-Agent ou o IP para evitar restrição** (comentário em `https://github.com/devlikeapro/waha/issues/2129`): sugestão de usuário, sem evidência.
- **Conta verificada (selo azul) banida no instante do QR** (`https://github.com/WhiskeySockets/Baileys/issues/2805`): um relato, sem confirmação de mantenedor.
- **whatsapp-web.js:** a busca por "ban", "restricted" e "463" nas issues de `wwebjs/whatsapp-web.js` desde 2026-06-15 não trouxe nenhum relato de onda de banimento.

## Recomendações anti-bloqueio

Fonte: `https://waha.devlike.pro/docs/overview/how-to-avoid-blocking/`. A página não tem data de atualização.

O que recomenda:

- **Só responder.** Nunca iniciar conversa; para começar, enviar ao cliente um link `wa.me` para que ele mande a primeira mensagem.
- **Sequência de envio:** `POST /api/sendSeen` → `POST /api/startTyping` → esperar um intervalo aleatório proporcional ao tamanho da mensagem → `POST /api/stopTyping` → `POST /api/sendText`.
- **Sem ritmo fixo:** esperar de 30 a 60 segundos, aleatórios, entre mensagens.
- **Variar o texto**, incluindo o primeiro nome do destinatário.
- **Não enviar 24 horas por dia.** O exemplo é no máximo 4 mensagens por hora para cada contato que respondeu, com pausa de uma hora.
- **Perfil completo** (foto, nome, recado) e confirmação de leitura enviada.
- **Evitar links marcados como spam** ou sem HTTPS.
- **Primeira mensagem curta e única** quando iniciar uma conversa.
- **Denúncias:** quem não tem o número na agenda vê a pergunta "é spam?"; a página fala em 5 a 10 marcações para banir.

O que é novo em relação a meados de 2026:

- Duas seções, **Reachout Timelock** (erro 463) e **Message Capping** (erro 475), com a mesma orientação: não reiniciar, não deslogar e não parear de novo — a restrição sai sozinha; pausar o contato com números novos e acompanhar os avisos. Os endpoints correspondentes entraram na `2026.8.1`.

A página não fala de aquecimento de número, proxy, LID nem versão do WhatsApp. Sobre aquecimento, o mantenedor aponta nas issues um guia de terceiro (`support.whapi.cloud`), que não é fonte primária.

## Política da Meta

- **Termos de Serviço do WhatsApp** (`https://www.whatsapp.com/legal/terms-of-service`): a data de vigência exibida é 4 de janeiro de 2021. Proíbe "bulk messaging, auto-messaging, auto-dialing", criar contas por "unauthorized or automated means" e criar software ou APIs que funcionem como o serviço para uso de terceiros. Não menciona IA. Não há mudança documentada em 2026 nesta página.
- **Central de Ajuda** (`https://faq.whatsapp.com/465883178708358`): o WhatsApp não dá suporte a "apps ou versões não autorizadas"; só o WhatsApp bane ou reverte banimento; cada número tem um pedido de análise. Sem data.
- **Termos da Meta para a WhatsApp Business Platform** (`https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform`, destino do redirecionamento de `whatsapp.com/legal/business-solution-terms`): "Última atualização: 23 de setembro de 2026". A seção 4.7 proíbe provedores de IA (modelos de linguagem, IA generativa, assistentes de uso geral) de usar a plataforma quando a IA é a "funcionalidade principal" e não "incidental ou auxiliar", a critério da Meta. Vale para a API oficial, não para o WAHA.
- **Política de Mensagens do WhatsApp Business** (`https://whatsappbusiness.com/pt-br/policy/`, destino do redirecionamento de `business.whatsapp.com/policy`): "Última atualização: 23 de setembro de 2026". Permite automação na janela de 24 horas com caminho de escalonamento (inclui transferência para atendente humano), exige opt-in, e diz que o uso de serviço que viola os termos, com o exemplo de envio em massa não autorizado, pode levar a restrição ou remoção do acesso. Não tem regra sobre assistentes de IA.
- **Fiscalização na API oficial** (`https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement`): bloqueios de 1 ou 3 dias para modelos, de 5, 7 ou 30 dias para qualquer envio, e bloqueio indefinido removível só por recurso. Sem data de 2026.

O que isso responde: há atualização datada de 23/09/2026 nos termos e na política da plataforma oficial, mas as páginas não dizem o que mudou nessa data. A regra de IA de uso geral existe e é da API oficial. Não há texto novo de 2026 sobre clientes não-oficiais: a proibição de automação e de envio em massa é a de 2021, e o que mudou foi a fiscalização (463 e 475), documentada pelos mantenedores das bibliotecas e não pela Meta.

## O que não foi possível verificar

- **Comportamento em execução.** Não subi nenhuma das imagens. A compatibilidade foi lida no código; pareamento, envio e recebimento na `2026.10.1` não foram provados.
- **O que mudou em 23/09/2026** nos termos e na política da plataforma oficial: as páginas mostram só a data.
- **Data em que a regra de provedores de IA (seção 4.7) passou a valer:** a página não informa.
- **Texto oficial da Meta sobre a cota de conversas novas.** A busca em `faq.whatsapp.com` não devolveu artigo; só achei cobertura de imprensa (TechCrunch, 2025-10-17), que é fonte secundária.
- **Se o ramo `dev` já carrega a correção do `<status>` no engine.** O `yarn.lock` do ramo `dev` ainda aponta para o commit `f6bf3cf` do fork, anterior à correção `cf2ad67f4`. O commit do WAHA diz que corrige a #2346, mas não confirmei por onde.
- **Motivo da troca `22.04.4` → `22.0.4`** na descrição do aparelho.
- **Efeito das mudanças de LID no remetente do webhook.** As correções de `@lid` → telefone podem mudar em quais mensagens o telefone aparece; isso só se confirma com mensagens reais.
- **Página de planos** (`https://waha.devlike.pro/docs/how-to/plus-version/`): não carregou conteúdo; usei o post de 2026-06-21 e o README.
- **Discussions do `devlikeapro/waha`:** a busca por "ban" desde 2026-07-01 devolveu zero resultados; não naveguei as discussões uma a uma.
- **Issue de segurança `#2338`** (busca de `file.url` sem limite de tempo, tamanho ou filtro de endereço privado, "still present in 2026.10.1"): foi fechada em 2026-11-02 sem comentário; não li o motivo.

## Fontes

WAHA
- `https://api.github.com/repos/devlikeapro/waha/releases?per_page=50`
- `https://github.com/devlikeapro/waha/releases/tag/2026.10.1` (e `2026.9.2`, `2026.9.1`, `2026.8.2`, `2026.8.1`, `2026.7.2`)
- `https://api.github.com/repos/devlikeapro/waha/compare/2026.7.2...2026.10.1`
- `https://api.github.com/repos/devlikeapro/waha/compare/2026.10.1...dev`
- `https://codeload.github.com/devlikeapro/waha/tar.gz/refs/tags/2026.7.2` e `.../2026.10.1`
- `https://hub.docker.com/v2/repositories/devlikeapro/waha/tags?page_size=100&name=2026.10.1` (e `name=2026.7.2`, `2026.8.1`, `2026.8.2`, `2026.9.1`, `2026.9.2`, `2026.11`, `2026.12`)
- `https://waha.devlike.pro/docs/overview/changelog/`
- `https://waha.devlike.pro/docs/overview/how-to-avoid-blocking/`
- `https://waha.devlike.pro/docs/engines/noweb/`
- `https://waha.devlike.pro/docs/how-to/sessions/`
- `https://waha.devlike.pro/docs/how-to/engines/`
- `https://waha.devlike.pro/blog/waha-2026-6/`
- Issues: `https://github.com/devlikeapro/waha/issues/2129`, `/2136`, `/2153`, `/2166`, `/2191`, `/2223`, `/2317`, `/2331`, `/2346`, `/2349`, `/2364`, `/2390`

Baileys e whatsapp-web.js
- `https://api.github.com/repos/devlikeapro/Baileys/compare/0124c8f073719727fb8db2b08d4b14b81573d82c...f6bf3cfdf9c9acab637e9807d0d069209aa83b7e`
- `https://github.com/devlikeapro/Baileys/commit/cf2ad67f42152935c52577525b532126248a564e`
- `https://api.github.com/repos/WhiskeySockets/Baileys/releases`
- `https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json`
- Issues e PRs: `https://github.com/WhiskeySockets/Baileys/issues/2441`, `/2553`, `/2672`, `/2698`, `/2707`, `/2731`, `/2800`, `/2805`, `/2810`, `/2850`, `/2858`, `https://github.com/WhiskeySockets/Baileys/pull/2866`, `/2883`
- `https://github.com/wwebjs/whatsapp-web.js` (busca de issues)

Meta
- `https://www.whatsapp.com/legal/terms-of-service`
- `https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform`
- `https://whatsappbusiness.com/pt-br/policy/`
- `https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement`
- `https://faq.whatsapp.com/465883178708358`

Fonte secundária, usada só como pista
- `https://techcrunch.com/2025/10/17/whatsapp-will-curb-the-number-of-messages-people-and-businesses-can-send-without-a-response`

## Adendo: o que foi medido depois da pesquisa (2026-12-01)

A pesquisa acima é leitura de código e de notas de release. Estas são medições, feitas no mesmo
dia, em contêineres descartáveis (sem volume e sem sessão real) e no log do WAHA de uma
instalação em produção.

**Na instalação em produção, com `latest-2026.7.2`:**

- As duas sessões NOWEB caíram em 2026-12-01, às 00:05 e às 00:18 UTC, e nunca mais passaram do
  login: 119 `Connection Failure` no dia, 59 numa sessão e 60 na outra, seguidos de `FAILED`.
  Até a véspera o log não tem nenhuma `Connection Failure`.
- A versão de cliente usada em todas as 181 conexões do log é a embutida na imagem,
  `2.3000.1043857760`. No mesmo dia `https://web.whatsapp.com/sw.js` publicava
  `client_revision` `1056685290`.
- O WAHA não grava o código da recusa: o `Boom('Connection Failure')` do Baileys leva o código em
  `statusCode`, e o WAHA registra só a mensagem. O que o log permite afirmar é que **não foi
  `401`** (aparelho desvinculado), porque nesse caso o WAHA não tenta de novo, e ele tentou 60
  vezes. Não foi possível distinguir, pelo log, entre `405` (cliente desatualizado) e `403`.
- Duas contas diferentes, recusadas no mesmo dia com 13 minutos de diferença e o mesmo cliente
  de julho, são o padrão da queda geral de 28/07/2026 descrita acima, e não o de banimento
  individual.

**Em contêiner descartável, as duas imagens lado a lado, no mesmo host:**

| Sonda | `latest-2026.7.2` | `latest-2026.10.1` + `auto-web` |
|---|---|---|
| Sessão nova chega a `SCAN_QR_CODE` | não em 20 s (fica `STARTING`) | sim, em 6 s |
| `GET /api/{session}/auth/qr` | `422` (`expected: SCAN_QR_CODE`) | `200` |
| Duas sessões CORE ao mesmo tempo | as duas em `STARTING` | as duas em `SCAN_QR_CODE` |
| Versão do cliente | `2.3000.1043857760` | embutida `2.3000.1050293785`, buscada `2.3000.1056685290` |
| Envelopes de erro (`422` de sessão repetida, `404`, `400` de nome com 55 caracteres) | iguais | iguais |
| `POST start`, `stop`, `restart`, `PUT` de `config.ignore`, `logout`, `DELETE` | iguais | iguais |

Ou seja: em 01/12/2026 a `2026.7.2` já não serve nem para parear um número novo.

**Uma armadilha da versão nova:** `GET /api/sessions/{session}/timelock` e `.../capping` não
respondem enquanto a sessão está em `SCAN_QR_CODE` — a chamada fica presa até o teto de quem
chamou (medido: 20 s, sem resposta). Quem for ler esses dois endpoints precisa de teto próprio e
de só perguntar com a sessão `WORKING`.

**O que continua sem prova:** que a recusa era `405`; o comportamento do `Stream Errored (ack)`
a cada ~50 minutos na `2026.10.1` (a correção está no ramo `dev`, sem imagem); pareamento, envio
e recebimento com conta real na versão nova, que só a instalação em produção mostra.
