import type {
  Prisma,
} from "@prisma/client";
import {
  executarTransacaoAutorizacao,
} from "./transacaoAutorizacaoService.js";

export type GravacaoReplayIdentificada = {
  provisionamentoId: string | null;
  channelArn: string;
  recordingId: string;
  bucket: string;
  masterKey: string;
  duracaoSegundos: number;
  iniciouEm: Date;
  finalizouEm: Date;
};

export function organizarPartesReplay(
  gravacoes: GravacaoReplayIdentificada[],
  bucketEsperado: string,
) {
  if (
    !bucketEsperado.trim() ||
    !gravacoes.length
  ) {
    throw new Error(
      "REPLAY_GRAVACOES_NAO_IDENTIFICADAS"
    );
  }

  const chaves = new Set<string>();

  for (const gravacao of gravacoes) {
    const arn =
      /^arn:aws:ivs:([a-z0-9-]+):(\d{12}):channel\/([a-zA-Z0-9-]+)$/
        .exec(gravacao.channelArn);

    if (!arn) {
      throw new Error(
        "REPLAY_CANAL_INVALIDO"
      );
    }

    const prefixo = `ivs/v1/${arn[2]}/${arn[3]}/`;

    const componentes = gravacao.masterKey.split("/");

    if (
      gravacao.bucket !== bucketEsperado ||
      !gravacao.recordingId ||
      !gravacao.masterKey.startsWith(prefixo) ||
      !gravacao.masterKey.endsWith(
        `/${gravacao.recordingId}/media/hls/master.m3u8`
      ) ||
      componentes.some(
        item =>
          !item ||
          item === "." ||
          item === ".."
      ) ||
      /[\\?#%]/.test(
        gravacao.masterKey
      )
    ) {
      throw new Error(
        "REPLAY_OBJETO_INVALIDO"
      );
    }

    if (
      !Number.isFinite(
        gravacao.duracaoSegundos
      ) ||
      gravacao.duracaoSegundos <= 0 ||
      gravacao.duracaoSegundos > 86400 ||
      !Number.isFinite(
        gravacao.iniciouEm.getTime()
      ) ||
      !Number.isFinite(
        gravacao.finalizouEm.getTime()
      ) ||
      gravacao.finalizouEm <=
        gravacao.iniciouEm
    ) {
      throw new Error(
        "REPLAY_DURACAO_INVALIDA"
      );
    }

    const chave = `${gravacao.bucket}:${gravacao.masterKey}`;

    if (chaves.has(chave)) {
      throw new Error(
        "REPLAY_GRAVACAO_DUPLICADA"
      );
    }

    chaves.add(chave);
  }

  const ordenadas =
    [...gravacoes].sort(
      (a, b) =>
        a.iniciouEm.getTime() -
        b.iniciouEm.getTime() ||
        a.masterKey.localeCompare(
          b.masterKey
        )
    );

  let duracaoTotal = 0;

  const partes =
    ordenadas.map((gravacao, index) => {
      const inicioSegundos = duracaoTotal;
      duracaoTotal += gravacao.duracaoSegundos;

      return {
        ...gravacao,
        ordem: index + 1,
        inicioSegundos,
      };
    });

  if (duracaoTotal > 86400) {
    throw new Error(
      "REPLAY_DURACAO_TOTAL_EXCEDIDA"
    );
  }

  return {
    partes,
    duracaoTotalSegundos: duracaoTotal,
  };
}

export async function buscarDuracaoOficialReplay(
  db: Prisma.TransactionClient,
  aulaId: string,
): Promise<number | null> {
  const partes =
    await db.aulaAoVivoReplayParte.findMany({
      where: {
        aulaAoVivoId: aulaId,
      },
      orderBy: {
        ordem: "asc",
      },
      select: {
        ordem: true,
        inicioSegundos: true,
        duracaoSegundos: true,
      },
    });

  if (!partes.length) {
    return null;
  }

  let total = 0;

  for (
    let i = 0;
    i < partes.length;
    i++
  ) {
    const parte =
      partes[i];

    if (
      parte.ordem !== i + 1 ||
      !Number.isFinite(
        parte.duracaoSegundos
      ) ||
      parte.duracaoSegundos <= 0 ||
      !Number.isFinite(
        parte.inicioSegundos
      ) ||
      Math.abs(
        parte.inicioSegundos - total
      ) > 0.01
    ) {
      throw new Error(
        "REPLAY_DURACAO_OFICIAL_INVALIDA"
      );
    }

    total += parte.duracaoSegundos;
  }

  if (
    !Number.isFinite(total) ||
    total <= 0 ||
    total > 86400
  ) {
    throw new Error(
      "REPLAY_DURACAO_OFICIAL_INVALIDA"
    );
  }

  return total;
}

