-- manifest: A Central passa a avisar quando um agente publicado (ou o modelo padrão) usa um modelo de IA com data de saída próxima ou que já saiu da lista do provedor — kind novo `modelo_saindo_do_ar` (issue #385, entrega 4).
--
-- A sincronização diária do catálogo (0574/0575) já grava `retires_at` (a data que o
-- provedor anunciou) e `deprecated_at` (saiu da lista). Faltava alguém ler isso a favor
-- de quem USA o modelo: o agente publicado seguia chamando um identificador que o
-- provedor ia recusar, sem aviso nenhum.
--
-- Esta migration só abre o vocabulário e o índice. Quem abre e fecha o aviso é o cron
-- `app/api/v1/cron/modelo-saindo-do-ar` (diário, depois da sincronização):
--   * um aviso por agente publicado (`ref_kind = 'ai_agent'`);
--   * um aviso sem referência para o modelo padrão da organização.
--
-- Idempotente: a constraint é derrubada e recriada com a lista inteira (a ÚNICA do
-- baseline, mais o kind novo), e o índice é `if not exists`. Nenhum dado é tocado —
-- a lista só cresce, então nenhuma linha existente passa a violar a constraint.

alter table public.agent_inbox_items
  drop constraint if exists agent_inbox_items_kind_check;

alter table public.agent_inbox_items
  add constraint agent_inbox_items_kind_check check (kind in (
    'appointment_outcome_required',
    'appointment_recovery_review',
    'qr_rescan',
    'routing_unassigned',
    'job_dead',
    'event_dead',
    'budget_exceeded',
    'handoff',
    'promotion_review',
    'judge_unaligned',
    'followup_dead',
    'snooze_expired',
    'next_action_ambiguous',
    'risk_backlog_seeded',
    'reactivation_expired',
    'capabilities_missing',
    'message_send_stuck',
    'midia_nao_lida',
    'channel_template_review',
    'channel_number_alert',
    'promise_unfulfilled',
    'contact_proposal_expired',
    'budget_warning',
    'conhecimento_nao_indexado',
    'voice_call_missed',
    'case_stale',
    'aviso_de_caso_nao_entregue',
    'followup_sem_agente',
    'canal_mudo_sem_numero',
    'proposal_expired_notice',
    'proposal_acceptance_rate_drop',
    'proposal_promised_not_created',
    'proposta_travada',
    'proposta_pronta_para_revisao',
    'org_reativada',
    'jev_pedido_de_humano',
    'jev_parar_de_receber',
    'atendimento_gratis_do_numero',
    'external_tool_failed',
    'external_tool_approval',
    'regra_proposta_pelo_agente',
    'external_api_notice',
    'modelo_saindo_do_ar',
    'other'
  ));

-- A rodada diária lê todos os avisos deste kind (abertos, vistos e resolvidos) para não
-- abrir duas vezes o mesmo.
create index if not exists agent_inbox_items_modelo_saindo_do_ar_idx
  on public.agent_inbox_items (organization_id, ref_id)
  where kind = 'modelo_saindo_do_ar';

notify pgrst, 'reload schema';
