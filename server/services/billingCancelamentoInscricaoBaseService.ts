import type { Prisma } from "@prisma/client";
import {
  buscarVendaCreatorInscricaoTx,
} from "./billingCancelamentoInscricaoCreatorQaService.js";

export function exigirAmbienteQa() {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  const flagsDesativadas = [
    "ENABLE_BILLING_SCHEDULER",
    "ENABLE_MP_CONCILIACAO_SCHEDULER",
    "ENABLE_EVENT_REFUNDS_REAL",
    "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
    "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
    "BILLING_CANCELAMENTO_REAL_HABILITADO",
    "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO",
    "IVS_OPERACOES_REAIS_HABILITADAS",
    "ENABLE_ACCOUNT_PURGE",
  ];

  if (
    process.env.NODE_ENV !== "test" ||

    process.env.BILLING_CANCELAMENTO_INSCRICAO_QA !==
      "true" ||

    Boolean(process.env.MP_ACCESS_TOKEN) ||

    flagsDesativadas.some(
      flag => process.env[flag] !== "false"
    ) ||

    url.protocol !== "postgresql:" ||

    !["localhost", "127.0.0.1"].includes(
      url.hostname
    ) ||

    url.port !== "5433" ||

    url.pathname !== "/footera_billing_qa"
  ) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_DISABLED"
    );
  }
}

import { validarBancoReal } from "./billingCancelamentoRecursoAmbienteService.js";
import { avaliarEvidenciaCancelamentoReal } from "./billingCancelamentoRecursoEvidenciaService.js";

export type EvidenciaIndividual = Extract<ReturnType<typeof avaliarEvidenciaCancelamentoReal>, { confirmada: true }>;
export type AmbienteIndividual = "QA" | "REAL";

export async function exigirAmbienteIndividualTx(tx: Prisma.TransactionClient, ambiente: AmbienteIndividual, envio: boolean) {
  if (ambiente === "QA") {
    exigirAmbienteQa();
    if (process.env.BILLING_CANCELAMENTO_INSCRICAO_EXECUCAO_REAL !== "false" ||
        process.env.BILLING_CANCELAMENTO_INSCRICAO_REGISTRO_REAL !== "false" ||
        process.env.BILLING_CREATOR_RECURSO_REAL !== "false") {
      throw new Error("QA_CANCELAMENTO_INDIVIDUAL_FLAGS_INVALIDAS");
    }
    const banco = await tx.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
    if (banco.length !== 1 || banco[0].nome !== "footera_billing_qa") throw new Error("QA_CANCELAMENTO_INDIVIDUAL_BANCO_INVALIDO");
    return;
  }
  await validarBancoReal(tx);
  if (process.env.BILLING_CANCELAMENTO_INSCRICAO_QA === "true" ||
      process.env.BILLING_CREATOR_RECURSO_QA === "true" ||
      !process.env.MP_ACCESS_TOKEN ||
      (envio && [
        "BILLING_CANCELAMENTO_INSCRICAO_EXECUCAO_REAL",
        "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED",
        "ENABLE_EVENT_REFUNDS_REAL",
        "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
      ].some(flag => process.env[flag] !== "true"))) {
    throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_EXECUCAO_DESABILITADA");
  }
}

function exigirUm(
  resultado: { count: number }
) {
  if (resultado.count !== 1) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_CONFLITO"
    );
  }
}

export async function bloquearRecursoCancelamentoInscricaoTx(
  tx: Prisma.TransactionClient, solicitacaoId: string,
) {
  const referencia =
    await tx.billingCancelamentoInscricao.findUniqueOrThrow({
      where: {
        id: solicitacaoId,
      },

      select: {
        pagamentoId: true,
        eventoId: true,
        aulaAoVivoId: true,
      },
    });

  // Ordem dos bloqueios:
  // Evento -> Aula -> Pagamento.

  if (referencia.eventoId) {
    await tx.$queryRaw`
      SELECT "id"
      FROM "Evento"
      WHERE "id" = ${referencia.eventoId}
      FOR UPDATE
    `;
  }

  if (referencia.aulaAoVivoId) {
    await tx.$queryRaw`
      SELECT "id"
      FROM "AulaAoVivo"
      WHERE "id" = ${referencia.aulaAoVivoId}
      FOR UPDATE
    `;
  }

  await tx.$queryRaw`
    SELECT "id"
    FROM "Pagamento"
    WHERE "id" = ${referencia.pagamentoId}
    FOR UPDATE
  `;

  return referencia;
}

