/**
 * Grava uma CÓPIA de uma versão do agente como rascunho novo, v(max+1), com
 * alguns campos trocados — o veículo da troca rápida do topo da ficha
 * (`lib/ai/agents/troca-no-cabecalho.ts`).
 *
 * A cópia é por EXCLUSÃO: a linha de origem inteira (lida com `select("*")`),
 * menos as colunas que são da linha (`COLUNAS_DA_LINHA`). Nenhuma coluna de
 * conteúdo é escrita à mão aqui, e por isso este arquivo está fora da cobrança
 * de `tests/unit/agent-version-columns-drift.test.ts` — a cerca existe para o
 * INSERT literal que esquece uma chave nova; aqui uma coluna nova vem junto
 * sozinha (`tests/unit/troca-no-cabecalho.test.ts` prova com `multimodal_input`,
 * coluna que a lista do revert não leva).
 */
import type { createAdminClient } from "@/lib/supabase/admin";

import { conteudoDaVersao } from "./troca-no-cabecalho";

type Admin = ReturnType<typeof createAdminClient>;

export async function inserirCopiaDaVersao(
  admin: Admin,
  args: {
    orgId: string;
    agentId: string;
    /** A linha de origem, inteira. */
    origem: Record<string, unknown>;
    /** O que muda na cópia. */
    campos: Record<string, unknown>;
    autorId: string;
  },
): Promise<{ ok: true; id: string; version_number: number } | { ok: false; message: string }> {
  // Service role bypassa RLS: o filtro de organização é manual e obrigatório.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: maxRow } = await admin
      .from("ai_agent_versions")
      .select("version_number")
      .eq("agent_id", args.agentId)
      .eq("organization_id", args.orgId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { data, error } = await admin
      .from("ai_agent_versions")
      .insert({
        ...conteudoDaVersao(args.origem),
        ...args.campos,
        organization_id: args.orgId,
        agent_id: args.agentId,
        version_number: (maxRow?.version_number ?? 0) + 1,
        status: "draft",
        created_by: args.autorId,
      } as never)
      .select("id, version_number")
      .single();
    if (!error && data) {
      const d = data as { id: string; version_number: number };
      return { ok: true, id: d.id, version_number: d.version_number };
    }
    // 23505 = outro gravou o mesmo número no meio-tempo: tenta o seguinte.
    if (error?.code !== "23505") return { ok: false, message: error?.message ?? "insert_failed" };
  }
  return { ok: false, message: "Conflito de versionamento." };
}
