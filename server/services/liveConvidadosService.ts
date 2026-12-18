import type { Prisma } from "@prisma/client";

export type ConvidadoLiveInput = {
  usuarioId: string | null;
  nome: string | null;
  descricao: string | null;
  ordem: number;
};

export function normalizarConvidadosEvento(
  valor: unknown
): ConvidadoLiveInput[] | undefined {
  if (valor === undefined) {
    return undefined;
  }

  if (
    !Array.isArray(valor) ||
    valor.length > 20
  ) {
    throw new Error("CONVIDADOS_INVALIDOS");
  }

  const convidados = valor.map((item, index) => {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item)
    ) {
      throw new Error("CONVIDADOS_INVALIDOS");
    }

    if (
      (
        item.usuarioId != null &&
        typeof item.usuarioId !== "string"
      ) ||
      (
        item.nome != null &&
        typeof item.nome !== "string"
      ) ||
      (
        item.descricao != null &&
        typeof item.descricao !== "string"
      )
    ) {
      throw new Error("CONVIDADOS_INVALIDOS");
    }

    const usuarioId =
      String(item.usuarioId ?? "").trim() ||
      null;

    const nome =
      String(item.nome ?? "").trim() ||
      null;

    const descricao =
      String(item.descricao ?? "").trim() ||
      null;

    if (
      (!usuarioId && !nome) ||
      (nome && nome.length > 200) ||
      (descricao && descricao.length > 1000)
    ) {
      throw new Error("CONVIDADOS_INVALIDOS");
    }

    return {
      usuarioId,
      nome,
      descricao,
      ordem: index + 1,
    };
  });

  const ids = convidados
    .map(c => c.usuarioId)
    .filter(
      (id): id is string => Boolean(id)
    );

  if (new Set(ids).size !== ids.length) {
    throw new Error("CONVIDADOS_INVALIDOS");
  }

  return convidados;
}

export async function validarUsuariosConvidados(
  tx: Prisma.TransactionClient,
  convidados: ConvidadoLiveInput[],
  idsAnteriores: ReadonlySet<string> =
    new Set<string>()
) {
  const novosIds = convidados
    .map(c => c.usuarioId)
    .filter(
      (id): id is string =>
        Boolean(id) &&
        !idsAnteriores.has(id!)
    );

  if (!novosIds.length) {
    return;
  }

  const existentes = await tx.usuario.count({
    where: {
      id: {
        in: novosIds,
      },
      deletedAt: null,
      blockedAt: null,
      status: "ATIVO",
      verified: true,
    },
  });

  if (existentes !== novosIds.length) {
    throw new Error("CONVIDADOS_INVALIDOS");
  }
}

export async function obterMeuConviteLiveTx(
  tx: Prisma.TransactionClient,
  aulaId: string,
  usuarioId: string,
) {
  const aula = await tx.aulaAoVivo.findUnique({
    where: {
      id: aulaId,
    },
    select: {
      convidadoUsuarioId: true,
      convidados: {
        where: {
          usuarioId,
        },
        select: {
          id: true,
        },
        take: 1,
      },
    },
  });

  const possuiConvite =
    Boolean(aula) &&
    (
      aula?.convidadoUsuarioId === usuarioId ||
      Boolean(aula?.convidados.length)
    );

  if (!possuiConvite) {
    return null;
  }

  const resposta =
    await tx.aulaAoVivoConviteResposta.findUnique({
      where: {
        aulaAoVivoId_usuarioId: {
          aulaAoVivoId: aulaId,
          usuarioId,
        },
      },

      select: {
        status: true,
        respondidoEm: true,
      },
    });

  return {
    status: resposta?.status ?? "PENDENTE",
    respondidoEm: resposta?.respondidoEm ?? null,
  };
}

export async function responderConviteLiveTx(
  tx: Prisma.TransactionClient,

  params: {
    aulaId: string;
    usuarioId: string;
    status: "ACEITO" | "RECUSADO";
  },
) {
  const {
    aulaId,
    usuarioId,
    status,
  } = params;

  if (!["ACEITO", "RECUSADO"].includes(status)) {
    throw new Error("LIVE_CONVITE_RESPOSTA_INVALIDA");
  }

  const evento =
    await tx.evento.findUnique({
      where: {
        aulaAoVivoId: aulaId,
      },
      select: {
        id: true,
      },
    });

  if (evento) {
    await tx.$queryRaw`
      SELECT "id"
      FROM "Evento"
      WHERE "id" = ${evento.id}
      FOR UPDATE
    `;
  }

  await tx.$queryRaw`
    SELECT "id"
    FROM "AulaAoVivo"
    WHERE "id" = ${aulaId}
    FOR UPDATE
  `;

  const aula =
    await tx.aulaAoVivo.findUnique({
      where: {
        id: aulaId,
      },
      select: {
        status: true,
        arquivadoEm: true,
        iniciouEm: true,
        dataInicio: true,
      },
    });

  if (
    !aula ||
    aula.arquivadoEm ||
    aula.iniciouEm ||
    aula.status !== "AGENDADA" ||
    aula.dataInicio.getTime() <= Date.now()
  ) {
    throw new Error("LIVE_CONVITE_INDISPONIVEL");
  }

  if (evento) {
    const eventoAtual =
      await tx.evento.findUnique({
        where: {
          id: evento.id,
        },
        select: {
          status: true,
          arquivadoEm: true,
          aulaAoVivoId: true,
        },
      });

    if (
      !eventoAtual ||
      eventoAtual.status === "CANCELADO" ||
      eventoAtual.arquivadoEm ||
      eventoAtual.aulaAoVivoId !== aulaId
    ) {
      throw new Error("LIVE_CONVITE_INDISPONIVEL");
    }
  }

  const convite =
    await obterMeuConviteLiveTx(
      tx,
      aulaId,
      usuarioId
    );

  if (!convite) {
    throw new Error("LIVE_CONVITE_NAO_ENCONTRADO");
  }

  if (convite.status === status) {
    return {
      ok: true,
      status,
      idempotente: true,
    };
  }

  const agora = new Date();

  await tx.aulaAoVivoConviteResposta.upsert({
    where: {
      aulaAoVivoId_usuarioId: {
        aulaAoVivoId: aulaId,
        usuarioId,
      },
    },

    create: {
      aulaAoVivoId: aulaId,
      usuarioId,
      status,
      respondidoEm: agora,
    },

    update: {
      status,
      respondidoEm: agora,
    },
  });

  return {
    ok: true,
    status,
    idempotente: false,
  };
}