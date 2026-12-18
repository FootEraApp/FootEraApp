import assert from "node:assert/strict";

import {
  randomUUID,
} from "node:crypto";

import {
  prisma,
} from "../lib/prisma.js";

import {
  registrarSessaoPlayback,
  renovarSessaoPlayback,
  solicitarRevogacaoPlayback,
} from "../services/livePlaybackSessaoService.js";

import {
  revisarSessaoPlayback,
  processarRevogacaoPlayback,
} from "../services/livePlaybackWorker.js";

import {
  verificarAcessoPresencaLive,
} from "../controllers/learningEventosController.js";

import type {
  GatewayRevogacaoPlayback,
} from "../services/livePlaybackRevogacaoService.js";

let total = 0;

function pass(nome: string) {
  total++;

  console.log(`[PASS] ${nome}`);
}

async function confirmarQa() {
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
    process.env.ENABLE_IVS_PLAYBACK_REVOGACAO_REAL,
    "false",
  );

  assert.equal(
    process.env.ENABLE_LIVE_PLAYBACK_SCHEDULER,
    "false",
  );

  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  assert.ok(
    ["localhost", "127.0.0.1"]
      .includes(url.hostname)
  );

  assert.equal(url.port, "5433");

  assert.equal(
    url.pathname,
    "/footera_billing_qa",
  );

  const bancos =
    await prisma.$queryRaw<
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
  await confirmarQa();

  const usuarioId =
    String(
      process.env.QA_LIVE_USUARIO_ID ?? ""
    ).trim();

  assert.ok(usuarioId);

  const usuario =
    await prisma.usuario.findUniqueOrThrow({
      where: {
        id: usuarioId,
      },
    });

  assert.ok(usuario.verified);
  assert.ok(!usuario.deletedAt);
  assert.ok(!usuario.blockedAt);

  const aulaId = randomUUID();

  const channelArn =
    `arn:aws:ivs:us-east-1:123456789012:channel/QA${aulaId.replace(/-/g, "")}`;

  const params = {
    aulaId,
    usuarioId,
    channelArn,

    tokenVersionAutenticada:
      usuario.tokenVersion,

    viewerIdSecret:
      "segredo-playback-exclusivo-testes-grupo3",
  };

  let aulaCriada = false;

  let falharGateway = false;

  const chamadas: Array<{
    channelArn: string;
    viewerId: string;
    versao: number;
  }> = [];

  const gateway: GatewayRevogacaoPlayback = {
    async revogar(
      canal,
      viewerId,
      versao,
    ) {
      chamadas.push({
        channelArn: canal,
        viewerId,
        versao,
      });

      if (falharGateway) {
        throw new Error(
          "QA_FALHA_EXTERNA"
        );
      }
    },
  };

  const negarAcesso =
    async () => false;

  try {
    await prisma.aulaAoVivo.create({
      data: {
        id: aulaId,

        titulo:
          `QA_PLAYBACK_${aulaId}`,

        criadorUsuarioId:
          usuarioId,

        status:
          "AO_VIVO",

        dataInicio:
          new Date(Date.now() - 60_000),

        dataFim:
          new Date(Date.now() + 3_600_000),

        iniciouEm:
          new Date(),

        acessoPago:
          false,

        precoAcesso:
          0,

        gravacaoAtiva:
          false,

        chatAtivo:
          false,

        replayDisponivel:
          false,

        ivsChannelArn:
          channelArn,
      },
    });

    aulaCriada = true;

    pass("Fixture exclusiva criada");

    await assert.rejects(
      () => registrarSessaoPlayback({
        ...params,

        tokenVersionAutenticada:
          usuario.tokenVersion + 1,
      }, verificarAcessoPresencaLive)
    );

    pass("TokenVersion incorreta recusada");

    await assert.rejects(
      () => registrarSessaoPlayback(
        params,
        negarAcesso,
      )
    );

    assert.equal(
      await prisma.livePlaybackSessao.count({
        where: {
          aulaAoVivoId: aulaId,
        },
      }),
      0,
    );

    pass("Acesso negado não cria sessão");

    const primeira =
      await registrarSessaoPlayback(
        params,
        verificarAcessoPresencaLive,
      );

    assert.equal(
      primeira.versaoSessao,
      1,
    );

    pass("Sessão inicial persistida");

    const repetida =
      await registrarSessaoPlayback(
        params,
        verificarAcessoPresencaLive,
      );

    assert.equal(
      repetida.sessaoId,
      primeira.sessaoId,
    );

    pass("Emissão repetida reutiliza sessão ativa");

    const concorrentes =
      await Promise.all([
        registrarSessaoPlayback(
          params,
          verificarAcessoPresencaLive,
        ),

        registrarSessaoPlayback(
          params,
          verificarAcessoPresencaLive,
        ),
      ]);

    assert.ok(
      concorrentes.every(
        item =>
          item.sessaoId === primeira.sessaoId
      )
    );

    pass("Emissão concorrente não duplica sessão");

    const renovacao = {
      aulaId,

      sessaoId:
        primeira.sessaoId,

      usuarioId,

      tokenVersionAutenticada:
        usuario.tokenVersion,
    };

    const renovada =
      await renovarSessaoPlayback(
        renovacao,
        verificarAcessoPresencaLive,
      );

    assert.equal(
      renovada.sessaoId,
      primeira.sessaoId,
    );

    assert.ok(
      renovada.expiraEm > new Date()
    );

    pass("Renovação mantém a sessão ativa");

    await assert.rejects(
      () => renovarSessaoPlayback({
        ...renovacao,

        usuarioId:
          randomUUID(),
      }, verificarAcessoPresencaLive)
    );

    pass("Outro usuário não renova a sessão");

    assert.equal(
      await revisarSessaoPlayback(
        primeira.sessaoId,
        verificarAcessoPresencaLive,
      ),
      false,
    );

    pass("Monitor preserva acesso válido");

    await assert.rejects(
      () => renovarSessaoPlayback(
        renovacao,
        negarAcesso,
      )
    );

    const pendente =
      await prisma.livePlaybackSessao.findUniqueOrThrow({
        where: {
          id: primeira.sessaoId,
        },
      });

    assert.equal(
      pendente.status,
      "REVOGACAO_PENDENTE",
    );

    pass("Perda de acesso persiste revogação");

    const segunda =
      await registrarSessaoPlayback(
        params,
        verificarAcessoPresencaLive,
      );

    assert.equal(
      segunda.versaoSessao,
      2,
    );

    assert.notEqual(
      segunda.sessaoId,
      primeira.sessaoId,
    );

    pass("Nova autorização possui versão superior");

    falharGateway = true;

    const falhou =
      await processarRevogacaoPlayback(
        primeira.sessaoId,
        gateway,
      );

    assert.equal(
      falhou.revogada,
      false,
    );

    const aguardando =
      await prisma.livePlaybackSessao.findUniqueOrThrow({
        where: {
          id: primeira.sessaoId,
        },
      });

    assert.equal(
      aguardando.status,
      "REVOGACAO_PENDENTE",
    );

    assert.ok(
      aguardando.proximaTentativaEm
    );

    pass("Falha externa agenda nova tentativa");

    const quantidadeChamadas =
      chamadas.length;

    await processarRevogacaoPlayback(
      primeira.sessaoId,
      gateway,
    );

    assert.equal(
      chamadas.length,
      quantidadeChamadas,
    );

    pass("Worker respeita prazo de retry");

    await prisma.livePlaybackSessao.update({
      where: {
        id: primeira.sessaoId,
      },

      data: {
        proximaTentativaEm:
          new Date(Date.now() - 1000),
      },
    });

    falharGateway = false;

    const concluida =
      await processarRevogacaoPlayback(
        primeira.sessaoId,
        gateway,
      );

    assert.equal(
      concluida.revogada,
      true,
    );

    assert.equal(
      chamadas.at(-1)?.versao,
      1,
    );

    assert.equal(
      chamadas.at(-1)?.viewerId,
      pendente.viewerId,
    );

    pass("Worker utiliza identificador e versão persistidos");

    const segundaAtual =
      await prisma.livePlaybackSessao.findUniqueOrThrow({
        where: {
          id: segunda.sessaoId,
        },
      });

    assert.equal(
      segundaAtual.status,
      "ATIVA",
    );

    pass("Revogação antiga preserva nova sessão no banco");

    await prisma.livePlaybackSessao.update({
      where: {
        id: segunda.sessaoId,
      },

      data: {
        expiraEm:
          new Date(Date.now() - 1000),
      },
    });

    assert.equal(
      await revisarSessaoPlayback(
        segunda.sessaoId,
        verificarAcessoPresencaLive,
      ),
      true,
    );

    pass("Monitor revoga sessão expirada");

    await processarRevogacaoPlayback(
      segunda.sessaoId,
      gateway,
    );

    const terceira =
      await registrarSessaoPlayback(
        params,
        verificarAcessoPresencaLive,
      );

    assert.equal(
      terceira.versaoSessao,
      3,
    );

    await prisma.aulaAoVivo.update({
      where: {
        id: aulaId,
      },

      data: {
        status: "FINALIZADA",

        finalizouEm:
          new Date(),
      },
    });

    assert.equal(
      await revisarSessaoPlayback(
        terceira.sessaoId,
        verificarAcessoPresencaLive,
      ),
      true,
    );

    pass("Finalização da live solicita revogação");

    await processarRevogacaoPlayback(
      terceira.sessaoId,
      gateway,
    );

    await assert.rejects(
      () => registrarSessaoPlayback(
        params,
        verificarAcessoPresencaLive,
      )
    );

    pass("Live finalizada não emite nova autorização");

    await solicitarRevogacaoPlayback({
      aulaId,
      usuarioId,

      motivo:
        "QA_REVOGACAO_REPETIDA",
    });

    pass("Solicitação repetida de revogação é segura");

  } finally {
    if (aulaCriada) {
      await prisma.livePlaybackSessao.deleteMany({
        where: {
          aulaAoVivoId: aulaId,
        },
      });

      await prisma.aulaAoVivo.delete({
        where: {
          id: aulaId,
        },
      });

      pass("Fixtures exclusivas removidas");
    }
  }

  console.log(
    `\nTOTAL APROVADO: ${total}`
  );

  console.log(
    "SESSOES PLAYBACK GRUPO 3 QA OK"
  );
}

main()
  .catch(error => {
    console.error("[FAIL]", error);

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });