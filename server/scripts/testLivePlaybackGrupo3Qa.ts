import assert from "node:assert/strict";

import {
  generateKeyPairSync,
} from "node:crypto";

import jwt from "jsonwebtoken";

import {
  criarPlaybackTokenIvs,
} from "../services/livePlaybackTokenService.js";

let aprovados = 0;

function pass(nome: string) {
  aprovados++;

  console.log(
    `[PASS] ${nome}`
  );
}

function main() {
  if (
    process.env.NODE_ENV !== "test" ||

    process.env.FOOTERA_QA_EVENTOS !== "true" ||

    process.env.IVS_OPERACOES_REAIS_HABILITADAS !==
      "false"
  ) {
    throw new Error(
      "AMBIENTE_QA_OBRIGATORIO"
    );
  }

  pass(
    "Ambiente QA protegido"
  );

  const {
    privateKey,
    publicKey,
  } =
    generateKeyPairSync("ec", {
      namedCurve: "secp384r1",
    });

  const privateKeyPem =
    privateKey
      .export({
        type: "pkcs8",
        format: "pem",
      })
      .toString();

  const agora =
    new Date();

  const params = {
    channelArn:
      "arn:aws:ivs:us-east-1:123456789012:channel/qaTeste123",

    playbackUrl:
      "https://qa.us-east-1.playback.live-video.net/api/video/v1/qa.m3u8",

    usuarioId:
      "usuario-exclusivo-qa",

    privateKeyPem,

    viewerIdSecret:
      "segredo-exclusivo-qa-nao-utilizar-em-producao",

    agora,
  };

  const resultado =
    criarPlaybackTokenIvs(params);

  const token =
    new URL(resultado.url)
      .searchParams
      .get("token");

  assert.ok(token);

  pass(
    "Token incluido na URL de playback"
  );

  const decoded =
    jwt.verify(
      token,
      publicKey,
      {
        algorithms: ["ES384"],
      },
    );

  assert.ok(
    typeof decoded !== "string"
  );

  pass(
    "Assinatura ES384 valida"
  );

  assert.equal(
    decoded["aws:channel-arn"],
    params.channelArn,
  );

  pass(
    "Token vinculado ao canal correto"
  );

  assert.equal(
    decoded.exp,

    Math.floor(
      agora.getTime() / 1000
    ) + 60,
  );

  pass(
    "Expiracao configurada em 60 segundos"
  );

  assert.throws(() =>
    jwt.verify(
      token,
      publicKey,
      {
        algorithms: ["ES384"],

        clockTimestamp:
          Math.floor(
            agora.getTime() / 1000
          ) + 61,
      },
    )
  );

  pass(
    "Token expirado recusado"
  );

  assert.equal(
    resultado.viewerId.length,
    40,
  );

  assert.notEqual(
    resultado.viewerId,
    params.usuarioId,
  );

  pass(
    "Identificador do espectador pseudonimizado"
  );

  const mesmoUsuario =
    criarPlaybackTokenIvs(params);

  assert.equal(
    mesmoUsuario.viewerId,
    resultado.viewerId,
  );

  pass(
    "Identificador consistente para revogacao"
  );

  const outroUsuario =
    criarPlaybackTokenIvs({
      ...params,

      usuarioId:
        "outro-usuario-qa",
    });

  assert.notEqual(
    outroUsuario.viewerId,
    resultado.viewerId,
  );

  pass(
    "Espectadores possuem identificadores distintos"
  );

  assert.throws(
    () =>
      criarPlaybackTokenIvs({
        ...params,

        channelArn:
          "canal-invalido",
      }),
    /IVS_PLAYBACK_CHANNEL_ARN_INVALIDO/,
  );

  pass(
    "ARN invalido recusado"
  );

  assert.throws(
    () =>
      criarPlaybackTokenIvs({
        ...params,

        playbackUrl:
          "https://example.com/video.m3u8",
      }),
    /IVS_PLAYBACK_URL_INVALIDA/,
  );

  pass(
    "URL externa recusada"
  );

  assert.throws(
    () =>
      criarPlaybackTokenIvs({
        ...params,

        viewerIdSecret:
          "curto",
      }),
    /IVS_PLAYBACK_VIEWER_SECRET_INVALIDO/,
  );

  pass(
    "Segredo inadequado recusado"
  );

  const outraChave =
    generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });

  assert.throws(
    () =>
      criarPlaybackTokenIvs({
        ...params,

        privateKeyPem:
          outraChave.privateKey
            .export({
              type: "pkcs8",
              format: "pem",
            })
            .toString(),
      }),
    /IVS_PLAYBACK_CHAVE_INVALIDA/,
  );

  pass(
    "Chave de curva incorreta recusada"
  );

  const playbackVersionado =
    criarPlaybackTokenIvs({
        ...params,
        versaoSessao: 2,
    });

    const tokenVersionado =
    new URL(
        playbackVersionado.url
    ).searchParams.get("token");

    assert.ok(tokenVersionado);

    const dadosVersionados =
    jwt.verify(
        tokenVersionado,
        publicKey,
        {
        algorithms: ["ES384"],
        },
    );

    assert.ok(
    typeof dadosVersionados !==
        "string"
    );

    assert.equal(
    dadosVersionados[
        "aws:viewer-session-version"
    ],
    2,
    );

    pass(
    "Token vinculado a versao da sessao"
    );

    assert.throws(
    () =>
        criarPlaybackTokenIvs({
        ...params,
        versaoSessao: 0,
        }),
    /IVS_PLAYBACK_VERSAO_INVALIDA/,
    );

    pass(
    "Versao zero recusada"
    );

    assert.throws(
    () =>
        criarPlaybackTokenIvs({
        ...params,
        versaoSessao: 1.5,
        }),
    /IVS_PLAYBACK_VERSAO_INVALIDA/,
    );

    pass(
    "Versao fracionaria recusada"
    );

  console.log(
    `\nTOTAL APROVADO: ${aprovados}`
  );

  console.log(
    "PLAYBACK PRIVADO GRUPO 3 QA OK"
  );
}

try {
  main();

} catch (erro) {
  console.error(
    "[FAIL]",
    erro,
  );

  process.exitCode = 1;
}