import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  finalizarCancelamentoInscricaoQaTx,
} from "../services/billingCancelamentoInscricaoFinalizacaoQaService.js";
import {
  prepararComissaoRecursoQaTx,
  registrarComissaoRecursoQaTx,
  prepararComissaoRecursoTx,
  registrarComissaoRecursoTx,
} from "../services/billingCreatorVendaRecursoService.js";
import {
  buscarVendaCreatorInscricaoQaTx,
  buscarVendaCreatorCancelamentoColetivoTx,
} from "../services/billingCancelamentoInscricaoCreatorQaService.js";
import {
  prepararCancelamentoEventoOuLiveTx,
} from "../services/eventoCancelamentoFinanceiroService.js";
import {
  finalizarCancelamentoRecursoQaTx,
} from "../services/billingCancelamentoRecursoFinalizacaoQaService.js";
import {
  obterBaseCancelamentoEstornoTx,
} from "../services/billingCancelamentoRecursoElegibilidadeService.js";
import {
  CreatorMonetizacaoError,
  exigirCreatorParaConteudoPagoTx,
} from "../services/creatorMonetizacaoService.js";
import {
  exigirAusenciaVendaCreatorCompensacaoTx,
} from "../services/billingCancelamentoInscricaoProtecaoService.js";

// Nenhuma chamada ao Mercado Pago, AWS ou distribuicao de push.
const url = new URL(process.env.DATABASE_URL ?? '');
assert.equal(url.protocol, 'postgresql:');
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
assert.equal(url.port, '5433');
assert.equal(url.pathname, '/footera_billing_qa');
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.BILLING_CANCELAMENTO_INSCRICAO_QA, 'true');
assert.equal(
  process.env.BILLING_CREATOR_RECURSO_QA,
  "true",
);
assert.ok(!process.env.MP_ACCESS_TOKEN);
for (const flag of ['ENABLE_BILLING_SCHEDULER', 'ENABLE_MP_CONCILIACAO_SCHEDULER', 'ENABLE_EVENT_REFUNDS_REAL', 'ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED', 'BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED', 'BILLING_CANCELAMENTO_REAL_HABILITADO', 'BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO', 'IVS_OPERACOES_REAIS_HABILITADAS', 'ENABLE_ACCOUNT_PURGE']) assert.equal(process.env[flag], 'false', flag);

const ROLLBACK = new Error('QA_ROLLBACK_INTENCIONAL');
let total = 0;
function pass(nome: string) { console.log(`[PASS] ${nome}`); total++; }

