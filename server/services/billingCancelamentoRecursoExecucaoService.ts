import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import {
  obterBaseCancelamentoEstornoTx,
} from "./billingCancelamentoRecursoElegibilidadeService.js";
import {
  validarExecutorEstorno,
  validarExecutorEstornoTx,
  validarOperadoresCancelamentoTx,
} from "./billingEstornoAdministrativoService.js";
import {
  consultarPagamentoMercadoPago,
  consultarEstornosPagamentoMercadoPago,
} from "./billingConciliacaoMercadoPagoService.js";
import {
  validarPagamentoOriginalCancelamento,
  validarAusenciaEstornosAntesEnvio,
  avaliarEvidenciaCancelamentoReal,
} from "./billingCancelamentoRecursoEvidenciaService.js";
import { validarLiveVinculadaCancelamentoTx } from "./billingCancelamentoLiveVinculadaService.js";
import {
  buscarVendaCreatorCancelamentoColetivoTx,
  finalizarVendaCreatorColetivoTx,
} from "./billingCancelamentoInscricaoCreatorQaService.js";
import { validarBancoReal } from "./billingCancelamentoRecursoAmbienteService.js";
import { transportarCancelamentoUmaVez } from "./billingCancelamentoRecursoTransporteService.js";

// Tanto GET quanto POST recusam redirecionamentos.
const fetchSemRedirecionamento: typeof fetch = (input, init) =>
  fetch(input, { ...init, redirect: "error" });

const OPCOES = {
  isolationLevel:
    Prisma.TransactionIsolationLevel.Serializable,
  maxWait: 10000,
  timeout: 15000,
} as const;

function validarAmbienteReal(): string {
  const token =
    process.env.MP_ACCESS_TOKEN;

  if (
    process.env.NODE_ENV !== "production" ||
    process.env.BILLING_CUPOM_RESERVA_QA === "true" ||
    process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA === "true" ||
    process.env.BILLING_CANCELAMENTO_REAL_HABILITADO !== "true" ||
    process.env.ENABLE_EVENT_REFUNDS_REAL !== "true" ||
    process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED !== "true" ||
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !== "true" ||
    !token
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_EXECUCAO_REAL_DESABILITADA"
    );
  }

  return token;
}


type ContextoCancelamento = {
  ambiente: "REAL" | "QA";
  token: string;
  fetchImpl: typeof fetch;
  falharDepoisBeneficio?: boolean;
  contagemQa?: { post: number; get: number };
};

function validarAmbienteQaIntegrado() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV !== "test" || process.env.MP_ACCESS_TOKEN ||
      process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
      process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA !== "true" ||
      ["ENABLE_BILLING_SCHEDULER", "ENABLE_MP_CONCILIACAO_SCHEDULER",
       "ENABLE_EVENT_REFUNDS_REAL", "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
       "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED", "ENABLE_ACCOUNT_PURGE",
       "BILLING_CANCELAMENTO_REAL_HABILITADO",
       "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO"].some(k => process.env[k] !== "false") ||
      url.protocol !== "postgresql:" || !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.port !== "5433" || url.pathname !== "/footera_billing_qa") {
    throw new Error("QA_EXECUTOR_INTEGRADO_DISABLED");
  }
}

function validarContexto(ctx: ContextoCancelamento, envio: boolean) {
  if (ctx.ambiente === "QA") {
    validarAmbienteQaIntegrado();
    return;
  }
  if (envio) {
    if (validarAmbienteReal() !== ctx.token) throw new Error("BILLING_CANCELAMENTO_CREDENCIAL_ALTERADA");
  } else if (process.env.NODE_ENV !== "production" ||
      process.env.BILLING_CUPOM_RESERVA_QA === "true" ||
      process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA === "true" ||
      !ctx.token || process.env.MP_ACCESS_TOKEN !== ctx.token) {
    throw new Error("BILLING_CANCELAMENTO_CONSULTA_REAL_DESABILITADA");
  }
}

async function validarBancoContexto(tx: Prisma.TransactionClient, ctx: ContextoCancelamento) {
  if (ctx.ambiente === "REAL") return validarBancoReal(tx);
  validarAmbienteQaIntegrado();
  const banco = await tx.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  if (banco.length !== 1 || banco[0].nome !== "footera_billing_qa") {
    throw new Error("QA_EXECUTOR_INTEGRADO_BANCO_INVALIDO");
  }
}

