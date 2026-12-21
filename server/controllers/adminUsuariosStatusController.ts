import { Request, Response } from "express";
import { prisma } from "../prisma.js";

const pickUserAdminFields = (u: any) => ({
  id: u.id,
  nome: u.nome,
  nomeDeUsuario: u.nomeDeUsuario,
  email: u.email,
  tipo: u.tipo,
  status: u.status,
  blockedAt: u.blockedAt,
  blockedReason: u.blockedReason,
  deletedAt: u.deletedAt,
  reactivatedAt: u.reactivatedAt,
});

export async function bloquearUsuario(req: Request, res: Response) {
  const { id } = req.params;
  const { motivo } = req.body as { motivo?: string };

  const u = await prisma.usuario.findUnique({ where: { id } });
  if (!u) return res.status(404).send("Usuário não encontrado.");

  const updated = await prisma.usuario.update({
    where: { id },
    data: {
      status: "BLOQUEADO",
      blockedAt: new Date(),
      blockedReason: motivo?.trim() || "Bloqueado pelo administrador.",
      tokenVersion: { increment: 1 },
    },
  });

  return res.json({ ok: true, usuario: pickUserAdminFields(updated) });
}

export async function reativarUsuario(
  req: Request,
  res: Response,
) {
  const { id } = req.params;

  const resultado =
    await prisma.usuario.updateMany({
      where: {
        id,
        deletedAt: null,
      },

      data: {
        status: "ATIVO",
        blockedAt: null,
        blockedReason: null,
        reactivatedAt: new Date(),

        tokenVersion: {
          increment: 1,
        },
      },
    });

  if (resultado.count !== 1) {
    const usuario =
      await prisma.usuario.findUnique({
        where: { id },
        select: {
          id: true,
          deletedAt: true,
        },
      });

    if (!usuario) {
      return res.status(404).send(
        "Usuário não encontrado."
      );
    }

    return res.status(409).json({
      code: "ACCOUNT_IN_TRASH",
      message:
        "A conta está na lixeira ou foi alterada. Utilize a função Restaurar conta quando necessário.",
    });
  }

  const updated =
    await prisma.usuario.findUnique({
      where: { id },
    });

  if (!updated || updated.deletedAt) {
    return res.status(409).json({
      code: "ACCOUNT_STATE_CHANGED",
      message:
        "O estado da conta foi alterado simultaneamente.",
    });
  }

  return res.json({
    ok: true,
    usuario:
      pickUserAdminFields(updated),
  });
}