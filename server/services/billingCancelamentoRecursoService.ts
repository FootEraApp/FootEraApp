import { Prisma } from "@prisma/client";
import { validarLiveVinculadaCancelamentoTx } from "./billingCancelamentoLiveVinculadaService.js";
import {
  consultarHistoricoFinanceiroRecurso,
} from "./eventoProtecaoFinanceiraService.js";
import {
  exigirAusenciaCancelamentoIndividualTx,
} from "./billingCancelamentoInscricaoProtecaoService.js";
import {
  buscarVendaCreatorCancelamentoColetivoQaTx,
} from "./billingCancelamentoInscricaoCreatorQaService.js";

type ArgsCancelamento = {
  eventoId?: string | null;
  aulaAoVivoId?: string | null;
  canceladoPorUsuarioId: string;
};

export async function registrarCancelamentosFinanceirosTx(
  tx: Prisma.TransactionClient,
  args: ArgsCancelamento,
) {
  const eventoId = args.eventoId ?? null;
  const aulaAoVivoId = args.aulaAoVivoId ?? null;

  const planos: string[] = [];

  if (eventoId) {
    planos.push(`EVENTO:${eventoId}`);
  }

  if (aulaAoVivoId) {
    planos.push(`AULA_AO_VIVO:${aulaAoVivoId}`);
  }

  if (
    planos.length === 0 ||
    !args.canceladoPorUsuarioId
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_RECURSO_INVALIDO"
    );
  }

  if (eventoId) {
    const evento =
      await tx.evento.findUnique({
        where: {
          id: eventoId,
        },

        select: {
          id: true,
          aulaAoVivoId: true,
        },
      });

    if (
      !evento ||
      evento.aulaAoVivoId !== aulaAoVivoId
    ) {
      throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_INVALIDO"
      );
    }
  }

  if (aulaAoVivoId) {
    const aula =
      await tx.aulaAoVivo.findUnique({
        where: {
          id: aulaAoVivoId,
        },

        select: {
          id: true,
        },
      });

    if (!aula) {
      throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_INVALIDO"
      );
    }

    const eventoVinculado =
      await tx.evento.findUnique({
        where: {
          aulaAoVivoId,
        },

        select: {
          id: true,
        },
      });

    if (
      (eventoVinculado?.id ?? null) !==
      eventoId
    ) {
      throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_INVALIDO"
      );
    }
  }

  const historico =
    await consultarHistoricoFinanceiroRecurso(
      tx,
      args,
    );

  if (
    historico.possuiHistoricoIndeterminado ||
    historico.bundlesRelacionados > 0 ||
    historico.pendencias > 0 ||
    historico.pagamentosRelacionados.some(
        pagamento =>
        !planos.includes(pagamento.plano)
    )
    ) {
    throw new Error(
        "RECURSO_COM_HISTORICO_FINANCEIRO"
    );
    }

  try {
    await tx.$queryRaw`
        SELECT "id"
        FROM "Pagamento"
        WHERE "plano" IN (
        ${Prisma.join(planos)}
        )
        ORDER BY "id"
        FOR UPDATE NOWAIT
    `;
    } catch (erro) {
    if (
        erro instanceof
        Prisma.PrismaClientKnownRequestError &&
        erro.code === "P2010" &&
        String(erro.meta?.code ?? "") === "55P03"
    ) {
        throw new Error(
        "BILLING_CANCELAMENTO_CONCORRENTE"
        );
    }

    throw erro;
    }

  const pagamentos =
    await tx.pagamento.findMany({
      where: {
        plano: {
          in: planos,
        },

        status: {
          in: [
            "PENDENTE",
            "APROVADO",
          ],
        },
      },

      include: {
        beneficios: true,
        pendenciaEvento: true,
        compensacaoEvento: true,
        cancelamentoRecurso: true,
        autorizacaoEstorno: true,
      },

      orderBy: {
        id: "asc",
      },
    });

  if (
    pagamentos.some(
      pg => pg.status === "PENDENTE"
    )
  ) {
    throw new Error(
      "RECURSO_COM_HISTORICO_FINANCEIRO"
    );
  }

  if (
    eventoId &&
    aulaAoVivoId &&
    historico.pagamentosRelacionados.some(
      pg => pg.plano === `EVENTO:${eventoId}`
    )
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_LIVE_VINCULADA_REQUER_ANALISE"
    );
  }

  const beneficiosAtivos =
    await tx.pagamentoBeneficio.findMany({
        where: {
        OR: [
            ...(eventoId
            ? [
                {
                    tipo: "EVENTO" as const,
                    recursoId: eventoId,
                },
                ]
            : []),

            ...(aulaAoVivoId
            ? [
                {
                    tipo: "AULA_AO_VIVO" as const,
                    recursoId: aulaAoVivoId,
                },
                ]
            : []),
        ],

        revogadoEm: null,
        },

        select: {
        id: true,
        pagamentoId: true,
        usuarioId: true,
        },
    });

    const pagamentosIdentificados =
    new Set(
        pagamentos.map(pg => pg.id)
    );

    if (
    beneficiosAtivos.some(
        beneficio =>
        !pagamentosIdentificados.has(
            beneficio.pagamentoId
        )
    )
    ) {
    throw new Error(
        "RECURSO_COM_HISTORICO_FINANCEIRO"
    );
    }

  const comprasPorUsuario =
    new Set<string>();

  for (const pg of pagamentos) {
    const chave =
      `${pg.usuarioId}:${pg.plano}`;

    if (comprasPorUsuario.has(chave)) {
      throw new Error(
        "BILLING_CANCELAMENTO_MULTIPLOS_BENEFICIOS"
      );
    }

    comprasPorUsuario.add(chave);
  }

  let obrigacoesCriadas = 0;

  for (const pg of pagamentos) {
    await exigirAusenciaCancelamentoIndividualTx(
      tx,
      pg.id
    );

    const vendaCreator =
      await buscarVendaCreatorCancelamentoColetivoQaTx(
        tx,
        pg,
        "CONFIRMADA"
      );

    if (vendaCreator === undefined) {
      throw new Error(
        "RECURSO_COM_HISTORICO_FINANCEIRO"
      );
    }

    const live =
      pg.plano.startsWith(
        "AULA_AO_VIVO:"
      );

    const recursoId =
      live ? aulaAoVivoId : eventoId;

    if (
      !recursoId ||
      pg.status !== "APROVADO" ||
      pg.provider !== "MERCADOPAGO" ||
      !pg.providerRef ||
      !/^\d+$/.test(pg.providerRef) ||
      pg.moeda !== "BRL" ||
      pg.reembolsadoEm !== null ||
      pg.canceladoEm !== null ||
      !pg.pagoEm ||
      !pg.valor.isFinite() ||
      pg.valor.lessThanOrEqualTo(0) ||
      !pg.valor.mul(100).isInteger() ||
      pg.pendenciaEvento ||
      pg.compensacaoEvento ||
      pg.autorizacaoEstorno
    ) {
      throw new Error(
        "RECURSO_COM_HISTORICO_FINANCEIRO"
      );
    }

    const beneficio =
      pg.beneficios[0];

    if (
      pg.beneficios.length !== 1 ||
      !beneficio ||
      beneficio.usuarioId !== pg.usuarioId ||
      beneficio.itemKey !== pg.plano ||
      beneficio.recursoId !== recursoId ||
      beneficio.tipo !== (
        live ? "AULA_AO_VIVO" : "EVENTO"
      ) ||
      beneficio.revogadoEm !== null
    ) {
      throw new Error(
        "RECURSO_COM_HISTORICO_FINANCEIRO"
      );
    }

    if (live) {
      await validarLiveVinculadaCancelamentoTx(tx, recursoId, pg.usuarioId, "REGISTRO");
      const acesso =
        await tx.aulaAoVivoAcesso.findUnique({
          where: {
            aulaAoVivoId_usuarioId: {
              aulaAoVivoId: recursoId,
              usuarioId: pg.usuarioId,
            },
          },
        });

      if (
        !acesso ||
        acesso.status !== "ATIVO" ||
        acesso.origem !== "PAGAMENTO" ||
        !acesso.valorPago ||
        !acesso.valorPago.equals(pg.valor)
      ) {
        throw new Error(
          "BILLING_CANCELAMENTO_ACESSO_SEM_PAGAMENTO"
        );
      }
    } else {
      const inscricao =
        await tx.inscricaoEvento.findUnique({
          where: {
            eventoId_usuarioId: {
              eventoId: recursoId,
              usuarioId: pg.usuarioId,
            },
          },
        });

      if (
        !inscricao ||
        inscricao.status !== "CONFIRMADA" ||
        inscricao.convidadoPorId !== null
      ) {
        throw new Error(
          "BILLING_CANCELAMENTO_INSCRICAO_INCONSISTENTE"
        );
      }
    }

    if (pg.cancelamentoRecurso) {
      const existente =
        pg.cancelamentoRecurso;

      if (
        existente.usuarioId !== pg.usuarioId ||
        existente.pagamentoId !== pg.id ||
        existente.resolvidoEm !== null ||
        existente.status === "ESTORNO_CONFIRMADO" ||
        existente.motivo !== (
        live
            ? "BILLING_LIVE_CANCELLED"
            : "BILLING_EVENT_CANCELLED"
        ) ||
        existente.providerRef !== pg.providerRef ||
        existente.moeda !== pg.moeda ||
        !existente.valor.equals(pg.valor) ||
        existente.eventoId !== (
          live ? null : eventoId
        ) ||
        existente.aulaAoVivoId !== (
          live ? aulaAoVivoId : null
        )
      ) {
        throw new Error(
          "RECURSO_COM_HISTORICO_FINANCEIRO"
        );
      }

      continue;
    }

    const obrigacao =
      await tx.billingCancelamentoRecurso.create({
        data: {
          pagamentoId: pg.id,

          eventoId:
            live ? null : eventoId,

          aulaAoVivoId:
            live ? aulaAoVivoId : null,

          usuarioId: pg.usuarioId,

          canceladoPorUsuarioId:
            args.canceladoPorUsuarioId,

          motivo: live
            ? "BILLING_LIVE_CANCELLED"
            : "BILLING_EVENT_CANCELLED",

          status: "PENDENTE_ANALISE",

          providerRef: pg.providerRef,

          valor: pg.valor,

          moeda: pg.moeda,
        },
      });

    await tx.auditLog.create({
      data: {
        acao:
          "BILLING_CANCELAMENTO_RECURSO_REGISTRADO",

        entidade: "Pagamento",

        entidadeId: pg.id,

        descricao:
          "Obrigação financeira registrada por cancelamento de conteúdo.",

        meta: {
          cancelamentoId: obrigacao.id,

          canceladoPorUsuarioId:
            args.canceladoPorUsuarioId,

          usuarioId: pg.usuarioId,

          plano: pg.plano,

          valor: pg.valor.toString(),

          moeda: pg.moeda,
        },
      },
    });

    obrigacoesCriadas++;
  }

  return {
    obrigacoesCriadas,
    pagamentosAprovados:
        pagamentos.length,
    compradoresIds: [
        ...new Set(
        pagamentos.map(
            pg => pg.usuarioId
        )
        ),
    ],
    pagamentosIds:
        pagamentos.map(pg => pg.id),
    possuiHistorico:
        historico.possuiHistorico,
    };
}

