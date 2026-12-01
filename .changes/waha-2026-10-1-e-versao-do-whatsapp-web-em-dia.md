---
impacto: nada_mudou
secao: corrigido
titulo: Número conectado por QR code não cai mais por causa de cliente desatualizado
---

O serviço que liga o ZapSales ao WhatsApp por QR code (WAHA) sobe da versão 2026.7.2 para a
2026.10.1, e passa a buscar a versão corrente do WhatsApp Web toda vez que inicia.

A versão antiga se apresentava ao WhatsApp com uma identificação gravada em julho. Em 1º de
dezembro de 2026 o WhatsApp deixou de aceitá-la: os números conectados por QR code caíram
sozinhos, apareceram como «Caiu» em Conexões e não voltavam ao clicar em Reconectar. Parece
banimento, e não é — a conta segue normal no celular.

A atualização troca o serviço sozinha, sem editar arquivo nenhum. Se depois dela um número
continuar como «Caiu», abra **Conexões** e clique em **Reconectar**; só será preciso ler o QR
code de novo se o próprio WhatsApp tiver desconectado o aparelho.

Isto não muda as regras do WhatsApp contra mensagens para quem nunca falou com você: disparo em
massa continua sendo trabalho da API Oficial, e os limites de ritmo e de aquecimento do número
seguem valendo.
