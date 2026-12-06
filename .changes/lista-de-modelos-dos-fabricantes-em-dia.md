---
impacto: capacidade_nova
secao: adicionado
titulo: A lista de modelos da OpenAI, do Google, da Anthropic e da DeepSeek se atualiza sozinha todo dia
---

Até aqui só a lista da OpenRouter era atualizada todo dia. As listas da OpenAI, do Google e da
DeepSeek eram escritas à mão a cada versão do ZapSales, e por isso o seletor de modelos parava no
tempo: a da OpenAI terminava no GPT-5.6 com o GPT-6.2 já disponível, e a do Google ainda oferecia
como padrão um modelo que o próprio Google já redireciona para o sucessor.

Agora a rodada diária (04:15) cuida das quatro, e roda também alguns minutos depois de instalar ou
atualizar, sem esperar a madrugada. O que muda na tela **Qual IA usar** e no seletor de modelo do
agente:

- **Modelo novo aparece sozinho.** Entram os modelos estáveis de conversa que o fabricante atende
  com a chave dele: na OpenAI, a família GPT-5.1 em diante (GPT-6.2 Sol e Astra incluídos); no
  Google, do Gemini 3.1 Flash-Lite ao Gemini 4; na Anthropic, toda a geração 5. Versões de
  teste, de imagem, de áudio e de programação ficam de fora.
- **O preço fica em dia.** O valor por milhão de tokens passa a ser o que o fabricante cobra hoje
  na tarifa normal, inclusive o desconto do trecho repetido da conversa (cache). Isso corrige o
  gasto contado e o teto de orçamento de quem usa os modelos mais novos.
- **Modelo aposentado sai do seletor.** Quando o fabricante anuncia a data, o modelo sai assim
  que ela passa; quando ele some da lista sem aviso, o ZapSales espera uma semana antes de tirar, para não
  reagir a uma falha passageira. Agente já publicado num modelo que saiu continua como está: o que
  muda é que ele deixa de ser oferecido para novas escolhas.
- **O padrão acompanha.** Se o modelo padrão de um provedor for aposentado, o padrão passa ao
  mais novo da mesma família. Nesta versão isso acontece uma vez: o padrão do Google vai do
  Gemini 3.5 Flash para o Gemini 3.6 Flash. Padrão escolhido por você em **Qual IA usar** não
  é trocado.

O nome e a descrição em português dos modelos que já existiam foram mantidos.

Uma limitação conhecida: a DeepSeek não publica uma lista que permita reconhecer com segurança um
modelo de nome novo. Os dois modelos atuais dela passam a ter preço e data de aposentadoria em
dia; um modelo de nome novo ainda depende de uma versão do ZapSales.

Não é preciso fazer nada. A lista é pública e não usa a sua chave nem gasta crédito.
