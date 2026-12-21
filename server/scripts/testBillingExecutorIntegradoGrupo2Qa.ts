import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { prisma } from "../prisma.js";
import { prepararCancelamentoEventoOuLiveTx } from "../services/eventoCancelamentoFinanceiroService.js";
import { solicitarAutorizacaoEstorno, aprovarAutorizacaoEstorno } from "../services/billingEstornoAdministrativoService.js";
import { executarCancelamentoIntegradoQa, finalizarCancelamentoIntegradoQa, executarCancelamentoRealControlado, finalizarCancelamentoRealConciliado } from "../services/billingCancelamentoRecursoExecucaoService.js";
import { consultarHistoricoFinanceiroRecurso } from "../services/eventoProtecaoFinanceiraService.js";
import { podeArquivarCancelamentoFinanceiroQaTx } from "../services/eventoArquivamentoFinanceiroQaService.js";

let total = 0;
const pass = (s: string) => { total++; console.log(`[PASS] ${s}`); };
const txOptions = { isolationLevel: "Serializable" as const, timeout: 15000 };
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV !== "test" || process.env.MP_ACCESS_TOKEN ||
      process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
      ["ENABLE_BILLING_SCHEDULER", "ENABLE_MP_CONCILIACAO_SCHEDULER", "ENABLE_EVENT_REFUNDS_REAL", "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED", "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED", "ENABLE_ACCOUNT_PURGE", "BILLING_CANCELAMENTO_REAL_HABILITADO", "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO"].some(k => process.env[k] !== "false") ||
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

  for (const tipo of ["EVENTO", "LIVE", "VINCULADA"] as const) {
    const live = tipo !== "EVENTO";
    const aulaAoVivoId = live ? randomUUID() : null;
    const eventoId = tipo !== "LIVE" ? randomUUID() : null;
    const recursoId = aulaAoVivoId ?? eventoId!;
    const plano = `${live ? "AULA_AO_VIVO" : "EVENTO"}:${recursoId}`;
    const data = new Date(Date.now()+7*86400000);
    const pg = await prisma.$transaction(async tx => {
      if (aulaAoVivoId) await tx.aulaAoVivo.create({data:{id:aulaAoVivoId,titulo:`QA EXECUTOR ${tipo} ${recursoId}`,status:"AGENDADA",dataInicio:data,criadorUsuarioId:solicitante,acessoPago:true,precoAcesso:"25.00",vagas:10}});
      if (eventoId) {
        await tx.evento.create({data:{id:eventoId,titulo:`QA EXECUTOR ${tipo} ${recursoId}`,tipo:live?"AULA_AO_VIVO":"EVENTO",status:"ABERTO",dataEvento:data,creatorUsuarioId:solicitante,valorInscricao:"25.00",vagas:10,requisitos:[],aulaAoVivoId}});
        await tx.inscricaoEvento.create({data:{eventoId,usuarioId,status:"CONFIRMADA"}});
      }
      if (aulaAoVivoId) await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId,usuarioId,status:"ATIVO",origem:"PAGAMENTO",valorPago:"25.00",pagoEm:new Date()}});
      const p = await tx.pagamento.create({data:{usuarioId,plano,periodicidade:"Mensal",metodo:"PIX",provider:"MERCADOPAGO",providerRef:String(randomInt(1000000000,9999999999)),status:"APROVADO",valor:"25.00",moeda:"BRL",pagoEm:new Date(),meta:{testeCancelamentoGrupo2:true,testeExecutorIntegradoGrupo2:true}}});
      await tx.pagamentoBeneficio.create({data:{pagamentoId:p.id,usuarioId,itemKey:plano,tipo:live?"AULA_AO_VIVO":"EVENTO",recursoId}});
      return p;
    },txOptions);
    const args = {eventoId,aulaAoVivoId,canceladoPorUsuarioId:solicitante};
    const ler = () => prisma.billingCancelamentoRecurso.findUniqueOrThrow({where:{pagamentoId:pg.id},include:{tentativa:true,pagamento:{include:{beneficios:true,autorizacaoEstorno:true}}}});
    const avaliar = () => prisma.$transaction(async tx => {
      if (eventoId) await tx.$queryRaw`SELECT id FROM "Evento" WHERE id=${eventoId} FOR UPDATE`;
      if (aulaAoVivoId) await tx.$queryRaw`SELECT id FROM "AulaAoVivo" WHERE id=${aulaAoVivoId} FOR UPDATE`;
      return podeArquivarCancelamentoFinanceiroQaTx(tx,args,await consultarHistoricoFinanceiroRecurso(tx,args));
    },txOptions);
    async function verificarAcessos(revogado: boolean) {
      if (eventoId) assert.equal((await prisma.inscricaoEvento.findUniqueOrThrow({where:{eventoId_usuarioId:{eventoId,usuarioId}}})).status,revogado?"CANCELADA":"CONFIRMADA");
      if (aulaAoVivoId) assert.equal((await prisma.aulaAoVivoAcesso.findUniqueOrThrow({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId,usuarioId}}})).status,revogado?"REVOGADO":"ATIVO");
    }
    console.log(`${tipo}: pagamento=${pg.id}`);
    await prisma.$transaction(async tx => {
      if (eventoId) await tx.$queryRaw`SELECT id FROM "Evento" WHERE id=${eventoId} FOR UPDATE`;
      if (aulaAoVivoId) await tx.$queryRaw`SELECT id FROM "AulaAoVivo" WHERE id=${aulaAoVivoId} FOR UPDATE`;
      const r=await prepararCancelamentoEventoOuLiveTx(tx,args);
      assert.equal(r.obrigacoesCriadas,1);
      if (eventoId) await tx.evento.update({where:{id:eventoId},data:{status:"CANCELADO"}});
      if (aulaAoVivoId) await tx.aulaAoVivo.update({where:{id:aulaAoVivoId},data:{status:"CANCELADA",cancelouEm:new Date(),chatAtivo:false}});
    },txOptions);
    await solicitarAutorizacaoEstorno(pg.id,solicitante,"Teste QA integrado de executor de cancelamento.");
    await aprovarAutorizacaoEstorno(pg.id,aprovador);
    const confirmacao = `ESTORNAR:${pg.id}:25.00:${pg.providerRef}`;
    await assert.rejects(()=>executarCancelamentoRealControlado(pg.id,aprovador,confirmacao),/BILLING_CANCELAMENTO_EXECUCAO_REAL_DESABILITADA/);
    await assert.rejects(()=>finalizarCancelamentoRealConciliado(pg.id,aprovador),/BILLING_CANCELAMENTO_CONSULTA_REAL_DESABILITADA/);
    await assert.rejects(()=>executarCancelamentoIntegradoQa(pg.id,aprovador,"INCORRETA","TIMEOUT"),/BILLING_CONFIRMACAO_EXPLICITA_INVALIDA/);
    assert.equal((await ler()).tentativa,null);
    pass(`${tipo}: ambiente real e confirmacao incorreta bloqueados`);
    const cenario = tipo === "LIVE" ? "APROVADO" : "TIMEOUT";
    const concorrentes = await Promise.allSettled([
      executarCancelamentoIntegradoQa(pg.id,aprovador,confirmacao,cenario),
      executarCancelamentoIntegradoQa(pg.id,aprovador,confirmacao,cenario),
    ]);
    const vencedores = concorrentes.filter(r=>r.status==="fulfilled");
    assert.equal(vencedores.length,1);
    const vencedor = vencedores[0];
    if (vencedor.status !== "fulfilled") throw new Error("QA_EXECUCAO_AUSENTE");
    assert.equal(vencedor.value.postSimulados,1);
    assert.equal(vencedor.value.getSimulados,2);
    assert.equal(vencedor.value.podeReenviar,false);
    const aberta=await ler();
    assert.equal(aberta.tentativa?.status,cenario==="TIMEOUT"?"RESULTADO_DESCONHECIDO":"CONFIRMACAO_EXTERNA_PENDENTE");
    assert.equal(aberta.pagamento.autorizacaoEstorno?.status,"CONSUMIDA");
    assert.equal(aberta.tentativa?.operacaoExternaExecutada,false);
    assert.equal(aberta.tentativa?.postAutorizacaoConsumidaEm,null);
    assert.equal(aberta.tentativa?.estornoProviderRef,null);
    assert.equal(aberta.pagamento.status,"APROVADO");
    assert.equal(await avaliar(),false);
    await verificarAcessos(false);
    pass(`${tipo}: tentativa unica concorrente e resultado persistido`);
    await assert.rejects(()=>executarCancelamentoIntegradoQa(pg.id,aprovador,confirmacao,cenario));
    assert.equal((await ler()).tentativa?.id,aberta.tentativa?.id);
    const parcial=await finalizarCancelamentoIntegradoQa(pg.id,aprovador,"PARCIAL");
    assert.equal(parcial.pagamentoAtualizado,false);
    assert.equal(parcial.postSimulados,0);
    assert.equal(parcial.getSimulados,2);
    assert.equal((await ler()).pagamento.status,"APROVADO");
    pass(`${tipo}: reenvio bloqueado e evidencia parcial nao finaliza`);
    await assert.rejects(()=>finalizarCancelamentoIntegradoQa(pg.id,aprovador,"REEMBOLSADO",true),/QA_CANCELAMENTO_FALHA_FORCADA/);
    assert.equal((await ler()).pagamento.beneficios[0].revogadoEm,null);
    assert.equal((await ler()).pagamento.status,"APROVADO");
    assert.equal((await ler()).status,"AGUARDANDO_ESTORNO");
    await verificarAcessos(false);
    pass(`${tipo}: rollback da finalizacao compartilhada`);
    const final=await finalizarCancelamentoIntegradoQa(pg.id,aprovador,"REEMBOLSADO");
    assert.equal(final.pagamentoAtualizado,true);
    assert.equal(final.postSimulados,0);
    assert.equal(final.getSimulados,2);
    const salvo=await ler();
    assert.equal(salvo.pagamento.status,"REEMBOLSADO");
    assert.equal(salvo.status,"ESTORNO_CONFIRMADO");
    assert.equal(salvo.tentativa?.status,"CONFIRMADA");
    assert.equal(salvo.tentativa?.ambiente,"QA");
    assert.equal(salvo.tentativa?.operacaoExternaExecutada,false);
    assert.equal(salvo.tentativa?.postAutorizacaoConsumidaEm,null);
    assert.equal(salvo.tentativa?.estornoProviderRef,null);
    assert.equal(salvo.pagamento.beneficios[0].motivoRevogacao,"CANCELAMENTO_RECURSO_QA_SIMULADO");
    await verificarAcessos(true);
    pass(`${tipo}: finalizacao compartilhada por GET sem operacao externa`);
    const repetida=await finalizarCancelamentoIntegradoQa(pg.id,aprovador,"REEMBOLSADO");
    assert.equal(repetida.idempotente,true);
    assert.equal(repetida.postSimulados,0);
    assert.equal(await avaliar(),true);
    assert.equal(await prisma.auditLog.count({where:{entidade:"Pagamento",entidadeId:pg.id,acao:"BILLING_CANCELAMENTO_REEMBOLSO_QA_INTEGRADO"}}),1);
    pass(`${tipo}: idempotencia e elegibilidade de arquivamento`);
  }
  console.log(`TOTAL APROVADO: ${total}`);
}
main().catch(e=>{console.error("[FAIL]",e);process.exitCode=1;}).finally(()=>prisma.$disconnect());
