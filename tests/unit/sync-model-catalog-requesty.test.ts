/**
 * A FONTE DA REQUESTY NA SINCRONIZAÇÃO DIÁRIA, sobre uma tabela em memória e o
 * retrato REAL da lista dela (`tests/fixtures/catalogo/requesty-2026-12-07.json`).
 *
 * O que a rota precisa garantir junto:
 *  - as cinco linhas escritas à mão (migration 0410) passam a ter fatos em dia,
 *    sem perder o nome em português;
 *  - a que saiu do ar é aposentada na hora; a que a lista deixou de trazer
 *    espera a semana de carência;
 *  - o modelo padrão curado continua sendo o padrão;
 *  - linha que alguém cadastrou à mão e a lista não conhece NUNCA é aposentada;
 *  - a Requesty fora do ar não custa a atualização das outras fontes — e a
 *    OpenRouter fora do ar não desfaz o que a Requesty já gravou.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  CARENCIA_DO_FABRICANTE_MS,
  sincronizarCatalogo,
  type BuscarEndpoints,
} from "@/app/api/v1/cron/sync-model-catalog/route";
import type { ModeloDaRequesty } from "@/lib/ai/catalogo/requesty";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const LISTA = (
  JSON.parse(
    readFileSync(join(process.cwd(), "tests/fixtures/catalogo/requesty-2026-12-07.json"), "utf8"),
  ) as { modelos: ModeloDaRequesty[] }
).modelos;

interface Linha {
  provider: string;
  model_id: string;
  source: string;
  display_name: string;
  description: string | null;
  deprecated_at: string | null;
  missing_since?: string | null;
  retires_at?: string | null;
  is_default_for_provider?: boolean;
  [k: string]: unknown;
}

/** O recorte do cliente do Supabase que a rota usa, sobre um array. */
function adminEmMemoria(inicial: Linha[]) {
  const tabela = inicial.map((l) => ({ ...l }));
  const pedidos: Array<[number, number]> = [];
  type Filtro = (l: Linha) => boolean;

  const consulta = (aoFim: (linhas: Linha[], total: number) => unknown) => {
    const filtros: Filtro[] = [];
    let faixa: [number, number] | null = null;
    const ordens: string[] = [];
    const resolver = () => {
      let linhas = tabela.filter((l) => filtros.every((f) => f(l)));
      const total = linhas.length;
      for (const col of [...ordens].reverse()) {
        linhas = [...linhas].sort((a, b) => String(a[col]).localeCompare(String(b[col])));
      }
      if (faixa !== null) linhas = linhas.slice(faixa[0], faixa[1] + 1);
      return aoFim(linhas, total);
    };
    const b = {
      eq: (col: string, v: unknown) => {
        filtros.push((l) => l[col] === v);
        return b;
      },
      in: (col: string, vs: unknown[]) => {
        filtros.push((l) => vs.includes(l[col]));
        return b;
      },
      order: (col: string) => {
        ordens.push(col);
        return b;
      },
      range: (de: number, ate: number) => {
        faixa = [de, ate];
        pedidos.push([de, ate]);
        return b;
      },
      then: (ok: (r: unknown) => unknown) => ok(resolver()),
    };
    return b;
  };

  const admin = {
    from: () => ({
      select: () =>
        consulta((linhas, total) => ({
          data: linhas.map((l) => ({ ...l })),
          error: null,
          count: total,
        })),
      upsert: async (linhas: Linha[]) => {
        for (const nova of linhas) {
          const i = tabela.findIndex(
            (l) => l.provider === nova.provider && l.model_id === nova.model_id,
          );
          if (i >= 0) tabela[i] = { ...tabela[i]!, ...nova };
          else tabela.push({ ...nova });
        }
        return { error: null };
      },
      update: (patch: Partial<Linha>) =>
        consulta((linhas) => {
          for (const l of linhas) Object.assign(l, patch);
          return { error: null };
        }),
    }),
    rpc: async () => ({ data: [], error: null }),
  };
  const achar = (model_id: string, provider = "requesty") =>
    tabela.find((l) => l.provider === provider && l.model_id === model_id);
  const vivasDaRequesty = () =>
    tabela.filter((l) => l.provider === "requesty" && l.deprecated_at === null);
  return { admin: admin as never, tabela, achar, vivasDaRequesty, pedidos };
}

