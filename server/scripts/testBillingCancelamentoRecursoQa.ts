import assert from "node:assert/strict";
import {
  randomUUID,
  randomInt,
} from "node:crypto";
import { prisma } from "../prisma.js";
import {
  registrarCancelamentosFinanceirosTx,
  validarParticipantesCancelamentoTx,
  prepararCancelamentoComCompradoresTx,
} from "../services/billingCancelamentoRecursoService.js";
import {
  finalizarCancelamentoRecursoQa,
} from "../services/billingCancelamentoRecursoFinalizacaoQaService.js";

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
    !["localhost", "127.0.0.1"].includes(
      url.hostname
    ) ||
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

  console.log(
    "[PASS] Ambiente QA confirmado"
  );
}

async function testarCancelamentoPositivo(
  usuarioId: string,
  live: boolean,
) {
  const tipo = live
    ? "LIVE"
    : "EVENTO";

  const recursoId = randomUUID();

  const plano = live
    ? `AULA_AO_VIVO:${recursoId}`
    : `EVENTO:${recursoId}`;

  const dataFutura = new Date(
    Date.now() +
      7 * 24 * 60 * 60 * 1000
  );

  const agora = new Date();

  // Criar recursos exclusivos para este teste.
  const pagamento =
    await prisma.$transaction(async tx => {
      if (live) {
        await tx.aulaAoVivo.create({
          data: {
            id: recursoId,

            titulo:
              `[QA CANCELAMENTO] Live ${recursoId}`,

            status: "AGENDADA",

            dataInicio: dataFutura,

            criadorUsuarioId:
              usuarioId,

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

            titulo:
              `[QA CANCELAMENTO] Evento ${recursoId}`,

            tipo: "EVENTO",

            status: "ABERTO",

            dataEvento: dataFutura,

            creatorUsuarioId:
              usuarioId,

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

      const pg =
        await tx.pagamento.create({
          data: {
            usuarioId,

            plano,

            periodicidade: "Mensal",

            metodo: "PIX",

            provider: "MERCADOPAGO",

            providerRef: String(
              randomInt(
                1000000000,
                9999999999,
              )
            ),

            status: "APROVADO",

            valor: "25.00",

            moeda: "BRL",

            pagoEm: agora,

            meta: {
              testeCancelamentoGrupo2: true,
            },
          },
        });

      await tx.pagamentoBeneficio.create({
        data: {
          pagamentoId: pg.id,

          usuarioId,

          itemKey: plano,

          tipo: live
            ? "AULA_AO_VIVO"
            : "EVENTO",

          recursoId,
        },
      });

      return pg;
    });

  const args = {
    eventoId:
      live ? null : recursoId,

    aulaAoVivoId:
      live ? recursoId : null,

    canceladoPorUsuarioId:
      usuarioId,
  };

  // 1. Testar rollback da obrigação.
  await assert.rejects(
    () =>
      prisma.$transaction(
        async tx => {
          await registrarCancelamentosFinanceirosTx(
            tx,
            args,
          );

          throw new Error(
            "QA_CANCELAMENTO_ROLLBACK"
          );
        },

        {
          isolationLevel: "Serializable",
        },
      ),

    /QA_CANCELAMENTO_ROLLBACK/
  );

  assert.equal(
    await prisma.billingCancelamentoRecurso.count({
      where: {
        pagamentoId: pagamento.id,
      },
    }),
    0,
  );

  console.log(
    `[PASS] ${tipo}: rollback da obrigação financeira`
  );

  // 2. Registrar obrigação financeira.
  const registro =
    await prisma.$transaction(
      tx =>
        registrarCancelamentosFinanceirosTx(
          tx,
          args,
        ),

      {
        isolationLevel: "Serializable",
      },
    );

  assert.equal(
    registro.obrigacoesCriadas,
    1,
  );

  assert.equal(
    registro.pagamentosAprovados,
    1,
  );

  assert.deepEqual(
    registro.compradoresIds,
    [usuarioId],
  );

  assert.deepEqual(
    registro.pagamentosIds,
    [pagamento.id],
  );

  console.log(
    `[PASS] ${tipo}: obrigação registrada`
  );

  // 3. Conferir identidade financeira.
  const obrigacao =
    await prisma.billingCancelamentoRecurso
      .findUniqueOrThrow({
        where: {
          pagamentoId: pagamento.id,
        },
      });

  assert.equal(
    obrigacao.status,
    "PENDENTE_ANALISE",
  );

  assert.equal(
    obrigacao.providerRef,
    pagamento.providerRef,
  );

  assert.ok(
    obrigacao.valor.equals(
      pagamento.valor
    )
  );

  assert.equal(
    obrigacao.eventoId,
    args.eventoId,
  );

  assert.equal(
    obrigacao.aulaAoVivoId,
    args.aulaAoVivoId,
  );

  assert.equal(
    obrigacao.resolvidoEm,
    null,
  );

  console.log(
    `[PASS] ${tipo}: identidade financeira preservada`
  );

  // 4. Testar idempotência.
  const repetido =
    await prisma.$transaction(
      tx =>
        registrarCancelamentosFinanceirosTx(
          tx,
          args,
        ),

      {
        isolationLevel: "Serializable",
      },
    );

  assert.equal(
    repetido.obrigacoesCriadas,
    0,
  );

  assert.equal(
    await prisma.billingCancelamentoRecurso.count({
      where: {
        pagamentoId: pagamento.id,
      },
    }),
    1,
  );

  console.log(
    `[PASS] ${tipo}: registro idempotente`
  );

  // 5. Validar participantes.
  const participantes =
    await prisma.$transaction(
      tx =>
        validarParticipantesCancelamentoTx(
          tx,
          {
            ...args,

            compradoresIds:
              registro.compradoresIds,

            pagamentosIds:
              registro.pagamentosIds,
          },
        )
    );

  assert.equal(
    participantes.totalParticipantes,
    1,
  );

  assert.equal(
    participantes.compradoresIdentificados,
    1,
  );

  assert.equal(
    participantes.participantesSemCompra.length,
    0,
  );

  assert.equal(
    participantes.inscricoesSemBeneficio.length,
    0,
  );

  console.log(
    `[PASS] ${tipo}: participante financeiro identificado`
  );

  // 6. Conferir auditoria.
  const auditorias =
    await prisma.auditLog.count({
      where: {
        entidade: "Pagamento",

        entidadeId: pagamento.id,

        acao:
          "BILLING_CANCELAMENTO_RECURSO_REGISTRADO",
      },
    });

  assert.equal(auditorias, 1);

  console.log(
    `[PASS] ${tipo}: auditoria única`
  );

  // 7. A obrigação não deve reembolsar
  // ou revogar o benefício automaticamente.
  const pgAtual =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: pagamento.id,
      },

      include: {
        beneficios: true,
      },
    });

  assert.equal(
    pgAtual.status,
    "APROVADO",
  );

  assert.equal(
    pgAtual.reembolsadoEm,
    null,
  );

  assert.equal(
    pgAtual.beneficios.length,
    1,
  );

  assert.equal(
    pgAtual.beneficios[0].revogadoEm,
    null,
  );

  console.log(
    `[PASS] ${tipo}: pagamento e benefício preservados`
  );

  if (
    process.env.BILLING_QA_PREPARAR_AUTORIZACAO === "true"
  ) {
    console.log(
      "Obrigação preparada para teste administrativo:",
      obrigacao.id
    );

    console.log(
      "Pagamento preparado:",
      pagamento.id
    );

    return;
  }

  const preparacao =
    await prisma.$transaction(
      tx =>
        prepararCancelamentoComCompradoresTx(
          tx,
          args,
        ),

      {
        isolationLevel: "Serializable",
      },
    );

  assert.equal(
    preparacao.exigeEstorno,
    true,
  );

  assert.equal(
    preparacao.obrigacoesCriadas,
    0,
  );

  assert.equal(
    preparacao.pagamentosAprovados,
    1,
  );

  assert.equal(
    preparacao.compradoresIdentificados,
    1,
  );

  console.log(
    `[PASS] ${tipo}: preparação compartilhada idempotente`
  );

  await assert.rejects(
    () =>
      prisma.$transaction(
        async tx => {
          if (live) {
            await tx.aulaAoVivoAcesso.update({
              where: {
                aulaAoVivoId_usuarioId: {
                  aulaAoVivoId: recursoId,
                  usuarioId,
                },
              },

              data: {
                status: "REVOGADO",
              },
            });
          } else {
            await tx.inscricaoEvento.update({
              where: {
                eventoId_usuarioId: {
                  eventoId: recursoId,
                  usuarioId,
                },
              },

              data: {
                status: "CANCELADA",
              },
            });
          }

          await prepararCancelamentoComCompradoresTx(
            tx,
            args,
          );
        },

        {
          isolationLevel: "Serializable",
        },
      ),

    live
      ? /BILLING_CANCELAMENTO_ACESSO_SEM_PAGAMENTO/
      : /BILLING_CANCELAMENTO_INSCRICAO_INCONSISTENTE/
  );

  console.log(
    `[PASS] ${tipo}: comprador com acesso inconsistente bloqueado`
  );

  // 8. Não permitir reembolso enquanto
  // o conteúdo ainda estiver disponível.
  await assert.rejects(
    () =>
      finalizarCancelamentoRecursoQa(
        pagamento.id
      ),

    live
      ? /QA_CANCELAMENTO_LIVE_ESTADO_INVALIDO/
      : /QA_CANCELAMENTO_EVENTO_ESTADO_INVALIDO/
  );

  console.log(
    `[PASS] ${tipo}: finalização antes do cancelamento bloqueada`
  );

  // Simular exclusivamente no QA
  // a mudança de estado do conteúdo.
  if (live) {
    await prisma.aulaAoVivo.update({
      where: {
        id: recursoId,
      },

      data: {
        status: "CANCELADA",
      },
    });
  } else {
    await prisma.evento.update({
      where: {
        id: recursoId,
      },

      data: {
        status: "CANCELADO",
      },
    });
  }

  // 9. Forçar falha depois da revogação.
  await assert.rejects(
    () =>
      finalizarCancelamentoRecursoQa(
        pagamento.id,
        {
          falharDepoisBeneficio: true,
        },
      ),

    /QA_CANCELAMENTO_FALHA_FORCADA/
  );

  const depoisFalha =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: pagamento.id,
      },

      include: {
        beneficios: true,
        cancelamentoRecurso: true,
      },
    });

  assert.equal(
    depoisFalha.status,
    "APROVADO",
  );

  assert.equal(
    depoisFalha.reembolsadoEm,
    null,
  );

  assert.equal(
    depoisFalha.beneficios[0].revogadoEm,
    null,
  );

  assert.equal(
    depoisFalha.cancelamentoRecurso?.status,
    "PENDENTE_ANALISE",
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

  console.log(
    `[PASS] ${tipo}: rollback completo do reembolso e acesso`
  );

  const pagamentoExtra =
  await prisma.pagamento.create({
    data: {
      usuarioId,
      plano,

      periodicidade: "Mensal",
      metodo: "PIX",

      status: "APROVADO",
      provider: "QA_SIMULADO",

      providerRef: randomUUID(),

      moeda: "BRL",
      valor: "25.00",

      pagoEm: new Date(),

      meta: {
        testeCancelamentoGrupo2: true,
      },
    },
  });

  const beneficioExtra =
    await prisma.pagamentoBeneficio.create({
      data: {
        pagamentoId: pagamentoExtra.id,
        usuarioId,
        itemKey: plano,

        tipo: live
          ? "AULA_AO_VIVO"
          : "EVENTO",

        recursoId,
      },
    });

  try {
    await assert.rejects(
      () =>
        finalizarCancelamentoRecursoQa(
          pagamento.id
        ),

      /QA_CANCELAMENTO_OUTRO_BENEFICIO_EXISTENTE/
    );

    console.log(
      `[PASS] ${tipo}: acesso com outro benefício ativo protegido`
    );
  } finally {
    await prisma.$transaction([
      prisma.pagamentoBeneficio.delete({
        where: {
          id: beneficioExtra.id,
        },
      }),

      prisma.pagamento.delete({
        where: {
          id: pagamentoExtra.id,
        },
      }),
    ]);
  }

  // 10. Finalizar a devolução simulada.
  const finalizacao =
    await finalizarCancelamentoRecursoQa(
      pagamento.id
    );

  assert.equal(
    finalizacao.idempotente,
    false,
  );

  assert.equal(
    finalizacao.revisaoManual,
    false,
  );

  const final =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: pagamento.id,
      },

      include: {
        beneficios: true,
        cancelamentoRecurso: true,
      },
    });

  assert.equal(
    final.status,
    "REEMBOLSADO",
  );

  assert.ok(
    final.reembolsadoEm
  );

  assert.equal(
    final.cancelamentoRecurso?.status,
    "ESTORNO_CONFIRMADO",
  );

  assert.ok(
    final.cancelamentoRecurso?.resolvidoEm
  );

  console.log(
    `[PASS] ${tipo}: reembolso e obrigação confirmados`
  );

  // 11. Conferir revogação do benefício.
  assert.equal(
    final.beneficios.length,
    1,
  );

  assert.ok(
    final.beneficios[0].revogadoEm
  );

  assert.equal(
    final.beneficios[0].motivoRevogacao,
    "CANCELAMENTO_RECURSO_QA_SIMULADO",
  );

  console.log(
    `[PASS] ${tipo}: benefício financeiro revogado`
  );

  // 12. Conferir cancelamento do acesso.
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
      "REVOGADO",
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
      "CANCELADA",
    );
  }

  console.log(
    `[PASS] ${tipo}: acesso revogado sem excluir histórico`
  );

  // 13. Repetir a finalização.
  const repeticao =
    await finalizarCancelamentoRecursoQa(
      pagamento.id
    );

  assert.equal(
    repeticao.idempotente,
    true,
  );

  assert.equal(
    repeticao.revisaoManual,
    false,
  );

  const auditoriasReembolso =
    await prisma.auditLog.count({
      where: {
        entidade: "Pagamento",

        entidadeId: pagamento.id,

        acao:
          "BILLING_CANCELAMENTO_REEMBOLSO_QA",
      },
    });

  assert.equal(
    auditoriasReembolso,
    1,
  );

  console.log(
    `[PASS] ${tipo}: finalização idempotente e auditoria única`
  );

  const arquivadoEm = new Date();

  if (live) {
    await prisma.aulaAoVivo.update({
      where: {
        id: recursoId,
      },

      data: {
        arquivadoEm,
        arquivadoPorId: usuarioId,
      },
    });
  } else {
    await prisma.evento.update({
      where: {
        id: recursoId,
      },

      data: {
        arquivadoEm,
        arquivadoPorId: usuarioId,
      },
    });
  }

  const depoisArquivo =
    await finalizarCancelamentoRecursoQa(
      pagamento.id
    );

  assert.equal(
    depoisArquivo.idempotente,
    true,
  );

  assert.equal(
    depoisArquivo.revisaoManual,
    false,
  );

  console.log(
    `[PASS] ${tipo}: finalização idempotente após arquivamento`
  );

  console.log(
    "Recurso QA:", recursoId
  );

  console.log(
    "Pagamento QA:", pagamento.id
  );

  console.log(
    "Obrigação QA:", obrigacao.id
  );
}

