import type { Prisma } from "@prisma/client";

import {
  exigirRecursoSemHistoricoFinanceiro,
} from "./eventoProtecaoFinanceiraService.js";

import {
  prepararCancelamentoComCompradoresTx,
} from "./billingCancelamentoRecursoService.js";

import { validarBancoReal } from "./billingCancelamentoRecursoAmbienteService.js";

type Args = {
  eventoId?: string | null;
  aulaAoVivoId?: string | null;
  canceladoPorUsuarioId: string;
};

async function cancelamentoFinanceiroQaHabilitado(
  tx: Prisma.TransactionClient,
): Promise<boolean> {
  if (
    process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA !== "true"
  ) {
    return false;
  }

  let url: URL;

    try {
    url = new URL(
        process.env.DATABASE_URL ?? ""
    );
    } catch {
    console.error(
        "[billing][cancelamento-qa] DATABASE_URL inválida"
    );

    throw new Error(
        "BILLING_CANCELAMENTO_QA_AMBIENTE_INVALIDO"
    );
    }

    const verificacoes: Array<{
    nome: string;
    valido: boolean;
    }> = [
    {
        nome: "NODE_ENV",
        valido: process.env.NODE_ENV === "test",
    },
    {
        nome: "MP_ACCESS_TOKEN deve estar vazio",
        valido: !process.env.MP_ACCESS_TOKEN,
    },
    {
        nome: "BILLING_CUPOM_RESERVA_QA",
        valido:
        process.env.BILLING_CUPOM_RESERVA_QA === "true",
    },

    ...[
        "ENABLE_BILLING_SCHEDULER",
        "ENABLE_MP_CONCILIACAO_SCHEDULER",
        "ENABLE_EVENT_REFUNDS_REAL",
        "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
        "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
        "ENABLE_ACCOUNT_PURGE",
    ].map(nome => ({
        nome,
        valido: process.env[nome] === "false",
    })),

    {
        nome: "BILLING_CANCELAMENTO_REAL_HABILITADO",
        valido:
        process.env.BILLING_CANCELAMENTO_REAL_HABILITADO !== "true",
    },
    {
        nome: "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO",
        valido:
        process.env.BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO !== "true",
    },
    {
        nome: "DATABASE_URL: protocolo",
        valido: url.protocol === "postgresql:",
    },
    {
        nome: "DATABASE_URL: host",
        valido: [
        "localhost",
        "127.0.0.1",
        ].includes(url.hostname),
    },
    {
        nome: "DATABASE_URL: porta",
        valido: url.port === "5433",
    },
    {
        nome: "DATABASE_URL: banco",
        valido:
        url.pathname === "/footera_billing_qa",
    },
    ];

    const invalidas = verificacoes
    .filter(item => !item.valido)
    .map(item => item.nome);

    if (invalidas.length > 0) {
    console.error(
        "[billing][cancelamento-qa] Configurações inválidas:",
        invalidas
    );

    throw new Error(
        "BILLING_CANCELAMENTO_QA_AMBIENTE_INVALIDO"
    );
    }

  const banco = await tx.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  if (
    banco[0]?.nome !== "footera_billing_qa"
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_QA_BANCO_INVALIDO"
    );
  }

  return true;
}

