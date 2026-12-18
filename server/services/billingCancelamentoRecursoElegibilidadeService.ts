import { Prisma } from "@prisma/client";
import { validarLiveVinculadaCancelamentoTx } from "./billingCancelamentoLiveVinculadaService.js";
import {
  buscarVendaCreatorCancelamentoColetivoTx,
} from "./billingCancelamentoInscricaoCreatorQaService.js";

export async function obterBaseCancelamentoEstornoTx(
  tx: Prisma.TransactionClient,
  pagamentoId: string,
  fase: "AUTORIZACAO" | "CONCILIACAO" = "AUTORIZACAO",
) {
  const obrigacao =
    await tx.billingCancelamentoRecurso.findUnique({
      where: {
        pagamentoId,
      },

      include: {
        tentativa: true,
        pagamento: {
          include: {
            beneficios: true,
            pendenciaEvento: true,
            compensacaoEvento: true,
          },
        },
      },
    });

  if (!obrigacao) {
    throw new Error(
      "BILLING_CANCELAMENTO_NAO_ENCONTRADO"
    );
  }

  const pg = obrigacao.pagamento;

  const live =
    obrigacao.aulaAoVivoId !== null;

  const recursoId = live
    ? obrigacao.aulaAoVivoId
    : obrigacao.eventoId;

  const tipo = live
    ? "AULA_AO_VIVO"
    : "EVENTO";

  const plano =
    `${tipo}:${recursoId}`;

  const beneficio =
    pg.beneficios[0];

  if (
    !recursoId ||
    (
      obrigacao.eventoId !== null &&
      obrigacao.aulaAoVivoId !== null
    ) ||
    (
    fase === "AUTORIZACAO"
        ? (
            obrigacao.status !== "PENDENTE_ANALISE" ||
            obrigacao.tentativa !== null
        )
        : (
            obrigacao.status !== "AGUARDANDO_ESTORNO" ||
            obrigacao.tentativa === null ||
            obrigacao.tentativa.confirmadoEm !== null ||
            ![
            "INTENCAO_REGISTRADA",
            "RESULTADO_DESCONHECIDO",
            "CONFIRMACAO_EXTERNA_PENDENTE",
            "REVISAO_MANUAL",
            ].includes(
            obrigacao.tentativa.status
            )
        )
    ) ||
    obrigacao.resolvidoEm !== null ||
    obrigacao.pagamentoId !== pagamentoId ||
    pg.id !== pagamentoId ||
    pg.usuarioId !== obrigacao.usuarioId ||
    pg.plano !== plano ||
    obrigacao.motivo !== (
      live
        ? "BILLING_LIVE_CANCELLED"
        : "BILLING_EVENT_CANCELLED"
    ) ||
    pg.status !== "APROVADO" ||
    pg.provider !== "MERCADOPAGO" ||
    !pg.providerRef ||
    !/^\d+$/.test(pg.providerRef) ||
    pg.providerRef !== obrigacao.providerRef ||
    pg.moeda !== "BRL" ||
    obrigacao.moeda !== "BRL" ||
    !pg.valor.equals(obrigacao.valor) ||
    !pg.valor.isFinite() ||
    pg.valor.lessThanOrEqualTo(0) ||
    !pg.valor.mul(100).isInteger() ||
    pg.reembolsadoEm !== null ||
    pg.canceladoEm !== null ||
    !pg.pagoEm ||
    pg.pendenciaEvento ||
    pg.compensacaoEvento ||
    pg.beneficios.length !== 1 ||
    !beneficio ||
    beneficio.usuarioId !== pg.usuarioId ||
    beneficio.tipo !== tipo ||
    beneficio.recursoId !== recursoId ||
    beneficio.itemKey !== plano ||
    beneficio.revogadoEm !== null
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_NAO_ELEGIVEL"
    );
  }

  if (live) {
    await validarLiveVinculadaCancelamentoTx(tx, recursoId, pg.usuarioId, "PENDENTE");

    await tx.$queryRaw`
      SELECT "id"
      FROM "AulaAoVivo"
      WHERE "id" = ${recursoId}
      FOR UPDATE NOWAIT
    `;

    const aula =
      await tx.aulaAoVivo.findUnique({
        where: {
          id: recursoId,
        },

        select: {
          status: true,
          iniciouEm: true,
          arquivadoEm: true,
        },
      });

    if (
      !aula ||
      aula.status !== "CANCELADA" ||
      aula.iniciouEm !== null ||
      aula.arquivadoEm !== null
    ) {
      throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_ESTADO_INVALIDO"
      );
    }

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
        "BILLING_CANCELAMENTO_ACESSO_INCONSISTENTE"
      );
    }
  } else {
    await tx.$queryRaw`
      SELECT "id"
      FROM "Evento"
      WHERE "id" = ${recursoId}
      FOR UPDATE NOWAIT
    `;

    const evento =
      await tx.evento.findUnique({
        where: {
          id: recursoId,
        },

        select: {
          status: true,
          aulaAoVivoId: true,
          arquivadoEm: true,
        },
      });

    if (
      !evento ||
      evento.status !== "CANCELADO" ||
      evento.aulaAoVivoId !== null ||
      evento.arquivadoEm !== null
    ) {
      throw new Error(
        "BILLING_CANCELAMENTO_RECURSO_ESTADO_INVALIDO"
      );
    }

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

  const outroBeneficio =
    await tx.pagamentoBeneficio.findFirst({
      where: {
        id: {
          not: beneficio.id,
        },

        usuarioId: pg.usuarioId,
        recursoId,
        tipo,
        revogadoEm: null,
      },

      select: {
        id: true,
      },
    });

  if (outroBeneficio) {
    throw new Error(
      "BILLING_CANCELAMENTO_OUTRO_BENEFICIO_EXISTENTE"
    );
  }

  const vendaCreator =
    await buscarVendaCreatorCancelamentoColetivoTx(
      tx,
      pg,
      "CONFIRMADA"
    );

  if (vendaCreator === undefined) {
    throw new Error(
      "BILLING_CANCELAMENTO_CREATOR_VENDA_EXISTENTE"
    );
  }

  return {
    id: obrigacao.id,
    pagamentoId,
    usuarioId: pg.usuarioId,
    eventoId: obrigacao.eventoId,
    aulaAoVivoId: obrigacao.aulaAoVivoId,
    beneficioId: beneficio.id,
    providerRef: obrigacao.providerRef,
    valor: obrigacao.valor,
    moeda: obrigacao.moeda,
    motivo: obrigacao.motivo,
  };
}