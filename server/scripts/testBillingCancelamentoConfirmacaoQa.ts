import assert from "node:assert/strict";
import { prisma } from "../prisma.js";
import { finalizarCancelamentoRecursoQa } from "../services/billingCancelamentoRecursoFinalizacaoQaService.js";

const ids = [
  "30dbd3be-8d43-48b1-ab18-28c7cf9a2c0e",
  "3ff0c533-bdab-4e63-9ac2-d399a4f557fe",
];
let total = 0;
function pass(s: string) { total++; console.log(`[PASS] ${s}`); }

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV !== "test" || process.env.MP_ACCESS_TOKEN ||
      process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
      process.env.ENABLE_BILLING_SCHEDULER !== "false" ||
      process.env.ENABLE_MP_CONCILIACAO_SCHEDULER !== "false" ||
      process.env.ENABLE_EVENT_REFUNDS_REAL !== "false" ||
      process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED !== "false" ||
      process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !== "false" ||
      url.protocol !== "postgresql:" || !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.port !== "5433" || url.pathname !== "/footera_billing_qa") throw new Error("QA_AMBIENTE_INSEGURO");
  const banco = await prisma.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  assert.equal(banco[0]?.nome, "footera_billing_qa");
  pass("Banco QA confirmado");
  for (const [i, pagamentoId] of ids.entries()) {
    const c = await prisma.billingCancelamentoRecurso.findUniqueOrThrow({where:{pagamentoId},include:{tentativa:true,pagamento:true}});
    const t = c.tentativa;
    assert.ok(t); assert.equal(t.ambiente,"QA");
    const live = c.aulaAoVivoId !== null;
    const tipo = live ? "LIVE" : "EVENTO";
    const ler = () => prisma.billingCancelamentoRecurso.findUniqueOrThrow({where:{pagamentoId},include:{tentativa:true,pagamento:{include:{beneficios:true,autorizacaoEstorno:true}}}});
    const acesso = async () => live
      ? (await prisma.aulaAoVivoAcesso.findUniqueOrThrow({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId:c.aulaAoVivoId!,usuarioId:c.usuarioId}}})).status
      : (await prisma.inscricaoEvento.findUniqueOrThrow({where:{eventoId_usuarioId:{eventoId:c.eventoId!,usuarioId:c.usuarioId}}})).status;
    const estornosSimulados = [{id:String(9000000001+i),payment_id:t.providerRef,amount:c.valor.toNumber(),status:"approved"}];
    assert.equal(c.status,"AGUARDANDO_ESTORNO", "Este teste exige tentativa ainda não finalizada");
    assert.equal(t.status,"RESULTADO_DESCONHECIDO");
    for (const lista of [[], [{...estornosSimulados[0],amount:1}], [{...estornosSimulados[0],status:"pending"}], [{...estornosSimulados[0],payment_id:"0"}], [...estornosSimulados,...estornosSimulados]]) {
      await assert.rejects(()=>finalizarCancelamentoRecursoQa(pagamentoId,{estornosSimulados:lista}),/QA_CANCELAMENTO_EVIDENCIA_INSUFICIENTE/);
    }
    await assert.rejects(()=>finalizarCancelamentoRecursoQa(pagamentoId),/QA_CANCELAMENTO_EVIDENCIA_INSUFICIENTE/);
    pass(`${tipo}: evidências ausentes, parciais, pendentes, divergentes e duplicadas bloqueadas`);
    await assert.rejects(()=>finalizarCancelamentoRecursoQa(pagamentoId,{estornosSimulados,falharDepoisBeneficio:true}),/QA_CANCELAMENTO_FALHA_FORCADA/);
    const antes = await ler();
    assert.equal(antes.status,"AGUARDANDO_ESTORNO"); assert.equal(antes.tentativa?.status,"RESULTADO_DESCONHECIDO");
    assert.equal(antes.tentativa?.evidenciaConfirmadaEm,null); assert.equal(antes.pagamento.status,"APROVADO");
    assert.equal(antes.pagamento.beneficios[0].revogadoEm,null); assert.equal(await acesso(),live?"ATIVO":"CONFIRMADA");
    pass(`${tipo}: rollback integrado`);
    const resultado = await finalizarCancelamentoRecursoQa(pagamentoId,{estornosSimulados});
    assert.equal(resultado.idempotente,false);
    const depois = await ler();
    assert.equal(depois.status,"ESTORNO_CONFIRMADO"); assert.ok(depois.resolvidoEm);
    assert.equal(depois.tentativa?.status,"CONFIRMADA"); assert.ok(depois.tentativa?.evidenciaConfirmadaEm);
    assert.equal(depois.tentativa?.operacaoExternaExecutada,false); assert.equal(depois.tentativa?.postAutorizacaoConsumidaEm,null);
    assert.equal(depois.tentativa?.estornoProviderRef,null); assert.equal(depois.pagamento.status,"REEMBOLSADO");
    assert.ok(depois.pagamento.beneficios[0].revogadoEm); assert.equal(await acesso(),live?"REVOGADO":"CANCELADA");
    assert.equal(depois.pagamento.autorizacaoEstorno?.status,"CONSUMIDA");
    pass(`${tipo}: confirmação, pagamento, benefício e acesso em uma transação`);
    assert.equal((await finalizarCancelamentoRecursoQa(pagamentoId,{estornosSimulados})).idempotente,true);
    await assert.rejects(()=>finalizarCancelamentoRecursoQa(pagamentoId,{estornosSimulados:[{...estornosSimulados[0],id:"9000000099"}]}),/QA_CANCELAMENTO_EVIDENCIA_DIVERGENTE/);
    assert.equal(await prisma.auditLog.count({where:{entidade:"Pagamento",entidadeId:pagamentoId,acao:"BILLING_CANCELAMENTO_REEMBOLSO_QA"}}),1);
    pass(`${tipo}: repetição idempotente e evidência divergente bloqueada`);
  }
  console.log(`TOTAL APROVADO: ${total}`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>prisma.$disconnect());
