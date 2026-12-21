import {
  executarTransacaoAutorizacao,
} from "./transacaoAutorizacaoService.js";
import {
  obterViewerIdIvs,
} from "./livePlaybackTokenService.js";
import {
  LiveTransmissaoError,
} from "./liveTransmissaoSessaoService.js";
import type { Prisma } from "@prisma/client";

type VerificarAcessoPlaybackTx = (
  aulaId: string,
  usuarioId: string,
  tx: Prisma.TransactionClient,
) => Promise<boolean>;

const VALIDADE_SESSAO_MS = 30_000;

type AutorizarPlaybackParams = {
  aulaId: string;
  usuarioId: string;
  channelArn: string;
  tokenVersionAutenticada: number;
  viewerIdSecret: string;
};

export async function registrarSessaoPlayback(
  params: AutorizarPlaybackParams,
  verificarAcesso: VerificarAcessoPlaybackTx,
) {
  return executarTransacaoAutorizacao(
    async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${params.aulaId}
        FOR UPDATE
      `;

      const agora = new Date();

      const aula =
        await tx.aulaAoVivo.findUnique({
          where: {
            id: params.aulaId,
          },

          select: {
            id: true,
            status: true,
            arquivadoEm: true,
            ivsChannelArn: true,
          },
        });

      if (
        !aula ||
        aula.arquivadoEm ||
        aula.status !== "AO_VIVO" ||
        aula.ivsChannelArn !==
          params.channelArn
      ) {
        throw new LiveTransmissaoError(
          "LIVE_PLAYBACK_INDISPONIVEL",
          409,
          "A transmissão não está disponível.",
        );
      }

      const usuario =
        await tx.usuario.findUnique({
          where: {
            id: params.usuarioId,
          },

          select: {
            id: true,
            verified: true,
            status: true,
            blockedAt: true,
            deletedAt: true,
            tokenVersion: true,
          },
        });

      if (
        !usuario ||
        !usuario.verified ||
        usuario.blockedAt ||
        usuario.deletedAt ||

        String(
          usuario.status ?? ""
        ).toUpperCase() ===
          "BLOQUEADO" ||

        !Number.isSafeInteger(
          params.tokenVersionAutenticada
        ) ||

        usuario.tokenVersion !==
          params.tokenVersionAutenticada
      ) {
        throw new LiveTransmissaoError(
          "LIVE_PLAYBACK_AUTH_INVALIDA",
          403,
          "Sua autenticação não está mais disponível.",
        );
      }

      const autorizado =
        await verificarAcesso(
            params.aulaId,
            params.usuarioId,
            tx,
        );

        if (!autorizado) {
        throw new LiveTransmissaoError(
            "LIVE_ACESSO_NEGADO",
            403,
            "Você não possui acesso a esta transmissão.",
        );
        }

      const viewerId =
        obterViewerIdIvs(
          params.channelArn,
          params.usuarioId,
          params.viewerIdSecret,
        );

      const ultima =
        await tx.livePlaybackSessao.findFirst({
          where: {
            aulaAoVivoId:
              params.aulaId,
            usuarioId:
              params.usuarioId,
            channelArn:
              params.channelArn,
          },
          orderBy: {
            versao: "desc",
          },
        });

      const expiraEm =
        new Date(
          agora.getTime() +
          VALIDADE_SESSAO_MS
        );

      if (
        ultima &&
        ultima.status === "ATIVA" &&
        ultima.expiraEm > agora &&
        ultima.viewerId === viewerId &&
        ultima.tokenVersion ===
          usuario.tokenVersion
      ) {
        const atualizada =
          await tx.livePlaybackSessao.update({
            where: {
              id: ultima.id,
            },
            data: {
              ultimoPingEm: agora,
              expiraEm,
            },
          });

        return {
          sessaoId:
            atualizada.id,
          versaoSessao:
            Number(atualizada.versao),
          expiraEm:
            atualizada.expiraEm,
        };
      }

      await tx.livePlaybackSessao.updateMany({
        where: {
          aulaAoVivoId:
            params.aulaId,
          usuarioId:
            params.usuarioId,
          channelArn:
            params.channelArn,
          status:
            "ATIVA",
        },

        data: {
          status:
            "REVOGACAO_PENDENTE",
          expiraEm: agora,
          revogacaoSolicitadaEm:
            agora,
          motivoRevogacao:
            "NOVA_AUTORIZACAO_PLAYBACK",
          proximaTentativaEm:
            agora,
        },
      });

      const novaVersao =
        (ultima?.versao ?? BigInt(0)) +
        BigInt(1);

      const versaoNumerica =
        Number(novaVersao);

      if (
        !Number.isSafeInteger(
          versaoNumerica
        ) ||

        versaoNumerica < 1 || versaoNumerica > 2147483647
      ) {
        throw new Error(
          "LIVE_PLAYBACK_LIMITE_VERSAO"
        );
      }

      const criada =
        await tx.livePlaybackSessao.create({
          data: {
            aulaAoVivoId:
              params.aulaId,
            usuarioId:
              params.usuarioId,
            channelArn:
              params.channelArn,
            tokenVersion:
              usuario.tokenVersion,
            viewerId,
            versao:
              novaVersao,
            status:
              "ATIVA",
            ultimoPingEm:
              agora,
            expiraEm,
          },
        });

      return {
        sessaoId:
          criada.id,
        versaoSessao:
          versaoNumerica,
        expiraEm:
          criada.expiraEm,
      };
    }
  );
}

type RenovarSessaoPlaybackParams = {
  aulaId: string;
  sessaoId: string;
  usuarioId: string;
  tokenVersionAutenticada: number;
};

export async function renovarSessaoPlayback(
  params: RenovarSessaoPlaybackParams,
  verificarAcesso: VerificarAcessoPlaybackTx,
) {
  const resultado =
    await executarTransacaoAutorizacao(
      async tx => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${params.aulaId}
          FOR UPDATE
        `;

        const agora = new Date();

        const sessao =
          await tx.livePlaybackSessao.findUnique({
            where: {
              id: params.sessaoId,
            },
          });

        if (
          !sessao ||
          sessao.aulaAoVivoId !==
            params.aulaId ||
          sessao.usuarioId !==
            params.usuarioId
        ) {
          return {
            autorizado: false as const,
          };
        }

        if (sessao.status !== "ATIVA") {
          return {
            autorizado: false as const,
          };
        }

        const [aula, usuario] =
          await Promise.all([
            tx.aulaAoVivo.findUnique({
              where: {
                id: params.aulaId,
              },

              select: {
                status: true,
                arquivadoEm: true,
                ivsChannelArn: true,
              },
            }),

            tx.usuario.findUnique({
              where: {
                id: params.usuarioId,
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

        const autorizacaoValida =
          sessao.expiraEm > agora &&
          aula != null &&
          !aula.arquivadoEm &&
          aula.status === "AO_VIVO" &&
          aula.ivsChannelArn ===
            sessao.channelArn &&
          usuario != null &&
          usuario.verified &&
          !usuario.deletedAt &&
          !usuario.blockedAt &&
          String(
            usuario.status ?? ""
          ).toUpperCase() !==
            "BLOQUEADO" &&
          Number.isSafeInteger(
            params.tokenVersionAutenticada
          ) &&
          usuario.tokenVersion ===
            params.tokenVersionAutenticada &&
          sessao.tokenVersion ===
            usuario.tokenVersion;

        const acessoComercialValido =
            autorizacaoValida &&
            await verificarAcesso(
                params.aulaId,
                params.usuarioId,
                tx,
            );

            if (
            !autorizacaoValida ||
            !acessoComercialValido
            ) {
          await tx.livePlaybackSessao.updateMany({
            where: {
              id: sessao.id,
              status: "ATIVA",
            },

            data: {
              status:
                "REVOGACAO_PENDENTE",
              expiraEm: agora,
              revogacaoSolicitadaEm:
                agora,
              motivoRevogacao:
                "PLAYBACK_AUTORIZACAO_ALTERADA",
              proximaTentativaEm:
                agora,
            },
          });

          return {
            autorizado: false as const,
          };
        }

        const expiraEm =
          new Date(
            agora.getTime() +
            VALIDADE_SESSAO_MS
          );

        const atualizada =
          await tx.livePlaybackSessao.updateMany({
            where: {
              id: sessao.id,
              status: "ATIVA",
              expiraEm: {
                gt: agora,
              },
            },

            data: {
              ultimoPingEm: agora,
              expiraEm,
            },
          });

        if (atualizada.count !== 1) {
          return {
            autorizado: false as const,
          };
        }

        return {
          autorizado: true as const,
          sessaoId: sessao.id,
          expiraEm,
        };
      }
    );

  if (!resultado.autorizado) {
    throw new LiveTransmissaoError(
      "LIVE_PLAYBACK_SESSAO_REVOGADA",
      403,
      "Sua autorização de reprodução não está mais disponível.",
    );
  }

  return resultado;
}

export async function solicitarRevogacaoPlayback(
  params: {
    aulaId: string;
    usuarioId: string;
    sessaoId?: string;
    motivo: string;
  },
) {
  return executarTransacaoAutorizacao(
    async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${params.aulaId}
        FOR UPDATE
      `;

      const agora = new Date();

      return tx.livePlaybackSessao.updateMany({
        where: {
          aulaAoVivoId:
            params.aulaId,
          usuarioId:
            params.usuarioId,
          ...(params.sessaoId
            ? {
                id: params.sessaoId,
              }
            : {}),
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
            params.motivo,
          proximaTentativaEm:
            agora,
        },
      });
    }
  );
}