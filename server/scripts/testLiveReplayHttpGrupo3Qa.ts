import assert from "node:assert/strict";
import {
  randomUUID,
  randomBytes,
} from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import {
  persistirPartesReplay,
} from "../services/liveReplayPartesService.js";

let total = 0;

function pass(nome: string) {
  total++;
  console.log(`[PASS] ${nome}`);
}

async function confirmarAmbienteQa() {
  assert.equal(process.env.NODE_ENV, "test");

  assert.equal(
    process.env.FOOTERA_QA_EVENTOS,
    "true",
  );

  const flags = [
    "IVS_OPERACOES_REAIS_HABILITADAS",
    "ENABLE_LIVE_TRANSMISSAO_SCHEDULER",
    "ENABLE_LIVE_IVS_REVOGACAO_REAL",
    "ENABLE_LIVE_IVS_RECONCILIACAO_REAL",
    "ENABLE_REPLAY_SCHEDULER",
    "ENABLE_IVS_PLAYBACK_REVOGACAO_REAL",
    "ENABLE_LIVE_PLAYBACK_SCHEDULER",
  ];

  for (const flag of flags) {
    assert.equal(
      process.env[flag],
      "false",
      `Flag insegura: ${flag}`,
    );
  }

  const banco = new URL(
    process.env.DATABASE_URL ?? ""
  );

  assert.ok(
    ["localhost", "127.0.0.1"]
      .includes(banco.hostname)
  );

  assert.equal(banco.port, "5433");

  assert.equal(
    banco.pathname,
    "/footera_billing_qa",
  );

  const resultado =
    await prisma.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  assert.equal(
    resultado[0]?.nome,
    "footera_billing_qa",
  );

  pass("Ambiente HTTP QA confirmado");
}

