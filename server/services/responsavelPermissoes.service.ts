import {
  StatusResponsavelAtleta,
  StatusUsuarioPapel,
  TipoUsuario,
} from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { getActiveContext } from "./activeContext.js";

export type PermissaoResponsavelAtleta =
  | "podeEditarPerfil"
  | "podeGerenciarPrivacidade"
  | "podeGerenciarTreinos"
  | "podeGerenciarConteudo";

type VerificarPermissaoParams = {
  responsavelUsuarioId: string;
  atletaId: string;
  permissao: PermissaoResponsavelAtleta;
};

export async function verificarPermissaoResponsavelAtleta({
  responsavelUsuarioId,
  atletaId,
  permissao,
}: VerificarPermissaoParams): Promise<boolean> {
  if (!responsavelUsuarioId || !atletaId) {
    return false;
  }

  const contexto = await getActiveContext(
    responsavelUsuarioId
  );

  if (
    contexto?.kind !== "PERSONAL" ||
    contexto.tipoUsuario !== TipoUsuario.Responsavel
  ) {
    return false;
  }

  const papel = await prisma.usuarioPapel.findUnique({
    where: {
      usuarioId_papel: {
        usuarioId: responsavelUsuarioId,
        papel: TipoUsuario.Responsavel,
      },
    },
    select: {
      status: true,
    },
  });

  if (papel?.status !== StatusUsuarioPapel.ATIVO) {
    return false;
  }

  const vinculo = await prisma.responsavelAtleta.findUnique({
    where: {
      responsavelUsuarioId_atletaId: {
        responsavelUsuarioId,
        atletaId,
      },
    },
    select: {
      status: true,
      principal: true,
      podeEditarPerfil: true,
      podeGerenciarPrivacidade: true,
      podeGerenciarTreinos: true,
      podeGerenciarConteudo: true,
    },
  });

  if (
    !vinculo ||
    vinculo.status !== StatusResponsavelAtleta.ATIVO
  ) {
    return false;
  }

  // O principal possui as quatro permissões de gestão.
  // Os secundários dependem das permissões concedidas.
  if (vinculo.principal) {
    return true;
  }

  return vinculo[permissao] === true;
}

export async function
listarAtletasAutorizadosParaConvocacao(
  usuarioId: string,

  db: Prisma.TransactionClient = prisma,
): Promise<string[]> {
  const contexto =
    await getActiveContext(
      usuarioId,
      db
    );

  if (
    !contexto ||
    contexto.kind !== "PERSONAL"
  ) {
    return [];
  }

  if (
    contexto.tipoUsuario === TipoUsuario.Atleta
  ) {
    const papel =
      await db.usuarioPapel.findUnique({
        where: {
          usuarioId_papel: {
            usuarioId,
            papel: TipoUsuario.Atleta,
          },
        },

        select: {
          status: true,
        },
      });

    if (
      papel?.status !==
        StatusUsuarioPapel.ATIVO
    ) {
      return [];
    }

    const atleta =
      await db.atleta.findUnique({
        where: {
          usuarioId,
        },

        select: {
          id: true,
        },
      });

    return atleta
      ? [atleta.id]
      : [];
  }

  if (
    contexto.tipoUsuario !==
      TipoUsuario.Responsavel
  ) {
    return [];
  }

  const papel =
    await db.usuarioPapel.findUnique({
      where: {
        usuarioId_papel: {
          usuarioId,

          papel:
            TipoUsuario.Responsavel,
        },
      },

      select: {
        status: true,
      },
    });

  if (
    papel?.status !==
      StatusUsuarioPapel.ATIVO
  ) {
    return [];
  }

  const vinculos =
    await db.responsavelAtleta.findMany({
      where: {
        responsavelUsuarioId:
          usuarioId,

        status:
          StatusResponsavelAtleta.ATIVO,

        principal: true,

        revogadoEm: null,

        atleta: {
          usuario: {
            deletedAt: null,
            blockedAt: null,
            status: "ATIVO",
          },
        },
      },

      select: {
        atletaId: true,
      },
    });

  return vinculos.map(
    vinculo => vinculo.atletaId
  );
}