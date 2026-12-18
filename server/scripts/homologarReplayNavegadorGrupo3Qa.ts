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
import {
  readFile,
  stat,
} from "node:fs/promises";
import {
  createReadStream,
} from "node:fs";
import path from "node:path";
import {
  createInterface,
} from "node:readline/promises";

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

    app.use((req, res, next) => {
      const origem =
        req.headers.origin;

      if (
        origem === "http://localhost:5173" ||
        origem === "http://127.0.0.1:5173"
      ) {
        res.setHeader(
          "Access-Control-Allow-Origin",
          origem,
        );

        res.setHeader(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type, Range",
        );

        res.setHeader(
          "Access-Control-Allow-Methods",
          "GET, POST, PATCH, OPTIONS",
        );

        res.setHeader(
          "Access-Control-Expose-Headers",
          "Content-Range, Content-Length, Accept-Ranges",
        );

        res.vary("Origin");
      }

      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }

      next();
    });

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
      3011,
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
            (multiparte ? 40_000 : 20_000)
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
                20,

                iniciouEm:
                inicio,

                finalizouEm:
                new Date(
                    inicio.getTime() + 20_000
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
                        20,

                    iniciouEm:
                        new Date(
                        inicio.getTime() + 20_000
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

    const multiparte =
      await criarReplay(false, true);

    const partesQa =
      await prisma.aulaAoVivoReplayParte.findMany({
        where: {
          aulaAoVivoId:
            multiparte.aulaId,
        },

        orderBy: {
          ordem: "asc",
        },
      });

    assert.equal(
      partesQa.length,
      2,
    );

    const diretorioBase =
      path.join(
        process.env.TEMP ?? "",
        "footera-replay-grupo3-qa",
      );

    assert.ok(
      process.env.TEMP,
      "Diretorio TEMP nao configurado",
    );

    const diretoriosPermitidos =
      new Map(
        partesQa.map(
          (parte, indice) => [
            parte.masterKey,

            path.join(
              diretorioBase,
              `parte${indice + 1}`,
            ),
          ]
        )
      );

    for (
      const pasta of
      diretoriosPermitidos.values()
    ) {
      await stat(
        path.join(
          pasta,
          "master.m3u8",
        )
      );
    }

    configurarGatewayArquivoReplayQa(
      async params => {
        const pasta =
          diretoriosPermitidos.get(
            params.masterKey
          );

        if (
          !pasta ||

          !/^(master\.m3u8|segmento\d{3}\.ts)$/
            .test(params.arquivo)
        ) {
          throw Object.assign(
            new Error(
              "Arquivo QA inexistente"
            ),
            {
              name: "NoSuchKey",
            },
          );
        }

        const arquivo =
          path.join(
            pasta,
            params.arquivo,
          );

        if (
          params.arquivo ===
          "master.m3u8"
        ) {
          return {
            tipo: "playlist",

            conteudo:
              await readFile(
                arquivo,
                "utf8",
              ),
          };
        }

        const informacoes =
          await stat(arquivo);

        const tamanho =
          informacoes.size;

        if (params.range) {
          const match =
            /^bytes=(\d*)-(\d*)$/
              .exec(params.range);

          let inicio = 0;
          let fim = tamanho - 1;

          if (!match) {
            throw new Error(
              "REPLAY_RANGE_INVALIDO"
            );
          }

          if (match[1]) {
            inicio =
              Number(match[1]);

            if (match[2]) {
              fim = Math.min(
                Number(match[2]),
                tamanho - 1,
              );
            }

          } else if (match[2]) {
            inicio =
              Math.max(
                0,
                tamanho - Number(match[2]),
              );
          }

          if (
            !Number.isSafeInteger(inicio) ||
            !Number.isSafeInteger(fim) ||
            inicio < 0 ||
            inicio >= tamanho ||
            fim < inicio
          ) {
            throw Object.assign(
              new Error(
                "Range fora do arquivo"
              ),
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
              createReadStream(
                arquivo,
                {
                  start: inicio,
                  end: fim,
                },
              ),

            contentType:
              "video/mp2t",

            contentLength:
              fim - inicio + 1,

            contentRange:
              `bytes ${inicio}-${fim}/${tamanho}`,
          };
        }

        return {
          tipo: "midia",

          body:
            createReadStream(arquivo),

          contentType:
            "video/mp2t",

          contentLength:
            tamanho,
        };
      }
    );

    const rota =
      `/api/learning/eventos/aulas/${multiparte.aulaId}`;

    const resposta =
      await requisicao(
        `${rota}/replay/partes`,
        200,
      );

    assert.equal(
      resposta.json.duracaoTotalSegundos,
      40,
    );

    assert.equal(
      resposta.json.partes.length,
      2,
    );

    console.log(
      "\n===== HOMOLOGACAO LOCAL ====="
    );

    console.log(
      "API:",
      base,
    );

    console.log(
      "AULA:",
      multiparte.aulaId,
    );

    console.log(
      "DURACAO TOTAL: 40 segundos"
    );

    console.log(
      "TOKEN TEMPORARIO QA:",
      token,
    );

    console.log(
      "NAO COMPARTILHE O TOKEN."
    );

    const terminal =
      createInterface({
        input: process.stdin,
        output: process.stdout,
      });

    try {
      await terminal.question(
        "\nPressione ENTER para encerrar e remover as fixtures QA.\n"
      );
    } finally {
      terminal.close();
    }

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