import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { prisma } from "../prisma.js";
import { prepararCancelamentoEventoOuLiveTx } from "../services/eventoCancelamentoFinanceiroService.js";
import { solicitarAutorizacaoEstorno, aprovarAutorizacaoEstorno } from "../services/billingEstornoAdministrativoService.js";
import { adquirirTentativaCancelamentoQa, simularResultadoDesconhecidoCancelamentoQa } from "../services/billingCancelamentoRecursoTentativaService.js";
import { finalizarCancelamentoRecursoQa } from "../services/billingCancelamentoRecursoFinalizacaoQaService.js";
import { consultarHistoricoFinanceiroRecurso } from "../services/eventoProtecaoFinanceiraService.js";
import { podeArquivarCancelamentoFinanceiroQaTx } from "../services/eventoArquivamentoFinanceiroQaService.js";

let total = 0;
const pass = (s: string) => { total++; console.log(`[PASS] ${s}`); };
const txOptions = { isolationLevel: "Serializable" as const, timeout: 15000 };
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV !== "test" || process.env.MP_ACCESS_TOKEN ||
      process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
      ["ENABLE_BILLING_SCHEDULER", "ENABLE_MP_CONCILIACAO_SCHEDULER", "ENABLE_EVENT_REFUNDS_REAL", "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED", "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED", "ENABLE_ACCOUNT_PURGE"].some(k => process.env[k] !== "false") ||
      process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA !== "true" ||
      url.protocol !== "postgresql:" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "5433" || url.pathname !== "/footera_billing_qa") throw new Error("QA_AMBIENTE_INSEGURO");
  const banco = await prisma.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  assert.equal(banco[0]?.nome, "footera_billing_qa");
  const admins = await prisma.administrador.findMany({where:{usuario:{deletedAt:null}},select:{usuarioId:true},orderBy:{usuarioId:"asc"},take:2});
  assert.equal(admins.length,2);
  const solicitante = admins[0].usuarioId, aprovador = admins[1].usuarioId;
  process.env.BILLING_REFUND_REQUESTER_IDS = solicitante;
  process.env.BILLING_REFUND_APPROVER_IDS = aprovador;
  process.env.BILLING_REFUND_EXECUTOR_IDS = aprovador;
  process.env.BILLING_REFUND_MAX_CENTAVOS = "10000";
  const comprador = await prisma.usuario.findFirstOrThrow({where:{deletedAt:null,id:{notIn:[solicitante,aprovador]}},select:{id:true}});
  const usuarioId = comprador.id;
  pass("Banco QA e operadores confirmados");
  for (const comInscricao of [false,true]) {
    const eventoId = randomUUID(), aulaAoVivoId = randomUUID();
    const label = comInscricao ? "COM INSCRICAO" : "SEM INSCRICAO";
    const plano = `AULA_AO_VIVO:${aulaAoVivoId}`;
    const data = new Date(Date.now()+7*86400000);
    const pg = await prisma.$transaction(async tx => {
      await tx.aulaAoVivo.create({data:{id:aulaAoVivoId,titulo:`QA G2 ${label} ${aulaAoVivoId}`,status:"AGENDADA",dataInicio:data,criadorUsuarioId:solicitante,acessoPago:true,precoAcesso:"25.00",vagas:10}});
      await tx.evento.create({data:{id:eventoId,titulo:`QA G2 ${label} ${eventoId}`,tipo:"AULA_AO_VIVO",status:"ABERTO",dataEvento:data,creatorUsuarioId:solicitante,valorInscricao:"25.00",vagas:10,requisitos:[],aulaAoVivoId}});
      if(comInscricao) await tx.inscricaoEvento.create({data:{eventoId,usuarioId,status:"CONFIRMADA"}});
      await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId,usuarioId,status:"ATIVO",origem:"PAGAMENTO",valorPago:"25.00",pagoEm:new Date()}});
      const p = await tx.pagamento.create({data:{usuarioId,plano,periodicidade:"Mensal",metodo:"PIX",provider:"MERCADOPAGO",providerRef:String(randomInt(1000000000,9999999999)),status:"APROVADO",valor:"25.00",moeda:"BRL",pagoEm:new Date(),meta:{testeCancelamentoGrupo2:true}}});
      await tx.pagamentoBeneficio.create({data:{pagamentoId:p.id,usuarioId,itemKey:plano,tipo:"AULA_AO_VIVO",recursoId:aulaAoVivoId}});
      return p;
    },txOptions);
    const args = {eventoId,aulaAoVivoId,canceladoPorUsuarioId:solicitante};
    const ler = () => prisma.billingCancelamentoRecurso.findUniqueOrThrow({where:{pagamentoId:pg.id},include:{tentativa:true,pagamento:{include:{beneficios:true}}}});
    const inscricao = () => prisma.inscricaoEvento.findUnique({where:{eventoId_usuarioId:{eventoId,usuarioId}}});
    const acesso = () => prisma.aulaAoVivoAcesso.findUniqueOrThrow({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId,usuarioId}}});
    const avaliar = () => prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Evento" WHERE id=${eventoId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "AulaAoVivo" WHERE id=${aulaAoVivoId} FOR UPDATE`;
      return podeArquivarCancelamentoFinanceiroQaTx(tx,args,await consultarHistoricoFinanceiroRecurso(tx,args));
    },txOptions);
    console.log(`${label}: evento=${eventoId} live=${aulaAoVivoId} pagamento=${pg.id}`);
    await assert.rejects(()=>prisma.$transaction(async tx=>{await prepararCancelamentoEventoOuLiveTx(tx,args);throw new Error("QA_ROLLBACK");},txOptions),/QA_ROLLBACK/);
    assert.equal(await prisma.billingCancelamentoRecurso.count({where:{pagamentoId:pg.id}}),0);
    pass(`${label}: rollback da obrigacao`);
    await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "Evento" WHERE id=${eventoId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "AulaAoVivo" WHERE id=${aulaAoVivoId} FOR UPDATE`;
      const r=await prepararCancelamentoEventoOuLiveTx(tx,args);
      assert.equal(r.obrigacoesCriadas,1);assert.equal(r.pagamentosAprovados,1);
      await tx.evento.update({where:{id:eventoId},data:{status:"CANCELADO"}});
      await tx.aulaAoVivo.update({where:{id:aulaAoVivoId},data:{status:"CANCELADA",cancelouEm:new Date(),chatAtivo:false}});
    },txOptions);
    const c=await ler();assert.equal(c.eventoId,null);assert.equal(c.aulaAoVivoId,aulaAoVivoId);assert.equal(c.status,"PENDENTE_ANALISE");
    assert.equal(await prisma.billingCancelamentoRecurso.count({where:{OR:[{eventoId},{aulaAoVivoId}]}}),1);
    assert.equal((await acesso()).status,"ATIVO");assert.equal(await avaliar(),false);
    pass(`${label}: cancelamento conjunto, obrigacao unica e arquivamento bloqueado`);
    await solicitarAutorizacaoEstorno(pg.id,solicitante,"Teste QA exclusivo de cancelamento de live vinculada.");
    await aprovarAutorizacaoEstorno(pg.id,aprovador);
    await adquirirTentativaCancelamentoQa(pg.id,aprovador);
    await simularResultadoDesconhecidoCancelamentoQa(pg.id,aprovador);
    assert.equal((await ler()).tentativa?.status,"RESULTADO_DESCONHECIDO");assert.equal(await avaliar(),false);
    pass(`${label}: autorizacao, tentativa e recuperacao protegidas`);
    const estornosSimulados=[{id:String(randomInt(1000000000,9999999999)),payment_id:c.providerRef,amount:25,status:"approved"}];
    await assert.rejects(()=>finalizarCancelamentoRecursoQa(pg.id,{estornosSimulados,falharDepoisBeneficio:true}),/QA_CANCELAMENTO_FALHA_FORCADA/);
    assert.equal((await ler()).pagamento.status,"APROVADO");assert.equal((await acesso()).status,"ATIVO");assert.equal((await inscricao())?.status,comInscricao?"CONFIRMADA":undefined);
    pass(`${label}: rollback do beneficio e dos dois acessos`);
    await finalizarCancelamentoRecursoQa(pg.id,{estornosSimulados});
    const final=await ler();assert.equal(final.pagamento.status,"REEMBOLSADO");assert.equal(final.status,"ESTORNO_CONFIRMADO");assert.equal(final.tentativa?.status,"CONFIRMADA");assert.equal(final.tentativa?.operacaoExternaExecutada,false);assert.equal(final.tentativa?.postAutorizacaoConsumidaEm,null);assert.ok(final.pagamento.beneficios[0].revogadoEm);
    assert.equal((await acesso()).status,"REVOGADO");assert.equal((await inscricao())?.status,comInscricao?"CANCELADA":undefined);
    pass(`${label}: devolucao simulada e acessos revogados`);
    assert.equal((await finalizarCancelamentoRecursoQa(pg.id,{estornosSimulados})).idempotente,true);assert.equal(await avaliar(),true);
    pass(`${label}: idempotencia e elegibilidade de arquivamento conjunto`);
  }
  console.log(`TOTAL APROVADO: ${total}`);
}
main().catch(e=>{console.error("[FAIL]",e);process.exitCode=1;}).finally(()=>prisma.$disconnect());