function validarFixture(
  meta: Prisma.JsonValue,
  ctx: ContextoCancelamento,
): void {
  const dados =
    meta &&
    typeof meta === "object" &&
    !Array.isArray(meta)
      ? meta
      : null;

  const cancelamentoSimulado =
    dados?.testeCancelamentoGrupo2 === true;

  const executorSimulado =
    dados?.testeExecutorIntegradoGrupo2 === true;

  if (ctx.ambiente === "QA") {
    if (
      !cancelamentoSimulado ||
      !executorSimulado
    ) {
      throw new Error(
        "QA_FIXTURE_EXECUTOR_INVALIDA"
      );
    }

    return;
  }

  if (
    cancelamentoSimulado ||
    executorSimulado
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_PAGAMENTO_SIMULADO"
    );
  }
}

function contextoReal(envio: boolean): ContextoCancelamento {
  const ctx: ContextoCancelamento = {
    ambiente: "REAL", token: envio ? validarAmbienteReal() : (process.env.MP_ACCESS_TOKEN ?? ""),
    fetchImpl: fetchSemRedirecionamento,
  };
  validarContexto(ctx, envio);
  return ctx;
}

// O transporte QA é construído aqui; não aceita fetch, token ou URL fornecidos por chamadores.
type CenarioQa = "TIMEOUT" | "APROVADO" | "REEMBOLSADO" | "PARCIAL";
async function contextoQa(pagamentoId: string, cenario: CenarioQa, falhar = false) {
  validarAmbienteQaIntegrado();
  validarPagamentoId(pagamentoId);
  const banco = await prisma.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  if (banco.length !== 1 || banco[0].nome !== "footera_billing_qa") throw new Error("QA_EXECUTOR_INTEGRADO_BANCO_INVALIDO");
  const pg = await prisma.pagamento.findUniqueOrThrow({where:{id:pagamentoId}});
  const contagemQa = { post: 0, get: 0 };
  const ctx: ContextoCancelamento = {
    ambiente: "QA", token: "TOKEN_ARTIFICIAL_QA", falharDepoisBeneficio: falhar, contagemQa,
    fetchImpl: async (input, init) => {
      validarAmbienteQaIntegrado();
      if (init?.method === "POST") contagemQa.post++;
      if (init?.method === "GET") contagemQa.get++;
      const url = String(input);
      const base = `https://api.mercadopago.com/v1/payments/${pg.providerRef}`;
      const estorno = {id:"9876543210",payment_id:pg.providerRef,amount:cenario === "PARCIAL" ? 1 : pg.valor.toNumber(),status:"approved"};
      if (init?.method === "POST" && url === base + "/refunds") {
        if (cenario === "TIMEOUT") throw new Error("QA_TIMEOUT");
        if (cenario !== "APROVADO") throw new Error("QA_POST_INESPERADO");
        return Response.json(estorno);
      }
      if (init?.method === "GET" && url === base) return Response.json({
        id:pg.providerRef, external_reference:pg.id, metadata:{pagamentoId:pg.id},
        status: cenario === "REEMBOLSADO" || cenario === "PARCIAL" ? "refunded" : "approved",
        status_detail:"accredited", transaction_amount:pg.valor.toNumber(),currency_id:pg.moeda,
      });
      if (init?.method === "GET" && url === base + "/refunds") return Response.json(
        cenario === "REEMBOLSADO" || cenario === "PARCIAL" ? [estorno] : []);
      throw new Error("QA_REQUISICAO_INESPERADA");
    },
  };
  await validarBancoContexto(prisma, ctx);
  validarFixture(pg.meta, ctx);
  if (!pg.meta || typeof pg.meta !== "object" || Array.isArray(pg.meta) || pg.meta.testeExecutorIntegradoGrupo2 !== true) throw new Error("QA_FIXTURE_EXECUTOR_INVALIDA");
  return ctx;
}

function validarPagamentoId(
  pagamentoId: string,
) {
  if (
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
      pagamentoId
    )
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_PAGAMENTO_INVALIDO"
    );
  }
}

