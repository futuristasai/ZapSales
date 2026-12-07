/**
 * O QUE MUDA NA CHAMADA POR CAUSA DO MODELO.
 *
 * As particularidades abaixo são as que a sincronização gravou em produção em
 * 06/12/2026 (lidas de `ai_models.metadata.capabilities`), não inventadas: cada
 * caso é um modelo que o seletor oferece hoje.
 */
import { describe, expect, it } from "vitest";

import {
  ajustarChamada,
  esforcoParaOModelo,
  RESERVA_PARA_RACIOCINIO,
  vaiRaciocinar,
} from "@/lib/ai/catalogo/ajustes-da-chamada";
import type { Particularidades } from "@/lib/ai/catalogo/particularidades";

function modelo(p: Partial<Particularidades>): Particularidades {
  return {
    v: 1,
    reasoning: null,
    sampling: null,
    max_output_tokens: null,
    forced_tool_choice: null,
    ...p,
  };
}

const GPT_62_SOL = modelo({
  reasoning: {
    mandatory: true,
    efforts: ["max", "xhigh", "high", "medium", "low"],
    default: "medium",
  },
  sampling: "rejected",
  max_output_tokens: 128000,
});
const GPT_56_TERRA = modelo({
  reasoning: {
    mandatory: false,
    efforts: ["max", "xhigh", "high", "medium", "low", "none"],
    default: "medium",
  },
  sampling: "rejected",
  max_output_tokens: 128000,
});
const GPT_5 = modelo({
  reasoning: { mandatory: true, efforts: ["high", "medium", "low", "minimal"], default: "medium" },
  sampling: "rejected",
  max_output_tokens: 128000,
});
const GPT_54_PRO = modelo({
  reasoning: { mandatory: true, efforts: ["xhigh", "high", "medium"], default: "medium" },
  sampling: "rejected",
});
const GPT_4O = modelo({ sampling: "accepted", max_output_tokens: 16384 });
const GEMINI_36_FLASH = modelo({
  reasoning: { mandatory: true, efforts: ["high", "medium", "low", "minimal"], default: "medium" },
  sampling: "ignored",
  max_output_tokens: 65536,
});
const HAIKU_45 = modelo({
  reasoning: { mandatory: false, efforts: [], default: null },
  sampling: "accepted",
  max_output_tokens: 64000,
});

describe("nível de raciocínio: o knob vira o que o modelo aceita", () => {
  it("o modelo aceita o pedido: vai o pedido", () => {
    expect(esforcoParaOModelo("none", GPT_56_TERRA)).toBe("none");
    expect(esforcoParaOModelo("low", GPT_62_SOL)).toBe("low");
  });

  it("`none` num modelo que não desliga o raciocínio vira o menor que ele aceita", () => {
    // O caso que deixava o agente mudo: `none` no gpt-6.2-sol é erro 400.
    expect(esforcoParaOModelo("none", GPT_62_SOL)).toBe("low");
    expect(esforcoParaOModelo("none", GPT_5)).toBe("minimal");
    expect(esforcoParaOModelo("none", GPT_54_PRO)).toBe("medium");
  });

  it("pedido acima do que o modelo tem vira o maior que ele aceita", () => {
    expect(esforcoParaOModelo("xhigh", GPT_5)).toBe("high");
  });

  it("no empate de distância fica o menor: o knob existe para cortar latência", () => {
    // `minimal` não existe no 5.6: `none` e `low` estão à mesma distância.
    expect(esforcoParaOModelo("minimal", GPT_56_TERRA)).toBe("none");
  });

  it("modelo que não raciocina não recebe o campo", () => {
    expect(esforcoParaOModelo("none", GPT_4O)).toBeNull();
  });

  it("sem particularidades, ou sem a lista de níveis, o pedido segue intacto", () => {
    expect(esforcoParaOModelo("none", null)).toBe("none");
    expect(esforcoParaOModelo("none", HAIKU_45)).toBe("none");
  });

  it("níveis que não conhecemos não entram na conta do mais próximo", () => {
    const estranho = modelo({
      reasoning: { mandatory: true, efforts: ["turbo", "low"], default: null },
    });
    expect(esforcoParaOModelo("none", estranho)).toBe("low");
    const soEstranhos = modelo({
      reasoning: { mandatory: true, efforts: ["turbo"], default: null },
    });
    expect(esforcoParaOModelo("none", soEstranhos)).toBe("none");
  });
});

describe("esta chamada vai gastar teto raciocinando?", () => {
  it("raciocínio obrigatório: sempre", () => {
    expect(vaiRaciocinar(GPT_62_SOL)).toBe(true);
    expect(vaiRaciocinar(GPT_62_SOL, "low")).toBe(true);
  });

  it("opcional: vale o que a chamada injeta e, sem injeção, o padrão do modelo", () => {
    expect(vaiRaciocinar(GPT_56_TERRA)).toBe(true); // padrão `medium`
    expect(vaiRaciocinar(GPT_56_TERRA, "none")).toBe(false);
    expect(vaiRaciocinar(GPT_56_TERRA, "low")).toBe(true);
  });

  it("padrão desconhecido conta como vai; sem raciocínio ou sem dado, não", () => {
    expect(vaiRaciocinar(HAIKU_45)).toBe(true);
    expect(vaiRaciocinar(GPT_4O)).toBe(false);
    expect(vaiRaciocinar(null)).toBe(false);
  });
});

