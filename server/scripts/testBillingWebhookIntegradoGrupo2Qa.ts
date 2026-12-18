import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";

import type {
  Request,
  Response,
} from "express";

import { prisma } from "../prisma.js";

import {
  configurarConsultorMercadoPagoQa,
} from "../services/billingMercadoPagoGateway.js";

import {
  mercadoPagoWebhook,
} from "../controllers/billingController.js";

import type {
  PagamentoMercadoPago,
} from "../services/billingConciliacaoMercadoPagoService.js";

let total = 0;

function pass(mensagem: string) {
  total++;
  console.log(`[PASS] ${mensagem}`);
}

async function validarAmbiente() {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.NODE_ENV !== "test" ||
    process.env.MP_ACCESS_TOKEN ||
    process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
    [
      "ENABLE_BILLING_SCHEDULER",
      "ENABLE_MP_CONCILIACAO_SCHEDULER",
      "ENABLE_EVENT_REFUNDS_REAL",
      "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
      "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
      "ENABLE_ACCOUNT_PURGE",
      "BILLING_CANCELAMENTO_REAL_HABILITADO",
      "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO",
      "BILLING_CANCELAMENTO_COM_COMPRADORES_QA",
    ].some(k => process.env[k] !== "false") ||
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

  pass("Banco QA confirmado");
}

async function chamarWebhook(
  providerRef: string,
  pagamentoExterno: PagamentoMercadoPago,
) {
  configurarConsultorMercadoPagoQa(
    async id => {
      assert.equal(
        id,
        providerRef
      );

      return pagamentoExterno;
    }
  );

  let status = 200;
  let body: any = null;

  const req = {
    query: {
      "data.id": providerRef,
      type: "payment",
    },

    body: {
      type: "payment",

      data: {
        id: providerRef,
      },
    },
  } as unknown as Request;

  const res = {
    status(codigo: number) {
      status = codigo;
      return this;
    },

    json(dados: unknown) {
      body = dados;
      return this;
    },
  } as unknown as Response;

  await mercadoPagoWebhook(
    req,
    res,
  );

  return {
    status,
    body,
  };
}

