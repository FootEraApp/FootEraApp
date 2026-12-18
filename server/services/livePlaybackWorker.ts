import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import {
  executarTransacaoAutorizacao,
} from "./transacaoAutorizacaoService.js";
import type {
  GatewayRevogacaoPlayback,
} from "./livePlaybackRevogacaoService.js";
import type { Prisma } from "@prisma/client";

const RESERVA_MS = 120_000;
const RETRY_MS = 10_000;

type VerificarAcesso = (
  aulaId: string,
  usuarioId: string,
  tx: Prisma.TransactionClient,
) => Promise<boolean>;

export async function revisarSessaoPlayback(
  sessaoId: string,
  verificarAcesso: VerificarAcesso,
) {
  const inicial =
    await prisma.livePlaybackSessao.findUnique({
      where: {
        id: sessaoId,
      },
    });

  if (
    !inicial ||
    inicial.status !== "ATIVA"
  ) {
    return false;
  }

  return executarTransacaoAutorizacao(
    async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${inicial.aulaAoVivoId}
        FOR UPDATE
      `;

      const sessao =
        await tx.livePlaybackSessao.findUnique({
          where: {
            id: sessaoId,
          },
        });

      if (
        !sessao ||
        sessao.status !== "ATIVA"
      ) {
        return false;
      }

      const agora = new Date();

      const [aula, usuario] =
        await Promise.all([
          tx.aulaAoVivo.findUnique({
            where: {
              id: sessao.aulaAoVivoId,
            },

            select: {
              status: true,
              arquivadoEm: true,
              ivsChannelArn: true,
            },
          }),

          tx.usuario.findUnique({
            where: {
              id: sessao.usuarioId,
            },

            select: {
              verified: true,
              blockedAt: true,
              deletedAt: true,
              status: true,
              tokenVersion: true,
            },
          }),
        ]);

      const invalida =
        sessao.expiraEm <= agora ||
        !aula ||
        aula.arquivadoEm != null ||
        aula.status !== "AO_VIVO" ||
        aula.ivsChannelArn !==
            sessao.channelArn ||
        !usuario ||
        !usuario.verified ||
        usuario.blockedAt != null ||
        usuario.deletedAt != null ||
        String(
            usuario.status ?? ""
        ).toUpperCase() ===
            "BLOQUEADO" ||
        usuario.tokenVersion !== sessao.tokenVersion;

        const acessoComercialValido =
        !invalida &&
        await verificarAcesso(
            sessao.aulaAoVivoId,
            sessao.usuarioId,
            tx,
        );

      if (
        !invalida &&
        acessoComercialValido
      ) {
        return false;
      }

      const alterada =
        await tx.livePlaybackSessao.updateMany({
          where: {
            id: sessao.id,
            status:
              "ATIVA",
          },

          data: {
            status:
              "REVOGACAO_PENDENTE",
            expiraEm:
              agora,
            revogacaoSolicitadaEm:
              agora,
            motivoRevogacao:
              "MONITOR_PLAYBACK_AUTORIZACAO_INVALIDA",
            proximaTentativaEm:
              agora,
          },
        });

      return alterada.count === 1;
    }
  );
}

export async function processarRevogacaoPlayback(
  sessaoId: string,
  gateway: GatewayRevogacaoPlayback,
) {
  const reservaId =
    randomUUID();

  const agora =
    new Date();

  const reserva =
    await executarTransacaoAutorizacao(
      async tx => {
        const sessao =
          await tx.livePlaybackSessao.findUnique({
            where: {
              id: sessaoId,
            },
          });

        if (!sessao) {
          return null;
        }

        const versao =
          Number(sessao.versao);

        if (
        !Number.isSafeInteger(versao) ||
        versao < 1 ||
        versao > 2147483647 ||
        !sessao.viewerId
        ) {
        throw new Error(
            "LIVE_PLAYBACK_REVOGACAO_INVALIDA"
        );
        }

        const adquirida =
          await tx.livePlaybackSessao.updateMany({
            where: {
              id: sessaoId,
              OR: [
                {
                  status:
                    "REVOGACAO_PENDENTE",
                  OR: [
                    {
                      proximaTentativaEm:
                        null,
                    },
                    {
                      proximaTentativaEm: {
                        lte: agora,
                      },
                    },
                  ],
                },
                {
                  status:
                    "REVOGANDO",
                  revogacaoReservadaAte: {
                    lte: agora,
                  },
                },
              ],
            },

            data: {
              status:
                "REVOGANDO",
              revogacaoReservaId:
                reservaId,
              revogacaoReservadaAte:
                new Date(
                  agora.getTime() +
                  RESERVA_MS
                ),
              tentativas: {
                increment: 1,
              },
            },
          });

        if (adquirida.count !== 1) {
          return null;
        }

        return {
          channelArn:
            sessao.channelArn,
          viewerId:
            sessao.viewerId,
          versao,
        };
      }
    );

  if (!reserva) {
    return {
      processada: false,
      revogada: false,
    };
  }

  try {
    await gateway.revogar(
      reserva.channelArn,
      reserva.viewerId,
      reserva.versao,
    );

  } catch {
    await prisma.livePlaybackSessao.updateMany({
      where: {
        id: sessaoId,
        status:
          "REVOGANDO",
        revogacaoReservaId:
          reservaId,
      },

      data: {
        status:
          "REVOGACAO_PENDENTE",
        proximaTentativaEm:
          new Date(
            Date.now() + RETRY_MS
          ),
        revogacaoReservaId:
          null,
        revogacaoReservadaAte:
          null,
      },
    });

    return {
      processada: true,
      revogada: false,
    };
  }

  const confirmada =
    await prisma.livePlaybackSessao.updateMany({
      where: {
        id: sessaoId,
        status:
          "REVOGANDO",
        revogacaoReservaId:
          reservaId,
      },

      data: {
        status:
          "REVOGADA",
        revogadaEm:
          new Date(),
        revogacaoReservaId:
          null,
        revogacaoReservadaAte:
          null,
        proximaTentativaEm:
          null,
      },
    });

  return {
    processada: true,
    revogada:
      confirmada.count === 1,
  };
}