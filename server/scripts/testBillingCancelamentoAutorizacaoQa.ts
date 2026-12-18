import assert from "node:assert/strict";
import { prisma } from "../prisma.js";
import {
  solicitarAutorizacaoEstorno,
  aprovarAutorizacaoEstorno,
  consultarAutorizacaoEstorno,
  revogarAutorizacaoEstorno,
  validarAutorizacaoEstornoAntesDoPreparo,
} from "../services/billingEstornoAdministrativoService.js";
import {
  consultarPreviaEstornoOperacional,
} from "../services/billingEstornoOperacionalService.js";
import {
  adquirirTentativaCancelamentoQa,
  simularResultadoDesconhecidoCancelamentoQa,
} from "../services/billingCancelamentoRecursoTentativaService.js";

const SOLICITANTE =
  "318946c5-1159-4513-b723-e14c317d8f5b";

const APROVADOR =
  "e7d89777-0a0c-4bb2-93e1-f979fb62bd1b";

const MOTIVO =
  "Teste QA de autorização financeira por cancelamento de conteúdo.";

let aprovados = 0;

function pass(mensagem: string) {
  aprovados++;

  console.log(
    `[PASS] ${mensagem}`
  );
}

async function validarAmbiente() {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.NODE_ENV !== "test" ||
    Boolean(process.env.MP_ACCESS_TOKEN) ||
    process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
    process.env.ENABLE_BILLING_SCHEDULER !== "false" ||
    process.env.ENABLE_MP_CONCILIACAO_SCHEDULER !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_REAL !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED !== "false" ||
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !== "false" ||
    url.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "5433" ||
    url.pathname !== "/footera_billing_qa"
  ) {
    throw new Error(
      "QA_AMBIENTE_INSEGURO"
    );
  }

  const banco =
    await prisma.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa"
  );

  pass("Ambiente QA confirmado");
}

