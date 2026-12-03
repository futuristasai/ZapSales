import { z } from "zod";

/** Fatos do endpoint server/version, sem credenciais nem corpo livre de erro. */
const serverIdentity = z.object({
  version: z.string().max(100).optional(),
  engine: z.string().max(100).optional(),
  tier: z.string().max(100).optional(),
});

export interface WahaServerCapabilities {
  version: string | null;
  engine: string | null;
  tier: string | null;
  multipleSessions: "supported" | "unsupported" | "unknown";
}

/**
 * Versões em que a prova foi FEITA, uma a uma: duas sessões CORE/NOWEB criadas
 * e iniciadas ao mesmo tempo, as duas chegando a `SCAN_QR_CODE`. A 2026.10.1
 * foi medida em 01/12/2026 e a 2026.11.1 em 03/12/2026, cada uma num contêiner
 * descartável. Subir o pin do WAHA
 * inclui repetir a prova e acrescentar a versão aqui — versão fora da lista
 * fica `unknown`, nunca `supported` por parecer mais nova.
 */
const VERSOES_COM_VARIAS_SESSOES_MEDIDAS: ReadonlySet<string> = new Set(["2026.7.2", "2026.10.1", "2026.11.1"]);

export function describeWahaServer(input: unknown): WahaServerCapabilities {
  const parsed = serverIdentity.safeParse(input);
  const facts = parsed.success ? parsed.data : {};
  return {
    version: facts.version ?? null,
    engine: facts.engine ?? null,
    tier: facts.tier ?? null,
    // Prova local qa-waha-core: somente duas SCAN_QR_CODE, sem pairing/envio.
    // Nenhuma combinação não medida recebe bloqueio por tier ou idade.
    multipleSessions:
      facts.version !== undefined && VERSOES_COM_VARIAS_SESSOES_MEDIDAS.has(facts.version) && facts.engine === "NOWEB"
        ? "supported"
        : "unknown",
  };
}
