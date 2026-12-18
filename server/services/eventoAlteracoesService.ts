type CampoEvento =
  | "titulo"
  | "descricao"
  | "dataEvento"
  | "dataInicio"
  | "dataFim"
  | "inscricaoInicio"
  | "inscricaoFim"
  | "cidade"
  | "estado"
  | "pais"
  | "endereco"
  | "local"
  | "vagas"
  | "requisitos"
  | "linkInscricao";

type DadosEvento =
  Partial<Record<CampoEvento, unknown>>;

export type AlteracaoEvento = {
  campo: CampoEvento;
  label: string;
  anterior: string;
  atual: string;
};

const CAMPOS: Record<CampoEvento, string> = {
  titulo: "Nome",
  descricao: "Descrição",
  dataEvento: "Data e horário",
  dataInicio: "Data e horário",
  dataFim: "Data final",
  inscricaoInicio: "Início das inscrições",
  inscricaoFim: "Fim das inscrições",
  cidade: "Cidade",
  estado: "Estado",
  pais: "País",
  endereco: "Endereço",
  local: "Local",
  vagas: "Limite de vagas",
  requisitos: "Requisitos",
  linkInscricao: "Link de inscrição",
};

const CAMPOS_DATA = new Set<CampoEvento>([
  "dataEvento",
  "dataInicio",
  "dataFim",
  "inscricaoInicio",
  "inscricaoFim",
]);

function normalizarValor(
  campo: CampoEvento,
  valor: unknown,
): string {
  if (valor === null || valor === undefined) {
    return "";
  }

  if (CAMPOS_DATA.has(campo)) {
    const data =
      valor instanceof Date
        ? valor
        : new Date(String(valor));

    return Number.isFinite(data.getTime())
      ? data.toISOString()
      : String(valor);
  }

  if (Array.isArray(valor)) {
    return JSON.stringify(
      Array.from(
        new Set(
          valor
            .map(item => String(item).trim())
            .filter(Boolean)
        )
      ).sort()
    );
  }

  return String(valor).trim();
}

function formatarValor(
  campo: CampoEvento,
  valor: unknown,
): string {
  if (
    valor === null ||
    valor === undefined ||
    valor === ""
  ) {
    return campo === "vagas"
      ? "Sem limite"
      : "Não informado";
  }

  if (CAMPOS_DATA.has(campo)) {
    const data =
      valor instanceof Date
        ? valor
        : new Date(String(valor));

    if (Number.isFinite(data.getTime())) {
      return data.toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        dateStyle: "short",
        timeStyle: "short",
      });
    }
  }

  if (Array.isArray(valor)) {
    return valor.length > 0
      ? valor.join(", ")
      : "Nenhum";
  }

  return String(valor);
}

export function identificarAlteracoesEvento(
  anterior: DadosEvento,
  atual: DadosEvento,
): AlteracaoEvento[] {
  const alteracoes: AlteracaoEvento[] = [];

  for (
    const campo of Object.keys(CAMPOS) as CampoEvento[]
  ) {
    if (
      !Object.prototype.hasOwnProperty.call(
        anterior,
        campo
      ) ||
      !Object.prototype.hasOwnProperty.call(
        atual,
        campo
      )
    ) {
      continue;
    }

    if (
      normalizarValor(campo, anterior[campo]) ===
      normalizarValor(campo, atual[campo])
    ) {
      continue;
    }

    alteracoes.push({
      campo,
      label: CAMPOS[campo],

      anterior: formatarValor(
        campo,
        anterior[campo]
      ),

      atual: formatarValor(
        campo,
        atual[campo]
      ),
    });
  }

  return alteracoes;
}

export function montarMensagemAlteracoesEvento(
  params: {
    titulo: string;
    organizador: string;
    ehLive: boolean;
    alteracoes: AlteracaoEvento[];
  }
): string {
  const tipo =
    params.ehLive ? "A live" : "O evento";

  const resumo = params.alteracoes.map(
    alteracao => {
      if (
        alteracao.campo === "descricao" ||
        alteracao.campo === "linkInscricao" ||
        alteracao.campo === "requisitos"
      ) {
        return `${alteracao.label} atualizados.`;
      }

      return (
        `${alteracao.label}: ` +
        `${alteracao.anterior} → ` +
        `${alteracao.atual}.`
      );
    }
  );

  const mensagem =
    `${tipo} "${params.titulo}", ` +
    `de ${params.organizador}, ` +
    `teve informações atualizadas. ` +
    resumo.join(" ");

  return mensagem.length > 1500
    ? `${mensagem.slice(0, 1450)}... Confira os detalhes.`
    : mensagem;
}