async function main() {
  await validarAmbiente();

  // Configuração exclusiva deste processo.
  // Não modifica .env nem permissões no banco.
  process.env.BILLING_REFUND_REQUESTER_IDS =
    SOLICITANTE;

  process.env.BILLING_REFUND_APPROVER_IDS =
    `${SOLICITANTE},${APROVADOR}`;

  process.env.BILLING_REFUND_EXECUTOR_IDS =
    APROVADOR;

  process.env.BILLING_REFUND_MAX_CENTAVOS =
    "10000";

  const admins =
    await prisma.administrador.findMany({
      where: {
        usuarioId: {
          in: [
            SOLICITANTE,
            APROVADOR,
          ],
        },

        usuario: {
          deletedAt: null,
        },
      },
    });

  assert.equal(
    admins.length,
    2,
  );

  pass("Dois administradores ativos");

  const obrigacoes =
    await prisma.billingCancelamentoRecurso.findMany({
      where: {
        status: "PENDENTE_ANALISE",

        pagamento: {
          status: "APROVADO",

          autorizacaoEstorno: null,
        },
      },

      include: {
        pagamento: true,
      },
    });

  const candidatas =
    obrigacoes.filter(item => {
      const meta =
        item.pagamento.meta;

      return (
        meta !== null &&
        typeof meta === "object" &&
        !Array.isArray(meta) &&
        meta.testeCancelamentoGrupo2 === true
      );
    });

  const evento =
    candidatas.find(
      item =>
        item.eventoId &&
        !item.aulaAoVivoId
    );

  const live =
    candidatas.find(
      item =>
        item.aulaAoVivoId &&
        !item.eventoId
    );

  assert.ok(
    evento,
    "Nenhum evento artificial pendente disponível"
  );

  assert.ok(
    live,
    "Nenhuma live artificial pendente disponível"
  );

  pass("Obrigações artificiais identificadas");

  for (const item of [evento, live]) {
    const pagamentoId =
      item.pagamentoId;

    const tipo =
      item.eventoId
        ? "EVENTO"
        : "LIVE";

    await assert.rejects(
      () =>
        solicitarAutorizacaoEstorno(
          pagamentoId,
          APROVADOR,
          MOTIVO,
        ),

      /BILLING_OPERADOR_FINANCEIRO_NAO_AUTORIZADO/
    );

    pass(
      `${tipo}: solicitante não autorizado bloqueado`
    );

    // Simular o cancelamento apenas
    // dos conteúdos artificiais.
    if (item.eventoId) {
      const resultado =
        await prisma.evento.updateMany({
          where: {
            id: item.eventoId,
            status: "ABERTO",
            arquivadoEm: null,
            aulaAoVivoId: null,
          },

          data: {
            status: "CANCELADO",
          },
        });

      assert.equal(
        resultado.count,
        1,
      );
    } else {
      const resultado =
        await prisma.aulaAoVivo.updateMany({
          where: {
            id: item.aulaAoVivoId!,
            status: "AGENDADA",
            iniciouEm: null,
            arquivadoEm: null,
          },

          data: {
            status: "CANCELADA",

            cancelouEm:
              new Date(),

            chatAtivo:
              false,
          },
        });

      assert.equal(
        resultado.count,
        1,
      );
    }

    process.env.BILLING_REFUND_MAX_CENTAVOS =
      "1";

    await assert.rejects(
      () =>
        solicitarAutorizacaoEstorno(
          pagamentoId,
          SOLICITANTE,
          MOTIVO,
        ),

      /BILLING_CANCELAMENTO_LIMITE_EXCEDIDO/
    );

    pass(
      `${tipo}: valor acima do limite bloqueado`
    );

    process.env.BILLING_REFUND_MAX_CENTAVOS =
      "10000";

    const solicitacao =
      await solicitarAutorizacaoEstorno(
        pagamentoId,
        SOLICITANTE,
        MOTIVO,
      );

    assert.equal(
      solicitacao.status,
      "PENDENTE",
    );

    pass(
      `${tipo}: solicitação autorizada`
    );

    await assert.rejects(
      () =>
        solicitarAutorizacaoEstorno(
          pagamentoId,
          SOLICITANTE,
          MOTIVO,
        ),

      /BILLING_AUTORIZACAO_JA_EXISTENTE/
    );

    pass(
      `${tipo}: solicitação duplicada bloqueada`
    );

    await assert.rejects(
      () =>
        aprovarAutorizacaoEstorno(
          pagamentoId,
          SOLICITANTE,
        ),

      /BILLING_AUTORIZACAO_NAO_APROVAVEL/
    );

    pass(
      `${tipo}: autoaprovação bloqueada`
    );

    await aprovarAutorizacaoEstorno(
      pagamentoId,
      APROVADOR,
    );

    const autorizacao =
      await consultarAutorizacaoEstorno(
        pagamentoId,
        APROVADOR,
      );

    assert.ok(autorizacao);

    assert.equal(
      autorizacao.status,
      "APROVADA",
    );

    assert.equal(
      autorizacao.solicitanteId,
      SOLICITANTE,
    );

    assert.equal(
      autorizacao.aprovadorId,
      APROVADOR,
    );

    assert.ok(
      autorizacao.expiraEm &&
      autorizacao.expiraEm > new Date()
    );

    pass(
      `${tipo}: aprovação independente confirmada`
    );

    const previa =
      await consultarPreviaEstornoOperacional(
        pagamentoId,
        APROVADOR,
      );

    assert.equal(
      previa.tipoFluxoFinanceiro,
      "CANCELAMENTO_RECURSO",
    );

    assert.equal(
      previa.preflightAprovado,
      false,
    );

    assert.equal(
      previa.execucaoRealHabilitada,
      false,
    );

    assert.equal(
      previa.estornoExecutado,
      false,
    );

    pass(
      `${tipo}: prévia protegida`
    );

    await assert.rejects(
      () =>
        validarAutorizacaoEstornoAntesDoPreparo(
          pagamentoId,
          APROVADOR,
        ),

      /BILLING_AUTORIZACAO_DADOS_FINANCEIROS_DIVERGENTES/
    );

    pass(
      `${tipo}: executor antigo bloqueado`
    );

    if (
      process.env.BILLING_QA_TESTAR_TENTATIVA_CANCELAMENTO === "true"
    ) {
      const resultados =
        await Promise.allSettled([
          adquirirTentativaCancelamentoQa(
            pagamentoId,
            APROVADOR,
          ),

          adquirirTentativaCancelamentoQa(
            pagamentoId,
            APROVADOR,
          ),
        ]);

      assert.equal(
        resultados.filter(
          item => item.status === "fulfilled"
        ).length,
        1,
      );

      assert.equal(
        resultados.filter(
          item => item.status === "rejected"
        ).length,
        1,
      );

      pass(
        `${tipo}: aquisição concorrente única`
      );

      const tentativa =
        await prisma.billingCancelamentoRecursoTentativa
          .findUniqueOrThrow({
            where: {
              cancelamentoId: item.id,
            },
          });

      assert.equal(
        tentativa.status,
        "INTENCAO_REGISTRADA",
      );

      assert.equal(
        tentativa.ambiente,
        "QA",
      );

      assert.equal(
        tentativa.operacaoExternaExecutada,
        false,
      );

      assert.equal(
        tentativa.postAutorizacaoConsumidaEm,
        null,
      );

      pass(
        `${tipo}: intenção persistida sem envio externo`
      );

      const consumida =
        await prisma.billingAutorizacaoEstorno
          .findUniqueOrThrow({
            where: {
              pagamentoId,
            },
          });

      assert.equal(
        consumida.status,
        "CONSUMIDA",
      );

      assert.ok(
        consumida.consumidoEm
      );

      assert.equal(
        consumida.id,
        tentativa.autorizacaoId,
      );

      pass(
        `${tipo}: autorização consumida uma única vez`
      );

      const desconhecido =
        await simularResultadoDesconhecidoCancelamentoQa(
          pagamentoId,
          APROVADOR,
        );

      assert.equal(
        desconhecido.podeReenviar,
        false,
      );

      assert.equal(
        desconhecido.exigeConciliacao,
        true,
      );

      pass(
        `${tipo}: resultado desconhecido exige conciliação`
      );

      await assert.rejects(
        () =>
          adquirirTentativaCancelamentoQa(
            pagamentoId,
            APROVADOR,
          ),

        /BILLING_CANCELAMENTO_TENTATIVA_EXISTENTE/
      );

      pass(
        `${tipo}: novo envio bloqueado`
      );

      const repeticao =
        await simularResultadoDesconhecidoCancelamentoQa(
          pagamentoId,
          APROVADOR,
        );

      assert.equal(
        repeticao.idempotente,
        true,
      );

      pass(
        `${tipo}: resultado desconhecido idempotente`
      );

      const atual =
        await prisma.pagamento.findUniqueOrThrow({
          where: {
            id: pagamentoId,
          },

          include: {
            beneficios: true,

            cancelamentoRecurso: true,
          },
        });

      assert.equal(
        atual.status,
        "APROVADO",
      );

      assert.equal(
        atual.reembolsadoEm,
        null,
      );

      assert.equal(
        atual.beneficios[0].revogadoEm,
        null,
      );

      assert.equal(
        atual.cancelamentoRecurso?.status,
        "AGUARDANDO_ESTORNO",
      );

      pass(
        `${tipo}: pagamento preservado até confirmação financeira`
      );

      continue;
    }

    await revogarAutorizacaoEstorno(
      pagamentoId,
      APROVADOR,
    );

    const revogada =
      await consultarAutorizacaoEstorno(
        pagamentoId,
        APROVADOR,
      );

    assert.equal(
      revogada?.status,
      "REVOGADA",
    );

    pass(
      `${tipo}: autorização revogada`
    );

    await assert.rejects(
      () =>
        aprovarAutorizacaoEstorno(
          pagamentoId,
          APROVADOR,
        ),

      /BILLING_AUTORIZACAO_NAO_APROVAVEL/
    );

    pass(
      `${tipo}: autorização revogada não pode ser aprovada`
    );

    const pagamento =
      await prisma.pagamento.findUniqueOrThrow({
        where: {
          id: pagamentoId,
        },

        include: {
          beneficios: true,
          cancelamentoRecurso: true,
        },
      });

    assert.equal(
      pagamento.status,
      "APROVADO",
    );

    assert.equal(
      pagamento.reembolsadoEm,
      null,
    );

    assert.equal(
      pagamento.beneficios[0].revogadoEm,
      null,
    );

    assert.equal(
      pagamento.cancelamentoRecurso?.status,
      "PENDENTE_ANALISE",
    );

    pass(
      `${tipo}: nenhuma devolução ou revogação antecipada`
    );

    console.log(
      "Pagamento QA:",
      pagamentoId
    );
  }

  console.log(
    `\nTOTAL APROVADO: ${aprovados}`
  );

  console.log(
    "TESTE AUTORIZACAO CANCELAMENTO QA OK"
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