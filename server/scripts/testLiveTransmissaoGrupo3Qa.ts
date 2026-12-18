import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import {
  getActiveContext,
} from "../services/activeContext.js";
import {
  canPermission,
} from "../services/permissions.js";
import {
  reservarSessaoTransmissao,
  renovarSessaoTransmissao,
  solicitarRevogacaoTransmissaoTx,
  solicitarRevogacaoSessoesTx,
  LiveTransmissaoError,
  ativarSessaoTransmissaoTx,
  exigirSessaoAtivaTransmissaoTx,
  revisarAutorizacaoSessaoTransmissao,
  encerrarSessaoTransmissao,
} from "../services/liveTransmissaoSessaoService.js";
import {
  executarTransacaoAutorizacao,
} from "../services/transacaoAutorizacaoService.js";
import {
  processarRevogacaoTransmissaoQa,
} from "../services/liveTransmissaoRevogacaoWorker.js";
import type {
  GatewayRevogacaoIvs,
} from "../services/ivsRevogacaoService.js";

let total = 0;

function pass(nome: string) {
  total++;
  console.log(`[PASS] ${nome}`);
}

function erroEsperado(code: string) {
  return (error: unknown) =>
    error instanceof LiveTransmissaoError &&
    error.code === code;
}

async function confirmarAmbienteQa() {
  assert.equal(process.env.NODE_ENV, "test");

  assert.equal(
    process.env.FOOTERA_QA_EVENTOS,
    "true",
  );

  assert.equal(
    process.env.IVS_OPERACOES_REAIS_HABILITADAS,
    "false",
  );

  assert.equal(
    process.env.ENABLE_ACCOUNT_PURGE,
    "false",
  );

  assert.equal(
    process.env.ENABLE_LIVE_TRANSMISSAO_SCHEDULER,
    "false",
    );

  const url = new URL(
    process.env.DATABASE_URL ?? "",
  );

  assert.equal(url.protocol, "postgresql:");

  assert.ok(
    ["localhost", "127.0.0.1"]
      .includes(url.hostname),
  );

  assert.equal(url.port, "5433");

  assert.equal(
    url.pathname,
    "/footera_billing_qa",
  );

  const bancos = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  assert.equal(
    bancos[0]?.nome,
    "footera_billing_qa",
  );

  pass("Ambiente QA confirmado");
}

