import { randomUUID } from "node:crypto";
import { prisma } from "../prisma.js";
import {
  executarTransacaoAutorizacao,
} from "./transacaoAutorizacaoService.js";
import {
  revogarRecursosIvs,
  type GatewayRevogacaoIvs,
} from "./ivsRevogacaoService.js";

const VALIDADE_RESERVA_MS = 120_000;

type ProcessarParams = {
  aulaId: string;
  sessaoId: string;
};

async function confirmarAmbienteWorkerQa() {
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.FOOTERA_QA_EVENTOS !== "true" ||
    process.env.IVS_OPERACOES_REAIS_HABILITADAS !== "false" ||
    process.env.ENABLE_LIVE_TRANSMISSAO_SCHEDULER !== "false" ||
    process.env.ENABLE_ACCOUNT_PURGE !== "false"
    ) {
    throw new Error(
      "LIVE_WORKER_SOMENTE_QA"
    );
  }

  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    url.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1"]
      .includes(url.hostname) ||
    url.port !== "5433" ||
    url.pathname !== "/footera_billing_qa"
  ) {
    throw new Error(
      "LIVE_WORKER_BANCO_INVALIDO"
    );
  }

  const bancos =
    await prisma.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  if (
    bancos[0]?.nome !==
      "footera_billing_qa"
  ) {
    throw new Error(
      "LIVE_WORKER_BANCO_INVALIDO"
    );
  }
}

