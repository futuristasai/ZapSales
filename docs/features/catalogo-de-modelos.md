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

Nesta versão as particularidades são **gravadas**; o motor do agente ainda não
as consulta para montar a chamada.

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
