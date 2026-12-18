import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { prisma } from "../prisma.js";
import { prepararCancelamentoEventoOuLiveTx } from "../services/eventoCancelamentoFinanceiroService.js";
import { solicitarAutorizacaoEstorno, aprovarAutorizacaoEstorno } from "../services/billingEstornoAdministrativoService.js";
import { executarCancelamentoIntegradoQa, finalizarCancelamentoIntegradoQa, executarCancelamentoRealControlado, finalizarCancelamentoRealConciliado } from "../services/billingCancelamentoRecursoExecucaoService.js";
import { consultarHistoricoFinanceiroRecurso } from "../services/eventoProtecaoFinanceiraService.js";
import { podeArquivarCancelamentoFinanceiroQaTx } from "../services/eventoArquivamentoFinanceiroQaService.js";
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
                testeCancelamentoGrupo2: true,
                testeExecutorIntegradoGrupo2: true,
                testeCancelamentoColetivoGrupo3: true,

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
    const args = {
      eventoId,
      aulaAoVivoId,
      canceladoPorUsuarioId:
        fixture.organizadorId,
    };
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
    await verificarReceitaCreator(false);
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
    await verificarReceitaCreator(false);
    pass(`${tipo}: tentativa unica concorrente e resultado persistido`);
    await assert.rejects(()=>executarCancelamentoIntegradoQa(pg.id,aprovador,confirmacao,cenario));
    assert.equal((await ler()).tentativa?.id,aberta.tentativa?.id);
    const parcial=await finalizarCancelamentoIntegradoQa(pg.id,aprovador,"PARCIAL");
    assert.equal(parcial.pagamentoAtualizado,false);
    assert.equal(parcial.postSimulados,0);
    assert.equal(parcial.getSimulados,2);
    assert.equal((await ler()).pagamento.status,"APROVADO");
    await verificarReceitaCreator(false);
    pass(`${tipo}: reenvio bloqueado e evidencia parcial nao finaliza`);
    await assert.rejects(()=>finalizarCancelamentoIntegradoQa(pg.id,aprovador,"REEMBOLSADO",true),/QA_CANCELAMENTO_FALHA_FORCADA/);
    assert.equal((await ler()).pagamento.beneficios[0].revogadoEm,null);
    assert.equal((await ler()).pagamento.status,"APROVADO");
    assert.equal((await ler()).status,"AGUARDANDO_ESTORNO");
    await verificarAcessos(false);
    await verificarReceitaCreator(false);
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
    await verificarReceitaCreator(true);
    pass(`${tipo}: finalizacao compartilhada por GET sem operacao externa`);
    const repetida=await finalizarCancelamentoIntegradoQa(pg.id,aprovador,"REEMBOLSADO");
    assert.equal(repetida.idempotente,true);
    assert.equal(repetida.postSimulados,0);
    assert.equal(await avaliar(),true);
    await assert.rejects(
      () =>
        prisma.$transaction(
          async tx => {
            if (eventoId) {
              await tx.$queryRaw`
                SELECT id
                FROM "Evento"
                WHERE id = ${eventoId}
                FOR UPDATE
              `;
            }

            if (aulaAoVivoId) {
              await tx.$queryRaw`
                SELECT id
                FROM "AulaAoVivo"
                WHERE id = ${aulaAoVivoId}
                FOR UPDATE
              `;
            }

            // Simula uma inconsistência financeira
            // exclusivamente dentro desta transação.
            await tx.creatorVenda.update({
              where: {
                id: fixture.vendaId,
              },

              data: {
                status: "CONFIRMADA",
              },
            });

            const historico =
              await consultarHistoricoFinanceiroRecurso(
                tx,
                args
              );

            const permitido =
              await podeArquivarCancelamentoFinanceiroQaTx(
                tx,
                args,
                historico
              );

            assert.equal(permitido, false);

            // Desfaz obrigatoriamente a alteração simulada.
            throw new Error(
              "QA_ROLLBACK_CREATOR_ARQUIVAMENTO"
            );
          },

          txOptions
        ),

      /^Error: QA_ROLLBACK_CREATOR_ARQUIVAMENTO$/
    );

    await verificarReceitaCreator(true);

    pass(
      `${tipo}: arquivamento bloqueado se a comissao continuar confirmada`
    );
    assert.equal(await prisma.auditLog.count({where:{entidade:"Pagamento",entidadeId:pg.id,acao:"BILLING_CANCELAMENTO_REEMBOLSO_QA_INTEGRADO"}}),1);
    await verificarReceitaCreator(true);
    pass(`${tipo}: idempotencia e elegibilidade de arquivamento`);
  }
  console.log(`TOTAL APROVADO: ${total}`);
}
main().catch(e=>{console.error("[FAIL]",e);process.exitCode=1;}).finally(()=>prisma.$disconnect());
