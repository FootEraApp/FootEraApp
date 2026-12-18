import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import type {
  Prisma,
  AulaAoVivo,
  LiveTransmissaoSessao,
} from "@prisma/client";

import {
  getActiveContext,
} from "./activeContext.js";

import {
  canPermission,
} from "./permissions.js";

import {
  executarTransacaoAutorizacao,
} from "./transacaoAutorizacaoService.js";

const VALIDADE_RESERVA_MS = 120_000;
const VALIDADE_SESSAO_MS = 30_000;

export class LiveTransmissaoError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "LiveTransmissaoError";
  }
}

function hashToken(token: string) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

function tokenCorreto(
  token: string,
  hashEsperado: string,
) {
  if (
    typeof token !== "string" ||
    !/^[a-f0-9]{64}$/.test(token) ||
    typeof hashEsperado !== "string" ||
    !/^[a-f0-9]{64}$/.test(hashEsperado)
  ) {
    return false;
  }

  const recebido = Buffer.from(
    hashToken(token),
    "hex",
  );

  const esperado = Buffer.from(
    hashEsperado,
    "hex",
  );

  return (
    recebido.length === esperado.length &&
    timingSafeEqual(recebido, esperado)
  );
}

function negarAutorizacao(): never {
  throw new LiveTransmissaoError(
    "LIVE_AUTORIZACAO_ALTERADA",
    403,
    "Seu perfil não possui autorização para transmitir esta live.",
  );
}

async function validarContaTransmissaoTx(
  tx: Prisma.TransactionClient,
  usuarioId: string,
) {
  const usuario =
    await tx.usuario.findUnique({
      where: {
        id: usuarioId,
      },

      select: {
        id: true,
        tokenVersion: true,
        verified: true,
        status: true,
        blockedAt: true,
        deletedAt: true,
      },
    });

  if (
    !usuario ||
    !usuario.verified ||
    usuario.deletedAt !== null ||
    usuario.blockedAt !== null ||
    String(usuario.status ?? "")
      .toUpperCase() === "BLOQUEADO"
  ) {
    return negarAutorizacao();
  }

  return usuario;
}

async function exigirTokenVersionAutenticadaTx(
  tx: Prisma.TransactionClient,
  usuarioId: string,
  tokenVersionAutenticada: number,
) {
  const usuario =
    await validarContaTransmissaoTx(
      tx,
      usuarioId,
    );

  if (
    !Number.isSafeInteger(
      tokenVersionAutenticada
    ) ||

    tokenVersionAutenticada < 0 ||

    usuario.tokenVersion !==
      tokenVersionAutenticada
  ) {
    throw new LiveTransmissaoError(
      "LIVE_TOKEN_VERSION_ALTERADA",
      401,
      "Sua autenticação foi alterada. Faça login novamente.",
    );
  }

  return usuario;
}

export async function validarAutorizacaoTransmissaoTx(
  tx: Prisma.TransactionClient,
  aula: AulaAoVivo,
  usuarioId: string,
) {
  if (
    aula.arquivadoEm ||
    !["AGENDADA", "AO_VIVO"].includes(aula.status)
  ) {
    throw new LiveTransmissaoError(
      "LIVE_ESTADO_ALTERADO",
      409,
      "Esta live não está disponível para transmissão.",
    );
  }

  await validarContaTransmissaoTx(
    tx,
    usuarioId,
    );

  const permitido = await canPermission(
    usuarioId,
    "CRIAR_AULA_AO_VIVO",
    tx,
  );

  const contexto = await getActiveContext(
    usuarioId,
    tx,
  );

  if (!permitido || !contexto) {
    return negarAutorizacao();
  }

  if (contexto.kind === "PERSONAL") {
    const perfilId =
      contexto.profileId ??
      contexto.tipoUsuarioId ??
      null;

    if (
      !perfilId ||
      aula.criadorUsuarioId !== usuarioId ||
      aula.contextoKind !== "PERSONAL" ||
      aula.contextoPerfilId !== perfilId ||
      String(aula.contextoTipo ?? "")
        .toLowerCase() !==
        String(contexto.tipoUsuario)
          .toLowerCase()
    ) {
      return negarAutorizacao();
    }
  } else {
    if (
      aula.contextoKind !== "ORGANIZATION" ||
      !contexto.organizationId ||
      !contexto.legacyOrganizationId ||
      aula.contextoOrganizacaoId !==
        contexto.organizationId ||
      aula.contextoLegacyOrganizationId !==
        contexto.legacyOrganizationId ||
      String(aula.contextoTipo ?? "") !==
        String(contexto.organizationType ?? "")
    ) {
      return negarAutorizacao();
    }
  }

  return contexto;
}

