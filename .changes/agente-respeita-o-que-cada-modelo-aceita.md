---
impacto: nada_mudou
secao: corrigido
titulo: O agente passa a mandar a cada modelo só o que ele aceita
---

Os modelos de IA deixaram de aceitar os mesmos ajustes. Vários dos mais novos recusam a
temperatura, cada um aceita níveis diferentes de raciocínio e cada um tem um teto próprio de
tamanho de resposta. Como a lista de modelos agora se atualiza sozinha, um modelo recém-lançado
pode aparecer no seletor antes de o ZapSales saber lidar com ele. Esta versão fecha esse vão: o
que cada modelo aceita vem da mesma lista diária, e o agente monta a chamada de acordo.

- **Raciocínio da OpenAI (`OPENAI_REASONING_EFFORT`).** Quem usa essa opção para deixar o agente
  mais rápido tinha um risco escondido: o valor é um só para a instalação, e um modelo que não
  aceita o nível escolhido (o GPT-6.2 Sol, por exemplo, não aceita `none`) devolvia erro em toda
  resposta, deixando o agente mudo. Agora vai o nível aceito mais próximo.
- **Temperatura.** Não é mais enviada ao modelo que a recusa ou ignora. No editor do agente, o
  campo **Temperatura** avisa quando o modelo escolhido não usa o ajuste; o número fica guardado
  e volta a valer se você trocar de modelo.
- **Tamanho da resposta.** O limite configurado desce sozinho ao máximo que o modelo entrega, em
  vez de a chamada ser recusada. E as tarefas curtas (medir o clima da conversa, sugerir o funil
  no primeiro acesso) ganham folga nos modelos que pensam antes de responder: sem ela a resposta
  voltava vazia, e a sugestão de funil caía no modelo genérico sem avisar.
- **Modelo padrão.** O seletor de **Provedores de IA › Modelo padrão** deixa de oferecer modelos
  que não conversam (como o de busca no seu material).

Modelo fora da lista (provedor personalizado, por exemplo) continua exatamente como estava.

Não é preciso fazer nada.
