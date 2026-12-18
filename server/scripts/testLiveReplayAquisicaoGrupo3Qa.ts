import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { prisma } from "../lib/prisma.js";

import {
  persistirPartesReplay,
} from "../services/liveReplayPartesService.js";

let total = 0;

function pass(nome: string) {
  total++;
  console.log(`[PASS] ${nome}`);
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

  assert.equal(
    process.env.ENABLE_REPLAY_SCHEDULER,
    "false",
  );

  assert.equal(
    process.env.ENABLE_LIVE_PLAYBACK_SCHEDULER,
    "false",
  );

  assert.equal(
    process.env.ENABLE_LIVE_TRANSMISSAO_SCHEDULER,
    "false",
  );

  const url =
    new URL(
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

  pass("Ambiente QA confirmado");

  const {
    assertAulaAoVivoDisponivelParaCompra,
  } = await import(
    "../controllers/billingController.js"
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

  const agora = new Date();

  const inicio =
    new Date(
      agora.getTime() - 600_000
    );

  const bucket =
    "footera-user-content";

  const planoId =
    `AULA_AO_VIVO:${aulaId}`;

  assert.equal(
    planoId.split(":")[0],
    "AULA_AO_VIVO",
  );

  assert.equal(
    planoId.split(":")[1],
    aulaId,
  );

  const flagAnterior =
    process.env.ENABLE_REPLAY_PRIVADO;

  let criada = false;

  try {
    process.env.ENABLE_REPLAY_PRIVADO =
      "true";

    await prisma.aulaAoVivo.create({
      data: {
        id: aulaId,

        titulo:
          `QA_AQUISICAO_REPLAY_${aulaId}`,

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
          true,

        precoAcesso:
          10,

        gravacaoAtiva:
          true,

        chatAtivo:
          false,

        replayDisponivel:
          true,

        videoGravadoUrl:
          null,

        ivsChannelArn:
          channelArn,

        ivsRecordingStatus:
          "PROCESSANDO",

        ivsRecordingConfigurationArn:
          "arn:aws:ivs:us-east-1:123456789012:recording-configuration/QA",
      },
    });

    criada = true;

    pass("Fixture exclusiva criada");

    await assert.rejects(
      () =>
        assertAulaAoVivoDisponivelParaCompra(
          planoId
        ),

      (erro: any) =>
        erro?.code ===
          "REPLAY_NAO_DISPONIVEL",
    );

    pass(
      "Replay privado sem partes nao pode ser comprado"
    );

    await persistirPartesReplay({
      aulaId,

      channelArnEsperado:
        channelArn,

      finalizouEmEsperado:
        agora,

      bucket,

      gravacoes: [{
        provisionamentoId: null,

        channelArn,

        recordingId:
          "gravacaoQA",

        bucket,

        masterKey:
          `ivs/v1/123456789012/${canalId}/2026/12/11/10/00/gravacaoQA/media/hls/master.m3u8`,

        duracaoSegundos:
          600,

        iniciouEm:
          inicio,

        finalizouEm:
          agora,
      }],
    });

    const disponivel =
      await assertAulaAoVivoDisponivelParaCompra(
        planoId
      );

    assert.equal(
      disponivel?.id,
      aulaId,
    );

    pass(
      "Replay privado com partes permite compra"
    );

    assert.equal(
      disponivel?.videoGravadoUrl,
      null,
    );

    pass(
      "Compra privada nao exige URL publica"
    );

    process.env.ENABLE_REPLAY_PRIVADO =
      "false";

    await assert.rejects(
      () =>
        assertAulaAoVivoDisponivelParaCompra(
          planoId
        )
    );

    pass(
      "Modo legado continua exigindo gravacao legada"
    );

    process.env.ENABLE_REPLAY_PRIVADO =
      "true";

    await prisma.aulaAoVivo.update({
      where: {
        id: aulaId,
      },

      data: {
        finalizouEm:
          new Date(
            Date.now() -
            8 * 24 * 60 * 60 * 1000
          ),
      },
    });

    await assert.rejects(
      () =>
        assertAulaAoVivoDisponivelParaCompra(
          planoId
        ),

      (erro: any) =>
        erro?.code === "REPLAY_EXPIRADO",
    );

    pass(
      "Replay expirado nao permite compra"
    );

    await prisma.aulaAoVivo.update({
      where: {
        id: aulaId,
      },

      data: {
        finalizouEm:
          agora,

        arquivadoEm:
          new Date(),
      },
    });

    await assert.rejects(
      () =>
        assertAulaAoVivoDisponivelParaCompra(
          planoId
        ),

      (erro: any) =>
        erro?.code ===
          "AULA_AO_VIVO_ARQUIVADA",
    );

    pass(
      "Replay arquivado nao permite compra"
    );

  } finally {
    if (flagAnterior === undefined) {
      delete process.env
        .ENABLE_REPLAY_PRIVADO;

    } else {
      process.env.ENABLE_REPLAY_PRIVADO =
        flagAnterior;
    }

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
    "AQUISICAO REPLAY PRIVADO GRUPO 3 QA OK"
  );
}

main()
  .catch(erro => {
    console.error("[FAIL]", erro);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });