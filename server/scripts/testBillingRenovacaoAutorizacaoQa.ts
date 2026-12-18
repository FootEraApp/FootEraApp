import assert from "node:assert/strict";
import { prisma } from "../prisma.js";

import {
  solicitarAutorizacaoEstorno,
  aprovarAutorizacaoEstorno,
  revogarAutorizacaoEstorno,
} from "../services/billingEstornoAdministrativoService.js";

const PAGAMENTO_ID =
  "4a146d36-6132-4ae4-a62c-92ea0edf0668";

const SOLICITANTE =
  "318946c5-1159-4513-b723-e14c317d8f5b";

const APROVADOR =
  "e7d89777-0a0c-4bb2-93e1-f979fb62bd1b";

const MOTIVO =
  "Teste QA de renovação controlada de autorização financeira.";

let total = 0;

function pass(s: string) {
  total++;
  console.log(`[PASS] ${s}`);
}

async function main() {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.NODE_ENV !== "test" ||
    process.env.MP_ACCESS_TOKEN ||
    process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
    process.env.BILLING_CANCELAMENTO_REAL_HABILITADO !== "false" ||
    [
      "ENABLE_BILLING_SCHEDULER",
      "ENABLE_MP_CONCILIACAO_SCHEDULER",
      "ENABLE_EVENT_REFUNDS_REAL",
      "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
      "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
      "ENABLE_ACCOUNT_PURGE",
    ].some(
      k => process.env[k] !== "false"
    ) ||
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

  process.env.BILLING_REFUND_REQUESTER_IDS =
    SOLICITANTE;

  process.env.BILLING_REFUND_APPROVER_IDS =
    APROVADOR;

  process.env.BILLING_REFUND_EXECUTOR_IDS =
    APROVADOR;

  process.env.BILLING_REFUND_MAX_CENTAVOS =
    "10000";

  const pg =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: PAGAMENTO_ID,
      },

      include: {
        autorizacaoEstorno: true,

        cancelamentoRecurso: {
          include: {
            tentativa: true,
          },
        },
      },
    });

  assert.ok(
    pg.meta &&
    typeof pg.meta === "object" &&
    !Array.isArray(pg.meta) &&
    pg.meta.testeCancelamentoGrupo2 === true
  );

  assert.equal(
    pg.status,
    "APROVADO"
  );

  assert.equal(
    pg.cancelamentoRecurso?.status,
    "PENDENTE_ANALISE"
  );

  assert.equal(
    pg.cancelamentoRecurso?.tentativa,
    null
  );

  assert.equal(
    pg.autorizacaoEstorno?.status,
    "REVOGADA"
  );

  assert.equal(
    pg.autorizacaoEstorno?.consumidoEm,
    null
  );

  pass(
    "Fixture artificial revogada confirmada"
  );

  const renovada =
    await solicitarAutorizacaoEstorno(
      PAGAMENTO_ID,
      SOLICITANTE,
      MOTIVO,
    );

  assert.equal(
    renovada.id,
    pg.autorizacaoEstorno?.id
  );

  assert.equal(
    renovada.status,
    "PENDENTE"
  );

  assert.equal(
    renovada.aprovadorId,
    null
  );

  assert.equal(
    renovada.revogadoEm,
    null
  );

  assert.equal(
    renovada.aprovadoEm,
    null
  );

  pass(
    "Autorizacao revogada renovada"
  );

  await assert.rejects(
    () =>
      solicitarAutorizacaoEstorno(
        PAGAMENTO_ID,
        SOLICITANTE,
        MOTIVO,
      ),

    /BILLING_AUTORIZACAO_JA_EXISTENTE/
  );

  pass(
    "Renovacao duplicada bloqueada"
  );

  await aprovarAutorizacaoEstorno(
    PAGAMENTO_ID,
    APROVADOR,
  );

  pass(
    "Nova aprovacao independente realizada"
  );

  await assert.rejects(
    () =>
      solicitarAutorizacaoEstorno(
        PAGAMENTO_ID,
        SOLICITANTE,
        MOTIVO,
      ),

    /BILLING_AUTORIZACAO_JA_EXISTENTE/
  );

  pass(
    "Autorizacao valida nao pode ser renovada"
  );

  await revogarAutorizacaoEstorno(
    PAGAMENTO_ID,
    APROVADOR,
  );

  const final =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: PAGAMENTO_ID,
      },

      include: {
        autorizacaoEstorno: true,

        beneficios: true,

        cancelamentoRecurso: {
          include: {
            tentativa: true,
          },
        },
      },
    });

  assert.equal(
    final.status,
    "APROVADO"
  );

  assert.equal(
    final.autorizacaoEstorno?.status,
    "REVOGADA"
  );

  assert.equal(
    final.cancelamentoRecurso?.tentativa,
    null
  );

  assert.ok(
    final.beneficios.every(
      b => b.revogadoEm === null
    )
  );

  pass(
    "Pagamento preservado e autorizacao novamente revogada"
  );

  await solicitarAutorizacaoEstorno(
    PAGAMENTO_ID,
    SOLICITANTE,
    MOTIVO,
    );

    await aprovarAutorizacaoEstorno(
    PAGAMENTO_ID,
    APROVADOR,
    );

    const expiracaoSimulada =
    await prisma.billingAutorizacaoEstorno.updateMany({
        where: {
        pagamentoId: PAGAMENTO_ID,
        status: "APROVADA",
        consumidoEm: null,
        },

        data: {
        expiraEm: new Date(
            Date.now() - 1000
        ),
        },
    });

    assert.equal(
    expiracaoSimulada.count,
    1,
    "A fixture QA deveria possuir exatamente uma autorização elegível para expiração"
    );

    const expirada =
    await prisma.billingAutorizacaoEstorno
        .findUniqueOrThrow({
        where: {
            pagamentoId: PAGAMENTO_ID,
        },
        });

    assert.equal(
    expirada.status,
    "APROVADA"
    );

    assert.ok(
    expirada.expiraEm &&
    expirada.expiraEm < new Date()
    );

    const renovadaAposExpiracao =
    await solicitarAutorizacaoEstorno(
        PAGAMENTO_ID,
        SOLICITANTE,
        MOTIVO,
    );

    assert.equal(
    renovadaAposExpiracao.status,
    "PENDENTE"
    );

    assert.equal(
    renovadaAposExpiracao.aprovadorId,
    null
    );

    assert.equal(
    renovadaAposExpiracao.expiraEm,
    null
    );

    pass(
    "Autorizacao expirada renovada com seguranca"
    );

    await aprovarAutorizacaoEstorno(
    PAGAMENTO_ID,
    APROVADOR,
    );

    await revogarAutorizacaoEstorno(
    PAGAMENTO_ID,
    APROVADOR,
    );

    const encerrada =
    await prisma.billingAutorizacaoEstorno
        .findUniqueOrThrow({
        where: {
            pagamentoId: PAGAMENTO_ID,
        },
        });

    assert.equal(
    encerrada.status,
    "REVOGADA"
    );

    assert.equal(
    encerrada.consumidoEm,
    null
    );

    pass(
    "Autorizacao renovada permanece sem execucao financeira"
    );

  console.log(
    `TOTAL APROVADO: ${total}`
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