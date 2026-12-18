import {
  StatusUsuarioPapel,
  TipoUsuario,
  type Prisma,
} from "@prisma/client";
import { prisma } from "../prisma.js";

type DbClient =
  typeof prisma | Prisma.TransactionClient;

export const PAPEIS_PESSOAIS = [
  TipoUsuario.Atleta,
  TipoUsuario.Professor,
  TipoUsuario.Olheiro,
  TipoUsuario.Creator,
  TipoUsuario.Learning,
  TipoUsuario.Responsavel,
] as const;

export const PAPEIS_ORGANIZACAO = [
  TipoUsuario.Clube,
  TipoUsuario.Escolinha,
  TipoUsuario.Escola,
  TipoUsuario.Marca,
  TipoUsuario.Federacao,
] as const;

export function papelCanonico(
  papel: TipoUsuario,
): TipoUsuario {
  return papel === TipoUsuario.Escola
    ? TipoUsuario.Escolinha
    : papel;
}

export function normalizarPapel(
  valor: unknown,
): TipoUsuario | null {
  const raw = String(valor ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  switch (raw) {
    case "atleta":
      return TipoUsuario.Atleta;

    case "professor":
    case "profissional":
      return TipoUsuario.Professor;

    case "olheiro":
    case "scout":
      return TipoUsuario.Olheiro;

    case "creator":
      return TipoUsuario.Creator;

    case "clube":
      return TipoUsuario.Clube;

    case "escola":
    case "escolinha":
      return TipoUsuario.Escolinha;

    case "marca":
      return TipoUsuario.Marca;

    case "federacao":
      return TipoUsuario.Federacao;

    case "learning":
      return TipoUsuario.Learning;

    case "admin":
      return TipoUsuario.Admin;

    case "responsavel":
      return TipoUsuario.Responsavel;

    default:
      return null;
  }
}

export async function getRoles(
  usuarioId: string,
  statuses: StatusUsuarioPapel[] = [
    StatusUsuarioPapel.ATIVO,
  ],
  db: DbClient = prisma,
): Promise<TipoUsuario[]> {
  const registros =
    await db.usuarioPapel.findMany({
      where: {
        usuarioId,
      },

      select: {
        papel: true,
        status: true,
      },

      orderBy: {
        criadoEm: "asc",
      },
    });

  if (registros.length > 0) {
    return Array.from(
      new Set(
        registros
          .filter((registro) =>
            statuses.includes(
              registro.status
            )
          )
          .map((registro) =>
            papelCanonico(
              registro.papel
            )
          )
      )
    );
  }

  if (
    !statuses.includes(
      StatusUsuarioPapel.ATIVO
    )
  ) {
    return [];
  }

  const usuario =
    await db.usuario.findUnique({
      where: {
        id: usuarioId,
      },

      select: {
        tipo: true,
      },
    });

  if (!usuario) {
    return [];
  }

  return [
    papelCanonico(
      usuario.tipo
    ),
  ];
}

export async function hasRole(
  usuarioId: string,
  papelRecebido: TipoUsuario,
  statuses: StatusUsuarioPapel[] = [
    StatusUsuarioPapel.ATIVO,
  ],
  db: DbClient = prisma,
): Promise<boolean> {
  const papel =
    papelCanonico(
      papelRecebido
    );

  const papeis =
    await getRoles(
      usuarioId,
      statuses,
      db
    );

  return papeis.includes(
    papel
  );
}

export async function getActiveRole(
  usuarioId: string,
  db: DbClient = prisma,
): Promise<TipoUsuario | null> {
  const usuario =
    await db.usuario.findUnique({
      where: {
        id: usuarioId,
      },
      select: {
        tipo: true,
      },
    });

  if (!usuario) {
    return null;
  }

  return papelCanonico(
    usuario.tipo,
  );
}

export async function hasActiveRole(
  usuarioId: string,
  papelRecebido: TipoUsuario,
  db: DbClient = prisma,
): Promise<boolean> {
  const papelAtivo =
    await getActiveRole(
      usuarioId,
      db,
    );

  if (!papelAtivo) {
    return false;
  }

  const papel =
    papelCanonico(
      papelRecebido,
    );

  if (papelAtivo !== papel) {
    return false;
  }

  return hasRole(
    usuarioId,
    papel,
    [StatusUsuarioPapel.ATIVO],
    db,
  );
}

export async function getProfileIdForRole(
  usuarioId: string,
  papelRecebido: TipoUsuario,
  db: DbClient = prisma,
): Promise<string | null> {
  const papel =
    papelCanonico(papelRecebido);

  switch (papel) {
    case TipoUsuario.Atleta:
      return (
        await db.atleta.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Professor:
      return (
        await db.professor.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Clube:
      return (
        await db.clube.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Escolinha:
      return (
        await db.escolinha.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Olheiro:
      return (
        await db.olheiro.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Learning:
      return (
        await db.learningProfile.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Federacao:
      return (
        await db.federacao.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Marca:
      return (
        await db.marca.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Creator: {
      const creator = await db.creator.findUnique({
        where: {
          usuarioId,
        },
        select: {
          id: true,
          tipo: true,
          ativo: true,
          organizacaoId: true,
        },
      });

      if (
        !creator ||
        !creator.ativo ||
        creator.tipo !== "PESSOA_FISICA" ||
        creator.organizacaoId !== null
      ) {
        return null;
      }

      return creator.id;
    }

    case TipoUsuario.Admin:
      return (
        await db.administrador.findUnique({
          where: {
            usuarioId,
          },
          select: {
            id: true,
          },
        })
      )?.id ?? null;

    case TipoUsuario.Responsavel:
     return usuarioId;

    default:
      return null;
  }
}