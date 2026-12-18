import type { Prisma } from "@prisma/client";
import { consultarHistoricoFinanceiroRecurso } from "./eventoProtecaoFinanceiraService.js";
import { validarBancoReal } from "./billingCancelamentoRecursoAmbienteService.js";
import {
  buscarVendaCreatorCancelamentoColetivoTx,
} from "./billingCancelamentoInscricaoCreatorQaService.js";

export async function podeArquivarCancelamentoFinanceiroQaTx(
  tx: Prisma.TransactionClient,
  args: { eventoId: string | null; aulaAoVivoId: string | null },
  historico: Awaited<ReturnType<typeof consultarHistoricoFinanceiroRecurso>>,
): Promise<boolean> {
  if (process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA !== "true" ||
      process.env.NODE_ENV !== "test" || process.env.MP_ACCESS_TOKEN ||
      process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
      process.env.ENABLE_BILLING_SCHEDULER !== "false" ||
      process.env.ENABLE_MP_CONCILIACAO_SCHEDULER !== "false" ||
      process.env.ENABLE_EVENT_REFUNDS_REAL !== "false" ||
      process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED !== "false" ||
      process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !== "false" ||
      process.env.ENABLE_ACCOUNT_PURGE !== "false" ||
      process.env.BILLING_CANCELAMENTO_REAL_HABILITADO === "true" ||
      process.env.BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO === "true"
      ) return false;
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.protocol !== "postgresql:" || !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.port !== "5433" || url.pathname !== "/footera_billing_qa") return false;
  const banco = await tx.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  if (banco[0]?.nome !== "footera_billing_qa") return false;

  return validarArquivamentoFinanceiroTx(tx, args, historico, "QA");
}

export async function podeArquivarCancelamentoFinanceiroRealTx(
  tx: Prisma.TransactionClient,
  args: { eventoId: string | null; aulaAoVivoId: string | null },
  historico: Awaited<ReturnType<typeof consultarHistoricoFinanceiroRecurso>>,
): Promise<boolean> {
  if (process.env.NODE_ENV !== "production" ||
      process.env.BILLING_CUPOM_RESERVA_QA === "true" ||
      process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA === "true") return false;
  await validarBancoReal(tx);
  return validarArquivamentoFinanceiroTx(tx, args, historico, "REAL");
}

