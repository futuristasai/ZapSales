---
impacto: nada_mudou
secao: corrigido
titulo: Número conectado por QR code não fica mais sem receber mensagens por reconexões seguidas
---

O serviço que liga o ZapSales ao WhatsApp por QR code (WAHA) sobe da versão 2026.10.1 para a
2026.11.1, publicada em 2 de dezembro de 2026.

Na versão anterior, o WhatsApp passou a mandar a algumas contas um tipo de aviso de status que o
serviço não sabia confirmar. O efeito: a conexão caía e voltava sozinha várias vezes por dia e,
entre uma queda e outra, o número podia ficar um tempo sem receber mensagens nem atualizar os
tiques de entrega, mesmo aparecendo como conectado. Medido numa instalação com dois números:
49 reconexões desse tipo em 48 horas. A versão nova confirma esse aviso e a conexão fica de pé.

Ela também corrige o tique de entrega de mensagens enviadas em grupos, que ficava parado em
«pendente».

A atualização troca o serviço sozinha, sem editar arquivo nenhum e sem ler o QR code de novo.

Uma novidade dessa versão do WAHA fica de fora de propósito: status publicado dentro de um grupo
passou a chegar como se fosse mensagem do grupo. O ZapSales continua ignorando status, então os
grupos ligados em **Conexões › Grupos** seguem mostrando só as mensagens da conversa.