/** As seis linhas como a migration 0575 as deixa numa instalação que atualiza. */
const DEPOIS_DA_0575: Linha[] = [
  ["openai/gpt-4o-mini", "GPT-4o mini (Requesty)", 15, 60],
  ["openai/gpt-4.1-mini", "GPT-4.1 mini (Requesty)", 40, 160],
  ["google/gemini-2.5-flash", "Gemini 2.5 Flash (Requesty)", 30, 250],
  ["anthropic/claude-haiku-4-5", "Claude Haiku 4.5 (Requesty)", 100, 500],
  ["anthropic/claude-sonnet-4-5", "Claude Sonnet 4.5 (Requesty)", 300, 1500],
  ["openai/gpt-5.6-luna", "GPT-5.6 Luna (Requesty)", 20, 120],
].map(([model_id, display_name, entrada, saida]) => ({
  provider: "requesty",
  model_id: model_id as string,
  source: "requesty",
  display_name: display_name as string,
  description: "Texto em português da migration.",
  input_price_per_million_cents: entrada as number,
  output_price_per_million_cents: saida as number,
  deprecated_at: null,
  missing_since: null,
  retires_at: null,
  is_default_for_provider: model_id === "openai/gpt-5.6-luna",
}));

const HOJE = new Date("2026-12-07T04:15:00.000Z");
const emDias = (n: number) => new Date(HOJE.getTime() + n * 24 * 60 * 60 * 1000);

/** A OpenRouter e os fabricantes sem nada para fazer: o teste é da Requesty. */
const openRouterVazia = async () => [];
const semConferencia: BuscarEndpoints = async () => new Map();
const daRequesty = async () => LISTA;

const rodar = (
  admin: never,
  agora: Date = HOJE,
  requesty: () => Promise<ModeloDaRequesty[]> = daRequesty,
) => sincronizarCatalogo(admin, openRouterVazia, semConferencia, agora, requesty);

describe("a primeira rodada numa instalação que tinha os cinco modelos escritos à mão", () => {
  it("a lista inteira chega ao seletor: de 6 linhas para 738 vivas", async () => {
    const { admin, vivasDaRequesty } = adminEmMemoria(DEPOIS_DA_0575);
    const { fontes } = await rodar(admin);

    // 738 vivos na lista + o `claude-sonnet-4-5`, ausente mas ainda em carência.
    expect(vivasDaRequesty()).toHaveLength(739);
    expect(fontes[0]).toMatchObject({
      fonte: "requesty",
      recebidos: 778,
      gravados: 738,
      depreciados: 1,
      ausentes: 1,
    });
    expect(fontes[0]).not.toHaveProperty("falhou");
    expect(fontes[0]).not.toHaveProperty("recusado");
  });

  it("a Requesty roda ANTES das outras fontes", async () => {
    const { admin } = adminEmMemoria(DEPOIS_DA_0575);
    const { fontes } = await rodar(admin);
    expect(fontes[0]?.fonte).toBe("requesty");
    expect(fontes.map((f) => f.fonte)).toContain("openrouter");
  });

  it("o que saiu do ar em 01/12 é aposentado na hora", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    expect(achar("google/gemini-2.5-flash")?.deprecated_at).toBe(HOJE.toISOString());
  });

  it("o que a lista deixou de trazer segue no seletor, com a ausência marcada", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    expect(achar("anthropic/claude-sonnet-4-5")).toMatchObject({
      deprecated_at: null,
      missing_since: HOJE.toISOString(),
    });
  });

  it("os que seguem ganham preço e data de saída em dia, e mantêm o nome em português", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    expect(achar("openai/gpt-4o-mini")).toMatchObject({
      display_name: "GPT-4o mini (Requesty)",
      description: "Texto em português da migration.",
      retires_at: "2027-01-14T00:00:00.000Z",
      cache_read_price_per_million_cents: 8,
      deprecated_at: null,
      missing_since: null,
    });
  });

  it("o modelo padrão curado continua sendo o padrão", async () => {
    const { admin, achar, tabela } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    expect(achar("openai/gpt-5.6-luna")).toMatchObject({
      is_default_for_provider: true,
      display_name: "GPT-5.6 Luna (Requesty)",
      deprecated_at: null,
    });
    // A sincronização nunca escreve a marca: nenhuma linha nova nasce padrão.
    expect(
      tabela.filter((l) => l.provider === "requesty" && l.is_default_for_provider === true),
    ).toHaveLength(1);
  });

  it("modelo novo entra com o id como nome e as particularidades da lista", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    expect(achar("google/gemini-3.6-flash")).toMatchObject({
      display_name: "google/gemini-3.6-flash",
      source: "requesty",
      input_price_per_million_cents: 150,
      output_price_per_million_cents: 700,
      supports_tools: true,
    });
  });

  it("gerador de imagem não entra", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    expect(achar("google/gemini-3-pro-image")).toBeUndefined();
  });

  it("rodar de novo no mesmo dia não muda nada", async () => {
    const { admin, tabela } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    const antes = JSON.stringify(
      tabela.map(({ synced_at: _s, ...resto }) => resto).sort((a, b) =>
        a.model_id.localeCompare(b.model_id),
      ),
    );
    const { fontes } = await rodar(admin);
    const depois = JSON.stringify(
      tabela.map(({ synced_at: _s, ...resto }) => resto).sort((a, b) =>
        a.model_id.localeCompare(b.model_id),
      ),
    );
    expect(depois).toBe(antes);
    expect(fontes[0]).toMatchObject({ depreciados: 0 });
  });
});

describe("a carência de quem some da lista", () => {
  it("seis dias depois ainda está no seletor; no sétimo, é aposentado", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);

    await rodar(admin, emDias(6));
    expect(achar("anthropic/claude-sonnet-4-5")?.deprecated_at).toBeNull();
    // A contagem parte do PRIMEIRO dia de ausência, não é renovada a cada rodada.
    expect(achar("anthropic/claude-sonnet-4-5")?.missing_since).toBe(HOJE.toISOString());

    await rodar(admin, new Date(HOJE.getTime() + CARENCIA_DO_FABRICANTE_MS));
    expect(achar("anthropic/claude-sonnet-4-5")?.deprecated_at).not.toBeNull();
  });

  it("quem volta à lista dentro da carência perde a marca de ausência", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    const comOSonnetDeVolta = [
      ...LISTA,
      { id: "anthropic/claude-sonnet-4-5", api: "chat", input_price: 3e-6, output_price: 1.5e-5 },
    ];
    await rodar(admin, emDias(3), async () => comOSonnetDeVolta);
    expect(achar("anthropic/claude-sonnet-4-5")).toMatchObject({
      deprecated_at: null,
      missing_since: null,
      display_name: "Claude Sonnet 4.5 (Requesty)",
    });
  });

  it("o gpt-4o-mini sai no dia seguinte ao da data anunciada, mesmo que a lista ainda o traga", async () => {
    const { admin, achar } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    await rodar(admin, new Date("2027-01-14T04:15:00.000Z"));
    expect(achar("openai/gpt-4o-mini")?.deprecated_at).toBeNull();
    await rodar(admin, new Date("2027-01-15T04:15:00.000Z"));
    expect(achar("openai/gpt-4o-mini")?.deprecated_at).not.toBeNull();
  });
});

describe("linha cadastrada à mão no provedor Requesty", () => {
  const PRIVADO: Linha = {
    provider: "requesty",
    model_id: "minha-conta/modelo-privado",
    source: "manual",
    display_name: "Modelo privado da conta",
    description: null,
    deprecated_at: null,
    missing_since: null,
    retires_at: null,
  };

  it("que a lista pública não conhece: nunca é marcada nem aposentada", async () => {
    const { admin, achar } = adminEmMemoria([...DEPOIS_DA_0575, PRIVADO]);
    await rodar(admin);
    await rodar(admin, emDias(30));
    expect(achar("minha-conta/modelo-privado")).toMatchObject({
      source: "manual",
      deprecated_at: null,
      missing_since: null,
      display_name: "Modelo privado da conta",
    });
  });

  it("que a lista conhece: passa a ser mantida, e o nome que a pessoa deu fica", async () => {
    const aMao: Linha = {
      ...PRIVADO,
      model_id: "google/gemini-3.6-flash",
      display_name: "Gemini rápido (o nosso)",
      input_price_per_million_cents: 1,
    };
    const { admin, achar } = adminEmMemoria([...DEPOIS_DA_0575, aMao]);
    const { fontes } = await rodar(admin);
    expect(achar("google/gemini-3.6-flash")).toMatchObject({
      source: "requesty",
      display_name: "Gemini rápido (o nosso)",
      input_price_per_million_cents: 150,
    });
    expect(fontes[0]?.adotados).toBe(1);
  });

  it("linha de OUTRA fonte automática no mesmo provedor é de outro dono, e fica", async () => {
    const deOutra: Linha = {
      ...PRIVADO,
      model_id: "google/gemini-3.6-flash",
      source: "outra-fonte",
      display_name: "De outra fonte",
      input_price_per_million_cents: 1,
    };
    const { admin, achar } = adminEmMemoria([...DEPOIS_DA_0575, deOutra]);
    const { fontes } = await rodar(admin);
    expect(achar("google/gemini-3.6-flash")).toMatchObject({
      source: "outra-fonte",
      display_name: "De outra fonte",
      input_price_per_million_cents: 1,
    });
    expect(fontes[0]?.preservados).toBe(1);
  });
});

