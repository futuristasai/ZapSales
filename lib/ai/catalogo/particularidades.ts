/**
 * O QUE CADA MODELO ACEITA E RECUSA — o único lugar que conhece essa forma.
 *
 * Os fabricantes deixaram de ter uma API uniforme. Medido em 06/12/2026 contra
 * a documentação oficial de cada um:
 *
 *  - **Nível de raciocínio.** Cada modelo aceita um conjunto diferente. O
 *    `gpt-6.2-sol` recusa `none` (raciocinar é obrigatório); o `gpt-6-luna`
 *    aceita; o `gpt-5` original é o único com `minimal`. Mandar um nível fora do
 *    conjunto é erro 400 — o agente fica mudo.
 *  - **Temperatura.** Os modelos de raciocínio da OpenAI não a aceitam; os da
 *    Anthropic a partir da geração 4.7 devolvem erro 400; o Gemini 3.6+ aceita e
 *    ignora (e já avisou que vai passar a recusar).
 *  - **Forçar uma ferramenta.** Fable 5.1/5.2, Opus 5.5 e Sonnet 5.5 recusam.
 *  - **Teto de resposta.** Varia de 16 mil a 128 mil tokens, e nos modelos que
 *    raciocinam o raciocínio é descontado desse teto.
 *
 * Uma tabela escrita à mão com isso envelheceria na semana seguinte. O que este
 * módulo guarda vem da MESMA lista pública que alimenta o catálogo todo dia, e
 * mora em `ai_models.metadata.capabilities`.
 *
 * ## Por que um jsonb, e por que só este arquivo o lê
 *
 * As particularidades mudam de forma a cada geração (o "modo pro" da OpenAI não
 * existia em agosto). Uma coluna por particularidade pediria migration a cada
 * novidade de fabricante. Em troca, `jsonb` lido direto pela tela é o
 * anti-pattern 6 do CLAUDE.md — por isso NINGUÉM lê o campo cru: tudo passa por
 * `lerParticularidades`, que valida e devolve `null` quando a forma é outra.
 *
 * ## `null` é "não sei", nunca "não aceita"
 *
 * Linha antiga, linha de provedor que não informa, forma desconhecida: `null`.
 * Quem consome tem de tratar `null` como "não mexa" — retirar um parâmetro por
 * falta de informação mudaria o comportamento de um agente que funciona.
 */
import { z } from "zod";

import type { EndpointDaOpenRouter, ModeloDaOpenRouter } from "./openrouter";

/** O que acontece com `temperature`/`top_p` mandados a este modelo. */
export const AMOSTRAGEM = ["accepted", "rejected", "ignored"] as const;
export type Amostragem = (typeof AMOSTRAGEM)[number];

const particularidadesSchema = z.object({
  /** Versão da forma — sobe quando um campo mudar de significado. */
  v: z.literal(1),
  /** `null`: o modelo não raciocina. */
  reasoning: z
    .object({
      /** Não dá para desligar: `none` é recusado. */
      mandatory: z.boolean(),
      /** Os níveis que o modelo aceita, como o fabricante os nomeia. */
      efforts: z.array(z.string()),
      /** O nível usado quando nada é pedido. */
      default: z.string().nullable(),
    })
    .nullable(),
  sampling: z.enum(AMOSTRAGEM).nullable(),
  /** Teto de tokens de resposta (raciocínio incluído, nos modelos que raciocinam). */
  max_output_tokens: z.number().int().positive().nullable(),
  /** Aceita `tool_choice` obrigando uma ferramenta (`required` ou nomeada). */
  forced_tool_choice: z.boolean().nullable(),
});

export type Particularidades = z.infer<typeof particularidadesSchema>;

/**
 * Lê `ai_models.metadata` e devolve as particularidades, ou `null` quando a
 * linha não as tem (ou as tem em outra forma). Nunca lança.
 */
export function lerParticularidades(metadata: unknown): Particularidades | null {
  if (metadata === null || typeof metadata !== "object") return null;
  const cru = (metadata as Record<string, unknown>)["capabilities"];
  const lido = particularidadesSchema.safeParse(cru);
  return lido.success ? lido.data : null;
}

/**
 * Monta as particularidades de um modelo a partir da lista pública.
 *
 * `endpoint` é o endpoint do PRÓPRIO fabricante, quando o modelo vai ser
 * oferecido com a chave dele. Sem endpoint (`null`), valem os parâmetros da
 * lista geral — a régua certa para quem chama pelo roteador, que aceita a união
 * dos hospedeiros e descarta o que o escolhido não entende.
 */
export function extrairParticularidades(
  modelo: ModeloDaOpenRouter,
  endpoint: EndpointDaOpenRouter | null,
): Particularidades {
  const parametros = endpoint?.supported_parameters ?? modelo.supported_parameters ?? null;
  const r = modelo.reasoning ?? null;
  const teto =
    endpoint?.max_completion_tokens ?? modelo.top_provider?.max_completion_tokens ?? null;
  const escolha = endpoint?.supports_tool_choice ?? null;

  return {
    v: 1,
    reasoning:
      r === null
        ? null
        : {
            mandatory: r.mandatory === true,
            efforts: (r.supported_efforts ?? []).filter((e): e is string => typeof e === "string"),
            default: typeof r.default_effort === "string" ? r.default_effort : null,
          },
    sampling:
      parametros === null ? null : parametros.includes("temperature") ? "accepted" : "rejected",
    max_output_tokens: typeof teto === "number" && Number.isInteger(teto) && teto > 0 ? teto : null,
    forced_tool_choice:
      escolha === null ? null : escolha.required === true && escolha.function === true,
  };
}
