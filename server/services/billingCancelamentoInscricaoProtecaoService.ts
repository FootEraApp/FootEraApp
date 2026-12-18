import type { Prisma } from "@prisma/client";

export async function
buscarCancelamentoIndividualAtivoTx(
  tx: Prisma.TransactionClient,

  pagamentoId: string,
) {
  return tx.billingCancelamentoInscricao.findFirst({
    where: {
      pagamentoId,

      status: {
        notIn: [
          "CONCLUIDO",
          "RECUSADO",
        ],
      },
    },

    select: {
      id: true,
      pagamentoId: true,
      status: true,
    },
  });
}

export async function
exigirAusenciaCancelamentoIndividualTx(
  tx: Prisma.TransactionClient,

  pagamentoId: string,
): Promise<void> {
  const solicitacao =
    await buscarCancelamentoIndividualAtivoTx(
      tx,
      pagamentoId
    );

  if (solicitacao) {
    throw Object.assign(
      new Error(
        "Existe uma solicitação individual de cancelamento em análise."
      ),

      {
        code:
          "BILLING_CANCELAMENTO_INDIVIDUAL_ATIVO",

        statusCode: 409,

        pagamentoId,

        solicitacaoId:
          solicitacao.id,
      }
    );
  }
}

export async function exigirAusenciaVendaCreatorCompensacaoTx(
  tx: Prisma.TransactionClient,
  pagamentoId: string,
): Promise<void> {
  const quantidade = await tx.creatorVenda.count({
    where: {
      pagamentoId,
    },
  });

  if (quantidade > 0) {
    throw Object.assign(
      new Error(
        "BILLING_COMPENSACAO_CREATOR_VENDA_REQUER_ANALISE"
      ),
      {
        code:
          "BILLING_COMPENSACAO_CREATOR_VENDA_REQUER_ANALISE",

        statusCode: 409,

        pagamentoId,
      }
    );
  }
}