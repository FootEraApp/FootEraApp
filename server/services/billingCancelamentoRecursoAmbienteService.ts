import type { Prisma } from "@prisma/client";

export async function validarBancoReal(
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (process.env.NODE_ENV !== "production" ||
      process.env.BILLING_CUPOM_RESERVA_QA === "true" ||
      process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA === "true") {
    throw new Error("BILLING_CANCELAMENTO_BANCO_REAL_INVALIDO");
  }
  const bancoAutorizado =
    process.env.BILLING_CANCELAMENTO_DATABASE_REAL
      ?.trim();

  const hostAutorizado =
    process.env.BILLING_CANCELAMENTO_DATABASE_HOST_REAL
      ?.trim()
      .toLowerCase();

  if (
    !bancoAutorizado ||
    !hostAutorizado
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_BANCO_REAL_NAO_CONFIGURADO"
    );
  }

  let url: URL;

  try {
    url = new URL(
      process.env.DATABASE_URL ?? ""
    );
  } catch {
    throw new Error(
      "BILLING_CANCELAMENTO_BANCO_REAL_INVALIDO"
    );
  }

  const hostname =
    url.hostname.toLowerCase();

  if (
    url.protocol !== "postgresql:" ||
    [
      "localhost",
      "127.0.0.1",
      "0.0.0.0",
      "::1",
      "[::1]",
    ].includes(hostname) ||
    hostname !== hostAutorizado ||
    url.pathname !== `/${bancoAutorizado}` ||
    /qa|test|teste/i.test(bancoAutorizado)
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_BANCO_REAL_INVALIDO"
    );
  }

  const bancos =
    await tx.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  if (
    bancos.length !== 1 ||
    bancos[0].nome !== bancoAutorizado
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_BANCO_REAL_INVALIDO"
    );
  }
}
