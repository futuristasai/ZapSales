/**
 * A TROCA RÁPIDA DO CABEÇALHO DO AGENTE — número de WhatsApp e modelo de IA.
 *
 * O dono do produto pediu (07/12/2026) que as duas coisas que mais mudam num
 * agente que já atende — por qual número ele fala e qual inteligência escreve as
 * respostas — fiquem à vista no topo da ficha E se troquem ali mesmo. Antes,
 * as duas moravam no fim do formulário (papéis diferentes, inclusive) e só
 * valiam depois de "Salvar rascunho" + "Publicar".
 *
 * ─── O que a troca faz ──────────────────────────────────────────────────────
 *
 * Vale NA HORA, como a "Como ele atende agora": a versão publicada é COPIADA
 * inteira para uma versão nova, só com o campo trocado, e essa versão é
 * publicada. O Histórico ganha uma linha (dá para voltar), e nada além do campo
 * escolhido muda no que o cliente recebe.
 *
 * Se havia um RASCUNHO em andamento (mais novo que a publicada), ele não pode
 * ficar para trás: a versão nova passaria à frente dele e a régua da tela
 * (`versoes-da-tela.ts`) o chamaria de superado — o trabalho sumiria do editor.
 * Então o rascunho é RENUMERADO para depois da versão nova e recebe a mesma
 * troca, para que o próximo "Publicar" não desfaça o que o cabeçalho fez.
 *
 * Este arquivo é a parte pura (forma da entrada, o que se copia e o que muda);
 * quem fala com o banco é `trocarNoCabecalhoAction`, em
 * `app/app/ai/agents/[id]/_actions.ts`.
 */
import { z } from "zod";

import { PROVIDERS } from "./validation";

const UUID = z.string().uuid();

export const trocaNoCabecalhoSchema = z
  .object({
    /**
     * A versão publicada que a TELA mostrava. Se outra pessoa publicou nesse
     * meio-tempo, a troca é recusada: copiar a versão nova dela com o número
     * escolhido em cima de outra seria publicar uma configuração que ninguém viu.
     */
    versao_vista: UUID,
    troca: z.discriminatedUnion("campo", [
      z.object({ campo: z.literal("numero"), channel_session_id: UUID }).strict(),
      z
        .object({
          campo: z.literal("modelo"),
          provider: z.enum(PROVIDERS),
          model: z.string().trim().min(1).max(120),
          /** `null` = a chave desta instalação — o mesmo contrato da versão. */
          credential_id: UUID.nullable(),
        })
        .strict(),
    ]),
  })
  .strict();

export type TrocaNoCabecalho = z.infer<typeof trocaNoCabecalhoSchema>["troca"];

/** As colunas que mudam com a troca, prontas para o insert/update da versão. */
export function camposDaTroca(troca: TrocaNoCabecalho): Record<string, unknown> {
  if (troca.campo === "numero") return { channel_session_id: troca.channel_session_id };
  return { provider: troca.provider, model: troca.model, credential_id: troca.credential_id };
}

/** A troca não muda nada em relação à versão de origem? */
export function trocaSemEfeito(troca: TrocaNoCabecalho, origem: Record<string, unknown>): boolean {
  return Object.entries(camposDaTroca(troca)).every(([k, v]) => (origem[k] ?? null) === v);
}

/**
 * As colunas que são da LINHA, não do conteúdo: identidade, posição na
 * sequência e o ciclo de vida. Todo o resto é copiado — de propósito por
 * exclusão, e não por lista do que copiar: o `revertToVersionAction` copia
 * campo a campo, e cada coluna nova da versão (áudio, temas, ferramentas
 * externas…) precisou ser lembrada ali. Aqui uma coluna nova vem junto sozinha.
 */
export const COLUNAS_DA_LINHA = [
  "id",
  "organization_id",
  "agent_id",
  "version_number",
  "status",
  "published_at",
  "superseded_at",
  "created_at",
  "created_by",
  "updated_at",
  "provisioning_origin",
] as const;

/** O conteúdo da versão, sem as colunas da linha — o que vai para a cópia. */
export function conteudoDaVersao(linha: Record<string, unknown>): Record<string, unknown> {
  const copia: Record<string, unknown> = { ...linha };
  for (const c of COLUNAS_DA_LINHA) delete copia[c];
  return copia;
}