export async function processarCancelamentoInscricaoTx(
  tx: Prisma.TransactionClient,
  solicitacaoId: string,
  opcoes: {
    ambiente: AmbienteIndividual;
    fase: "LEGADO_QA" | "PREPARO" | "CONCILIACAO";
    evidencia?: EvidenciaIndividual;
    falharDepoisBeneficio?: boolean;
    somenteValidar?: boolean;
  },
) {
  const { ambiente, fase } = opcoes;
  const legado = fase === "LEGADO_QA";
  const conciliacao = fase === "CONCILIACAO";
  if (legado && ambiente !== "QA") throw new Error("BILLING_CANCELAMENTO_MODO_INVALIDO");
  if (legado) {
    exigirAmbienteQa();
    const banco = await tx.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
    if (banco[0]?.nome !== "footera_billing_qa") throw new Error("QA_CANCELAMENTO_INDIVIDUAL_BANCO_INVALIDO");
  } else {
    await exigirAmbienteIndividualTx(tx, ambiente, !conciliacao);
  }
  const referencia = await bloquearRecursoCancelamentoInscricaoTx(tx, solicitacaoId);

  const solicitacao =
    await tx.billingCancelamentoInscricao.findUniqueOrThrow({
      where: {
        id: solicitacaoId,
      },

      include: {
        tentativa: true,
        pagamento: {
          include: {
            beneficios: true,
            cancelamentoRecurso: true,
            compensacaoEvento: true,
            autorizacaoEstorno: true,
            pendenciaEvento: true,
          },
        },
      },
    });

  const pagamento =
    solicitacao.pagamento;

  const meta =
    pagamento.meta;

  if (
    !meta ||
    typeof meta !== "object" ||
    Array.isArray(meta) ||

    (ambiente === "QA"
      ? meta.testeCancelamentoIndividualGrupo3 !== true
      : ["testeCancelamentoIndividualGrupo3", "testeCancelamentoGrupo2",
         "testeCancelamentoColetivoGrupo3", "testeExecutorIntegradoGrupo2"]
        .some(chave => (meta as Record<string, unknown>)[chave] === true))
  ) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_PAGAMENTO_NAO_SIMULADO"
    );
  }

  if (
    solicitacao.pagamentoId !==
      referencia.pagamentoId ||
    solicitacao.eventoId !==
      referencia.eventoId ||
    solicitacao.aulaAoVivoId !==
      referencia.aulaAoVivoId ||
    solicitacao.usuarioId !==
      pagamento.usuarioId ||
    solicitacao.plano !==
      pagamento.plano ||
    pagamento.provider !== "MERCADOPAGO" ||
    pagamento.moeda !== "BRL" ||
    solicitacao.moeda !== pagamento.moeda ||
    !pagamento.providerRef ||
    !/^\d+$/.test(pagamento.providerRef) ||
    !pagamento.pagoEm ||
    solicitacao.providerRef !== pagamento.providerRef ||
    !pagamento.valor.isFinite() ||
    pagamento.valor.lessThanOrEqualTo(0) ||
    !pagamento.valor.mul(100).isInteger() ||
    pagamento.beneficios.length !== 1
  ) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_IDENTIDADE_INVALIDA"
    );
  }

  const beneficio =
    pagamento.beneficios[0];

  const tipoLive =
    pagamento.plano.startsWith(
      "AULA_AO_VIVO:"
    );

  const tipoEvento =
    pagamento.plano.startsWith(
      "EVENTO:"
    );

  const recursoId = tipoLive
    ? solicitacao.aulaAoVivoId
    : solicitacao.eventoId;

  const planoEsperado = tipoLive
    ? `AULA_AO_VIVO:${recursoId}`
    : `EVENTO:${recursoId}`;

  if (
    (!tipoLive && !tipoEvento) ||

    !recursoId ||

    pagamento.plano !== planoEsperado ||

    beneficio.usuarioId !== pagamento.usuarioId ||

    beneficio.itemKey !== pagamento.plano ||

    beneficio.recursoId !== recursoId ||

    beneficio.tipo !== (
      tipoLive
        ? "AULA_AO_VIVO"
        : "EVENTO"
    )
  ) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_BENEFICIO_INVALIDO"
    );
  }

  const vendaCreator =
    await buscarVendaCreatorInscricaoTx(
        tx,
        pagamento,

        solicitacao.status === "CONCLUIDO"
        ? "REEMBOLSADA"
        : "CONFIRMADA",
        ambiente
    );

    if (vendaCreator === undefined) {
    throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_VENDA_CREATOR"
    );
    }

  const t = solicitacao.tentativa;
  const a = pagamento.autorizacaoEstorno;
  const evidencia = opcoes.evidencia;
  const motivoRevogacao = ambiente === "REAL"
    ? "CANCELAMENTO_INDIVIDUAL_ESTORNO_CONFIRMADO"
    : "CANCELAMENTO_INDIVIDUAL_QA";
  const chaveTentativa = `footera-inscricao-refund-${pagamento.id}`;
  if (legado && t) throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_TENTATIVA_EXISTENTE");
  if (fase === "PREPARO" && (t || solicitacao.status !== "SOLICITADO" || solicitacao.intencaoEstornoEm || solicitacao.resolvidoEm)) {
    throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_TENTATIVA_EXISTENTE");
  }
  if (conciliacao) {
    if (pagamento.cancelamentoRecurso || pagamento.compensacaoEvento || pagamento.pendenciaEvento ||
        pagamento.canceladoEm || !t || !a || !evidencia?.confirmada ||
        t.solicitacaoId !== solicitacao.id || t.ambiente !== ambiente ||
        t.autorizacaoId !== a.id || t.chaveIdempotencia !== chaveTentativa ||
        t.providerRef !== pagamento.providerRef || !t.valor.equals(pagamento.valor) ||
        t.moeda !== pagamento.moeda || a.pagamentoId !== pagamento.id ||
        a.status !== "CONSUMIDA" || !a.consumidoEm || !a.aprovadoEm || !a.aprovadorId ||
        a.solicitanteId === a.aprovadorId || a.revogadoEm ||
        a.providerRef !== pagamento.providerRef || !a.valor.equals(pagamento.valor) || a.moeda !== pagamento.moeda ||
        evidencia.pagamentoId !== pagamento.id || evidencia.pagamentoProviderRef !== pagamento.providerRef ||
        evidencia.valor !== pagamento.valor.toFixed(2) || evidencia.moeda !== pagamento.moeda ||
        !solicitacao.intencaoEstornoEm ||
        (ambiente === "REAL" ? !t.postAutorizacaoConsumidaEm :
          Boolean(t.postAutorizacaoConsumidaEm || t.operacaoExternaExecutada || t.estornoProviderRef)) ||
        (t.estornoProviderRef && t.estornoProviderRef !== evidencia.estornoProviderRef)) {
      throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_EVIDENCIA_DIVERGENTE");
    }
  }

  if (solicitacao.status === "CONCLUIDO") {
    if (
      pagamento.status !== "REEMBOLSADO" ||

      !pagamento.reembolsadoEm ||

      !beneficio.revogadoEm ||

      !solicitacao.resolvidoEm ||

      !solicitacao.valorReembolsado?.equals(
        pagamento.valor
      ) ||
      (conciliacao && (!t || t.status !== "CONFIRMADA" ||
        !t.confirmadoEm || !t.evidenciaConfirmadaEm || !solicitacao.estornoConfirmadoEm ||
        beneficio.motivoRevogacao !== motivoRevogacao ||
        (ambiente === "REAL" && (!t.operacaoExternaExecutada ||
         t.estornoProviderRef !== evidencia?.estornoProviderRef ||
         solicitacao.estornoProviderRef !== evidencia?.estornoProviderRef)) ||
        !t.evidencia || typeof t.evidencia !== "object" || Array.isArray(t.evidencia) ||
        !evidencia || Object.entries(evidencia).some(([k,v]) => (t.evidencia as Record<string, unknown>)[k] !== v)))
    ) {
      throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_ESTADO_INCONSISTENTE"
      );
    }

    return {
      ok: true,
      idempotente: true,
      estornoSimulado: ambiente === "QA",
      solicitacaoId,
    };
  }

  if (
    (conciliacao
      ? solicitacao.status !== "AGUARDANDO_CONCILIACAO" ||
        !t || !["RESULTADO_DESCONHECIDO", "CONFIRMACAO_EXTERNA_PENDENTE", "REVISAO_MANUAL"].includes(t.status) ||
        t.confirmadoEm !== null || t.evidenciaConfirmadaEm !== null || t.evidencia !== null
      : solicitacao.status !== "SOLICITADO") ||

    solicitacao.resolvidoEm ||

    pagamento.status !== "APROVADO" ||

    pagamento.reembolsadoEm ||

    pagamento.canceladoEm ||

    beneficio.revogadoEm ||

    pagamento.cancelamentoRecurso ||

    pagamento.compensacaoEvento ||

    (legado && pagamento.autorizacaoEstorno) ||

    pagamento.pendenciaEvento ||

    !solicitacao.valorSolicitado?.equals(
      pagamento.valor
    )
  ) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_ESTADO_INVALIDO"
    );
  }

  const planosRelacionados = [
    ...(solicitacao.eventoId
      ? [`EVENTO:${solicitacao.eventoId}`]
      : []),

    ...(solicitacao.aulaAoVivoId
      ? [
          `AULA_AO_VIVO:${solicitacao.aulaAoVivoId}`,
        ]
      : []),
  ];

  const outroPagamento =
    await tx.pagamento.findFirst({
      where: {
        usuarioId:
          pagamento.usuarioId,

        id: {
          not: pagamento.id,
        },

        status: {
          in: [
            "APROVADO",
            "PENDENTE",
          ],
        },

        reembolsadoEm: null,

        canceladoEm: null,

        OR: [
          {
            plano: {
              in: planosRelacionados,
            },
          },

          // Conservador: não finalizar automaticamente
          // se existir outro bundle ativo.
          {
            plano: "BUNDLE",
          },

          {
            beneficios: {
              some: {
                usuarioId:
                  pagamento.usuarioId,

                revogadoEm: null,

                itemKey: {
                  in: planosRelacionados,
                },
              },
            },
          },
        ],
      },

      select: {
        id: true,
      },
    });

  if (outroPagamento) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_OUTRO_DIREITO"
    );
  }

  const evento =
    solicitacao.eventoId
      ? await tx.evento.findUnique({
          where: {
            id: solicitacao.eventoId,
          },
        })
      : null;

  const aula =
    solicitacao.aulaAoVivoId
      ? await tx.aulaAoVivo.findUnique({
          where: {
            id: solicitacao.aulaAoVivoId,
          },
        })
      : null;

  if (aula) {
    const eventoVinculadoAtual =
        await tx.evento.findUnique({
        where: {
            aulaAoVivoId: aula.id,
        },

        select: {
            id: true,
        },
        });

    if (
        (eventoVinculadoAtual?.id ?? null) !==
        solicitacao.eventoId
    ) {
        throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_VINCULO_ALTERADO"
        );
    }
    }

  const agora = new Date();

  if (
    (
      solicitacao.eventoId &&
      !evento
    ) ||

    (
      solicitacao.aulaAoVivoId &&
      !aula
    ) ||

    (
      evento &&
      (
        (!conciliacao && (evento.status !== "ABERTO" || evento.dataEvento <= agora)) ||

        evento.arquivadoEm ||

        evento.aulaAoVivoId !==
          solicitacao.aulaAoVivoId
      )
    ) ||

    (
      aula &&
      (
        (!conciliacao && (aula.status !== "AGENDADA" || aula.iniciouEm || aula.dataInicio <= agora)) ||

        aula.arquivadoEm ||

        aula.metodologiaId ||

        aula.metodologiaAvulsaId ||

        aula.estruturaId ||

        aula.estruturaAvulsaId ||

        aula.itemId ||

        aula.itemAvulsaId
      )
    )
  ) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_RECURSO_INVALIDO"
    );
  }

  // Nesta etapa não finalizar eventos pagos
  // vinculados a live quando o plano é EVENTO.
  if (tipoEvento && aula) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_VINCULO_REQUER_ANALISE"
    );
  }

  if (aula) {
    const convite =
      await tx.aulaAoVivoConvidado.findFirst({
        where: {
          aulaAoVivoId: aula.id,

          usuarioId:
            pagamento.usuarioId,
        },

        select: {
          id: true,
        },
      });

    if (
      convite ||

      aula.criadorUsuarioId ===
        pagamento.usuarioId ||

      aula.convidadoUsuarioId ===
        pagamento.usuarioId
    ) {
      throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_CONVITE_ATIVO"
      );
    }
  }

  const inscricao = evento
    ? await tx.inscricaoEvento.findUnique({
        where: {
          eventoId_usuarioId: {
            eventoId: evento.id,

            usuarioId:
              pagamento.usuarioId,
          },
        },
      })
    : null;

  if (inscricao?.convidadoPorId) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_INSCRICAO_CONVITE"
    );
  }

  if (
    tipoEvento &&
    (
      !inscricao ||
      inscricao.status !== "CONFIRMADA"
    )
  ) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_INSCRICAO_INVALIDA"
    );
  }

  if (
    inscricao &&
    inscricao.status !== "CONFIRMADA"
    ) {
    throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_INSCRICAO_INVALIDA"
    );
    }

    if (aula) {
    const acesso =
        await tx.aulaAoVivoAcesso.findUnique({
        where: {
            aulaAoVivoId_usuarioId: {
            aulaAoVivoId: aula.id,

            usuarioId:
                pagamento.usuarioId,
            },
        },
        });

    if (
        !acesso ||
        acesso.status !== "ATIVO" ||
        acesso.origem !== "PAGAMENTO" ||
        !acesso.valorPago?.equals(
        pagamento.valor
        )
    ) {
        throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_ACESSO_INVALIDO"
        );
    }
    }

    if (fase === "PREPARO" || (legado && opcoes.somenteValidar)) {
    return {
        ok: true,
        idempotente: false,
        estornoSimulado: false,
        solicitacaoId,
        somenteValidacao: true as const,
    };
    }

  if (aula) {
    exigirUm(
      await tx.aulaAoVivoAcesso.updateMany({
        where: {
          aulaAoVivoId: aula.id,
          usuarioId:
            pagamento.usuarioId,
          status: "ATIVO",
          origem: "PAGAMENTO",
          valorPago:
            pagamento.valor,
        },

        data: {
          status: "REVOGADO",
          expiraEm: agora,
        },
      })
    );

    await tx.livePlaybackSessao.updateMany({
      where: {
        aulaAoVivoId: aula.id,
        usuarioId:
          pagamento.usuarioId,
        status: "ATIVA",
      },
      data: {
        status:
          "REVOGACAO_PENDENTE",
        expiraEm: agora,
        revogacaoSolicitadaEm:
          agora,
        proximaTentativaEm:
          agora,
        motivoRevogacao,
      },
    });
  }

  if (inscricao) {
    exigirUm(
      await tx.inscricaoEvento.updateMany({
        where: {
          id: inscricao.id,

          status: "CONFIRMADA",

          convidadoPorId: null,
        },

        data: {
          status: "CANCELADA",
        },
      })
    );
  }

  exigirUm(
    await tx.pagamentoBeneficio.updateMany({
      where: {
        id: beneficio.id,

        pagamentoId:
          pagamento.id,

        revogadoEm: null,
      },

      data: {
        revogadoEm: agora,

        motivoRevogacao,
      },
    })
  );

  if (ambiente === "QA" && opcoes.falharDepoisBeneficio) {
    throw new Error(
      "QA_CANCELAMENTO_INDIVIDUAL_FALHA_FORCADA"
    );
  }

  exigirUm(
    await tx.pagamento.updateMany({
      where: {
        id: pagamento.id,

        status: "APROVADO",

        reembolsadoEm: null,
      },

      data: {
        status: "REEMBOLSADO",

        reembolsadoEm: agora,
      },
    })
  );

  const quantidadeVendasVinculadas =
    await tx.creatorVenda.count({
        where: {
        pagamentoId: pagamento.id,
        },
    });

    if (
    quantidadeVendasVinculadas !==
        (vendaCreator ? 1 : 0)
    ) {
    throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_VENDA_DIVERGENTE"
    );
    }

    if (vendaCreator) {
    exigirUm(
        await tx.creatorVenda.updateMany({
        where: {
            id: vendaCreator.id,

            pagamentoId: pagamento.id,

            compradorId: pagamento.usuarioId,

            status: "CONFIRMADA",
        },

        data: {
            status: "REEMBOLSADA",
        },
        })
    );

    const vendaAtualizada =
        await tx.creatorVenda.findUniqueOrThrow({
        where: {
            id: vendaCreator.id,
        },
        });

    if (
        vendaAtualizada.status !== "REEMBOLSADA"
    ) {
        throw new Error(
        "QA_CANCELAMENTO_INDIVIDUAL_VENDA_NAO_REEMBOLSADA"
        );
    }
    }

  exigirUm(
    await tx.billingCancelamentoInscricao.updateMany({
      where: {
        id: solicitacao.id,

        status: conciliacao ? "AGUARDANDO_CONCILIACAO" : "SOLICITADO",

        resolvidoEm: null,
      },

      data: {
        status: "CONCLUIDO",

        resolvidoEm: agora,

        valorReembolsado:
          pagamento.valor,

        observacao: ambiente === "REAL"
          ? "Estorno integral confirmado por consulta ao provedor."
          : "QA: conclusão financeira simulada, sem operação externa.",
        ...(conciliacao ? { estornoConfirmadoEm: agora,
          estornoProviderRef: ambiente === "REAL" ? evidencia!.estornoProviderRef : null } : {}),
      },
    })
  );

  if (conciliacao) {
    exigirUm(await tx.billingCancelamentoInscricaoTentativa.updateMany({
      where: { id: t!.id, ambiente, status: t!.status, confirmadoEm: null },
      data: {
        status: "CONFIRMADA", confirmadoEm: agora, evidenciaConfirmadaEm: agora,
        estornoProviderRef: ambiente === "REAL" ? evidencia!.estornoProviderRef : null,
        operacaoExternaExecutada: ambiente === "REAL",
        evidencia: { ...evidencia!, ambiente, origem: ambiente === "REAL" ? "CONSULTA_MERCADOPAGO" : "LISTA_SIMULADA" },
        observacao: ambiente === "REAL" ? "Estorno confirmado por consulta." : "QA: confirmação simulada.",
      },
    }));
  }

  await tx.auditLog.create({
    data: {
      acao:
        ambiente === "REAL" ? "BILLING_CANCELAMENTO_INDIVIDUAL_REAL" : "BILLING_CANCELAMENTO_INDIVIDUAL_QA",

      entidade:
        "Pagamento",

      entidadeId:
        pagamento.id,

      descricao:
        ambiente === "REAL" ? "Finalização individual confirmada." : "Finalização individual simulada no banco QA.",

      meta: {
        solicitacaoId:
          solicitacao.id,

        beneficioId:
          beneficio.id,

        usuarioId:
          pagamento.usuarioId,

        estornoSimulado: ambiente === "QA",
      },
    },
  });

  return {
    ok: true,
    idempotente: false,
    solicitacaoId,
    estornoSimulado: ambiente === "QA",
    operacaoExternaExecutada: false,
  };
}
