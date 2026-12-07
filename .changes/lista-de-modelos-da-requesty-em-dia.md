---
impacto: capacidade_nova
secao: adicionado
titulo: A lista de modelos da Requesty se atualiza sozinha todo dia
---

A Requesty era o último provedor com a lista escrita à mão: cinco modelos, os mesmos desde que o
provedor entrou no ZapSales. Conferindo contra a lista que a própria Requesty publica, ela oferecia
quase 800 modelos; dos cinco que o seletor mostrava, um já não existia lá e outro tinha saído do ar
seis dias antes.

Agora a rodada diária (04:15, e alguns minutos depois de instalar ou atualizar) também percorre a
lista da Requesty. Para quem usa esse provedor:

- **Todos os modelos de conversa aparecem** em **Provedores de IA** e no seletor de modelo do
  agente, com o preço que a Requesty cobra hoje. O modelo novo entra com o nome que a Requesty usa
  (por exemplo `bedrock/claude-sonnet-4-5@eu-west-1`), porque é esse nome que diz por onde a
  chamada passa. Geradores de imagem ficam de fora.
- **Os cinco que já existiam** mantêm o nome em português e ganham preço e data de saída em dia.
- **Modelo que saiu do ar sai do seletor.** Com data anunciada, sai nesse dia; sumindo da lista sem
  aviso, o ZapSales espera uma semana. Agente já publicado continua como está.
- **A Requesty ganha um modelo padrão**, o GPT-5.6 Luna. Sem isso, a escolha automática do
  primeiro agente cairia no mais barato de centenas de modelos. Se você já escolheu um modelo em
  **Qual IA usar**, a sua escolha continua valendo.

Duas correções que vêm junto e valem para todos os provedores:

- **O gasto contado usa o preço de quem atendeu a chamada.** O mesmo modelo pode custar diferente
  na OpenRouter e na Requesty (medimos um caso em que o preço era o dobro), e a conta de algumas
  tarefas auxiliares usava sempre o mais barato dos dois.
- **Listas grandes deixam de ser cortadas.** O banco entrega no máximo mil linhas por consulta, sem
  avisar. Com a lista da Requesty o catálogo passa disso, e as telas e a conta de gasto passaram a
  ler em partes até o fim.

Se a Requesty estiver fora do ar na hora da rodada, as listas dos outros provedores são atualizadas
normalmente e a dela fica como estava até o dia seguinte.

Não é preciso fazer nada. A lista é pública e não usa a sua chave nem gasta crédito.