async function validarArquivamentoFinanceiroTx(
  tx: Prisma.TransactionClient,
  args: { eventoId: string | null; aulaAoVivoId: string | null },
  historico: Awaited<ReturnType<typeof consultarHistoricoFinanceiroRecurso>>,
  ambiente: "QA" | "REAL",
): Promise<boolean> {
  // Somente conteúdo cancelado; a live não pode ter iniciado.
  if (!args.eventoId && !args.aulaAoVivoId) return false;
  const live = args.aulaAoVivoId !== null;
  const recursoId = args.aulaAoVivoId ?? args.eventoId!;
  const tipo = live ? "AULA_AO_VIVO" : "EVENTO";
  const plano = `${tipo}:${recursoId}`;
  if (live) {
    const aula = await tx.aulaAoVivo.findUnique({where:{id:recursoId}});
    const vinculo = await tx.evento.findUnique({where:{aulaAoVivoId:recursoId}});
    if (!aula || aula.status !== "CANCELADA" || aula.iniciouEm ||
        (vinculo?.id ?? null) !== args.eventoId ||
        (vinculo && (vinculo.status !== "CANCELADO" || vinculo.tipo !== "AULA_AO_VIVO"))) return false;
  } else {
    const evento = await tx.evento.findUnique({where:{id:recursoId}});
    if (!evento || evento.status !== "CANCELADO" || evento.aulaAoVivoId) return false;
  }
  if (historico.possuiHistoricoIndeterminado || historico.bundlesRelacionados ||
      historico.pendencias || historico.cancelamentosFinanceiros ||
      !historico.pagamentosRelacionados.length ||
      historico.pagamentosRelacionados.some(pg => pg.plano !== plano)) return false;
  // O chamador já bloqueou o recurso. NOWAIT evita inversão de bloqueios.
  const ids = historico.pagamentosRelacionados.map(pg => pg.id).sort();
  for (const id of ids) {
    const locked = await tx.$queryRaw<Array<{id:string}>>`
      SELECT "id" FROM "Pagamento" WHERE "id" = ${id} FOR UPDATE NOWAIT
    `;
    if (locked.length !== 1) return false;
  }
  const pagamentos = await tx.pagamento.findMany({
    where:{id:{in:ids}},
    include:{beneficios:true, pendenciaEvento:true, compensacaoEvento:true,
      autorizacaoEstorno:true, cancelamentoRecurso:{include:{tentativa:true}}},
  });
  if (pagamentos.length !== ids.length || historico.beneficios !== pagamentos.length) return false;
  const obrigacoes = await tx.billingCancelamentoRecurso.count({
    where: live ? {aulaAoVivoId:recursoId} : {eventoId:recursoId},
  });
  if (obrigacoes !== pagamentos.length) return false;
  const compradores = new Set<string>();

  const valoresCompradores =
    new Map<string, string>();
  for (const pg of pagamentos) {
    const c = pg.cancelamentoRecurso;
    const t = c?.tentativa;
    const a = pg.autorizacaoEstorno;
    const b = pg.beneficios[0];
    const meta = pg.meta;
    const simulado = !!meta && typeof meta === "object" && !Array.isArray(meta) &&
      meta.testeCancelamentoGrupo2 === true;
    if (simulado !== (ambiente === "QA") || pg.status !== "REEMBOLSADO" ||
        !pg.reembolsadoEm || !pg.pagoEm || pg.canceladoEm || pg.plano !== plano ||
        pg.provider !== "MERCADOPAGO" || !pg.providerRef || !/^\d+$/.test(pg.providerRef) ||
        pg.moeda !== "BRL" || !pg.valor.isFinite() || pg.valor.lessThanOrEqualTo(0) ||
        !pg.valor.mul(100).isInteger() || pg.pendenciaEvento || pg.compensacaoEvento ||
        pg.beneficios.length !== 1 || !b || b.tipo !== tipo || b.recursoId !== recursoId ||
        b.itemKey !== plano || b.usuarioId !== pg.usuarioId || !b.revogadoEm ||
        b.motivoRevogacao !== (ambiente === "QA" ? "CANCELAMENTO_RECURSO_QA_SIMULADO" : "CANCELAMENTO_RECURSO_ESTORNO_CONFIRMADO") ||
        !c || c.status !== "ESTORNO_CONFIRMADO" || !c.resolvidoEm ||
        c.eventoId !== (live ? null : args.eventoId) || c.aulaAoVivoId !== args.aulaAoVivoId ||
        c.usuarioId !== pg.usuarioId || c.motivo !== (live ? "BILLING_LIVE_CANCELLED" : "BILLING_EVENT_CANCELLED") ||
        c.providerRef !== pg.providerRef || c.moeda !== pg.moeda || !c.valor.equals(pg.valor) ||
        !a || a.pagamentoId !== pg.id || a.status !== "CONSUMIDA" || !a.consumidoEm || !a.aprovadoEm ||
        !a.aprovadorId || a.solicitanteId === a.aprovadorId || a.revogadoEm ||
        a.providerRef !== pg.providerRef || a.moeda !== pg.moeda || !a.valor.equals(pg.valor) ||
        !t || t.cancelamentoId !== c.id || t.autorizacaoId !== a.id || t.status !== "CONFIRMADA" || t.ambiente !== ambiente ||
        !t.confirmadoEm || !t.evidenciaConfirmadaEm ||
        t.providerRef !== pg.providerRef || t.moeda !== pg.moeda || !t.valor.equals(pg.valor) ||
        t.chaveIdempotencia !== `footera-cancelamento-refund-${pg.id}` ||
        compradores.has(pg.usuarioId)) return false;
    const e = t.evidencia;
    if (!e || typeof e !== "object" || Array.isArray(e) ||
        e.ambiente !== ambiente || e.pagamentoId !== pg.id ||
        e.pagamentoProviderRef !== pg.providerRef || e.valor !== pg.valor.toFixed(2) ||
        e.moeda !== pg.moeda) return false;
    if (ambiente === "QA") {
      if (t.operacaoExternaExecutada || t.postAutorizacaoConsumidaEm || t.estornoProviderRef ||
          e.origem !== "LISTA_SIMULADA" || e.operacaoExternaExecutada !== false ||
          typeof e.estornoSimuladoId !== "string" || !/^\d+$/.test(e.estornoSimuladoId)) return false;
    } else {
      if (!t.operacaoExternaExecutada || !t.postAutorizacaoConsumidaEm ||
          !t.estornoProviderRef || !/^\d+$/.test(t.estornoProviderRef) ||
          e.origem !== "CONSULTA_MERCADOPAGO" || e.confirmada !== true ||
          e.estornoProviderRef !== t.estornoProviderRef ||
          e.statusPagamentoExterno !== "refunded" || e.statusEstornoExterno !== "approved" ||
          e.podeReenviar !== false) return false;
    }
    const vendaCreator =
      await buscarVendaCreatorCancelamentoColetivoTx(
        tx,
        pg,
        "REEMBOLSADA",
        ambiente
      );

    if (vendaCreator === undefined) {
      return false;
    }

    compradores.add(pg.usuarioId);

    valoresCompradores.set(
    pg.usuarioId,
    pg.valor.toFixed(2),
    );
  }
  if (live) {
    const acessos = await tx.aulaAoVivoAcesso.findMany({where:{aulaAoVivoId:recursoId}});
    if (
    acessos.length !== compradores.size ||
    !acessos.every(
        acesso =>
        compradores.has(acesso.usuarioId) &&
        acesso.status === "REVOGADO" &&
        acesso.origem === "PAGAMENTO" &&
        acesso.valorPago !== null &&
        acesso.valorPago.toFixed(2) ===
            valoresCompradores.get(
            acesso.usuarioId
            )
    )
    ) {
    return false;
    }
    if (args.eventoId) {
      const inscricoes = await tx.inscricaoEvento.findMany({where:{eventoId:args.eventoId}});
      if (!inscricoes.every(i => compradores.has(i.usuarioId) && i.status === "CANCELADA" && i.convidadoPorId === null)) return false;
    }
    return true;
  }
  const inscricoes = await tx.inscricaoEvento.findMany({where:{eventoId:recursoId}});
  return inscricoes.length === compradores.size && inscricoes.every(i =>
    compradores.has(i.usuarioId) && i.status === "CANCELADA" && i.convidadoPorId === null);
}