import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const url = new URL(process.env.DATABASE_URL ?? "");
assert.ok(["postgres:", "postgresql:"].includes(url.protocol));
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
assert.equal(url.port, "5433");
assert.equal(url.pathname, "/footera_billing_qa");
assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env.FOOTERA_QA_EVENTOS, "true");
assert.equal(process.env.BILLING_CANCELAMENTO_INSCRICAO_QA, "true");
assert.equal(process.env.MP_ACCESS_TOKEN ?? "", "");
for (const flag of [
  "ENABLE_BILLING_SCHEDULER", "ENABLE_MP_CONCILIACAO_SCHEDULER",
  "ENABLE_EVENT_REFUNDS_REAL", "ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED",
  "BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED", "BILLING_CANCELAMENTO_REAL_HABILITADO",
  "BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO", "IVS_OPERACOES_REAIS_HABILITADAS",
  "ENABLE_ACCOUNT_PURGE", "ENABLE_REPLAY_SCHEDULER",
  "ENABLE_LIVE_TRANSMISSAO_SCHEDULER", "ENABLE_LIVE_PLAYBACK_SCHEDULER",
  "ENABLE_LIVE_IVS_REVOGACAO_REAL", "ENABLE_LIVE_IVS_RECONCILIACAO_REAL",
  "ENABLE_IVS_PLAYBACK_REVOGACAO_REAL",
]) assert.equal(process.env[flag], "false", flag);

const rollback = new Error("ROLLBACK_QA_INTENCIONAL");
let total = 0;
function pass(nome: string) { total++; console.log("[PASS] " + nome); }

