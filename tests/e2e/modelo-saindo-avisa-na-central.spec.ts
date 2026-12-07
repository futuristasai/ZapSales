import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

/**
 * O MODELO QUE VAI SAIR DO AR APARECE NA CENTRAL — E SOME QUANDO É TROCADO.
 *
 * Issue #385, entrega 4. O catálogo sabe a data em que o provedor desliga um
 * modelo; até aqui ninguém avisava quem o usava, e a descoberta era o cliente
 * sem resposta.
 *
 * Esta spec prova o laço inteiro PELA TELA, pelo caminho do modelo padrão da
 * organização (o mesmo cron cobre o agente publicado; a rota tem os dois casos
 * nos testes de unidade):
 *
 *   1. o aviso aparece na Central, nomeando o modelo e a data;
 *   2. Provedores de IA mostra o mesmo alerta no cartão «Modelo padrão»;
 *   3. o modelo é trocado ALI, clicando — não por um `update` nosso;
 *   4. na rodada seguinte o aviso some da lista de abertos.
 */

const credenciais = credenciaisSupabaseDeTeste();
const db = createClient(credenciais.url, credenciais.serviceRole, {
  auth: { persistSession: false },
});
const senha = `Local-${randomUUID()}!`;
const SUFIXO = randomUUID().slice(0, 8);
const MODELO = `e2e-saindo-${SUFIXO}`;
const NOME_DO_MODELO = `Modelo de saída ${SUFIXO}`;

let orgId = "";
let email = "";

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

/** Roda a varredura como o scheduler roda, pelo segredo interno. */
async function rodarVarredura(page: Page): Promise<void> {
  const segredo = process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
  expect(segredo, "sem segredo interno não dá para chamar o cron").toBeTruthy();
  const r = await page.request.post("/api/v1/cron/modelo-saindo-do-ar", {
    headers: { authorization: `Bearer ${segredo}` },
  });
  expect(r.status(), await r.text()).toBe(200);
}

/** Os avisos deste kind da organização, como o banco os guarda. */
async function avisosNoBanco(): Promise<Array<{ status: string; title: string }>> {
  const { data, error } = await db
    .from("agent_inbox_items")
    .select("status, title")
    .eq("organization_id", orgId)
    .eq("kind", "modelo_saindo_do_ar");
  if (error) throw error;
  return (data ?? []) as Array<{ status: string; title: string }>;
}

const avisoNaCentral = (page: Page) =>
  page.getByTestId("inbox-item").filter({ hasText: NOME_DO_MODELO });

test.describe("o modelo com data de saída avisa na Central", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeAll(async () => {
    email = `modelo-saindo-${SUFIXO}@invariant.test`;
    const { data, error } = await db.auth.admin.createUser({
      email,
      password: senha,
      email_confirm: true,
    });
    if (error || !data.user) throw error;

    // Um modelo só desta spec, com saída marcada para daqui a cinco dias. O
    // preço alto é para ele nunca ser "o mais barato" que outra spec escolheria
    // enquanto esta roda — o catálogo é global.
    const { error: erroModelo } = await db.from("ai_models").insert({
      provider: "openai",
      model_id: MODELO,
      display_name: NOME_DO_MODELO,
      supports_tools: true,
      input_price_per_million_cents: 999_999,
      output_price_per_million_cents: 999_999,
      retires_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    });
    if (erroModelo) throw erroModelo;

    const { data: org, error: erroOrg } = await db
      .from("organizations")
      .insert({
        slug: `modelo-saindo-${SUFIXO}`,
        legal_name: `Modelo Saindo ${SUFIXO}`,
        display_name: `Modelo Saindo ${SUFIXO}`,
        onboarded_at: new Date().toISOString(),
        // O estado do defeito: o padrão da organização está no modelo que sai.
        settings: { llm: { provider: "openai", default_model: MODELO } },
      })
      .select("id")
      .single();
    if (erroOrg) throw erroOrg;
    orgId = (org as { id: string }).id;

    const { error: erroVinculo } = await db.from("user_organizations").insert({
      organization_id: orgId,
      user_id: data.user.id,
      role: "admin",
      accepted_at: new Date().toISOString(),
    });
    if (erroVinculo) throw erroVinculo;
  });

  test.afterAll(async () => {
    if (orgId) await db.from("organizations").delete().eq("id", orgId);
    await db.from("ai_models").delete().eq("provider", "openai").eq("model_id", MODELO);
  });

  test("o aviso aparece, a troca do modelo pela tela o resolve, e ele some", async ({ page }) => {
    await rodarVarredura(page);

    await login(page);
    await page.goto("/app/ai/inbox");
    const aviso = avisoNaCentral(page);
    await expect(aviso.first()).toBeVisible({ timeout: 60_000 });
    // A frase é o produto: diz o que vai acontecer e quando.
    await expect(aviso.first()).toContainText(/sai do ar em/i);
    await page.screenshot({ path: "evidence/modelo-saindo/01-aviso-na-central.png", fullPage: true });

    // Segunda rodada sem nada mudar: o aviso não duplica.
    await rodarVarredura(page);
    expect(await avisosNoBanco()).toHaveLength(1);

    // ── A mesma informação onde se conserta: Provedores de IA ──────────────
    await page.goto("/app/ai/providers");
    const alerta = page.getByTestId("padrao-saindo-do-ar");
    await expect(alerta).toBeVisible({ timeout: 60_000 });
    await expect(alerta).toContainText(NOME_DO_MODELO);
    await expect(alerta).toContainText(/sai do ar em/i);
    await page.screenshot({ path: "evidence/modelo-saindo/02-alerta-no-modelo-padrao.png", fullPage: true });

    // ── O laço de retorno, pela tela: trocar o modelo padrão ───────────────
    await page.getByTestId("padrao-modelo").click();
    // A lista de escolha marca quem vai sair: sem isso a pessoa troca um modelo
    // que sai do ar por outro que sai no mesmo dia, e só descobre depois de salvar.
    await expect(page.getByRole("option").filter({ hasText: NOME_DO_MODELO })).toContainText(/sai do ar em/i);
    await page.screenshot({ path: "evidence/modelo-saindo/02b-lista-marca-quem-sai.png" });
    await page.getByRole("option").filter({ hasNotText: SUFIXO }).first().click();
    await page.getByTestId("salvar-padrao").click();
    await expect
      .poll(
        async () => {
          const { data } = await db.from("organizations").select("settings").eq("id", orgId).single();
          return (data as { settings: { llm?: { default_model?: string } } } | null)?.settings?.llm
            ?.default_model;
        },
        { timeout: 60_000 },
      )
      .not.toBe(MODELO);
    await expect(page.getByTestId("padrao-saindo-do-ar")).toHaveCount(0, { timeout: 60_000 });
    await page.screenshot({ path: "evidence/modelo-saindo/03-modelo-trocado.png", fullPage: true });

    // ── E o aviso se fecha sozinho na rodada seguinte ──────────────────────
    await rodarVarredura(page);
    expect((await avisosNoBanco()).map((a) => a.status)).toEqual(["resolved"]);

    await page.goto("/app/ai/inbox");
    await expect(avisoNaCentral(page)).toHaveCount(0);
    await page.screenshot({ path: "evidence/modelo-saindo/04-aviso-resolvido.png", fullPage: true });
  });
});