async function obterAutorizacaoRealTx(
  tx: Prisma.TransactionClient,
  pagamentoId: string,
  executorId: string,
  base: Awaited<ReturnType<typeof obterBaseCancelamentoEstornoTx>>,
) {
  const autorizacao =
    await tx.billingAutorizacaoEstorno.findUnique({
      where: {
        pagamentoId,
      },
    });

  if (
    !autorizacao ||
    autorizacao.status !== "APROVADA" ||
    !autorizacao.aprovadoEm ||
    !autorizacao.aprovadorId ||
    autorizacao.solicitanteId ===
      autorizacao.aprovadorId ||
    autorizacao.consumidoEm !== null ||
    autorizacao.revogadoEm !== null ||
    !autorizacao.expiraEm ||
    autorizacao.providerRef !== base.providerRef ||
    autorizacao.moeda !== base.moeda ||
    !autorizacao.valor.equals(base.valor)
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_AUTORIZACAO_INVALIDA"
    );
  }

  await validarOperadoresCancelamentoTx(
    tx,
    {
      solicitanteId:
        autorizacao.solicitanteId,
      aprovadorId:
        autorizacao.aprovadorId,
      executorId,
    },
  );

  const limiteRaw =
    process.env.BILLING_REFUND_MAX_CENTAVOS ?? "";

  const limite =
    Number(limiteRaw);

  const centavos =
    base.valor.mul(100).toNumber();

  if (
    !/^\d+$/.test(limiteRaw) ||
    !Number.isSafeInteger(limite) ||
    limite <= 0 ||
    !Number.isSafeInteger(centavos) ||
    centavos <= 0 ||
    centavos > limite
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_LIMITE_EXCEDIDO"
    );
  }

  const agora = new Date();

  if (
    autorizacao.expiraEm <= agora
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_AUTORIZACAO_EXPIRADA"
    );
  }
  return { autorizacao, agora };
}

// Apenas validações locais. A identidade externa e a lista de estornos
// são consultadas novamente no executor antes de adquirir a tentativa.
async function validarPreflightCancelamento(pagamentoId: string, executorId: string, ctx: ContextoCancelamento) {
  validarContexto(ctx, true);
  validarPagamentoId(pagamentoId);
  await validarExecutorEstorno(executorId);
  return prisma.$transaction(async tx => {
    await validarBancoContexto(tx, ctx);
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Pagamento" WHERE "id" = ${pagamentoId} FOR UPDATE
    `;
    if (locked.length !== 1) throw new Error("BILLING_CANCELAMENTO_PAGAMENTO_AUSENTE");
    const pg = await tx.pagamento.findUniqueOrThrow({ where: { id: pagamentoId } });
    validarFixture(pg.meta, ctx);
    const base = await obterBaseCancelamentoEstornoTx(tx, pagamentoId);
    await obterAutorizacaoRealTx(tx, pagamentoId, executorId, base);
    return { aprovado: true, somenteLocal: true };
  }, OPCOES);
}

async function executarCancelamento(
  pagamentoId: string,
  executorId: string,
  confirmacao: string,
  ctx: ContextoCancelamento,
) {
  validarContexto(ctx, true);
  const token = ctx.token;

  validarPagamentoId(
    pagamentoId
  );

  await validarExecutorEstorno(
    executorId
  );

  await validarBancoContexto(prisma, ctx);

  const pagamento =
    await prisma.pagamento.findUniqueOrThrow({
      where: {
        id: pagamentoId,
      },
    });

  if (
    pagamento.status !== "APROVADO" ||
    pagamento.provider !== "MERCADOPAGO" ||
    pagamento.moeda !== "BRL" ||
    !pagamento.providerRef ||
    !/^\d+$/.test(pagamento.providerRef)
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_PAGAMENTO_INVALIDO"
    );
  }

  validarFixture(pagamento.meta, ctx);

  const confirmacaoEsperada = [
    "ESTORNAR",
    pagamentoId,
    pagamento.valor.toFixed(2),
    pagamento.providerRef,
  ].join(":");

  if (
    confirmacao !== confirmacaoEsperada
  ) {
    throw new Error(
      "BILLING_CONFIRMACAO_EXPLICITA_INVALIDA"
    );
  }

  await validarPreflightCancelamento(pagamentoId, executorId, ctx);

  const providerRef =
    pagamento.providerRef;

  const externo =
    await consultarPagamentoMercadoPago(
      providerRef,
      { token, fetchImpl: ctx.fetchImpl },
    );

  validarPagamentoOriginalCancelamento(
    pagamento,
    externo,
  );

  const estornos =
    await consultarEstornosPagamentoMercadoPago(
      providerRef,
      { token, fetchImpl: ctx.fetchImpl },
    );

  validarAusenciaEstornosAntesEnvio(
    estornos
  );

  // Aquisição financeira atômica.
  const tentativa =
    await prisma.$transaction(
      async tx => {
        validarContexto(ctx, true);

        await validarBancoContexto(tx, ctx);

        const bloqueados =
          await tx.$queryRaw<
            Array<{ id: string }>
          >`
            SELECT "id"
            FROM "Pagamento"
            WHERE "id" = ${pagamentoId}
            FOR UPDATE
          `;

        if (bloqueados.length !== 1) {
          throw new Error(
            "BILLING_CANCELAMENTO_PAGAMENTO_AUSENTE"
          );
        }

        const atual =
          await tx.pagamento.findUniqueOrThrow({
            where: {
              id: pagamentoId,
            },
          });

        validarFixture(atual.meta, ctx);

        validarPagamentoOriginalCancelamento(
          atual,
          externo,
        );

        const base =
          await obterBaseCancelamentoEstornoTx(
            tx,
            pagamentoId,
          );

        if (
          base.providerRef !== providerRef ||
          !base.valor.equals(pagamento.valor) ||
          base.moeda !== pagamento.moeda
        ) {
          throw new Error(
            "BILLING_CANCELAMENTO_DADOS_ALTERADOS"
          );
        }

        const { autorizacao, agora } = await obterAutorizacaoRealTx(
          tx, pagamentoId, executorId, base,
        );

        const consumida =
          await tx.billingAutorizacaoEstorno.updateMany({
            where: {
              id: autorizacao.id,
              status: "APROVADA",
              consumidoEm: null,
              revogadoEm: null,
              expiraEm: {
                gt: agora,
              },
            },

            data: {
              status: "CONSUMIDA",
              consumidoEm: agora,
            },
          });

        if (consumida.count !== 1) {
          throw new Error(
            "BILLING_CANCELAMENTO_AUTORIZACAO_CONFLITO"
          );
        }

        const criada =
          await tx.billingCancelamentoRecursoTentativa.create({
            data: {
              cancelamentoId: base.id,
              autorizacaoId: autorizacao.id,
              executorId,
              ambiente: ctx.ambiente,
              status: "RESULTADO_DESCONHECIDO",
              chaveIdempotencia:
                `footera-cancelamento-refund-${pagamentoId}`,
              providerRef: base.providerRef,
              valor: base.valor,
              moeda: base.moeda,
              postAutorizacaoConsumidaEm: ctx.ambiente === "REAL" ? agora : null,
              operacaoExternaExecutada: false,
              observacao:
                ctx.ambiente === "REAL" ? "Autorização de envio único consumida. Resultado ainda não comprovado." : "QA: tentativa adquirida, sem autorização de POST externo.",
            },
          });

        const alterada =
          await tx.billingCancelamentoRecurso.updateMany({
            where: {
              id: base.id,
              status: "PENDENTE_ANALISE",
              resolvidoEm: null,
            },
            data: {
              status: "AGUARDANDO_ESTORNO",
            },
          });

        if (alterada.count !== 1) {
          throw new Error(
            "BILLING_CANCELAMENTO_OBRIGACAO_CONFLITO"
          );
        }

        await tx.auditLog.create({
          data: {
            acao:
              ctx.ambiente === "REAL" ? "BILLING_CANCELAMENTO_POST_AUTORIZADO" : "BILLING_CANCELAMENTO_TENTATIVA_QA_INTEGRADA",
            entidade: "Pagamento",
            entidadeId: pagamentoId,
            descricao:
              ctx.ambiente === "REAL" ? "Autorização única de comunicação financeira externa consumida." : "QA: autorização administrativa consumida para simulação.",
            meta: {
              tentativaId: criada.id,
              autorizacaoId:
                autorizacao.id,
              executorId,
              providerRef,
              valor:
                base.valor.toFixed(2),
              ambiente: ctx.ambiente,
            },
          },
        });

        return criada;
      },

      OPCOES,
    );

  let statusHttp: number | null = null;
  let estornoProviderRef: string | null = null;
  let respostaRecebida = false;
  let motivo = "RESULTADO_DESCONHECIDO";
  try {
    validarContexto(ctx, true);
    ({ statusHttp, estornoProviderRef, respostaRecebida, motivo } =
      await transportarCancelamentoUmaVez({
        providerRef,
        chaveIdempotencia: tentativa.chaveIdempotencia,
        valorEsperado: tentativa.valor.toFixed(2),
        token,
        fetchImpl: ctx.fetchImpl,
      }));
  } catch {
    motivo = "COMUNICACAO_INCONCLUSIVA_REQUER_CONCILIACAO";
  }

  await prisma.$transaction(
    async tx => {
      await validarBancoContexto(tx, ctx);
      await tx.$queryRaw`
        SELECT "id"
        FROM "Pagamento"
        WHERE "id" = ${pagamentoId}
        FOR UPDATE
      `;

      const atualizada =
        await tx.billingCancelamentoRecursoTentativa.updateMany({
          where: {
            id: tentativa.id,
            ambiente: ctx.ambiente,
            status: "RESULTADO_DESCONHECIDO",
            confirmadoEm: null,
            postAutorizacaoConsumidaEm: ctx.ambiente === "REAL" ? { not: null } : null,
          },
          data: {
            status: estornoProviderRef
              ? "CONFIRMACAO_EXTERNA_PENDENTE"
              : "RESULTADO_DESCONHECIDO",
            operacaoExternaExecutada: ctx.ambiente === "REAL" && respostaRecebida,
            estornoProviderRef: ctx.ambiente === "REAL" ? estornoProviderRef : null,
            observacao: motivo,
          },
        });

      if (atualizada.count !== 1) {
        throw new Error(
          "BILLING_CANCELAMENTO_RESULTADO_REQUER_CONCILIACAO"
        );
      }

      await tx.auditLog.create({
        data: {
          acao:
            ctx.ambiente === "REAL" ? "BILLING_CANCELAMENTO_RESULTADO_POST" : "BILLING_CANCELAMENTO_RESULTADO_POST_QA",
          entidade:
            "Pagamento",
          entidadeId:
            pagamentoId,
          descricao:
            "Resultado da comunicação externa; confirmação por consulta obrigatória.",
          meta: {
            tentativaId: tentativa.id,
            ambiente: ctx.ambiente,
            statusHttp,
            estornoProviderRef: ctx.ambiente === "REAL" ? estornoProviderRef : null,
            motivo,
            podeReenviar: false,
          },
        },
      });
    },

    OPCOES,
  );

  return {
    pagamentoId,
    tentativaId:
      tentativa.id,
    enviado: ctx.ambiente === "REAL" ? (respostaRecebida ? true : null) : false,
    estornoProviderRef: ctx.ambiente === "REAL" ? estornoProviderRef : null,
    motivo,
    requerConciliacao: true,
    podeReenviar: false,
    pagamentoAtualizado: false,
  };
}

async function consultarResultadoCancelamento(
  pagamentoId: string,
  executorId: string,
  ctx: ContextoCancelamento,
) {
  validarPagamentoId(pagamentoId);
  validarContexto(ctx, false);
  const token = ctx.token;

  await validarExecutorEstorno(
    executorId
  );

  await validarBancoContexto(prisma, ctx);

  const obrigacao =
    await prisma.billingCancelamentoRecurso.findUniqueOrThrow({
      where: {
        pagamentoId,
      },

      include: {
        tentativa: true,
        pagamento: true,
      },
    });

  const tentativa =
    obrigacao.tentativa;

  const pagamento =
    obrigacao.pagamento;

  validarFixture(pagamento.meta, ctx);

  if (
    !tentativa ||
    tentativa.ambiente !== ctx.ambiente ||
    tentativa.cancelamentoId !== obrigacao.id ||
    (ctx.ambiente === "REAL" ? !tentativa.postAutorizacaoConsumidaEm : !!tentativa.postAutorizacaoConsumidaEm || tentativa.operacaoExternaExecutada || tentativa.estornoProviderRef !== null) ||
    tentativa.chaveIdempotencia !==
      `footera-cancelamento-refund-${pagamentoId}` ||
    tentativa.providerRef !== pagamento.providerRef ||
    tentativa.providerRef !== obrigacao.providerRef ||
    tentativa.moeda !== pagamento.moeda ||
    tentativa.moeda !== obrigacao.moeda ||
    !tentativa.valor.equals(pagamento.valor) ||
    !tentativa.valor.equals(obrigacao.valor) ||
    ![
      "AGUARDANDO_ESTORNO",
      "ESTORNO_CONFIRMADO",
    ].includes(obrigacao.status) ||
    ![
      "RESULTADO_DESCONHECIDO",
      "CONFIRMACAO_EXTERNA_PENDENTE",
      "REVISAO_MANUAL",
      "CONFIRMADA",
    ].includes(tentativa.status)
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_TENTATIVA_INVALIDA"
    );
  }

  const externo =
    await consultarPagamentoMercadoPago(
      tentativa.providerRef,
      { token, fetchImpl: ctx.fetchImpl },
    );

  const estornos =
    await consultarEstornosPagamentoMercadoPago(
      tentativa.providerRef,
      { token, fetchImpl: ctx.fetchImpl },
    );

  validarContexto(ctx, false);

  const evidencia =
    avaliarEvidenciaCancelamentoReal(
      pagamento,
      externo,
      estornos,
    );

  if (
    evidencia.confirmada &&
    tentativa.estornoProviderRef !== null &&
    tentativa.estornoProviderRef !==
      evidencia.estornoProviderRef
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_ESTORNO_DIVERGENTE"
    );
  }

  return {
    pagamentoId,
    tentativaId:
      tentativa.id,
    evidencia,
    somenteConsulta: true,
    requerConciliacao:
      !evidencia.confirmada,
    podeReenviar: false,
    pagamentoAtualizado: false,
  };
}

// Consulta o provedor internamente: nenhum dado de estorno vem do cliente HTTP.
// Esta função nunca envia POST, inclusive em caso de timeout ou repetição.
async function finalizarCancelamentoConciliado(
  pagamentoId: string,
  executorId: string,
  ctx: ContextoCancelamento,
) {
  const consulta = await consultarResultadoCancelamento(pagamentoId, executorId, ctx);
  const evidencia = consulta.evidencia;
  if (!evidencia.confirmada) {
    return { pagamentoId, tentativaId: consulta.tentativaId,
      motivo: evidencia.motivo, requerConciliacao: true,
      podeReenviar: false, pagamentoAtualizado: false, idempotente: false };
  }

  return prisma.$transaction(async tx => {
    validarContexto(ctx, false);
    await validarBancoContexto(tx, ctx);
    const locked = await tx.$queryRaw<Array<{id: string}>>`
      SELECT "id" FROM "Pagamento" WHERE "id" = ${pagamentoId} FOR UPDATE
    `;
    if (locked.length !== 1) throw new Error("BILLING_CANCELAMENTO_PAGAMENTO_AUSENTE");

    await validarExecutorEstornoTx(
    tx,
    executorId,
    );

    const c = await tx.billingCancelamentoRecurso.findUniqueOrThrow({
      where: { pagamentoId },
      include: { tentativa: true, pagamento: { include: {
        autorizacaoEstorno: true, beneficios: true, pendenciaEvento: true, compensacaoEvento: true,
      } } },
    });
    const p = c.pagamento, t = c.tentativa, a = p.autorizacaoEstorno;
    validarFixture(p.meta, ctx);
    const live = c.aulaAoVivoId !== null;
    const recursoId = c.aulaAoVivoId ?? c.eventoId;
    const tipo = live ? "AULA_AO_VIVO" : "EVENTO";
    const plano = `${tipo}:${recursoId}`;
    const b = p.beneficios[0];
    if (!recursoId || (c.eventoId !== null && c.aulaAoVivoId !== null) ||
        p.id !== pagamentoId || c.usuarioId !== p.usuarioId || p.plano !== plano ||
        c.motivo !== (live ? "BILLING_LIVE_CANCELLED" : "BILLING_EVENT_CANCELLED") ||
        p.provider !== "MERCADOPAGO" || p.providerRef !== evidencia.pagamentoProviderRef ||
        c.providerRef !== p.providerRef || p.moeda !== "BRL" || c.moeda !== p.moeda || evidencia.moeda !== p.moeda ||
        !p.valor.equals(c.valor) || !p.valor.equals(evidencia.valor) ||
        !p.pagoEm || p.canceladoEm || p.pendenciaEvento || p.compensacaoEvento ||
        p.beneficios.length !== 1 || !b || b.usuarioId !== p.usuarioId ||
        b.tipo !== tipo || b.recursoId !== recursoId || b.itemKey !== plano ||
        !t || t.id !== consulta.tentativaId || t.ambiente !== ctx.ambiente ||
        t.cancelamentoId !== c.id || (ctx.ambiente === "REAL" ? !t.postAutorizacaoConsumidaEm : !!t.postAutorizacaoConsumidaEm || t.operacaoExternaExecutada || t.estornoProviderRef !== null) ||
        t.chaveIdempotencia !== `footera-cancelamento-refund-${pagamentoId}` ||
        t.providerRef !== p.providerRef || t.moeda !== p.moeda || !t.valor.equals(p.valor) ||
        (t.estornoProviderRef !== null && t.estornoProviderRef !== evidencia.estornoProviderRef) ||
        !a || a.id !== t.autorizacaoId || a.pagamentoId !== pagamentoId ||
        a.status !== "CONSUMIDA" || !a.consumidoEm || !a.aprovadoEm || !a.aprovadorId ||
        a.solicitanteId === a.aprovadorId || a.revogadoEm ||
        a.providerRef !== p.providerRef || a.moeda !== p.moeda || !a.valor.equals(p.valor)) {
      throw new Error("BILLING_CANCELAMENTO_FINALIZACAO_DADOS_INVALIDOS");
    }
    const dadosEvidencia: Prisma.InputJsonObject = ctx.ambiente === "REAL"
      ? { ...evidencia, ambiente: "REAL", origem: "CONSULTA_MERCADOPAGO" }
      : { ambiente:"QA", origem:"LISTA_SIMULADA", operacaoExternaExecutada:false,
          pagamentoId, pagamentoProviderRef:evidencia.pagamentoProviderRef,
          estornoSimuladoId:evidencia.estornoProviderRef, valor:evidencia.valor, moeda:evidencia.moeda };
    const motivoRevogacao = ctx.ambiente === "REAL" ? "CANCELAMENTO_RECURSO_ESTORNO_CONFIRMADO" : "CANCELAMENTO_RECURSO_QA_SIMULADO";
    const resultado = (idempotente: boolean) => ({ pagamentoId, tentativaId: t.id,
      motivo: "ESTORNO_CONFIRMADO", requerConciliacao: false, podeReenviar: false,
      pagamentoAtualizado: !idempotente, idempotente });
    const vendaCreator =
      await buscarVendaCreatorCancelamentoColetivoTx(
        tx,
        p,
        c.status === "ESTORNO_CONFIRMADO"
          ? "REEMBOLSADA"
          : "CONFIRMADA",
        ctx.ambiente
      );

    if (vendaCreator === undefined) {
      throw new Error(
        "BILLING_CANCELAMENTO_CREATOR_VENDA_EXISTENTE"
      );
    }
    if (c.status === "ESTORNO_CONFIRMADO") {
      const e = t.evidencia;
      if (p.status !== "REEMBOLSADO" || !p.reembolsadoEm || !c.resolvidoEm ||
          !b.revogadoEm || b.motivoRevogacao !== motivoRevogacao || t.status !== "CONFIRMADA" ||
          !t.confirmadoEm || !t.evidenciaConfirmadaEm ||
          (ctx.ambiente === "REAL" && (!t.operacaoExternaExecutada || t.estornoProviderRef !== evidencia.estornoProviderRef)) || !e || typeof e !== "object" ||
          Array.isArray(e) || Object.entries(dadosEvidencia).some(([k,v]) => e[k] !== v)) {
        throw new Error("BILLING_CANCELAMENTO_FINALIZACAO_INCONSISTENTE");
      }
      if (live) {
        await validarLiveVinculadaCancelamentoTx(tx, recursoId, p.usuarioId, "CONFIRMADO");
        const acesso = await tx.aulaAoVivoAcesso.findUnique({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId:recursoId,usuarioId:p.usuarioId}}});
        if (acesso?.status !== "REVOGADO" || acesso.origem !== "PAGAMENTO" || !acesso.valorPago?.equals(p.valor)) throw new Error("BILLING_CANCELAMENTO_ACESSO_INCONSISTENTE");
      } else {
        const inscricao = await tx.inscricaoEvento.findUnique({where:{eventoId_usuarioId:{eventoId:recursoId,usuarioId:p.usuarioId}}});
        if (inscricao?.status !== "CANCELADA" || inscricao.convidadoPorId !== null) throw new Error("BILLING_CANCELAMENTO_INSCRICAO_INCONSISTENTE");
      }
      return resultado(true);
    }
    if (c.status !== "AGUARDANDO_ESTORNO" || c.resolvidoEm || p.status !== "APROVADO" ||
        p.reembolsadoEm || b.revogadoEm || t.confirmadoEm || t.evidenciaConfirmadaEm || t.evidencia !== null ||
        !["RESULTADO_DESCONHECIDO", "CONFIRMACAO_EXTERNA_PENDENTE", "REVISAO_MANUAL"].includes(t.status)) {
      throw new Error("BILLING_CANCELAMENTO_FINALIZACAO_ESTADO_INVALIDO");
    }
    const base = await obterBaseCancelamentoEstornoTx(tx, pagamentoId, "CONCILIACAO");
    if (base.id !== c.id || base.beneficioId !== b.id) throw new Error("BILLING_CANCELAMENTO_DADOS_ALTERADOS");
    const agora = new Date();
    const exigirUm = (r: {count:number}) => {
      if (r.count !== 1) throw new Error("BILLING_CANCELAMENTO_FINALIZACAO_CONFLITO");
    };
    if (live) {
      const vinculo = await validarLiveVinculadaCancelamentoTx(tx, recursoId, p.usuarioId, "PENDENTE");
      exigirUm(await tx.aulaAoVivoAcesso.updateMany({where:{aulaAoVivoId:recursoId,usuarioId:p.usuarioId,status:"ATIVO",origem:"PAGAMENTO",valorPago:p.valor},data:{status:"REVOGADO"}}));
      if (vinculo?.inscricao?.status === "CONFIRMADA") {
        exigirUm(await tx.inscricaoEvento.updateMany({where:{id:vinculo.inscricao.id,status:"CONFIRMADA",convidadoPorId:null},data:{status:"CANCELADA"}}));
      }
    } else {
      exigirUm(await tx.inscricaoEvento.updateMany({where:{eventoId:recursoId,usuarioId:p.usuarioId,status:"CONFIRMADA",convidadoPorId:null},data:{status:"CANCELADA"}}));
    }
    exigirUm(await tx.pagamentoBeneficio.updateMany({where:{id:b.id,pagamentoId,revogadoEm:null},data:{revogadoEm:agora,motivoRevogacao}}));
    exigirUm(await tx.pagamento.updateMany({where:{id:pagamentoId,status:"APROVADO",reembolsadoEm:null},data:{status:"REEMBOLSADO",reembolsadoEm:agora}}));
    await finalizarVendaCreatorColetivoTx(
      tx,
      p,
      ctx.ambiente
    );

    if (
      ctx.ambiente === "QA" &&
      ctx.falharDepoisBeneficio
    ) {
      throw new Error(
        "QA_CANCELAMENTO_FALHA_FORCADA"
      );
    }
    exigirUm(await tx.billingCancelamentoRecurso.updateMany({where:{id:c.id,status:"AGUARDANDO_ESTORNO",resolvidoEm:null},data:{status:"ESTORNO_CONFIRMADO",resolvidoEm:agora,observacao:ctx.ambiente === "REAL" ? "Estorno integral confirmado por consulta ao provedor." : "QA: estorno integral simulado."}}));
    exigirUm(await tx.billingCancelamentoRecursoTentativa.updateMany({where:{id:t.id,ambiente:ctx.ambiente,status:t.status,confirmadoEm:null},data:{status:"CONFIRMADA",estornoProviderRef:ctx.ambiente === "REAL" ? evidencia.estornoProviderRef : null,operacaoExternaExecutada:ctx.ambiente === "REAL",evidencia:dadosEvidencia,evidenciaConfirmadaEm:agora,confirmadoEm:agora,observacao:ctx.ambiente === "REAL" ? "Evidência integral consultada no provedor." : "QA: evidência simulada."}}));
    await tx.auditLog.create({data:{acao:ctx.ambiente === "REAL" ? "BILLING_CANCELAMENTO_REEMBOLSO_REAL" : "BILLING_CANCELAMENTO_REEMBOLSO_QA_INTEGRADO",entidade:"Pagamento",entidadeId:pagamentoId,descricao:ctx.ambiente === "REAL" ? "Finalização transacional após confirmação externa." : "Finalização transacional simulada em QA.",meta:{executorId,cancelamentoId:c.id,tentativaId:t.id,beneficioId:b.id,evidencia:dadosEvidencia}}});
    return resultado(false);
  }, OPCOES);
}

export async function validarPreflightCancelamentoReal(pagamentoId: string, executorId: string) {
  return validarPreflightCancelamento(pagamentoId, executorId, contextoReal(true));
}
export async function executarCancelamentoRealControlado(pagamentoId: string, executorId: string, confirmacao: string) {
  return executarCancelamento(pagamentoId, executorId, confirmacao, contextoReal(true));
}
export async function consultarResultadoCancelamentoReal(pagamentoId: string, executorId: string) {
  return consultarResultadoCancelamento(pagamentoId, executorId, contextoReal(false));
}
export async function finalizarCancelamentoRealConciliado(pagamentoId: string, executorId: string) {
  return finalizarCancelamentoConciliado(pagamentoId, executorId, contextoReal(false));
}

// Exclusivo de scripts QA. Não registrar estas funções em rotas.
export async function executarCancelamentoIntegradoQa(pagamentoId: string, executorId: string, confirmacao: string, cenario: "TIMEOUT" | "APROVADO") {
  if (!["TIMEOUT", "APROVADO"].includes(cenario)) throw new Error("QA_CENARIO_INVALIDO");
  const ctx = await contextoQa(pagamentoId, cenario);
  const resultado = await executarCancelamento(pagamentoId, executorId, confirmacao, ctx);
  return { ...resultado, postSimulados: ctx.contagemQa!.post, getSimulados: ctx.contagemQa!.get };
}
export async function finalizarCancelamentoIntegradoQa(pagamentoId: string, executorId: string, cenario: "REEMBOLSADO" | "PARCIAL", falharDepoisBeneficio = false) {
  if (!["REEMBOLSADO", "PARCIAL"].includes(cenario)) throw new Error("QA_CENARIO_INVALIDO");
  const ctx = await contextoQa(pagamentoId, cenario, falharDepoisBeneficio);
  const resultado = await finalizarCancelamentoConciliado(pagamentoId, executorId, ctx);
  return { ...resultado, postSimulados: ctx.contagemQa!.post, getSimulados: ctx.contagemQa!.get };
}
