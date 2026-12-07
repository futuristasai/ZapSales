# Catálogo de modelos de IA: como ele se mantém em dia

A lista que aparece no seletor **Modelo** do agente e em **Qual IA usar** vem da
tabela `ai_models`, uma só para a instalação inteira. Ela é mantida por uma
rodada diária — `app/api/v1/cron/sync-model-catalog`, às 04:15 e também alguns
minutos depois de instalar ou atualizar (`docker/scheduler/entrypoint.sh`).

## De onde vêm os dados

Duas origens, públicas e sem chave. A lista da OpenRouter
(`GET https://openrouter.ai/api/v1/models`) alimenta cinco conjuntos de linhas;
a da Requesty (`GET https://router.requesty.ai/v1/models`), um. Cada conjunto
tem o seu dono na coluna `source`:

| `provider` | `source` | O que entra |
|---|---|---|
| `openrouter` | `openrouter` | Tudo que a OpenRouter lista. |
| `anthropic` | `openrouter-anthropic-v2` | O que a Anthropic atende com a chave dela. |
| `openai` | `openrouter-openai` | O que a OpenAI atende com a chave dela. |
| `google` | `openrouter-google` | O que o Google AI Studio atende com a chave dele. |
| `deepseek` | `openrouter-deepseek` | Os dois modelos que a DeepSeek atende. |
| `requesty` | `requesty` | Todo modelo de conversa que a Requesty lista. |

Para os fabricantes, a rodada faz uma segunda consulta por modelo
(`/models/{id}/endpoints`) e só aceita o modelo quando há um endpoint **do
próprio fabricante, na tarifa normal**. É dele que saem preço, preço de leitura
do cache, tamanho de contexto, teto de resposta e o que o modelo aceita. O
preço da lista geral é o do hospedeiro mais barato, e os parâmetros dela são a
união de todos os hospedeiros — nenhum dos dois vale para quem chama com a
chave do fabricante.

As regras de cada fabricante (qual id é estável, qual é apelido que o
fabricante redireciona) estão em `lib/ai/catalogo/fabricantes.ts`, e são
medidas contra uma foto real da lista em `tests/unit/catalogo-fabricantes.test.ts`.

### A Requesty

A lista é dela mesma, então não há segunda consulta: o que a Requesty lista é o
que a chave dela atende. A tradução está em `lib/ai/catalogo/requesty.ts` e é
medida contra uma foto real da lista em `tests/unit/catalogo-requesty.test.ts`.

- **Entra** todo modelo com `api: "chat"` que devolve texto. Gerador de imagem
  fica de fora. Variante de região (`@eu-west-1`) e de faixa (`:flex`) é modelo
  próprio, com o id inteiro.
- **O nome é o id.** A lista não traz nome de exibição, e o id é o que distingue
  hospedeiro e região. As cinco linhas da migration 0410 mantêm o nome em
  português.
- **Modelo com data de saída entra**, com a data. Num roteador a pessoa escolhe
  entre o que existe; quem cura quais oferecer são os fabricantes, acima.
- **Temperatura fica como "não sei"** (`sampling: null`): a lista não informa, e
  "não sei" é "não mexa". Níveis de raciocínio e teto de resposta vêm da lista.
- **Sair** segue a regra geral abaixo, com a carência de 7 dias.
- **A Requesty fora do ar não derruba a rodada.** A fonte dela roda primeiro e
  isolada: a falha vira `falhou: true` no log daquela fonte, e a OpenRouter e os
  fabricantes rodam normalmente. O contrário não vale: sem a OpenRouter a rodada
  termina em erro, como sempre, mas o que a Requesty já gravou fica gravado.

As cinco linhas escritas à mão pela 0410 foram entregues à fonte `requesty`
pela migration 0575. Linha `manual` que alguém cadastre no provedor (um modelo
privado da conta, que a lista pública não traz) nunca é aposentada por ausência.

## Entrar, atualizar, sair

- **Entra sozinho** só o modelo estável de conversa, de geração recente, sem
  data de saída anunciada. Versão de teste, de imagem, de áudio e de
  programação não entra.
- **Só atualiza** qualquer outro id que o fabricante atenda e que já exista na
  tabela (os modelos mais antigos que vieram por migration): preço e data de
  saída ficam em dia, mas o id não nasce sozinho.
- **Nome e descrição** que já existiam são preservados — a origem escreve em
  inglês, e a tela é em português.
- **Sair** tem duas portas. Data de saída anunciada (`retires_at`): o modelo é
  aposentado na primeira rodada depois que o dia anunciado termina, mesmo que a
  origem já tenha parado de listá-lo. Sumir da origem sem aviso marca
  `missing_since` e espera **7 dias** antes de aposentar. Conferência que não respondeu não é ausência:
  a linha fica como está.
