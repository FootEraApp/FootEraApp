import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import {
  obterBaseCancelamentoEstornoTx,
} from "./billingCancelamentoRecursoElegibilidadeService.js";
import {
  validarExecutorEstorno,
  validarOperadoresCancelamentoTx,
} from "./billingEstornoAdministrativoService.js";

const OPCOES = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  maxWait: 10000,
  timeout: 15000,
} as const;

async function validarAmbienteQa(
  tx: Prisma.TransactionClient,
) {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.NODE_ENV !== "test" ||
    Boolean(process.env.MP_ACCESS_TOKEN) ||
    process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
    process.env.ENABLE_BILLING_SCHEDULER !== "false" ||
    process.env.ENABLE_MP_CONCILIACAO_SCHEDULER !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_REAL !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED !== "false" ||
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !== "false" ||
    process.env.ENABLE_ACCOUNT_PURGE !== "false" ||
    process.env.BILLING_CANCELAMENTO_REAL_HABILITADO === "true" ||
    process.env.BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO === "true" ||
    url.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "5433" ||
    url.pathname !== "/footera_billing_qa"
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_TENTATIVA_QA_DISABLED"
    );
  }

  const banco =
    await tx.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  if (
    banco[0]?.nome !== "footera_billing_qa"
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_TENTATIVA_BANCO_INVALIDO"
    );
  }
}

export async function adquirirTentativaCancelamentoQa(
  pagamentoId: string,
  executorId: string,
) {
  await validarExecutorEstorno(
    executorId
  );

  return prisma.$transaction(
    async tx => {
      await validarAmbienteQa(tx);

      const bloqueados =
        await tx.$queryRaw<
          Array<{ id: string }>
        >`
          SELECT "id"
          FROM "Pagamento"
          WHERE "id" = ${pagamentoId}
          FOR UPDATE
        `;

      if (bloqueados.length !== 1) {
        throw new Error(
          "BILLING_CANCELAMENTO_PAGAMENTO_AUSENTE"
        );
      }

      const pagamento =
        await tx.pagamento.findUniqueOrThrow({
          where: {
            id: pagamentoId,
          },

          select: {
            meta: true,
          },
        });

      if (
        !pagamento.meta ||
        typeof pagamento.meta !== "object" ||
        Array.isArray(pagamento.meta) ||
        pagamento.meta.testeCancelamentoGrupo2 !== true
      ) {
        throw new Error(
          "BILLING_CANCELAMENTO_PAGAMENTO_NAO_SIMULADO"
        );
      }

      const obrigacao =
        await tx.billingCancelamentoRecurso.findUniqueOrThrow({
          where: {
            pagamentoId,
          },

          include: {
            tentativa: true,
          },
        });

      if (obrigacao.tentativa) {
        throw new Error(
          "BILLING_CANCELAMENTO_TENTATIVA_EXISTENTE"
        );
      }

      const base =
        await obterBaseCancelamentoEstornoTx(
          tx,
          pagamentoId,
        );

      const autorizacao =
        await tx.billingAutorizacaoEstorno.findUnique({
          where: {
            pagamentoId,
          },
        });

      const agora = new Date();

      if (
        !autorizacao ||
        autorizacao.status !== "APROVADA" ||
        autorizacao.pagamentoId !== pagamentoId ||
        !autorizacao.aprovadoEm ||
        !autorizacao.aprovadorId ||
        autorizacao.solicitanteId ===
          autorizacao.aprovadorId ||
        !autorizacao.expiraEm ||
        autorizacao.expiraEm <= agora ||
        autorizacao.consumidoEm !== null ||
        autorizacao.revogadoEm !== null ||
        autorizacao.providerRef !== base.providerRef ||
        autorizacao.moeda !== base.moeda ||
        !autorizacao.valor.equals(base.valor)
      ) {
        throw new Error(
          "BILLING_CANCELAMENTO_AUTORIZACAO_INVALIDA"
        );
      }

      const limiteRaw =
        process.env.BILLING_REFUND_MAX_CENTAVOS ?? "";

      const limite = Number(limiteRaw);

      const centavos =
        base.valor.mul(100).toNumber();

      if (
        !/^\d+$/.test(limiteRaw) ||
        !Number.isSafeInteger(limite) ||
        limite <= 0 ||
        !Number.isSafeInteger(centavos) ||
        centavos <= 0 ||
        centavos > limite
      ) {
        throw new Error(
          "BILLING_CANCELAMENTO_LIMITE_EXCEDIDO"
        );
      }

      await validarOperadoresCancelamentoTx(
        tx,
        {
            solicitanteId:
            autorizacao.solicitanteId,

            aprovadorId:
            autorizacao.aprovadorId,

            executorId,
        },
      );

      const agoraConsumo = new Date();

      if (
        !autorizacao.expiraEm ||
        autorizacao.expiraEm <= agoraConsumo
      ) {
        throw new Error(
            "BILLING_CANCELAMENTO_AUTORIZACAO_INVALIDA"
        );
      }

      const consumida =
        await tx.billingAutorizacaoEstorno.updateMany({
          where: {
            id: autorizacao.id,
            status: "APROVADA",
            consumidoEm: null,
            revogadoEm: null,
            expiraEm: {
             gt: agoraConsumo,
            },
          },
          data: {
            status: "CONSUMIDA",
            consumidoEm: agoraConsumo,
          },
        });

      if (consumida.count !== 1) {
        throw new Error(
          "BILLING_CANCELAMENTO_AUTORIZACAO_CONFLITO"
        );
      }

      const tentativa =
        await tx.billingCancelamentoRecursoTentativa.create({
          data: {
            cancelamentoId:
              obrigacao.id,

            autorizacaoId:
              autorizacao.id,

            executorId,

            ambiente: "QA",

            status:
              "INTENCAO_REGISTRADA",

            chaveIdempotencia:
              `footera-cancelamento-refund-${pagamentoId}`,

            providerRef:
              base.providerRef,

            valor:
              base.valor,

            moeda:
              base.moeda,

            operacaoExternaExecutada:
              false,
          },
        });

      const alterada =
        await tx.billingCancelamentoRecurso.updateMany({
          where: {
            id: obrigacao.id,

            status: "PENDENTE_ANALISE",

            resolvidoEm: null,
          },

          data: {
            status: "AGUARDANDO_ESTORNO",
          },
        });

      if (alterada.count !== 1) {
        throw new Error(
          "BILLING_CANCELAMENTO_OBRIGACAO_CONFLITO"
        );
      }

      await tx.auditLog.create({
        data: {
          acao:
            "BILLING_CANCELAMENTO_TENTATIVA_QA_ADQUIRIDA",

          entidade:
            "Pagamento",

          entidadeId:
            pagamentoId,

          descricao:
            "Intenção simulada de estorno registrada em QA.",

          meta: {
            tentativaId:
              tentativa.id,

            autorizacaoId:
              autorizacao.id,

            cancelamentoId:
              obrigacao.id,

            executorId,

            ambiente: "QA",

            operacaoExternaExecutada:
              false,
          },
        },
      });

      return {
        tentativaId:
          tentativa.id,

        pagamentoId,

        status:
          tentativa.status,

        chaveIdempotencia:
          tentativa.chaveIdempotencia,

        operacaoExternaExecutada:
          false,
      };
    },

    OPCOES,
  );
}

