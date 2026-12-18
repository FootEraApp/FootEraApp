import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import {
  bloquearRecursoCancelamentoInscricaoTx,
  exigirAmbienteIndividualTx,
  processarCancelamentoInscricaoTx,
  type AmbienteIndividual,
} from "./billingCancelamentoInscricaoBaseService.js";
import {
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
import { transportarCancelamentoUmaVez } from "./billingCancelamentoRecursoTransporteService.js";

const opts = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 15000 } as const;
type Cenario = "TIMEOUT" | "APROVADO" | "PARCIAL" | "REEMBOLSADO";
const chave = (id: string) => `footera-inscricao-refund-${id}`;
function um(r: {count: number}) {
  if (r.count !== 1) throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_CONCORRENTE");
}

async function obterSolicitacao(tx: Prisma.TransactionClient, pagamentoId: string) {
  const lista = await tx.billingCancelamentoInscricao.findMany({
    where: { pagamentoId, OR: [{status: {notIn: ["CONCLUIDO", "RECUSADO"]}}, {tentativa: {isNot: null}}] },
    select: {id:true}, take:2,
  });
  if (lista.length !== 1) throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_FLUXO_INVALIDO");
  return lista[0].id;
}

async function obterPreparo(tx: Prisma.TransactionClient, pagamentoId: string, executorId: string, ambiente: AmbienteIndividual) {
  await exigirAmbienteIndividualTx(tx, ambiente, true);
  await validarExecutorEstornoTx(tx, executorId);
  const id = await obterSolicitacao(tx, pagamentoId);
  await processarCancelamentoInscricaoTx(tx, id, {ambiente, fase:"PREPARO"});
  const c = await tx.billingCancelamentoInscricao.findUniqueOrThrow({
    where:{id}, include:{pagamento:{include:{autorizacaoEstorno:true}}},
  });
  const p = c.pagamento, a = p.autorizacaoEstorno;
  const agora = new Date();
  const limite = process.env.BILLING_REFUND_MAX_CENTAVOS ?? "";
  if (!/^\d+$/.test(limite) || !Number.isSafeInteger(Number(limite)) ||
      p.valor.mul(100).greaterThan(Number(limite)) ||
      !a || a.status !== "APROVADA" || !a.aprovadoEm || !a.aprovadorId || !a.expiraEm ||
      a.expiraEm <= agora || a.consumidoEm || a.revogadoEm ||
      a.providerRef !== p.providerRef || a.moeda !== p.moeda || !a.valor.equals(p.valor) ||
      !p.providerRef) throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_AUTORIZACAO_INVALIDA");
  await validarOperadoresCancelamentoTx(tx, {solicitanteId:a.solicitanteId, aprovadorId:a.aprovadorId, executorId});
  return {c,p,a,agora,providerRef:p.providerRef};
}

async function contexto(pagamentoId: string, ambiente: AmbienteIndividual, envio: boolean, cenario?: Cenario) {
  await exigirAmbienteIndividualTx(prisma, ambiente, envio);
  const p = await prisma.pagamento.findUniqueOrThrow({where:{id:pagamentoId}});
  if (!p.providerRef || !/^\d+$/.test(p.providerRef)) throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_PROVIDER_INVALIDO");
  const meta = p.meta;
  if (ambiente === "QA" && (!meta || typeof meta !== "object" || Array.isArray(meta) ||
    meta.testeCancelamentoIndividualGrupo3 !== true)) throw new Error("QA_FIXTURE_EXECUTOR_INVALIDA");
  const contagem = {post:0,get:0};
  const token = ambiente === "REAL" ? process.env.MP_ACCESS_TOKEN! : "TOKEN_ARTIFICIAL_QA";
  const fetchImpl: typeof fetch = ambiente === "REAL" ? (input, init) => {
    if (process.env.MP_ACCESS_TOKEN !== token) throw new Error("BILLING_CREDENCIAL_ALTERADA");
    return fetch(input,{...init,redirect:"error"});
  } : async (input, init) => {
    const base = `https://api.mercadopago.com/v1/payments/${p.providerRef}`;
    const estorno = {id:"9876543210",payment_id:p.providerRef,amount:cenario === "PARCIAL" ? 1 : p.valor.toNumber(),status:"approved"};
    if (init?.method === "POST" && String(input) === base+"/refunds") {
      contagem.post++;
      if (cenario === "TIMEOUT") throw new Error("QA_TIMEOUT");
      if (cenario === "APROVADO") return Response.json(estorno);
    }
    if (init?.method === "GET") {
      contagem.get++;
      if (String(input) === base) return Response.json({
        id:p.providerRef,external_reference:p.id,metadata:{pagamentoId:p.id},
        status:cenario === "PARCIAL" || cenario === "REEMBOLSADO" ? "refunded" : "approved",
        status_detail:"accredited",transaction_amount:p.valor.toNumber(),currency_id:p.moeda,
      });
      if (String(input) === base+"/refunds") return Response.json(cenario === "PARCIAL" || cenario === "REEMBOLSADO" ? [estorno] : []);
    }
    throw new Error("QA_REQUISICAO_INESPERADA");
  };
  return {p,providerRef:p.providerRef,token,fetchImpl,contagem};
}

