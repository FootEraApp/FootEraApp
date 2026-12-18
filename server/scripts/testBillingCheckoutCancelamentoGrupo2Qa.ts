import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

import { prisma } from "../prisma.js";

import {
  validarRecursoCheckoutTx,
} from "../controllers/billingController.js";

import {
  fingerprintCheckout,
  prepararCheckoutAtomico,
} from "../services/billingCheckoutOperacaoService.js";

import {
  prepararCancelamentoEventoOuLiveTx,
} from "../services/eventoCancelamentoFinanceiroService.js";

let total = 0;

function pass(mensagem: string) {
  total++;
  console.log(`[PASS] ${mensagem}`);
}

function portao() {
  let liberar!: () => void;

  const promessa = new Promise<void>(
    resolve => {
      liberar = resolve;
    }
  );

  return {
    promessa,
    liberar,
  };
}

const OPCOES = {
  isolationLevel:
    Prisma.TransactionIsolationLevel.Serializable,

  maxWait: 10000,

  timeout: 15000,
} as const;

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

  pass("Banco QA confirmado");
}

async function main() {
  await validarAmbiente();

  const atleta =
    await prisma.atleta.findFirstOrThrow({
      where: {
        usuario: {
          deletedAt: null,
        },
      },

      select: {
        usuarioId: true,
      },
    });

  const usuarioId =
    atleta.usuarioId;

  for (const live of [false, true]) {
    const tipo =
      live ? "LIVE" : "EVENTO";

    async function criarRecurso() {
      const id = randomUUID();

      const data = new Date(
        Date.now() + 7 * 86400000
      );

      if (live) {
        await prisma.aulaAoVivo.create({
          data: {
            id,

            titulo:
              `[QA CHECKOUT G2] ${id}`,

            status: "AGENDADA",

            dataInicio: data,

            criadorUsuarioId: usuarioId,

            acessoPago: true,

            precoAcesso: "25.00",

            vagas: 10,
          },
        });
      } else {
        await prisma.evento.create({
          data: {
            id,

            titulo:
              `[QA CHECKOUT G2] ${id}`,

            tipo: "EVENTO",

            status: "ABERTO",

            dataEvento: data,

            creatorUsuarioId: usuarioId,

            valorInscricao: "25.00",

            vagas: 10,

            requisitos: [],
          },
        });
      }

      return id;
    }

    function planoDoRecurso(id: string) {
      return live
        ? `AULA_AO_VIVO:${id}`
        : `EVENTO:${id}`;
    }

    async function bloquearRecurso(
      tx: Prisma.TransactionClient,
      id: string,
    ) {
      if (live) {
        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${id}
          FOR UPDATE
        `;
      } else {
        await tx.$queryRaw`
          SELECT "id"
          FROM "Evento"
          WHERE "id" = ${id}
          FOR UPDATE
        `;
      }
    }

    async function cancelar(
      id: string,
      aposBloqueio?: () => Promise<void>,
    ) {
      return prisma.$transaction(
        async tx => {
          await bloquearRecurso(
            tx,
            id,
          );

          if (aposBloqueio) {
            await aposBloqueio();
          }

          await prepararCancelamentoEventoOuLiveTx(
            tx,
            {
              eventoId:
                live ? null : id,

              aulaAoVivoId:
                live ? id : null,

              canceladoPorUsuarioId:
                usuarioId,
            },
          );

          if (live) {
            await tx.aulaAoVivo.update({
              where: { id },

              data: {
                status: "CANCELADA",

                cancelouEm: new Date(),

                chatAtivo: false,
              },
            });
          } else {
            await tx.evento.update({
              where: { id },

              data: {
                status: "CANCELADO",
              },
            });
          }
        },

        OPCOES,
      );
    }

    async function checkout(
      id: string,
      chaveCliente: string,
      aposValidacao?: () => Promise<void>,
    ) {
      const plano =
        planoDoRecurso(id);

      return prepararCheckoutAtomico({
        usuarioId,

        chaveCliente,

        modalidade:
          "PIX_INDIVIDUAL",

        fingerprintRequisicao:
          fingerprintCheckout({
            usuarioId,
            plano,
            valorCentavos: 2500,
            moeda: "BRL",
          }),

        criarPagamento: async tx => {
          await validarRecursoCheckoutTx(
            tx,
            plano,
            usuarioId,
            2500,
          );

          if (aposValidacao) {
            await aposValidacao();
          }

          return tx.pagamento.create({
            data: {
              usuarioId,

              plano,

              periodicidade: "Mensal",

              metodo: "PIX",

              provider: "MERCADOPAGO",

              status: "PENDENTE",

              valor: "25.00",

              moeda: "BRL",

              meta: {
                testeCheckoutGrupo2: true,
              },
            },
          });
        },
      });
    }

    async function estadoRecurso(id: string) {
      return live
        ? (
            await prisma.aulaAoVivo
              .findUniqueOrThrow({
                where: { id },
              })
          ).status

        : (
            await prisma.evento
              .findUniqueOrThrow({
                where: { id },
              })
          ).status;
    }

    // CENARIO A
    // O cancelamento obtém o bloqueio primeiro.

    const recursoA =
      await criarRecurso();

    const cancelamentoBloqueado =
      portao();

    const liberarCancelamento =
      portao();

    const chaveA =
      randomUUID();

    const cancelando =
      cancelar(
        recursoA,
        async () => {
          cancelamentoBloqueado.liberar();

          await liberarCancelamento.promessa;
        },
      );

    // Instalar tratamento de rejeição imediatamente.
    const resultadoCancelando =
      Promise.allSettled([cancelando]);

    await Promise.race([
      cancelamentoBloqueado.promessa,

      cancelando.then(() => {
        throw new Error(
          "QA_CANCELAMENTO_SEM_BLOQUEIO"
        );
      }),
    ]);

    const comprandoA =
      checkout(
        recursoA,
        chaveA,
      );

    const resultadoComprandoA =
      Promise.allSettled([comprandoA]);

    liberarCancelamento.liberar();

    const [resultadoA] =
      await resultadoCancelando;

    const [compraA] =
      await resultadoComprandoA;

    assert.equal(
      resultadoA.status,
      "fulfilled"
    );

    assert.equal(
      compraA.status,
      "rejected"
    );

    assert.equal(
      await estadoRecurso(recursoA),

      live
        ? "CANCELADA"
        : "CANCELADO",
    );

    assert.equal(
      await prisma.pagamento.count({
        where: {
          plano:
            planoDoRecurso(recursoA),
        },
      }),

      0,
    );

    assert.equal(
      await prisma.billingCheckoutOperacao.count({
        where: {
          usuarioId,
          chaveCliente: chaveA,
        },
      }),

      0,
    );

    pass(
      `${tipo}: cancelamento primeiro impede checkout`
    );

    // CENARIO B
    // Checkout obtém o bloqueio primeiro.

    const recursoB =
      await criarRecurso();

    const checkoutBloqueado =
      portao();

    const liberarCheckout =
      portao();

    const chaveB =
      randomUUID();

    const comprandoB =
      checkout(
        recursoB,
        chaveB,
        async () => {
          checkoutBloqueado.liberar();

          await liberarCheckout.promessa;
        },
      );

    const resultadoComprandoB =
      Promise.allSettled([comprandoB]);

    await Promise.race([
      checkoutBloqueado.promessa,

      comprandoB.then(() => {
        throw new Error(
          "QA_CHECKOUT_SEM_BLOQUEIO"
        );
      }),
    ]);

    const cancelandoB =
      cancelar(recursoB);

    const resultadoCancelandoB =
      Promise.allSettled([cancelandoB]);

    liberarCheckout.liberar();

    const [compraB] =
      await resultadoComprandoB;

    const [cancelamentoB] =
      await resultadoCancelandoB;

    assert.equal(
      compraB.status,
      "fulfilled"
    );

    assert.equal(
      cancelamentoB.status,
      "rejected"
    );

    assert.equal(
      await estadoRecurso(recursoB),

      live
        ? "AGENDADA"
        : "ABERTO",
    );

    assert.equal(
      await prisma.pagamento.count({
        where: {
          plano:
            planoDoRecurso(recursoB),

          status: "PENDENTE",
        },
      }),

      1,
    );

    pass(
      `${tipo}: checkout primeiro protege cancelamento`
    );

    // CENARIO C
    // Reutilização da mesma operação.

    if (compraB.status !== "fulfilled") {
      throw new Error(
        "QA_CHECKOUT_NAO_CONFIRMADO"
      );
    }

    const primeiraCompra =
      compraB.value;

    const repetida =
      await checkout(
        recursoB,
        chaveB,
      );

    assert.equal(
      repetida.reutilizada,
      true
    );

    assert.equal(
      repetida.pagamento.id,

      primeiraCompra.pagamento.id,
    );

    assert.equal(
      repetida.operacao.id,

      primeiraCompra.operacao.id,
    );

    assert.equal(
      await prisma.pagamento.count({
        where: {
          plano:
            planoDoRecurso(recursoB),
        },
      }),

      1,
    );

    pass(
      `${tipo}: mesma chave nao duplica pagamento`
    );

    // CENARIO D
    // Nenhum benefício antes da aprovação.

    assert.equal(
      await prisma.pagamentoBeneficio.count({
        where: {
          pagamentoId:
            primeiraCompra.pagamento.id,
        },
      }),

      0,
    );

    if (live) {
      assert.equal(
        await prisma.aulaAoVivoAcesso.count({
          where: {
            aulaAoVivoId: recursoB,
            usuarioId,
          },
        }),

        0,
      );
    } else {
      assert.equal(
        await prisma.inscricaoEvento.count({
          where: {
            eventoId: recursoB,
            usuarioId,
          },
        }),

        0,
      );
    }

    pass(
      `${tipo}: checkout pendente nao concede acesso`
    );

    console.log({
      tipo,

      recursoCancelado:
        recursoA,

      recursoComCheckout:
        recursoB,

      pagamento:
        primeiraCompra.pagamento.id,

      operacao:
        primeiraCompra.operacao.id,
    });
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
    await prisma.$disconnect();
  });