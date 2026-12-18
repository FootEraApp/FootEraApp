import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { prisma } from "../prisma.js";
import { executarCancelamentoIntegradoQa, finalizarCancelamentoIntegradoQa } from "../services/billingCancelamentoRecursoExecucaoService.js";

let total = 0;
const pass = (s: string) => { total++; console.log(`[PASS] ${s}`); };
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV !== "test" || process.env.MP_ACCESS_TOKEN ||
      process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
      ["ENABLE_BILLING_SCHEDULER", "ENABLE_MP_CONCILIACAO_SCHEDULER", "ENABLE_EVENT_REFUNDS_REAL", "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED", "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED", "ENABLE_ACCOUNT_PURGE", "BILLING_CANCELAMENTO_REAL_HABILITADO", "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO"].some(k => process.env[k] !== "false") ||
      process.env.BILLING_CANCELAMENTO_COM_COMPRADORES_QA !== "true" ||
      url.protocol !== "postgresql:" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "5433" || url.pathname !== "/footera_billing_qa") throw new Error("QA_AMBIENTE_INSEGURO");
  const banco = await prisma.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  assert.equal(banco[0]?.nome, "footera_billing_qa");

  const token = (nome: string) => {
    const t = process.env[nome]?.trim();
    assert.ok(t, `TOKEN_AUSENTE: ${nome}`);
    return t;
  };
  const organizador = token("QA_G2_TOKEN_ORGANIZADOR");
  const comprador = token("QA_G2_TOKEN_COMPRADOR");
  const solicitante = token("QA_G2_TOKEN_SOLICITANTE");
  const aprovador = token("QA_G2_TOKEN_APROVADOR");
  async function api(method: string, path: string, jwt: string, status: number | number[], body?: unknown) {
    const res = await fetch(`http://127.0.0.1:3001${path}`, {
      method, redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await res.json();
    if (path === "/api/health") {
      console.log(
        "[QA HEALTH]",
        {
          url: res.url,
          status: res.status,
          ok: data?.ok,
          grupo2Qa: data?.grupo2Qa,
        }
      );
    }
    assert.ok((Array.isArray(status) ? status : [status]).includes(res.status),
      `${method} ${path}: HTTP ${res.status}; code=${data?.code ?? ""}; esperado=${status}`);
    return data;
  }
  const health = await api("GET", "/api/health", organizador, 200);
  assert.equal(health.grupo2Qa, true, "BACKEND_QA_NAO_CONFIRMADO");
  const ids = await Promise.all([organizador, comprador, solicitante, aprovador].map(t => api("GET", "/api/auth/me", t, 200)));
  const [org, buyer, req, apr] = ids.map(x => String(x.id));
  assert.ok(ids.every(x => typeof x.id === "string" && x.id.length === 36));
  assert.notEqual(
    org,
    buyer,
    "ORGANIZADOR_E_COMPRADOR_DEVEM_SER_DIFERENTES"
  );

  assert.notEqual(
    req,
    apr,
    "SOLICITANTE_E_APROVADOR_DEVEM_SER_ADMINS_DIFERENTES"
  );

  assert.notEqual(
    buyer,
    req,
    "COMPRADOR_NAO_PODE_SER_ADMIN_SOLICITANTE"
  );

  assert.notEqual(
    buyer,
    apr,
    "COMPRADOR_NAO_PODE_SER_ADMIN_APROVADOR"
  );

  assert.equal(
    process.env.BILLING_REFUND_REQUESTER_IDS,
    req,
    "TOKEN_SOLICITANTE_INCORRETO_UTILIZE_ADMIN"
  );

  assert.equal(
    process.env.BILLING_REFUND_APPROVER_IDS,
    apr,
    "TOKEN_APROVADOR_INCORRETO_UTILIZE_ADMIN_TESTE"
  );

  assert.equal(
    process.env.BILLING_REFUND_EXECUTOR_IDS,
    apr,
    "TOKEN_EXECUTOR_INCORRETO"
  );
  assert.equal(await prisma.administrador.count({where:{usuarioId:{in:[req,apr]}}}),2);
  pass("Banco, backend QA e identidades confirmados");
  const run = randomUUID();
  for (const tipo of ["EVENTO","LIVE","VINCULADA"] as const) {
    const data = new Date(Date.now()+7*86400000);
    const titulo = `QA-G2-PAGO-${run}-${tipo}`;
    const criado = tipo === "LIVE"
      ? await api("POST","/api/aulas-ao-vivo",organizador,201,{
        titulo,dataInicio:data.toISOString(),dataFim:new Date(+data+3600000).toISOString(),
        precoAcesso:25,acessoPago:true,vagas:20,gravacaoAtiva:false,chatAtivo:false})
      : await api("POST","/api/eventos/contexto",organizador,201,{
        titulo,tipo:tipo==="EVENTO"?"EVENTO":"AULA_AO_VIVO",status:"ABERTO",
        dataEvento:data.toISOString(),valorInscricao:25,vagas:20,requisitos:[],
        descricao:"Fixture exclusiva Grupo 2 QA",gravacaoAtiva:false,chatAtivo:false});
    const eventoId: string | null = tipo==="LIVE"?null:criado.id;
    const aulaAoVivoId: string | null = tipo==="LIVE"?criado.item.id:tipo==="VINCULADA"?criado.aulaAoVivoId:null;
    assert.ok(tipo==="LIVE"?aulaAoVivoId:eventoId);
    if(tipo==="VINCULADA") assert.ok(aulaAoVivoId);
    const recursoId = aulaAoVivoId ?? eventoId!;
    const plano = `${aulaAoVivoId?"AULA_AO_VIVO":"EVENTO"}:${recursoId}`;
    const cancel = eventoId?`/api/eventos/contexto/${eventoId}/cancelar`:`/api/aulas-ao-vivo/${aulaAoVivoId}/cancelar`;
    const archive = eventoId?`/api/eventos/contexto/${eventoId}/arquivar`:`/api/aulas-ao-vivo/${aulaAoVivoId}`;
    const archiveMethod = eventoId?"POST":"DELETE";
    const pg = await prisma.$transaction(async tx => {
      if(eventoId) {
        const e=await tx.evento.findUniqueOrThrow({where:{id:eventoId}});
        assert.equal(e.titulo,titulo); assert.equal(e.status,"ABERTO"); assert.equal(e.arquivadoEm,null);
        assert.equal(e.aulaAoVivoId,aulaAoVivoId); assert.equal(Number(e.valorInscricao),25);
      }
      if(aulaAoVivoId) {
        const a=await tx.aulaAoVivo.findUniqueOrThrow({where:{id:aulaAoVivoId}});
        assert.equal(a.status,"AGENDADA"); assert.equal(a.arquivadoEm,null);
        assert.equal(a.acessoPago,true); assert.equal(Number(a.precoAcesso),25);
      }
      assert.equal(await tx.pagamento.count({where:{plano}}),0);
      return tx.pagamento.create({data:{usuarioId:buyer,plano,periodicidade:"Mensal",metodo:"PIX",provider:"MERCADOPAGO",
        providerRef:String(randomInt(1000000000,9999999999)),status:"PENDENTE",valor:"25.00",moeda:"BRL",
        meta:{testeCancelamentoGrupo2:true,testeExecutorIntegradoGrupo2:true,testeApiPagoGrupo2:true,run}}});
    },{isolationLevel:"Serializable"});
    console.log(`${tipo}: run=${run} pagamento=${pg.id} evento=${eventoId} live=${aulaAoVivoId}`);
    await api("POST",cancel,organizador,409,{});
    assert.equal(await prisma.billingCancelamentoRecurso.count({where:{pagamentoId:pg.id}}),0);
    assert.equal((await prisma.pagamento.findUniqueOrThrow({where:{id:pg.id}})).status,"PENDENTE");
    pass(`${tipo}: pagamento pendente bloqueia cancelamento`);
    // Apenas a fixture nova: simula compra aprovada, sem provedor externo.
    await prisma.$transaction(async tx=>{
      const r=await tx.pagamento.updateMany({where:{id:pg.id,status:"PENDENTE"},data:{status:"APROVADO",pagoEm:new Date()}});
      assert.equal(r.count,1);
      await tx.pagamentoBeneficio.create({data:{pagamentoId:pg.id,usuarioId:buyer,itemKey:plano,tipo:aulaAoVivoId?"AULA_AO_VIVO":"EVENTO",recursoId}});
      if(eventoId) await tx.inscricaoEvento.create({data:{eventoId,usuarioId:buyer,status:"CONFIRMADA"}});
      if(aulaAoVivoId) await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId,usuarioId:buyer,status:"ATIVO",origem:"PAGAMENTO",valorPago:"25.00",pagoEm:new Date()}});
    },{isolationLevel:"Serializable"});
    await api(archiveMethod,archive,organizador,409);
    const cancelado=await api("POST",cancel,organizador,200,{});
    assert.equal(cancelado.financeiro.exigeEstorno,true);
    assert.equal(cancelado.financeiro.obrigacoesCriadas,1);
    assert.equal(cancelado.financeiro.estornoExecutado,false);
    const ler=()=>prisma.billingCancelamentoRecurso.findUniqueOrThrow({where:{pagamentoId:pg.id},include:{tentativa:true,pagamento:{include:{beneficios:true,autorizacaoEstorno:true}}}});
    assert.equal((await ler()).status,"PENDENTE_ANALISE");
    await api(archiveMethod,archive,organizador,409);
    pass(`${tipo}: cancelamento pago registra obrigacao e bloqueia arquivamento`);
    const base=`/api/admin/billing/estornos/${pg.id}`;
    const motivo={motivo:"Homologacao exclusiva de cancelamento pago Grupo 2 QA."};
    await api("POST",`${base}/solicitar`,comprador,403,motivo);
    assert.equal((await ler()).pagamento.autorizacaoEstorno,null);
    await api("POST",`${base}/solicitar`,solicitante,201,motivo);
    await api("POST",`${base}/aprovar`,solicitante,403,{});
    await api("POST",`${base}/aprovar`,aprovador,200,{});
    assert.equal((await ler()).pagamento.autorizacaoEstorno?.status,"APROVADA");
    pass(`${tipo}: permissao administrativa e aprovacao independente pela API`);
    // Não chama o endpoint de envio real; usa o mesmo executor homologado internamente.
    const confirmacao=`ESTORNAR:${pg.id}:25.00:${pg.providerRef}`;
    const exec=await executarCancelamentoIntegradoQa(pg.id,apr,confirmacao,"TIMEOUT");
    assert.equal(exec.postSimulados,1);
    assert.equal((await ler()).tentativa?.status,"RESULTADO_DESCONHECIDO");
    await api(archiveMethod,archive,organizador,409);
    const final=await finalizarCancelamentoIntegradoQa(pg.id,apr,"REEMBOLSADO");
    assert.equal(final.pagamentoAtualizado,true);
    assert.equal(final.postSimulados,0);
    const salvo=await ler();
    assert.equal(salvo.pagamento.status,"REEMBOLSADO");
    assert.equal(salvo.status,"ESTORNO_CONFIRMADO");
    assert.equal(salvo.tentativa?.status,"CONFIRMADA");
    assert.equal(salvo.tentativa?.operacaoExternaExecutada,false);
    assert.equal(salvo.tentativa?.postAutorizacaoConsumidaEm,null);
    assert.equal(salvo.tentativa?.estornoProviderRef,null);
    assert.ok(salvo.pagamento.beneficios[0].revogadoEm);
    if(eventoId) assert.equal((await prisma.inscricaoEvento.findUniqueOrThrow({where:{eventoId_usuarioId:{eventoId,usuarioId:buyer}}})).status,"CANCELADA");
    if(aulaAoVivoId) assert.equal((await prisma.aulaAoVivoAcesso.findUniqueOrThrow({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId,usuarioId:buyer}}})).status,"REVOGADO");
    pass(`${tipo}: devolucao simulada revoga beneficio e acessos`);
    await api(archiveMethod,archive,organizador,200);
    if(eventoId) {
      assert.ok((await prisma.evento.findUniqueOrThrow({where:{id:eventoId}})).arquivadoEm);
      await api("GET",`/api/eventos/${eventoId}`,comprador,404);
    }
    if(aulaAoVivoId) {
      assert.ok((await prisma.aulaAoVivo.findUniqueOrThrow({where:{id:aulaAoVivoId}})).arquivadoEm);
      await api("GET",`/api/aulas-ao-vivo/${aulaAoVivoId}`,organizador,404);
    }
    pass(`${tipo}: arquivamento financeiro efetivo pela API`);
  }
  console.log(`TOTAL APROVADO: ${total}`);
}
main().catch(e=>{console.error("[FAIL]",e instanceof Error?e.message:"ERRO_QA");process.exitCode=1;}).finally(()=>prisma.$disconnect());
