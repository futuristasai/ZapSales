"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PROVEDORES } from "@/lib/ai/pontos/provedores";
import { dataDaSaidaPelaEtiqueta, saidaDoModelo } from "@/lib/ai/catalogo/saida-do-modelo";
import { preencher } from "@/lib/i18n/aviso-no-idioma";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";

/**
 * Derivado de `lib/ai/pontos/provedores.ts` — a mesma lista única da tela de
 * Credenciais e da rota. Como literal aqui, o seletor de modelo do agente não
 * conseguia representar um agente publicado em OpenRouter.
 */
export type Provider = (typeof PROVEDORES)[number]["id"];

export interface ModelOption {
  provider: Provider;
  model_id: string;
  display_name: string;
  context_window: number | null;
  is_default_for_provider: boolean;
  /**
   * O que o modelo faz com a temperatura, segundo o catálogo: `accepted` usa,
   * `rejected` recusa, `ignored` aceita e não usa. `null`/ausente = não sabemos.
   */
  sampling?: "accepted" | "rejected" | "ignored" | null;
  /** A data que o provedor anunciou para desligar o modelo. Ausente/`null` = sem data. */
  retires_at?: string | null;
}

/** Modelo que já saiu da lista do provedor — só o bastante para dar nome ao que está salvo. */
export interface ModeloAposentado {
  model_id: string;
  display_name: string;
}

interface CatalogoDoProvedor {
  models: ModelOption[];
  aposentados: ModeloAposentado[];
}

const CATALOGO_VAZIO: CatalogoDoProvedor = { models: [], aposentados: [] };

interface Props {
  provider: Provider;
  value: string;
  onChange: (modelId: string, ctx?: { contextWindow: number | null }) => void;
  disabled?: boolean;
  id?: string;
  /**
   * Texto do estado "nada escolhido". Existe porque nem todo uso deste seletor
   * trata vazio como erro: no papel Operador, vazio SIGNIFICA "usa o mesmo
   * modelo que conversa", e chamar isso de "Selecione um modelo" mentiria.
   */
  placeholder?: string;
}

interface ApiResponse {
  data: { models: ModelOption[]; aposentados?: ModeloAposentado[] };
}

/**
 * A leitura única do catálogo de um provedor. O seletor e `useModelMeta`
 * dividem a mesma chave de cache, então têm de guardar a MESMA forma — duas
 * `queryFn` escritas à mão com retornos diferentes fariam uma ler o que a outra
 * gravou.
 */
function useCatalogoDoProvedor(provider: Provider) {
  return useQuery({
    queryKey: ["ai", "providers", provider, "models"],
    queryFn: async (): Promise<CatalogoDoProvedor> => {
      const res = await apiClient.get<ApiResponse>(`/api/v1/ai/providers/${provider}/models`);
      // Tolerante de propósito: resposta sem as listas (versão anterior da rota,
      // corpo em outro formato) vira catálogo vazio, e o campo cai no texto
      // livre — em vez de derrubar o editor inteiro por um `.length` de nada.
      const dados = res.data as Partial<ApiResponse["data"]> | null | undefined;
      return {
        models: Array.isArray(dados?.models) ? dados.models : [],
        aposentados: Array.isArray(dados?.aposentados) ? dados.aposentados : [],
      };
    },
    staleTime: 60_000,
  });
}

export function ModelPicker({ provider, value, onChange, disabled, id, placeholder }: Props) {
  const t = useT();
  const etiqueta = useTagDeIdioma();
  const query = useCatalogoDoProvedor(provider);

  const { models, aposentados } = query.data ?? CATALOGO_VAZIO;

  // O MODELO SALVO QUE SAIU DA LISTA (#385, entrega 4). A rota só oferece modelo
  // vivo, e um agente publicado num modelo aposentado abria com este campo em
  // BRANCO: nenhum item casava com o valor, e a pessoa não tinha como saber que
  // o agente dela estava num modelo desligado. Agora o item aparece — travado,
  // para não ser escolhido de novo — e o aviso abaixo diz o que fazer.
  const aposentado = value ? (aposentados.find((m) => m.model_id === value) ?? null) : null;
  const escolhido = value ? (models.find((m) => m.model_id === value) ?? null) : null;
  const saida = saidaDoModelo(
    escolhido ? { deprecated_at: null, retires_at: escolhido.retires_at ?? null } : null,
  );
  const saiEm = (iso: string) =>
    preencher(t("sai do ar em {data}"), { data: dataDaSaidaPelaEtiqueta(iso, etiqueta) });

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t("Modelo")}</Label>
      {models.length === 0 && !query.isLoading ? (
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value, { contextWindow: null })}
          placeholder={t("Digite o identificador do modelo")}
          disabled={disabled}
        />
      ) : (
        <Select
          value={value || undefined}
          onValueChange={(v) => {
            const m = models.find((m) => m.model_id === v);
            onChange(v, { contextWindow: m?.context_window ?? null });
          }}
          disabled={disabled || query.isLoading}
        >
          <SelectTrigger id={id}>
            <SelectValue
              placeholder={
                query.isLoading ? t("Carregando…") : (placeholder ?? t("Selecione um modelo"))
              }
            />
          </SelectTrigger>
          <SelectContent>
            {aposentado ? (
              <SelectItem value={aposentado.model_id} disabled>
                {aposentado.display_name} · {t("saiu do ar")}
              </SelectItem>
            ) : null}
            {models.map((m) => (
              <SelectItem key={m.model_id} value={m.model_id}>
                {m.display_name}
                {m.is_default_for_provider ? ` · ${t("default")}` : ""}
                {m.retires_at ? ` · ${saiEm(m.retires_at)}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {aposentado || saida.situacao === "fora_da_lista" ? (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="modelo-saindo-do-ar">
          {t(
            "Este modelo saiu da lista do provedor e pode parar de responder a qualquer momento. Escolha outro modelo.",
          )}
        </p>
      ) : saida.situacao === "com_data" ? (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="modelo-saindo-do-ar">
          {preencher(
            t("O provedor avisou que este modelo sai do ar em {data}. Escolha outro modelo antes disso."),
            { data: dataDaSaidaPelaEtiqueta(saida.saiEm, etiqueta) },
          )}
        </p>
      ) : null}
    </div>
  );
}

export function useModelMeta(provider: Provider, modelId: string): ModelOption | null {
  const query = useCatalogoDoProvedor(provider);
  return (query.data?.models ?? []).find((m) => m.model_id === modelId) ?? null;
}
