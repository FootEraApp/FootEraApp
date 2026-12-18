import assert from "node:assert/strict";

import {
  randomUUID,
} from "node:crypto";

import {
  prisma,
} from "../lib/prisma.js";

import {
  persistirPartesReplay,
  buscarDuracaoOficialReplay,
  type GravacaoReplayIdentificada,
} from "../services/liveReplayPartesService.js";

let total = 0;

function pass(nome: string) {
  total++;

  console.log(
    `[PASS] ${nome}`
  );
}

async function main() {
  assert.equal(
    process.env.NODE_ENV,
    "test",
  );

  assert.equal(
    process.env.FOOTERA_QA_EVENTOS,
    "true",
  );

  assert.equal(
    process.env.IVS_OPERACOES_REAIS_HABILITADAS,
    "false",
  );

  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  assert.ok(
    ["localhost", "127.0.0.1"]
      .includes(url.hostname)
  );

  assert.equal(
    url.port,
    "5433",
  );

  assert.equal(
    url.pathname,
    "/footera_billing_qa",
  );

  const banco =
    await prisma.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa",
  );

  pass(
    "Ambiente QA confirmado"
  );

  const usuarioId =
    String(
      process.env.QA_LIVE_USUARIO_ID ?? ""
    ).trim();

  assert.ok(usuarioId);

  await prisma.usuario.findUniqueOrThrow({
    where: {
      id: usuarioId,
    },
  });

  const aulaId = randomUUID();

  const canalId =
    `QA${aulaId.replace(/-/g, "")}`;

  const channelArn =
    `arn:aws:ivs:us-east-1:123456789012:channel/${canalId}`;

  const bucket =
    "footera-user-content";

  const agora =
    new Date();

  const inicio =
    new Date(
      agora.getTime() -
      1800_000
    );

  let criada = false;

  try {
    await prisma.aulaAoVivo.create({
      data: {
        id: aulaId,

        titulo:
          `QA_REPLAY_${aulaId}`,

        criadorUsuarioId:
          usuarioId,

        status:
          "FINALIZADA",

        dataInicio:
          inicio,

        dataFim:
          agora,

        iniciouEm:
          inicio,

        finalizouEm:
          agora,

        acessoPago:
          false,

        precoAcesso:
          0,

        chatAtivo:
          false,

        gravacaoAtiva:
          true,

        replayDisponivel:
          false,

        ivsChannelArn:
          channelArn,

        ivsRecordingStatus:
          "PROCESSANDO",

        ivsRecordingConfigurationArn:
          "arn:aws:ivs:us-east-1:123456789012:recording-configuration/QA",
      },
    });

    criada = true;

    pass(
      "Aula exclusiva criada"
    );

    function gravacao(
      id: string,
      inicioSegundos: number,
      duracao: number,
    ): GravacaoReplayIdentificada {
      return {
        provisionamentoId:
          null,

        channelArn,

        recordingId:
          id,

        bucket,

        masterKey:
          `ivs/v1/123456789012/${canalId}/2026/12/10/10/00/${id}/media/hls/master.m3u8`,

        iniciouEm:
          new Date(
            inicio.getTime() +
            inicioSegundos * 1000
          ),

        finalizouEm:
          new Date(
            inicio.getTime() +
            (inicioSegundos + duracao) * 1000
          ),

        duracaoSegundos:
          duracao,
      };
    }

    const primeira =
      gravacao(
        "gravacaoQA1",
        0,
        600,
      );

    const segunda =
      gravacao(
        "gravacaoQA2",
        660,
        900,
      );

    const params = {
      aulaId,

      channelArnEsperado:
        channelArn,

      finalizouEmEsperado:
        agora,

      bucket,

      gravacoes: [
        segunda,
        primeira,
      ],
    };

    assert.equal(
      await buscarDuracaoOficialReplay(
        prisma,
        aulaId,
      ),

      null,
    );

    pass(
      "Aula sem partes nao possui duracao oficial"
    );

    const publicado =
      await persistirPartesReplay(
        params
      );

    assert.equal(
      publicado.totalPartes,
      2,
    );

    assert.equal(
      publicado.duracaoTotalSegundos,
      1500,
    );

    pass(
      "Duas gravacoes persistidas"
    );

    const partes =
      await prisma.aulaAoVivoReplayParte.findMany({
        where: {
          aulaAoVivoId:
            aulaId,
        },

        orderBy: {
          ordem: "asc",
        },
      });

    assert.equal(
      partes.length,
      2,
    );

    assert.deepEqual(
      partes.map(
        parte =>
          parte.inicioSegundos
      ),

      [0, 600],
    );

    pass(
      "Posicoes acumuladas persistidas"
    );

    assert.equal(
      await buscarDuracaoOficialReplay(
        prisma,
        aulaId,
      ),

      1500,
    );

    pass(
      "Duracao oficial recuperada do PostgreSQL"
    );

    assert.equal(
      publicado.aula.replayDisponivel,
      true,
    );

    assert.equal(
      publicado.aula.ivsRecordingStatus,
      "DISPONIVEL",
    );

    pass(
      "Replay publicado junto com as partes"
    );

    await persistirPartesReplay(
      params
    );

    const repetidas =
      await prisma.aulaAoVivoReplayParte.findMany({
        where: {
          aulaAoVivoId:
            aulaId,
        },

        orderBy: {
          ordem: "asc",
        },
      });

    assert.deepEqual(
      repetidas.map(
        item => item.id
      ),

      partes.map(
        item => item.id
      ),
    );

    pass(
      "Sincronizacao repetida preserva IDs"
    );

    await assert.rejects(
      () =>
        persistirPartesReplay({
          ...params,

          gravacoes: [
            {
              ...primeira,
              duracaoSegundos: 601,
            },
            segunda,
          ],
        })
    );

    pass(
      "Alteracao de partes publicadas recusada"
    );

    await assert.rejects(
      () =>
        persistirPartesReplay({
          ...params,

          channelArnEsperado:
            "canal-incorreto",
        })
    );

    pass(
      "Canal divergente recusado"
    );

    await assert.rejects(
      () =>
        persistirPartesReplay({
          ...params,

          finalizouEmEsperado:
            new Date(
              agora.getTime() -
              1000
            ),
        })
    );

    pass(
      "Finalizacao divergente recusada"
    );

    assert.equal(
      await prisma.aulaAoVivoReplayParte.count({
        where: {
          aulaAoVivoId:
            aulaId,
        },
      }),

      2,
    );

    pass(
      "Falhas preservam as partes publicadas"
    );

  } finally {
    if (criada) {
      await prisma.aulaAoVivoReplayParte.deleteMany({
        where: {
          aulaAoVivoId:
            aulaId,
        },
      });

      await prisma.aulaAoVivo.delete({
        where: {
          id: aulaId,
        },
      });

      pass(
        "Fixtures exclusivas removidas"
      );
    }
  }

  console.log(
    `\nTOTAL APROVADO: ${total}`
  );

  console.log(
    "PERSISTENCIA REPLAY GRUPO 3 QA OK"
  );
}

main()
  .catch(erro => {
    console.error(
      "[FAIL]",
      erro,
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });