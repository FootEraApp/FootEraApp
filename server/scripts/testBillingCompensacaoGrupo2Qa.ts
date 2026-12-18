import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { prisma } from "../prisma.js";
import {
  registrarPendenciaRecurso,
} from "../services/billingPendenciaEventoService.js";
import {
  configurarConsultorMercadoPagoQa,
} from "../services/billingMercadoPagoGateway.js";
import {
  prepararCompensacaoEventoVerificada,
} from "../services/billingCompensacaoEventoVerificadaService.js";
import {
  iniciarTentativaCompensacaoQa,
  reservarChaveOperacaoCompensacaoQa,
  registrarIntencaoEnvioEstornoQa,
  avaliarRetomadaCompensacaoQa,
} from "../services/billingCompensacaoEventoTentativaQaService.js";
import {
  finalizarCompensacaoEventoTransacionalQa,
} from "../services/billingCompensacaoEventoFinalizacaoService.js";
import {
  identificarRecursoCompensavel,
  consultarImpedimentosCompensacao,
} from "../services/billingCompensacaoRecursoService.js";

const MOTIVOS = [
  "BILLING_EVENT_CAPACITY_EXCEEDED",
  "BILLING_EVENT_UNAVAILABLE",
  "BILLING_LIVE_CAPACITY_EXCEEDED",
  "BILLING_LIVE_UNAVAILABLE",
  "BILLING_EVENT_DUPLICATE_ACCESS",
  "BILLING_LIVE_DUPLICATE_ACCESS",
] as const;

const pagamentosCriados: string[] = [];
const eventosCriados: string[] = [];
const livesCriadas: string[] = [];

let aprovados = 0;
let bancoValidado = false;

function pass(mensagem: string) {
  aprovados++;
  console.log(`[PASS] ${mensagem}`);
}

async function validarAmbiente() {
  const db = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.NODE_ENV !== "test" ||
    Boolean(process.env.MP_ACCESS_TOKEN) ||
    process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
    process.env.ENABLE_BILLING_SCHEDULER !== "false" ||
    process.env.ENABLE_MP_CONCILIACAO_SCHEDULER !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_REAL !== "false" ||
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !== "false" ||
    db.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1"].includes(db.hostname) ||
    db.port !== "5433" ||
    db.pathname !== "/footera_billing_qa"
  ) {
    throw new Error("QA_AMBIENTE_INSEGURO");
  }

  const banco = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa"
  );

  bancoValidado = true;

  pass("Ambiente e banco QA confirmados");
}

async function criarCompraOriginalQa(
  usuarioId: string,
  recursoId: string,
  live: boolean,
) {
  const plano = live
    ? `AULA_AO_VIVO:${recursoId}`
    : `EVENTO:${recursoId}`;

  const agora = new Date();

  const dataFutura = new Date(
    Date.now() + 7 * 24 * 60 * 60 * 1000
  );

  return prisma.$transaction(async (tx) => {
    if (live) {
      await tx.aulaAoVivo.create({
        data: {
          id: recursoId,
          titulo: `[QA GRUPO 2] Live ${recursoId}`,
          status: "AGENDADA",
          dataInicio: dataFutura,
          criadorUsuarioId: usuarioId,
          acessoPago: true,
          precoAcesso: "25.00",
          vagas: 10,
        },
      });

      await tx.aulaAoVivoAcesso.create({
        data: {
          aulaAoVivoId: recursoId,
          usuarioId,
          status: "ATIVO",
          origem: "PAGAMENTO",
          valorPago: "25.00",
          pagoEm: agora,
        },
      });
    } else {
      await tx.evento.create({
        data: {
          id: recursoId,
          titulo: `[QA GRUPO 2] Evento ${recursoId}`,
          tipo: "EVENTO",
          status: "ABERTO",
          dataEvento: dataFutura,
          creatorUsuarioId: usuarioId,
          valorInscricao: "25.00",
          vagas: 10,
          requisitos: [],
        },
      });

      await tx.inscricaoEvento.create({
        data: {
          eventoId: recursoId,
          usuarioId,
          status: "CONFIRMADA",
        },
      });
    }

    const original =
      await tx.pagamento.create({
        data: {
          usuarioId,
          plano,
          periodicidade: "Mensal",
          metodo: "PIX",
          provider: "MERCADOPAGO",
          providerRef: String(
            randomInt(1000000000, 9999999999)
          ),
          status: "APROVADO",
          valor: "25.00",
          moeda: "BRL",
          pagoEm: agora,
          meta: {
            testeGrupo2: true,
            compraOriginal: true,
          },
        },
      });

    await tx.pagamentoBeneficio.create({
      data: {
        pagamentoId: original.id,
        usuarioId,
        itemKey: plano,
        tipo: live
          ? "AULA_AO_VIVO"
          : "EVENTO",
        recursoId,
      },
    });

    return original;
  });
}

