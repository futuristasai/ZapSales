"use client";
/**
 * As duas fichas do topo da ficha do agente: POR QUAL NÚMERO ele atende e QUAL
 * INTELIGÊNCIA escreve as respostas — à vista logo ao abrir, e trocáveis ali
 * mesmo (pedido do dono do produto, 07/12/2026).
 *
 * A troca vale na hora: publica uma cópia da versão no ar só com o campo novo
 * (regra em `lib/ai/agents/troca-no-cabecalho.ts`). Por isso as fichas mostram a
 * versão PUBLICADA — a que de fato atende —, nunca o rascunho.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { credentialStatus, type CredentialRow } from "@/hooks/ai/useCredentials";
import { PROVEDORES } from "@/lib/ai/pontos/provedores";
import { lerEstadoDoCanal } from "@/lib/channels/estado";
import type { SelectableChannel } from "@/lib/channels/selectable";
import { preencher } from "@/lib/i18n/aviso-no-idioma";
import { Sparkle, WhatsappLogo } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { trocarNoCabecalhoAction } from "../_actions";
import { CHAVE_DA_INSTALACAO, CredentialPicker, findCredential } from "./CredentialPicker";
import { ModelPicker, useModelMeta, type Provider } from "./ModelPicker";
import { usePonteDoEditor } from "./ponte-do-editor";

/** O que as fichas precisam saber da versão no ar. */
export interface VersaoNoAr {
  id: string;
  version_number: number;
  channel_session_id: string | null;
  provider: string;
  model: string;
  credential_id: string | null;
}

interface Props {
  agentId: string;
  /** A versão publicada; `null` = o agente não está no ar (nada a trocar por aqui). */
  publicada: VersaoNoAr | null;
  /** O número do rascunho vigente, quando há — ele acompanha a troca. */
  rascunhoNumero: number | null;
  channelSessions: SelectableChannel[];
  credentials: CredentialRow[];
  provedoresDaInstalacao: string[];
  readOnly?: boolean;
}

/** "Loja · 5511…" — e só o telefone quando o apelido É o telefone (canal sem apelido). */
function nomeDoNumero(c: SelectableChannel): string {
  const apelido = c.display_name.trim();
  const telefone = (c.phone_number ?? "").trim();
  if (telefone === "" || apelido === telefone) return c.display_name;
  return `${c.display_name} · ${telefone}`;
}

/** As mensagens de recusa do servidor, em palavras de quem usa a tela. */
function mensagemDoErro(error: string, t: (s: string) => string): string {
  switch (error) {
    case "versao_mudou":
      return t("Alguém publicou outra versão enquanto você olhava. Recarregue a página e tente de novo.");
    case "sem_versao_publicada":
      return t("O agente não está no ar. Escolha na Configuração e publique.");
    case "channel_session_offline":
      return t("Esse número não está conectado agora. Conecte em Conexões e tente de novo.");
    case "channel_session_not_found":
      return t("Esse número não existe mais. Escolha outro.");
    case "model_not_found":
      return t("Esse modelo não está mais na lista da empresa de IA. Escolha outro.");
    case "credential_missing":
    case "credential_not_found":
    case "credential_inactive":
    case "credential_not_validated":
    case "credential_provider_mismatch":
      return t("A chave de acesso escolhida não pode ser usada. Escolha outra chave.");
    default:
      return `${t("Não deu para trocar:")} ${error}`;
  }
}

