import {
  executarTransacaoAutorizacao,
} from "./transacaoAutorizacaoService.js";

import {
  solicitarRevogacaoTransmissaoTx,
} from "./liveTransmissaoSessaoService.js";

import { prisma } from "../prisma.js";

export type CanalIvsEncontrado = {
  channelArn: string;
  streamKeyArn: string | null;
  nomeCanal: string;
  aulaId: string;
  sessaoId: string;
  provisionamentoId: string;
};

export interface GatewayReconciliacaoIvs {
  localizarCanais(
    params: {
      nomeCanal: string;
      aulaId: string;
      sessaoId: string;
      provisionamentoId: string;
    },
  ): Promise<CanalIvsEncontrado[]>;
}

export async function reconciliarProvisionamentoIvs(
  alvo: {
    aulaId: string;
    provisionamentoId: string;
  },

  gateway: GatewayReconciliacaoIvs,
) {
  const registro =
    await prisma.liveIvsProvisionamento.findUnique({
      where: {
        id: alvo.provisionamentoId,
      },
    });

  if (
    !registro ||

    registro.aulaAoVivoId !==
      alvo.aulaId ||

    registro.status !==
      "RECONCILIACAO_PENDENTE"
  ) {
    return {
      reconciliado: false,
      motivo: "NAO_APLICAVEL",
    };
  }

  if (
    registro.operacaoReservadaAte &&

    registro.operacaoReservadaAte >
      new Date()
  ) {
    return {
      reconciliado: false,
      motivo: "OPERACAO_ANTERIOR_EM_ANDAMENTO",
    };
  }

  if (
    registro.proximaTentativaEm &&

    registro.proximaTentativaEm >
      new Date()
  ) {
    return {
      reconciliado: false,
      motivo: "AGUARDANDO_NOVA_TENTATIVA",
    };
  }

  let encontrados:
    CanalIvsEncontrado[];

    try {
    encontrados =
        await gateway.localizarCanais({
        nomeCanal:
            registro.nomeCanal,

        aulaId:
            registro.aulaAoVivoId,

        sessaoId:
            registro.sessaoId,

        provisionamentoId:
            registro.id,
        });

    } catch {
    await executarTransacaoAutorizacao(
        async tx => {
        await tx.$queryRaw`
            SELECT "id"
            FROM "AulaAoVivo"
            WHERE "id" = ${registro.aulaAoVivoId}
            FOR UPDATE
        `;

        await tx.liveIvsProvisionamento.updateMany({
            where: {
                id: registro.id,

                aulaAoVivoId:
                    registro.aulaAoVivoId,

                sessaoId:
                    registro.sessaoId,

                operacaoReservaId:
                    registro.operacaoReservaId,

                status:
                    "RECONCILIACAO_PENDENTE",

                atualizadoEm:
                    registro.atualizadoEm,
                },

            data: {
            ultimoErro:
                "IVS_CONSULTA_RECONCILIACAO_FALHOU",

            proximaTentativaEm:
                new Date(
                Date.now() + 60_000
                ),
            },
        });
        },
    );

    return {
        reconciliado: false,

        motivo:
        "IVS_CONSULTA_RECONCILIACAO_FALHOU",
    };
    }

  return executarTransacaoAutorizacao(
    async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${alvo.aulaId}
        FOR UPDATE
      `;

      const atual =
        await tx.liveIvsProvisionamento.findUnique({
          where: {
            id: registro.id,
          },
        });

      if (
        !atual ||

        atual.aulaAoVivoId !==
          registro.aulaAoVivoId ||

        atual.sessaoId !==
          registro.sessaoId ||

        atual.nomeCanal !==
          registro.nomeCanal ||

        atual.operacaoReservaId !==
        registro.operacaoReservaId ||

        atual.atualizadoEm.getTime() !==
        registro.atualizadoEm.getTime() ||

        atual.status !==
        "RECONCILIACAO_PENDENTE"
      ) {
        return {
          reconciliado: false,
          motivo: "REGISTRO_ALTERADO",
        };
      }

      const agora =
        new Date();

      if (
        atual.operacaoReservadaAte &&

        atual.operacaoReservadaAte >
            agora
        ) {
        return {
            reconciliado: false,
            motivo: "OPERACAO_ANTERIOR_EM_ANDAMENTO",
        };
        }

        if (
        atual.proximaTentativaEm &&

        atual.proximaTentativaEm >
            agora
        ) {
        return {
            reconciliado: false,
            motivo: "AGUARDANDO_NOVA_TENTATIVA",
        };
        }

      async function adiar(motivo: string) {
        await tx.liveIvsProvisionamento.update({
          where: {
            id: atual!.id,
          },

          data: {
            ultimoErro: motivo,

            proximaTentativaEm:
              new Date(
                agora.getTime() + 60_000
              ),
          },
        });

        return {
          reconciliado: false,
          motivo,
        };
      }

      if (encontrados.length === 0) {
        return adiar(
          "IVS_CANAL_AINDA_NAO_LOCALIZADO"
        );
      }

      if (encontrados.length !== 1) {
        return adiar(
          "IVS_MULTIPLOS_CANAIS_ENCONTRADOS"
        );
      }

      const canal =
        encontrados[0];

      if (
        !canal.channelArn ||

        canal.nomeCanal !==
          atual.nomeCanal ||

        canal.aulaId !==
          atual.aulaAoVivoId ||

        canal.sessaoId !==
          atual.sessaoId ||

        canal.provisionamentoId !==
          atual.id
      ) {
        return adiar(
          "IVS_PROPRIEDADE_INCONSISTENTE"
        );
      }

      if (
        (
          atual.ivsChannelArn &&
          atual.ivsChannelArn !==
            canal.channelArn
        ) ||

        (
          atual.ivsStreamKeyArn &&
          canal.streamKeyArn &&
          atual.ivsStreamKeyArn !==
            canal.streamKeyArn
        )
      ) {
        return adiar(
          "IVS_RECURSOS_INCONSISTENTES"
        );
      }

      const chaveArn =
        canal.streamKeyArn ??
        atual.ivsStreamKeyArn ??
        null;

      const recursoDeOutroRegistro =
        await tx.liveIvsProvisionamento.findFirst({
          where: {
            id: {
              not: atual.id,
            },

            OR: [
              {
                ivsChannelArn:
                  canal.channelArn,
              },

              ...(chaveArn
                ? [{
                    ivsStreamKeyArn:
                      chaveArn,
                  }]
                : []),
            ],
          },

          select: {
            id: true,
          },
        });

      if (recursoDeOutroRegistro) {
        return adiar(
          "IVS_RECURSO_DE_OUTRA_GERACAO"
        );
      }

      await tx.liveIvsProvisionamento.update({
        where: {
          id: atual.id,
        },

        data: {
          ivsChannelArn:
            canal.channelArn,

          ivsStreamKeyArn:
            chaveArn,

          status:
            "REVOGACAO_PENDENTE",

          operacaoReservaId:
            null,

          operacaoReservadaAte:
            null,

          proximaTentativaEm:
            agora,

          ultimoErro:
            null,
        },
      });

      const sessao =
        await tx.liveTransmissaoSessao.findUnique({
          where: {
            aulaAoVivoId:
              atual.aulaAoVivoId,
          },
        });

      if (sessao?.id === atual.sessaoId) {
        await solicitarRevogacaoTransmissaoTx(
          tx,
          atual.aulaAoVivoId,
          "IVS_RECURSOS_RECONCILIADOS",
        );
      }

      return {
        reconciliado: true,
        motivo: "RECURSOS_LOCALIZADOS",
      };
    },
  );
}