import type { Request } from "express";
import { prisma } from "../prisma.js";
import {
  construirAuditoriaDesfecho,
  persistirAuditoriaDesfecho,
} from "./billingEstornoDesfechoAuditoriaService.js";
import {
  validarExecutorEstorno,
  validarAutorizacaoEstornoAntesDoPreparo,
} from "./billingEstornoAdministrativoService.js";
import {
  executarEstornoRealControlado,
  conciliarEstornoReal,
} from "./billingCompensacaoEventoEnvioService.js";
import {
  executarCancelamentoRealControlado,
  finalizarCancelamentoRealConciliado,
  validarPreflightCancelamentoReal,
} from "./billingCancelamentoRecursoExecucaoService.js";
import {
  validarPreflightCancelamentoInscricaoReal,
  executarCancelamentoInscricaoReal,
  conciliarCancelamentoInscricaoReal,
} from "./billingCancelamentoInscricaoExecucaoService.js";

async function identificarFluxoOperacional(
  pagamentoId: string
) {
  const pg =
    await prisma.pagamento.findUnique({
      where: {
        id: pagamentoId,
      },

      select: {
        cancelamentoRecurso: {
          select: {
            id: true,
          },
        },

        compensacaoEvento: {
          select: {
            id: true,
          },
        },

        cancelamentosInscricao: {
          where: {
            OR: [
              { status: { notIn: ["CONCLUIDO", "RECUSADO"] } },
              { tentativa: { isNot: null } },
            ],
          },

          select: {
            id: true,
            status: true,
          },

          take: 2,
        },
      },
    });

  if (!pg) {
    throw new Error(
      "BILLING_OPERACIONAL_PAGAMENTO_AUSENTE"
    );
  }

  if (
    pg.cancelamentosInscricao.length > 0
  ) {
    if (pg.cancelamentosInscricao.length !== 1 || pg.cancelamentoRecurso || pg.compensacaoEvento)
      throw new Error("BILLING_ESTORNO_FLUXOS_CONFLITANTES");
    return "CANCELAMENTO_INDIVIDUAL" as const;
  }

  if (
    pg.cancelamentoRecurso &&
    pg.compensacaoEvento
  ) {
    throw new Error(
      "BILLING_ESTORNO_FLUXOS_CONFLITANTES"
    );
  }

  if (pg.cancelamentoRecurso) {
    return "CANCELAMENTO_RECURSO" as const;
  }

  if (pg.compensacaoEvento) {
    return "COMPENSACAO" as const;
  }

  throw new Error(
    "BILLING_OPERACIONAL_FLUXO_AUSENTE"
  );
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validarPagamentoId(
  pagamentoId: string
): void {
  if (!UUID.test(pagamentoId)) {
    throw new Error(
      "BILLING_OPERACIONAL_PAGAMENTO_ID_INVALIDO"
    );
  }
}

async function exigirOperadorHttpAutenticado(
  req: Request
): Promise<string> {
  const autenticada = req as Request & {
    userId?: string;
    user?: { id?: string };
    authUser?: { id?: string };
  };

  const executorId = String(
    autenticada.userId ??
      autenticada.user?.id ??
      autenticada.authUser?.id ??
      ""
  ).trim();

  if (!UUID.test(executorId)) {
    throw new Error(
      "BILLING_OPERACIONAL_SESSAO_INVALIDA"
    );
  }

  const administrador =
    await prisma.administrador.findUnique({
      where: { usuarioId: executorId },
      select: {
        usuarioId: true,
        usuario: {
          select: {
            deletedAt: true,
          },
        },
      },
    });

  if (
    !administrador ||
    administrador.usuario.deletedAt
  ) {
    throw new Error(
      "BILLING_OPERACIONAL_ADMIN_INATIVO"
    );
  }

  await validarExecutorEstorno(executorId);

  return executorId;
}

export async function consultarPreviaEstornoOperacional(
  pagamentoId: string,
  executorId: string
) {
  validarPagamentoId(pagamentoId);

  await validarExecutorEstorno(executorId);

  const [
    pagamento,
    compensacao,
    autorizacao,
    cancelamento,
    cancelamentoIndividual,
  ] =
    await Promise.all([
      prisma.pagamento.findUnique({
        where: { id: pagamentoId },
        select: {
          id: true,
          plano: true,
          status: true,
          valor: true,
          moeda: true,
          provider: true,
          providerRef: true,
          reembolsadoEm: true,
        },
      }),

      prisma.billingCompensacaoEvento.findUnique({
        where: { pagamentoId },
        include: {
          pendencia: {
            select: {
              status: true,
              motivo: true,
              eventoId: true,
              aulaAoVivoId: true,
              resolvidoEm: true,
            },
          },
          historicoTentativas: {
            select: {
              numero: true,
              ambiente: true,
              status: true,
              requisicaoEnviadaEm: true,
              postAutorizacaoConsumidaEm: true,
              operacaoExternaExecutada: true,
              estornoProviderRef: true,
            },
            orderBy: {
              numero: "desc",
            },
            take: 5,
          },
        },
      }),

      prisma.billingAutorizacaoEstorno.findUnique({
        where: { pagamentoId },
      }),

      prisma.billingCancelamentoRecurso.findUnique({
        where: {
          pagamentoId,
        },

        select: {
          id: true,
          pagamentoId: true,
          eventoId: true,
          aulaAoVivoId: true,
          motivo: true,
          status: true,
          valor: true,
          moeda: true,
          criadoEm: true,
          resolvidoEm: true,
          tentativa: {
            select: {
              id: true,
              status: true,
              ambiente: true,
              executorId: true,
              autorizacaoId: true,
              chaveIdempotencia: true,
              providerRef: true,
              estornoProviderRef: true,
              valor: true,
              moeda: true,
              operacaoExternaExecutada: true,
              postAutorizacaoConsumidaEm: true,
              evidenciaConfirmadaEm: true,
              confirmadoEm: true,
              criadoEm: true,
              atualizadoEm: true,
            },
          },
        },
      }),

      prisma.billingCancelamentoInscricao.findFirst({
        where: { pagamentoId, OR: [
          { status: { notIn: ["CONCLUIDO", "RECUSADO"] } },
          { tentativa: { isNot: null } },
        ] },
        select: {id:true,pagamentoId:true,status:true, tentativa:{select:{
          id:true,status:true,ambiente:true,confirmadoEm:true,
          evidenciaConfirmadaEm:true,estornoProviderRef:true,
        }}},
      }),
    ]);

  if (!pagamento) {
    throw new Error(
      "BILLING_OPERACIONAL_PAGAMENTO_AUSENTE"
    );
  }

  let preflightAprovado = false;
  let motivoBloqueio: string | null = null;

  try {
    if (cancelamentoIndividual) {
      if (compensacao || cancelamento) throw new Error("BILLING_ESTORNO_FLUXOS_CONFLITANTES");
      await validarPreflightCancelamentoInscricaoReal(pagamentoId, executorId);
    } else {
      if (compensacao && cancelamento) {
        throw new Error("BILLING_ESTORNO_FLUXOS_CONFLITANTES");
      }
      if (cancelamento) {
        await validarPreflightCancelamentoReal(pagamentoId, executorId);
      } else {
        await validarAutorizacaoEstornoAntesDoPreparo(pagamentoId, executorId);
      }
    }
    preflightAprovado = true;
  } catch (erro) {
    motivoBloqueio = erro instanceof Error ? erro.message : "BILLING_PREFLIGHT_INDISPONIVEL";
  }

  const execucaoRealHabilitada =
    !(compensacao && cancelamento) &&
    !(cancelamentoIndividual && (compensacao || cancelamento)) &&
    Boolean(compensacao || cancelamento || cancelamentoIndividual) &&
    (!cancelamentoIndividual || process.env.BILLING_CANCELAMENTO_INSCRICAO_EXECUCAO_REAL === "true") &&
    (!cancelamento || process.env.BILLING_CANCELAMENTO_REAL_HABILITADO === "true") &&
    process.env.NODE_ENV === "production" &&
    process.env.BILLING_CUPOM_RESERVA_QA !== "true" &&
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED === "true" &&
    process.env.ENABLE_EVENT_REFUNDS_REAL === "true" &&
    process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED === "true" &&
    Boolean(process.env.MP_ACCESS_TOKEN);

  return {
    pagamentoId,
    somenteConsulta: true,

    pagamento: {
      id: pagamento.id,
      plano: pagamento.plano,
      status: pagamento.status,
      valor: pagamento.valor.toString(),
      moeda: pagamento.moeda,
      provider: pagamento.provider,
      providerRef: pagamento.providerRef,
      reembolsadoEm: pagamento.reembolsadoEm,
    },

    tipoFluxoFinanceiro:
      cancelamentoIndividual
        ? (
            compensacao || cancelamento
              ? "CONFLITO"
              : "CANCELAMENTO_INDIVIDUAL"
          )
        : compensacao && cancelamento
          ? "CONFLITO"
          : cancelamento
            ? "CANCELAMENTO_RECURSO"
            : compensacao
              ? "COMPENSACAO"
              : null,

    cancelamentoIndividual,

    cancelamento: cancelamento
      ? {
          ...cancelamento,

          valor:
            cancelamento.valor.toString(),

          tentativa: cancelamento.tentativa
            ? {
                ...cancelamento.tentativa,

                valor:
                  cancelamento.tentativa.valor
                    .toString(),

                exigeConciliacao:
                  [
                    "INTENCAO_REGISTRADA",
                    "RESULTADO_DESCONHECIDO",
                    "CONFIRMACAO_EXTERNA_PENDENTE",
                    "REVISAO_MANUAL",
                  ].includes(
                    cancelamento.tentativa.status
                  ),

                podeReenviarEstorno:
                  false,
              }
            : null,
        }
      : null,

    compensacao: compensacao
      ? {
          id: compensacao.id,
          status: compensacao.status,
          valor: compensacao.valor.toString(),
          moeda: compensacao.moeda,
          tentativas: compensacao.tentativas,
          confirmadoEm: compensacao.confirmadoEm,
          pendencia: compensacao.pendencia,
          historicoTentativas:
            compensacao.historicoTentativas,
        }
      : null,

    autorizacao: autorizacao
      ? {
          id: autorizacao.id,
          status: autorizacao.status,
          valor: autorizacao.valor.toString(),
          moeda: autorizacao.moeda,
          solicitanteId:
            autorizacao.solicitanteId,
          aprovadorId:
            autorizacao.aprovadorId,
          aprovadoEm:
            autorizacao.aprovadoEm,
          expiraEm:
            autorizacao.expiraEm,
          consumidoEm:
            autorizacao.consumidoEm,
          revogadoEm:
            autorizacao.revogadoEm,
        }
      : null,

    preflightAprovado,
    preflightSomenteLocal: true,
    motivoBloqueio,
    execucaoRealHabilitada,
    estornoExecutado: false,
  };
}

async function registrarDesfechoOperacional(
  req: Request,
  operadorId: string,
  pagamentoId: string,
  operacao: "EXECUCAO" | "CONCILIACAO",
  resultado?: {
    motivo?: string;
    requerConciliacao?: boolean;
    enviado?: boolean | null;
    podeReenviar?: boolean;
  },
  erro?: unknown
): Promise<boolean> {
  const dados = construirAuditoriaDesfecho(
    req,
    operadorId,
    pagamentoId,
    operacao,
    resultado,
    erro
  );

  const registrada = await persistirAuditoriaDesfecho(
    dados,
    async (registro) => {
      await prisma.logAuditoria.create({
        data: registro,
      });
    }
  );

  if (!registrada) {
    console.error(
      "[billing] AUDITORIA_DESFECHO_FALHOU",
      { pagamentoId, operacao }
    );
  }

  return registrada;
}

export async function executarEstornoOperacionalHttp(
  req: Request,
  pagamentoId: string,
  confirmacao: string
) {
  validarPagamentoId(pagamentoId);

  if (
    process.env.NODE_ENV !== "production" ||
    process.env.BILLING_CUPOM_RESERVA_QA === "true" ||
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !==
      "true" ||
    process.env.ENABLE_EVENT_REFUNDS_REAL !== "true" ||
    process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED !==
      "true" ||
    !process.env.MP_ACCESS_TOKEN
  ) {
    throw new Error(
      "BILLING_EXECUCAO_OPERACIONAL_DESABILITADA"
    );
  }

  const pagamentoConfirmacao =
    await prisma.pagamento.findUnique({
      where: {
        id: pagamentoId,
      },
      select: {
        valor: true,
        moeda: true,
        provider: true,
        providerRef: true,
      },
    });

  if (
    !pagamentoConfirmacao ||
    pagamentoConfirmacao.provider !== "MERCADOPAGO" ||
    pagamentoConfirmacao.moeda !== "BRL" ||
    !pagamentoConfirmacao.providerRef ||
    !/^\d+$/.test(
      pagamentoConfirmacao.providerRef
    )
  ) {
    throw new Error(
      "BILLING_CONFIRMACAO_DADOS_INVALIDOS"
    );
  }

  const valorConfirmacao =
    pagamentoConfirmacao.valor.toFixed(2);

  const confirmacaoEsperada = [
    "ESTORNAR",
    pagamentoId,
    valorConfirmacao,
    pagamentoConfirmacao.providerRef,
  ].join(":");

  if (confirmacao !== confirmacaoEsperada) {
    throw new Error(
      "BILLING_CONFIRMACAO_EXPLICITA_INVALIDA"
    );
  }

  const executorId =
    await exigirOperadorHttpAutenticado(req);

  const fluxo = await identificarFluxoOperacional(pagamentoId);
  if (fluxo === "CANCELAMENTO_INDIVIDUAL") {
    await validarPreflightCancelamentoInscricaoReal(pagamentoId, executorId);
  } else if (fluxo === "CANCELAMENTO_RECURSO") {
    await validarPreflightCancelamentoReal(pagamentoId, executorId);
  } else {
    await validarAutorizacaoEstornoAntesDoPreparo(pagamentoId, executorId);
  }

  await prisma.logAuditoria.create({
    data: {
      usuarioId: executorId,
      acao: "BILLING_ESTORNO_EXECUCAO_SOLICITADA",
      entidade: "Pagamento",
      entidadeId: pagamentoId,
      descricao:
        "Execucao administrativa de estorno integral solicitada.",
      ip: req.ip ?? null,
      userAgent: String(
        req.headers["user-agent"] ?? ""
      ),
      meta: {
        pagamentoId,
        origem: "ADMIN_HTTP",
        confirmacaoRecebida: true,
      },
    },
  });

  try {
    const resultado = fluxo === "CANCELAMENTO_RECURSO"
      ? await executarCancelamentoRealControlado(pagamentoId, executorId, confirmacao)
      : fluxo === "CANCELAMENTO_INDIVIDUAL"
        ? await executarCancelamentoInscricaoReal(pagamentoId, executorId, confirmacao)
        : await executarEstornoRealControlado(pagamentoId, executorId);

    const auditoriaDesfechoRegistrada =
      await registrarDesfechoOperacional(
        req,
        executorId,
        pagamentoId,
        "EXECUCAO",
        resultado
      );

    return {
      ...resultado,
      tipoFluxoFinanceiro: fluxo,
      auditoriaDesfechoRegistrada,
      exigeRevisaoAuditoria:
        !auditoriaDesfechoRegistrada,
    };
  } catch (erro) {
    await registrarDesfechoOperacional(
      req,
      executorId,
      pagamentoId,
      "EXECUCAO",
      undefined,
      erro
    );

    throw erro;
  }
}

export async function conciliarEstornoOperacionalHttp(
  req: Request,
  pagamentoId: string
) {
  validarPagamentoId(pagamentoId);

  if (
    process.env.NODE_ENV !== "production" ||
    process.env.BILLING_CUPOM_RESERVA_QA === "true" ||
    !process.env.MP_ACCESS_TOKEN
  ) {
    throw new Error(
      "BILLING_CONCILIACAO_OPERACIONAL_INDISPONIVEL"
    );
  }

  const executorId =
    await exigirOperadorHttpAutenticado(req);

  await prisma.logAuditoria.create({
    data: {
      usuarioId: executorId,
      acao: "BILLING_ESTORNO_CONCILIACAO_SOLICITADA",
      entidade: "Pagamento",
      entidadeId: pagamentoId,
      descricao:
        "Conciliacao administrativa de estorno existente.",
      ip: req.ip ?? null,
      userAgent: String(
        req.headers["user-agent"] ?? ""
      ),
      meta: {
        pagamentoId,
        origem: "ADMIN_HTTP",
        novoEnvioAutorizado: false,
      },
    },
  });

  try {
    const fluxo = await identificarFluxoOperacional(pagamentoId);
    const resultado = fluxo === "CANCELAMENTO_RECURSO"
      ? await finalizarCancelamentoRealConciliado(pagamentoId, executorId)
      : fluxo === "CANCELAMENTO_INDIVIDUAL"
        ? await conciliarCancelamentoInscricaoReal(pagamentoId, executorId)
        : await conciliarEstornoReal(pagamentoId);

    const auditoriaDesfechoRegistrada =
      await registrarDesfechoOperacional(
        req,
        executorId,
        pagamentoId,
        "CONCILIACAO",
        resultado
      );

    return {
      ...resultado,
      tipoFluxoFinanceiro: fluxo,
      auditoriaDesfechoRegistrada,
      exigeRevisaoAuditoria:
        !auditoriaDesfechoRegistrada,
    };
  } catch (erro) {
    await registrarDesfechoOperacional(
      req,
      executorId,
      pagamentoId,
      "CONCILIACAO",
      undefined,
      erro
    );

    throw erro;
  }
}