export async function validarVinculoSessaoTx(
  tx: Prisma.TransactionClient,
  aula: AulaAoVivo,
  sessao: LiveTransmissaoSessao,
) {
  const contexto =
    await validarAutorizacaoTransmissaoTx(
      tx,
      aula,
      sessao.usuarioId,
    );

  const usuarioAtual =
    await validarContaTransmissaoTx(
        tx,
        sessao.usuarioId,
    );

  const contextoTipo = String(
    contexto.kind === "ORGANIZATION"
      ? contexto.organizationType ?? ""
      : contexto.tipoUsuario,
  );

  const contextoPerfilId =
    contexto.kind === "PERSONAL"
      ? contexto.profileId ??
        contexto.tipoUsuarioId ??
        null
      : null;

  if (
    !usuarioAtual ||
    usuarioAtual.tokenVersion !==
      sessao.tokenVersion ||

    contexto.key !== sessao.contextoKey ||

    contexto.kind !== sessao.contextoKind ||

    contextoTipo !== sessao.contextoTipo ||

    contextoPerfilId !==
      sessao.contextoPerfilId ||

    (contexto.organizationId ?? null) !==
      sessao.contextoOrganizacaoId ||

    (contexto.legacyOrganizationId ?? null) !==
      sessao.contextoLegacyOrganizationId
  ) {
    negarAutorizacao();
  }

  return contexto;
}

async function bloquearAulaTx(
  tx: Prisma.TransactionClient,
  aulaId: string,
) {
  await tx.$queryRaw`
    SELECT "id"
    FROM "AulaAoVivo"
    WHERE "id" = ${aulaId}
    FOR UPDATE
  `;

  const aula = await tx.aulaAoVivo.findUnique({
    where: {
      id: aulaId,
    },
  });

  if (!aula) {
    throw new LiveTransmissaoError(
      "AULA_AO_VIVO_NOT_FOUND",
      404,
      "Live não encontrada.",
    );
  }

  return aula;
}

export async function solicitarRevogacaoTransmissaoTx(
  tx: Prisma.TransactionClient,
  aulaId: string,
  motivo: string,
) {
  const agora = new Date();

  return tx.liveTransmissaoSessao.updateMany({
    where: {
      aulaAoVivoId: aulaId,
      status: {
        in: ["RESERVADA", "ATIVA"],
      },
    },
    data: {
      status: "REVOGACAO_PENDENTE",
      expiraEm: agora,
      revogacaoSolicitadaEm: agora,
      motivoRevogacao: motivo,
      proximaTentativaEm: agora,
    },
  });
}

export async function solicitarRevogacaoSessoesTx(
  tx: Prisma.TransactionClient,
  params: {
    usuarioId?: string;
    organizacaoId?: string;
    motivo: string;
  },
) {
  const usuarioId =
    params.usuarioId?.trim();

  const organizacaoId =
    params.organizacaoId?.trim();

  if (!usuarioId && !organizacaoId) {
    throw new Error(
      "LIVE_REVOGACAO_SEM_ESCOPO"
    );
  }

  const agora = new Date();

  return tx.liveTransmissaoSessao.updateMany({
    where: {
      status: {
        in: ["RESERVADA", "ATIVA"],
      },

      ...(usuarioId
        ? { usuarioId }
        : {}),

      ...(organizacaoId
        ? {
            contextoOrganizacaoId:
              organizacaoId,
          }
        : {}),
    },

    data: {
      status: "REVOGACAO_PENDENTE",
      expiraEm: agora,
      revogacaoSolicitadaEm: agora,
      motivoRevogacao:
        params.motivo,
      proximaTentativaEm: agora,
    },
  });
}