async function main() {
  const { prisma } = await import('../prisma.js');
  try {
    const { registrarNotificacoesAlteracaoTx } = await import('../services/eventoNotificacaoAlteracaoService.js');
    const { solicitarCancelamentoInscricaoTx } = await import('../services/billingCancelamentoInscricaoService.js');
    const { buscarCancelamentoIndividualAtivoTx, exigirAusenciaCancelamentoIndividualTx } = await import('../services/billingCancelamentoInscricaoProtecaoService.js');
    try {
      await prisma.$transaction(async tx => {
        const banco = await tx.$queryRaw<Array<{ nome: string; esquema: string }>>`SELECT current_database() AS nome, current_schema() AS esquema`;
        assert.equal(banco[0]?.nome, 'footera_billing_qa');
        assert.equal(banco[0]?.esquema, 'public');
        const usuarios = await tx.usuario.findMany({where:{status:'ATIVO', verified:true, deletedAt:null, blockedAt:null},select:{id:true},orderBy:{id:'asc'},take:5});
        assert.equal(usuarios.length,5,'QA precisa de cinco usuarios ativos e verificados');
        const [, comprador, outro, expirado, visitante] =
          usuarios.map(u => u.id);

        const chaveCreator =
          "qa_creator_" +
          randomUUID().replace(/-/g, "");

        const usuarioCreator =
          await tx.usuario.create({
            data: {
              nomeDeUsuario: chaveCreator,
              email:
                chaveCreator + "@example.invalid",
              senhaHash: "QA_SEM_LOGIN",
              localLoginEnabled: false,
              nome: "Creator Comissão QA",
              tipo: "Creator",
              verified: true,
              status: "ATIVO",
            },
          });

        const criador = usuarioCreator.id;

        await tx.usuarioPapel.create({
          data: {
            usuarioId: criador,
            papel: "Creator",
            status: "ATIVO",
          },
        });

        const creatorQa =
          await tx.creator.create({
            data: {
              usuarioId: criador,
              tipo: "PESSOA_FISICA",
              ativo: true,
              comissaoFootera: 0.15,
            },
          });
        const titularCreatorQa = {
          kind: "PERSONAL" as const,
          usuarioId: criador,
        };

        const creatorMonetizacao =
          await exigirCreatorParaConteudoPagoTx(
            tx,
            titularCreatorQa,
            20,
          );

        assert.equal(
          creatorMonetizacao?.id,
          creatorQa.id,
        );

        pass(
          "Creator ativo permite monetizacao"
        );

        await tx.creator.update({
          where: {
            id: creatorQa.id,
          },
          data: {
            ativo: false,
          },
        });

        try {
          await assert.rejects(
            () =>
              exigirCreatorParaConteudoPagoTx(
                tx,
                titularCreatorQa,
                20,
              ),

            CreatorMonetizacaoError,
          );

          pass(
            "Creator inativo bloqueia monetizacao"
          );

          assert.equal(
            await exigirCreatorParaConteudoPagoTx(
              tx,
              titularCreatorQa,
              0,
            ),
            null,
          );

          pass(
            "Creator inativo pode criar conteudo gratuito"
          );
        } finally {
          await tx.creator.update({
            where: {
              id: creatorQa.id,
            },
            data: {
              ativo: true,
            },
          });
        }

        await assert.rejects(
          () =>
            exigirCreatorParaConteudoPagoTx(
              tx,
              {
                kind: "PERSONAL",
                usuarioId: randomUUID(),
              },
              20,
            ),

          CreatorMonetizacaoError,
        );

        pass(
          "Usuario sem Creator nao pode monetizar"
        );

        assert.equal(
          await exigirCreatorParaConteudoPagoTx(
            tx,
            {
              kind: "PERSONAL",
              usuarioId: randomUUID(),
            },
            0,
          ),
          null,
        );

        pass(
          "Usuario sem Creator pode criar conteudo gratuito"
        );

        await assert.rejects(
          () =>
            exigirCreatorParaConteudoPagoTx(
              tx,
              {
                kind: "ORGANIZATION",
                organizacaoId: null,
              },
              20,
            ),

          CreatorMonetizacaoError,
        );

        pass(
          "Organizacao sem Creator nao utiliza Creator pessoal"
        );
        const organizacaoQa =
          await tx.organizacao.create({
            data: {
              nome: `Organizacao QA ${randomUUID()}`,
              tipo: "CLUBE",
              ativo: true,
            },
          });

        await tx.membroOrganizacao.create({
          data: {
            organizacaoId: organizacaoQa.id,
            usuarioId: criador,
            funcao: "PROPRIETARIO",
            ativo: true,
          },
        });

        const titularInstitucionalQa = {
          kind: "ORGANIZATION" as const,
          organizacaoId: organizacaoQa.id,
        };

        // O proprietário possui Creator pessoal,
        // mas a organização ainda não possui o seu.
        await assert.rejects(
          () =>
            exigirCreatorParaConteudoPagoTx(
              tx,
              titularInstitucionalQa,
              20,
            ),

          CreatorMonetizacaoError,
        );

        pass(
          "Organizacao sem Creator institucional nao utiliza comissao pessoal do proprietario"
        );

        const creatorInstitucionalQa =
          await tx.creator.create({
            data: {
              organizacaoId: organizacaoQa.id,
              tipo: "INSTITUCIONAL",
              ativo: true,
              comissaoFootera: 0.20,
            },
          });

        const monetizacaoInstitucional =
          await exigirCreatorParaConteudoPagoTx(
            tx,
            titularInstitucionalQa,
            20,
          );

        assert.equal(
          monetizacaoInstitucional?.id,
          creatorInstitucionalQa.id
        );

        assert.notEqual(
          monetizacaoInstitucional?.id,
          creatorQa.id
        );

        pass(
          "Creator institucional ativo permite monetizar pela organizacao correta"
        );

        await tx.creator.update({
          where: {
            id: creatorInstitucionalQa.id,
          },
          data: {
            ativo: false,
          },
        });

        await assert.rejects(
          () =>
            exigirCreatorParaConteudoPagoTx(
              tx,
              titularInstitucionalQa,
              20,
            ),

          CreatorMonetizacaoError,
        );

        pass(
          "Creator institucional inativo bloqueia monetizacao"
        );

        assert.equal(
          await exigirCreatorParaConteudoPagoTx(
            tx,
            titularInstitucionalQa,
            0,
          ),
          null,
        );

        pass(
          "Organizacao com Creator inativo continua podendo criar gratuitamente"
        );

        const prefixo = `QA_GRUPO3_${randomUUID()}`;
        const futuro = new Date(Date.now()+86400000*7);
        const passado = new Date(Date.now()-86400000);
        const evento = await tx.evento.create({data:{titulo:prefixo, tipo:'EVENTO', dataEvento:futuro, vagas:10, valorInscricao:20, requisitos:[], creatorUsuarioId:criador}});
        const live = await tx.aulaAoVivo.create({data:{titulo:prefixo,contextoKind: "PERSONAL", contextoTipo: "Creator", dataInicio:futuro, criadorUsuarioId:criador, acessoPago:true, precoAcesso:20,vagas:10}});
        async function compra(usuarioId:string,tipo:'EVENTO'|'AULA_AO_VIVO',recursoId:string,revogado=false) {
          const plano=`${tipo}:${recursoId}`;
          const pg=await tx.pagamento.create({data:{usuarioId,plano,periodicidade:'Mensal',metodo:'PIX',status:'APROVADO',valor:20,moeda:'BRL',provider:'MERCADOPAGO',providerRef: BigInt('0x'+randomUUID().replace(/-/g,'').slice(0,15)).toString(),pagoEm:new Date(),meta:{testeCancelamentoIndividualGrupo3:true, prefixo}}});
          const beneficio=await tx.pagamentoBeneficio.create({data:{pagamentoId:pg.id,usuarioId,itemKey:plano,tipo,recursoId,revogadoEm:revogado?new Date():null}});
          return {pg,beneficio};
        }
        const ep = await compra(
          comprador,
          "EVENTO",
          evento.id
        );

        const epOutro = await compra(
          outro,
          "EVENTO",
          evento.id
        );

        await compra(
          expirado,
          "EVENTO",
          evento.id,
          true
        );

        const lp = await compra(
          comprador,
          "AULA_AO_VIVO",
          live.id
        );

        const lpOutro = await compra(
          outro,
          "AULA_AO_VIVO",
          live.id
        );

        const vendasQa = [];

        const comprasQa = [
          ep,
          epOutro,
          lp,
          lpOutro,
        ];

        const pagamentosComComissao = [];

        for (const item of comprasQa) {
          const comissao =
            await prepararComissaoRecursoQaTx(
              tx,
              item.pg.plano,
              item.pg.valor.mul(100).toNumber()
            );

          assert.ok(comissao);

          const comissaoCompartilhada =
            await prepararComissaoRecursoTx(
              tx,
              item.pg.plano,
              item.pg.valor.mul(100).toNumber()
            );

          assert.deepEqual(
            comissaoCompartilhada,
            comissao
          );

          assert.equal(
            comissao.creatorId,
            creatorQa.id
          );

          assert.equal(
            comissao.percentualFootera,
            "0.1500"
          );

          const pagamento =
            await tx.pagamento.update({
              where: {
                id: item.pg.id,
              },

              data: {
                meta: {
                  testeCancelamentoIndividualGrupo3: true,

                  prefixo,

                  creatorVendaRecursoV1: comissao,
                },
              },
            });

          pagamentosComComissao.push(pagamento);
        }

        const pagamentoSemVendaQa =
          pagamentosComComissao[0];

        assert.ok(pagamentoSemVendaQa);

        assert.equal(
          await tx.creatorVenda.count({
            where: {
              pagamentoId: pagamentoSemVendaQa.id,
            },
          }),
          0
        );

        assert.equal(
          await buscarVendaCreatorInscricaoQaTx(
            tx,
            pagamentoSemVendaQa
          ),
          undefined
        );

        pass(
          "Creator: pagamento com comissao e venda ausente exige revisao manual"
        );

        assert.equal(
          await buscarVendaCreatorCancelamentoColetivoTx(
            tx,
            pagamentoSemVendaQa,
            "CONFIRMADA",
            "REAL"
          ),
          undefined
        );

        pass(
          "Creator: validacao financeira real bloqueada no banco QA"
        );

        // Simula uma mudança de comissão depois
        // que as compras já foram preparadas.
        await tx.creator.update({
          where: {
            id: creatorQa.id,
          },

          data: {
            comissaoFootera: 0.25,
          },
        });

        for (
          const pagamento of pagamentosComComissao
        ) {
          const venda =
            await registrarComissaoRecursoQaTx(
              tx,
              pagamento
            );

          assert.ok(venda);

          assert.equal(
            Number(venda.percentualFootera),
            0.15
          );

          assert.equal(
            Number(venda.valorFootera),
            3
          );

          assert.equal(
            Number(venda.valorCreator),
            17
          );

          const repetida =
            await registrarComissaoRecursoQaTx(
              tx,
              pagamento
            );

          assert.equal(
            repetida?.id,
            venda.id
          );

          vendasQa.push(venda);
        }

        await assert.rejects(
          () =>
            exigirAusenciaVendaCreatorCompensacaoTx(
              tx,
              ep.pg.id
            ),

          /BILLING_COMPENSACAO_CREATOR_VENDA_REQUER_ANALISE/
        );

        pass(
          "Creator: compensacao incompativel bloqueada antes do estorno"
        );

        await tx.creator.update({
          where: {
            id: creatorQa.id,
          },

          data: {
            comissaoFootera: 0.15,
          },
        });

        pass(
          "Creator: comissao preservada desde a compra e registro idempotente"
        );

        const pagamentoOriginalQa =
          pagamentosComComissao[0];

        assert.ok(pagamentoOriginalQa);

        const metaOriginalQa =
          pagamentoOriginalQa.meta;

        assert.ok(
          metaOriginalQa &&
          typeof metaOriginalQa === "object" &&
          !Array.isArray(metaOriginalQa)
        );

        const snapshotOriginalQa =
          metaOriginalQa.creatorVendaRecursoV1;

        assert.ok(
          snapshotOriginalQa &&
          typeof snapshotOriginalQa === "object" &&
          !Array.isArray(snapshotOriginalQa)
        );

        const pagamentoDivergenteQa = {
          ...pagamentoOriginalQa,

          meta: {
            ...metaOriginalQa,

            creatorVendaRecursoV1: {
              ...snapshotOriginalQa,

              percentualFootera: "0.2500",
            },
          },
        };

        assert.equal(
          await buscarVendaCreatorInscricaoQaTx(
            tx,
            pagamentoDivergenteQa
          ),
          undefined
        );

        assert.ok(
          await buscarVendaCreatorInscricaoQaTx(
            tx,
            pagamentoOriginalQa
          )
        );

        pass(
          "Creator: snapshot de comissao divergente exige revisao manual"
        );

        async function verificarReceitaQa(
          bruto: number,
          footera: number,
          creator: number,
          quantidade: number,
        ) {
          const resumo =
            await tx.creatorVenda.aggregate({
              where: {
                creatorId: creatorQa.id,
                status: "CONFIRMADA",
              },
              _sum: {
                valorBruto: true,
                valorFootera: true,
                valorCreator: true,
              },
              _count: {
                _all: true,
              },
            });

          assert.equal(
            Number(resumo._sum.valorBruto ?? 0),
            bruto
          );

          assert.equal(
            Number(resumo._sum.valorFootera ?? 0),
            footera
          );

          assert.equal(
            Number(resumo._sum.valorCreator ?? 0),
            creator
          );

          assert.equal(
            resumo._count._all,
            quantidade
          );
        }

        await verificarReceitaQa(
          80,
          12,
          68,
          4
        );

        pass(
          "Creator: quatro vendas confirmadas e comissoes consistentes"
        );
        async function editar(recurso:{eventoId?:string;aulaId?:string},esperados:string[]) {
          const ids=await registrarNotificacoesAlteracaoTx(tx,{...recurso,actorId:criador,titulo:prefixo,organizador:'Organizador QA',anterior:{titulo:prefixo,vagas:10},atual:{titulo:prefixo+' editado',vagas:12}});
          const ns=await tx.notificacao.findMany({where:{id:{in:ids}},select:{usuarioId:true,mensagem:true}});
          assert.equal(ids.length,esperados.length);
          assert.deepEqual(ns.map(n=>n.usuarioId).sort(),[...esperados].sort());
          assert.ok(ns.every(n=>n.mensagem.includes('12')));
        }
        await editar({eventoId:evento.id},[comprador,outro]); pass('Evento pago: compradores ativos recebem; beneficio revogado e visitante nao');
        await editar({aulaId:live.id},[comprador,outro]); pass('Live paga: compradores recebem mesmo sem linha de acesso');
        await tx.inscricaoEvento.create({data:{eventoId:evento.id,usuarioId:comprador,status:'CONFIRMADA'}});
        await tx.inscricaoEvento.create({data:{eventoId:evento.id,usuarioId:outro,status:'CONFIRMADA'}});
        await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId:live.id,usuarioId:comprador,status:'ATIVO',origem:'PAGAMENTO',valorPago:20}});
        await tx.aulaAoVivoAcesso.create({data:{aulaAoVivoId:live.id,usuarioId:outro,status:'ATIVO',origem:'PAGAMENTO',valorPago:20}});
        await editar({eventoId:evento.id},[comprador,outro]); pass('Compra e inscricao: uma notificacao por pessoa');
        await editar({aulaId:live.id},[comprador,outro]); pass('Compra e acesso live: sem duplicidade');
        for(const avulsa of [false,true]) {
          const base={titulo:prefixo,ativo:true,criadorUsuarioId:criador,tipo:'CURSO_FORMACAO' as const,estruturaTipo:'MODULO' as const};
          const m=avulsa?await tx.metodologiaAvulsa.create({data:{...base,precoAssinaturaMensal:20}}):await tx.metodologia.create({data:base});
          const vinculo=avulsa?{metodologiaAvulsaId:m.id}:{metodologiaId:m.id};
          for(const [usuarioId,expiraEm,status] of [[comprador,futuro,'ATIVA'],[outro,null,'CONCLUIDA'],[expirado,passado,'ATIVA'],[visitante,null,'CANCELADA']] as const) {
            await tx.metodologiaAssinante.create({data:{...vinculo,usuarioId,expiraEm,status,origem:avulsa?'AVULSA':'LEARNING'}});
          }
          const aula=await tx.aulaAoVivo.create({data:{...vinculo,titulo:prefixo,dataInicio:futuro,criadorUsuarioId:criador}});
          await editar({aulaId:aula.id},[comprador,outro]); pass(`Metodologia ${avulsa?'avulsa':'Learning'}: ativa e concluida validas; expirada e cancelada excluidas`);
        }
        const p={usuarioId:comprador,eventoId:evento.id,pagamentoId:ep.pg.id};
        await assert.rejects(()=>solicitarCancelamentoInscricaoTx(tx,{...p,usuarioId:visitante}),/compra elegível/); pass('Nao solicita cancelamento de pagamento de outra pessoa');
        const r=await solicitarCancelamentoInscricaoTx(tx,p);
        assert.equal(r.solicitacoes.length,1); assert.equal(r.solicitacoes[0].status,'SOLICITADO'); assert.equal(r.estornoConfirmado,false); pass('Solicitacao individual evento pago registrada');
        const repetida=await solicitarCancelamentoInscricaoTx(tx,p);
        assert.equal(repetida.solicitacoes[0].id,r.solicitacoes[0].id); assert.equal(repetida.solicitacoes[0].criadaAgora,false); pass('Solicitacao repetida idempotente');
        const rl=await solicitarCancelamentoInscricaoTx(tx,{usuarioId:comprador,aulaAoVivoId:live.id,pagamentoId:lp.pg.id});
        assert.equal(rl.solicitacoes[0].status,'SOLICITADO'); pass('Solicitacao individual live paga registrada');
        assert.ok(await buscarCancelamentoIndividualAtivoTx(tx,ep.pg.id));
        await assert.rejects(()=>exigirAusenciaCancelamentoIndividualTx(tx,ep.pg.id),/solicitação individual/); pass('Protecao compartilhada bloqueia outro fluxo financeiro');
        assert.equal((await tx.pagamento.findUniqueOrThrow({where:{id:ep.pg.id}})).status,'APROVADO');
        assert.equal((await tx.inscricaoEvento.findUniqueOrThrow({where:{eventoId_usuarioId:{eventoId:evento.id,usuarioId:comprador}}})).status,'CONFIRMADA');
        assert.equal((await tx.aulaAoVivoAcesso.findUniqueOrThrow({where:{aulaAoVivoId_usuarioId:{aulaAoVivoId:live.id,usuarioId:comprador}}})).status,'ATIVO');
        pass('Solicitacao nao confirma estorno nem libera vaga prematuramente');
        await verificarReceitaQa(
          80,
          12,
          68,
          4
        );

        pass(
          "Creator: cancelamento em analise preserva receita"
        );
        await editar({eventoId:evento.id},[comprador,outro]); pass('Comprador em analise continua recebendo enquanto inscricao ativa');
        const solicitacaoEventoId =
          r.solicitacoes[0].id;

        const solicitacaoLiveId =
          rl.solicitacoes[0].id;

        for (const solicitacaoId of [
          solicitacaoEventoId,
          solicitacaoLiveId,
        ]) {
          const resultado =
            await finalizarCancelamentoInscricaoQaTx(
              tx,
              solicitacaoId,
              {
                somenteValidar: true,
              }
            );

          assert.equal(
            resultado.ok,
            true
          );

          assert.equal(
            resultado.estornoSimulado,
            false
          );

          const solicitacao =
            await tx.billingCancelamentoInscricao
              .findUniqueOrThrow({
                where: {
                  id: solicitacaoId,
                },

                include: {
                  pagamento: true,
                },
              });

          assert.equal(
            solicitacao.status,
            "SOLICITADO"
          );

          assert.equal(
            solicitacao.pagamento.status,
            "APROVADO"
          );

          assert.equal(
            solicitacao.pagamento.reembolsadoEm,
            null
          );
        }

        await verificarReceitaQa(
          80,
          12,
          68,
          4
        );

        pass(
          "Cancelamento individual: validacao previa preserva pagamento e receita"
        );

        await tx.$executeRawUnsafe(
          "SAVEPOINT qa_cancelamento_individual"
        );

        try {
          await assert.rejects(
            () =>
              finalizarCancelamentoInscricaoQaTx(
                tx,
                solicitacaoEventoId,
                {
                  falharDepoisBeneficio: true,
                }
              ),

            /QA_CANCELAMENTO_INDIVIDUAL_FALHA_FORCADA/
          );

        } finally {
          await tx.$executeRawUnsafe(
            "ROLLBACK TO SAVEPOINT qa_cancelamento_individual"
          );

          await tx.$executeRawUnsafe(
            "RELEASE SAVEPOINT qa_cancelamento_individual"
          );
        }

        assert.equal(
          (
            await tx.pagamento.findUniqueOrThrow({
              where: {
                id: ep.pg.id,
              },
            })
          ).status,

          "APROVADO"
        );

        assert.equal(
          (
            await tx.pagamentoBeneficio.findUniqueOrThrow({
              where: {
                id: ep.beneficio.id,
              },
            })
          ).revogadoEm,

          null
        );

        assert.equal(
          (
            await tx.inscricaoEvento.findUniqueOrThrow({
              where: {
                eventoId_usuarioId: {
                  eventoId: evento.id,
                  usuarioId: comprador,
                },
              },
            })
          ).status,

          "CONFIRMADA"
        );

        assert.equal(
          (
            await tx.billingCancelamentoInscricao.findUniqueOrThrow({
              where: {
                id: solicitacaoEventoId,
              },
            })
          ).status,

          "SOLICITADO"
        );

        pass("Falha durante finalizacao desfaz todas as alteracoes");

        await verificarReceitaQa(
          80,
          12,
          68,
          4
        );

        pass(
          "Creator: falha na finalizacao preserva receita e comissoes"
        );

        const finalEvento =
          await finalizarCancelamentoInscricaoQaTx(
            tx,
            solicitacaoEventoId
          );

        assert.equal(finalEvento.ok, true);
        assert.equal(finalEvento.idempotente, false);
        assert.equal(finalEvento.estornoSimulado, true);

        const vendaEventoDepois =
          await tx.creatorVenda.findMany({
            where: {
              pagamentoId: ep.pg.id,
            },

            select: {
              id: true,
              pagamentoId: true,
              status: true,
              valorBruto: true,
            },
          });

        assert.equal(
          vendaEventoDepois.length,
          1,

          "Deve existir exatamente uma venda para esse pagamento"
        );

        assert.equal(
          vendaEventoDepois[0].status,

          "REEMBOLSADA",

          "O finalizador nao atualizou a venda do Creator"
        );

        await verificarReceitaQa(
          60,
          9,
          51,
          3
        );

        pass(
          "Creator: estorno confirmado de evento reduz somente a receita correspondente"
        );

        pass("Finalizador individual: evento pago concluido");

        const sessaoPlayback =
          await tx.livePlaybackSessao.create({
            data: {
              aulaAoVivoId: live.id,

              usuarioId: comprador,

              tokenVersion: 0,

              channelArn:
                "arn:aws:ivs:us-east-1:000000000000:channel/QA",

              viewerId:
                `QA_${randomUUID()}`,

              versao: BigInt(1),

              status: "ATIVA",

              expiraEm: futuro,
            },
          });

        const sessaoOutroComprador =
          await tx.livePlaybackSessao.create({
            data: {
              aulaAoVivoId: live.id,

              usuarioId: outro,

              tokenVersion: 0,

              channelArn:
                "arn:aws:ivs:us-east-1:000000000000:channel/QA",

              viewerId:
                `QA_${randomUUID()}`,

              versao: BigInt(1),

              status: "ATIVA",

              expiraEm: futuro,
            },
          });

        const finalLive =
          await finalizarCancelamentoInscricaoQaTx(
            tx,
            solicitacaoLiveId
          );

        assert.equal(finalLive.ok, true);
        assert.equal(finalLive.idempotente, false);
        assert.equal(finalLive.estornoSimulado, true);

        await verificarReceitaQa(
          40,
          6,
          34,
          2
        );

        pass(
          "Creator: estorno confirmado de live reduz somente a receita correspondente"
        );

        pass("Finalizador individual: live paga concluida");

        const playbackCancelado =
          await tx.livePlaybackSessao.findUniqueOrThrow({
            where: {
              id: sessaoPlayback.id,
            },
          });

        assert.equal(
          playbackCancelado.status,
          "REVOGACAO_PENDENTE"
        );

        assert.ok(
          playbackCancelado.revogacaoSolicitadaEm
        );

        const playbackPreservado =
          await tx.livePlaybackSessao.findUniqueOrThrow({
            where: {
              id: sessaoOutroComprador.id,
            },
          });

        assert.equal(
          playbackPreservado.status,
          "ATIVA"
        );

        pass("Revogacao playback somente do comprador cancelado");
        for (const { pg, beneficio } of [ep, lp]) {
        const pagamentoAtual =
          await tx.pagamento.findUniqueOrThrow({
            where: {
              id: pg.id,
            },
          });

        assert.equal(
          pagamentoAtual.status,
          "REEMBOLSADO"
        );

        assert.ok(
          pagamentoAtual.reembolsadoEm
        );

        const beneficioAtual =
          await tx.pagamentoBeneficio.findUniqueOrThrow({
            where: {
              id: beneficio.id,
            },
          });

        assert.ok(
          beneficioAtual.revogadoEm
        );
      }

      pass("Pagamentos e beneficios atualizados pelo finalizador");

      const inscricaoCancelada =
        await tx.inscricaoEvento.findUniqueOrThrow({
          where: {
            eventoId_usuarioId: {
              eventoId: evento.id,
              usuarioId: comprador,
            },
          },
        });

      assert.equal(
        inscricaoCancelada.status,
        "CANCELADA"
      );

      const acessoRevogado =
        await tx.aulaAoVivoAcesso.findUniqueOrThrow({
          where: {
            aulaAoVivoId_usuarioId: {
              aulaAoVivoId: live.id,
              usuarioId: comprador,
            },
          },
        });

      assert.equal(
        acessoRevogado.status,
        "REVOGADO"
      );

      pass("Inscricao cancelada e acesso pago revogado");

      const inscricaoOutro =
        await tx.inscricaoEvento.findUniqueOrThrow({
          where: {
            eventoId_usuarioId: {
              eventoId: evento.id,
              usuarioId: outro,
            },
          },
        });

      assert.equal(
        inscricaoOutro.status,
        "CONFIRMADA"
      );

      const acessoOutro =
        await tx.aulaAoVivoAcesso.findUniqueOrThrow({
          where: {
            aulaAoVivoId_usuarioId: {
              aulaAoVivoId: live.id,
              usuarioId: outro,
            },
          },
        });

      assert.equal(
        acessoOutro.status,
        "ATIVO"
      );

      pass("Outros compradores mantem seus direitos");

      assert.equal(
        (
          await tx.evento.findUniqueOrThrow({
            where: { id: evento.id },
          })
        ).status,
        "ABERTO"
      );

      assert.equal(
        (
          await tx.aulaAoVivo.findUniqueOrThrow({
            where: { id: live.id },
          })
        ).status,
        "AGENDADA"
      );

      pass("Evento e live permanecem disponiveis");

      const repetirEvento =
        await finalizarCancelamentoInscricaoQaTx(
          tx,
          solicitacaoEventoId
        );

      const repetirLive =
        await finalizarCancelamentoInscricaoQaTx(
          tx,
          solicitacaoLiveId
        );

      assert.equal(
        repetirEvento.idempotente,
        true
      );

      assert.equal(
        repetirLive.idempotente,
        true
      );

      pass("Finalizacao repetida e idempotente");

      await verificarReceitaQa(
        40,
        6,
        34,
        2
      );

      for (const venda of vendasQa) {
        const atual =
          await tx.creatorVenda.findUniqueOrThrow({
            where: {
              id: venda.id,
            },
          });

        const cancelada =
          venda.pagamentoId === ep.pg.id ||
          venda.pagamentoId === lp.pg.id;

        assert.equal(
          atual.status,

          cancelada
            ? "REEMBOLSADA"
            : "CONFIRMADA"
        );

        assert.ok(
          atual.valorBruto.equals(venda.valorBruto)
        );

        assert.ok(
          atual.valorFootera.equals(venda.valorFootera)
        );

        assert.ok(
          atual.valorCreator.equals(venda.valorCreator)
        );
      }

      pass(
        "Creator: cancelamento idempotente preserva historico e vendas dos outros compradores"
      );

        await editar({eventoId:evento.id},[outro]); pass('Finalizador QA: evento nao notifica comprador cancelado; outro preservado');
        await editar({aulaId:live.id},[outro]); pass('Finalizador QA: live nao notifica comprador revogado; outro preservado');
        assert.equal(await buscarCancelamentoIndividualAtivoTx(tx,ep.pg.id),null); pass('Solicitacao concluida deixa de bloquear outros fluxos');
        // Testes de cancelamento coletivo de recursos
        // com dois compradores e comissão Creator.

        for (const tipo of [
          "EVENTO",
          "AULA_AO_VIVO",
        ] as const) {
          const ehLive = tipo === "AULA_AO_VIVO";

          const recurso = ehLive
            ? await tx.aulaAoVivo.create({
                data: {
                  titulo: prefixo + "_COLETIVO_LIVE",

                  contextoKind: "PERSONAL",

                  contextoTipo: "Creator",

                  dataInicio: futuro,

                  criadorUsuarioId: criador,

                  acessoPago: true,

                  precoAcesso: 20,

                  vagas: 10,
                },
              })
            : await tx.evento.create({
                data: {
                  titulo: prefixo + "_COLETIVO_EVENTO",

                  tipo: "EVENTO",

                  dataEvento: futuro,

                  creatorUsuarioId: criador,

                  valorInscricao: 20,

                  vagas: 10,

                  requisitos: [],
                },
              });

          const pagamentosColetivos: string[] = [];
          const vendasColetivas: string[] = [];

          for (const usuarioId of [comprador, outro]) {
            const { pg } = await compra(
              usuarioId,
              tipo,
              recurso.id
            );

            const snapshot =
              await prepararComissaoRecursoQaTx(
                tx,
                pg.plano,
                2000
              );

            assert.ok(snapshot);

            const pagamento =
              await tx.pagamento.update({
                where: {
                  id: pg.id,
                },

                data: {
                  meta: {
                    prefixo,

                    testeCancelamentoGrupo2: true,

                    testeCancelamentoColetivoGrupo3: true,

                    creatorVendaRecursoV1: snapshot,
                  },
                },
              });

            const venda =
              await registrarComissaoRecursoTx(
                tx,
                pagamento
              );

            assert.ok(venda);

            pagamentosColetivos.push(pagamento.id);
            vendasColetivas.push(venda.id);

            if (ehLive) {
              await tx.aulaAoVivoAcesso.create({
                data: {
                  aulaAoVivoId: recurso.id,

                  usuarioId,

                  status: "ATIVO",

                  origem: "PAGAMENTO",

                  valorPago: 20,
                },
              });
            } else {
              await tx.inscricaoEvento.create({
                data: {
                  eventoId: recurso.id,

                  usuarioId,

                  status: "CONFIRMADA",
                },
              });
            }
          }

          const argsColetivos = {
            eventoId: ehLive ? null : recurso.id,

            aulaAoVivoId: ehLive ? recurso.id : null,

            canceladoPorUsuarioId: criador,
          };

          async function conferirReceitaColetiva(
            quantidade: number
          ) {
            const resumo =
              await tx.creatorVenda.aggregate({
                where: {
                  id: {
                    in: vendasColetivas,
                  },

                  status: "CONFIRMADA",
                },

                _count: {
                  _all: true,
                },

                _sum: {
                  valorBruto: true,

                  valorFootera: true,

                  valorCreator: true,
                },
              });

            assert.equal(
              resumo._count._all,
              quantidade
            );

            assert.equal(
              Number(resumo._sum.valorBruto ?? 0),
              quantidade * 20
            );

            assert.equal(
              Number(resumo._sum.valorFootera ?? 0),
              quantidade * 3
            );

            assert.equal(
              Number(resumo._sum.valorCreator ?? 0),
              quantidade * 17
            );
          }

          await prepararCancelamentoEventoOuLiveTx(
              tx,
              argsColetivos
            );

          assert.equal(
            await tx.billingCancelamentoRecurso.count({
              where: {
                pagamentoId: {
                  in: pagamentosColetivos,
                },

                status: "PENDENTE_ANALISE",
              },
            }),
            2
          );

          await conferirReceitaColetiva(2);

          pass(
            `${tipo} coletivo: obrigacoes registradas sem reduzir receita`
          );

          await prepararCancelamentoEventoOuLiveTx(
              tx,
              argsColetivos
            );

          assert.equal(
            await tx.billingCancelamentoRecurso.count({
              where: {
                pagamentoId: {
                  in: pagamentosColetivos,
                },
              },
            }),
            2
          );

          await conferirReceitaColetiva(2);

          pass(
            `${tipo} coletivo: registro idempotente`
          );

          // O teste simula a confirmação do cancelamento
          // do conteúdo, sem acessar uma rota HTTP.
          if (ehLive) {
            await tx.aulaAoVivo.update({
              where: {
                id: recurso.id,
              },

              data: {
                status: "CANCELADA",
              },
            });
          } else {
            await tx.evento.update({
              where: {
                id: recurso.id,
              },

              data: {
                status: "CANCELADO",
              },
            });
          }

          for (const pagamentoId of pagamentosColetivos) {
            const base =
              await obterBaseCancelamentoEstornoTx(
                tx,
                pagamentoId,
                "AUTORIZACAO"
              );

            assert.equal(
              base.pagamentoId,
              pagamentoId
            );
          }

          pass(
            `${tipo} coletivo: compradores com comissao elegiveis`
          );

          // Testar falha depois de alterar a venda.
          await tx.$executeRawUnsafe(
            "SAVEPOINT qa_creator_coletivo"
          );

          try {
            await assert.rejects(
              () =>
                finalizarCancelamentoRecursoQaTx(
                  tx,
                  pagamentosColetivos[0],

                  {
                    falharDepoisVendaCreator: true,
                  }
                ),

              /QA_CANCELAMENTO_CREATOR_FALHA_FORCADA/
            );
          } finally {
            await tx.$executeRawUnsafe(
              "ROLLBACK TO SAVEPOINT qa_creator_coletivo"
            );

            await tx.$executeRawUnsafe(
              "RELEASE SAVEPOINT qa_creator_coletivo"
            );
          }

          await conferirReceitaColetiva(2);

          assert.equal(
            (
              await tx.pagamento.findUniqueOrThrow({
                where: {
                  id: pagamentosColetivos[0],
                },
              })
            ).status,

            "APROVADO"
          );

          pass(
            `${tipo} coletivo: rollback preserva pagamento e receita`
          );

          // Confirmar somente o primeiro comprador.
          await finalizarCancelamentoRecursoQaTx(
            tx,
            pagamentosColetivos[0]
          );

          await conferirReceitaColetiva(1);

          assert.equal(
            (
              await tx.creatorVenda.findUniqueOrThrow({
                where: {
                  id: vendasColetivas[1],
                },
              })
            ).status,

            "CONFIRMADA"
          );

          pass(
            `${tipo} coletivo: primeiro reembolso preserva a outra venda`
          );

          // Confirmar o segundo comprador.
          await finalizarCancelamentoRecursoQaTx(
            tx,
            pagamentosColetivos[1]
          );

          await conferirReceitaColetiva(0);

          assert.equal(
            await tx.pagamento.count({
              where: {
                id: {
                  in: pagamentosColetivos,
                },

                status: "REEMBOLSADO",
              },
            }),

            2
          );

          assert.equal(
            await tx.pagamentoBeneficio.count({
              where: {
                pagamentoId: {
                  in: pagamentosColetivos,
                },

                revogadoEm: {
                  not: null,
                },
              },
            }),

            2
          );

          pass(
            `${tipo} coletivo: reembolso dos dois compradores concluido`
          );

          for (const pagamentoId of pagamentosColetivos) {
            const resultado =
              await finalizarCancelamentoRecursoQaTx(
                tx,
                pagamentoId
              );

            assert.equal(
              resultado.idempotente,
              true
            );
          }

          await conferirReceitaColetiva(0);

          assert.equal(
            await tx.creatorVenda.count({
              where: {
                id: {
                  in: vendasColetivas,
                },

                status: "REEMBOLSADA",
              },
            }),

            2
          );

          pass(
            `${tipo} coletivo: finalizacao idempotente preserva historico`
          );
        }
        throw ROLLBACK;
      },{isolationLevel:'Serializable',maxWait:10000,timeout:60000});
      throw new Error('QA_ROLLBACK_NAO_EXECUTADO');
    } catch(e) { if(e!==ROLLBACK) throw e; }
    console.log(`TOTAL APROVADO: ${total}\nROLLBACK QA OK - nenhum dado de teste persistido`);
  } finally { await prisma.$disconnect(); }
}
main().catch(e=>{console.error('[FAIL]',e);process.exitCode=1;});
