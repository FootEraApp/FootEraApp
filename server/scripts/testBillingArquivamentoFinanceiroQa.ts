import assert from "node:assert/strict";
import { prisma } from "../prisma.js";
import { consultarHistoricoFinanceiroRecurso } from "../services/eventoProtecaoFinanceiraService.js";
import { podeArquivarCancelamentoFinanceiroQaTx } from "../services/eventoArquivamentoFinanceiroQaService.js";

const ids = ["30dbd3be-8d43-48b1-ab18-28c7cf9a2c0e", "3ff0c533-bdab-4e63-9ac2-d399a4f557fe"];
let total = 0;
function pass(s:string) { total++; console.log(`[PASS] ${s}`); }
async function main() {
  const u = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(Boolean(process.env.MP_ACCESS_TOKEN), false);
  assert.equal(process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA, "true");
  assert.equal(process.env.BILLING_CUPOM_RESERVA_QA, "true");
  for (const k of ["ENABLE_BILLING_SCHEDULER","ENABLE_MP_CONCILIACAO_SCHEDULER","ENABLE_EVENT_REFUNDS_REAL","ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED","BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED"]) assert.equal(process.env[k],"false");
  assert.equal(u.protocol,"postgresql:"); assert.ok(["127.0.0.1","localhost"].includes(u.hostname));
  assert.equal(u.port,"5433"); assert.equal(u.pathname,"/footera_billing_qa");
  const db = await prisma.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  assert.equal(db[0]?.nome,"footera_billing_qa"); pass("Banco QA confirmado");
  for (const pagamentoId of ids) {
    const c = await prisma.billingCancelamentoRecurso.findUniqueOrThrow({where:{pagamentoId}});
    const args = {eventoId:c.eventoId,aulaAoVivoId:c.aulaAoVivoId};
    const tipo = c.eventoId ? "EVENTO" : "LIVE";
    const avaliar = () => prisma.$transaction(async tx => {
      const h = await consultarHistoricoFinanceiroRecurso(tx,args);
      return podeArquivarCancelamentoFinanceiroQaTx(tx,args,h);
    },{isolationLevel:"Serializable"});
    const elegivel = await avaliar();

    if (!elegivel) {
      const historico =
        await prisma.$transaction(
          tx =>
            consultarHistoricoFinanceiroRecurso(
              tx,
              args,
            )
        );

      console.error(
        "[QA][ARQUIVAMENTO] Elegibilidade recusada:",
        JSON.stringify(
          {
            tipo,
            pagamentoId,
            recurso: args,
            historico,
          },
          null,
          2,
        ),
      );
    }

    assert.equal(
      elegivel,
      true,
      `${tipo}: conteúdo financeiramente resolvido deveria ser elegível`
    );

    pass(
      `${tipo}: histórico resolvido elegível`
    );
    process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA="false";
    try { assert.equal(await avaliar(),false); } finally {process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA="true";}
    pass(`${tipo}: exceção desativada fora do modo QA`);
    await assert.rejects(()=>prisma.$transaction(async tx=>{
      await tx.billingCancelamentoRecurso.update({where:{id:c.id},data:{status:"AGUARDANDO_ESTORNO",resolvidoEm:null}});
      const h=await consultarHistoricoFinanceiroRecurso(tx,args);
      assert.equal(await podeArquivarCancelamentoFinanceiroQaTx(tx,args,h),false);
      throw new Error("QA_ROLLBACK");
    },{isolationLevel:"Serializable"}),/QA_ROLLBACK/);
    pass(`${tipo}: obrigação aberta bloqueada`);
    await assert.rejects(()=>prisma.$transaction(async tx=>{
      await tx.billingCancelamentoRecursoTentativa.update({where:{cancelamentoId:c.id},data:{status:"RESULTADO_DESCONHECIDO"}});
      const h=await consultarHistoricoFinanceiroRecurso(tx,args);
      assert.equal(await podeArquivarCancelamentoFinanceiroQaTx(tx,args,h),false);
      throw new Error("QA_ROLLBACK");
    },{isolationLevel:"Serializable"}),/QA_ROLLBACK/);
    pass(`${tipo}: tentativa inconclusiva bloqueada`);
    await assert.rejects(()=>prisma.$transaction(async tx=>{
      if(c.aulaAoVivoId) await tx.aulaAoVivoAcesso.update({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId:c.aulaAoVivoId,usuarioId:c.usuarioId}},data:{status:"ATIVO"}});
      else await tx.inscricaoEvento.update({where:{eventoId_usuarioId:{eventoId:c.eventoId!,usuarioId:c.usuarioId}},data:{status:"CONFIRMADA"}});
      const h=await consultarHistoricoFinanceiroRecurso(tx,args);
      assert.equal(await podeArquivarCancelamentoFinanceiroQaTx(tx,args,h),false);
      throw new Error("QA_ROLLBACK");
    },{isolationLevel:"Serializable"}),/QA_ROLLBACK/);
    pass(`${tipo}: acesso ativo bloqueado`);
    assert.equal(await avaliar(),true); pass(`${tipo}: estado financeiro preservado após testes`);
  }
  console.log(`TOTAL APROVADO: ${total}`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>prisma.$disconnect());