async function main() {
  await confirmarAmbienteQa();

  await assert.rejects(
    () =>
        prisma.$transaction(
        tx => solicitarRevogacaoSessoesTx(
            tx,
            {
            motivo: "QA_SEM_ESCOPO",
            },
        ),
        ),
    /LIVE_REVOGACAO_SEM_ESCOPO/,
    );

    pass("Revogacao sem usuario ou organizacao recusada");

  const usuarioId = String(
    process.env.QA_LIVE_USUARIO_ID ?? "",
  ).trim();

  assert.ok(
    usuarioId,
    "Informe QA_LIVE_USUARIO_ID.",
  );

  const permitido = await canPermission(
    usuarioId,
    "CRIAR_AULA_AO_VIVO",
  );

  assert.equal(
    permitido,
    true,
    "Usuario QA sem permissao para criar live.",
  );

  const contexto =
    await getActiveContext(usuarioId);

  assert.ok(
    contexto,
    "Usuario QA sem contexto ativo.",
  );

  const pessoal =
    contexto.kind === "PERSONAL";

  const perfilId =
    contexto.profileId ??
    contexto.tipoUsuarioId ??
    null;

  if (pessoal) {
    assert.ok(perfilId);
  } else {
    assert.ok(contexto.organizationId);
    assert.ok(contexto.legacyOrganizationId);
    assert.ok(contexto.organizationType);
  }

  pass("Usuario e contexto QA autorizados");

  const usuarioQa =
    await prisma.usuario.findUniqueOrThrow({
        where: {
        id: usuarioId,
        },

        select: {
        tokenVersion: true,
        },
    });

    const tokenVersionAutenticada =
    usuarioQa.tokenVersion;

  const aulaId = randomUUID();

  const recursosQa = {
    channelArn:
        `QA-CHANNEL-${aulaId}`,

    streamKeyArn:
        `QA-KEY-${aulaId}`,

    ingestEndpoint:
        "qa.invalid",

    playbackUrl:
        "https://qa.invalid/live.m3u8",
    };

  const novaChaveQa =
  `QA-KEY-NOVA-${aulaId}`;

  const chamadasWorker: string[] = [];

    let chaveExisteQa = true;
    let streamAtivaQa = true;
    let falharStopQa = false;

    const gatewayQa: GatewayRevogacaoIvs = {
    async excluirChave(arn) {
        assert.equal(
        arn,
        recursosQa.streamKeyArn,
        );

        chamadasWorker.push("DELETE_KEY");

        chaveExisteQa = false;
    },

    async interromperStream(arn) {
        assert.equal(
        arn,
        recursosQa.channelArn,
        );

        chamadasWorker.push("STOP_STREAM");

        if (falharStopQa) {
        throw new Error(
            "QA_STOP_STREAM_FALHOU"
        );
        }

        streamAtivaQa = false;
    },

    async streamAtiva(arn) {
        assert.equal(
        arn,
        recursosQa.channelArn,
        );

        chamadasWorker.push("GET_STREAM");

        return streamAtivaQa;
    },
    };

  const titulo =
    `[QA-GRUPO3] Sessao ${aulaId}`;

  let aulaCriada = false;

  try {
    await prisma.aulaAoVivo.create({
      data: {
        id: aulaId,
        titulo,

        status: "AGENDADA",

        dataInicio: new Date(
          Date.now() + 3_600_000,
        ),

        dataFim: new Date(
          Date.now() + 7_200_000,
        ),

        criadorUsuarioId: usuarioId,

        contextoKind: contexto.kind,

        contextoTipo: String(
          pessoal
            ? contexto.tipoUsuario
            : contexto.organizationType,
        ),

        contextoPerfilId:
          pessoal ? perfilId : null,

        contextoOrganizacaoId:
          pessoal
            ? null
            : contexto.organizationId,

        contextoLegacyOrganizationId:
          pessoal
            ? null
            : contexto.legacyOrganizationId,

        acessoPago: false,
        gravacaoAtiva: false,
        chatAtivo: false,
        replayDisponivel: false,
      },
    });

    aulaCriada = true;

    pass("Live exclusiva de teste criada");

    await assert.rejects(
        () => reservarSessaoTransmissao({
            aulaId,
            usuarioId,

            tokenVersionAutenticada:
            tokenVersionAutenticada + 1,

            dispositivoId:
            "QA-TOKEN-VERSION-INVALIDA",
        }),
        erroEsperado(
            "LIVE_TOKEN_VERSION_ALTERADA"
        ),
        );

        const reservaIndevida =
        await prisma.liveTransmissaoSessao.findUnique({
            where: {
            aulaAoVivoId: aulaId,
            },
        });

        assert.equal(
        reservaIndevida,
        null,
        );

        pass("Versao divergente do JWT nao permite reserva");

    const resultados =
      await Promise.allSettled([
        reservarSessaoTransmissao({
          aulaId,
          usuarioId,
          tokenVersionAutenticada,
          dispositivoId: "QA-DISPOSITIVO-A",
        }),

        reservarSessaoTransmissao({
          aulaId,
          usuarioId,
          tokenVersionAutenticada,
          dispositivoId: "QA-DISPOSITIVO-B",
        }),
      ]);

    const aprovados = resultados.filter(
      resultado =>
        resultado.status === "fulfilled",
    );

    const recusados = resultados.filter(
      resultado =>
        resultado.status === "rejected",
    );

    assert.equal(aprovados.length, 1);
    assert.equal(recusados.length, 1);

    const erroConcorrencia = recusados[0];

    if (erroConcorrencia.status === "rejected") {
      assert.ok(
        erroEsperado("LIVE_SESSAO_OCUPADA")(
          erroConcorrencia.reason,
        ),
      );
    }

    pass("Concorrencia permite somente uma reserva");

    const aprovado = aprovados[0];

    if (aprovado.status !== "fulfilled") {
      throw new Error("QA_SESSAO_NAO_CRIADA");
    }

    const sessao = aprovado.value;

    const registro =
      await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
          aulaAoVivoId: aulaId,
        },
      });

    assert.equal(registro.status, "RESERVADA");

    assert.notEqual(
      registro.tokenHash,
      sessao.token,
    );

    assert.equal(
      registro.tokenHash.length,
      64,
    );

    pass("Token armazenado somente como hash");

    await assert.rejects(
      () => reservarSessaoTransmissao({
        aulaId,
        usuarioId,
        tokenVersionAutenticada,
        dispositivoId: "QA-DISPOSITIVO-C",
      }),
      erroEsperado("LIVE_SESSAO_OCUPADA"),
    );

    pass("Terceiro dispositivo recusado");

    await executarTransacaoAutorizacao(
        async tx => {
            await tx.aulaAoVivo.update({
            where: {
                id: aulaId,
            },
            data: {
                ivsChannelArn:
                recursosQa.channelArn,

                ivsStreamKeyArn:
                recursosQa.streamKeyArn,

                ivsIngestEndpoint:
                recursosQa.ingestEndpoint,

                urlStream:
                recursosQa.playbackUrl,
            },
            });

            await tx.liveTransmissaoSessao.update({
            where: {
                id: sessao.sessaoId,
            },
            data: {
                ivsChannelArn:
                recursosQa.channelArn,

                ivsStreamKeyArn:
                recursosQa.streamKeyArn,
            },
            });

            await ativarSessaoTransmissaoTx(
            tx,
            {
                aulaId,
                usuarioId,
                sessaoId:
                sessao.sessaoId,

                token:
                sessao.token,
                tokenVersionAutenticada,
                channelArn:
                recursosQa.channelArn,

                streamKeyArn:
                recursosQa.streamKeyArn,
            },
            );
        },
        );

        pass("Ativacao pelo servico aprovada");

    const credenciais = {
    aulaId,
    usuarioId,
    tokenVersionAutenticada,
    sessaoId: sessao.sessaoId,
    token: sessao.token,
    };

    await executarTransacaoAutorizacao(
    tx =>
        exigirSessaoAtivaTransmissaoTx(
        tx,
        credenciais,
        ),
    );

    pass("Sessao ativa autorizada pelo servico");

    await assert.rejects(
        () => encerrarSessaoTransmissao({
            ...credenciais,

            token:
            "QA-TOKEN-INVALIDO",
        }),
        erroEsperado(
            "LIVE_SESSAO_INVALIDA"
        ),
        );

        const sessaoAposTokenInvalido =
        await prisma.liveTransmissaoSessao.findUniqueOrThrow({
            where: {
            id: sessao.sessaoId,
            },
        });

        assert.equal(
        sessaoAposTokenInvalido.status,
        "ATIVA",
        );

        pass("Encerramento com token invalido nao altera sessao");

    await assert.rejects(
    () => encerrarSessaoTransmissao({
        ...credenciais,

        usuarioId:
        randomUUID(),
    }),
    erroEsperado(
        "LIVE_SESSAO_INVALIDA"
    ),
    );

    pass("Outro usuario nao pode encerrar a sessao");

    const revisaoValida =
    await revisarAutorizacaoSessaoTransmissao({
        aulaId,
        sessaoId: sessao.sessaoId,
    });

    assert.equal(
    revisaoValida.revogada,
    false,
    );

    assert.equal(
    revisaoValida.ignorada,
    false,
    );

    pass("Monitor preserva sessao valida");

    await assert.rejects(
    () =>
        executarTransacaoAutorizacao(
        tx =>
            exigirSessaoAtivaTransmissaoTx(
            tx,
            {
                ...credenciais,
                token: "QA-TOKEN-INVALIDO",
            },
            ),
        ),
    erroEsperado(
        "LIVE_SESSAO_INVALIDA"
    ),
    );

    pass("Inicio sem credencial valida recusado");

    await assert.rejects(
      () => renovarSessaoTransmissao({
        ...credenciais,
        token: "TOKEN-INVALIDO",
      }),
      erroEsperado("LIVE_SESSAO_INVALIDA"),
    );

    pass("Token incorreto recusado");

    await assert.rejects(
      () => renovarSessaoTransmissao({
        ...credenciais,
        usuarioId: randomUUID(),
      }),
      erroEsperado("LIVE_SESSAO_INVALIDA"),
    );

    pass("Outro usuario nao pode renovar a sessao");

    const renovada =
      await renovarSessaoTransmissao(
        credenciais,
      );

    assert.ok(
      renovada.expiraEm.getTime() >
        Date.now() + 20_000,
    );

    pass("Sessao valida renovada");

    await prisma.liveTransmissaoSessao.update({
        where: {
            id: sessao.sessaoId,
        },
        data: {
            contextoPerfilId:
            "QA-CONTEXTO-INVALIDO",
        },
        });

        await assert.rejects(
        () => renovarSessaoTransmissao(
            credenciais,
        ),
        erroEsperado(
            "LIVE_SESSAO_REVOGADA"
        ),
        );

        const contextoRevogado =
        await prisma.liveTransmissaoSessao.findUniqueOrThrow({
            where: {
            id: sessao.sessaoId,
            },
        });

        assert.equal(
        contextoRevogado.status,
        "REVOGACAO_PENDENTE",
        );

        assert.equal(
        contextoRevogado.motivoRevogacao,
        "LIVE_AUTORIZACAO_ALTERADA",
        );

        pass("Alteracao dos identificadores do contexto revoga a sessao");

        assert.equal(
        contextoRevogado.ivsChannelArn,
        recursosQa.channelArn,
        );

        assert.equal(
        contextoRevogado.ivsStreamKeyArn,
        recursosQa.streamKeyArn,
        );

        await prisma.liveTransmissaoSessao.update({
        where: {
            id: sessao.sessaoId,
        },
        data: {
            contextoPerfilId:
            registro.contextoPerfilId,
            status: "ATIVA",
            expiraEm: new Date(
            Date.now() + 30_000,
            ),
            revogacaoSolicitadaEm: null,
            motivoRevogacao: null,
            proximaTentativaEm: null,
        },
        });
    // Simula sessao com versao de autenticacao antiga.
    // Nao modifica o usuario real.
    await prisma.liveTransmissaoSessao.update({
      where: {
        id: sessao.sessaoId,
      },
      data: {
        tokenVersion: {
          increment: 1,
        },
      },
    });

    await assert.rejects(
      () => renovarSessaoTransmissao(
        credenciais,
      ),
      erroEsperado("LIVE_SESSAO_REVOGADA"),
    );

    const revogacao =
      await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
          id: sessao.sessaoId,
        },
      });

    assert.equal(
      revogacao.status,
      "REVOGACAO_PENDENTE",
    );

    assert.ok(
      revogacao.revogacaoSolicitadaEm,
    );

    pass("Alteracao da tokenVersion solicita revogacao");

    await assert.rejects(
      () => reservarSessaoTransmissao({
        aulaId,
        usuarioId,
        tokenVersionAutenticada,
        dispositivoId: "QA-DISPOSITIVO-D",
      }),
      erroEsperado("LIVE_SESSAO_OCUPADA"),
    );

    pass("Nova sessao bloqueada durante revogacao");

    assert.equal(
      revogacao.ivsChannelArn,
      recursosQa.channelArn,
    );

    assert.equal(
      revogacao.ivsStreamKeyArn,
      recursosQa.streamKeyArn,
    );

    // Teste do worker persistido com falha simulada.

    const parametrosWorker = {
    aulaId,
    sessaoId: sessao.sessaoId,
    };

    falharStopQa = true;

    const falhaWorker =
    await processarRevogacaoTransmissaoQa(
        parametrosWorker,
        gatewayQa,
    );

    assert.equal(falhaWorker.processada, true);
    assert.equal(falhaWorker.revogada, false);
    assert.equal(falhaWorker.ignorada, false);

    assert.equal(chaveExisteQa, false);
    assert.equal(streamAtivaQa, true);

    const pendenteWorker =
    await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
        id: sessao.sessaoId,
        },
    });

    assert.equal(
    pendenteWorker.status,
    "REVOGACAO_PENDENTE",
    );

    assert.equal(
    pendenteWorker.tentativasRevogacao,
    1,
    );

    assert.ok(
    pendenteWorker.proximaTentativaEm,
    );

    assert.equal(
    pendenteWorker.revogacaoReservaId,
    null,
    );

    pass("Falha do worker preserva revogacao pendente");

    // Nova reserva continua bloqueada.

    await assert.rejects(
    () => reservarSessaoTransmissao({
        aulaId,
        usuarioId,
        tokenVersionAutenticada,
        dispositivoId: "QA-WORKER-PENDENTE",
    }),
    erroEsperado("LIVE_SESSAO_OCUPADA"),
    );

    pass("Falha externa nao libera nova sessao");

    // Verifica o agendamento da nova tentativa.

    const chamadasAntesDaEspera =
    chamadasWorker.length;

    const tentativaAntecipada =
    await processarRevogacaoTransmissaoQa(
        parametrosWorker,
        gatewayQa,
    );

    assert.equal(
    tentativaAntecipada.ignorada,
    true,
    );

    assert.equal(
    chamadasWorker.length,
    chamadasAntesDaEspera,
    );

    pass("Worker respeita prazo de nova tentativa");

    // Antecipa o prazo exclusivamente na fixture QA,
    // sem precisar esperar cinco segundos.

    await prisma.liveTransmissaoSessao.update({
    where: {
        id: sessao.sessaoId,
    },

    data: {
        proximaTentativaEm:
        new Date(Date.now() - 1000),
    },
    });

    falharStopQa = false;

    chamadasWorker.length = 0;

    // Dois workers tentam adquirir a mesma operacao.

    const resultadosWorkers =
    await Promise.all([
        processarRevogacaoTransmissaoQa(
        parametrosWorker,
        gatewayQa,
        ),

        processarRevogacaoTransmissaoQa(
        parametrosWorker,
        gatewayQa,
        ),
    ]);

    assert.equal(
    resultadosWorkers.filter(
        resultado => resultado.revogada
    ).length,
    1,
    );

    assert.equal(
    resultadosWorkers.filter(
        resultado => resultado.ignorada
    ).length,
    1,
    );

    assert.deepEqual(
    chamadasWorker,
    [
        "DELETE_KEY",
        "STOP_STREAM",
        "GET_STREAM",
    ],
    );

    pass("Dois workers executam somente uma revogacao");

    assert.equal(chaveExisteQa, false);
    assert.equal(streamAtivaQa, false);

    const sessaoRevogadaWorker =
    await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
        id: sessao.sessaoId,
        },
    });

    assert.equal(
    sessaoRevogadaWorker.status,
    "REVOGADA",
    );

    assert.equal(
    sessaoRevogadaWorker.tentativasRevogacao,
    2,
    );

    assert.equal(
    sessaoRevogadaWorker.ivsStreamKeyArn,
    null,
    );

    assert.equal(
    sessaoRevogadaWorker.revogacaoReservaId,
    null,
    );

    assert.ok(
    sessaoRevogadaWorker.revogadaEm,
    );

    pass("Worker confirma revogacao no PostgreSQL");

    const aulaRevogadaWorker =
    await prisma.aulaAoVivo.findUniqueOrThrow({
        where: {
        id: aulaId,
        },
    });

    assert.equal(
    aulaRevogadaWorker.ivsChannelArn,
    recursosQa.channelArn,
    );

    assert.equal(
    aulaRevogadaWorker.ivsStreamKeyArn,
    null,
    );

    assert.equal(
    aulaRevogadaWorker.streamKey,
    null,
    );

    pass("Worker preserva canal e remove chave revogada");

    // Repeticao nao deve executar o gateway novamente.

    const chamadasAntesRepeticao =
    chamadasWorker.length;

    const repeticaoWorker =
    await processarRevogacaoTransmissaoQa(
        parametrosWorker,
        gatewayQa,
    );

    assert.equal(
    repeticaoWorker.ignorada,
    true,
    );

    assert.equal(
    chamadasWorker.length,
    chamadasAntesRepeticao,
    );

    pass("Worker ignora revogacao ja concluida");

    const novaSessao =
      await reservarSessaoTransmissao({
        aulaId,
        usuarioId,
        tokenVersionAutenticada,
        dispositivoId: "QA-DISPOSITIVO-D",
      });

    assert.notEqual(
      novaSessao.sessaoId,
      sessao.sessaoId,
    );

    assert.notEqual(
      novaSessao.token,
      sessao.token,
    );

    const novaSessaoPersistida =
        await prisma.liveTransmissaoSessao.findUniqueOrThrow({
            where: {
            id: novaSessao.sessaoId,
            },
        });

        assert.equal(
        novaSessaoPersistida.status,
        "RESERVADA",
        );

        assert.equal(
        novaSessaoPersistida.ivsStreamKeyArn,
        null,
        );

        assert.equal(
        novaSessaoPersistida.ivsChannelArn,
        recursosQa.channelArn,
        );

    pass("Nova reserva apos revogacao simulada");

    await assert.rejects(
      () => renovarSessaoTransmissao(
        credenciais,
      ),
      erroEsperado("LIVE_SESSAO_INVALIDA"),
    );

    pass("Credenciais da sessao antiga recusadas");

    const revisaoAntiga =
    await revisarAutorizacaoSessaoTransmissao({
        aulaId,

        // ID da sessao anterior, ja substituida.
        sessaoId: sessao.sessaoId,
    });

    assert.equal(
    revisaoAntiga.revogada,
    false,
    );

    assert.equal(
    revisaoAntiga.ignorada,
    true,
    );

    const sessaoPreservada =
    await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
        id: novaSessao.sessaoId,
        },
    });

    assert.equal(
    sessaoPreservada.status,
    "RESERVADA",
    );

    pass("Monitor antigo nao revoga nova sessao");

    const chamadasAntesWorkerAntigo =
    chamadasWorker.length;

    const workerAntigo =
    await processarRevogacaoTransmissaoQa(
        {
        aulaId,

        // Sessao antiga, ja substituida.
        sessaoId: sessao.sessaoId,
        },
        gatewayQa,
    );

    assert.equal(
    workerAntigo.ignorada,
    true,
    );

    assert.equal(
    chamadasWorker.length,
    chamadasAntesWorkerAntigo,
    );

    const novaSessaoProtegida =
    await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
        id: novaSessao.sessaoId,
        },
    });

    assert.equal(
    novaSessaoProtegida.status,
    "RESERVADA",
    );

    pass("Worker antigo nao interfere na nova sessao");

    await assert.rejects(
        () => encerrarSessaoTransmissao(
            credenciais,
        ),
        erroEsperado(
            "LIVE_SESSAO_INVALIDA"
        ),
        );

        const sessaoAposEncerramentoAntigo =
        await prisma.liveTransmissaoSessao.findUniqueOrThrow({
            where: {
            id: novaSessao.sessaoId,
            },
        });

        assert.equal(
        sessaoAposEncerramentoAntigo.status,
        "RESERVADA",
        );

        pass("Encerramento antigo nao afeta nova sessao");

    await executarTransacaoAutorizacao(
    async tx => {
        await tx.aulaAoVivo.update({
        where: {
            id: aulaId,
        },
        data: {
            ivsStreamKeyArn: novaChaveQa,
        },
        });

        await tx.liveTransmissaoSessao.update({
        where: {
            id: novaSessao.sessaoId,
        },
        data: {
            ivsStreamKeyArn: novaChaveQa,
        },
        });

        await ativarSessaoTransmissaoTx(
        tx,
        {
            aulaId,
            usuarioId,

            sessaoId:
            novaSessao.sessaoId,

            token: novaSessao.token,
            tokenVersionAutenticada,
            channelArn:
            recursosQa.channelArn,

            streamKeyArn:
            novaChaveQa,
        },
        );

        await tx.liveTransmissaoSessao.update({
        where: {
            id: novaSessao.sessaoId,
        },
        data: {
            expiraEm: new Date(
            Date.now() - 1000,
            ),
        },
        });
    },
    );

    // O monitor precisa detectar a expiracao antes da renovacao.
    const revisaoExpirada =
      await revisarAutorizacaoSessaoTransmissao({
        aulaId,
        sessaoId: novaSessao.sessaoId,
      });

    assert.equal(revisaoExpirada.revogada, true);
    assert.equal(revisaoExpirada.ignorada, false);
    assert.equal(revisaoExpirada.motivo, "SESSAO_EXPIRADA");

    pass("Monitor identifica e revoga sessao expirada");

    await assert.rejects(
      () => renovarSessaoTransmissao({
        aulaId,
        usuarioId,
        sessaoId: novaSessao.sessaoId,
        token: novaSessao.token,
        tokenVersionAutenticada,
      }),
      erroEsperado("LIVE_SESSAO_REVOGADA"),
    );

    const revisaoRepetida =
      await revisarAutorizacaoSessaoTransmissao({
        aulaId,
        sessaoId: novaSessao.sessaoId,
      });

    assert.equal(revisaoRepetida.revogada, false);
    assert.equal(revisaoRepetida.ignorada, true);

    pass("Monitor ignora sessao ja marcada para revogacao");

    const expirada =
      await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
          aulaAoVivoId: aulaId,
        },
      });

    assert.equal(
      expirada.status,
      "REVOGACAO_PENDENTE",
    );

    assert.equal(
      expirada.motivoRevogacao,
      "SESSAO_EXPIRADA",
    );

    pass("Sessao expirada bloqueada e marcada para revogacao");

    const repeticao =
      await prisma.$transaction(
        tx => solicitarRevogacaoTransmissaoTx(
          tx,
          aulaId,
          "TESTE_REPETICAO",
        ),
      );

    assert.equal(repeticao.count, 0);

    pass("Solicitacao repetida de revogacao e idempotente");

    // Concluir a revogacao da segunda sessao
    // utilizando outro gateway exclusivamente QA.

    const gatewayNovaChave:
    GatewayRevogacaoIvs = {

    async excluirChave(arn) {
        assert.equal(
        arn,
        novaChaveQa,
        );
    },

    async interromperStream(arn) {
        assert.equal(
        arn,
        recursosQa.channelArn,
        );
    },

    async streamAtiva(arn) {
        assert.equal(
        arn,
        recursosQa.channelArn,
        );

        return false;
    },
    };

    const segundaRevogacao =
    await processarRevogacaoTransmissaoQa(
        {
        aulaId,

        sessaoId:
            novaSessao.sessaoId,
        },
        gatewayNovaChave,
    );

    assert.equal(
    segundaRevogacao.revogada,
    true,
    );

    pass("Worker revoga segunda chave da fixture");

    // Criar uma terceira reserva sem provisionar
    // uma nova chave ficticia.

    const terceiraSessao =
    await reservarSessaoTransmissao({
        aulaId,
        usuarioId,
        tokenVersionAutenticada,

        dispositivoId:
        "QA-ENCERRAMENTO",
    });

    const credenciaisTerceira = {
    aulaId,
    usuarioId,
    tokenVersionAutenticada,
    sessaoId:
        terceiraSessao.sessaoId,

    token:
        terceiraSessao.token,
    };

    const encerramento =
    await encerrarSessaoTransmissao(
        credenciaisTerceira,
    );

    assert.equal(
    encerramento.ok,
    true,
    );

    assert.equal(
    encerramento.revogacaoSolicitada,
    true,
    );

    assert.equal(
    encerramento.status,
    "REVOGACAO_PENDENTE",
    );

    pass("Encerramento autenticado solicita revogacao");

    const encerramentoRepetido =
    await encerrarSessaoTransmissao(
        credenciaisTerceira,
    );

    assert.equal(
    encerramentoRepetido.ok,
    true,
    );

    assert.equal(
    encerramentoRepetido.revogacaoSolicitada,
    false,
    );

    assert.equal(
    encerramentoRepetido.status,
    "REVOGACAO_PENDENTE",
    );

    pass("Encerramento autenticado e idempotente");

    const chamadasSemChave: string[] = [];

    const gatewaySemChave:
    GatewayRevogacaoIvs = {

    async excluirChave() {
        chamadasSemChave.push("DELETE_KEY");

        throw new Error(
        "QA_NAO_DEVERIA_EXCLUIR_CHAVE"
        );
    },

    async interromperStream(arn) {
        assert.equal(
        arn,
        recursosQa.channelArn,
        );

        chamadasSemChave.push("STOP_STREAM");
    },

    async streamAtiva(arn) {
        assert.equal(
        arn,
        recursosQa.channelArn,
        );

        chamadasSemChave.push("GET_STREAM");

        return false;
    },
    };

    const revogacaoSemChave =
    await processarRevogacaoTransmissaoQa(
        {
        aulaId,

        sessaoId:
            terceiraSessao.sessaoId,
        },
        gatewaySemChave,
    );

    assert.equal(
    revogacaoSemChave.revogada,
    true,
    );

    assert.deepEqual(
    chamadasSemChave,
    [
        "STOP_STREAM",
        "GET_STREAM",
    ],
    );

    const terceiraRevogada =
    await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
        id: terceiraSessao.sessaoId,
        },
    });

    assert.equal(
    terceiraRevogada.status,
    "REVOGADA",
    );

    assert.equal(
    terceiraRevogada.ivsStreamKeyArn,
    null,
    );

    assert.equal(
    terceiraRevogada.ivsChannelArn,
    recursosQa.channelArn,
    );

    pass("Worker conclui revogacao de reserva sem chave");

  } finally {
    if (aulaCriada) {
      await prisma.$transaction(
        async tx => {
          const aula =
            await tx.aulaAoVivo.findUnique({
              where: {
                id: aulaId,
              },
            });

            assert.ok(aula);

            assert.equal(aula.id, aulaId);
            assert.equal(aula.titulo, titulo);
            assert.equal(aula.criadorUsuarioId, usuarioId);

            assert.equal(aula.streamKey, null);

            assert.ok(
            aula.ivsChannelArn === null ||
            aula.ivsChannelArn === recursosQa.channelArn,
            "A fixture possui um canal IVS inesperado.",
            );

            assert.ok(
            aula.ivsStreamKeyArn === null ||
            aula.ivsStreamKeyArn === recursosQa.streamKeyArn ||
            aula.ivsStreamKeyArn === novaChaveQa,
            "A fixture possui uma chave IVS inesperada.",
            );

          const sessao =
            await tx.liveTransmissaoSessao.findUnique({
              where: {
                aulaAoVivoId: aulaId,
              },
            });

          if (sessao) {
            assert.ok(
            sessao.ivsChannelArn === null ||
            sessao.ivsChannelArn === recursosQa.channelArn,
            );

            assert.ok(
            sessao.ivsStreamKeyArn === null ||
            sessao.ivsStreamKeyArn === recursosQa.streamKeyArn ||
            sessao.ivsStreamKeyArn === novaChaveQa,
            );
          }

          await tx.liveTransmissaoSessao.deleteMany({
            where: {
              aulaAoVivoId: aulaId,
            },
          });

          await tx.aulaAoVivo.delete({
            where: {
              id: aulaId,
            },
          });
        },
      );

      pass("Fixture QA removida com seguranca");
    }
  }

  console.log(`\nTOTAL APROVADO: ${total}`);

  console.log(
    "SESSOES DE TRANSMISSAO GRUPO 3 QA OK",
  );
}

main()
  .catch(error => {
    console.error("[FAIL]", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());