async function main() {
  await confirmarAmbienteQa();

  // Chave exclusiva deste processo QA.
  // Não utiliza a chave de desenvolvimento
  // nem a chave de produção.
  process.env.JWT_SECRET =
    randomBytes(48).toString("hex");

  process.env.AWS_S3_BUCKET =
    "footera-user-content";

  process.env.IVS_RECORDING_S3_BUCKET =
    "footera-user-content";

  const criadorId =
    String(
      process.env.QA_LIVE_USUARIO_ID ?? ""
    ).trim();

  const espectadorId =
    String(
      process.env.QA_LIVE_ESPECTADOR_ID ?? ""
    ).trim();

  assert.ok(criadorId);

  assert.ok(espectadorId);

  assert.notEqual(
    criadorId,
    espectadorId,
  );

  const usuarios =
    await prisma.usuario.findMany({
      where: {
        id: {
          in: [
            criadorId,
            espectadorId,
          ],
        },
      },

      select: {
        id: true,
        verified: true,
        deletedAt: true,
        blockedAt: true,
        tokenVersion: true,
        status: true,
      },
    });

  assert.equal(
    usuarios.length,
    2,
  );

  for (const usuario of usuarios) {
    assert.ok(usuario.verified);
    assert.ok(!usuario.deletedAt);
    assert.ok(!usuario.blockedAt);

    assert.notEqual(
      String(usuario.status ?? "")
        .toUpperCase(),
      "BLOQUEADO",
    );
  }

  const espectador =
    usuarios.find(
      item =>
        item.id === espectadorId
    )!;

  const secret =
    process.env.JWT_SECRET;

  assert.ok(
    secret,
    "JWT_SECRET não configurado",
  );

  const token =
    jwt.sign({
      id: espectador.id,

      tokenVersion:
        espectador.tokenVersion,
    }, secret, {
      expiresIn: "30m",
    });

  const tokenInvalido =
    jwt.sign({
      id: espectador.id,

      tokenVersion:
        espectador.tokenVersion + 1,
    }, secret, {
      expiresIn: "30m",
    });

  const tokenExpirado =
    jwt.sign({
      id: espectador.id,

      tokenVersion:
        espectador.tokenVersion,
    }, secret, {
      expiresIn: -60,
    });

  pass("Usuarios e tokens QA preparados");

  const {
    configurarGatewayArquivoReplayQa,
    } = await import(
    "../services/liveReplayStorageService.js"
    );

  const aulasCriadas: string[] = [];

  const flagAnterior =
    process.env.ENABLE_REPLAY_PRIVADO;

  let servidor: Server | undefined;

  try {
    process.env.ENABLE_REPLAY_PRIVADO =
      "true";

    // Importar as rotas somente
    // após verificar o ambiente QA.
    const {
      default: learningEventosRoutes,
    } = await import(
      "../routes/learningEventos.js"
    );

    const {
      default: aulasAoVivoRoutes,
    } = await import(
      "../routes/aulasAoVivoRoutes.js"
    );

    const app = express();

    app.use(express.json());

    app.use(
      "/api/learning/eventos",
      learningEventosRoutes,
    );

    app.use(
      "/api/aulas-ao-vivo",
      aulasAoVivoRoutes,
    );

    servidor = app.listen(
      0,
      "127.0.0.1",
    );

    await new Promise<void>(
      (resolve, reject) => {
        servidor!.once(
          "listening",
          resolve,
        );

        servidor!.once(
          "error",
          reject,
        );
      }
    );

    const porta =
      (
        servidor.address() as AddressInfo
      ).port;

    const base =
      `http://127.0.0.1:${porta}`;

    pass("Servidor HTTP isolado iniciado");

    async function requisicao(
      rota: string,

      statusEsperado: number,

      auth: string | null = token,

      init: RequestInit = {},
    ) {
      const resposta =
        await fetch(
          `${base}${rota}`,
          {
            ...init,

            redirect: "manual",

            signal:
              AbortSignal.timeout(15000),

            headers: {
                "Content-Type":
                    "application/json",

                ...Object.fromEntries(
                    new Headers(init.headers).entries()
                ),

                ...(
                    auth
                    ? {
                        Authorization:
                            `Bearer ${auth}`,
                        }
                    : {}
                ),
                },
          },
        );

      const texto =
        await resposta.text();

      assert.equal(
        resposta.status,
        statusEsperado,

        `${init.method ?? "GET"} ${rota}\n${texto}`,
      );

      let json: any = null;

      try {
        json = JSON.parse(texto);
      } catch {
        // Algumas respostas podem
        // possuir conteúdo não JSON.
      }

      return {
        json,
        texto,
        headers:
          resposta.headers,
      };
    }

    async function criarReplay(
    pago: boolean,
    multiparte = false,
    ) {
      const aulaId =
        randomUUID();

      const canalId =
        `QA${aulaId.replace(/-/g, "")}`;

      const channelArn =
        `arn:aws:ivs:us-east-1:123456789012:channel/${canalId}`;

      const agora =
        new Date();

      const inicio =
        new Date(
            agora.getTime() -
            (multiparte ? 960_000 : 600_000)
        );

      await prisma.aulaAoVivo.create({
        data: {
          id: aulaId,

          titulo:
            `QA_HTTP_REPLAY_${aulaId}`,

          criadorUsuarioId:
            criadorId,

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
            pago,

          precoAcesso:
            pago ? 10 : 0,

          gravacaoAtiva:
            true,

          chatAtivo:
            false,

          replayDisponivel:
            false,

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

      aulasCriadas.push(aulaId);

      await persistirPartesReplay({
        aulaId,

        channelArnEsperado:
          channelArn,

        finalizouEmEsperado:
          agora,

        bucket:
          "footera-user-content",

        gravacoes: [
            {
                provisionamentoId: null,

                channelArn,

                recordingId:
                "gravacaoQA",

                bucket:
                "footera-user-content",

                masterKey:
                `ivs/v1/123456789012/${canalId}/2026/12/11/10/00/gravacaoQA/media/hls/master.m3u8`,

                duracaoSegundos:
                600,

                iniciouEm:
                inicio,

                finalizouEm:
                new Date(
                    inicio.getTime() + 600_000
                ),
            },

            ...(
                multiparte
                ? [{
                    provisionamentoId: null,

                    channelArn,

                    recordingId:
                        "gravacaoQA2",

                    bucket:
                        "footera-user-content",

                    masterKey:
                        `ivs/v1/123456789012/${canalId}/2026/12/11/10/11/gravacaoQA2/media/hls/master.m3u8`,

                    duracaoSegundos:
                        300,

                    iniciouEm:
                        new Date(
                        inicio.getTime() + 660_000
                        ),

                    finalizouEm:
                        agora,
                    }]
                : []
            ),
            ],
      });

      const parte =
        await prisma.aulaAoVivoReplayParte.findFirstOrThrow({
            where: {
            aulaAoVivoId: aulaId,
            ordem: 1,
            },
        });

      return {
        aulaId,
        parteId: parte.id,
        finalizouEm: agora,
      };
    }

    const gratuito =
      await criarReplay(false);

    const pago =
      await criarReplay(true);

    const multiparte =
        await criarReplay(false, true);

    pass(
      "Replays gratuito e pago exclusivos criados"
    );

    const rotaGratuito =
      `/api/learning/eventos/aulas/${gratuito.aulaId}`;

    const rotaPago =
      `/api/learning/eventos/aulas/${pago.aulaId}`;

    const rotaMultiparte =
        `/api/learning/eventos/aulas/${multiparte.aulaId}`;

    await requisicao(
      `${rotaGratuito}/replay/partes`,
      401,
      null,
    );

    pass("Replay sem token recusado");

    await requisicao(
      `${rotaGratuito}/replay/partes`,
      401,
      tokenInvalido,
    );

    pass("TokenVersion invalida recusada");

    await requisicao(
      `${rotaGratuito}/replay/partes`,
      401,
      tokenExpirado,
    );

    pass("Token expirado recusado");

    const partes =
      await requisicao(
        `${rotaGratuito}/replay/partes`,
        200,
      );

    assert.equal(
      partes.json.aulaId,
      gratuito.aulaId,
    );

    assert.equal(
      partes.json.partes.length,
      1,
    );

    assert.equal(
      partes.json.duracaoTotalSegundos,
      600,
    );

    pass(
      "Replay gratuito retorna partes e duracao oficial"
    );

    assert.ok(
      partes.headers
        .get("cache-control")
        ?.includes("no-store")
    );

    assert.ok(
      partes.headers
        .get("vary")
        ?.toLowerCase()
        .includes("authorization")
    );

    pass(
      "Resposta privada nao permite cache compartilhado"
    );

    assert.equal(
      partes.json.partes[0].bucket,
      undefined,
    );

    assert.equal(
      partes.json.partes[0].masterKey,
      undefined,
    );

    assert.equal(
      partes.json.partes[0].channelArn,
      undefined,
    );

    pass(
      "Listagem nao expoe chaves internas do S3"
    );

    await requisicao(
      `${rotaPago}/replay/partes`,
      403,
    );

    pass(
      "Replay pago sem aquisicao recusado"
    );

    await requisicao(
      `${rotaGratuito}/replay/partes/${pago.parteId}/arquivo?arquivo=master.m3u8`,
      404,
    );

    pass(
      "Parte pertencente a outra aula recusada"
    );

    await requisicao(
      `${rotaGratuito}/replay/partes/${gratuito.parteId}/arquivo?arquivo=${encodeURIComponent("../segredo.ts")}`,
      400,
    );

    pass(
      "Travessia de diretorio recusada por HTTP"
    );

    await requisicao(
      `${rotaGratuito}/replay/partes/${gratuito.parteId}/arquivo?arquivo=${encodeURIComponent("https://example.com/video.ts")}`,
      400,
    );

    pass(
      "URL externa recusada por HTTP"
    );

    await requisicao(
      `${rotaGratuito}/replay/partes/${gratuito.parteId}/arquivo?arquivo=master.m3u8`,
      503,
    );

    pass(
      "Leitura real da AWS bloqueada no QA"
    );

    let leiturasGateway = 0;

    const segmentoQa =
    Buffer.from("SEGMENTO_QA_1234567890");

    configurarGatewayArquivoReplayQa(
    async params => {
        leiturasGateway++;

        assert.equal(
        params.bucket,
        "footera-user-content",
        );

        if (params.arquivo === "master.m3u8") {
        return {
            tipo: "playlist",

            conteudo:
            "#EXTM3U\n" +
            "#EXT-X-STREAM-INF:BANDWIDTH=1000000\n" +
            "720p/playlist.m3u8\n",
        };
        }

        if (
        params.arquivo ===
        "720p/playlist.m3u8"
        ) {
        return {
            tipo: "playlist",

            conteudo:
            "#EXTM3U\n" +
            "#EXT-X-VERSION:3\n" +
            "#EXT-X-TARGETDURATION:5\n" +
            "#EXT-X-MEDIA-SEQUENCE:0\n" +
            "#EXTINF:5.0,\n" +
            "segmento001.ts\n" +
            "#EXT-X-ENDLIST\n",
        };
        }

        if (
        params.arquivo ===
        "720p/segmento001.ts"
        ) {
        if (params.range === "bytes=0-3") {
            const parcial =
            segmentoQa.subarray(0, 4);

            return {
            tipo: "midia",

            body:
                Readable.from([parcial]),

            contentType:
                "video/mp2t",

            contentLength:
                parcial.length,

            contentRange:
                `bytes 0-3/${segmentoQa.length}`,
            };
        }

        if (params.range) {
            throw Object.assign(
            new Error("Range fora do arquivo"),
            {
                $metadata: {
                httpStatusCode: 416,
                },
            },
            );
        }

        return {
            tipo: "midia",

            body:
            Readable.from([segmentoQa]),

            contentType:
            "video/mp2t",

            contentLength:
            segmentoQa.length,
        };
        }

        throw Object.assign(
        new Error(
            "Arquivo QA nao encontrado"
        ),
        {
            name: "NoSuchKey",
        },
        );
    }
    );

    const rotaArquivoQa =
    `${rotaGratuito}/replay/partes/` +
    `${gratuito.parteId}/arquivo`;

    const respostaMaster =
    await requisicao(
        `${rotaArquivoQa}?arquivo=master.m3u8`,
        200,
    );

    assert.ok(
    respostaMaster.texto
        .startsWith("#EXTM3U")
    );

    assert.ok(
    respostaMaster.headers
        .get("content-type")
        ?.includes(
        "application/vnd.apple.mpegurl"
        )
    );

    pass(
    "Playlist master entregue por HTTP"
    );

    const urlPlaylistQa =
    `${rotaArquivoQa}?arquivo=` +
    encodeURIComponent(
        "720p/playlist.m3u8"
    );

    assert.ok(
    respostaMaster.texto.includes(
        urlPlaylistQa
    )
    );

    assert.ok(
    !respostaMaster.texto.includes(
        "amazonaws.com"
    )
    );

    pass(
    "Master aponta para playlist protegida"
    );

    const respostaPlaylist =
    await requisicao(
        urlPlaylistQa,
        200,
    );

    const urlSegmentoQa =
    `${rotaArquivoQa}?arquivo=` +
    encodeURIComponent(
        "720p/segmento001.ts"
    );

    assert.ok(
    respostaPlaylist.texto.includes(
        urlSegmentoQa
    )
    );

    pass(
    "Playlist secundaria aponta para segmento protegido"
    );

    const respostaSegmento =
    await requisicao(
        urlSegmentoQa,
        200,
    );

    assert.equal(
    respostaSegmento.texto,
    segmentoQa.toString()
    );

    assert.ok(
    respostaSegmento.headers
        .get("content-type")
        ?.includes("video/mp2t")
    );

    pass(
    "Segmento entregue integralmente por stream"
    );

    const respostaParcial =
    await requisicao(
        urlSegmentoQa,
        206,
        token,
        {
        headers: {
            Range: "bytes=0-3",
        },
        },
    );

    assert.equal(
    respostaParcial.texto,
    segmentoQa.subarray(0, 4)
        .toString()
    );

    assert.equal(
    respostaParcial.headers
        .get("content-range"),

    `bytes 0-3/${segmentoQa.length}`,
    );

    pass(
    "Range autorizado retorna HTTP 206"
    );

    await requisicao(
    urlSegmentoQa,
    416,
    token,
    {
        headers: {
        Range: "bytes=9999-10000",
        },
    },
    );

    pass(
    "Range fora do arquivo retorna HTTP 416"
    );

    const leiturasAntes =
    leiturasGateway;

    await requisicao(
    urlSegmentoQa,
    400,
    token,
    {
        headers: {
        Range: "bytes=-",
        },
    },
    );

    assert.equal(
    leiturasGateway,
    leiturasAntes,
    );

    pass(
    "Range malformado recusado antes do storage"
    );

    await requisicao(
    `${rotaArquivoQa}?arquivo=inexistente.ts`,
    404,
    );

    pass(
    "Arquivo inexistente retorna HTTP 404"
    );

    const leiturasAntesSemToken =
    leiturasGateway;

    await requisicao(
    urlSegmentoQa,
    401,
    null,
    );

    assert.equal(
    leiturasGateway,
    leiturasAntesSemToken,
    );

    pass(
    "Segmento sem token nao chega ao storage"
    );

    const leiturasAntesSemCompra =
    leiturasGateway;

    await requisicao(
    `${rotaPago}/replay/partes/${pago.parteId}/arquivo?arquivo=master.m3u8`,
    403,
    );

    assert.equal(
    leiturasGateway,
    leiturasAntesSemCompra,
    );

    pass(
    "Replay sem compra nao chega ao storage"
    );

    const acesso =
      await prisma.aulaAoVivoAcesso.create({
        data: {
          aulaAoVivoId:
            pago.aulaId,

          usuarioId:
            espectadorId,

          status:
            "ATIVO",

          origem:
            "PAGAMENTO",

          valorPago:
            10,

          pagoEm:
            new Date(),
        },
      });

    const pagoLiberado =
      await requisicao(
        `${rotaPago}/replay/partes`,
        200,
      );

    assert.equal(
      pagoLiberado.json.aulaId,
      pago.aulaId,
    );

    pass(
      "Direito adquirido permite acesso ao replay pago"
    );

    const arquivoPago =
    await requisicao(
        `${rotaPago}/replay/partes/${pago.parteId}/arquivo?arquivo=master.m3u8`,
        200,
    );

    assert.ok(
    arquivoPago.texto
        .startsWith("#EXTM3U")
    );

    pass(
    "Compra ativa permite entrega da playlist"
    );

    await prisma.aulaAoVivoAcesso.update({
      where: {
        id: acesso.id,
      },

      data: {
        status:
          "CANCELADO",
      },
    });

    await requisicao(
      `${rotaPago}/replay/partes`,
      403,
    );

    await requisicao(
      `${rotaPago}/replay/partes/${pago.parteId}/arquivo?arquivo=master.m3u8`,
      403,
    );

    pass(
      "Acesso cancelado bloqueia listagem e arquivo"
    );

    const leiturasAntesCancelamento =
    leiturasGateway;

    await requisicao(
    `${rotaPago}/replay/partes/${pago.parteId}/arquivo?arquivo=${encodeURIComponent(
        "720p/segmento001.ts"
    )}`,
    403,
    );

    assert.equal(
    leiturasGateway,
    leiturasAntesCancelamento,
    );

    pass(
    "Cancelamento bloqueia novos segmentos"
    );

    await prisma.aulaAoVivoAcesso.update({
      where: {
        id: acesso.id,
      },

      data: {
        status:
          "ATIVO",

        expiraEm:
          new Date(
            Date.now() - 1000
          ),
      },
    });

    await requisicao(
      `${rotaPago}/replay/partes`,
      403,
    );

    pass(
      "Direito adquirido expirado recusado"
    );

    await prisma.aulaAoVivoConvidado.create({
      data: {
        aulaAoVivoId:
          pago.aulaId,

        usuarioId:
          espectadorId,

        ordem:
          1,
      },
    });

    await requisicao(
      `${rotaPago}/replay/partes`,
      200,
    );

    pass(
      "Convidado FootEra possui acesso"
    );

    await prisma.aulaAoVivoConvidado.deleteMany({
      where: {
        aulaAoVivoId:
          pago.aulaId,

        usuarioId:
          espectadorId,
      },
    });

    await requisicao(
      `${rotaPago}/replay/partes`,
      403,
    );

    pass(
      "Remocao do convite revoga acesso"
    );

    const progressoInicial =
      await requisicao(
        `${rotaGratuito}/progresso-video`,
        200,
      );

    assert.equal(
      progressoInicial.json.duracaoSegundos,
      600,
    );

    pass(
      "Progresso utiliza duracao oficial"
    );

    await requisicao(
      `${rotaGratuito}/progresso-video`,
      400,

      token,

      {
        method:
          "PATCH",

        body: JSON.stringify({
          posicaoSegundos:
            601,

          duracaoSegundos:
            600,

          capturadoEm:
            new Date().toISOString(),
        }),
      }
    );

    pass(
      "Posicao superior a duracao oficial recusada"
    );

    await requisicao(
      `${rotaGratuito}/progresso-video`,
      409,

      token,

      {
        method:
          "PATCH",

        body: JSON.stringify({
          posicaoSegundos:
            100,

          duracaoSegundos:
            100,

          capturadoEm:
            new Date().toISOString(),
        }),
      }
    );

    pass(
      "Duracao manipulada pelo navegador recusada"
    );

    const sessaoId =
      randomUUID();

    const amostra =
      await requisicao(
        `${rotaGratuito}/reproducao`,
        200,

        token,

        {
          method:
            "POST",

          body: JSON.stringify({
            sessaoId,

            posicaoSegundos:
              1,

            duracaoSegundos:
              600,

            reproduzindo:
              true,
          }),
        }
      );

    assert.equal(
      amostra.json.percentualAssistido,
      0,
    );

    pass(
      "Primeira amostra nao fabrica cobertura"
    );

    const salto =
      await requisicao(
        `${rotaGratuito}/reproducao`,
        200,

        token,

        {
          method:
            "POST",

          body: JSON.stringify({
            sessaoId,

            posicaoSegundos:
              599,

            duracaoSegundos:
              600,

            reproduzindo:
              true,
          }),
        }
      );

    assert.equal(
      salto.json.percentualAssistido,
      0,
    );

    pass(
      "Salto para o fim nao fabrica cobertura"
    );

    const conclusaoNegada =
      await requisicao(
        `${rotaGratuito}/progresso-video`,
        409,

        token,

        {
          method:
            "PATCH",

          body: JSON.stringify({
            posicaoSegundos:
              600,

            duracaoSegundos:
              600,

            concluido:
              true,

            capturadoEm:
              new Date().toISOString(),
          }),
        }
      );

    assert.equal(
      conclusaoNegada.json.code,
      "VIDEO_PERCENTUAL_INSUFICIENTE",
    );

    pass(
      "Conclusao abaixo de 90 por cento recusada"
    );

    // Simular cobertura anteriormente
    // registrada pelo servidor.
    // Esta alteração pertence somente
    // à fixture exclusiva do QA.
    await prisma.aulaAoVivoProgressoVideo.update({
      where: {
        aulaAoVivoId_usuarioId: {
          aulaAoVivoId:
            gratuito.aulaId,

          usuarioId:
            espectadorId,
        },
      },

      data: {
        trechosAssistidos:
          [[0, 550]],

        duracaoSegundos:
          600,

        capturadoEm:
          new Date(
            Date.now() - 1000
          ),
      },
    });

    const conclusao =
      await requisicao(
        `${rotaGratuito}/progresso-video`,
        200,

        token,

        {
          method:
            "PATCH",

          body: JSON.stringify({
            posicaoSegundos:
              600,

            duracaoSegundos:
              600,

            concluido:
              true,

            capturadoEm:
              new Date().toISOString(),
          }),
        }
      );

    assert.equal(
      conclusao.json.progresso.concluido,
      true,
    );

    pass(
      "Cobertura registrada acima de 90 por cento permite conclusao"
    );

    const progressoPreservado =
      await requisicao(
        `${rotaGratuito}/progresso-video`,
        200,
      );

    assert.equal(
      progressoPreservado.json.concluido,
      true,
    );

    pass(
      "Conclusao persistida pode ser recuperada"
    );

    await prisma.aulaAoVivo.update({
      where: {
        id:
          gratuito.aulaId,
      },

      data: {
        finalizouEm:
          new Date(
            Date.now() -
            8 * 24 * 60 * 60 * 1000
          ),
      },
    });

    await requisicao(
      `${rotaGratuito}/replay/partes`,
      403,
    );

    await requisicao(
      `${rotaGratuito}/progresso-video`,
      403,
    );

    pass(
      "Replay expirado bloqueia reproducao e progresso"
    );

    await requisicao(
      `/api/aulas-ao-vivo/${pago.aulaId}/broadcast-config`,
      401,

      null,

      {
        method: "POST",
      }
    );

    pass(
      "Configuracao de transmissao exige autenticacao"
    );

    const respostaMultiparte =
    await requisicao(
        `${rotaMultiparte}/replay/partes`,
        200,
    );

    assert.equal(
    respostaMultiparte.json.partes.length,
    2,
    );

    assert.equal(
    respostaMultiparte.json.duracaoTotalSegundos,
    900,
    );

    pass(
    "Replay multiparte possui duracao acumulada correta"
    );

    assert.deepEqual(
    respostaMultiparte.json.partes.map(
        (parte: any) => parte.inicioSegundos
    ),
    [0, 600],
    );

    pass(
    "Intervalo sem transmissao nao entra na duracao"
    );

    assert.deepEqual(
    respostaMultiparte.json.partes.map(
        (parte: any) => parte.ordem
    ),
    [1, 2],
    );

    pass(
    "Partes retornadas na ordem correta"
    );

    const parteDois =
    respostaMultiparte.json.partes[1];

    const masterParteDois =
    await requisicao(
        parteDois.url,
        200,
    );

    assert.ok(
    masterParteDois.texto.startsWith(
        "#EXTM3U"
    )
    );

    pass(
    "Segunda parte possui playlist protegida acessivel"
    );

    await requisicao(
    `${rotaMultiparte}/progresso-video`,
    200,
    token,
    {
        method: "PATCH",

        body: JSON.stringify({
        posicaoSegundos: 750,

        duracaoSegundos: 900,

        capturadoEm:
            new Date().toISOString(),
        }),
    }
    );

    const retomada =
    await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
    );

    assert.equal(
    retomada.json.posicaoSegundos,
    750,
    );

    assert.equal(
    retomada.json.duracaoSegundos,
    900,
    );

    pass(
    "Retomada recupera posicao acumulada na segunda parte"
    );

    await requisicao(
    `${rotaMultiparte}/progresso-video`,
    409,
    token,
    {
        method: "PATCH",

        body: JSON.stringify({
        posicaoSegundos: 100,

        duracaoSegundos: 300,

        capturadoEm:
            new Date().toISOString(),
        }),
    }
    );

    pass(
    "Duracao isolada da segunda parte nao substitui duracao total"
    );

    const conclusaoMultiparteNegada =
    await requisicao(
        `${rotaMultiparte}/progresso-video`,
        409,
        token,
        {
        method: "PATCH",

        body: JSON.stringify({
            posicaoSegundos: 900,

            duracaoSegundos: 900,

            concluido: true,

            capturadoEm:
            new Date().toISOString(),
        }),
        }
    );

    assert.equal(
    conclusaoMultiparteNegada.json.code,
    "VIDEO_PERCENTUAL_INSUFICIENTE",
    );

    pass(
    "Alcancar fim da ultima parte nao conclui replay sem cobertura"
    );

    await prisma.aulaAoVivoProgressoVideo.update({
    where: {
        aulaAoVivoId_usuarioId: {
        aulaAoVivoId:
            multiparte.aulaId,

        usuarioId:
            espectadorId,
        },
    },

    data: {
        trechosAssistidos: [[0, 820]],

        duracaoSegundos: 900,

        capturadoEm:
        new Date(Date.now() - 1000),
    },
    });

    const conclusaoMultiparte =
    await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
        token,
        {
        method: "PATCH",

        body: JSON.stringify({
            posicaoSegundos: 900,

            duracaoSegundos: 900,

            concluido: true,

            capturadoEm:
            new Date().toISOString(),
        }),
        }
    );

    assert.equal(
    conclusaoMultiparte.json.progresso.concluido,
    true,
    );

    pass(
    "Cobertura superior a 90 por cento do replay completo permite conclusao"
    );

    // ======================================================
    // RETOMADA DO REPLAY APOS CONCLUSAO
    // ======================================================

    const progressoAntesRetomada =
      await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
      );

    const percentualAnterior =
      progressoAntesRetomada.json.percentualAssistido;

    const conclusaoAnterior =
      progressoAntesRetomada.json.concluidoEm;

    assert.equal(
      progressoAntesRetomada.json.concluido,
      true,
    );

    // Reiniciar sem apagar a conclusao anterior.
    await requisicao(
      `${rotaMultiparte}/progresso-video`,
      200,
      token,
      {
        method: "PATCH",

        body: JSON.stringify({
          posicaoSegundos: 0,
          duracaoSegundos: 900,
          concluido: false,
          reiniciar: true,

          capturadoEm:
            new Date().toISOString(),
        }),
      }
    );

    const replayReiniciado =
      await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
      );

    assert.equal(
      replayReiniciado.json.posicaoSegundos,
      0,
    );

    assert.equal(
      replayReiniciado.json.concluido,
      true,
    );

    assert.equal(
      replayReiniciado.json.percentualAssistido,
      percentualAnterior,
    );

    pass(
      "Reiniciar replay preserva conclusao e cobertura"
    );

    // Salvar uma nova posicao na primeira parte.
    await requisicao(
      `${rotaMultiparte}/progresso-video`,
      200,
      token,
      {
        method: "PATCH",

        body: JSON.stringify({
          posicaoSegundos: 120,
          duracaoSegundos: 900,
          concluido: false,

          capturadoEm:
            new Date().toISOString(),
        }),
      }
    );

    const retomadaPrimeiraParte =
      await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
      );

    assert.equal(
      retomadaPrimeiraParte.json.posicaoSegundos,
      120,
    );

    assert.equal(
      retomadaPrimeiraParte.json.concluido,
      true,
    );

    pass(
      "Replay concluido permite retomar primeira parte"
    );

    // Salvar uma nova posicao na segunda parte.
    const capturaSegundaParte =
      new Date().toISOString();

    await requisicao(
      `${rotaMultiparte}/progresso-video`,
      200,
      token,
      {
        method: "PATCH",

        body: JSON.stringify({
          posicaoSegundos: 750,
          duracaoSegundos: 900,
          concluido: false,

          capturadoEm:
            capturaSegundaParte,
        }),
      }
    );

    const retomadaSegundaParte =
      await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
      );

    assert.equal(
      retomadaSegundaParte.json.posicaoSegundos,
      750,
    );

    assert.equal(
      retomadaSegundaParte.json.concluido,
      true,
    );

    pass(
      "Replay concluido permite retomar segunda parte"
    );

    assert.equal(
      retomadaSegundaParte.json.percentualAssistido,
      percentualAnterior,
    );

    assert.equal(
      retomadaSegundaParte.json.concluidoEm,
      conclusaoAnterior,
    );

    pass(
      "Retomada preserva cobertura e data da conclusao original"
    );

    // Uma requisicao atrasada nao pode sobrescrever
    // a posicao mais recente.
    const salvamentoAtrasado =
      await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
        token,
        {
          method: "PATCH",

          body: JSON.stringify({
            posicaoSegundos: 50,
            duracaoSegundos: 900,
            concluido: false,

            capturadoEm:
              new Date(
                new Date(
                  capturaSegundaParte
                ).getTime() - 1000
              ).toISOString(),
          }),
        }
      );

    assert.equal(
      salvamentoAtrasado.json.ignorado,
      true,
    );

    const progressoMaisRecente =
      await requisicao(
        `${rotaMultiparte}/progresso-video`,
        200,
      );

    assert.equal(
      progressoMaisRecente.json.posicaoSegundos,
      750,
    );

    pass(
      "Salvamento atrasado nao sobrescreve posicao mais recente"
    );

    const rotaGerenciamento =
    `/api/aulas-ao-vivo/${pago.aulaId}`;

    await requisicao(
    rotaGerenciamento,
    403,
    );

    pass(
    "Espectador nao acessa rota interna do responsavel"
    );

    await requisicao(
    `${rotaGerenciamento}/broadcast-config`,
    403,
    token,
    {
        method: "POST",
    },
    );

    pass(
    "Espectador nao pode obter configuracao de transmissao"
    );

    await requisicao(
    `${rotaGerenciamento}/iniciar`,
    403,
    token,
    {
        method: "POST",
    },
    );

    pass(
    "Espectador nao pode iniciar transmissao de outro usuario"
    );

    await requisicao(
    `${rotaGerenciamento}/finalizar`,
    403,
    token,
    {
        method: "POST",
    },
    );

    pass(
    "Espectador nao pode finalizar transmissao de outro usuario"
    );

    await requisicao(
    `${rotaGerenciamento}/cancelar`,
    403,
    token,
    {
        method: "POST",
    },
    );

    pass(
    "Espectador nao pode cancelar transmissao de outro usuario"
    );

    const aulaPreservada =
    await prisma.aulaAoVivo.findUniqueOrThrow({
        where: {
        id: pago.aulaId,
        },
    });

    assert.equal(
    aulaPreservada.status,
    "FINALIZADA",
    );

    assert.equal(
    aulaPreservada.criadorUsuarioId,
    criadorId,
    );

    assert.equal(
    aulaPreservada.replayDisponivel,
    true,
    );

    pass(
    "Tentativas de gerenciamento indevido preservam aula original"
    );

    const detalhePrivado =
    await requisicao(
        rotaMultiparte,
        200,
    );

    const aulaPublica =
    detalhePrivado.json.item ??
    detalhePrivado.json.aula ??
    detalhePrivado.json;

    assert.equal(
    aulaPublica.id,
    multiparte.aulaId,
    );

    assert.equal(
    aulaPublica.videoGravadoUrl,
    null,
    );

    assert.equal(
    aulaPublica.replayPrivadoObrigatorio,
    true,
    );

    assert.equal(
    aulaPublica.replayDisponivel,
    true,
    );

    pass(
    "Detalhe publico indica replay privado sem fornecer URL direta"
    );

    for (const campo of [
    "streamKey",
    "ivsIngestEndpoint",
    "ivsStreamKeyArn",
    "ivsChannelArn",
    "ivsRecordingConfigurationArn",
    "ivsRecordingS3Prefix",
    "ivsRecordingId",
    ]) {
    assert.equal(
        aulaPublica[campo],
        undefined,
        `Campo interno exposto: ${campo}`,
    );
    }

    pass(
    "Detalhe publico nao expoe credenciais e recursos internos"
    );

    process.env.ENABLE_REPLAY_PRIVADO =
      "false";

    await requisicao(
      `${rotaPago}/replay/partes`,
      503,
    );

    pass(
      "Endpoint privado respeita flag de desativacao"
    );

  } finally {
    configurarGatewayArquivoReplayQa(null);

    if (servidor) {
      await new Promise<void>(
        resolve => {
          servidor!.close(
            () => resolve()
          );

          servidor!
            .closeAllConnections();
        }
      );
    }

    if (flagAnterior === undefined) {
      delete process.env
        .ENABLE_REPLAY_PRIVADO;

    } else {
      process.env.ENABLE_REPLAY_PRIVADO =
        flagAnterior;
    }

    if (aulasCriadas.length) {
      const filtro = {
        aulaAoVivoId: {
          in: aulasCriadas,
        },
      };

      await prisma.aulaAoVivoProgressoVideo.deleteMany({
        where: filtro,
      });

      await prisma.aulaAoVivoConvidado.deleteMany({
        where: filtro,
      });

      await prisma.aulaAoVivoAcesso.deleteMany({
        where: filtro,
      });

      await prisma.aulaAoVivoReplayParte.deleteMany({
        where: filtro,
      });

      await prisma.aulaAoVivo.deleteMany({
        where: {
          id: {
            in: aulasCriadas,
          },
        },
      });
    }

    pass(
      "Servidor encerrado e fixtures exclusivas removidas"
    );
  }

  console.log(
    `\nTOTAL APROVADO: ${total}`
  );

  console.log(
    "REPLAY HTTP GRUPO 3 QA OK"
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