async function testarMotivo(
  usuarioId: string,
  motivo: typeof MOTIVOS[number]
) {
  console.log(`\n===== ${motivo} =====`);

  const live =
    motivo.startsWith("BILLING_LIVE");

  const duplicado =
    motivo === "BILLING_EVENT_DUPLICATE_ACCESS" ||
    motivo === "BILLING_LIVE_DUPLICATE_ACCESS";

  const recursoId = randomUUID();

  let compraOriginalId: string | null = null;

  const plano = live
    ? `AULA_AO_VIVO:${recursoId}`
    : `EVENTO:${recursoId}`;

  const providerRef = String(
    randomInt(1000000000, 9999999999)
  );

  const pagamento =
    await prisma.pagamento.create({
      data: {
        usuarioId,
        plano,
        periodicidade: "Mensal",
        metodo: "PIX",
        status: "PENDENTE",
        provider: "MERCADOPAGO",
        providerRef,
        moeda: "BRL",
        valor: "25.00",
        meta: {
          testeGrupo2: true,
          motivo,
        },
      },
    });

  pagamentosCriados.push(pagamento.id);

  const recursoDuplicado =
    identificarRecursoCompensavel(
        {
        eventoId: live ? null : recursoId,
        aulaAoVivoId: live ? recursoId : null,
        motivo: live
            ? "BILLING_LIVE_DUPLICATE_ACCESS"
            : "BILLING_EVENT_DUPLICATE_ACCESS",
        },
        plano,
    );

    assert.ok(recursoDuplicado);

    const impedimento =
    await consultarImpedimentosCompensacao(
        prisma,
        {
        pagamentoId: pagamento.id,
        usuarioId,
        recurso: recursoDuplicado,
        },
    );

    assert.equal(
    impedimento.possuiAcesso,
    true,
    );

    pass(
    `${motivo}: compensação duplicada sem compra original comprovada bloqueada`
    );

  if (duplicado) {
    const original =
        await criarCompraOriginalQa(
        usuarioId,
        recursoId,
        live,
        );

    compraOriginalId = original.id;

    pagamentosCriados.push(original.id);

    if (live) {
        livesCriadas.push(recursoId);
    } else {
        eventosCriados.push(recursoId);
    }

    const elegibilidade =
        await consultarImpedimentosCompensacao(
        prisma,
        {
            pagamentoId: pagamento.id,
            usuarioId,
            recurso: recursoDuplicado,
        },
        );

    assert.equal(
        elegibilidade.possuiBeneficio,
        false,
    );

    assert.equal(
        elegibilidade.possuiAcesso,
        false,
    );

    pass(
        `${motivo}: compra original comprovada e compensação duplicada elegível`
    );
    }

  const dados = {
    pagamentoId: pagamento.id,
    eventoId: live ? null : recursoId,
    aulaAoVivoId: live ? recursoId : null,
    motivo,
  };

  // 1. Registro da pendência.
  const pendencia =
    await registrarPendenciaRecurso(dados);

  assert.equal(pendencia.motivo, motivo);
  assert.equal(pendencia.eventoId, dados.eventoId);
  assert.equal(
    pendencia.aulaAoVivoId,
    dados.aulaAoVivoId
  );

  pass(`${motivo}: pendência registrada`);

  // 2. Idempotência da pendência.
  const repetida =
    await registrarPendenciaRecurso(dados);

  assert.equal(repetida.id, pendencia.id);

  const quantidade =
    await prisma.billingPendenciaEvento.count({
      where: {
        pagamentoId: pagamento.id,
      },
    });

  assert.equal(quantidade, 1);

  pass(`${motivo}: pendência idempotente`);

  // 3. Auditoria sem duplicação.
  const auditorias = await prisma.auditLog.count({
    where: {
      entidade: "Pagamento",
      entidadeId: pagamento.id,
      acao: {
        in: [
          "BILLING_EVENT_CAPACITY_RECONCILIATION",
          "BILLING_RESOURCE_FINANCIAL_RECONCILIATION",
        ],
      },
    },
  });

  assert.equal(auditorias, 1);

  pass(`${motivo}: auditoria única`);

  // 4. Simular consulta ao Mercado Pago.
  configurarConsultorMercadoPagoQa(
    async (referencia) => {
      assert.equal(referencia, providerRef);

      return {
        id: providerRef,
        status: "approved",
        status_detail: "accredited",
        transaction_amount: 25,
        currency_id: "BRL",
        external_reference: pagamento.id,
      };
    }
  );

  const preparada =
    await prepararCompensacaoEventoVerificada(
      pagamento.id
    );

  assert.equal(
    preparada.compensacao.status,
    "PREPARADA"
  );

  assert.equal(
    preparada.compensacao.chaveIdempotencia,
    `footera-evento-refund-${pagamento.id}`
  );

  pass(`${motivo}: preparação verificada`);

  // 5. Concorrência da aquisição.
  const tentativas = await Promise.all([
    iniciarTentativaCompensacaoQa(pagamento.id),
    iniciarTentativaCompensacaoQa(pagamento.id),
  ]);

  assert.equal(
    tentativas.filter(t => t.adquirida).length,
    1
  );

  pass(`${motivo}: aquisição concorrente única`);

  // 6. Reserva da chave.
  const reserva =
    await reservarChaveOperacaoCompensacaoQa(
      pagamento.id
    );

  assert.equal(reserva.reservada, true);

  pass(`${motivo}: chave reservada`);

  // 7. Registro da intenção.
  const intencao =
    await registrarIntencaoEnvioEstornoQa(
      pagamento.id
    );

  assert.equal(intencao.registrada, true);

  pass(`${motivo}: intenção registrada`);

  // 8. Retomada sem reenviar estorno.
  const retomada =
    await avaliarRetomadaCompensacaoQa(
      pagamento.id
    );

  assert.equal(retomada.podeEnviarEstorno, false);
  assert.equal(retomada.podeRepetirEstorno, false);
  assert.equal(
    retomada.motivo,
    "INTENCAO_PERSISTIDA_SEM_CONFIRMACAO"
  );

  pass(`${motivo}: retomada protegida`);

  // 9. Forçar falha para testar rollback.
  await assert.rejects(
    () =>
      finalizarCompensacaoEventoTransacionalQa(
        pagamento.id,
        {
          falharDepoisPagamento: true,
        }
      ),
    /QA_FALHA_FORCADA_APOS_PAGAMENTO/
  );

  const depoisFalha =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: pagamento.id,
      },
    });

  assert.equal(depoisFalha.status, "PENDENTE");
  assert.equal(depoisFalha.reembolsadoEm, null);

  pass(`${motivo}: rollback financeiro`);

  // 10. Finalização exclusivamente simulada.
  const finalizada =
    await finalizarCompensacaoEventoTransacionalQa(
      pagamento.id
    );

  assert.equal(finalizada.idempotente, false);

  const resultado =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: pagamento.id,
      },
      include: {
        pendenciaEvento: true,
        compensacaoEvento: true,
        beneficios: true,
      },
    });

  assert.equal(resultado.status, "REEMBOLSADO");

  assert.ok(resultado.reembolsadoEm);

  assert.equal(
    resultado.pendenciaEvento?.status,
    "ESTORNO_CONFIRMADO"
  );

  assert.equal(
    resultado.compensacaoEvento?.status,
    "CONFIRMADA"
  );

  assert.equal(resultado.beneficios.length, 0);

  assert.equal(
    await prisma.creatorVenda.count({
      where: {
        pagamentoId: pagamento.id,
      },
    }),
    0
  );

  pass(
    `${motivo}: compensacao nao cria receita Creator indevida`
  );

  pass(`${motivo}: finalização transacional`);

  // 11. Repetição da finalização.
  const novamente =
    await finalizarCompensacaoEventoTransacionalQa(
      pagamento.id
    );

  assert.equal(novamente.idempotente, true);

  pass(`${motivo}: finalização idempotente`);

  if (duplicado) {
    assert.ok(compraOriginalId);

    const original =
        await prisma.pagamento.findUniqueOrThrow({
        where: {
            id: compraOriginalId,
        },
        include: {
            beneficios: true,
            pendenciaEvento: true,
            compensacaoEvento: true,
        },
        });

    assert.equal(
        original.status,
        "APROVADO",
    );

    assert.equal(
        original.reembolsadoEm,
        null,
    );

    assert.equal(
        original.beneficios.length,
        1,
    );

    assert.equal(
        original.beneficios[0].revogadoEm,
        null,
    );

    assert.equal(
        original.beneficios[0].recursoId,
        recursoId,
    );

    assert.equal(
        original.pendenciaEvento,
        null,
    );

    assert.equal(
        original.compensacaoEvento,
        null,
    );

    if (live) {
        const acesso =
        await prisma.aulaAoVivoAcesso
            .findUniqueOrThrow({
            where: {
                aulaAoVivoId_usuarioId: {
                aulaAoVivoId: recursoId,
                usuarioId,
                },
            },
            });

        assert.equal(
        acesso.status,
        "ATIVO",
        );

        assert.equal(
        acesso.valorPago?.toString(),
        "25",
        );
    } else {
        const inscricao =
        await prisma.inscricaoEvento
            .findUniqueOrThrow({
            where: {
                eventoId_usuarioId: {
                eventoId: recursoId,
                usuarioId,
                },
            },
            });

        assert.equal(
        inscricao.status,
        "CONFIRMADA",
        );
    }

    pass(
        `${motivo}: compra original, benefício e acesso preservados`
    );
    }

  configurarConsultorMercadoPagoQa(null);
}

