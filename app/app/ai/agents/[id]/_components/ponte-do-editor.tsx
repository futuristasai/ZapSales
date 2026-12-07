"use client";
/**
 * A PONTE entre o topo da ficha do agente e o formulário da aba Configuração.
 *
 * As trocas rápidas do topo (número de WhatsApp e modelo de IA) publicam uma
 * versão nova sem passar pelo formulário — e o formulário é estado LOCAL,
 * hidratado uma vez da versão que a página trouxe. Sem uma ponte, dois estragos:
 *
 *   1. Quem tinha digitado algo na Configuração e trocava o número pelo topo
 *      perdia o que digitou (ou, pior, mantinha a tela velha e o próximo
 *      "Salvar rascunho" desfazia a troca). Por isso o formulário AVISA aqui se
 *      tem alteração não salva, e o topo recusa trocar enquanto tiver.
 *   2. Depois da troca, a página recarrega com a versão nova, mas o formulário
 *      seguiria mostrando o número antigo, lendo-se "alterações não salvas" sem
 *      ninguém ter alterado nada. Por isso o topo avisa QUAL versão passou a
 *      estar no ar, e o formulário é recriado quando ela chega.
 *
 * Fora da página do agente (a criação, por exemplo) não há ponte: o contexto é
 * `null` e quem usa simplesmente não informa nada.
 */
import * as React from "react";

interface Ponte {
  /** O formulário tem edição que ainda não foi salva no rascunho. */
  alteracoesNaoSalvas: boolean;
  informarAlteracoes: (sujo: boolean) => void;
  /**
   * Muda quando uma troca do topo publicou uma versão nova E a página já trouxe
   * essa versão — é a `key` do formulário, para ele nascer de novo da versão nova.
   */
  geracaoDoFormulario: string;
  /** O topo publicou esta versão; o formulário renasce quando ela chegar. */
  trocaPublicada: (versionId: string) => void;
}

const PonteDoEditor = React.createContext<Ponte | null>(null);

export function usePonteDoEditor(): Ponte | null {
  return React.useContext(PonteDoEditor);
}

export function PonteDoEditorProvider({
  versaoPublicadaId,
  children,
}: {
  /** O que a página trouxe agora como versão no ar. */
  versaoPublicadaId: string | null;
  children: React.ReactNode;
}) {
  const [alteracoesNaoSalvas, informarAlteracoes] = React.useState(false);
  const [aguardando, setAguardando] = React.useState<string | null>(null);
  const [geracaoDoFormulario, setGeracao] = React.useState("inicial");

  // A versão esperada chegou com a página recarregada: agora sim o formulário
  // renasce — antes disso ele renasceria dos dados VELHOS. Ajuste de estado
  // durante a renderização (o padrão do React para "estado que segue uma prop"),
  // e não num efeito, que pintaria uma vez o formulário velho com a página nova.
  if (aguardando && versaoPublicadaId === aguardando) {
    setGeracao(aguardando);
    setAguardando(null);
    informarAlteracoes(false);
  }

  const valor = React.useMemo<Ponte>(
    () => ({
      alteracoesNaoSalvas,
      informarAlteracoes,
      geracaoDoFormulario,
      trocaPublicada: setAguardando,
    }),
    [alteracoesNaoSalvas, geracaoDoFormulario],
  );

  return <PonteDoEditor.Provider value={valor}>{children}</PonteDoEditor.Provider>;
}
