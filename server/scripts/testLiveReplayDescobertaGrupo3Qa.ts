import assert from "node:assert/strict";

import {
  descobrirGravacoesReplay,
  type GatewayDescobertaReplay,
} from "../services/liveReplayDescobertaService.js";

let total = 0;

function pass(nome: string) {
  total++;
  console.log(`[PASS] ${nome}`);
}

const bucket =
  "footera-user-content";

const accountId =
  "123456789012";

const region =
  "us-east-1";

const canal1 =
  `arn:aws:ivs:${region}:${accountId}:channel/canalQA1`;

const canal2 =
  `arn:aws:ivs:${region}:${accountId}:channel/canalQA2`;

const prefixo1 =
  `ivs/v1/${accountId}/canalQA1/`;

const prefixo2 =
  `ivs/v1/${accountId}/canalQA2/`;

const raiz1 =
  `${prefixo1}2026/12/10/10/00/gravacao1`;

const raiz2 =
  `${prefixo2}2026/12/10/10/20/gravacao2`;

const ended1 =
  `${raiz1}/events/recording-ended.json`;

const ended2 =
  `${raiz2}/events/recording-ended.json`;

const master1 =
  `${raiz1}/media/hls/master.m3u8`;

const master2 =
  `${raiz2}/media/hls/master.m3u8`;

const objetos =
  new Map<string, string[]>();

const metadados =
  new Map<string, unknown>();

function preparar() {
  objetos.clear();
  metadados.clear();

  objetos.set(prefixo1, [
    `${raiz1}/events/recording-started.json`,
    ended1,
    master1,
  ]);

  objetos.set(prefixo2, [
    `${raiz2}/events/recording-started.json`,
    ended2,
    master2,
  ]);

  metadados.set(ended1, {
    channel_arn: canal1,

    recording_status:
      "RECORDING_ENDED",

    recording_started_at:
      "2026-12-10T10:00:00Z",

    recording_ended_at:
      "2026-12-10T10:10:00Z",

    media: {
      hls: {
        duration_ms: 600000,
        path: "media/hls",
        playlist: "master.m3u8",
      },
    },
  });

  metadados.set(ended2, {
    channel_arn: canal2,

    recording_status:
      "RECORDING_ENDED",

    recording_started_at:
      "2026-12-10T10:20:00Z",

    recording_ended_at:
      "2026-12-10T10:35:00Z",

    media: {
      hls: {
        duration_ms: 900000,
        path: "media/hls",
        playlist: "master.m3u8",
      },
    },
  });
}

const gateway: GatewayDescobertaReplay = {
  async listarChaves(
    bucketRecebido,
    prefixo,
  ) {
    assert.equal(
      bucketRecebido,
      bucket,
    );

    return objetos.get(prefixo) ?? [];
  },

  async lerJson(
    bucketRecebido,
    key,
  ) {
    assert.equal(
      bucketRecebido,
      bucket,
    );

    assert.ok(
      metadados.has(key)
    );

    return metadados.get(key);
  },
};

const params = {
  bucket,
  accountId,
  region,

  canais: [
    {
      channelArn: canal2,
      provisionamentoId: "qa-provisionamento-2",
    },
    {
      channelArn: canal1,
      provisionamentoId: "qa-provisionamento-1",
    },
  ],
};