export async function reservarSessaoTransmissao(
  params: {
    aulaId: string;
    usuarioId: string;
    dispositivoId: string;
    tokenVersionAutenticada: number;
  },
) {
  const dispositivoId =
    String(params.dispositivoId ?? "").trim();

  if (
    !dispositivoId ||
    dispositivoId.length > 128
  ) {
    throw new LiveTransmissaoError(
      "LIVE_DISPOSITIVO_INVALIDO",
      400,
      "Identificação do dispositivo inválida.",
    );
  }

  const token = randomBytes(32).toString("hex");
  const sessaoId = randomUUID();

  const resultado =
    await executarTransacaoAutorizacao(
      async (tx) => {
        const aula = await bloquearAulaTx(
          tx,
          params.aulaId,
        );

        const contexto =
          await validarAutorizacaoTransmissaoTx(
            tx,
            aula,
            params.usuarioId,
          );

        const usuarioAutenticado =
        await exigirTokenVersionAutenticadaTx(
            tx,
            params.usuarioId,
            params.tokenVersionAutenticada,
        );

        const atual =
          await tx.liveTransmissaoSessao.findUnique({
            where: {
              aulaAoVivoId: aula.id,
            },
          });

        const agora = new Date();

        if (atual && atual.status !== "REVOGADA") {
          if (
            ["RESERVADA", "ATIVA"].includes(
              atual.status,
            ) &&
            atual.expiraEm <= agora
          ) {
            await solicitarRevogacaoTransmissaoTx(
              tx,
              aula.id,
              "SESSAO_EXPIRADA",
            );

            return {
              ok: false as const,
              code: "LIVE_REVOGACAO_PENDENTE",
            };
          }

          return {
            ok: false as const,
            code: "LIVE_SESSAO_OCUPADA",
          };
        }

        const provisionamentoAnterior =
          await tx.liveIvsProvisionamento.findFirst({
            where: {
              aulaAoVivoId: aula.id,
              status: { not: "REVOGADO" },
            },
            select: { id: true },
          });

        if (provisionamentoAnterior) {
          return {
            ok: false as const,
            code: "LIVE_PROVISIONAMENTO_PENDENTE",
          };
        }

        const data = {
          id: sessaoId,
          usuarioId: params.usuarioId,
          tokenVersion: usuarioAutenticado.tokenVersion,
          dispositivoId,
          tokenHash: hashToken(token),

          contextoKey: contexto.key,
          contextoKind: contexto.kind,

          contextoTipo: String(
            contexto.kind === "ORGANIZATION"
              ? contexto.organizationType
              : contexto.tipoUsuario,
          ),

          contextoPerfilId:
            contexto.kind === "PERSONAL"
              ? contexto.profileId ??
                contexto.tipoUsuarioId ??
                null
              : null,

          contextoOrganizacaoId:
            contexto.organizationId ?? null,

          contextoLegacyOrganizationId:
            contexto.legacyOrganizationId ?? null,

          status: "RESERVADA" as const,

          reservadaEm: agora,
          ativadaEm: null,
          ultimoPingEm: agora,

          expiraEm: new Date(
            agora.getTime() + VALIDADE_RESERVA_MS,
          ),

          revogacaoSolicitadaEm: null,
          revogadaEm: null,
          motivoRevogacao: null,

          ivsChannelArn: aula.ivsChannelArn,
          ivsStreamKeyArn: aula.ivsStreamKeyArn,

          tentativasRevogacao: 0,
          proximaTentativaEm: null,
          revogacaoReservadaAte: null,
          revogacaoReservaId: null,
          ultimoErroRevogacao: null,
        };

        const sessao =
          await tx.liveTransmissaoSessao.upsert({
            where: {
              aulaAoVivoId: aula.id,
            },
            create: {
              ...data,
              aulaAoVivoId: aula.id,
            },
            update: data,
          });

        return {
          ok: true as const,
          sessaoId: sessao.id,
          expiraEm: sessao.expiraEm,
        };
      },
    );

  if (!resultado.ok) {
    throw new LiveTransmissaoError(
      resultado.code,
      409,
      "Existe uma sessão de transmissão ou revogação em andamento.",
    );
  }

  return {
    sessaoId: resultado.sessaoId,
    token,
    expiraEm: resultado.expiraEm,
  };
}

export function conferirCredenciaisSessao(
  sessao: LiveTransmissaoSessao | null,
  params: {
    sessaoId: string;
    usuarioId: string;
    token: string;
  },
): asserts sessao is LiveTransmissaoSessao {
  if (
    !sessao ||
    sessao.id !== params.sessaoId ||
    sessao.usuarioId !== params.usuarioId ||
    !tokenCorreto(
      params.token,
      sessao.tokenHash,
    )
  ) {
    throw new LiveTransmissaoError(
      "LIVE_SESSAO_INVALIDA",
      403,
      "Sessão de transmissão inválida.",
    );
  }
}