export async function prepararCancelamentoEventoOuLiveTx(
  tx: Prisma.TransactionClient,
  args: Args,
) {
  const habilitado =
    await cancelamentoFinanceiroQaHabilitado(tx);

  const registroReal = process.env.BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO === "true";
  if (registroReal) {
    if (habilitado) throw new Error("BILLING_CANCELAMENTO_QA_AMBIENTE_INVALIDO");
    await validarBancoReal(tx);
  }

  if (habilitado || registroReal) {
    const planos = [
      ...(args.eventoId
        ? [`EVENTO:${args.eventoId}`]
        : []),

      ...(args.aulaAoVivoId
        ? [`AULA_AO_VIVO:${args.aulaAoVivoId}`]
        : []),
    ];

    const pagamentos =
      await tx.pagamento.findMany({
        where: {
          plano: {
            in: planos,
          },
          status: "APROVADO",
        },

        select: {
          meta: true,
        },
      });

    if (pagamentos.length > 0) {
      // A fixture QA nunca pode ser usada no caminho real, e vice-versa.
      for (const pg of pagamentos) {
        const meta = pg.meta;
        const simulado = !!meta && typeof meta === "object" &&
          !Array.isArray(meta) && meta.testeCancelamentoGrupo2 === true;
        if (simulado !== habilitado) throw new Error("RECURSO_COM_HISTORICO_FINANCEIRO");
      }

      return prepararCancelamentoComCompradoresTx(
        tx,
        args,
      );
    }
  }

  await exigirRecursoSemHistoricoFinanceiro(
    tx,
    args,
  );

  const evento = args.eventoId
    ? await tx.evento.findUnique({
        where: {
            id: args.eventoId,
        },

        select: {
            id: true,
            status: true,
            arquivadoEm: true,
            aulaAoVivoId: true,
            valorInscricao: true,
        },
        })
    : null;

    const aula = args.aulaAoVivoId
    ? await tx.aulaAoVivo.findUnique({
        where: {
            id: args.aulaAoVivoId,
        },

        select: {
            id: true,
            status: true,
            iniciouEm: true,
            arquivadoEm: true,
            acessoPago: true,
            precoAcesso: true,
        },
        })
    : null;

    if (
    (!args.eventoId && !args.aulaAoVivoId) ||
    (args.eventoId && !evento) ||
    (args.aulaAoVivoId && !aula)
    ) {
    throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_INVALIDO"
    );
    }

    if (
    evento &&
    evento.aulaAoVivoId !==
        (args.aulaAoVivoId ?? null)
    ) {
    throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_INVALIDO"
    );
    }

    if (aula) {
    const eventoVinculado =
        await tx.evento.findUnique({
        where: {
            aulaAoVivoId: aula.id,
        },

        select: {
            id: true,
        },
        });

    if (
        (eventoVinculado?.id ?? null) !==
        (args.eventoId ?? null)
    ) {
        throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_INVALIDO"
        );
    }
    }

    const eventoGratuito =
    !args.eventoId ||
    (
        evento !== null &&
        evento.status === "ABERTO" &&
        evento.arquivadoEm === null &&
        Number(evento.valorInscricao ?? 0) === 0 &&
        evento.aulaAoVivoId ===
        (args.aulaAoVivoId ?? null)
    );

    const liveGratuita =
    !args.aulaAoVivoId ||
    (
        aula !== null &&
        aula.status === "AGENDADA" &&
        aula.iniciouEm === null &&
        aula.arquivadoEm === null &&
        !aula.acessoPago &&
        Number(aula.precoAcesso ?? 0) === 0
    );

    if (
    (args.eventoId || args.aulaAoVivoId) &&
    eventoGratuito &&
    liveGratuita
    ) {
    const participantes =
        new Set<string>();

    if (args.aulaAoVivoId) {
        const acessos =
        await tx.aulaAoVivoAcesso.findMany({
            where: {
            aulaAoVivoId: args.aulaAoVivoId,
            },

            select: {
            id: true,
            usuarioId: true,
            status: true,
            origem: true,
            valorPago: true,
            },
        });

        // Nunca revogar um acesso potencialmente
        // financeiro pelo fluxo gratuito.
        if (
        acessos.some(
            acesso =>
            acesso.origem !== "GRATUITO" ||
            Number(acesso.valorPago ?? 0) !== 0
        )
        ) {
        throw new Error(
            "RECURSO_COM_HISTORICO_FINANCEIRO"
        );
        }

        for (const acesso of acessos) {
        if (acesso.status === "ATIVO") {
            participantes.add(
            acesso.usuarioId
            );
        }
        }

        await tx.aulaAoVivoAcesso.updateMany({
        where: {
            aulaAoVivoId: args.aulaAoVivoId,
            status: "ATIVO",
        },

        data: {
            status: "REVOGADO",
        },
        });
    }

    if (args.eventoId) {
        const inscricoes =
        await tx.inscricaoEvento.findMany({
            where: {
            eventoId: args.eventoId,

            status: {
                not: "CANCELADA",
            },
            },

            select: {
            usuarioId: true,
            status: true,
            },
        });

        if (
        inscricoes.some(
            inscricao =>
            inscricao.status === "PRESENCA_OK" ||
            inscricao.status === "FALTOU"
        )
        ) {
        throw new Error(
            "EVENTO_COM_PRESENCA_REGISTRADA"
        );
        }

        for (const inscricao of inscricoes) {
        participantes.add(
            inscricao.usuarioId
        );
        }

        await tx.inscricaoEvento.updateMany({
        where: {
            eventoId: args.eventoId,

            status: {
            not: "CANCELADA",
            },
        },

        data: {
            status: "CANCELADA",
        },
        });
    }

    return {
        obrigacoesCriadas: 0,
        pagamentosAprovados: 0,
        totalParticipantes:
        participantes.size,
        compradoresIdentificados: 0,
        exigeEstorno: false,
    };
    }

  if (args.eventoId) {
    const inscricoes =
      await tx.inscricaoEvento.count({
        where: {
          eventoId: args.eventoId,
          status: {
            not: "CANCELADA",
          },
        },
      });

    if (inscricoes > 0) {
      throw new Error(
        "EVENTO_COM_INSCRICOES"
      );
    }
  }

  if (args.aulaAoVivoId) {
    const acessos =
      await tx.aulaAoVivoAcesso.count({
        where: {
          aulaAoVivoId:
            args.aulaAoVivoId,
        },
      });

    if (acessos > 0) {
      throw new Error(
        "LIVE_COM_ACESSOS"
      );
    }
  }

  return {
    obrigacoesCriadas: 0,
    pagamentosAprovados: 0,
    totalParticipantes: 0,
    compradoresIdentificados: 0,
    exigeEstorno: false,
  };
}

const ERROS_CANCELAMENTO_FINANCEIRO =
  new Set([
    "RECURSO_COM_HISTORICO_FINANCEIRO",
    "EVENTO_COM_INSCRICOES",
    "LIVE_COM_ACESSOS",
    "BILLING_CANCELAMENTO_RECURSO_INVALIDO",
    "BILLING_CANCELAMENTO_CONCORRENTE",
    "BILLING_CANCELAMENTO_LIVE_VINCULADA_REQUER_ANALISE",
    "BILLING_CANCELAMENTO_MULTIPLOS_BENEFICIOS",
    "BILLING_CANCELAMENTO_ACESSO_SEM_PAGAMENTO",
    "BILLING_CANCELAMENTO_INSCRICAO_INCONSISTENTE",
    "BILLING_CANCELAMENTO_PARTICIPANTES_NAO_IDENTIFICADOS",
    "EVENTO_COM_PRESENCA_REGISTRADA",
  ]);

export function erroCancelamentoFinanceiro(
  erro: unknown,
): string | null {
  if (
    erro instanceof Error &&
    ERROS_CANCELAMENTO_FINANCEIRO.has(
      erro.message
    )
  ) {
    return erro.message;
  }

  return null;
}