---
impacto: capacidade_nova
secao: adicionado
titulo: O sistema avisa quando o modelo de IA de um agente vai sair do ar
---

Os provedores de IA desligam modelos antigos, e costumam anunciar a data com antecedência. O ZapSales
já acompanhava essas datas para tirar o modelo da lista de escolha, mas não avisava quem já estava
usando: o agente publicado seguia no modelo antigo até o dia em que o provedor o desligava, e a
primeira notícia era o cliente sem resposta.

Agora o aviso chega antes, em três lugares:

- **Na Central de avisos.** Quando faltam 30 dias ou menos para o desligamento (ou quando o modelo já
  saiu da lista do provedor), aparece um aviso dizendo qual agente, qual modelo e a data. O botão do
  aviso leva direto ao agente. Há um aviso separado para o **modelo padrão** da empresa, que leva a
  **Provedores de IA**.
- **No campo Modelo do agente.** O modelo com data marcada aparece com a data ao lado do nome, e um
  aviso abaixo do campo pede a troca. Se o modelo do agente já saiu da lista, o campo mostra o nome
  dele com "saiu do ar". Antes ele abria em branco, sem explicação.
- **Em Provedores de IA.** O cartão **Modelo padrão** e o cartão de cada ponto com modelo próprio
  mostram o mesmo aviso, e a lista de escolha traz a data ao lado de cada modelo que vai sair, para
  você não trocar um modelo de saída por outro.

O aviso da Central **se fecha sozinho** depois que você troca o modelo e publica a versão do agente.
Ele aparece uma vez por situação: se você marcar como resolvido para cuidar disso depois, o mesmo
aviso não volta no dia seguinte.

Mais um ajuste: ao tentar publicar um agente num modelo que saiu da lista, a tela agora explica o que
aconteceu e o que fazer, em vez de mostrar um código de erro.

O sistema não troca o modelo de nenhum agente por conta própria. A escolha do modelo novo é sua.

Não é preciso fazer nada. A conferência roda todo dia de madrugada, logo depois da atualização da
lista de modelos.