export async function processarRevogacaoTransmissaoQa(
  params: ProcessarParams,
  gateway: GatewayRevogacaoIvs,
) {
  await confirmarAmbienteWorkerQa();

  const reservaId = randomUUID();

  // Etapa 1: adquirir a operacao no banco.
  const reserva =
    await executarTransacaoAutorizacao(
      async tx => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${params.aulaId}
          FOR UPDATE
        `;

        const aula =
          await tx.aulaAoVivo.findUnique({
            where: {
              id: params.aulaId,
            },
          });

        const sessao =
          await tx.liveTransmissaoSessao.findUnique({
            where: {
              aulaAoVivoId: params.aulaId,
            },
          });

        if (
          !aula ||
          !sessao ||
          sessao.id !== params.sessaoId ||
          sessao.status !== "REVOGACAO_PENDENTE"
        ) {
          return null;
        }

        const provisionamento =
        await tx.liveIvsProvisionamento.findUnique({
            where: {
            sessaoId: sessao.id,
            },

            select: {
            id: true,
            },
        });

        if (provisionamento) {
        throw new Error(
            "LIVE_WORKER_QA_NAO_PROCESSA_PROVISIONAMENTO"
        );
        }

        const agora = new Date();

        if (
          sessao.proximaTentativaEm &&
          sessao.proximaTentativaEm > agora
        ) {
          return null;
        }

        // Esta implementacao aceita somente
        // fixtures ficticias do Grupo 3.

        if (
          aula.titulo !==
            `[QA-GRUPO3] Sessao ${aula.id}` ||

          aula.streamKey !== null ||

          aula.acessoPago ||

          aula.gravacaoAtiva ||

          sessao.ivsChannelArn !==
            aula.ivsChannelArn ||

          sessao.ivsStreamKeyArn !==
            aula.ivsStreamKeyArn ||

          (
            sessao.ivsChannelArn !== null &&
            sessao.ivsChannelArn !==
              `QA-CHANNEL-${aula.id}`
          ) ||

          (
            sessao.ivsStreamKeyArn !== null &&
            ![
              `QA-KEY-${aula.id}`,
              `QA-KEY-NOVA-${aula.id}`,
            ].includes(
              sessao.ivsStreamKeyArn
            )
          )
        ) {
          throw new Error(
            "LIVE_WORKER_RECURSOS_QA_INVALIDOS"
          );
        }

        const atualizada =
          await tx.liveTransmissaoSessao.updateMany({
            where: {
              id: sessao.id,
              status: "REVOGACAO_PENDENTE",
            },

            data: {
              status: "REVOGANDO",

              revogacaoReservaId:
                reservaId,

              revogacaoReservadaAte:
                new Date(
                  agora.getTime() +
                  VALIDADE_RESERVA_MS
                ),

              tentativasRevogacao: {
                increment: 1,
              },
            },
          });

        if (atualizada.count !== 1) {
          return null;
        }

        return {
          sessaoId: sessao.id,

          channelArn:
            sessao.ivsChannelArn,

          streamKeyArn:
            sessao.ivsStreamKeyArn,
        };
      },
    );

  if (!reserva) {
    return {
      processada: false,
      revogada: false,
      ignorada: true,
    };
  }

  try {
    if (
        reserva.streamKeyArn &&
        !reserva.channelArn
    ) {
        throw new Error(
        "IVS_REVOGACAO_RECURSOS_INCOMPLETOS"
        );
    }

    if (
        reserva.channelArn &&
        reserva.streamKeyArn
    ) {
        await revogarRecursosIvs(
        {
            channelArn:
            reserva.channelArn,

            streamKeyArn:
            reserva.streamKeyArn,
        },
        gateway,
        );
    } else if (reserva.channelArn) {
        // Fixture QA com canal preservado,
        // mas sem uma nova chave provisionada.

        await gateway.interromperStream(
        reserva.channelArn,
        );

        if (
        await gateway.streamAtiva(
            reserva.channelArn,
        )
        ) {
        throw new Error(
            "IVS_STREAM_AINDA_ATIVA"
        );
        }
    }
    } catch {
    await executarTransacaoAutorizacao(
      async tx => {
        await tx.liveTransmissaoSessao.updateMany({
          where: {
            id: reserva.sessaoId,
            status: "REVOGANDO",
            revogacaoReservaId: reservaId,
          },

          data: {
            status: "REVOGACAO_PENDENTE",

            revogacaoReservaId: null,

            revogacaoReservadaAte: null,

            proximaTentativaEm:
              new Date(
                Date.now() + 5_000
              ),

            ultimoErroRevogacao:
              "IVS_REVOGACAO_SIMULADA_FALHOU",
          },
        });
      },
    );

    return {
      processada: true,
      revogada: false,
      ignorada: false,
    };
  }

  // Etapa 3: confirmar a operacao no PostgreSQL.

  return executarTransacaoAutorizacao(
    async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${params.aulaId}
        FOR UPDATE
      `;

      const aula =
        await tx.aulaAoVivo.findUnique({
          where: {
            id: params.aulaId,
          },
        });

      const sessao =
        await tx.liveTransmissaoSessao.findUnique({
          where: {
            aulaAoVivoId: params.aulaId,
          },
        });

      if (
        !aula ||
        !sessao ||
        sessao.id !== reserva.sessaoId ||
        sessao.status !== "REVOGANDO" ||
        sessao.revogacaoReservaId !== reservaId
      ) {
        return {
          processada: true,
          revogada: false,
          ignorada: true,
        };
      }

      if (
        aula.ivsChannelArn !==
          reserva.channelArn ||

        aula.ivsStreamKeyArn !==
          reserva.streamKeyArn ||

        sessao.ivsChannelArn !==
          reserva.channelArn ||

        sessao.ivsStreamKeyArn !==
          reserva.streamKeyArn ||

        aula.streamKey !== null
      ) {
        throw new Error(
          "LIVE_RECURSOS_ALTERADOS_DURANTE_REVOGACAO"
        );
      }

      await tx.aulaAoVivo.update({
        where: {
          id: aula.id,
        },

        data: {
          streamKey: null,

          ivsStreamKeyArn: null,
        },
      });

      const atualizada =
        await tx.liveTransmissaoSessao.updateMany({
          where: {
            id: sessao.id,
            status: "REVOGANDO",
            revogacaoReservaId: reservaId,
          },

          data: {
            status: "REVOGADA",

            revogadaEm: new Date(),

            ivsStreamKeyArn: null,

            revogacaoReservaId: null,

            revogacaoReservadaAte: null,

            proximaTentativaEm: null,

            ultimoErroRevogacao: null,
          },
        });

      if (atualizada.count !== 1) {
        throw new Error(
          "LIVE_REVOGACAO_RESERVA_ALTERADA"
        );
      }

      return {
        processada: true,
        revogada: true,
        ignorada: false,
      };
    },
  );
}