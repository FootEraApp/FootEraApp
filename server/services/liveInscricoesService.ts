import type { Prisma } from "@prisma/client";

export class LiveInscricaoError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400
  ) {
    super(message);
    this.name = "LiveInscricaoError";
  }
}

export function normalizarVagasLive(
  valor: unknown
): number | null {
  if (
    valor === null ||
    valor === undefined ||
    valor === ""
  ) {
    return null;
  }

  if (
    typeof valor !== "string" &&
    typeof valor !== "number"
  ) {
    throw new LiveInscricaoError(
      "VAGAS_INVALIDAS",
      "Informe uma quantidade válida de vagas."
    );
  }

  const vagas = Number(valor);

  if (
    !Number.isSafeInteger(vagas) ||
    vagas <= 0 ||
    vagas > 1000
  ) {
    throw new LiveInscricaoError(
        "VAGAS_INVALIDAS",
        "Informe uma quantidade inteira entre 1 e 1000 vagas."
    );
  }

  return vagas;
}

export function normalizarLinkInscricaoLive(
  valor: unknown
): string | null {
  if (
    valor === undefined ||
    valor === null ||
    valor === ""
  ) {
    return null;
  }

  if (typeof valor !== "string") {
    throw new LiveInscricaoError(
      "LINK_INVALIDO",
      "Informe um link HTTPS válido."
    );
  }

  const link = valor.trim();

  if (!link) return null;

  try {
    const url = new URL(link);

    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      link.length > 2048
    ) {
      throw new Error();
    }

    return link;
  } catch {
    throw new LiveInscricaoError(
      "LINK_INVALIDO",
      "Informe um link HTTPS válido."
    );
  }
}

export function validarLinkLivePaga(
  linkInscricao: string | null,
  acessoPago: boolean,
  precoAcesso: unknown
) {
  if (
    linkInscricao &&
    (
      acessoPago ||
      Number(precoAcesso ?? 0) > 0
    )
  ) {
    throw new LiveInscricaoError(
      "LIVE_PAGA_LINK_EXTERNO_INCOMPATIVEL",
      "Lives pagas pela FootEra utilizam o checkout interno."
    );
  }
}

export async function listarUsuariosComVagaLive(
  tx: Prisma.TransactionClient,
  aulaAoVivoId: string,
  eventoId?: string | null
): Promise<Set<string>> {
  const acessos =
    await tx.aulaAoVivoAcesso.findMany({
      where: {
        aulaAoVivoId,
        status: "ATIVO",

        OR: [
          { expiraEm: null },
          {
            expiraEm: {
              gt: new Date(),
            },
          },
        ],
      },
      select: {
        usuarioId: true,
      },
    });

  const ids = new Set(
    acessos.map(acesso => acesso.usuarioId)
  );

  if (eventoId) {
    const inscricoes =
      await tx.inscricaoEvento.findMany({
        where: {
          eventoId,
          status: {
            not: "CANCELADA",
          },
        },
        select: {
          usuarioId: true,
        },
      });

    for (const inscricao of inscricoes) {
      ids.add(inscricao.usuarioId);
    }
  }

  return ids;
}