import type { Prisma } from "@prisma/client";

import {
  validarBancoReal,
} from "./billingCancelamentoRecursoAmbienteService.js";

export async function exigirAmbienteRegistroInscricaoRealTx(
  tx: Prisma.TransactionClient
): Promise<void> {
  if (
    process.env.NODE_ENV !== "production" ||

    process.env.BILLING_CANCELAMENTO_INSCRICAO_REGISTRO_REAL
      !== "true" ||

    process.env.BILLING_CANCELAMENTO_INSCRICAO_QA
      === "true" ||

    process.env.BILLING_CREATOR_RECURSO_QA
      === "true" ||

    !process.env.MP_ACCESS_TOKEN?.trim()
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_INSCRICAO_REAL_DISABLED"
    );
  }

  await validarBancoReal(tx);
}