export async function ativarSessaoTransmissaoTx(
  tx: Prisma.TransactionClient,
  params: {
    aulaId: string;
    sessaoId: string;
    usuarioId: string;
    token: string;
    tokenVersionAutenticada: number;
    channelArn: string;
    streamKeyArn: string;
  },
) {
  const aula =
    await bloquearAulaTx(
      tx,
      params.aulaId,
    );

  const sessao =
    await tx.liveTransmissaoSessao.findUnique({
      where: {
        aulaAoVivoId: aula.id,
      },
    });

  conferirCredenciaisSessao(
    sessao,
    params,
  );

  await exigirTokenVersionAutenticadaTx(
    tx,
    params.usuarioId,
    params.tokenVersionAutenticada,
    );

  const agora = new Date();

  if (
    sessao.status !== "RESERVADA" ||
    sessao.expiraEm <= agora
  ) {
    throw new LiveTransmissaoError(
      "LIVE_RESERVA_INVALIDA",
      409,
      "A reserva da transmissão expirou ou foi revogada.",
    );
  }

  await validarVinculoSessaoTx(
    tx,
    aula,
    sessao,
  );

  const channelArn =
    params.channelArn.trim();

  const streamKeyArn =
    params.streamKeyArn.trim();

  if (
    !channelArn ||
    !streamKeyArn ||

    sessao.ivsChannelArn !== channelArn ||

    sessao.ivsStreamKeyArn !== streamKeyArn ||

    aula.ivsChannelArn !== channelArn ||

    aula.ivsStreamKeyArn !== streamKeyArn ||

    !aula.ivsIngestEndpoint ||

    !aula.urlStream
  ) {
    throw new LiveTransmissaoError(
      "LIVE_RECURSOS_IVS_INCONSISTENTES",
      409,
      "Os recursos IVS da transmissão não estão corretamente configurados.",
    );
  }

  const atualizada =
    await tx.liveTransmissaoSessao.updateMany({
      where: {
        id: sessao.id,

        status: "RESERVADA",

        expiraEm: {
          gt: agora,
        },
      },

      data: {
        status: "ATIVA",

        ativadaEm: agora,

        ultimoPingEm: agora,

        expiraEm: new Date(
          agora.getTime() +
            VALIDADE_SESSAO_MS,
        ),
      },
    });

  if (atualizada.count !== 1) {
    throw new LiveTransmissaoError(
      "LIVE_RESERVA_ALTERADA",
      409,
      "A reserva da transmissão foi alterada.",
    );
  }

  return {
    sessaoId: sessao.id,

    expiraEm: new Date(
      agora.getTime() +
        VALIDADE_SESSAO_MS,
    ),
  };
}

function validarRecursosSessao(
  aula: AulaAoVivo,
  sessao: LiveTransmissaoSessao,
) {
  if (
    !sessao.ivsChannelArn ||
    !sessao.ivsStreamKeyArn ||

    sessao.ivsChannelArn !==
      aula.ivsChannelArn ||

    sessao.ivsStreamKeyArn !==
      aula.ivsStreamKeyArn ||

    !aula.ivsIngestEndpoint ||
    !aula.urlStream
  ) {
    throw new LiveTransmissaoError(
      "LIVE_RECURSOS_IVS_INCONSISTENTES",
      409,
      "A sessão não corresponde aos recursos atuais da transmissão.",
    );
  }
}

export async function exigirSessaoAtivaTransmissaoTx(
  tx: Prisma.TransactionClient,
  params: {
    aulaId: string;
    sessaoId: string;
    usuarioId: string;
    token: string;
    tokenVersionAutenticada: number;
  },
) {
  const aula =
    await bloquearAulaTx(
      tx,
      params.aulaId,
    );

  const sessao =
    await tx.liveTransmissaoSessao.findUnique({
      where: {
        aulaAoVivoId: aula.id,
      },
    });

  conferirCredenciaisSessao(
    sessao,
    params,
  );

  await exigirTokenVersionAutenticadaTx(
    tx,
    params.usuarioId,
    params.tokenVersionAutenticada,
    );

  if (
    sessao.status !== "ATIVA" ||
    sessao.expiraEm <= new Date()
  ) {
    throw new LiveTransmissaoError(
      "LIVE_SESSAO_REVOGADA",
      403,
      "A sessão de transmissão não está mais autorizada.",
    );
  }

  await validarVinculoSessaoTx(
    tx,
    aula,
    sessao,
  );

  validarRecursosSessao(
    aula,
    sessao,
  );

  return {
    aula,
    sessao,
  };
}

