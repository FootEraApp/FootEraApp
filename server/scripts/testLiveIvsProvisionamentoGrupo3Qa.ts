import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { getActiveContext } from "../services/activeContext.js";
import { canPermission } from "../services/permissions.js";
import {
  reservarSessaoTransmissao,
  encerrarSessaoTransmissao,
  LiveTransmissaoError,
} from "../services/liveTransmissaoSessaoService.js";
import {
  reservarProvisionamentoIvs,
  adquirirProvisionamentoIvs,
  provisionarTransmissaoIvs,
  type GatewayProvisionamentoIvs,
  type RecursosProvisionamentoIvs,
} from "../services/liveIvsProvisionamentoService.js";
import {
  revisarProvisionamentoIvs,
  revogarProvisionamentoIvs,
  liberarSessaoSemProvisionamento,
} from "../services/liveIvsProvisionamentoWorker.js";
import type { GatewayRevogacaoIvs } from "../services/ivsRevogacaoService.js";
import {
  reconciliarProvisionamentoIvs,
} from "../services/liveIvsReconciliacaoService.js";

let total = 0;
function pass(nome: string) {
  total++;
  console.log(`[PASS] ${nome}`);
}

function erroEsperado(code: string) {
  return (error: unknown) => error instanceof LiveTransmissaoError && error.code === code;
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
  const usuarioId = String(process.env.QA_LIVE_USUARIO_ID ?? "").trim();
  assert.ok(usuarioId);
  assert.equal(await canPermission(usuarioId, "CRIAR_AULA_AO_VIVO"), true);
  const contexto = await getActiveContext(usuarioId);
  assert.ok(contexto);
  const pessoal = contexto.kind === "PERSONAL";
  const perfilId = contexto.profileId ?? contexto.tipoUsuarioId ?? null;
  if (pessoal) assert.ok(perfilId);
  else {
    assert.ok(contexto.organizationId);
    assert.ok(contexto.organizationType);
    assert.ok(contexto.legacyOrganizationId);
  }
  const usuario = await prisma.usuario.findUniqueOrThrow({
    where: { id: usuarioId },
    select: { tokenVersion: true },
  });
  const tokenVersionAutenticada = usuario.tokenVersion;
  const fixtures: string[] = [];
  const fixturesGravadas = new Set<string>();

  async function criarFixture(
    gravacaoAtiva = false,
  ) {
    const aulaId = randomUUID();
    await prisma.aulaAoVivo.create({
      data: {
        id: aulaId,
        titulo: `[QA-GRUPO3-IVS] ${aulaId}`,
        status: "AGENDADA",
        dataInicio: new Date(Date.now() + 3_600_000),
        dataFim: new Date(Date.now() + 7_200_000),
        criadorUsuarioId: usuarioId,
        contextoKind: contexto!.kind,
        contextoTipo: String(pessoal ? contexto!.tipoUsuario : contexto!.organizationType),
        contextoPerfilId: pessoal ? perfilId : null,
        contextoOrganizacaoId: pessoal ? null : contexto!.organizationId,
        contextoLegacyOrganizationId: pessoal ? null : contexto!.legacyOrganizationId,
        acessoPago: false,
        gravacaoAtiva,
        chatAtivo: false,
        replayDisponivel: false,
      },
    });
    fixtures.push(aulaId);
    if (gravacaoAtiva) {
      fixturesGravadas.add(aulaId);
    }
    return aulaId;
  }

  async function reservar(aulaId: string) {
    const sessao = await reservarSessaoTransmissao({
      aulaId, usuarioId, tokenVersionAutenticada, dispositivoId: "QA-IVS-PROVISIONAMENTO",
    });
    return { aulaId, usuarioId, tokenVersionAutenticada, sessaoId: sessao.sessaoId, token: sessao.token };
  }

  function criarRecursos(provisionamentoId: string): RecursosProvisionamentoIvs {
    return {
      channelArn: `QA-PROV-CHANNEL-${provisionamentoId}`,
      streamKeyArn: `QA-PROV-KEY-${provisionamentoId}`,
      ingestEndpoint: "qa.invalid",
      playbackUrl: "https://qa.invalid/live.m3u8",
      streamKey: `QA-SECRET-${provisionamentoId}`,
    };
  }

  const gatewayGravado:
    GatewayProvisionamentoIvs = {

    async criarCanal(params) {
      assert.equal(
        params.gravacaoAtiva,
        true,
      );

      return {
        ...criarRecursos(
          params.provisionamentoId
        ),

        recordingConfigurationArn:
          "QA-RECORDING-CONFIG",

        recordingS3Prefix:
          "ivs/v1/123456789012/",
      };
    },
  };

  let criacoes = 0;
  const gateway: GatewayProvisionamentoIvs = {
    async criarCanal(params) {
      criacoes++;
      return criarRecursos(params.provisionamentoId);
    },
  };

  const chamadas: string[] = [];
  function gatewayRevogacao(recursos: RecursosProvisionamentoIvs): GatewayRevogacaoIvs {
    return {
      async excluirChave(arn) {
        assert.equal(arn, recursos.streamKeyArn);
        chamadas.push("DELETE_KEY");
      },
      async interromperStream(arn) {
        assert.equal(arn, recursos.channelArn);
        chamadas.push("STOP_STREAM");
      },
      async streamAtiva(arn) {
        assert.equal(arn, recursos.channelArn);
        chamadas.push("GET_STREAM");
        return false;
      },
    };
  }

  try {
    const aulaId = await criarFixture();
    const credenciais = await reservar(aulaId);

    await assert.rejects(
      () => reservarProvisionamentoIvs({ ...credenciais, token: "TOKEN-INVALIDO" }),
      erroEsperado("LIVE_SESSAO_INVALIDA"),
    );
    assert.equal(await prisma.liveIvsProvisionamento.count({ where: { aulaAoVivoId: aulaId } }), 0);
    pass("Token invalido nao cria provisionamento");

    const reservas = await Promise.all([
      reservarProvisionamentoIvs(credenciais),
      reservarProvisionamentoIvs(credenciais),
    ]);
    assert.equal(reservas.filter(r => r.criada).length, 1);
    assert.equal(reservas[0].provisionamento.id, reservas[1].provisionamento.id);
    pass("Reserva de provisionamento exclusiva e idempotente");

    // Testa concorrencia mantendo a primeira
    // operacao externa em andamento.

    let liberarCriacao!: () => void;
    let sinalizarCriacaoIniciada!: () => void;

    const criacaoIniciada = new Promise<void>(
      resolve => {
        sinalizarCriacaoIniciada = resolve;
      },
    );

    const bloqueioCriacao = new Promise<void>(
      resolve => {
        liberarCriacao = resolve;
      },
    );

    const gatewayConcorrente: GatewayProvisionamentoIvs = {
      async criarCanal(params) {
        criacoes++;

        sinalizarCriacaoIniciada();

        await bloqueioCriacao;

        return criarRecursos(
          params.provisionamentoId,
        );
      },
    };

    const primeiraOperacao =
      provisionarTransmissaoIvs(
        credenciais,
        gatewayConcorrente,
      );

    // Registra o tratamento de rejeicao imediatamente.

    const primeiraObservada =
      Promise.allSettled([
        primeiraOperacao,
      ]);

    try {
      await Promise.race([
        criacaoIniciada,

        primeiraObservada.then(() => {
          throw new Error(
            "QA_PRIMEIRA_CRIACAO_TERMINOU_ANTES_DO_BLOQUEIO"
          );
        }),
      ]);

      // A primeira operacao ainda esta criando
      // os recursos externos.

      const segundaOperacao =
        await Promise.allSettled([
          provisionarTransmissaoIvs(
            credenciais,
            gateway,
          ),
        ]);

      const segunda = segundaOperacao[0];

      assert.equal(
        segunda.status,
        "rejected",
        "A segunda criacao deveria ser recusada.",
      );

      if (segunda.status === "rejected") {
        const erro = segunda.reason;

        console.log(
          "[QA] Rejeicao concorrente:",
          {
            name: erro?.name,
            code: erro?.code,
            message: erro?.message,
          },
        );

        assert.ok(
          erroEsperado(
            "LIVE_PROVISIONAMENTO_OCUPADO"
          )(erro),

          `Erro inesperado na concorrencia: ${
            erro?.code ?? erro?.name ?? "DESCONHECIDO"
          }`,
        );
      }

      assert.equal(
        criacoes,
        1,
        "Somente uma chamada externa deveria ocorrer.",
      );

    } finally {
      liberarCriacao();

      await primeiraObservada;
    }

    const sucesso =
      (await primeiraObservada).filter(
        resultado =>
          resultado.status === "fulfilled",
      );

    assert.equal(sucesso.length, 1);
    assert.equal(criacoes, 1);

    pass("Somente uma criacao externa concorrente");

    const provisionamento = await prisma.liveIvsProvisionamento.findUniqueOrThrow({
      where: { sessaoId: credenciais.sessaoId },
    });
    const recursos = criarRecursos(provisionamento.id);
    const alvo = { aulaId, provisionamentoId: provisionamento.id };
    const aula = await prisma.aulaAoVivo.findUniqueOrThrow({ where: { id: aulaId } });
    const sessao = await prisma.liveTransmissaoSessao.findUniqueOrThrow({ where: { id: credenciais.sessaoId } });
    assert.equal(provisionamento.status, "CONFIGURADO");
    assert.equal(sessao.status, "ATIVA");
    assert.equal(aula.ivsChannelArn, recursos.channelArn);
    assert.equal(aula.ivsStreamKeyArn, recursos.streamKeyArn);
    assert.equal(sessao.ivsChannelArn, recursos.channelArn);
    assert.equal(aula.streamKey, null);
    assert.equal(JSON.stringify(provisionamento).includes(recursos.streamKey), false);
    if (sucesso[0].status !== "fulfilled") throw new Error("QA_SEM_SUCESSO");
    assert.equal(sucesso[0].value.streamKey, recursos.streamKey);
    pass("Ativacao e recursos persistidos sem guardar chave secreta");

    const criacoesAntesDaRepeticao =
      criacoes;

    await assert.rejects(
      () => provisionarTransmissaoIvs(
        credenciais,
        gateway,
      ),

      erroEsperado(
        "LIVE_RESERVA_INVALIDA"
      ),
    );

    assert.equal(
      criacoes,
      criacoesAntesDaRepeticao,
    );

    pass("Sessao ativa nao permite repetir provisionamento");

    assert.equal((await revisarProvisionamentoIvs(alvo)).alterado, false);
    pass("Monitor preserva provisionamento autorizado");

    await encerrarSessaoTransmissao(credenciais);
    assert.equal((await revisarProvisionamentoIvs(alvo)).alterado, true);
    assert.equal((await prisma.liveIvsProvisionamento.findUniqueOrThrow({ where: { id: provisionamento.id } })).status, "REVOGACAO_PENDENTE");
    pass("Encerramento da sessao solicita revogacao da geracao");

    await assert.rejects(() => reservar(aulaId), erroEsperado("LIVE_SESSAO_OCUPADA"));
    pass("Nova sessao bloqueada antes da revogacao");

    // Simula uma reserva de worker abandonada. O canal pertence somente a esta geração.
    await prisma.liveIvsProvisionamento.update({
      where: { id: provisionamento.id },
      data: {
        status: "REVOGANDO", operacaoReservaId: randomUUID(),
        operacaoReservadaAte: new Date(Date.now() - 1000),
      },
    });
    const revogacao = await revogarProvisionamentoIvs(alvo, gatewayRevogacao(recursos));
    assert.equal(revogacao.revogada, true);
    assert.deepEqual(chamadas, ["DELETE_KEY", "STOP_STREAM", "GET_STREAM"]);
    const historico = await prisma.liveIvsProvisionamento.findUniqueOrThrow({ where: { id: provisionamento.id } });
    assert.equal(historico.status, "REVOGADO");
    assert.equal(historico.ivsChannelArn, recursos.channelArn);
    assert.equal(historico.ivsStreamKeyArn, recursos.streamKeyArn);
    assert.equal((await prisma.aulaAoVivo.findUniqueOrThrow({ where: { id: aulaId } })).ivsStreamKeyArn, null);
    assert.equal((await prisma.liveTransmissaoSessao.findUniqueOrThrow({ where: { id: credenciais.sessaoId } })).status, "REVOGADA");
    pass("Worker recupera revogacao expirada e preserva historico");

    const nova = await reservar(aulaId);
    await provisionarTransmissaoIvs(nova, gateway);
    const novoProvisionamento = await prisma.liveIvsProvisionamento.findUniqueOrThrow({ where: { sessaoId: nova.sessaoId } });
    assert.notEqual(novoProvisionamento.ivsChannelArn, historico.ivsChannelArn);
    assert.equal(await prisma.liveIvsProvisionamento.count({ where: { aulaAoVivoId: aulaId } }), 2);
    const antes = chamadas.length;
    assert.equal((await revogarProvisionamentoIvs(alvo, gatewayRevogacao(recursos))).ignorada, true);
    assert.equal(chamadas.length, antes);
    assert.equal((await prisma.liveTransmissaoSessao.findUniqueOrThrow({ where: { id: nova.sessaoId } })).status, "ATIVA");
    pass("Nova geracao usa canal distinto e worker antigo e ignorado");

    // Encerramento durante a criação: nenhum segredo deve retornar.
    const aulaTardia = await criarFixture();
    const tardia = await reservar(aulaTardia);
    await assert.rejects(() => provisionarTransmissaoIvs(tardia, {
      async criarCanal(params) {
        await encerrarSessaoTransmissao(tardia);
        return criarRecursos(params.provisionamentoId);
      },
    }), erroEsperado("LIVE_RESERVA_INVALIDA"));
    const registroTardio = await prisma.liveIvsProvisionamento.findUniqueOrThrow({ where: { sessaoId: tardia.sessaoId } });
    assert.equal(registroTardio.status, "REVOGACAO_PENDENTE");
    assert.ok(registroTardio.ivsChannelArn);
    assert.equal((await prisma.aulaAoVivo.findUniqueOrThrow({ where: { id: aulaTardia } })).ivsChannelArn, null);
    pass("Perda de autorizacao durante criacao impede entrega e preserva ARNs");

    // Resposta perdida: não repetir a criação nem declarar que o canal inexiste.
    const aulaIncerta = await criarFixture();
    const incerta = await reservar(aulaIncerta);
    let chamadasIncerta = 0;
    const gatewayIncerto: GatewayProvisionamentoIvs = {
      async criarCanal() {
        chamadasIncerta++;
        throw new Error("QA_RESPOSTA_PERDIDA");
      },
    };
    await assert.rejects(() => provisionarTransmissaoIvs(incerta, gatewayIncerto), erroEsperado("IVS_RESULTADO_INDETERMINADO"));
    const registroIncerto = await prisma.liveIvsProvisionamento.findUniqueOrThrow({ where: { sessaoId: incerta.sessaoId } });
    assert.equal(registroIncerto.status, "RECONCILIACAO_PENDENTE");
    assert.equal((await prisma.liveTransmissaoSessao.findUniqueOrThrow({ where: { id: incerta.sessaoId } })).status, "REVOGACAO_PENDENTE");
    await assert.rejects(() => provisionarTransmissaoIvs(incerta, gatewayIncerto), erroEsperado("LIVE_RESERVA_INVALIDA"));
    assert.equal(chamadasIncerta, 1);
    pass("Resposta perdida nao cria canal novamente");

    const alvoIncerto = {
  aulaId: aulaIncerta,

  provisionamentoId:
    registroIncerto.id,
};

// Simula o prazo da operacao anterior
// ja encerrado.

await prisma.liveIvsProvisionamento.update({
  where: {
    id: registroIncerto.id,
  },

  data: {
    operacaoReservadaAte:
      new Date(Date.now() - 1000),

    proximaTentativaEm:
      new Date(Date.now() - 1000),
  },
});

const falhaConsulta =
  await reconciliarProvisionamentoIvs(
    alvoIncerto,

    {
      async localizarCanais() {
        throw new Error(
          "QA_AWS_INDISPONIVEL"
        );
      },
    },
  );

assert.equal(
  falhaConsulta.reconciliado,
  false,
);

assert.equal(
  falhaConsulta.motivo,
  "IVS_CONSULTA_RECONCILIACAO_FALHOU",
);

const registroAposFalha =
  await prisma.liveIvsProvisionamento.findUniqueOrThrow({
    where: {
      id: registroIncerto.id,
    },
  });

assert.equal(
  registroAposFalha.status,
  "RECONCILIACAO_PENDENTE",
);

assert.ok(
  registroAposFalha.proximaTentativaEm &&
  registroAposFalha.proximaTentativaEm >
    new Date()
);

pass(
  "Falha externa preserva reconciliacao e agenda nova tentativa"
);

let consultasDuranteEspera = 0;

const tentativaAntecipada =
  await reconciliarProvisionamentoIvs(
    alvoIncerto,

    {
      async localizarCanais() {
        consultasDuranteEspera++;

        return [];
      },
    },
  );

assert.equal(
  tentativaAntecipada.motivo,
  "AGUARDANDO_NOVA_TENTATIVA",
);

assert.equal(
  consultasDuranteEspera,
  0,
);

pass(
  "Reconciliacao respeita prazo antes de consultar novamente"
);

// Antecipar novamente o prazo apenas
// para continuar os testes da fixture.

await prisma.liveIvsProvisionamento.update({
  where: {
    id: registroIncerto.id,
  },

  data: {
    proximaTentativaEm:
      new Date(
        Date.now() - 1000
      ),
  },
});

const naoEncontrado =
  await reconciliarProvisionamentoIvs(
    alvoIncerto,
    {
      async localizarCanais() {
        return [];
      },
    },
  );

assert.equal(
  naoEncontrado.reconciliado,
  false,
);

assert.equal(
  naoEncontrado.motivo,
  "IVS_CANAL_AINDA_NAO_LOCALIZADO",
);

assert.equal(
  (
    await prisma.liveIvsProvisionamento.findUniqueOrThrow({
      where: {
        id: registroIncerto.id,
      },
    })
  ).status,
  "RECONCILIACAO_PENDENTE",
);

pass(
  "Ausencia de canal nao confirma revogacao"
);

// Antecipar apenas o prazo da fixture QA.

await prisma.liveIvsProvisionamento.update({
  where: {
    id: registroIncerto.id,
  },

  data: {
    proximaTentativaEm:
      new Date(Date.now() - 1000),
  },
});

const recursosRecuperados =
  criarRecursos(
    registroIncerto.id,
  );

const recuperacao =
  await reconciliarProvisionamentoIvs(
    alvoIncerto,

    {
      async localizarCanais(params) {
        return [
          {
            channelArn:
              recursosRecuperados.channelArn,

            streamKeyArn:
              recursosRecuperados.streamKeyArn,

            nomeCanal:
              params.nomeCanal,

            aulaId:
              params.aulaId,

            sessaoId:
              params.sessaoId,

            provisionamentoId:
              params.provisionamentoId,
          },
        ];
      },
    },
  );

  assert.equal(
    recuperacao.reconciliado,
    true,
  );

  const registroRecuperado =
    await prisma.liveIvsProvisionamento.findUniqueOrThrow({
      where: {
        id: registroIncerto.id,
      },
    });

  assert.equal(
    registroRecuperado.status,
    "REVOGACAO_PENDENTE",
  );

  assert.equal(
    registroRecuperado.ivsChannelArn,
    recursosRecuperados.channelArn,
  );

  assert.equal(
    registroRecuperado.ivsStreamKeyArn,
    recursosRecuperados.streamKeyArn,
  );

  pass(
    "Canal abandonado localizado e encaminhado para revogacao"
  );

  const revogacaoRecuperada =
    await revogarProvisionamentoIvs(
      alvoIncerto,

      gatewayRevogacao(
        recursosRecuperados,
      ),
    );

  assert.equal(
    revogacaoRecuperada.revogada,
    true,
  );

  assert.equal(
    (
      await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
          id: incerta.sessaoId,
        },
      })
    ).status,
    "REVOGADA",
  );

  pass(
    "Recursos recuperados revogados com sucesso"
  );

  const reservaRecuperada =
    await reservar(
      aulaIncerta,
    );

  assert.notEqual(
    reservaRecuperada.sessaoId,
    incerta.sessaoId,
  );

  pass(
    "Nova sessao permitida apos reconciliacao e revogacao"
  );

    // Simula queda após aquisição, antes de receber resposta externa.
    const aulaQueda = await criarFixture();
    const queda = await reservar(aulaQueda);
    const registroQueda = (await reservarProvisionamentoIvs(queda)).provisionamento;
    assert.ok(await adquirirProvisionamentoIvs({ ...queda, provisionamentoId: registroQueda.id }));
    await prisma.liveIvsProvisionamento.update({
      where: { id: registroQueda.id },
      data: { operacaoReservadaAte: new Date(Date.now() - 1000) },
    });
    assert.equal((await revisarProvisionamentoIvs({ aulaId: aulaQueda, provisionamentoId: registroQueda.id })).alterado, true);
    assert.equal((await prisma.liveIvsProvisionamento.findUniqueOrThrow({ where: { id: registroQueda.id } })).status, "RECONCILIACAO_PENDENTE");
    pass("Criacao abandonada exige reconciliacao");

    const aulaSemCriacao = await criarFixture();
    const semCriacao = await reservar(aulaSemCriacao);
    const registroSemCriacao = (await reservarProvisionamentoIvs(semCriacao)).provisionamento;
    await encerrarSessaoTransmissao(semCriacao);
    assert.equal((await revisarProvisionamentoIvs({ aulaId: aulaSemCriacao, provisionamentoId: registroSemCriacao.id })).alterado, true);
    assert.equal((await prisma.liveIvsProvisionamento.findUniqueOrThrow({ where: { id: registroSemCriacao.id } })).status, "REVOGADO");
    assert.equal((await prisma.liveTransmissaoSessao.findUniqueOrThrow({ where: { id: semCriacao.sessaoId } })).status, "REVOGADA");
    pass("Reserva cancelada antes da criacao e liberada sem AWS");
    // Sessao encerrada antes de registrar
    // qualquer provisionamento IVS.

    const aulaSemProvisionamento =
      await criarFixture();

    const sessaoSemProvisionamento =
      await reservar(
        aulaSemProvisionamento,
      );

    await encerrarSessaoTransmissao(
      sessaoSemProvisionamento,
    );

    assert.equal(
      await prisma.liveIvsProvisionamento.count({
        where: {
          aulaAoVivoId:
            aulaSemProvisionamento,
        },
      }),
      0,
    );

    const liberacao =
      await liberarSessaoSemProvisionamento({
        aulaId:
          aulaSemProvisionamento,

        sessaoId:
          sessaoSemProvisionamento.sessaoId,
      });

    assert.equal(
      liberacao.liberada,
      true,
    );

    const sessaoLiberada =
      await prisma.liveTransmissaoSessao.findUniqueOrThrow({
        where: {
          id:
            sessaoSemProvisionamento.sessaoId,
        },
      });

    assert.equal(
      sessaoLiberada.status,
      "REVOGADA",
    );

    pass(
      "Sessao sem provisionamento liberada sem AWS"
    );

    const novaReservaSemProvisionamento =
      await reservar(
        aulaSemProvisionamento,
      );

    assert.notEqual(
      novaReservaSemProvisionamento.sessaoId,

      sessaoSemProvisionamento.sessaoId,
    );

    pass(
      "Nova reserva permitida apos liberar sessao sem recursos"
    );

    // ======================================================
    // RECONCILIACAO DE CANAL SEM CHAVE IDENTIFICADA
    // ======================================================

    const aulaSemChave =
      await criarFixture();

    const credenciaisSemChave =
      await reservar(aulaSemChave);

    const reservaSemChave =
      await reservarProvisionamentoIvs(
        credenciaisSemChave
      );

    const registroSemChave =
      reservaSemChave.provisionamento;

    const alvoSemChave = {
      aulaId: aulaSemChave,

      provisionamentoId:
        registroSemChave.id,
    };

    await prisma.liveIvsProvisionamento.update({
      where: {
        id: registroSemChave.id,
      },

      data: {
        status: "RECONCILIACAO_PENDENTE",

        operacaoReservadaAte: null,

        proximaTentativaEm: null,
      },
    });

    const recursosSemChave =
      criarRecursos(
        registroSemChave.id
      );

    const reconciliacaoSemChave =
      await reconciliarProvisionamentoIvs(
        alvoSemChave,

        {
          async localizarCanais(params) {
            return [{
              ...params,

              channelArn:
                recursosSemChave.channelArn,

              streamKeyArn:
                null,
            }];
          },
        },
      );

    assert.equal(
      reconciliacaoSemChave.reconciliado,
      true,
    );

    const pendenteSemChave =
      await prisma.liveIvsProvisionamento
        .findUniqueOrThrow({
          where: {
            id: registroSemChave.id,
          },
        });

    assert.equal(
      pendenteSemChave.status,
      "REVOGACAO_PENDENTE",
    );

    assert.equal(
      pendenteSemChave.ivsStreamKeyArn,
      null,
    );

    pass(
      "Canal sem chave identificada pode ser encaminhado para revogacao"
    );

    // Uma revogacao sem confirmacao
    // da ausencia de chaves precisa falhar.

    const revogacaoInsegura =
      await revogarProvisionamentoIvs(
        alvoSemChave,

        gatewayRevogacao(
          recursosSemChave
        ),
      );

    assert.equal(
      revogacaoInsegura.revogada,
      false,
    );

    pass(
      "Canal sem chave exige confirmacao explicita"
    );

    await prisma.liveIvsProvisionamento.update({
      where: {
        id: registroSemChave.id,
      },

      data: {
        proximaTentativaEm:
          new Date(Date.now() - 1000),
      },
    });

    // Simular que ainda existe uma chave.

    const revogacaoComChave =
      await revogarProvisionamentoIvs(
        alvoSemChave,

        {
          ...gatewayRevogacao(
            recursosSemChave
          ),

          async confirmarCanalSemChaves() {
            throw new Error(
              "IVS_CANAL_AINDA_POSSUI_CHAVE"
            );
          },
        },
      );

    assert.equal(
      revogacaoComChave.revogada,
      false,
    );

    pass(
      "Canal com chave ainda existente nao confirma revogacao"
    );

    await prisma.liveIvsProvisionamento.update({
      where: {
        id: registroSemChave.id,
      },

      data: {
        proximaTentativaEm:
          new Date(Date.now() - 1000),
      },
    });

    let confirmacoesSemChave = 0;

    const revogacaoSegura =
      await revogarProvisionamentoIvs(
        alvoSemChave,

        {
          async excluirChave() {
            assert.fail(
              "Nao deveria excluir chave desconhecida"
            );
          },

          async interromperStream(arn) {
            assert.equal(
              arn,
              recursosSemChave.channelArn,
            );
          },

          async streamAtiva(arn) {
            assert.equal(
              arn,
              recursosSemChave.channelArn,
            );

            return false;
          },

          async confirmarCanalSemChaves(arn) {
            assert.equal(
              arn,
              recursosSemChave.channelArn,
            );

            confirmacoesSemChave++;
          },
        },
      );

    assert.equal(
      revogacaoSegura.revogada,
      true,
    );

    assert.equal(
      confirmacoesSemChave,
      2,
    );

    pass(
      "Canal sem chave e sem transmissao pode ser revogado"
    );

    const historicoSemChave =
      await prisma.liveIvsProvisionamento
        .findUniqueOrThrow({
          where: {
            id: registroSemChave.id,
          },
        });

    assert.equal(
      historicoSemChave.status,
      "REVOGADO",
    );

    assert.equal(
      historicoSemChave.ivsChannelArn,
      recursosSemChave.channelArn,
    );

    assert.equal(
      historicoSemChave.configuradoEm,
      null,
    );

    pass(
      "Revogacao sem chave preserva historico"
    );

    const sessaoDepoisSemChave =
      await reservar(aulaSemChave);

    assert.notEqual(
      sessaoDepoisSemChave.sessaoId,
      credenciaisSemChave.sessaoId,
    );

    pass(
      "Nova sessao permitida apos revogacao segura de canal sem chave"
    );

    // ======================================================
    // RETOMADA DE LIVE COM GRAVACAO ATIVA
    // ======================================================

    const flagsRetomada = [
      "ENABLE_LIVE_REPLAY_MULTIGERACAO",
      "ENABLE_REPLAY_PRIVADO",
      "ENABLE_REPLAY_SCHEDULER",
      "ENABLE_REPLAY_COBERTURA_ESTRITA",
    ] as const;

    const flagsOriginais =
      new Map(
        flagsRetomada.map(
          flag => [
            flag,
            process.env[flag],
          ]
        )
      );

    try {
      for (const flag of flagsRetomada) {
        process.env[flag] = "false";
      }

      const aulaGravada =
        await criarFixture(true);

      const primeiraSessao =
        await reservar(aulaGravada);

      await provisionarTransmissaoIvs(
        primeiraSessao,
        gatewayGravado,
      );

      const primeiraGeracao =
        await prisma.liveIvsProvisionamento
          .findUniqueOrThrow({
            where: {
              sessaoId:
                primeiraSessao.sessaoId,
            },
          });

      assert.equal(
        primeiraGeracao.status,
        "CONFIGURADO",
      );

      assert.equal(
        primeiraGeracao.recordingConfigurationArn,
        "QA-RECORDING-CONFIG",
      );

      assert.ok(
        primeiraGeracao.configuradoEm
      );

      pass(
        "Primeira geracao gravada possui configuracao persistida"
      );

      // Simula aula iniciada.
      await prisma.aulaAoVivo.update({
        where: {
          id: aulaGravada,
        },

        data: {
          status: "AO_VIVO",
          iniciouEm: new Date(),
        },
      });

      await encerrarSessaoTransmissao(
        primeiraSessao
      );

      const alvoPrimeiraGeracao = {
        aulaId: aulaGravada,

        provisionamentoId:
          primeiraGeracao.id,
      };

      await revisarProvisionamentoIvs(
        alvoPrimeiraGeracao
      );

      await assert.rejects(
        () => reservar(aulaGravada),

        erroEsperado(
          "LIVE_SESSAO_OCUPADA"
        ),
      );

      pass(
        "Live gravada nao retoma antes da revogacao anterior"
      );

      const revogacaoPrimeiraGeracao =
        await revogarProvisionamentoIvs(
          alvoPrimeiraGeracao,

          gatewayRevogacao(
            criarRecursos(
              primeiraGeracao.id
            )
          ),
        );

      assert.equal(
        revogacaoPrimeiraGeracao.revogada,
        true,
      );

      const segundaSessao =
        await reservar(aulaGravada);

      await assert.rejects(
        () =>
          reservarProvisionamentoIvs(
            segundaSessao
          ),

        erroEsperado(
          "LIVE_REPLAY_MULTIGERACAO_PENDENTE"
        ),
      );

      pass(
        "Retomada gravada permanece bloqueada com flags desativadas"
      );

      // Ativar somente as regras internas
      // neste processo de teste.
      for (const flag of flagsRetomada) {
        process.env[flag] = "true";
      }

      // Cada uma das protecoes deve ser
      // obrigatoria individualmente.
      for (const flag of flagsRetomada) {
        process.env[flag] = "false";

        await assert.rejects(
          () =>
            reservarProvisionamentoIvs(
              segundaSessao
            ),

          erroEsperado(
            "LIVE_REPLAY_MULTIGERACAO_PENDENTE"
          ),
        );

        process.env[flag] = "true";

        pass(
          `Retomada gravada exige ${flag}`
        );
      }

      // Todas as protecoes habilitadas.
      await provisionarTransmissaoIvs(
        segundaSessao,
        gatewayGravado,
      );

      const segundaGeracao =
        await prisma.liveIvsProvisionamento
          .findUniqueOrThrow({
            where: {
              sessaoId:
                segundaSessao.sessaoId,
            },
          });

      assert.equal(
        segundaGeracao.status,
        "CONFIGURADO",
      );

      assert.notEqual(
        segundaGeracao.ivsChannelArn,

        primeiraGeracao.ivsChannelArn,
      );

      assert.notEqual(
        segundaGeracao.ivsStreamKeyArn,

        primeiraGeracao.ivsStreamKeyArn,
      );

      pass(
        "Live gravada retoma utilizando novos recursos IVS"
      );

      const historicoGravado =
        await prisma.liveIvsProvisionamento
          .findMany({
            where: {
              aulaAoVivoId:
                aulaGravada,
            },
          });

      assert.equal(
        historicoGravado.length,
        2,
      );

      const anterior =
        historicoGravado.find(
          item =>
            item.id === primeiraGeracao.id
        );

      assert.equal(
        anterior?.status,
        "REVOGADO",
      );

      assert.equal(
        anterior?.ivsChannelArn,
        primeiraGeracao.ivsChannelArn,
      );

      assert.equal(
        anterior?.recordingConfigurationArn,
        primeiraGeracao.recordingConfigurationArn,
      );

      pass(
        "Retomada gravada preserva recursos da gravacao anterior"
      );

      const aulaRetomada =
        await prisma.aulaAoVivo
          .findUniqueOrThrow({
            where: {
              id: aulaGravada,
            },
          });

      assert.equal(
        aulaRetomada.status,
        "AO_VIVO",
      );

      assert.equal(
        aulaRetomada.ivsChannelArn,
        segundaGeracao.ivsChannelArn,
      );

      assert.equal(
        aulaRetomada.streamKey,
        null,
      );

      pass(
        "Retomada mantém a aula original sem persistir chave secreta"
      );

      await encerrarSessaoTransmissao(
        segundaSessao
      );

      const alvoSegundaGeracao = {
        aulaId: aulaGravada,

        provisionamentoId:
          segundaGeracao.id,
      };

      await revisarProvisionamentoIvs(
        alvoSegundaGeracao
      );

      const encerramento =
        await revogarProvisionamentoIvs(
          alvoSegundaGeracao,

          gatewayRevogacao(
            criarRecursos(
              segundaGeracao.id
            )
          ),
        );

      assert.equal(
        encerramento.revogada,
        true,
      );

      const geracoesEncerradas =
        await prisma.liveIvsProvisionamento
          .count({
            where: {
              aulaAoVivoId:
                aulaGravada,

              status:
                "REVOGADO",
            },
          });

      assert.equal(
        geracoesEncerradas,
        2,
      );

      pass(
        "Todas as geracoes gravadas permanecem no historico apos revogacao"
      );

    } finally {
      for (const flag of flagsRetomada) {
        const valor =
          flagsOriginais.get(flag);

        if (valor === undefined) {
          delete process.env[flag];

        } else {
          process.env[flag] = valor;
        }
      }
    }
  } finally {
    for (const aulaId of fixtures) {
      await prisma.$transaction(async tx => {
        const aula = await tx.aulaAoVivo.findUniqueOrThrow({ where: { id: aulaId } });
        assert.equal(aula.titulo, `[QA-GRUPO3-IVS] ${aulaId}`);
        assert.equal(aula.criadorUsuarioId, usuarioId);
        assert.equal(aula.streamKey, null);
        assert.equal(aula.acessoPago, false);
        assert.equal(
          aula.gravacaoAtiva,
          fixturesGravadas.has(aulaId),
        );
        const registros = await tx.liveIvsProvisionamento.findMany({ where: { aulaAoVivoId: aulaId } });
        const canais = new Set(registros.map(r => `QA-PROV-CHANNEL-${r.id}`));
        const chaves = new Set(registros.map(r => `QA-PROV-KEY-${r.id}`));
        for (const r of registros) {
          assert.ok(r.ivsChannelArn === null || r.ivsChannelArn === `QA-PROV-CHANNEL-${r.id}`);
          assert.ok(r.ivsStreamKeyArn === null || r.ivsStreamKeyArn === `QA-PROV-KEY-${r.id}`);
        }
        assert.ok(aula.ivsChannelArn === null || canais.has(aula.ivsChannelArn));
        assert.ok(aula.ivsStreamKeyArn === null || chaves.has(aula.ivsStreamKeyArn));
        const sessao = await tx.liveTransmissaoSessao.findUnique({ where: { aulaAoVivoId: aulaId } });
        if (sessao) {
          assert.ok(sessao.ivsChannelArn === null || canais.has(sessao.ivsChannelArn));
          assert.ok(sessao.ivsStreamKeyArn === null || chaves.has(sessao.ivsStreamKeyArn));
        }
        assert.equal(await tx.evento.count({ where: { aulaAoVivoId: aulaId } }), 0);
        await tx.liveIvsProvisionamento.deleteMany({ where: { aulaAoVivoId: aulaId } });
        await tx.liveTransmissaoSessao.deleteMany({ where: { aulaAoVivoId: aulaId } });
        await tx.aulaAoVivo.delete({ where: { id: aulaId } });
      });
    }
    pass("Fixtures exclusivas de provisionamento removidas");
  }
  console.log(`\nTOTAL APROVADO: ${total}`);
  console.log("PROVISIONAMENTO IVS GRUPO 3 QA OK");
}

main().catch(error => {
  console.error("[FAIL]", error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