async function main() {
  preparar();

  const completo =
    await descobrirGravacoesReplay(
      params,
      gateway,
    );

  assert.equal(
    completo.completo,
    true,
  );

  if (!completo.completo) {
    throw new Error(
      "QA_REPLAY_INCOMPLETO"
    );
  }

  pass("Gravacoes de dois canais recuperadas");

  assert.equal(
    completo.partes.length,
    2,
  );

  pass("Todas as partes preservadas");

  assert.equal(
    completo.duracaoTotalSegundos,
    1500,
  );

  pass("Duracao oficial calculada pelos metadados");

  assert.deepEqual(
    completo.partes.map(
      parte => parte.inicioSegundos
    ),
    [0, 600],
  );

  pass("Posicoes acumuladas corretas");

  assert.equal(
    completo.partes[0].channelArn,
    canal1,
  );

  pass("Ordem cronologica independente da listagem");

  preparar();

  objetos.set(prefixo2, [
    master2,

    `${raiz2}/events/recording-started.json`,
  ]);

  const incompleto =
    await descobrirGravacoesReplay(
      params,
      gateway,
    );

  assert.equal(
    incompleto.completo,
    false,
  );

  pass("Gravacao incompleta impede publicacao");

  preparar();

  objetos.set(prefixo2, [
    master2,
    ended2,

    `${raiz2}/events/recording-failed.json`,
  ]);

  const falhou =
    await descobrirGravacoesReplay(
      params,
      gateway,
    );

  assert.equal(
    falhou.completo,
    false,
  );

  pass("Gravacao com falha impede publicacao");

  preparar();

  objetos.set(prefixo2, []);

  const ausente =
    await descobrirGravacoesReplay(
      params,
      gateway,
    );

  assert.equal(
    ausente.completo,
    false,
  );

  pass("Canal sem gravacao nao e ignorado");

  preparar();

  metadados.set(ended2, {
    channel_arn: canal1,

    recording_status:
      "RECORDING_ENDED",
  });

  const metadataInvalido =
    await descobrirGravacoesReplay(
      params,
      gateway,
    );

  assert.equal(
    metadataInvalido.completo,
    false,
  );

  pass("Metadados inconsistentes recusados");

  preparar();

  await assert.rejects(
    () =>
      descobrirGravacoesReplay({
        ...params,

        accountId:
          "999999999999",

      }, gateway),
  );

  pass("Canal de outra conta recusado");

  preparar();

  const duplicado =
    await descobrirGravacoesReplay({
      ...params,

      canais: [
        ...params.canais,
        params.canais[0],
      ],

    }, gateway);

  assert.equal(
    duplicado.completo,
    true,
  );

  if (duplicado.completo) {
    assert.equal(
      duplicado.partes.length,
      2,
    );
  }

  pass("Canal repetido nao duplica gravacoes");

  preparar();

  // O segundo canal nao chegou a transmitir.
  objetos.set(
    prefixo2,
    [],
  );

  const canaisComGeracaoNaoEntregue = [
    {
      channelArn: canal1,

      provisionamentoId:
        "qa-provisionamento-1",
    },

    {
      channelArn: canal2,

      provisionamentoId:
        "qa-provisionamento-2",

      semEntregaConfirmada: true,
    },
  ];

  const canalNaoEntregueIgnorado =
    await descobrirGravacoesReplay({
      ...params,

      canais:
        canaisComGeracaoNaoEntregue,
    }, gateway);

  assert.equal(
    canalNaoEntregueIgnorado.completo,
    true,
  );

  if (!canalNaoEntregueIgnorado.completo) {
    throw new Error(
      "QA_CANAL_NAO_ENTREGUE_NAO_IGNORADO"
    );
  }

  assert.equal(
    canalNaoEntregueIgnorado.partes.length,
    1,
  );

  assert.equal(
    canalNaoEntregueIgnorado.duracaoTotalSegundos,
    600,
  );

  assert.deepEqual(
    canalNaoEntregueIgnorado
      .canaisSemGravacaoConfirmados,
    [canal2],
  );

  pass(
    "Canal nao entregue e vazio nao impede replay valido"
  );

  // Se existe algum arquivo, nao ignorar
  // a gravacao mesmo com a classificacao.
  objetos.set(prefixo2, [
    `${raiz2}/events/recording-started.json`,
  ]);

  const gravacaoPendente =
    await descobrirGravacoesReplay({
      ...params,

      canais:
        canaisComGeracaoNaoEntregue,
    }, gateway);

  assert.equal(
    gravacaoPendente.completo,
    false,
  );

  pass(
    "Canal classificado com gravacao iniciada permanece pendente"
  );

  objetos.set(prefixo2, [
    `${raiz2}/events/recording-failed.json`,
  ]);

  const gravacaoFalhou =
    await descobrirGravacoesReplay({
      ...params,

      canais:
        canaisComGeracaoNaoEntregue,
    }, gateway);

  assert.equal(
    gravacaoFalhou.completo,
    false,
  );

  pass(
    "Canal classificado com falha de gravacao nao e ignorado"
  );

  // Mesmo sem os metadados conhecidos,
  // um segmento encontrado impede ignorar.
  objetos.set(prefixo2, [
    `${raiz2}/media/hls/720p/segmento001.ts`,
  ]);

  const segmentoSemMetadados =
    await descobrirGravacoesReplay({
      ...params,

      canais:
        canaisComGeracaoNaoEntregue,
    }, gateway);

  assert.equal(
    segmentoSemMetadados.completo,
    false,
  );

  pass(
    "Objetos de midia impedem ignorar canal sem metadados"
  );

  // Canal legado nunca pode usar essa excecao.
  objetos.set(prefixo2, []);

  const legadoNaoIgnorado =
    await descobrirGravacoesReplay({
      ...params,

      canais: [
        canaisComGeracaoNaoEntregue[0],

        {
          channelArn: canal2,

          provisionamentoId: null,

          semEntregaConfirmada: true,
        },
      ],
    }, gateway);

  assert.equal(
    legadoNaoIgnorado.completo,
    false,
  );

  pass(
    "Canal legado nao pode ser ignorado automaticamente"
  );

  // Nunca publicar replay vazio.
  objetos.set(prefixo1, []);

  const replayVazio =
    await descobrirGravacoesReplay({
      ...params,

      canais:
        canaisComGeracaoNaoEntregue.map(
          canal => ({
            ...canal,

            semEntregaConfirmada: true,
          })
        ),
    }, gateway);

  assert.equal(
    replayVazio.completo,
    false,
  );

  pass(
    "Ignorar canais vazios nunca publica replay sem gravacao"
  );

  preparar();

  await assert.rejects(
    () =>
      descobrirGravacoesReplay({
        ...params,

        canais: [
          {
            channelArn: canal1,

            provisionamentoId:
              "qa-provisionamento-1",
          },

          {
            channelArn: canal1,

            provisionamentoId:
              "qa-provisionamento-divergente",
          },
        ],
      }, gateway),

    /REPLAY_CANAL_DUPLICADO_INCONSISTENTE/,
  );

  pass(
    "Canal duplicado com provisionamento divergente e recusado"
  );

  await assert.rejects(
    () =>
      descobrirGravacoesReplay({
        ...params,

        canais: [
          {
            channelArn: canal1,

            provisionamentoId:
              "qa-provisionamento-1",

            semEntregaConfirmada:
              false,
          },

          {
            channelArn: canal1,

            provisionamentoId:
              "qa-provisionamento-1",

            semEntregaConfirmada:
              true,
          },
        ],
      }, gateway),

    /REPLAY_CANAL_DUPLICADO_INCONSISTENTE/,
  );

  pass(
    "Canal duplicado com classificacao divergente e recusado"
  );

  console.log(
    `\nTOTAL APROVADO: ${total}`
  );

  console.log(
    "DESCOBERTA REPLAY GRUPO 3 QA OK"
  );
}

main().catch(
  erro => {
    console.error("[FAIL]", erro);
    process.exitCode = 1;
  }
);