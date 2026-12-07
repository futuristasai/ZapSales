/**
 * TODA LEITURA DE `ai_models` E DE `ai_pricing` TEM FIM DECLARADO (issue #385).
 *
 * ─── O defeito que isto fecha ───────────────────────────────────────────────
 *
 * O PostgREST corta toda resposta em `PGRST_DB_MAX_ROWS` (1000 no
 * `docker-compose.prod.yml` e no `supabase/config.toml`) e NÃO avisa. O catálogo
 * de modelos tinha 642 linhas em produção em 07/12/2026; com a lista da Requesty
 * (778 modelos de conversa) passa de 1.400. Uma leitura escrita como
 *
 *     admin.from("ai_models").select("provider, model_id, …")
 *
 * devolveria 1000 linhas, sem erro, e quem lê acharia que leu tudo: o preço de
 * um modelo deixa de ser achado (custo vira zero), um provedor some do seletor,
 * a escolha automática decide sobre uma amostra.
 *
 * ─── A regra ────────────────────────────────────────────────────────────────
 *
 * Cada consulta a essas tabelas, em `app/`, `lib/` e `workers/`, termina de um
 * dos jeitos que têm fim:
 *
 *  - `.range(de, ate)` — é a consulta de dentro de `lerEmPaginas`;
 *  - `.maybeSingle()` / `.single()` / `.limit(n)` — pede uma linha, ou poucas;
 *  - escrita (`upsert`, `update`, `insert`, `delete`).
 *
 * Leitura nova que precise de MUITAS linhas usa `lerEmPaginas`
 * (`lib/supabase/ler-em-paginas.ts`).
 *
 * A sonda lê a CADEIA de métodos depois do `.from(...)`, não o arquivo: um
 * `.limit(1)` em outra consulta do mesmo arquivo não aprova a vizinha.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const PASTAS = ["app", "lib", "workers"];
const TABELAS = ["ai_models", "ai_pricing"];
const TEM_FIM = new Set([
  "range",
  "maybeSingle",
  "single",
  "limit",
  "upsert",
  "update",
  "insert",
  "delete",
]);

function arquivos(pasta: string): string[] {
  const achados: string[] = [];
  for (const nome of readdirSync(pasta)) {
    if (nome === "node_modules" || nome.startsWith(".")) continue;
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) achados.push(...arquivos(caminho));
    else if (/\.tsx?$/.test(nome) && !/\.test\.tsx?$/.test(nome)) achados.push(caminho);
  }
  return achados;
}

/** Troca comentário por espaço (mantendo as quebras de linha, para a linha reportada valer). */
function semComentarios(fonte: string): string {
  let saida = "";
  let i = 0;
  let aspas: string | null = null;
  while (i < fonte.length) {
    const c = fonte[i]!;
    const d = fonte[i + 1];
    if (aspas !== null) {
      saida += c;
      if (c === "\\") {
        saida += d ?? "";
        i += 2;
        continue;
      }
      if (c === aspas) aspas = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      aspas = c;
      saida += c;
      i++;
      continue;
    }
    if (c === "/" && d === "/") {
      while (i < fonte.length && fonte[i] !== "\n") {
        saida += " ";
        i++;
      }
      continue;
    }
    if (c === "/" && d === "*") {
      while (i < fonte.length && !(fonte[i] === "*" && fonte[i + 1] === "/")) {
        saida += fonte[i] === "\n" ? "\n" : " ";
        i++;
      }
      saida += "  ";
      i += 2;
      continue;
    }
    saida += c;
    i++;
  }
  return saida;
}

