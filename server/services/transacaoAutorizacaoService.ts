import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";

export async function executarTransacaoAutorizacao<T>(
  operacao: (
    tx: Prisma.TransactionClient
  ) => Promise<T>,
): Promise<T> {
  const maxTentativas = 3;

  for (
    let tentativa = 1;
    tentativa <= maxTentativas;
    tentativa++
  ) {
    try {
      return await prisma.$transaction(
        operacao,
        {
          isolationLevel:
            Prisma.TransactionIsolationLevel.Serializable,

          maxWait: 5000,

          timeout: 15000,
        },
      );

    } catch (error) {
      const conflito =
        error instanceof
          Prisma.PrismaClientKnownRequestError &&
        (
          error.code === "P2034" ||

          (
            error.code === "P2010" &&

            (
              String(error.meta?.code ?? "") === "40001" ||
              String(error.meta?.code ?? "") === "40P01"
            )
          )
        );

      if (
        !conflito ||
        tentativa === maxTentativas
      ) {
        throw error;
      }

      const atraso =
        tentativa * 50 +
        Math.floor(Math.random() * 50);

      await new Promise<void>(
        resolve => {
          setTimeout(
            resolve,
            atraso,
          );
        }
      );
    }
  }

  throw new Error(
    "AUTHORIZATION_TRANSACTION_FAILED"
  );
}