export async function simularResultadoDesconhecidoCancelamentoQa(
  pagamentoId: string,
  executorId: string,
) {
  await validarExecutorEstorno(
    executorId
  );

  return prisma.$transaction(
    async tx => {
      await validarAmbienteQa(tx);

      await tx.$queryRaw`
        SELECT "id"
        FROM "Pagamento"
        WHERE "id" = ${pagamentoId}
        FOR UPDATE
      `;

      const obrigacao =
        await tx.billingCancelamentoRecurso.findUniqueOrThrow({
          where: {
            pagamentoId,
          },

          include: {
            tentativa: true,

            pagamento: {
              include: {
                autorizacaoEstorno: true,
              },
            },
          },
        });

      const tentativa =
        obrigacao.tentativa;

      const autorizacao =
        obrigacao.pagamento.autorizacaoEstorno;

      const meta =
        obrigacao.pagamento.meta;

      if (
        !meta ||
        typeof meta !== "object" ||
        Array.isArray(meta) ||
        meta.testeCancelamentoGrupo2 !== true ||
        !tentativa ||
        tentativa.ambiente !== "QA" ||
        tentativa.executorId !== executorId ||
        tentativa.operacaoExternaExecutada ||
        tentativa.postAutorizacaoConsumidaEm !== null ||
        tentativa.estornoProviderRef !== null ||
        obrigacao.status !== "AGUARDANDO_ESTORNO" ||
        obrigacao.resolvidoEm !== null ||
        obrigacao.pagamento.status !== "APROVADO" ||
        !autorizacao ||
        autorizacao.id !== tentativa.autorizacaoId ||
        autorizacao.status !== "CONSUMIDA" ||
        !autorizacao.consumidoEm
      ) {
        throw new Error(
          "BILLING_CANCELAMENTO_TENTATIVA_INVALIDA"
        );
      }

      if (
        tentativa.status === "RESULTADO_DESCONHECIDO"
      ) {
        return {
          idempotente: true,

          podeReenviar:
            false,

          exigeConciliacao:
            true,
        };
      }

      if (
        tentativa.status !== "INTENCAO_REGISTRADA"
      ) {
        throw new Error(
          "BILLING_CANCELAMENTO_TENTATIVA_ESTADO_INVALIDO"
        );
      }

      const alterada =
        await tx.billingCancelamentoRecursoTentativa.updateMany({
          where: {
            id: tentativa.id,

            ambiente: "QA",

            status: "INTENCAO_REGISTRADA",
          },

          data: {
            status:
              "RESULTADO_DESCONHECIDO",

            observacao:
              "QA: resultado desconhecido simulado; reenvio bloqueado.",
          },
        });

      if (alterada.count !== 1) {
        throw new Error(
          "BILLING_CANCELAMENTO_TENTATIVA_CONFLITO"
        );
      }

      await tx.auditLog.create({
        data: {
          acao:
            "BILLING_CANCELAMENTO_RESULTADO_DESCONHECIDO_QA",
          entidade:
            "Pagamento",
          entidadeId:
            pagamentoId,
          descricao:
            "Resultado desconhecido simulado sem operação externa.",
          meta: {
            tentativaId:
              tentativa.id,
            podeReenviar:
              false,
            operacaoExternaExecutada:
              false,
          },
        },
      });

      return {
        idempotente: false,
        podeReenviar:
          false,
        exigeConciliacao:
          true,
      };
    },
    OPCOES,
  );
}