describe("um dia ruim numa origem não custa a outra", () => {
  it("a Requesty fora do ar: a fonte reporta `falhou`, nada muda nela, e as outras rodam", async () => {
    const { admin, tabela } = adminEmMemoria(DEPOIS_DA_0575);
    const antes = JSON.stringify(tabela);
    const { fontes } = await rodar(admin, HOJE, async () => {
      throw new Error("requesty_respondeu_503");
    });

    expect(fontes[0]).toMatchObject({
      fonte: "requesty",
      falhou: true,
      motivo: "requesty_respondeu_503",
      gravados: 0,
      depreciados: 0,
    });
    expect(JSON.stringify(tabela)).toBe(antes);
    expect(fontes.map((f) => f.fonte)).toContain("openrouter");
  });

  it("a lista encolhe para menos da metade: a rodada dela é RECUSADA e ninguém é aposentado", async () => {
    const { admin, vivasDaRequesty } = adminEmMemoria(DEPOIS_DA_0575);
    await rodar(admin);
    const vivasAntes = vivasDaRequesty().length;

    const { fontes } = await rodar(admin, emDias(1), async () => LISTA.slice(0, 50));
    expect(fontes[0]).toMatchObject({ fonte: "requesty", recusado: true, depreciados: 0 });
    expect(fontes[0]).not.toHaveProperty("falhou");
    expect(vivasDaRequesty()).toHaveLength(vivasAntes);
  });

  it("resposta sem nenhum modelo de conversa também é recusada", async () => {
    const { admin, vivasDaRequesty } = adminEmMemoria(DEPOIS_DA_0575);
    const { fontes } = await rodar(admin, HOJE, async () => []);
    expect(fontes[0]).toMatchObject({ fonte: "requesty", recusado: true });
    expect(vivasDaRequesty()).toHaveLength(6);
  });

  it("a OpenRouter fora do ar derruba a rodada como sempre — mas a Requesty já gravou", async () => {
    const { admin, vivasDaRequesty } = adminEmMemoria(DEPOIS_DA_0575);
    await expect(
      sincronizarCatalogo(
        admin,
        async () => {
          throw new Error("openrouter_respondeu_502");
        },
        semConferencia,
        HOJE,
        daRequesty,
      ),
    ).rejects.toThrow("openrouter_respondeu_502");
    expect(vivasDaRequesty()).toHaveLength(739);
  });

  it("sem a fonte da Requesty (como os testes das outras a isolam), ninguém toca no provedor", async () => {
    const { admin, tabela } = adminEmMemoria(DEPOIS_DA_0575);
    const antes = JSON.stringify(tabela);
    const { fontes } = await sincronizarCatalogo(admin, openRouterVazia, semConferencia, HOJE);
    expect(fontes.map((f) => f.fonte)).not.toContain("requesty");
    expect(JSON.stringify(tabela)).toBe(antes);
  });
});

describe("a leitura do que já existe é em páginas", () => {
  it("com mais de mil linhas no provedor, lê todas — e não aposenta as que não leu", async () => {
    // 1.300 linhas da Requesty já gravadas: a segunda rodada precisa enxergar
    // as 1.300, senão trataria 300 como "não existem" e nunca as aposentaria.
    const muitas: Linha[] = Array.from({ length: 1300 }, (_, i) => ({
      provider: "requesty",
      model_id: `antigo/modelo-${String(i).padStart(4, "0")}`,
      source: "requesty",
      display_name: `antigo ${i}`,
      description: null,
      deprecated_at: null,
      missing_since: emDias(-8).toISOString(),
      retires_at: null,
    }));
    const { admin, tabela, pedidos } = adminEmMemoria(muitas);
    // Uma lista do tamanho do catálogo conhecido, para o piso de sanidade passar.
    const grande = Array.from({ length: 700 }, (_, i) => ({
      id: `novo/modelo-${i}`,
      api: "chat",
      input_price: 1e-6,
      output_price: 2e-6,
    }));
    const { fontes } = await rodar(admin, HOJE, async () => grande);

    expect(pedidos.some(([de]) => de >= 1000)).toBe(true);
    expect(fontes[0]).toMatchObject({ gravados: 700, depreciados: 1300 });
    expect(tabela.filter((l) => l.model_id.startsWith("antigo/") && l.deprecated_at === null)).toHaveLength(0);
  });
});