async function executar(pagamentoId:string, executorId:string, confirmacao:string, ambiente:AmbienteIndividual, cenario?:Cenario) {
  // Validação local e externa antes de adquirir a única autorização.
  const base = await prisma.$transaction(tx=>obterPreparo(tx,pagamentoId,executorId,ambiente),opts);
  const ctx = await contexto(pagamentoId,ambiente,true,cenario);
  if (confirmacao !== ["ESTORNAR",pagamentoId,ctx.p.valor.toFixed(2),ctx.providerRef].join(":"))
    throw new Error("BILLING_CONFIRMACAO_EXPLICITA_INVALIDA");
  const externo = await consultarPagamentoMercadoPago(ctx.providerRef,ctx);
  validarPagamentoOriginalCancelamento(ctx.p,externo);
  validarAusenciaEstornosAntesEnvio(await consultarEstornosPagamentoMercadoPago(ctx.providerRef,ctx));
  const tentativa = await prisma.$transaction(async tx=>{
    const {c,p,a,agora,providerRef} = await obterPreparo(tx,pagamentoId,executorId,ambiente);
    validarPagamentoOriginalCancelamento(p,externo);
    if (c.id !== base.c.id || a.id !== base.a.id || a.aprovadoEm?.getTime() !== base.a.aprovadoEm?.getTime() ||
        providerRef !== ctx.providerRef || !p.valor.equals(ctx.p.valor))
      throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_DADOS_ALTERADOS");
    um(await tx.billingAutorizacaoEstorno.updateMany({
      where:{id:a.id,status:"APROVADA",consumidoEm:null,revogadoEm:null,expiraEm:{gt:agora}},
      data:{status:"CONSUMIDA",consumidoEm:agora},
    }));
    const t = await tx.billingCancelamentoInscricaoTentativa.create({
      data:{solicitacaoId:c.id,autorizacaoId:a.id,executorId,ambiente,
        chaveIdempotencia:chave(p.id),providerRef,valor:p.valor,moeda:p.moeda,
        status:"RESULTADO_DESCONHECIDO",postAutorizacaoConsumidaEm:ambiente==="REAL"?agora:null},
    });
    um(await tx.billingCancelamentoInscricao.updateMany({
      where:{id:c.id,status:"SOLICITADO",intencaoEstornoEm:null,resolvidoEm:null},
      data:{status:"AGUARDANDO_CONCILIACAO",intencaoEstornoEm:agora,analisadoPorId:executorId,analisadoEm:agora},
    }));
    await tx.auditLog.create({data:{acao:"BILLING_CANCELAMENTO_INDIVIDUAL_INTENCAO",entidade:"Pagamento",entidadeId:p.id,
      descricao:"Autorização individual consumida; novo envio bloqueado.",meta:{ambiente,tentativaId:t.id,executorId}}});
    return t;
  },opts);

  // Depois do commit, somente esta chamada possui o direito de enviar.
  // Se o processo cair, não existe retomada de POST; somente consulta.
  await exigirAmbienteIndividualTx(prisma,ambiente,true);
  const resultado = await transportarCancelamentoUmaVez({
    providerRef:ctx.providerRef,chaveIdempotencia:tentativa.chaveIdempotencia,
    valorEsperado:tentativa.valor.toFixed(2),token:ctx.token,fetchImpl:ctx.fetchImpl,
  });
  await prisma.$transaction(async tx=>{
    await exigirAmbienteIndividualTx(tx,ambiente,false);
    await bloquearRecursoCancelamentoInscricaoTx(tx,tentativa.solicitacaoId);
    um(await tx.billingCancelamentoInscricaoTentativa.updateMany({
      where:{id:tentativa.id,ambiente,status:"RESULTADO_DESCONHECIDO",confirmadoEm:null},
      data:{status:resultado.estornoProviderRef?"CONFIRMACAO_EXTERNA_PENDENTE":"RESULTADO_DESCONHECIDO",
        estornoProviderRef:ambiente==="REAL"?resultado.estornoProviderRef:null,
        operacaoExternaExecutada:ambiente==="REAL"&&resultado.respostaRecebida,observacao:resultado.motivo},
    }));
  },opts);
  return {pagamentoId,tentativaId:tentativa.id,motivo:resultado.motivo,requerConciliacao:true,
    podeReenviar:false,pagamentoAtualizado:false,enviado:ambiente==="REAL"?resultado.respostaRecebida:false,
    ...(ambiente==="QA"?{contagemQa:ctx.contagem}:{})};
}

