import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { prisma } from "../prisma.js";
import { solicitarCancelamentoInscricaoTx } from "../services/billingCancelamentoInscricaoService.js";
import { solicitarAutorizacaoEstorno, aprovarAutorizacaoEstorno } from "../services/billingEstornoAdministrativoService.js";
import { executarCancelamentoInscricaoIntegradoQa, conciliarCancelamentoInscricaoIntegradoQa, executarCancelamentoInscricaoReal, conciliarCancelamentoInscricaoReal } from "../services/billingCancelamentoInscricaoExecucaoService.js";
import {
  prepararComissaoRecursoQaTx,
  registrarComissaoRecursoQaTx,
} from "../services/billingCreatorVendaRecursoService.js";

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
  if (
    process.env.BILLING_CREATOR_RECURSO_QA !== "true" ||
    process.env.IVS_OPERACOES_REAIS_HABILITADAS !== "false"
  ) {
    throw new Error(
      "QA_CREATOR_AMBIENTE_INSEGURO"
    );
  }
  const banco = await prisma.$queryRaw<Array<{nome:string}>>`SELECT current_database() AS nome`;
  assert.equal(banco[0]?.nome, "footera_billing_qa");
  const admins = await prisma.administrador.findMany({where:{usuario:{deletedAt:null}},select:{usuarioId:true},orderBy:{usuarioId:"asc"},take:2});
  assert.equal(admins.length,2);
  const solicitante = admins[0].usuarioId, aprovador = admins[1].usuarioId;
  process.env.BILLING_REFUND_REQUESTER_IDS = solicitante;
  process.env.BILLING_REFUND_APPROVER_IDS = aprovador;
  process.env.BILLING_REFUND_EXECUTOR_IDS = aprovador;
  process.env.BILLING_REFUND_MAX_CENTAVOS = "10000";
  assert.equal(process.env.BILLING_CANCELAMENTO_INSCRICAO_QA,"true");
  for (const f of ["BILLING_CANCELAMENTO_INSCRICAO_EXECUCAO_REAL","BILLING_CANCELAMENTO_INSCRICAO_REGISTRO_REAL","BILLING_CREATOR_RECURSO_REAL"]) assert.equal(process.env[f],"false",f);
  pass("Banco QA e operadores confirmados");

  for (const tipo of ["EVENTO", "LIVE", "VINCULADA"] as const) {
    const chaveComprador = "qa_individual_" + randomUUID().replace(/-/g,"");
    const comprador = await prisma.usuario.create({data:{
      nome:"Comprador executor individual QA",nomeDeUsuario:chaveComprador,
      email:chaveComprador+"@example.invalid",senhaHash:"QA_SEM_LOGIN",localLoginEnabled:false,tipo:"Learning",verified:true,status:"ATIVO",
    }});
    const usuarioId = comprador.id;
    const live = tipo !== "EVENTO";
    const aulaAoVivoId = live ? randomUUID() : null;
    const eventoId = tipo !== "LIVE" ? randomUUID() : null;
    const recursoId = aulaAoVivoId ?? eventoId!;
    const plano = `${live ? "AULA_AO_VIVO" : "EVENTO"}:${recursoId}`;
    const data = new Date(Date.now()+7*86400000);
    const fixture =
      await prisma.$transaction(async tx => {
        const chave =
          `qa_creator_executor_${randomUUID().replace(/-/g, "")}`;

        const organizadorQa =
          await tx.usuario.create({
            data: {
              nome: "Creator Executor Grupo 3 QA",
              nomeDeUsuario: chave,
              email: `${chave}@example.invalid`,
              senhaHash: "QA_SEM_LOGIN",
              localLoginEnabled: false,
              tipo: "Creator",
              verified: true,
              status: "ATIVO",
            },
          });

        await tx.usuarioPapel.create({
          data: {
            usuarioId: organizadorQa.id,
            papel: "Creator",
            status: "ATIVO",
          },
        });

        const creatorQa =
          await tx.creator.create({
            data: {
              usuarioId: organizadorQa.id,
              tipo: "PESSOA_FISICA",
              ativo: true,
              comissaoFootera: 0.15,
            },
          });

        if (aulaAoVivoId) {
          await tx.aulaAoVivo.create({
            data: {
              id: aulaAoVivoId,
              titulo: `QA CREATOR EXECUTOR ${tipo}`,
              status: "AGENDADA",
              dataInicio: data,

              criadorUsuarioId:
                organizadorQa.id,

              contextoKind: "PERSONAL",
              contextoTipo: "Creator",

              acessoPago: true,
              precoAcesso: "25.00",
              vagas: 10,
            },
          });
        }

        if (eventoId) {
          await tx.evento.create({
            data: {
              id: eventoId,
              titulo: `QA CREATOR EXECUTOR ${tipo}`,
              tipo: live
                ? "AULA_AO_VIVO"
                : "EVENTO",

              status: "ABERTO",
              dataEvento: data,

              creatorUsuarioId:
                organizadorQa.id,

              creatorTipo: "Creator",

              valorInscricao: "25.00",
              vagas: 10,
              requisitos: [],
              aulaAoVivoId,
            },
          });

          await tx.inscricaoEvento.create({
            data: {
              eventoId,
              usuarioId,
              status: "CONFIRMADA",
            },
          });
        }

        if (aulaAoVivoId) {
          await tx.aulaAoVivoAcesso.create({
            data: {
              aulaAoVivoId,
              usuarioId,
              status: "ATIVO",
              origem: "PAGAMENTO",
              valorPago: "25.00",
              pagoEm: new Date(),
            },
          });
        }

        const comissao =
          await prepararComissaoRecursoQaTx(
            tx,
            plano,
            2500
          );

        assert.ok(
          comissao,
          "COMISSAO_CREATOR_AUSENTE"
        );

        assert.equal(
          comissao.creatorId,
          creatorQa.id
        );

        const p =
          await tx.pagamento.create({
            data: {
              usuarioId,
              plano,
              periodicidade: "Mensal",
              metodo: "PIX",
              provider: "MERCADOPAGO",

              providerRef:
                String(
                  randomInt(
                    1000000000,
                    9999999999
                  )
                ),

              status: "APROVADO",
              valor: "25.00",
              moeda: "BRL",
              pagoEm: new Date(),

              meta: {
                testeCancelamentoIndividualGrupo3: true,

                creatorVendaRecursoV1:
                  comissao,
              },
            },
          });

        await tx.pagamentoBeneficio.create({
          data: {
            pagamentoId: p.id,
            usuarioId,
            itemKey: plano,

            tipo: live
              ? "AULA_AO_VIVO"
              : "EVENTO",

            recursoId,
          },
        });

        const venda =
          await registrarComissaoRecursoQaTx(
            tx,
            p
          );

        assert.ok(venda);

        return {
          pg: p,
          creatorId: creatorQa.id,
          organizadorId: organizadorQa.id,
          vendaId: venda.id,
        };
      }, txOptions);

    const pg = fixture.pg;
    const args = {eventoId,aulaAoVivoId,usuarioId,pagamentoId:pg.id,ambiente:"QA" as const};
    const solicitacao = await prisma.$transaction(tx=>solicitarCancelamentoInscricaoTx(tx,args),txOptions);
    assert.equal(solicitacao.solicitacoes[0].status,"SOLICITADO");
    const id=solicitacao.solicitacoes[0].id;
    const ler=()=>prisma.billingCancelamentoInscricao.findUniqueOrThrow({where:{id},include:{tentativa:true,pagamento:{include:{beneficios:true,autorizacaoEstorno:true}}}});
    async function verificarAcessos(revogado: boolean) {
      if (eventoId) assert.equal((await prisma.inscricaoEvento.findUniqueOrThrow({where:{eventoId_usuarioId:{eventoId,usuarioId}}})).status,revogado?"CANCELADA":"CONFIRMADA");
      if (aulaAoVivoId) assert.equal((await prisma.aulaAoVivoAcesso.findUniqueOrThrow({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId,usuarioId}}})).status,revogado?"REVOGADO":"ATIVO");
    }
    async function verificarReceitaCreator(
      reembolsada: boolean,
    ) {
      const vendas =
        await prisma.creatorVenda.findMany({
          where: {
            pagamentoId: pg.id,
          },
        });

      assert.equal(vendas.length, 1);

      const venda = vendas[0];

      assert.equal(
        venda.id,
        fixture.vendaId
      );

      assert.equal(
        venda.creatorId,
        fixture.creatorId
      );

      assert.equal(
        venda.status,
        reembolsada
          ? "REEMBOLSADA"
          : "CONFIRMADA"
      );

      // Os dados financeiros originais
      // devem permanecer no histórico.
      assert.equal(
        Number(venda.valorBruto),
        25
      );

      assert.equal(
        Number(venda.valorFootera),
        3.75
      );

      assert.equal(
        Number(venda.valorCreator),
        21.25
      );

      const receita =
        await prisma.creatorVenda.aggregate({
          where: {
            creatorId: fixture.creatorId,
            status: "CONFIRMADA",
          },
          _sum: {
            valorBruto: true,
            valorFootera: true,
            valorCreator: true,
          },
          _count: {
            id: true,
          },
        });

      assert.equal(
        Number(receita._sum.valorBruto ?? 0),
        reembolsada ? 0 : 25
      );

      assert.equal(
        Number(receita._sum.valorFootera ?? 0),
        reembolsada ? 0 : 3.75
      );

      assert.equal(
        Number(receita._sum.valorCreator ?? 0),
        reembolsada ? 0 : 21.25
      );

      assert.equal(
        receita._count.id,
        reembolsada ? 0 : 1
      );
    }

    await verificarReceitaCreator(false);

    pass(
      `${tipo}: compra e comissao Creator registradas corretamente`
    );
    console.log(`${tipo}: pagamento=${pg.id}`);
    await solicitarAutorizacaoEstorno(pg.id,solicitante,"Teste QA integrado de cancelamento individual.");
    await assert.rejects(()=>aprovarAutorizacaoEstorno(pg.id,solicitante));
    await aprovarAutorizacaoEstorno(pg.id,aprovador);
    const repeticaoSolicitacao=await prisma.$transaction(tx=>solicitarCancelamentoInscricaoTx(tx,args),txOptions);
    assert.equal(repeticaoSolicitacao.solicitacoes[0].id,id);
    assert.equal(repeticaoSolicitacao.solicitacoes[0].criadaAgora,false);
    const confirmacao = `ESTORNAR:${pg.id}:25.00:${pg.providerRef}`;
    await assert.rejects(()=>executarCancelamentoInscricaoReal(pg.id,aprovador,confirmacao));
    await assert.rejects(()=>conciliarCancelamentoInscricaoReal(pg.id,aprovador));
    await assert.rejects(()=>executarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,"INCORRETA","TIMEOUT"),/BILLING_CONFIRMACAO_EXPLICITA_INVALIDA/);
    assert.equal((await ler()).tentativa,null);
    await verificarReceitaCreator(false);
    pass(`${tipo}: dupla aprovacao, ambiente real e confirmacao incorreta bloqueados`);
    const cenario = tipo === "LIVE" ? "APROVADO" : "TIMEOUT";
    const concorrentes=await Promise.allSettled([
      executarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,confirmacao,cenario),
      executarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,confirmacao,cenario),
    ]);
    const vencedores=concorrentes.filter(r=>r.status==="fulfilled");
    assert.equal(vencedores.length,1,JSON.stringify(concorrentes));
    const vencedor=vencedores[0];
    if (vencedor.status!=="fulfilled") throw new Error("QA_EXECUCAO_AUSENTE");
    assert.equal(vencedor.value.contagemQa?.post,1);
    assert.equal(vencedor.value.contagemQa?.get,2);
    const aberta=await ler();
    assert.equal(aberta.status,"AGUARDANDO_CONCILIACAO");
    assert.equal(aberta.tentativa?.status,cenario==="TIMEOUT"?"RESULTADO_DESCONHECIDO":"CONFIRMACAO_EXTERNA_PENDENTE");
    assert.equal(aberta.pagamento.autorizacaoEstorno?.status,"CONSUMIDA");
    assert.equal(aberta.tentativa?.operacaoExternaExecutada,false);
    assert.equal(aberta.tentativa?.postAutorizacaoConsumidaEm,null);
    assert.equal(aberta.tentativa?.estornoProviderRef,null);
    assert.equal(aberta.pagamento.status,"APROVADO");
    await verificarAcessos(false);
    await verificarReceitaCreator(false);
    pass(`${tipo}: tentativa unica, pagamento e direitos preservados`);
    await assert.rejects(()=>executarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,confirmacao,cenario));
    assert.equal((await ler()).tentativa?.id,aberta.tentativa?.id);
    const parcial=await conciliarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,"PARCIAL");
    assert.equal(parcial.pagamentoAtualizado,false);
    assert.equal(parcial.contagemQa?.post,0);
    assert.equal(parcial.contagemQa?.get,2);
    assert.equal((await ler()).pagamento.status,"APROVADO");
    await verificarAcessos(false);
    await verificarReceitaCreator(false);
    pass(`${tipo}: reenvio bloqueado e evidencia parcial nao finaliza`);
    await assert.rejects(()=>conciliarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,"REEMBOLSADO",true),/QA_CANCELAMENTO_INDIVIDUAL_FALHA_FORCADA/);
    assert.equal((await ler()).pagamento.beneficios[0].revogadoEm,null);
    assert.equal((await ler()).pagamento.status,"APROVADO");
    assert.equal((await ler()).status,"AGUARDANDO_CONCILIACAO");
    await verificarAcessos(false);
    await verificarReceitaCreator(false);
    pass(`${tipo}: rollback financeiro preserva receita`);
    const final=await conciliarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,"REEMBOLSADO");
    assert.equal(final.pagamentoAtualizado,true);
    assert.equal(final.contagemQa?.post,0);
    assert.equal(final.contagemQa?.get,2);
    const salvo=await ler();
    assert.equal(salvo.pagamento.status,"REEMBOLSADO");
    assert.equal(salvo.status,"CONCLUIDO");
    assert.equal(salvo.tentativa?.status,"CONFIRMADA");
    assert.equal(salvo.tentativa?.ambiente,"QA");
    assert.equal(salvo.tentativa?.operacaoExternaExecutada,false);
    assert.equal(salvo.tentativa?.postAutorizacaoConsumidaEm,null);
    assert.equal(salvo.tentativa?.estornoProviderRef,null);
    assert.equal(salvo.pagamento.beneficios[0].motivoRevogacao,"CANCELAMENTO_INDIVIDUAL_QA");
    await verificarAcessos(true);
    await verificarReceitaCreator(true);
    if (eventoId) assert.equal((await prisma.evento.findUniqueOrThrow({where:{id:eventoId}})).status,"ABERTO");
    if (aulaAoVivoId) assert.equal((await prisma.aulaAoVivo.findUniqueOrThrow({where:{id:aulaAoVivoId}})).status,"AGENDADA");
    pass(`${tipo}: finalizacao individual por GET simulado, recurso preservado`);
    const repetida=await conciliarCancelamentoInscricaoIntegradoQa(pg.id,aprovador,"REEMBOLSADO");
    assert.equal(repetida.idempotente,true);
    assert.equal(repetida.pagamentoAtualizado,false);
    await verificarReceitaCreator(true);
    pass(`${tipo}: finalizacao idempotente`);
  }
  console.log("TOTAL APROVADO:",total);
  console.log("QA: registros artificiais persistidos exclusivamente no banco QA.");
}
main().catch(erro=>{console.error("[FAIL]",erro);process.exitCode=1;}).finally(()=>prisma.$disconnect());