async function main() {
  await validarAmbiente();

  const usuario =
    await prisma.usuario.findFirstOrThrow({
      where: {
        deletedAt: null,
      },

      select: {
        id: true,
      },
    });

  const usuarioId = usuario.id;

  for (const live of [false, true]) {
    const tipo =
      live ? "LIVE" : "EVENTO";

    const recursoId =
      randomUUID();

    const plano =
      live
        ? `AULA_AO_VIVO:${recursoId}`
        : `EVENTO:${recursoId}`;

    const providerRef = String(
      randomInt(
        1000000000,
        9999999999
      )
    );

    const dataFutura = new Date(
      Date.now() + 7 * 86400000
    );

    // Fixture artificial de conteúdo
    // já cancelado antes da aprovação tardia.

    const pagamento =
      await prisma.$transaction(
        async tx => {
          if (live) {
            await tx.aulaAoVivo.create({
              data: {
                id: recursoId,

                titulo:
                  `[QA WEBHOOK G2] ${recursoId}`,

                status: "CANCELADA",

                dataInicio: dataFutura,

                cancelouEm: new Date(),

                criadorUsuarioId: usuarioId,

                acessoPago: true,

                precoAcesso: "25.00",

                vagas: 10,
              },
            });
          } else {
            await tx.evento.create({
              data: {
                id: recursoId,

                titulo:
                  `[QA WEBHOOK G2] ${recursoId}`,

                tipo: "EVENTO",

                status: "CANCELADO",

                dataEvento: dataFutura,

                creatorUsuarioId: usuarioId,

                valorInscricao: "25.00",

                vagas: 10,

                requisitos: [],
              },
            });
          }

          return tx.pagamento.create({
            data: {
              usuarioId,

              plano,

              periodicidade: "Mensal",

              metodo: "PIX",

              provider: "MERCADOPAGO",

              providerRef,

              status: "PENDENTE",

              valor: "25.00",

              moeda: "BRL",

              meta: {
                testeGrupo2: true,
                testeWebhookGrupo2: true,
              },
            },
          });
        }
      );

    console.log(
      `${tipo}: recurso=${recursoId} pagamento=${pagamento.id}`
    );

    const externo = {
      id: providerRef,

      external_reference:
        pagamento.id,

      metadata: {
        pagamentoId:
          pagamento.id,
      },

      status: "approved",

      status_detail: "accredited",

      transaction_amount: 25,

      currency_id: "BRL",
    };

    // 1. Identidade divergente.

    const divergente =
      await chamarWebhook(
        providerRef,
        {
          ...externo,

          metadata: {
            pagamentoId:
              pagamento.id,

            pagamento_id:
              randomUUID(),
          },
        },
      );

    assert.ok(
      divergente.status >= 400
    );

    assert.equal(
      await prisma.billingPendenciaEvento.count({
        where: {
          pagamentoId: pagamento.id,
        },
      }),

      0,
    );

    pass(
      `${tipo}: identidade divergente bloqueada`
    );

    // 2. Valor divergente.

    const valorDivergente =
      await chamarWebhook(
        providerRef,
        {
          ...externo,
          transaction_amount: 24,
        },
      );

    assert.equal(
      valorDivergente.status,
      503,
    );

    assert.equal(
      await prisma.billingPendenciaEvento.count({
        where: {
          pagamentoId: pagamento.id,
        },
      }),

      0,
    );

    pass(
      `${tipo}: valor divergente bloqueado`
    );

    // 3. Aprovação tardia de conteúdo cancelado.

    const aprovado =
      await chamarWebhook(
        providerRef,
        externo,
      );

    assert.equal(
      aprovado.status,
      503,
    );

    const pendencia =
      await prisma.billingPendenciaEvento
        .findUniqueOrThrow({
          where: {
            pagamentoId: pagamento.id,
          },
        });

    assert.equal(
      pendencia.motivo,

      live
        ? "BILLING_LIVE_UNAVAILABLE"
        : "BILLING_EVENT_UNAVAILABLE",
    );

    assert.equal(
      pendencia.eventoId,
      live ? null : recursoId,
    );

    assert.equal(
      pendencia.aulaAoVivoId,
      live ? recursoId : null,
    );

    pass(
      `${tipo}: aprovacao tardia gera pendencia financeira`
    );

    // 4. Webhook repetido.

    const repetido =
      await chamarWebhook(
        providerRef,
        externo,
      );

    assert.equal(
      repetido.status,
      503,
    );

    assert.equal(
      await prisma.billingPendenciaEvento.count({
        where: {
          pagamentoId: pagamento.id,
        },
      }),

      1,
    );

    const mesmaPendencia =
      await prisma.billingPendenciaEvento
        .findUniqueOrThrow({
          where: {
            pagamentoId: pagamento.id,
          },
        });

    assert.equal(
      mesmaPendencia.id,
      pendencia.id,
    );

    pass(
      `${tipo}: webhook duplicado nao cria outra pendencia`
    );

    // 5. Nenhum benefício concedido.

    assert.equal(
      await prisma.pagamentoBeneficio.count({
        where: {
          pagamentoId: pagamento.id,
        },
      }),

      0,
    );

    if (live) {
      assert.equal(
        await prisma.aulaAoVivoAcesso.count({
          where: {
            aulaAoVivoId: recursoId,

            usuarioId,
          },
        }),

        0,
      );
    } else {
      assert.equal(
        await prisma.inscricaoEvento.count({
          where: {
            eventoId: recursoId,

            usuarioId,
          },
        }),

        0,
      );
    }

    pass(
      `${tipo}: nenhum acesso indevido concedido`
    );

    // 6. Notificação de estorno sem conciliação.

    const reembolso =
      await chamarWebhook(
        providerRef,
        {
          ...externo,

          status: "refunded",
        },
      );

    assert.equal(
      reembolso.status,
      503,
    );

    assert.equal(
      reembolso.body?.code,
      "BILLING_REFUND_REQUIRES_RECONCILIATION",
    );

    pass(
      `${tipo}: estorno sem conciliacao permanece protegido`
    );

    // 7. Chargeback separado.

    const chargeback =
      await chamarWebhook(
        providerRef,
        {
          ...externo,

          status: "charged_back",
        },
      );

    assert.equal(
      chargeback.status,
      503,
    );

    assert.equal(
      chargeback.body?.code,
      "BILLING_CHARGEBACK_REQUIRES_RECONCILIATION",
    );

    pass(
      `${tipo}: chargeback tratado separadamente`
    );

    // 8. Estado financeiro preservado.

    const final =
      await prisma.pagamento.findUniqueOrThrow({
        where: {
          id: pagamento.id,
        },

        include: {
          beneficios: true,
          pendenciaEvento: true,
          compensacaoEvento: true,
          cancelamentoRecurso: true,
        },
      });

    assert.equal(
      final.status,
      "PENDENTE",
    );

    assert.equal(
      final.reembolsadoEm,
      null,
    );

    assert.equal(
      final.beneficios.length,
      0,
    );

    assert.equal(
      final.pendenciaEvento?.id,
      pendencia.id,
    );

    assert.equal(
      final.cancelamentoRecurso,
      null,
    );

    assert.equal(
      final.compensacaoEvento,
      null,
    );

    pass(
      `${tipo}: pagamento preservado para analise financeira`
    );
  }

  console.log(
    `TOTAL APROVADO: ${total}`
  );
}

main()
  .catch(erro => {
    console.error(
      "[FAIL]",
      erro,
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      configurarConsultorMercadoPagoQa(null);
    } finally {
      await prisma.$disconnect();
    }
  });