- **A atualização do sistema não desfaz a aposentadoria**: o `baseline.sql`
  reaplica blocos antigos que reativam algumas linhas, e o bloco da 0574, no fim
  do arquivo, volta a aposentar o que já tinha vencido.
- **Aposentar não apaga**: grava `deprecated_at`. O modelo sai do seletor e a
  publicação de uma versão nova com ele é recusada; agente já publicado
  continua como está, e o custo das chamadas dele continua sendo contado.
- **Piso de sanidade**: se a origem trouxer menos da metade do que já havia, ou
  mais da metade das conferências não responder, a rodada daquela fonte é
  recusada inteira e nada muda.

## O padrão de cada provedor

A sincronização não escolhe padrão (`is_default_for_provider`): ele é decisão
de quem cura o catálogo. O que ela garante é que o padrão não fique num modelo
aposentado ou com data de saída: `fn_reparar_padrao_do_catalogo()` passa o
padrão ao modelo vivo mais novo da **mesma família** (o id sem os números de
versão: `gpt-5.6-terra` → `gpt-6.1-terra`, nunca para outra família). Sem
sucessor, o padrão fica onde está. A função roda no fim de cada rodada e no fim
do `baseline.sql`, porque a atualização reaplica os padrões das migrations
antigas.

O padrão que uma **organização** escolheu em Qual IA usar mora em
`organizations.settings.llm` e não é tocado por nada disso.

Os roteadores diferem aqui. A OpenRouter não tem padrão curado: a escolha
automática (`lib/ai/agents/escolher-modelo.ts`) fica com o modelo pago mais
barato que usa ferramentas. A Requesty tem — `openai/gpt-5.6-luna`, semeado pela
0575 —, porque na lista dela o mais barato com ferramentas é um modelo pequeno
demais para atender cliente.

## Leitura em páginas

O PostgREST corta toda resposta em `PGRST_DB_MAX_ROWS` (1000 no
`docker-compose.prod.yml`) e não avisa. Com a lista da Requesty o catálogo passa
de mil linhas, então toda leitura de `ai_models` ou de `ai_pricing` que pode
trazer muitas linhas usa `lerEmPaginas` (`lib/supabase/ler-em-paginas.ts`): pede
a contagem (`{ count: "exact" }`), ordena por uma chave única e lê até o total.
Quem cobra é `tests/unit/catalogo-de-modelos-lido-em-paginas.test.ts`, que
reprova consulta a essas tabelas sem `range`, `limit`, `single`/`maybeSingle`.

## Preço por provedor

O mesmo id (`google/gemini-3.6-flash`) é vendido pela OpenRouter e pela
Requesty, nem sempre pelo mesmo preço. `ai_pricing` guarda uma linha por id — a
do provedor mais barato. Por isso `computeCost` (`lib/ai/cost.ts`) recebe o
provedor que atendeu a chamada e, para id de roteador (com barra), usa primeiro
o preço da linha daquele provedor em `ai_models`. Sem provedor informado, ou
sem linha, a conta segue como era.

## O que cada modelo aceita

Cada linha guarda em `metadata.capabilities` o que a origem informa sobre o
modelo: níveis de raciocínio aceitos (e se raciocinar é obrigatório), o que
acontece com temperatura, teto de resposta e se dá para obrigar o uso de uma
ferramenta. Só `lib/ai/catalogo/particularidades.ts` lê esse campo. `null` quer
dizer "não sei", nunca "não aceita".

### Como o motor usa

A regra é pura e mora em `lib/ai/catalogo/ajustes-da-chamada.ts`; quem lê a linha
na hora da chamada é `lib/ai/catalogo/particularidades-do-modelo.ts`, com memória
de dez minutos por par (provedor, modelo). Sem linha no catálogo, ou com o banco
fora do ar, a chamada sai exatamente como saía: o ajuste nunca é motivo de o
agente não responder.

| O que | Regra |
|---|---|
| Temperatura, `topP`, `topK` | Não são enviados ao modelo que os recusa (`rejected`) ou ignora (`ignored`). |
| Nível de raciocínio (`OPENAI_REASONING_EFFORT`) | Vira o nível aceito mais próximo do pedido; no empate, o menor. Modelo que o catálogo diz não raciocinar não recebe o campo. Fora do catálogo vale a regra pelo nome do modelo. |
| Teto de resposta | Desce ao máximo que o modelo entrega. Chamada auxiliar com teto próprio (classificar, sugerir funil) ganha 4096 tokens de reserva quando o modelo vai raciocinar, sem passar do limite que a organização escolheu. |

Onde é aplicado: `runModelCall` (todo turno do agente e os pontos auxiliares que
passam por ele), a leitura de clima (`workers/ai-sentiment-worker.ts`), a
sugestão de funil do onboarding (`app/actions/onboarding/montarQuadro.ts`) e a
descrição de imagem (`workers/media-derive-worker.ts`, só o nível de raciocínio).