export async function persistirPartesReplay(
  params: {
    aulaId: string;

    channelArnEsperado: string;

    finalizouEmEsperado: Date;

    bucket: string;

    gravacoes:
      GravacaoReplayIdentificada[];
  },
) {
  const organizado =
    organizarPartesReplay(
      params.gravacoes,
      params.bucket,
    );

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

      if (
        !aula ||

        aula.status !== "FINALIZADA" ||

        !aula.gravacaoAtiva ||

        aula.ivsChannelArn !==
          params.channelArnEsperado ||

        aula.finalizouEm?.getTime() !==
          params.finalizouEmEsperado.getTime()
      ) {
        throw new Error(
          "REPLAY_AULA_ALTERADA"
        );
      }

      const validade =
        params.finalizouEmEsperado.getTime() +
        7 * 24 * 60 * 60 * 1000;

      if (Date.now() >= validade) {
        throw new Error(
          "REPLAY_EXPIRADO"
        );
      }

      const provisionamentos =
        await tx.liveIvsProvisionamento.findMany({
          where: {
            aulaAoVivoId: aula.id,
          },

          select: {
            id: true,
            ivsChannelArn: true,
            recordingConfigurationArn: true,
            status: true,
          },
        });

      const canaisEsperados = new Set<string>([
        params.channelArnEsperado,

        ...provisionamentos
            .filter(
            item =>
                item.recordingConfigurationArn != null &&
                item.ivsChannelArn != null
            )
            .map(item => item.ivsChannelArn!),
        ]);

        if (
        provisionamentos.some(
            item => item.status !== "REVOGADO"
        )
        ) {
        throw new Error(
            "REPLAY_TRANSMISSAO_AINDA_PENDENTE"
        );
        }

        const canaisRecebidos = new Set(
        organizado.partes.map(
            parte => parte.channelArn
        )
        );

        if (
        canaisEsperados.size !== canaisRecebidos.size ||

        [...canaisEsperados].some(
            canal => !canaisRecebidos.has(canal)
        )
        ) {
        throw new Error(
            "REPLAY_CONJUNTO_DE_CANAIS_INCOMPLETO"
        );
        }

      for (
        const parte of
        organizado.partes
      ) {
        if (parte.provisionamentoId) {
          const correspondente =
            provisionamentos.find(
              item =>
                item.id ===
                  parte.provisionamentoId &&

                item.ivsChannelArn ===
                  parte.channelArn &&

                item.recordingConfigurationArn != null
            );

          if (!correspondente) {
            throw new Error(
              "REPLAY_PROVISIONAMENTO_INCONSISTENTE"
            );
          }

        } else if (
          parte.channelArn !==
            aula.ivsChannelArn
        ) {
          throw new Error(
            "REPLAY_CANAL_LEGADO_INVALIDO"
          );
        }
      }

      const existentes =
        await tx.aulaAoVivoReplayParte.findMany({
          where: {
            aulaAoVivoId: aula.id,
          },

          orderBy: {
            ordem: "asc",
          },
        });

      if (existentes.length) {
        const correspondem =
          existentes.length ===
            organizado.partes.length &&

          existentes.every(
            (parte, index) => {
              const nova =
                organizado.partes[index];

              return (
                parte.masterKey ===
                  nova.masterKey &&

                parte.bucket ===
                  nova.bucket &&

                parte.channelArn ===
                  nova.channelArn &&

                parte.ordem ===
                  nova.ordem &&

                Math.abs(
                  parte.duracaoSegundos -
                  nova.duracaoSegundos
                ) <= 0.01 &&

                Math.abs(
                  parte.inicioSegundos -
                  nova.inicioSegundos
                ) <= 0.01
              );
            }
          );

        if (!correspondem) {
          throw new Error(
            "REPLAY_PARTES_PUBLICADAS_DIVERGENTES"
          );
        }

      } else {
        await tx.aulaAoVivoReplayParte.createMany({
          data:
            organizado.partes.map(
              parte => ({
                ...parte,

                aulaAoVivoId:
                  aula.id,
              })
            ),
        });
      }

      const primeira =
        organizado.partes[0];

      const atualizada =
        await tx.aulaAoVivo.update({
          where: {
            id: aula.id,
          },

          data: {
            ivsRecordingId:
              primeira.recordingId,

            replayDisponivel:
              true,

            ivsRecordingStatus:
              "DISPONIVEL",
          },
        });

      return {
        aula: atualizada,
        duracaoTotalSegundos:
          organizado.duracaoTotalSegundos,
        totalPartes:
          organizado.partes.length,
      };
    }
  );
}