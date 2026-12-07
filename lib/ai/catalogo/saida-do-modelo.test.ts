/**
 * A regra única que diz se um modelo está saindo do ar (#385, entrega 4).
 *
 * Os casos que mais importam são os que NÃO avisam: modelo que o catálogo não
 * conhece e data distante. Sem eles, "avisa sempre que houver qualquer sinal"
 * passaria — e aviso que dispara à toa é o que ensina a equipe a ignorá-lo.
 */
import { describe, expect, it } from "vitest";

import {
  DIAS_DE_ANTECEDENCIA_DO_AVISO,
  dataDaSaida,
  dataDaSaidaPelaEtiqueta,
  idNoCatalogo,
  pedeAvisoNaCentral,
  saidaDoModelo,
} from "./saida-do-modelo";

const AGORA = new Date("2026-12-07T12:00:00Z");

describe("saidaDoModelo", () => {
  it("modelo que o catálogo não conhece fica em dia — é «não sei», não alarme", () => {
    expect(saidaDoModelo(null, AGORA)).toEqual({ situacao: "em_dia" });
    expect(saidaDoModelo(undefined, AGORA)).toEqual({ situacao: "em_dia" });
  });

  it("modelo vivo e sem data fica em dia", () => {
    expect(saidaDoModelo({ deprecated_at: null, retires_at: null }, AGORA)).toEqual({ situacao: "em_dia" });
    expect(saidaDoModelo({ deprecated_at: null }, AGORA)).toEqual({ situacao: "em_dia" });
  });

  it("data futura: diz quando sai e quantos dias faltam, arredondando para cima", () => {
    expect(saidaDoModelo({ deprecated_at: null, retires_at: "2026-12-11T00:00:00Z" }, AGORA)).toEqual({
      situacao: "com_data",
      saiEm: "2026-12-11T00:00:00Z",
      dias: 4, // 3 dias e meio → 4: "faltam 3" na véspera seria otimismo
    });
  });

  it("já aposentado por ausência na lista: fora da lista, sem afirmar que foi por data", () => {
    expect(saidaDoModelo({ deprecated_at: "2026-12-01T04:15:00Z", retires_at: null }, AGORA)).toEqual({
      situacao: "fora_da_lista",
      porData: false,
    });
  });

  it("aposentado com a data anunciada vencida: fora da lista, por data", () => {
    expect(
      saidaDoModelo({ deprecated_at: "2026-12-02T04:15:00Z", retires_at: "2026-12-01T00:00:00Z" }, AGORA),
    ).toEqual({ situacao: "fora_da_lista", porData: true });
  });

  it("data vencida vale como saída mesmo antes de a sincronização marcar a linha", () => {
    expect(saidaDoModelo({ deprecated_at: null, retires_at: "2026-12-07T00:00:00Z" }, AGORA)).toEqual({
      situacao: "fora_da_lista",
      porData: true,
    });
  });

  it("data ilegível não vira aviso", () => {
    expect(saidaDoModelo({ deprecated_at: null, retires_at: "amanhã" }, AGORA)).toEqual({ situacao: "em_dia" });
  });
});

describe("pedeAvisoNaCentral", () => {
  const emDias = (dias: number) =>
    saidaDoModelo(
      { deprecated_at: null, retires_at: new Date(AGORA.getTime() + dias * 86_400_000).toISOString() },
      AGORA,
    );

  it("avisa quando já saiu da lista", () => {
    expect(pedeAvisoNaCentral({ situacao: "fora_da_lista", porData: false })).toBe(true);
  });

  it("avisa dentro da antecedência, inclusive no limite", () => {
    expect(pedeAvisoNaCentral(emDias(1))).toBe(true);
    expect(pedeAvisoNaCentral(emDias(DIAS_DE_ANTECEDENCIA_DO_AVISO))).toBe(true);
  });

  it("data distante NÃO abre aviso — um item aberto por meses é ruído", () => {
    expect(pedeAvisoNaCentral(emDias(DIAS_DE_ANTECEDENCIA_DO_AVISO + 1))).toBe(false);
    expect(pedeAvisoNaCentral(emDias(180))).toBe(false);
  });

  it("modelo em dia não avisa", () => {
    expect(pedeAvisoNaCentral({ situacao: "em_dia" })).toBe(false);
  });
});

describe("dataDaSaida", () => {
  it("escreve o mês por extenso, no idioma de quem lê", () => {
    // 11/12 é dezembro para um brasileiro e novembro para um americano: por
    // extenso não há como errar o mês de um desligamento.
    expect(dataDaSaida("2026-12-11T00:00:00Z", "pt-BR")).toBe("11 de dezembro de 2026");
    expect(dataDaSaida("2026-12-11T00:00:00Z", "en")).toMatch(/December 11, 2026|11 December 2026/);
    expect(dataDaSaida("2026-12-11T00:00:00Z", "es")).toBe("11 de diciembre de 2026");
  });

  it("usa o dia em UTC: a data não muda conforme o fuso de quem abre a tela", () => {
    // 01:00 UTC do dia 14 ainda é dia 13 em São Paulo; o aviso diz 14.
    expect(dataDaSaidaPelaEtiqueta("2027-01-14T01:00:00Z", "pt-BR")).toBe("14 de janeiro de 2027");
  });

  it("devolve o texto cru quando a data é ilegível, em vez de «Invalid Date»", () => {
    expect(dataDaSaida("não é data", "pt-BR")).toBe("não é data");
  });
});

describe("idNoCatalogo", () => {
  it("tira o prefixo do provedor, que o catálogo não guarda", () => {
    expect(idNoCatalogo("openai", "openai/gpt-5")).toBe("gpt-5");
    expect(idNoCatalogo("openai", "gpt-5")).toBe("gpt-5");
  });

  it("num roteador o prefixo faz parte do identificador e fica", () => {
    expect(idNoCatalogo("openrouter", "openrouter/auto")).toBe("openrouter/auto");
    expect(idNoCatalogo("requesty", "openai/gpt-5.6-luna")).toBe("openai/gpt-5.6-luna");
  });
});
