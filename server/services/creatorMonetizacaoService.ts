import type { Prisma } from "@prisma/client";

export class CreatorMonetizacaoError extends Error {
  readonly code = "CREATOR_ATIVO_REQUIRED";
  readonly statusCode = 403;

  constructor(organizacao = false) {
    super(
      organizacao
        ? "Ative o Creator da sua organização para criar e comercializar eventos e lives pagos."
        : "Ative seu perfil Creator para criar e comercializar eventos e lives pagos."
    );

    this.name = "CreatorMonetizacaoError";
  }
}

type TitularCreator =
  | {
      kind: "PERSONAL";
      usuarioId: string | null;
    }
  | {
      kind: "ORGANIZATION";
      organizacaoId: string | null;
    };

export async function exigirCreatorAtivoTx(
  tx: Prisma.TransactionClient,
  titular: TitularCreator,
) {
  const organizacao =
    titular.kind === "ORGANIZATION";

  const id = organizacao
    ? titular.organizacaoId
    : titular.usuarioId;

  if (!id) {
    throw new CreatorMonetizacaoError(
      organizacao
    );
  }

  const creator = await tx.creator.findUnique({
    where: organizacao
      ? { organizacaoId: id }
      : { usuarioId: id },
  });

  if (
    !creator ||
    !creator.ativo ||

    creator.tipo !== (
      organizacao
        ? "INSTITUCIONAL"
        : "PESSOA_FISICA"
    ) ||

    (!organizacao && creator.organizacaoId !== null) ||

    !creator.comissaoFootera.isFinite() ||

    creator.comissaoFootera.lessThan(0) ||

    creator.comissaoFootera.greaterThan(1)
  ) {
    throw new CreatorMonetizacaoError(
      organizacao
    );
  }

  return creator;
}

export async function exigirCreatorParaConteudoPagoTx(
  tx: Prisma.TransactionClient,
  titular: TitularCreator,
  valor: number,
) {
  if (!Number.isFinite(valor) || valor < 0) {
    throw Object.assign(
      new Error("Informe um valor válido."),
      {
        code: "VALOR_INVALIDO",
        statusCode: 400,
      },
    );
  }

  // Eventos e lives gratuitos continuam permitidos.
  if (valor === 0) {
    return null;
  }

  return exigirCreatorAtivoTx(
    tx,
    titular
  );
}