async function main() {
  await validarAmbiente();

  const usuario = await prisma.usuario.findFirst({
    where: {
      deletedAt: null,
    },
    select: {
      id: true,
    },
  });

  assert.ok(
    usuario,
    "Nenhum usuário disponível no QA"
  );

  const recursoId = randomUUID();

    const duplicadoEvento =
    identificarRecursoCompensavel(
        {
        eventoId: recursoId,
        aulaAoVivoId: null,
        motivo: "BILLING_EVENT_DUPLICATE_ACCESS",
        },
        `EVENTO:${recursoId}`,
    );

    assert.ok(duplicadoEvento);

    assert.equal(
    duplicadoEvento.tipo,
    "EVENTO",
    );

    pass(
    "Identificação de evento duplicado"
    );

    const duplicadoLive =
    identificarRecursoCompensavel(
        {
        eventoId: null,
        aulaAoVivoId: recursoId,
        motivo: "BILLING_LIVE_DUPLICATE_ACCESS",
        },
        `AULA_AO_VIVO:${recursoId}`,
    );

    assert.ok(duplicadoLive);

    assert.equal(
    duplicadoLive.tipo,
    "AULA_AO_VIVO",
    );

    pass(
    "Identificação de live duplicada"
    );

  for (const motivo of MOTIVOS) {
    await testarMotivo(usuario.id, motivo);
  }

  console.log("\n==============================");
  console.log(`TOTAL APROVADO: ${aprovados}`);
  console.log("TESTE GRUPO 2 CONCLUIDO");
  console.log("==============================");
}

main()
  .catch((erro) => {
    console.error("\n[FAIL]", erro);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (bancoValidado) {
      configurarConsultorMercadoPagoQa(null);
    }

    console.log(
      "\nPagamentos artificiais criados neste teste:"
    );

    console.log(
      JSON.stringify(pagamentosCriados, null, 2)
    );

    console.log(
    "\nEventos artificiais:",
    JSON.stringify(eventosCriados, null, 2),
    );

    console.log(
    "\nLives artificiais:",
    JSON.stringify(livesCriadas, null, 2),
    );

    await prisma.$disconnect();
  });