import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";

import {
  identificarRecursoPendencia,
  type DadosRecursoPendencia,
} from "./billingRecursoPendenciaService.js";

type RegistrarPendenciaArgs =
  DadosRecursoPendencia & {
    pagamentoId: string;
  };

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registrarPendenciaRecursoTx(
  tx: Prisma.TransactionClient,
  args: RegistrarPendenciaArgs,
) {
  const pagamentoId = String(
    args.pagamentoId ?? ""
  ).trim();

  const recurso =
    identificarRecursoPendencia(args);

  if (
    !UUID.test(pagamentoId) ||
    !recurso
  ) {
    throw new Error(
      "BILLING_PENDING_RESOURCE_INVALID"
    );
  }

  const linhas = await tx.$queryRaw<
    Array<{ id: string }>
  >`
    SELECT "id"
    FROM "Pagamento"
    WHERE "id" = ${pagamentoId}
    FOR UPDATE
  `;

  if (linhas.length !== 1) {
    throw new Error(
      "BILLING_PENDING_PAYMENT_NOT_FOUND"
    );
  }

  const pagamento =
    await tx.pagamento.findUnique({
      where: {
        id: pagamentoId,
      },
      select: {
        id: true,
        plano: true,
        status: true,
        provider: true,
        providerRef: true,
        valor: true,
        moeda: true,
        reembolsadoEm: true,
      },
    });

  if (
    !pagamento ||
    pagamento.plano !== recurso.plano ||
    pagamento.provider !== "MERCADOPAGO" ||
    pagamento.status !== "PENDENTE" ||
    pagamento.reembolsadoEm !== null ||
    pagamento.moeda !== "BRL" ||
    !pagamento.providerRef ||
    !/^\d+$/.test(pagamento.providerRef) ||
    !pagamento.valor.isFinite() ||
    pagamento.valor.lessThanOrEqualTo(0) ||
    !pagamento.valor.mul(100).isInteger()
  ) {
    throw new Error(
      "BILLING_EVENT_PENDING_RECONCILIATION_INVALID_PAYMENT"
    );
  }

  const existente =
    await tx.billingPendenciaEvento.findUnique({
      where: {
        pagamentoId,
      },
    });

  if (existente) {
    if (
      existente.eventoId !== args.eventoId ||
      existente.aulaAoVivoId !== args.aulaAoVivoId ||
      existente.motivo !== recurso.motivo ||
      existente.providerRef !== pagamento.providerRef ||
      !existente.valor.equals(pagamento.valor) ||
      existente.moeda !== pagamento.moeda
    ) {
      throw new Error(
        "BILLING_EVENT_PENDING_RECONCILIATION_CONFLICT"
      );
    }

    const cancelamentoExistente =
      await tx.billingCancelamentoRecurso.findUnique({
        where: {
          pagamentoId,
        },

        select: {
          id: true,
        },
      });

    if (cancelamentoExistente) {
      throw new Error(
        "BILLING_ESTORNO_FLUXOS_CONFLITANTES"
      );
    }

    return existente;
  }

  const compensacao =
    await tx.billingCompensacaoEvento.findUnique({
      where: {
        pagamentoId,
      },
      select: {
        id: true,
      },
    });

  if (compensacao) {
    throw new Error(
      "BILLING_PENDING_COMPENSATION_ALREADY_EXISTS"
    );
  }

  const cancelamento =
    await tx.billingCancelamentoRecurso.findUnique({
      where: {
        pagamentoId,
      },

      select: {
        id: true,
      },
    });

  if (cancelamento) {
    throw new Error(
      "BILLING_ESTORNO_FLUXOS_CONFLITANTES"
    );
  }

  const beneficios =
    await tx.pagamentoBeneficio.count({
      where: {
        pagamentoId,
      },
    });

  if (beneficios !== 0) {
    throw new Error(
      "BILLING_PENDING_PAYMENT_HAS_BENEFITS"
    );
  }

  const pendencia =
    await tx.billingPendenciaEvento.create({
      data: {
        pagamentoId,
        eventoId: args.eventoId,
        aulaAoVivoId: args.aulaAoVivoId,
        motivo: recurso.motivo,
        status: "PENDENTE_ANALISE",
        providerRef: pagamento.providerRef,
        valor: pagamento.valor,
        moeda: pagamento.moeda,
      },
    });

  await tx.auditLog.create({
    data: {
      acao:
        recurso.motivo ===
        "BILLING_EVENT_CAPACITY_EXCEEDED"
          ? "BILLING_EVENT_CAPACITY_RECONCILIATION"
          : "BILLING_RESOURCE_FINANCIAL_RECONCILIATION",

      entidade: "Pagamento",
      entidadeId: pagamentoId,

      descricao:
        "Pagamento externo aprovado sem concessão do acesso. Requer análise financeira.",

      meta: {
        pendenciaId: pendencia.id,

        recursoTipo: recurso.tipo,
        recursoId: recurso.id,

        eventoId: args.eventoId,
        aulaAoVivoId: args.aulaAoVivoId,

        provider: pagamento.provider,
        providerRef: pagamento.providerRef,

        statusLocal: pagamento.status,
        motivo: recurso.motivo,

        valor: pagamento.valor.toString(),
        moeda: pagamento.moeda,
      },
    },
  });

  return pendencia;
}

export async function registrarPendenciaRecurso(
  args: RegistrarPendenciaArgs,
) {
  return prisma.$transaction(
    async (tx) =>
      registrarPendenciaRecursoTx(tx, args),
    {
      maxWait: 10000,
      timeout: 15000,
    },
  );
}

// Compatibilidade com o fluxo anterior.
export async function registrarPendenciaEventoExcedente(
  args: {
    pagamentoId: string;
    eventoId: string;
  },
) {
  return registrarPendenciaRecurso({
    pagamentoId: args.pagamentoId,
    eventoId: args.eventoId,
    aulaAoVivoId: null,
    motivo: "BILLING_EVENT_CAPACITY_EXCEEDED",
  });
}