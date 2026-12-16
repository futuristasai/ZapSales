---
impacto: capacidade_nova
secao: adicionado
titulo: O instalador troca o ZapSales Lite pelo ZapSales sem perder os dados
---

Quem começou pelo ZapSales Lite e comprou o ZapSales agora faz o upgrade na mesma VPS, pelo mesmo
comando de instalação. O instalador reconhece o Lite e troca os programas, mas mantém o banco:
organização, equipe, contatos, conversas, mensagens, agentes, conhecimento, agenda e números
conectados continuam como estavam.

- A compra do ZapSales é ativada antes de qualquer troca. Se ela for recusada, ou se faltar
  conexão, o Lite segue funcionando como estava.
- Os limites do Lite (dois agentes, dois números, três pessoas) saem do banco no upgrade.
- A pasta do Lite fica guardada em `/var/backups/zapsales`, caso seja preciso consultar algo.
