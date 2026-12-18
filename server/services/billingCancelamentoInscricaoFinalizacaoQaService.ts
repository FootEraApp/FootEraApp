import type { Prisma } from "@prisma/client";
import { processarCancelamentoInscricaoTx } from "./billingCancelamentoInscricaoBaseService.js";

export async function finalizarCancelamentoInscricaoQaTx(
  tx: Prisma.TransactionClient, solicitacaoId: string,
  opcoes: { falharDepoisBeneficio?: boolean; somenteValidar?: boolean } = {},
) {
  return processarCancelamentoInscricaoTx(tx, solicitacaoId, {
    ...opcoes, ambiente: "QA", fase: "LEGADO_QA",
  });
}
