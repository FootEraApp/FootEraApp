import {
  FuncaoMembroOrganizacao,
  TipoOrganizacao,
  TipoUsuario,
  StatusUsuarioPapel,
  type Prisma,
} from "@prisma/client";
import {
  prisma,
} from "../prisma.js";
import {
  hasRole,
  papelCanonico,
} from "./roles.js";
import {
  getActiveContext,
} from "./activeContext.js";

type DbClient =
  typeof prisma | Prisma.TransactionClient;

export type AppPermission =
  | "CRIAR_TREINO"
  | "GERENCIAR_TURMA"
  | "GERENCIAR_ORGANIZACAO"
  | "GERENCIAR_CREATOR_INSTITUCIONAL"
  | "CRIAR_EVENTO"
  | "CRIAR_AULA_AO_VIVO"
  | "PUBLICAR_METODOLOGIA"
  | "VER_ADMIN";

export const APP_PERMISSIONS:
  AppPermission[] = [
    "CRIAR_TREINO",
    "GERENCIAR_TURMA",
    "GERENCIAR_ORGANIZACAO",
    "CRIAR_EVENTO",
    "CRIAR_AULA_AO_VIVO",
    "PUBLICAR_METODOLOGIA",
    "VER_ADMIN",
    "GERENCIAR_CREATOR_INSTITUCIONAL",
  ];

function permissoesDoPapel(
  papelRecebido:
    TipoUsuario,
): readonly AppPermission[] {
  const papel =
    papelCanonico(
      papelRecebido
    );

  switch (papel) {
    case TipoUsuario.Professor:
      return [
        "CRIAR_TREINO",
        "GERENCIAR_TURMA",
        "CRIAR_EVENTO",
        "CRIAR_AULA_AO_VIVO",
        "PUBLICAR_METODOLOGIA",
      ];

    case TipoUsuario.Olheiro:
      return [
        "CRIAR_EVENTO",
        "CRIAR_AULA_AO_VIVO",
      ];

    case TipoUsuario.Creator:
      return [
        "CRIAR_EVENTO",
        "CRIAR_AULA_AO_VIVO",
        "PUBLICAR_METODOLOGIA",
      ];

    case TipoUsuario.Admin:
      return APP_PERMISSIONS;

    case TipoUsuario.Atleta:
    case TipoUsuario.Learning:
    case TipoUsuario.Responsavel:
    default:
      return [];
  }
}

function permissoesOrganizacao(
  tipo: TipoOrganizacao,
  funcao: FuncaoMembroOrganizacao,
): readonly AppPermission[] {
  const clubeOuEscola =
    tipo === TipoOrganizacao.CLUBE ||
    tipo === TipoOrganizacao.ESCOLA;

  switch (funcao) {
    case FuncaoMembroOrganizacao.PROPRIETARIO:
    case FuncaoMembroOrganizacao.ADMINISTRADOR:
      return [
        ...(clubeOuEscola
          ? ([
              "CRIAR_TREINO",
              "GERENCIAR_TURMA",
            ] as const)
          : []),

        "GERENCIAR_ORGANIZACAO",
        "GERENCIAR_CREATOR_INSTITUCIONAL",
        "CRIAR_EVENTO",
        "CRIAR_AULA_AO_VIVO",
        "PUBLICAR_METODOLOGIA",
      ];

    case FuncaoMembroOrganizacao.PROFESSOR:
      return clubeOuEscola
        ? [
            "CRIAR_TREINO",
            "GERENCIAR_TURMA",
            "GERENCIAR_ORGANIZACAO",
          ]
        : [];

    case FuncaoMembroOrganizacao.MEMBRO:
    default:
      return [];
  }
}

async function permissoesAtivas(
  usuarioId: string,
  db: DbClient = prisma,
): Promise<readonly AppPermission[]> {
  const usuario =
    await db.usuario.findUnique({
      where: {
        id: usuarioId,
      },

      select: {
        deletedAt: true,
        blockedAt: true,
        status: true,
        verified: true,

        administrador: {
          select: {
            id: true,
          },
        },
      },
    });

  if (
    !usuario ||
    usuario.deletedAt ||
    usuario.blockedAt ||
    !usuario.verified ||
    String(usuario.status ?? "")
      .toUpperCase() === "BLOQUEADO"
  ) {
    return [];
  }

  if (usuario.administrador) {
    return APP_PERMISSIONS;
  }

  const contexto =
    await getActiveContext(
      usuarioId,
      db,
    );

  if (!contexto) {
    return [];
  }

  if (
    contexto.kind ===
    "ORGANIZATION"
  ) {
    if (
      !contexto.organizationType ||
      !contexto.organizationRole
    ) {
      return [];
    }

    return permissoesOrganizacao(
      contexto.organizationType,
      contexto.organizationRole,
    );
  }

  const papel =
    contexto.role ??
    contexto.tipoUsuario;

  const possuiPapel =
    await hasRole(
      usuarioId,
      papel,
      [StatusUsuarioPapel.ATIVO],
      db,
    );

  if (!possuiPapel) {
    return [];
  }

  if (papel === TipoUsuario.Admin) {
    return [];
  }

  return permissoesDoPapel(papel);
}

export async function canPermission(
  usuarioId: string,
  permission: AppPermission,
  db: DbClient = prisma,
): Promise<boolean> {
  if (!usuarioId) {
    return false;
  }

  const permissoes =
    await permissoesAtivas(
      usuarioId,
      db,
    );

  return permissoes.includes(
    permission
  );
}

export async function getPermissionSnapshot(
  usuarioId: string,
  db: DbClient = prisma,
): Promise<
  Record<AppPermission, boolean>
> {
  const ativas =
    await permissoesAtivas(
      usuarioId,
      db,
    );

  const set =
    new Set(ativas);

  return Object.fromEntries(
    APP_PERMISSIONS.map(
      (permission) => [
        permission,
        set.has(permission),
      ]
    )
  ) as Record<
    AppPermission,
    boolean
  >;
}