export async function validarParticipantesCancelamentoTx(
  tx: Prisma.TransactionClient,
  args: {
    eventoId?: string | null;
    aulaAoVivoId?: string | null;
    compradoresIds: string[];
    pagamentosIds: string[];
    },
) {
  const compradores =
    new Set(args.compradoresIds);

  const beneficios =
    await tx.pagamentoBeneficio.findMany({
        where: {
        pagamentoId: {
            in: args.pagamentosIds,
        },

        revogadoEm: null,

        pagamento: {
            status: "APROVADO",
            reembolsadoEm: null,
            canceladoEm: null,
        },
        },

        select: {
        usuarioId: true,
        tipo: true,
        recursoId: true,
        },
    });

    const compradoresLive =
    new Set(
        beneficios
        .filter(
            beneficio =>
            beneficio.tipo === "AULA_AO_VIVO" &&
            beneficio.recursoId === args.aulaAoVivoId
        )
        .map(
            beneficio => beneficio.usuarioId
        )
    );

    const compradoresEvento =
    new Set(
        beneficios
        .filter(
            beneficio =>
            beneficio.tipo === "EVENTO" &&
            beneficio.recursoId === args.eventoId
        )
        .map(
            beneficio => beneficio.usuarioId
        )
    );

  const inscritos = args.eventoId
    ? await tx.inscricaoEvento.findMany({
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
      })
    : [];

  const acessos = args.aulaAoVivoId
    ? await tx.aulaAoVivoAcesso.findMany({
        where: {
          aulaAoVivoId:
            args.aulaAoVivoId,

          status: "ATIVO",
        },

        select: {
          usuarioId: true,
          origem: true,
        },
      })
    : [];

  const participantes =
    new Set<string>([
      ...inscritos.map(
        inscricao => inscricao.usuarioId
      ),

      ...acessos.map(
        acesso => acesso.usuarioId
      ),
    ]);

  const participantesSemCompra =
    [...participantes].filter(
      usuarioId =>
        !compradores.has(usuarioId)
    );

  const acessosPagosSemCompra =
    acessos.filter(
        acesso =>
        acesso.origem === "PAGAMENTO" &&
        !compradoresLive.has(acesso.usuarioId)
    );

  if (acessosPagosSemCompra.length > 0) {
    throw new Error(
      "BILLING_CANCELAMENTO_ACESSO_SEM_PAGAMENTO"
    );
  }

  const inscricoesSemBeneficio =
    inscritos.filter(
        inscricao =>
        !compradoresEvento.has(
            inscricao.usuarioId
        ) &&
        !compradoresLive.has(
            inscricao.usuarioId
        )
    );

  return {
    totalParticipantes:
      participantes.size,
    compradoresIdentificados:
      compradores.size,
    participantesSemCompra,
    inscricoesSemBeneficio:
        inscricoesSemBeneficio.map(
            inscricao => inscricao.usuarioId
        ),
    inscritos: inscritos.length,
    acessos: acessos.length,
  };
}

export async function prepararCancelamentoComCompradoresTx(
  tx: Prisma.TransactionClient,
  args: ArgsCancelamento,
) {
  const registro =
    await registrarCancelamentosFinanceirosTx(
      tx,
      args,
    );

  const participantes =
    await validarParticipantesCancelamentoTx(
      tx,
      {
        eventoId: args.eventoId,
        aulaAoVivoId: args.aulaAoVivoId,

        compradoresIds:
          registro.compradoresIds,

        pagamentosIds:
          registro.pagamentosIds,
      },
    );

  if (
    participantes.participantesSemCompra.length > 0 ||
    participantes.inscricoesSemBeneficio.length > 0
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_PARTICIPANTES_NAO_IDENTIFICADOS"
    );
  }

  return {
    obrigacoesCriadas:
      registro.obrigacoesCriadas,

    pagamentosAprovados:
      registro.pagamentosAprovados,

    totalParticipantes:
      participantes.totalParticipantes,

    compradoresIdentificados:
      participantes.compradoresIdentificados,

    exigeEstorno:
      registro.pagamentosAprovados > 0,
  };
}