/** A ficha em si: rótulo, valor e o botão Trocar. */
function Ficha({
  Icone,
  rotulo,
  valor,
  detalhe,
  vazio,
  podeTrocar,
  onTrocar,
  testId,
}: {
  Icone: typeof Sparkle;
  rotulo: string;
  valor: string;
  detalhe?: string | null;
  vazio?: boolean;
  podeTrocar: boolean;
  onTrocar: () => void;
  testId: string;
}) {
  const t = useT();
  return (
    <div
      data-testid={testId}
      className="flex min-w-0 flex-1 basis-64 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent-soft text-accent">
        <Icone size={16} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{rotulo}</p>
        <p className={cn("truncate text-sm font-medium", vazio && "font-normal text-muted-foreground")}>
          {valor}
        </p>
        {detalhe ? <p className="truncate text-xs text-muted-foreground">{detalhe}</p> : null}
      </div>
      {podeTrocar ? (
        <Button type="button" variant="outline" size="sm" onClick={onTrocar} className="shrink-0">
          {t("Trocar")}
        </Button>
      ) : null}
    </div>
  );
}

export function TrocasDoCabecalho(props: Props) {
  const t = useT();
  const { publicada } = props;
  const [aberta, setAberta] = React.useState<"numero" | "modelo" | null>(null);
  // Cada abertura monta o diálogo de novo: a escolha começa sempre do que está
  // no ar, e não do que ficou de uma abertura cancelada.
  const [vez, setVez] = React.useState(0);
  const abrir = (qual: "numero" | "modelo") => {
    setVez((v) => v + 1);
    setAberta(qual);
  };

  const canal = publicada
    ? (props.channelSessions.find((c) => c.id === publicada.channel_session_id) ?? null)
    : null;
  const provedor = (publicada?.provider ?? "") as Provider;
  const meta = useModelMeta(provedor, publicada?.model ?? "");
  const rotuloDoProvedor = PROVEDORES.find((p) => p.id === provedor)?.rotulo ?? provedor;
  // O nome do catálogo quando ele já chegou; até lá (ou fora do catálogo), o identificador.
  const nomeDoModelo = meta ? meta.display_name : (publicada?.model ?? "");
  const podeTrocar = !!publicada && !props.readOnly;

  return (
    <div className="flex flex-wrap gap-2 pt-1">
      <Ficha
        testId="ficha-numero"
        Icone={WhatsappLogo}
        rotulo={t("Número de WhatsApp")}
        valor={canal ? nomeDoNumero(canal) : t("Nenhum número no ar")}
        detalhe={canal && !lerEstadoDoCanal(canal.status).utilizavel ? t(lerEstadoDoCanal(canal.status).rotulo) : null}
        vazio={!canal}
        podeTrocar={podeTrocar}
        onTrocar={() => abrir("numero")}
      />
      <Ficha
        testId="ficha-modelo"
        Icone={Sparkle}
        rotulo={t("Modelo de IA")}
        valor={publicada ? nomeDoModelo : t("Nenhum modelo no ar")}
        detalhe={publicada ? rotuloDoProvedor : null}
        vazio={!publicada}
        podeTrocar={podeTrocar}
        onTrocar={() => abrir("modelo")}
      />
      {publicada ? (
        <>
          <DialogoDoNumero
            key={`numero-${vez}`}
            {...props}
            publicada={publicada}
            open={aberta === "numero"}
            onOpenChange={(o) => setAberta(o ? "numero" : null)}
          />
          <DialogoDoModelo
            key={`modelo-${vez}`}
            {...props}
            publicada={publicada}
            open={aberta === "modelo"}
            onOpenChange={(o) => setAberta(o ? "modelo" : null)}
          />
        </>
      ) : null}
    </div>
  );
}