export async function renovarSessaoTransmissao(
  params: {
    aulaId: string;
    sessaoId: string;
    usuarioId: string;
    token: string;
    tokenVersionAutenticada: number;
  },
) {
  const resultado =
    await executarTransacaoAutorizacao(
      async (tx) => {
        const aula = await bloquearAulaTx(
          tx,
          params.aulaId,
        );

        const sessao =
          await tx.liveTransmissaoSessao.findUnique({
            where: {
              aulaAoVivoId: aula.id,
            },
          });

        conferirCredenciaisSessao(
          sessao,
          params,
        );

        await exigirTokenVersionAutenticadaTx(
        tx,
        params.usuarioId,
        params.tokenVersionAutenticada,
        );

        if (sessao.status !== "ATIVA") {
          return {
            ok: false as const,
          };
        }

        const agora = new Date();

        if (sessao.expiraEm <= agora) {
          await solicitarRevogacaoTransmissaoTx(
            tx,
            aula.id,
            "SESSAO_EXPIRADA",
          );

          return {
            ok: false as const,
          };
        }

        try {
            await validarVinculoSessaoTx(
                tx,
                aula,
                sessao,
            );

            validarRecursosSessao(
                aula,
                sessao,
            );
        } catch (error) {
        if (!(error instanceof LiveTransmissaoError)) {
            throw error;
        }

        await solicitarRevogacaoTransmissaoTx(
            tx,
            aula.id,
            error.code,
        );

        return {
            ok: false as const,
        };
        }

        const atualizada =
          await tx.liveTransmissaoSessao.update({
            where: {
              id: sessao.id,
            },
            data: {
              ultimoPingEm: agora,
              expiraEm: new Date(
                agora.getTime() +
                  VALIDADE_SESSAO_MS,
              ),
            },
          });

        return {
          ok: true as const,
          expiraEm: atualizada.expiraEm,
        };
      },
    );

  if (!resultado.ok) {
    throw new LiveTransmissaoError(
      "LIVE_SESSAO_REVOGADA",
      403,
      "A autorização da transmissão expirou ou foi revogada.",
    );
  }

  return {
    expiraEm: resultado.expiraEm,
  };
}

export async function encerrarSessaoTransmissao(
  params: {
    aulaId: string;
    sessaoId: string;
    usuarioId: string;
    token: string;
    tokenVersionAutenticada: number;
  },
) {
  return executarTransacaoAutorizacao(
    async tx => {
      const aula =
        await bloquearAulaTx(
          tx,
          params.aulaId,
        );

      const sessao =
        await tx.liveTransmissaoSessao.findUnique({
          where: {
            aulaAoVivoId: aula.id,
          },
        });

      conferirCredenciaisSessao(
        sessao,
        params,
      );

      await exigirTokenVersionAutenticadaTx(
        tx,
        params.usuarioId,
        params.tokenVersionAutenticada,
        );

      if (
        sessao.status === "REVOGADA" ||
        sessao.status === "REVOGANDO" ||
        sessao.status === "REVOGACAO_PENDENTE"
      ) {
        return {
          ok: true,

          revogacaoSolicitada:
            false,

          status:
            sessao.status,
        };
      }

      const resultado =
        await solicitarRevogacaoTransmissaoTx(
          tx,
          aula.id,
          "ENCERRAMENTO_SOLICITADO_ESTUDIO",
        );

      if (resultado.count !== 1) {
        throw new LiveTransmissaoError(
          "LIVE_SESSAO_ALTERADA",
          409,
          "A sessão foi alterada durante o encerramento.",
        );
      }

      return {
        ok: true,

        revogacaoSolicitada:
          true,

        status:
          "REVOGACAO_PENDENTE",
      };
    },
  );
}

export async function revisarAutorizacaoSessaoTransmissao(
  params: {
    aulaId: string;
    sessaoId: string;
  },
) {
  return executarTransacaoAutorizacao(
    async (tx) => {
      const aula =
        await bloquearAulaTx(
          tx,
          params.aulaId,
        );

      const sessao =
        await tx.liveTransmissaoSessao.findUnique({
          where: {
            aulaAoVivoId: aula.id,
          },
        });

      if (
        !sessao ||
        sessao.id !== params.sessaoId ||
        !["RESERVADA", "ATIVA"]
          .includes(sessao.status)
      ) {
        return {
          revogada: false,
          ignorada: true,
        };
      }

      let motivo: string | null = null;

      if (
        sessao.expiraEm <= new Date()
      ) {
        motivo = "SESSAO_EXPIRADA";
      } else {
        try {
          await validarVinculoSessaoTx(
            tx,
            aula,
            sessao,
          );

          if (
            sessao.status === "ATIVA"
          ) {
            validarRecursosSessao(
              aula,
              sessao,
            );
          }
        } catch (error) {
          if (
            !(error instanceof LiveTransmissaoError)
          ) {
            throw error;
          }

          motivo = error.code;
        }
      }

      if (!motivo) {
        return {
          revogada: false,
          ignorada: false,
        };
      }

      const resultado =
        await solicitarRevogacaoTransmissaoTx(
          tx,
          aula.id,
          motivo,
        );

      return {
        revogada:
          resultado.count === 1,

        ignorada: false,

        motivo,
      };
    },
  );
}