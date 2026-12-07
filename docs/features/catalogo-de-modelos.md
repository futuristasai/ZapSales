# Catálogo de modelos de IA: como ele se mantém em dia

A lista que aparece no seletor **Modelo** do agente e em **Qual IA usar** vem da
tabela `ai_models`, uma só para a instalação inteira. Ela é mantida por uma
rodada diária — `app/api/v1/cron/sync-model-catalog`, às 04:15 e também alguns
minutos depois de instalar ou atualizar (`docker/scheduler/entrypoint.sh`).

## De onde vêm os dados

Uma origem só, pública e sem chave: a lista da OpenRouter
(`GET https://openrouter.ai/api/v1/models`). Ela alimenta cinco conjuntos de
linhas, e cada conjunto tem o seu dono na coluna `source`:

| `provider` | `source` | O que entra |
|---|---|---|
| `openrouter` | `openrouter` | Tudo que a OpenRouter lista. |
| `anthropic` | `openrouter-anthropic-v2` | O que a Anthropic atende com a chave dela. |
| `openai` | `openrouter-openai` | O que a OpenAI atende com a chave dela. |
| `google` | `openrouter-google` | O que o Google AI Studio atende com a chave dele. |
| `deepseek` | `openrouter-deepseek` | Os dois modelos que a DeepSeek atende. |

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

A Requesty tem lista pública própria e **ainda não é percorrida**: as linhas
dela continuam sendo as das migrations.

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
# o que a última rodada fez, por fonte
docker compose logs app --since 26h | grep sync-model-catalog

# o estado do catálogo
psql "$SUPABASE_DB_URL" -c "select provider, source, count(*) total,
  count(*) filter (where deprecated_at is null) vivos,
  count(*) filter (where missing_since is not null and deprecated_at is null) em_carencia,
  max(synced_at) ultima_rodada
  from public.ai_models group by 1, 2 order by 1, 2;"
```