async function main() {
  await validarAmbiente();

  const eventoId =
    "bc9be9eb-adb5-48d0-be1d-c220658ad6db";

  const aulaAoVivoId =
    "bcef4482-f659-4ee5-afd1-6ab9df8f879e";

  const evento =
    await prisma.evento.findUniqueOrThrow({
      where: { id: eventoId },
    });

  const aula =
    await prisma.aulaAoVivo.findUniqueOrThrow({
      where: { id: aulaAoVivoId },
    });

  const usuario =
    await prisma.usuario.findFirstOrThrow({
      where: {
        deletedAt: null,
      },

      select: {
        id: true,
      },
    });

  const quantidadeAntes =
    await prisma.billingCancelamentoRecurso.count();

  await assert.rejects(
    () =>
      prisma.$transaction(
        async tx => {
          await registrarCancelamentosFinanceirosTx(
            tx,
            {
              eventoId,
              canceladoPorUsuarioId:
                usuario.id,
            },
          );
        },

        {
          isolationLevel: "Serializable",
        },
      ),

    /RECURSO_COM_HISTORICO_FINANCEIRO/
  );

  console.log(
    "[PASS] Evento com compensação anterior protegido"
  );

  await assert.rejects(
    () =>
      prisma.$transaction(
        async tx => {
          await registrarCancelamentosFinanceirosTx(
            tx,
            {
              aulaAoVivoId,
              canceladoPorUsuarioId:
                usuario.id,
            },
          );
        },

        {
          isolationLevel: "Serializable",
        },
      ),

    /RECURSO_COM_HISTORICO_FINANCEIRO/
  );

  console.log(
    "[PASS] Live com compensação anterior protegida"
  );

  const quantidadeDepois =
    await prisma.billingCancelamentoRecurso.count();

  assert.equal(
    quantidadeDepois,
    quantidadeAntes
  );

  console.log(
    "[PASS] Nenhuma obrigação indevida registrada"
  );

  const eventoAtual =
    await prisma.evento.findUniqueOrThrow({
      where: { id: eventoId },
    });

  const aulaAtual =
    await prisma.aulaAoVivo.findUniqueOrThrow({
      where: { id: aulaAoVivoId },
    });

  assert.equal(
    eventoAtual.status,
    evento.status
  );

  assert.equal(
    aulaAtual.status,
    aula.status
  );

  console.log(
    "[PASS] Estado dos conteúdos preservado"
  );

  await testarCancelamentoPositivo(
    usuario.id,
    false,
    );

    await testarCancelamentoPositivo(
    usuario.id,
    true,
    );

    console.log(
      process.env.BILLING_QA_PREPARAR_AUTORIZACAO === "true"
        ? "\nTOTAL APROVADO: 19 (preparação)"
        : "\nTOTAL APROVADO: 39"
    );

  console.log(
    "TESTE INICIAL CANCELAMENTO QA OK"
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