async function main() {
  const { prisma } = await import("../prisma.js");
  try {
    const { listarDestinatariosNotificacaoEventoTx, registrarNotificacoesConvocacaoResponsaveisTx } =
      await import("../services/eventoNotificacaoAlteracaoService.js");
    const { listarAtletasAutorizadosParaConvocacao } =
      await import("../services/responsavelPermissoes.service.js");
    const { solicitarCancelamentoInscricaoTx } =
      await import("../services/billingCancelamentoInscricaoService.js");
    const { finalizarCancelamentoInscricaoQaTx } =
      await import("../services/billingCancelamentoInscricaoFinalizacaoQaService.js");
    const {
      responderConviteLiveTx,
      obterMeuConviteLiveTx,
    } = await import(
      "../services/liveConvidadosService.js"
    );

    const {
      registrarNotificacoesAlteracaoTx,
    } = await import(
      "../services/eventoNotificacaoAlteracaoService.js"
    );

    try {
      await prisma.$transaction(async tx => {
        const db = await tx.$queryRaw<Array<{nome:string; esquema:string}>>`SELECT current_database() AS nome, current_schema() AS esquema`;
        assert.equal(db[0]?.nome, "footera_billing_qa");
        assert.equal(db[0]?.esquema, "public");
        const prefixo = "QA_LEMBRETES_" + randomUUID();
        const futuro = new Date(Date.now()+7*86400000);
        const passado = new Date(Date.now()-86400000);
        async function usuario(tipo: "Creator" | "Learning" | "Atleta" | "Responsavel", nome: string) {
          const chave = "qa_" + randomUUID().replace(/-/g,"");
          const u = await tx.usuario.create({data:{nomeDeUsuario:chave, email:chave+"@example.invalid",
            senhaHash:"QA_SEM_LOGIN", localLoginEnabled:false, nome, tipo, verified:true, status:"ATIVO"}});
          await tx.usuarioPapel.create({data:{usuarioId:u.id,papel:tipo,status:"ATIVO"}});
          return u.id;
        }
        const criador = await usuario("Creator","Criador QA");
        const comprador = await usuario("Learning","Comprador QA");
        const outro = await usuario("Learning","Outro comprador QA");
        const gratuito = await usuario("Learning","Inscrito gratuito QA");
        const expirado = await usuario("Learning","Expirado QA");
        const atletaU = await usuario("Atleta","Atleta QA");
        const responsavel = await usuario("Responsavel","Responsavel QA");
        const semAutorizacao = await usuario("Responsavel","Responsavel secundario QA");

        async function destinatarios(recurso:{aulaId?:string; eventoId?:string}) {
          const r = await listarDestinatariosNotificacaoEventoTx(tx,{...recurso,incluirOrganizadores:true});
          const ids = r.usuariosValidos.map(x=>x.id);
          assert.equal(ids.length,new Set(ids).size);
          return ids;
        }
        const live = await tx.aulaAoVivo.create({data:{titulo:prefixo,dataInicio:futuro,criadorUsuarioId:criador,acessoPago:true,precoAcesso:20,vagas:10}});
        async function compra(
          usuarioId: string,
          aulaId: string
        ) {
          const plano = "AULA_AO_VIVO:" + aulaId;

          const pg = await tx.pagamento.create({
            data: {
              usuarioId,
              plano,

              periodicidade: "Mensal",
              metodo: "PIX",
              status: "APROVADO",

              valor: 20,
              moeda: "BRL",
              provider: "MERCADOPAGO",

              providerRef: BigInt(
                "0x" +
                  randomUUID()
                    .replace(/-/g, "")
                    .slice(0, 15)
              ).toString(),

              pagoEm: new Date(),

              meta: {
                testeCancelamentoIndividualGrupo3: true,
                prefixo,
              },
            },
          });

          await tx.pagamentoBeneficio.create({
            data: {
              pagamentoId: pg.id,
              usuarioId,
              itemKey: plano,
              tipo: "AULA_AO_VIVO",
              recursoId: aulaId,
            },
          });

          return pg;
        }
        const pg = await compra(comprador,live.id);
        await compra(outro,live.id); // comprador sem linha de acesso
        await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId:live.id,usuarioId:comprador,status:"ATIVO",origem:"PAGAMENTO",valorPago:20}});
        let ids = await destinatarios({aulaId:live.id});
        assert.ok(ids.includes(comprador) && ids.includes(outro) && ids.includes(criador));
        assert.ok(!ids.includes(expirado));
        pass("Compradores ativos de live avulsa, inclusive sem linha de acesso, elegiveis ao lembrete");

        const livre = await tx.aulaAoVivo.create({data:{titulo:prefixo,dataInicio:futuro,criadorUsuarioId:criador}});
        const acesso = await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId:livre.id,usuarioId:gratuito,status:"ATIVO",origem:"GRATUITO"}});
        assert.ok((await destinatarios({aulaId:livre.id})).includes(gratuito));
        // Simula o estado gravado pelo controller de desinscricao.
        await tx.aulaAoVivoAcesso.update({where:{id:acesso.id},data:{status:"CANCELADO_INSCRICAO"}});
        assert.ok(!(await destinatarios({aulaId:livre.id})).includes(gratuito));
        pass("Live gratuita: inscricao cancelada deixa de ser elegivel");

        const pedido = await solicitarCancelamentoInscricaoTx(tx,{usuarioId:comprador,aulaAoVivoId:live.id,pagamentoId:pg.id});
        assert.equal(pedido.solicitacoes[0].status,"SOLICITADO");
        assert.equal((await tx.pagamento.findUniqueOrThrow({where:{id:pg.id}})).status,"APROVADO");
        assert.ok((await destinatarios({aulaId:live.id})).includes(comprador));
        pass("Cancelamento individual em analise preserva elegibilidade e pagamento aprovado");

        await finalizarCancelamentoInscricaoQaTx(tx,pedido.solicitacoes[0].id);
        assert.equal((await tx.pagamento.findUniqueOrThrow({where:{id:pg.id}})).status,"REEMBOLSADO");
        ids = await destinatarios({aulaId:live.id});
        assert.ok(!ids.includes(comprador) && ids.includes(outro));
        pass("Reembolso simulado confirmado retira comprador, preserva outro comprador");

        for (const avulsa of [false,true]) {
          const base = {titulo:prefixo,ativo:true,criadorUsuarioId:criador,tipo:"CURSO_FORMACAO" as const,estruturaTipo:"MODULO" as const};
          const m = avulsa ? await tx.metodologiaAvulsa.create({data:{...base,precoAssinaturaMensal:20}}) : await tx.metodologia.create({data:base});
          const vinculo = avulsa ? {metodologiaAvulsaId:m.id} : {metodologiaId:m.id};
          for (const [usuarioId, expiraEm] of [[outro,futuro],[expirado,passado]] as const) {
            await tx.metodologiaAssinante.create({data:{...vinculo,usuarioId,expiraEm,status:"ATIVA",origem:avulsa?"AVULSA":"LEARNING"}});
          }
          const aula = await tx.aulaAoVivo.create({data:{...vinculo,titulo:prefixo,dataInicio:futuro,criadorUsuarioId:criador}});
          ids = await destinatarios({aulaId:aula.id});
          assert.ok(ids.includes(outro) && !ids.includes(expirado));
        }
        pass("Metodologia Learning e avulsa: ativa incluida e expirada excluida");

        const atleta = await tx.atleta.create({data:{usuarioId:atletaU,idade:17,categoria:[]}});
        await tx.responsavelAtleta.create({data:{responsavelUsuarioId:responsavel,atletaId:atleta.id,principal:true,status:"ATIVO"}});
        await tx.responsavelAtleta.create({data:{responsavelUsuarioId:semAutorizacao,atletaId:atleta.id,principal:false,status:"ATIVO"}});
        const evento = await tx.evento.create({data:{titulo:prefixo,dataEvento:futuro,tipo:"EVENTO",requisitos:[],creatorUsuarioId:criador}});
        const turma = await tx.turma.create({data:{nome:prefixo}});
        const convocacao = await tx.eventoConvocado.create({data:{eventoId:evento.id,turmaId:turma.id,atletaId:atleta.id,tipo:"TITULAR",status:"PENDENTE"}});
        ids = await destinatarios({eventoId:evento.id});
        assert.ok(ids.includes(atletaU) && ids.includes(responsavel));
        assert.ok(!ids.includes(semAutorizacao));
        const args = {eventoId:evento.id,turmaId:turma.id,actorId:criador};
        const ns = await registrarNotificacoesConvocacaoResponsaveisTx(tx,args);
        assert.equal(ns.length,1);
        assert.equal((await tx.notificacao.findUniqueOrThrow({where:{id:ns[0]}})).usuarioId,responsavel);
        assert.deepEqual(await registrarNotificacoesConvocacaoResponsaveisTx(tx,args),[]);
        pass("Responsavel principal recebe aviso persistido e e elegivel ao lembrete; sem duplicidade");

        assert.ok((await listarAtletasAutorizadosParaConvocacao(responsavel,tx)).includes(atleta.id));
        assert.ok(!(await listarAtletasAutorizadosParaConvocacao(semAutorizacao,tx)).includes(atleta.id));
        pass("Regra de autorizacao permite principal e nega responsavel secundario");

        await tx.eventoConvocado.update({where:{id:convocacao.id},data:{status:"RECUSADO"}});
        ids = await destinatarios({eventoId:evento.id});
        assert.ok(!ids.includes(atletaU) && !ids.includes(responsavel));
        pass("Atleta que recusou convocacao e responsavel deixam de receber por esse vinculo");

        const convidadoQA =
          await usuario(
            "Learning",
            "Convidado QA"
          );

        const liveConvite =
          await tx.aulaAoVivo.create({
            data: {
              titulo: prefixo + "_CONVITE",

              dataInicio: futuro,

              criadorUsuarioId: criador,

              convidadoUsuarioId: convidadoQA,

              acessoPago: true,

              precoAcesso: 20,
            },
          });

        await tx.aulaAoVivoConvidado.create({
          data: {
            aulaAoVivoId: liveConvite.id,
            usuarioId: convidadoQA,
          },
        });

        // TESTE 1
        assert.equal(
          (
            await obterMeuConviteLiveTx(
              tx,
              liveConvite.id,
              convidadoQA
            )
          )?.status,
          "PENDENTE"
        );

        assert.ok(
          (
            await destinatarios({
              aulaId: liveConvite.id,
            })
          ).includes(convidadoQA)
        );

        pass(
          "Convite pendente permanece elegivel"
        );

        // TESTE 2
        await assert.rejects(
          () =>
            responderConviteLiveTx(
              tx,
              {
                aulaId: liveConvite.id,
                usuarioId: expirado,
                status: "RECUSADO",
              }
            ),

          /LIVE_CONVITE_NAO_ENCONTRADO/
        );

        pass(
          "Usuario nao responde convite de outra pessoa"
        );

        // TESTE 3
        await responderConviteLiveTx(
          tx,
          {
            aulaId: liveConvite.id,
            usuarioId: convidadoQA,
            status: "RECUSADO",
          }
        );

        assert.ok(
          !(
            await destinatarios({
              aulaId: liveConvite.id,
            })
          ).includes(convidadoQA)
        );

        pass(
          "Convidado recusado nao recebe lembrete pelo convite"
        );

        // TESTE 4
        const repetido =
          await responderConviteLiveTx(
            tx,
            {
              aulaId: liveConvite.id,
              usuarioId: convidadoQA,
              status: "RECUSADO",
            }
          );

        assert.equal(
          repetido.idempotente,
          true
        );

        pass(
          "Recusa repetida e idempotente"
        );

        // TESTE 5
        await tx.aulaAoVivoConvidado.deleteMany({
          where: {
            aulaAoVivoId: liveConvite.id,
          },
        });

        await tx.aulaAoVivoConvidado.create({
          data: {
            aulaAoVivoId: liveConvite.id,
            usuarioId: convidadoQA,
            descricao: "Convite editado",
          },
        });

        assert.equal(
          (
            await obterMeuConviteLiveTx(
              tx,
              liveConvite.id,
              convidadoQA
            )
          )?.status,
          "RECUSADO"
        );

        pass(
          "Edicao da lista de convidados preserva a recusa"
        );

        // TESTE 6
        const avisosConvite =
          await registrarNotificacoesAlteracaoTx(
            tx,
            {
              aulaId: liveConvite.id,
              actorId: criador,

              titulo: liveConvite.titulo,
              organizador: "Creator QA",

              anterior: {
                titulo: liveConvite.titulo,
              },

              atual: {
                titulo: liveConvite.titulo + " Editada",
              },
            }
          );

        const avisosRecusado =
          await tx.notificacao.count({
            where: {
              id: {
                in: avisosConvite,
              },

              usuarioId: convidadoQA,
            },
          });

        assert.equal(
          avisosRecusado,
          0
        );

        pass(
          "Convidado recusado nao recebe aviso de alteracao"
        );

        // TESTE 7
        await compra(
          convidadoQA,
          liveConvite.id
        );

        assert.ok(
          (
            await destinatarios({
              aulaId: liveConvite.id,
            })
          ).includes(convidadoQA)
        );

        pass(
          "Convidado recusado que comprou a live continua recebendo avisos pela compra"
        );

        // TESTE 8
        await responderConviteLiveTx(
          tx,
          {
            aulaId: liveConvite.id,
            usuarioId: convidadoQA,
            status: "ACEITO",
          }
        );

        assert.equal(
          (
            await obterMeuConviteLiveTx(
              tx,
              liveConvite.id,
              convidadoQA
            )
          )?.status,
          "ACEITO"
        );

        pass(
          "Convidado pode voltar atras e aceitar antes da live"
        );

        const creator = await tx.creator.create({data:{usuarioId:criador,tipo:"PESSOA_FISICA"}});
        const vendaLive = await tx.aulaAoVivo.create({data:{titulo:prefixo,dataInicio:futuro,criadorUsuarioId:criador,acessoPago:true,precoAcesso:20}});
        const vendaPg = await compra(comprador,vendaLive.id);
        await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId:vendaLive.id,usuarioId:comprador,status:"ATIVO",origem:"PAGAMENTO",valorPago:20}});
        const venda = await tx.creatorVenda.create({data:{creatorId:creator.id,compradorId:comprador,pagamentoId:vendaPg.id,valorBruto:20,valorFootera:3,valorCreator:17,status:"CONFIRMADA",provider:"MERCADOPAGO",providerRef:vendaPg.providerRef}});
        const p = await solicitarCancelamentoInscricaoTx(tx,{usuarioId:comprador,aulaAoVivoId:vendaLive.id,pagamentoId:vendaPg.id});
        assert.equal(p.solicitacoes[0].status,"REVISAO_MANUAL");
        await assert.rejects(()=>finalizarCancelamentoInscricaoQaTx(tx,p.solicitacoes[0].id),/QA_CANCELAMENTO_INDIVIDUAL_(ESTADO_INVALIDO|VENDA_CREATOR)/);
        assert.equal((await tx.creatorVenda.findUniqueOrThrow({where:{id:venda.id}})).status,"CONFIRMADA");
        assert.equal((await tx.pagamento.findUniqueOrThrow({where:{id:vendaPg.id}})).status,"APROVADO");
        pass("Protecao adicional: venda Creator exige revisao, sem alterar receita antes da confirmacao");
        throw rollback;
      },{maxWait:10000,timeout:60000});
      throw new Error("TRANSACAO_NAO_REVERTIDA");
    } catch (err) { if(err !== rollback) throw err; }
    console.log("TOTAL APROVADO: " + total);
    console.log(
      "[INFO] Respostas de convites cobertas por testes transacionais"
    );
    console.log(
      "[INFO] Vendas Creator legadas ou inconsistentes continuam exigindo revisao manual."
    );

    console.log(
      "[INFO] Reembolso individual com comissao Creator coberto pelo teste financeiro do Grupo 3."
    );

    console.log(
      "[INFO] Cancelamento coletivo com comissao coberto pelo teste financeiro transacional do Grupo 3."
    );

    console.log(
      "[INFO] Integracao do executor financeiro com comissao Creator coberta pelo teste integrado do Grupo 3."
    );

    console.log(
      "[PENDENTE] Homologacao do registro de vendas, cancelamento individual e confirmacao financeira pelo provedor real."
    );
    console.log("ROLLBACK QA OK - nenhum dado de teste persistido");
  } finally { await prisma.$disconnect(); }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
