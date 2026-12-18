import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import {
  identificarRecursoCompensavel,
  consultarImpedimentosCompensacao,
} from "./billingCompensacaoRecursoService.js";
import {
  exigirAusenciaVendaCreatorCompensacaoTx,
} from "./billingCancelamentoInscricaoProtecaoService.js";

export async function prepararCompensacaoEvento(
  pagamentoId: string
) {
  const id = String(pagamentoId || "").trim();

  if (!id) {
    throw new Error(
      "BILLING_COMPENSACAO_PAGAMENTO_ID_REQUIRED"
    );
  }

  return prisma.$transaction(
    async (tx) => {
      // Serializar tentativas de preparação
      // do mesmo pagamento.
      const linhas = await tx.$queryRaw<
        Array<{ id: string }>
      >`
        SELECT "id"
        FROM "Pagamento"
        WHERE "id" = ${id}
        FOR UPDATE
      `;

      if (linhas.length !== 1) {
        throw new Error(
          "BILLING_COMPENSACAO_PAGAMENTO_NOT_FOUND"
        );
      }

      await exigirAusenciaVendaCreatorCompensacaoTx(
        tx,
        id
      );

      const existente =
        await tx.billingCompensacaoEvento.findUnique({
          where: {
            pagamentoId: id,
          },
        });

      if (existente) {
        return {
          compensacao: existente,
          criadaAgora: false,
        };
      }

      const pendencia =
        await tx.billingPendenciaEvento.findUnique({
          where: {
            pagamentoId: id,
          },
          include: {
            pagamento: true,
          },
        });

      if (!pendencia) {
        throw new Error(
          "BILLING_COMPENSACAO_PENDENCIA_NOT_FOUND"
        );
      }

      const pg = pendencia.pagamento;

      const recurso =
        identificarRecursoCompensavel(
          pendencia,
          pg.plano,
        );

      if (
        !recurso ||
        ![
          "PENDENTE_ANALISE",
          "EM_ANALISE",
        ].includes(pendencia.status) ||
        pendencia.resolvidoEm !== null ||
        pg.status !== "PENDENTE" ||
        pg.reembolsadoEm !== null ||
        pg.provider !== "MERCADOPAGO" ||
        pg.moeda !== "BRL" ||
        pendencia.moeda !== "BRL" ||
        pg.providerRef !== pendencia.providerRef ||
        !/^\d+$/.test(pendencia.providerRef) ||
        !pg.valor.equals(pendencia.valor) ||
        !pg.valor.isFinite() ||
        pg.valor.lessThanOrEqualTo(
          new Prisma.Decimal(0)
        ) ||
        !pg.valor.mul(100).isInteger()
      ) {
        throw new Error(
          "BILLING_COMPENSACAO_INVALID_PAYMENT"
        );
      }

      const acessos =
        await consultarImpedimentosCompensacao(
          tx,
          {
            pagamentoId: id,
            usuarioId: pg.usuarioId,
            recurso,
          },
        );

      if (acessos.possuiBeneficio) {
        throw new Error(
          "BILLING_COMPENSACAO_HAS_BENEFITS"
        );
      }

      if (acessos.possuiAcesso) {
        throw new Error(
          "BILLING_COMPENSACAO_HAS_REGISTRATION"
        );
      }

      const chaveIdempotencia =
        `footera-evento-refund-${id}`;

      const compensacao =
        await tx.billingCompensacaoEvento.create({
          data: {
            pagamentoId: id,
            pendenciaId: pendencia.id,
            chaveIdempotencia,
            status: "PREPARADA",
            valor: pg.valor,
            moeda: pg.moeda,
            providerRef: pendencia.providerRef,
          },
        });

      return {
        compensacao,
        criadaAgora: true,
      };
    },
    {
      maxWait: 10000,
      timeout: 15000,
    }
  );
}