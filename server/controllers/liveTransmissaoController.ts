import type {
  Request,
  Response,
} from "express";

import {
  renovarSessaoTransmissao,
  encerrarSessaoTransmissao,
  LiveTransmissaoError,
} from "../services/liveTransmissaoSessaoService.js";

type AuthRequest = Request & {
  user?: {
    id?: string;
    usuarioId?: string;
    userId?: string;
  };
};

function obterUsuarioId(
  req: AuthRequest,
) {
  return String(
    req.user?.id ||
    req.user?.usuarioId ||
    req.user?.userId ||
    ""
  ).trim();
}

function obterCredenciais(
  req: AuthRequest,
) {
  const sessaoId =
    req.body?.sessaoId;

  const token =
    req.body?.tokenSessao ??
    req.body?.token;

  if (
    typeof sessaoId !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(sessaoId) ||
    typeof token !== "string" ||
    !/^[a-f0-9]{64}$/.test(token)
  ) {
    throw new LiveTransmissaoError(
      "LIVE_CREDENCIAIS_INVALIDAS",
      400,
      "Credenciais da sessão inválidas.",
    );
  }

  return {
    sessaoId,
    token,
  };
}

function tratarErro(
  error: unknown,
  res: Response,
) {
  if (
    error instanceof LiveTransmissaoError
  ) {
    return res.status(
      error.statusCode,
    ).json({
      code: error.code,
      message: error.message,
    });
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2034"
  ) {
    return res.status(409).json({
      code:
        "LIVE_CONFLITO_TRANSACAO",

      message:
        "A sessão foi alterada simultaneamente. Tente novamente.",
    });
  }

  console.error(
    "[LIVE-SESSAO] Falha interna.",
  );

  return res.status(500).json({
    code: "LIVE_SESSAO_ERRO_INTERNO",

    message:
      "Não foi possível processar a sessão de transmissão.",
  });
}

export async function renovarSessaoLive(
  req: AuthRequest,
  res: Response,
) {
  res.setHeader(
    "Cache-Control",
    "no-store",
  );

  try {
    const usuarioId =
      obterUsuarioId(req);

    if (!usuarioId) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",

        message:
          "Usuário não autenticado.",
      });
    }

    const aulaId =
      String(req.params.id ?? "").trim();

    if (!aulaId) {
      return res.status(400).json({
        code: "LIVE_ID_INVALIDO",
      });
    }

    const credenciais =
      obterCredenciais(req);

    const resultado =
        await renovarSessaoTransmissao({
            aulaId,
            usuarioId,
            tokenVersionAutenticada:
            res.locals.tokenVersionAutenticada,
            ...credenciais,
        });

    return res.json({
      ok: true,

      expiraEm:
        resultado.expiraEm,
    });
  } catch (error) {
    return tratarErro(
      error,
      res,
    );
  }
}

export async function encerrarSessaoLive(
  req: AuthRequest,
  res: Response,
) {
  res.setHeader(
    "Cache-Control",
    "no-store",
  );

  try {
    const usuarioId =
      obterUsuarioId(req);

    if (!usuarioId) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",

        message:
          "Usuário não autenticado.",
      });
    }

    const aulaId =
      String(req.params.id ?? "").trim();

    if (!aulaId) {
      return res.status(400).json({
        code: "LIVE_ID_INVALIDO",
      });
    }

    const credenciais =
      obterCredenciais(req);

    const resultado =
        await encerrarSessaoTransmissao({
            aulaId,
            usuarioId,
            tokenVersionAutenticada:
            res.locals.tokenVersionAutenticada,
            ...credenciais,
        });

    return res.json(
      resultado,
    );
  } catch (error) {
    return tratarErro(
      error,
      res,
    );
  }
}