type PropsDoDialogo = Props & {
  publicada: VersaoNoAr;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * O que os dois diálogos dividem: a guarda da edição não salva, o aviso do que
 * vai acontecer e o envio.
 */
function useEnvioDaTroca(p: PropsDoDialogo) {
  const t = useT();
  const router = useRouter();
  const ponte = usePonteDoEditor();
  const [enviando, setEnviando] = React.useState(false);

  async function enviar(troca: Record<string, unknown>) {
    setEnviando(true);
    try {
      const res = await trocarNoCabecalhoAction(p.agentId, {
        versao_vista: p.publicada.id,
        troca,
      });
      if (!res.ok) {
        if (res.error === "sem_mudanca") {
          p.onOpenChange(false);
          return;
        }
        toast.error(mensagemDoErro(res.error, t));
        return;
      }
      const d = res.data!;
      toast.success(
        preencher(t("Trocado. A versão v{n} já está no ar."), { n: String(d.version_number) }),
      );
      if (d.rascunho.situacao === "ficou_para_tras") {
        toast.warning(
          preencher(
            t("O rascunho v{n} não acompanhou a troca e ficou no Histórico."),
            { n: String(d.rascunho.version_number) },
          ),
        );
      }
      ponte?.trocaPublicada(d.version_id);
      p.onOpenChange(false);
      router.refresh();
    } finally {
      setEnviando(false);
    }
  }

  const bloqueadoPorEdicao = !!ponte?.alteracoesNaoSalvas;

  const avisos = (
    <div className="space-y-2 text-sm">
      {bloqueadoPorEdicao ? (
        <p role="alert" className="rounded-md bg-warning-bg p-3 text-warning-fg">
          {t("Há alterações não salvas na Configuração. Salve o rascunho ou descarte as alterações antes de trocar por aqui.")}
        </p>
      ) : null}
      <p className="text-muted-foreground">
        {preencher(
          t("Vale na hora: a versão v{n} é publicada igual à que está no ar, só com esta troca. Dá para voltar pelo Histórico."),
          { n: String(p.publicada.version_number + 1) },
        )}
      </p>
      {p.rascunhoNumero ? (
        <p className="text-muted-foreground">
          {preencher(t("O rascunho v{n} continua aberto e recebe a mesma troca."), {
            n: String(p.rascunhoNumero),
          })}
        </p>
      ) : null}
    </div>
  );

  return { enviar, enviando, bloqueadoPorEdicao, avisos };
}

function DialogoDoNumero(p: PropsDoDialogo) {
  const t = useT();
  const [escolhido, setEscolhido] = React.useState(p.publicada.channel_session_id ?? "");
  const { enviar, enviando, bloqueadoPorEdicao, avisos } = useEnvioDaTroca(p);

  const mudou = escolhido !== "" && escolhido !== p.publicada.channel_session_id;

  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Trocar o número de WhatsApp")}</DialogTitle>
          <DialogDescription>
            {t("Por qual número este agente atende os clientes.")}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2" disabled={enviando}>
          <legend className="sr-only">{t("Números conectados")}</legend>
          {p.channelSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("Nenhum número conectado.")}{" "}
              <Link href="/app/connections" className="font-medium text-foreground underline underline-offset-4">
                {t("Conectar WhatsApp")}
              </Link>
            </p>
          ) : null}
          {p.channelSessions.map((c) => {
            const estado = lerEstadoDoCanal(c.status);
            const atual = c.id === p.publicada.channel_session_id;
            return (
              <label
                key={c.id}
                className={cn(
                  "flex items-center gap-3 rounded-md border border-border px-3 py-2 text-sm",
                  estado.utilizavel ? "cursor-pointer hover:bg-muted/50" : "opacity-60",
                  escolhido === c.id && "border-primary bg-accent-soft",
                )}
              >
                <input
                  type="radio"
                  name="numero-do-agente"
                  value={c.id}
                  checked={escolhido === c.id}
                  disabled={!estado.utilizavel}
                  onChange={() => setEscolhido(c.id)}
                  className="size-4 accent-primary"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{nomeDoNumero(c)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t(estado.rotulo)}
                    {atual ? ` · ${t("é o número atual")}` : ""}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
        {avisos}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => p.onOpenChange(false)} disabled={enviando}>
            {t("Cancelar")}
          </Button>
          <Button
            type="button"
            data-testid="confirmar-troca-numero"
            disabled={!mudou || enviando || bloqueadoPorEdicao}
            onClick={() => enviar({ campo: "numero", channel_session_id: escolhido })}
          >
            {enviando ? t("Trocando…") : t("Trocar agora")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DialogoDoModelo(p: PropsDoDialogo) {
  const t = useT();
  const [escolha, setEscolha] = React.useState(() => ({
    provider: p.publicada.provider as Provider,
    model: p.publicada.model,
    credential: p.publicada.credential_id ?? CHAVE_DA_INSTALACAO,
  }));
  const { enviar, enviando, bloqueadoPorEdicao, avisos } = useEnvioDaTroca(p);

  const instalacaoTemChave = p.provedoresDaInstalacao.includes(escolha.provider);
  const credencial = findCredential(p.credentials, escolha.credential);
  // A mesma régua da publicação (`bloqueio-de-publicacao.ts`), na parte que esta
  // troca pode mudar: a chave tem de servir para a empresa escolhida.
  const problemaDaChave =
    escolha.credential === ""
      ? t("Escolha a chave de acesso.")
      : escolha.credential === CHAVE_DA_INSTALACAO
        ? instalacaoTemChave
          ? null
          : t("Esta instalação não tem chave dessa empresa. Escolha uma chave cadastrada.")
        : !credencial
          ? t("Escolha a chave de acesso.")
          : credentialStatus(credencial) !== "validated"
            ? t("Essa chave ainda não foi validada. Valide em Credenciais ou escolha outra.")
            : null;
  const credentialAtual = p.publicada.credential_id ?? CHAVE_DA_INSTALACAO;
  const mudou =
    escolha.provider !== p.publicada.provider ||
    escolha.model !== p.publicada.model ||
    escolha.credential !== credentialAtual;
  const pronto = mudou && escolha.model.trim() !== "" && !problemaDaChave;

  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Trocar o modelo de IA")}</DialogTitle>
          <DialogDescription>
            {t("Qual inteligência artificial escreve as respostas deste agente.")}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-3" disabled={enviando}>
          <div className="space-y-1">
            <Label htmlFor="troca-provider">{t("Empresa de inteligência artificial")}</Label>
            <Select
              value={escolha.provider}
              onValueChange={(v) => {
                const provider = v as Provider;
                // Modelo e chave são DA empresa: trocar a empresa os esvazia, e a
                // chave da instalação já vem escolhida quando ela existe.
                setEscolha({
                  provider,
                  model: "",
                  credential: p.provedoresDaInstalacao.includes(provider) ? CHAVE_DA_INSTALACAO : "",
                });
              }}
            >
              <SelectTrigger id="troca-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROVEDORES.map((pr) => (
                  <SelectItem key={pr.id} value={pr.id}>
                    {pr.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <ModelPicker
            id="troca-model"
            provider={escolha.provider}
            value={escolha.model}
            onChange={(model) => setEscolha((e) => ({ ...e, model }))}
          />
          <CredentialPicker
            id="troca-credential"
            provider={escolha.provider}
            credentials={p.credentials}
            value={escolha.credential}
            onChange={(credential) => setEscolha((e) => ({ ...e, credential }))}
            instalacaoTemChave={instalacaoTemChave}
          />
          {problemaDaChave && escolha.model.trim() !== "" ? (
            <p className="text-xs text-warning-fg">{problemaDaChave}</p>
          ) : null}
        </fieldset>
        {avisos}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => p.onOpenChange(false)} disabled={enviando}>
            {t("Cancelar")}
          </Button>
          <Button
            type="button"
            data-testid="confirmar-troca-modelo"
            disabled={!pronto || enviando || bloqueadoPorEdicao}
            onClick={() =>
              enviar({
                campo: "modelo",
                provider: escolha.provider,
                model: escolha.model.trim(),
                credential_id: escolha.credential === CHAVE_DA_INSTALACAO ? null : escolha.credential,
              })
            }
          >
            {enviando ? t("Trocando…") : t("Trocar agora")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