describe("temperatura, topP e topK", () => {
  it("modelo que recusa não recebe nenhum dos três", () => {
    const r = ajustarChamada({
      particularidades: GPT_62_SOL,
      temperature: 0.7,
      topP: 0.9,
      topK: 40,
    });
    expect(r).toMatchObject({ temperature: undefined, topP: undefined, topK: undefined });
    expect(r.mudancas).toEqual(["amostragem_retirada"]);
  });

  it("modelo que aceita e ignora também não recebe (o Google avisou que vai recusar)", () => {
    const r = ajustarChamada({ particularidades: GEMINI_36_FLASH, temperature: 0 });
    expect(r.temperature).toBeUndefined();
    expect(r.mudancas).toEqual(["amostragem_retirada"]);
  });

  it("modelo que aceita recebe como foi pedido", () => {
    const r = ajustarChamada({ particularidades: GPT_4O, temperature: 0.2, topP: 0.9 });
    expect(r).toMatchObject({ temperature: 0.2, topP: 0.9 });
    expect(r.mudancas).toEqual([]);
  });

  it("sem particularidades nada muda — `null` é não sei, e não sei é não mexa", () => {
    const r = ajustarChamada({ particularidades: null, temperature: 0.7, topP: 0.9, topK: 40 });
    expect(r).toMatchObject({ temperature: 0.7, topP: 0.9, topK: 40 });
    expect(r.mudancas).toEqual([]);
  });

  it("nada pedido, nada retirado: a mudança não é registrada à toa", () => {
    expect(ajustarChamada({ particularidades: GPT_62_SOL }).mudancas).toEqual([]);
    expect(ajustarChamada({ particularidades: GPT_62_SOL, temperature: null }).mudancas).toEqual(
      [],
    );
  });
});

describe("teto de resposta", () => {
  it("sem particularidades é a regra de sempre: o do chamador nunca passa do da organização", () => {
    expect(ajustarChamada({ particularidades: null }).maxOutputTokens).toBeUndefined();
    expect(
      ajustarChamada({ particularidades: null, tetoDaOrganizacao: 4000 }).maxOutputTokens,
    ).toBe(4000);
    expect(
      ajustarChamada({ particularidades: null, tetoDaOrganizacao: 4000, tetoDoChamador: 256 })
        .maxOutputTokens,
    ).toBe(256);
    expect(
      ajustarChamada({ particularidades: null, tetoDaOrganizacao: 200, tetoDoChamador: 256 })
        .maxOutputTokens,
    ).toBe(200);
  });

  it("teto do chamador num modelo que raciocina ganha a reserva", () => {
    const r = ajustarChamada({ particularidades: GEMINI_36_FLASH, tetoDoChamador: 256 });
    expect(r.maxOutputTokens).toBe(256 + RESERVA_PARA_RACIOCINIO);
    expect(r.mudancas).toEqual(["reserva_para_raciocinio"]);
  });

  it("a reserva nunca passa do limite que a organização escolheu", () => {
    const r = ajustarChamada({
      particularidades: GEMINI_36_FLASH,
      tetoDaOrganizacao: 1000,
      tetoDoChamador: 256,
    });
    expect(r.maxOutputTokens).toBe(1000);
    expect(r.mudancas).toEqual(["reserva_para_raciocinio"]);

    const jaNoLimite = ajustarChamada({
      particularidades: GEMINI_36_FLASH,
      tetoDaOrganizacao: 200,
      tetoDoChamador: 256,
    });
    expect(jaNoLimite.maxOutputTokens).toBe(200);
    expect(jaNoLimite.mudancas).toEqual([]);
  });

  it("o limite da organização, sozinho, não ganha reserva", () => {
    const r = ajustarChamada({ particularidades: GPT_62_SOL, tetoDaOrganizacao: 500 });
    expect(r.maxOutputTokens).toBe(500);
    expect(r.mudancas).toEqual([]);
  });

  it("sem raciocínio nesta chamada não há reserva", () => {
    expect(ajustarChamada({ particularidades: GPT_4O, tetoDoChamador: 256 }).maxOutputTokens).toBe(
      256,
    );
    expect(
      ajustarChamada({
        particularidades: GPT_56_TERRA,
        tetoDoChamador: 256,
        esforcoInjetado: "none",
      }).maxOutputTokens,
    ).toBe(256);
  });

  it("teto acima do que o modelo entrega desce ao máximo dele", () => {
    const r = ajustarChamada({ particularidades: GPT_4O, tetoDaOrganizacao: 32000 });
    expect(r.maxOutputTokens).toBe(16384);
    expect(r.mudancas).toEqual(["teto_limitado_ao_modelo"]);
  });

  it("sem teto pedido por ninguém, nenhum é inventado", () => {
    expect(ajustarChamada({ particularidades: GPT_4O }).maxOutputTokens).toBeUndefined();
  });
});