Quando houve ajuste, a linha de log `llm: chamada concluída` traz
`ajustes_ao_modelo` com o que mudou (`amostragem_retirada`,
`reserva_para_raciocinio`, `teto_limitado_ao_modelo`). É a resposta a "por que a
temperatura que eu configurei não está valendo":

```bash
docker logs --since 1h zapsales-worker-1 2>&1 | grep -a "ajustes_ao_modelo" | tail -5
```

Na tela, o editor do agente avisa embaixo do campo **Temperatura** quando o
modelo escolhido não usa o ajuste. A informação vem da rota do seletor
(`GET /api/v1/ai/providers/:provider/models`, campo `sampling`).

Ainda não usado: `forced_tool_choice`. Nenhuma chamada do produto obriga uma
ferramenta hoje.

## Aviso de modelo saindo do ar

Aposentar uma linha a tira do seletor, mas **não troca o modelo de ninguém**: o
agente já publicado nela segue chamando um identificador que o provedor vai
recusar. Três superfícies avisam, todas pela mesma regra
(`lib/ai/catalogo/saida-do-modelo.ts`):

| Onde | Quando | O que aparece |
|---|---|---|
| **Central** (`agent_inbox_items`, kind `modelo_saindo_do_ar`) | o modelo já saiu da lista, ou sai em até 30 dias | um aviso por agente publicado (leva ao agente) e um pelo modelo padrão da organização (leva a Provedores de IA) |
| **Seletor de modelo do agente** | o modelo escolhido tem data de saída — qualquer data — ou já saiu | a data ao lado do nome na lista, e um aviso abaixo do campo. O modelo salvo que saiu aparece travado, com o nome, em vez do campo em branco |
| **Provedores de IA** | idem | aviso no cartão «Modelo padrão» e no cartão de cada ponto que tem modelo próprio; e a data ao lado do nome nas duas listas de escolha (padrão e ponto), para o substituto não ser outro modelo de saída |

Quem abre e fecha o aviso da Central é o cron
`app/api/v1/cron/modelo-saindo-do-ar`, diário, vinte minutos depois da
sincronização. Ele lê só o banco — sai mesmo no dia em que a lista do provedor
não respondeu. Três regras dele que não são óbvias:

- **Fecha sozinho.** Modelo trocado, agente arquivado ou despublicado: o aviso é
  resolvido na rodada seguinte, inclusive o que alguém marcou como visto.
- **Não insiste.** O aviso nasce uma vez por situação, e a situação é o título
  (agente, modelo e o que vai acontecer). Quem resolveu à mão não o recebe de
  novo no dia seguinte; quando a situação muda — a data chegou, o agente foi
  para outro modelo que também sai — o título muda e nasce um aviso novo.
- **Não avisa no escuro.** Modelo fora do catálogo (provedor personalizado,
  identificador digitado à mão) é "não sei", não alarme. E se qualquer leitura
  da rodada falha, ela termina sem abrir nem fechar nada.

`fora da lista` não quer dizer `parou de responder`: quem saiu por ausência
prolongada pode ainda ser atendido pelo provedor. Por isso o texto diz "saiu da
lista" e a gravidade só é `critical` quando a data anunciada venceu.

Publicar uma versão num modelo aposentado continua recusado pelo banco
(`fn_publish_ai_agent_version`, `model_not_found`); a tela agora diz isso em
português em vez de mostrar o código.

```bash
# o que a rodada fez
docker compose logs app --since 26h | grep modelo-saindo-do-ar

# os avisos deste tipo, por situação
psql "$SUPABASE_DB_URL" -c "select status, count(*) from public.agent_inbox_items
  where kind = 'modelo_saindo_do_ar' group by 1;"
```

## Fixar uma linha à mão

Qualquer valor de `source` que não seja o da fonte nem `manual` tira a linha do
alcance da sincronização:

```sql
update public.ai_models set source = 'curadoria-fixa'
 where provider = 'openai' and model_id = 'gpt-5.5';
```

A partir daí preço, nome e aposentadoria daquela linha só mudam por quem a
editar. `manual` não serve para isso: é o valor padrão da coluna, e a
sincronização adota a linha `manual` que a origem conhece.

## Conferir

```bash
# o que a última rodada fez, por fonte (uma linha por fonte; `falhou` e
# `recusado` aparecem aqui)
docker compose logs app --since 26h | grep sync-model-catalog

# o estado do catálogo
psql "$SUPABASE_DB_URL" -c "select provider, source, count(*) total,
  count(*) filter (where deprecated_at is null) vivos,
  count(*) filter (where missing_since is not null and deprecated_at is null) em_carencia,
  max(synced_at) ultima_rodada
  from public.ai_models group by 1, 2 order by 1, 2;"
```
