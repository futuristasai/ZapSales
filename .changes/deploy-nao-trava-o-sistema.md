---
impacto: nada_mudou
secao: corrigido
titulo: A atualização não deixa mais o sistema fora do ar esperando o banco
---

Durante uma atualização, o sistema podia ficar minutos respondendo "Erro interno" em todas as
telas. Isso acontecia quando a atualização precisava mudar uma tabela do banco enquanto uma
operação do atendimento automático estava parada no meio, esperando a resposta da IA. A mudança
ficava na fila, e todo o resto do sistema esperava atrás dela.

Três ajustes evitam isso:

- A atualização espera no máximo alguns segundos por cada tabela. Se não conseguir, desiste e
  tenta de novo pouco depois, sem segurar o resto do sistema.
- A conferência de promessas que a IA faz antes de enviar uma mensagem acontece antes de o envio
  reservar o banco, e não mais no meio dele.
- Uma operação do atendimento que fique parada por mais de 2 minutos é encerrada pelo próprio
  banco, e o sistema abre outra conexão.

Não é preciso fazer nada. Os ajustes valem a partir desta atualização.