async function conciliar(pagamentoId:string, executorId:string, ambiente:AmbienteIndividual, cenario?:Cenario, falharDepoisBeneficio=false) {
  const ctx=await contexto(pagamentoId,ambiente,false,cenario);
  const id=await prisma.$transaction(async tx=>{
    await validarExecutorEstornoTx(tx,executorId);
    const id=await obterSolicitacao(tx,pagamentoId);
    const c=await tx.billingCancelamentoInscricao.findUniqueOrThrow({where:{id},include:{tentativa:true}});
    if (!c.tentativa || c.tentativa.ambiente!==ambiente) throw new Error("BILLING_CANCELAMENTO_INDIVIDUAL_TENTATIVA_AUSENTE");
    return id;
  },opts);
  const externo=await consultarPagamentoMercadoPago(ctx.providerRef,ctx);
  const estornos=await consultarEstornosPagamentoMercadoPago(ctx.providerRef,ctx);
  const evidencia=avaliarEvidenciaCancelamentoReal(ctx.p,externo,estornos);
  if (!evidencia.confirmada) return {pagamentoId,motivo:evidencia.motivo,requerConciliacao:true,podeReenviar:false,pagamentoAtualizado:false,idempotente:false, ...(ambiente==="QA"?{contagemQa:ctx.contagem}:{})};
  const r=await prisma.$transaction(async tx=>{
    await validarExecutorEstornoTx(tx,executorId);
    return processarCancelamentoInscricaoTx(tx,id,{ambiente,fase:"CONCILIACAO",evidencia,falharDepoisBeneficio});
  },opts);
  return {pagamentoId,motivo:"ESTORNO_CONFIRMADO",requerConciliacao:false,podeReenviar:false,
    pagamentoAtualizado:!r.idempotente,idempotente:r.idempotente, ...(ambiente==="QA"?{contagemQa:ctx.contagem}:{})};
}

export async function validarPreflightCancelamentoInscricaoReal(pagamentoId:string,executorId:string) {
  await prisma.$transaction(tx=>obterPreparo(tx,pagamentoId,executorId,"REAL"),opts);
  return {aprovado:true,somenteLocal:true};
}
export const executarCancelamentoInscricaoReal = (p:string,e:string,c:string) => executar(p,e,c,"REAL");
export const conciliarCancelamentoInscricaoReal = (p:string,e:string) => conciliar(p,e,"REAL");
export const executarCancelamentoInscricaoIntegradoQa = (p:string,e:string,c:string,cenario:"TIMEOUT"|"APROVADO") => executar(p,e,c,"QA",cenario);
export const conciliarCancelamentoInscricaoIntegradoQa = (p:string,e:string,cenario:"PARCIAL"|"REEMBOLSADO",falhar=false) => conciliar(p,e,"QA",cenario,falhar);

// Reconhecimento de webhook: apenas leitura e conferência de conclusão prévia.
export async function reconhecerCancelamentoInscricaoConcluido(
  pagamentoId:string, providerRef:string,
  externo: Awaited<ReturnType<typeof consultarPagamentoMercadoPago>>,
): Promise<boolean> {
  const c=await prisma.billingCancelamentoInscricao.findFirst({
    where:{pagamentoId,status:"CONCLUIDO",tentativa:{is:{ambiente:"REAL",status:"CONFIRMADA"}}},
    select:{id:true},
  });
  if (!c) return false;
  await exigirAmbienteIndividualTx(prisma,"REAL",false);
  const p=await prisma.pagamento.findUniqueOrThrow({where:{id:pagamentoId}});
  if (p.status!=="REEMBOLSADO" || p.providerRef!==providerRef) return false;
  const estornos=await consultarEstornosPagamentoMercadoPago(providerRef,{
    fetchImpl:(input,init)=>fetch(input,{...init,redirect:"error"}),
  });
  const evidencia=avaliarEvidenciaCancelamentoReal(p,externo,estornos);
  if (!evidencia.confirmada) return false;
  return prisma.$transaction(async tx=>{
    await bloquearRecursoCancelamentoInscricaoTx(tx,c.id);
    const atual=await tx.billingCancelamentoInscricao.findUniqueOrThrow({where:{id:c.id}});
    if (atual.status!=="CONCLUIDO") return false;
    const r=await processarCancelamentoInscricaoTx(tx,c.id,{ambiente:"REAL",fase:"CONCILIACAO",evidencia});
    return r.idempotente;
  },opts);
}