/** A partir de um `(`, o índice logo depois do `)` que o fecha. */
function fimDosParenteses(fonte: string, abre: number): number {
  let fundo = 0;
  let aspas: string | null = null;
  for (let i = abre; i < fonte.length; i++) {
    const c = fonte[i]!;
    if (aspas !== null) {
      if (c === "\\") i++;
      else if (c === aspas) aspas = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") aspas = c;
    else if (c === "(") fundo++;
    else if (c === ")") {
      fundo--;
      if (fundo === 0) return i + 1;
    }
  }
  return fonte.length;
}

interface Consulta {
  tabela: string;
  linha: number;
  metodos: string[];
}

/** Cada `.from("<tabela>")` do fonte, com os métodos encadeados depois dele. */
export function consultas(fonteCrua: string): Consulta[] {
  const fonte = semComentarios(fonteCrua);
  const achadas: Consulta[] = [];
  const re = /\.from\(\s*(["'`])(\w+)\1\s*\)/g;
  for (let m = re.exec(fonte); m !== null; m = re.exec(fonte)) {
    const tabela = m[2]!;
    if (!TABELAS.includes(tabela)) continue;
    const metodos: string[] = [];
    let i = m.index + m[0].length;
    for (;;) {
      const resto = /^\s*\.\s*(\w+)\s*(?:<[^>()]*>)?\s*\(/.exec(fonte.slice(i));
      if (resto === null) break;
      metodos.push(resto[1]!);
      i = fimDosParenteses(fonte, i + resto[0].length - 1);
    }
    achadas.push({ tabela, linha: fonte.slice(0, m.index).split("\n").length, metodos });
  }
  return achadas;
}

const temFim = (c: Consulta) => c.metodos.some((m) => TEM_FIM.has(m));

describe("a sonda enxerga o que diz enxergar (controles)", () => {
  it("leitura sem fim é acusada", () => {
    const [c] = consultas(`
      const { data } = await admin
        .from("ai_models")
        .select("provider, model_id")
        .is("deprecated_at", null);
    `);
    expect(c?.metodos).toEqual(["select", "is"]);
    expect(temFim(c!)).toBe(false);
  });

  it("a consulta de dentro de `lerEmPaginas` passa", () => {
    const [c] = consultas(`
      const { data } = await lerEmPaginas<Linha>((de, ate) =>
        admin
          .from("ai_models")
          .select("provider, model_id", { count: "exact" })
          // ordem total
          .order("provider", { ascending: true })
          .order("model_id", { ascending: true })
          .range(de, ate),
      );
    `);
    expect(c?.metodos).toEqual(["select", "order", "order", "range"]);
    expect(temFim(c!)).toBe(true);
  });

  it("o `.limit(1)` de OUTRA consulta do arquivo não aprova a vizinha", () => {
    const cs = consultas(`
      const a = await admin.from("ai_models").select("x").eq("model_id", id).limit(1).maybeSingle();
      const b = await admin.from("ai_models").select("x");
    `);
    expect(cs.map(temFim)).toEqual([true, false]);
  });

  it("consulta citada em comentário não conta, e outra tabela não é da conta desta cerca", () => {
    const cs = consultas(`
      // admin.from("ai_models").select("metadata")
      /* admin.from("ai_pricing").select("model") */
      const c = await admin.from("contacts").select("id");
    `);
    expect(cs).toEqual([]);
  });

  it("parêntese dentro de texto não confunde a leitura da cadeia", () => {
    const [c] = consultas(`
      admin.from("ai_models").select("a, b").or("x.eq.1,and(y.eq.2)").limit(5);
    `);
    expect(c?.metodos).toEqual(["select", "or", "limit"]);
  });
});

describe("toda leitura do catálogo de modelos tem fim declarado", () => {
  const todas = PASTAS.flatMap((p) => arquivos(join(RAIZ, p))).flatMap((arquivo) =>
    consultas(readFileSync(arquivo, "utf8")).map((c) => ({
      ...c,
      arquivo: relative(RAIZ, arquivo).split(sep).join("/"),
    })),
  );

  it("a varredura acha as consultas — e as que leem o catálogo inteiro estão entre elas", () => {
    // Sem isto, um padrão de busca quebrado aprovaria tudo por não achar nada.
    expect(todas.length).toBeGreaterThanOrEqual(20);
    const emPaginas = todas.filter((c) => c.metodos.includes("range")).map((c) => c.arquivo);
    for (const esperado of [
      "app/api/v1/ai/providers/route.ts",
      "app/api/v1/ai/providers/[provider]/models/route.ts",
      "app/api/v1/cron/sync-model-catalog/route.ts",
      "lib/ai/agents/escolher-modelo.ts",
      "lib/ai/agents/first-publication.ts",
      "lib/ai/classifier-models.ts",
      "lib/ai/cost.ts",
      "lib/ai/runtime/cost.ts",
    ]) {
      expect(emPaginas, `${esperado} deixou de ler em páginas`).toContain(esperado);
    }
  });

  it("nenhuma consulta fica sem `range`, `limit`, `single`/`maybeSingle` ou escrita", () => {
    const semFim = todas
      .filter((c) => !temFim(c))
      .map((c) => `${c.arquivo}:${c.linha} — ${c.tabela}: .${c.metodos.join("().")}()`);
    expect(
      semFim,
      "leitura que pode passar de 1000 linhas: use lerEmPaginas (lib/supabase/ler-em-paginas.ts)",
    ).toEqual([]);
  });

  it("quem pagina pede a contagem e ordena — sem ordem total, página repete e pula linha", () => {
    for (const arquivo of new Set(
      todas.filter((c) => c.metodos.includes("range")).map((c) => c.arquivo),
    )) {
      const fonte = readFileSync(join(RAIZ, arquivo), "utf8");
      expect(fonte, `${arquivo} não usa lerEmPaginas`).toContain("lerEmPaginas");
      expect(fonte, `${arquivo} pagina sem pedir a contagem`).toMatch(/count:\s*"exact"/);
    }
    for (const c of todas.filter((c) => c.metodos.includes("range"))) {
      expect(c.metodos, `${c.arquivo}:${c.linha} pagina sem ordenar`).toContain("order");
    }
  });
});
