import assert from "node:assert/strict";

import {
  organizarPartesReplay,
} from "../services/liveReplayPartesService.js";

import type {
  GravacaoReplayIdentificada,
} from "../services/liveReplayPartesService.js";

const bucket =
  "footera-user-content";

function gravacao(
  canal: string,
  recordingId: string,
  inicio: number,
  duracao: number,
): GravacaoReplayIdentificada {
  return {
    provisionamentoId:
      null,

    channelArn:
      `arn:aws:ivs:us-east-1:123456789012:channel/${canal}`,

    recordingId,

    bucket,

    masterKey:
      `ivs/v1/123456789012/${canal}/2026/12/10/10/00/${recordingId}/media/hls/master.m3u8`,

    iniciouEm:
      new Date(inicio),

    finalizouEm:
      new Date(inicio + duracao * 1000),

    duracaoSegundos:
      duracao,
  };
}

const agora = Date.now();

const primeira =
  gravacao(
    "canalQA1",
    "gravacao1",
    agora,
    600,
  );

const segunda =
  gravacao(
    "canalQA2",
    "gravacao2",
    agora + 660_000,
    900,
  );

const terceira =
  gravacao(
    "canalQA2",
    "gravacao3",
    agora + 1_620_000,
    300,
  );

const resultado =
  organizarPartesReplay(
    [
      terceira,
      primeira,
      segunda,
    ],
    bucket,
  );

assert.equal(
  resultado.partes[0].recordingId,
  "gravacao1",
);

assert.equal(
  resultado.partes[1].recordingId,
  "gravacao2",
);

console.log(
  "[PASS] Ordenacao cronologica"
);

assert.deepEqual(
  resultado.partes.map(
    item => item.ordem
  ),
  [1, 2, 3],
);

console.log(
  "[PASS] Ordem sequencial"
);

assert.deepEqual(
  resultado.partes.map(
    item => item.inicioSegundos
  ),
  [0, 600, 1500],
);

console.log(
  "[PASS] Posicao acumulada"
);

assert.equal(
  resultado.duracaoTotalSegundos,
  1800,
);

console.log(
  "[PASS] Duracao total"
);

assert.throws(
  () => organizarPartesReplay(
    [primeira, primeira],
    bucket,
  ),
  /REPLAY_GRAVACAO_DUPLICADA/,
);

console.log(
  "[PASS] Duplicidade recusada"
);

assert.throws(
  () => organizarPartesReplay(
    [{
      ...primeira,
      bucket: "outro-bucket",
    }],
    bucket,
  ),
  /REPLAY_OBJETO_INVALIDO/,
);

console.log(
  "[PASS] Outro bucket recusado"
);

assert.throws(
  () => organizarPartesReplay(
    [{
      ...primeira,
      duracaoSegundos: 0,
    }],
    bucket,
  ),
  /REPLAY_DURACAO_INVALIDA/,
);

console.log(
  "[PASS] Duracao invalida recusada"
);

assert.throws(
  () => organizarPartesReplay(
    [{
      ...primeira,

      masterKey:
        segunda.masterKey,
    }],
    bucket,
  ),
  /REPLAY_OBJETO_INVALIDO/,
);

console.log(
  "[PASS] Objeto de outro canal recusado"
);

assert.throws(
  () => organizarPartesReplay(
    [],
    bucket,
  ),
  /REPLAY_GRAVACOES_NAO_IDENTIFICADAS/,
);

console.log(
  "[PASS] Replay vazio recusado"
);

console.log(
  "\nTOTAL APROVADO: 9"
);

console.log(
  "PARTES REPLAY GRUPO 3 QA OK"
);