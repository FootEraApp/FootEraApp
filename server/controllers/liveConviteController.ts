import type {
  Request,
  Response,
} from "express";

import {
  executarTransacaoAutorizacao,
} from "../services/transacaoAutorizacaoService.js";

import {
  responderConviteLiveTx,
} from "../services/liveConvidadosService.js";

type AuthRequest = Request & {
  userId?: string;

  user?: {
    id?: string;
    userId?: string;
    usuarioId?: string;
  };
};

export async function responderMeuConviteLive(
  req: AuthRequest,
  res: Response,
) {
  const usuarioId = String(
    req.userId ||
    req.user?.id ||
    req.user?.userId ||
    req.user?.usuarioId ||
    ""
  ).trim();

  const aulaId = String(
    req.params.id || ""
  ).trim();

  const status = req.body?.status;

  if (!usuarioId) {
    return res.status(401).json({
      message: "Não autenticado.",
    });
  }

  if (
    !aulaId ||
    !["ACEITO", "RECUSADO"].includes(status)
  ) {
    return res.status(400).json({
      code: "LIVE_CONVITE_RESPOSTA_INVALIDA",
      message: "Resposta de convite inválida.",
    });
  }

  try {
    const resultado =
      await executarTransacaoAutorizacao(
        async tx => {
          await tx.$queryRaw`
            SELECT "id"
            FROM "Usuario"
            WHERE "id" = ${usuarioId}
            FOR SHARE
          `;

          const usuario =
            await tx.usuario.findUnique({
              where: {
                id: usuarioId,
              },
              select: {
                status: true,
                verified: true,
                blockedAt: true,
                deletedAt: true,
                tokenVersion: true,
              },
            });

          const tokenVersion =
            res.locals.tokenVersionAutenticada;

          if (
            !usuario ||
            usuario.status !== "ATIVO" ||
            !usuario.verified ||
            usuario.blockedAt ||
            usuario.deletedAt ||
            !Number.isSafeInteger(tokenVersion) ||
            usuario.tokenVersion !== tokenVersion
          ) {
            throw new Error(
              "LIVE_CONVITE_AUTH_INVALIDA"
            );
          }

          return responderConviteLiveTx(
            tx,
            {
              aulaId,
              usuarioId,
              status,
            }
          );
        }
      );

    return res.json(resultado);

  } catch (erro) {
    const code =
      erro instanceof Error
        ? erro.message
        : "";

    if (
      code === "LIVE_CONVITE_AUTH_INVALIDA" ||
      code === "LIVE_CONVITE_NAO_ENCONTRADO"
    ) {
      return res.status(403).json({
        code,
        message:
          "Você não possui autorização para responder este convite.",
      });
    }

    if (code === "LIVE_CONVITE_INDISPONIVEL") {
      return res.status(409).json({
        code,
        message:
          "Este convite não está mais disponível para resposta.",
      });
    }

    if (
      typeof erro === "object" &&
      erro !== null &&
      "code" in erro &&
      erro.code === "P2034"
    ) {
      return res.status(409).json({
        code: "AUTHORIZATION_CONFLICT",
        message:
          "Outra operação alterou esta live. Tente novamente.",
      });
    }

    console.error("[LIVE_CONVITE]", erro);

    return res.status(500).json({
      message:
        "Não foi possível responder ao convite.",
    });
  }
}