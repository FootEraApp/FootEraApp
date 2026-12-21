import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export async function exigirOperacaoIvsRealPermitida(
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  if (
    process.env.NODE_ENV === "test" ||
    process.env.FOOTERA_QA_EVENTOS === "true"
  ) {
    throw new Error(
      "IVS_OPERACAO_REAL_BLOQUEADA_QA"
    );
  }

  if (
    process.env.IVS_OPERACOES_REAIS_HABILITADAS !== "true"
  ) {
    throw new Error(
      "IVS_OPERACAO_REAL_DESABILITADA"
    );
  }

  const bancos = await db.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  const banco = bancos[0]?.nome;

  if (
    !banco ||
    /(^|[_-])(qa|test|teste)([_-]|$)/i.test(banco)
  ) {
    throw new Error(
      "IVS_OPERACAO_REAL_BANCO_INVALIDO"
    );
  }
}