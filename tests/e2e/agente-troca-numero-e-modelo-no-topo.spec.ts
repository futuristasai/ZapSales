/**
 * O TOPO DA FICHA DO AGENTE MOSTRA E TROCA O NÚMERO DE WHATSAPP E O MODELO DE IA.
 *
 * Pedido do dono do produto (07/12/2026): ao abrir um agente, ver logo de cara
 * por qual número ele atende e qual inteligência escreve as respostas — e trocar
 * os dois ali mesmo, sem descer até o fim do formulário e sem "Salvar rascunho"
 * + "Publicar".
 *
 * Pela tela, como o dono faria, num banco limpo:
 *   1. As duas fichas aparecem no topo, com o número e o NOME do modelo.
 *   2. Trocar o número publica na hora (versão nova no ar, só com o número).
 *   3. O formulário da Configuração passa a mostrar o número novo e "Tudo salvo"
 *      — e não um "alterações não salvas" fantasma, que no próximo salvar
 *      desfaria a troca.
 *   4. Trocar o modelo publica outra versão, levando o número já trocado.
 *   5. Com alteração não salva na Configuração, o topo explica e não deixa trocar.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});
const password = `Local-${randomUUID()}!`;
const SUFIXO = randomUUID().slice(0, 8);

test.use({ locale: "pt-BR", viewport: { width: 1440, height: 1000 } });
test.describe.configure({ timeout: 240_000 });

const semeado = {
  org: "",
  user: "",
  email: `troca-no-topo-${SUFIXO}@invariant.test`,
  canalA: "",
  canalB: "",
  agente: "",
};

async function insere(tabela: string, valor: Record<string, unknown>): Promise<string> {
  const { data, error } = await db.from(tabela).insert(valor).select("id").single();
  if (error) throw new Error(`${tabela}: ${error.message}`);
  return (data as { id: string }).id;
}

async function entrar(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(semeado.email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

async function versaoNoAr() {
  const { data: a } = await db
    .from("ai_agents")
    .select("published_version_id")
    .eq("id", semeado.agente)
    .single();
  const { data: v } = await db
    .from("ai_agent_versions")
    .select("id, version_number, channel_session_id, provider, model, system_prompt")
    .eq("id", (a as { published_version_id: string }).published_version_id)
    .single();
  return v as {
    version_number: number;
    channel_session_id: string;
    provider: string;
    model: string;
    system_prompt: string;
  };
}

test.beforeAll(async () => {
  const r = await db.auth.admin.createUser({ email: semeado.email, password, email_confirm: true });
  if (r.error || !r.data.user) throw r.error ?? new Error("usuário não criado");
  semeado.user = r.data.user.id;
  semeado.org = await insere("organizations", {
    slug: `troca-no-topo-${SUFIXO}`,
    display_name: "Loja da troca",
    legal_name: "Loja da troca",
    onboarded_at: new Date().toISOString(),
  });
  await insere("user_organizations", {
    organization_id: semeado.org,
    user_id: semeado.user,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  for (const [chave, nome, fone] of [
    ["canalA", "Loja Centro", "5511900000101"],
    ["canalB", "Loja Norte", "5511900000102"],
  ] as const) {
    semeado[chave] = await insere("channel_sessions", {
      organization_id: semeado.org,
      waha_session_name: `troca-${chave}-${SUFIXO}`,
      display_name: nome,
      phone_number: fone,
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
      metadata: { ai_gate: "allowlist" },
    });
  }
});

test.afterAll(async () => {
  if (semeado.org) await db.from("organizations").delete().eq("id", semeado.org);
  if (semeado.user) await db.auth.admin.deleteUser(semeado.user);
});

test("[P1] o dono vê e troca o número e o modelo do agente pelo topo da ficha", async ({ page }, info) => {
  // Dois modelos vivos do catálogo do banco — os que a publicação aceita.
  const { data: modelos } = await db
    .from("ai_models")
    .select("model_id, display_name")
    .eq("provider", "anthropic")
    .is("deprecated_at", null)
    .order("is_default_for_provider", { ascending: false })
    .limit(2);
  const [m1, m2] = (modelos ?? []) as Array<{ model_id: string; display_name: string }>;
  expect(m1 && m2, "o catálogo precisa de dois modelos Anthropic vivos").toBeTruthy();

  await entrar(page);

  // A chave cadastrada pela própria tela de Credenciais (API da sessão), marcada
  // como validada — a validação de fundo falaria com a Anthropic de verdade.
  const criou = await page.request.post("/api/v1/ai/credentials", {
    data: { provider: "anthropic", label: `Chave ${SUFIXO}`, api_key: "sk-ant-e2e-troca-no-topo-00000000000000000000" },
  });
  expect(criou.status(), "a chave não foi cadastrada").toBe(201);
  const credencial = ((await criou.json()) as { data: { id: string } }).data.id;
  await expect(async () => {
    const { data } = await db
      .from("ai_provider_credentials")
      .select("validated_at, validation_error")
      .eq("id", credencial)
      .single();
    const l = data as { validated_at: string | null; validation_error: string | null } | null;
    expect(l?.validation_error ?? l?.validated_at, "o teste de fundo da chave ainda não terminou").toBeTruthy();
  }).toPass({ timeout: 30_000, intervals: [1_000, 2_000] });
  const { error: errValidar } = await db
    .from("ai_provider_credentials")
    .update({ validated_at: new Date().toISOString(), validation_error: null } as never)
    .eq("id", credencial);
  expect(errValidar).toBeNull();

  semeado.agente = await insere("ai_agents", {
    organization_id: semeado.org,
    name: "Aninha da loja",
    kind: "mcp_agent",
    system_prompt: "Você atende a loja com educação e responde dúvidas.",
  });
  const v1 = await insere("ai_agent_versions", {
    organization_id: semeado.org,
    agent_id: semeado.agente,
    version_number: 1,
    system_prompt: "Você atende a loja com educação e responde dúvidas.",
    provider: "anthropic",
    model: m1!.model_id,
    credential_id: credencial,
    channel_session_id: semeado.canalA,
    status: "published",
    published_at: new Date().toISOString(),
  });
  const { error: errPonteiro } = await db
    .from("ai_agents")
    .update({ published_version_id: v1 })
    .eq("id", semeado.agente);
  expect(errPonteiro).toBeNull();

  await page.goto(`/app/ai/agents/${semeado.agente}`);
  const fichaNumero = page.getByTestId("ficha-numero");
  const fichaModelo = page.getByTestId("ficha-modelo");

  await test.step("as duas fichas aparecem no topo, com o número e o nome do modelo", async () => {
    await expect(fichaNumero).toContainText("Número de WhatsApp");
    await expect(fichaNumero).toContainText("Loja Centro · 5511900000101");
    await expect(fichaModelo).toContainText("Modelo de IA");
    await expect(fichaModelo).toContainText(m1!.display_name, { timeout: 15_000 });
    await expect(fichaModelo).toContainText("Anthropic");
    // Estão no topo: acima das abas, sem rolar.
    const topoDasFichas = (await fichaNumero.boundingBox())!.y;
    const topoDasAbas = (await page.getByRole("tab", { name: "Configuração" }).boundingBox())!.y;
    expect(topoDasFichas).toBeLessThan(topoDasAbas);
    expect(topoDasFichas + 60).toBeLessThan(1000);
    await page.screenshot({ path: info.outputPath("01-fichas-no-topo.png") });
  });

  await test.step("trocar o número publica na hora, só com o número novo", async () => {
    await fichaNumero.getByRole("button", { name: "Trocar" }).click();
    const dialogo = page.getByRole("dialog", { name: "Trocar o número de WhatsApp" });
    await expect(dialogo).toBeVisible();
    await dialogo.getByRole("radio", { name: /Loja Norte/ }).check();
    await expect(dialogo).toContainText("a versão v2 é publicada igual à que está no ar");
    await page.screenshot({ path: info.outputPath("02-trocar-numero.png") });
    await dialogo.getByRole("button", { name: "Trocar agora" }).click();
    await expect(dialogo).toBeHidden({ timeout: 20_000 });
    await expect(fichaNumero).toContainText("Loja Norte · 5511900000102", { timeout: 20_000 });

    const v = await versaoNoAr();
    expect(v.version_number).toBe(2);
    expect(v.channel_session_id).toBe(semeado.canalB);
    expect(v.model).toBe(m1!.model_id);
    expect(v.system_prompt).toBe("Você atende a loja com educação e responde dúvidas.");
  });

  await test.step("o formulário mostra o número novo e não acusa alteração fantasma", async () => {
    await expect(page.locator("#channel_session_id")).toContainText("Loja Norte", { timeout: 15_000 });
    await expect(page.getByText("Tudo salvo")).toBeVisible();
  });

  await test.step("trocar o modelo publica outra versão, levando o número já trocado", async () => {
    await fichaModelo.getByRole("button", { name: "Trocar" }).click();
    const dialogo = page.getByRole("dialog", { name: "Trocar o modelo de IA" });
    await expect(dialogo).toBeVisible();
    await dialogo.locator("#troca-model").click();
    // Nome exato, seguido do fim ou do " · default": "Claude Opus 5" não pode casar com "Claude Opus 5.5".
    const nomeExato = m2!.display_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await page.getByRole("option", { name: new RegExp(`^${nomeExato}( ·|$)`) }).click();
    await page.screenshot({ path: info.outputPath("03-trocar-modelo.png") });
    await dialogo.getByRole("button", { name: "Trocar agora" }).click();
    await expect(dialogo).toBeHidden({ timeout: 20_000 });
    await expect(fichaModelo).toContainText(m2!.display_name, { timeout: 20_000 });

    const v = await versaoNoAr();
    expect(v.version_number).toBe(3);
    expect(v.model).toBe(m2!.model_id);
    expect(v.channel_session_id).toBe(semeado.canalB);
    await page.screenshot({ path: info.outputPath("04-depois-das-trocas.png") });
  });

  await test.step("com alteração não salva, o topo explica e não deixa trocar", async () => {
    await page.locator("#name").fill("Aninha da loja (editando)");
    await fichaNumero.getByRole("button", { name: "Trocar" }).click();
    const dialogo = page.getByRole("dialog", { name: "Trocar o número de WhatsApp" });
    await expect(dialogo.getByRole("alert")).toContainText("alterações não salvas");
    await dialogo.getByRole("radio", { name: /Loja Centro/ }).check();
    await expect(dialogo.getByRole("button", { name: "Trocar agora" })).toBeDisabled();
    await page.screenshot({ path: info.outputPath("05-trava-com-alteracao.png") });
  });
});
