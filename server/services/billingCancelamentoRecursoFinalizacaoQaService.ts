import {
  Prisma,
} from "@prisma/client";
import {
  prisma,
} from "../prisma.js";
import { validarLiveVinculadaCancelamentoTx } from "./billingCancelamentoLiveVinculadaService.js";
import { avaliarListaEstornosCompensacaoEvento } from "./billingCompensacaoEventoListaEstornosService.js";
import type { EstornoMercadoPago } from "./billingConciliacaoMercadoPagoService.js";
import {
  buscarVendaCreatorCancelamentoColetivoQaTx,
  finalizarVendaCreatorColetivoQaTx,
} from "./billingCancelamentoInscricaoCreatorQaService.js";

type OpcoesFinalizacaoRecursoQa = {
  falharDepoisBeneficio?: boolean;
  falharDepoisVendaCreator?: boolean;
  estornosSimulados?: EstornoMercadoPago[];
};

export async function finalizarCancelamentoRecursoQa(
  pagamentoId: string,
  opcoes: OpcoesFinalizacaoRecursoQa = {},
) {
  return prisma.$transaction(
    tx =>
      finalizarCancelamentoRecursoQaTx(
        tx,
        pagamentoId,
        opcoes
      ),
    {
      isolationLevel:
        Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10000,
      timeout: 15000,
    }
  );
}

export async function finalizarCancelamentoRecursoQaTx(
  tx: Prisma.TransactionClient,
  pagamentoId: string,
  opcoes: OpcoesFinalizacaoRecursoQa = {},
) {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.NODE_ENV !== "test" ||
    Boolean(process.env.MP_ACCESS_TOKEN) ||
    process.env.BILLING_CUPOM_RESERVA_QA !== "true" ||
    process.env.ENABLE_BILLING_SCHEDULER !== "false" ||
    process.env.ENABLE_MP_CONCILIACAO_SCHEDULER !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_REAL !== "false" ||
    process.env.ENABLE_EVENT_REFUNDS_LIVE_HOMOLOGATED !== "false" ||
    process.env.BILLING_REFUND_OPERATIONAL_EXECUTION_ENABLED !== "false" ||
    process.env.ENABLE_ACCOUNT_PURGE !== "false" ||
    process.env.BILLING_CANCELAMENTO_REAL_HABILITADO === "true" ||
    process.env.BILLING_CANCELAMENTO_REGISTRO_REAL_HABILITADO === "true" ||
    url.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1"].includes(
      url.hostname
    ) ||
    url.port !== "5433" ||
    url.pathname !== "/footera_billing_qa"
  ) {
    throw new Error(
      "QA_CANCELAMENTO_FINALIZACAO_DISABLED"
    );
  }

      const banco =
        await tx.$queryRaw<
          Array<{ nome: string }>
        >`
          SELECT current_database() AS nome
        `;

      if (
        banco[0]?.nome !==
        "footera_billing_qa"
      ) {
        throw new Error(
          "QA_CANCELAMENTO_BANCO_INVALIDO"
        );
      }

      await tx.$queryRaw`
        SELECT "id"
        FROM "Pagamento"
        WHERE "id" = ${pagamentoId}
        FOR UPDATE
      `;

      const obrigacao =
        await tx.billingCancelamentoRecurso
          .findUniqueOrThrow({
            where: {
              pagamentoId,
            },

            include: {
              tentativa: true,
              pagamento: {
                include: {
                  beneficios: true,
                  pendenciaEvento: true,
                  compensacaoEvento: true,
                  autorizacaoEstorno: true,
                },
              },
            },
          });

      const pg = obrigacao.pagamento;
      const meta = pg.meta;

      if (
        !meta ||
        typeof meta !== "object" ||
        Array.isArray(meta) ||
        meta.testeCancelamentoGrupo2 !== true
      ) {
        throw new Error(
          "QA_CANCELAMENTO_PAGAMENTO_NAO_SIMULADO"
        );
      }

      const beneficio =
        pg.beneficios[0];

      const live =
        obrigacao.aulaAoVivoId !== null;

      const recursoId = live
        ? obrigacao.aulaAoVivoId
        : obrigacao.eventoId;

      const tipo = live
        ? "AULA_AO_VIVO"
        : "EVENTO";

      const plano =
        `${tipo}:${recursoId}`;

      if (
        !recursoId ||
        (
          obrigacao.eventoId !== null &&
          obrigacao.aulaAoVivoId !== null
        ) ||
        obrigacao.pagamentoId !== pagamentoId ||
        pg.id !== pagamentoId ||
        pg.usuarioId !== obrigacao.usuarioId ||
        pg.plano !== plano ||
        obrigacao.motivo !== (
          live
            ? "BILLING_LIVE_CANCELLED"
            : "BILLING_EVENT_CANCELLED"
        ) ||
        pg.provider !== "MERCADOPAGO" ||
        !pg.providerRef ||
        !/^\d+$/.test(pg.providerRef) ||
        pg.providerRef !== obrigacao.providerRef ||
        pg.moeda !== "BRL" ||
        obrigacao.moeda !== "BRL" ||
        !pg.valor.equals(obrigacao.valor) ||
        !pg.valor.isFinite() ||
        pg.valor.lessThanOrEqualTo(0) ||
        !pg.valor.mul(100).isInteger() ||
        pg.beneficios.length !== 1 ||
        !beneficio ||
        beneficio.tipo !== tipo ||
        beneficio.recursoId !== recursoId ||
        beneficio.usuarioId !== pg.usuarioId ||
        beneficio.itemKey !== plano ||
        pg.pendenciaEvento ||
        pg.compensacaoEvento
      ) {
        throw new Error(
          "QA_CANCELAMENTO_DADOS_INVALIDOS"
        );
      }

      const tentativa = obrigacao.tentativa;
      const autorizacao = pg.autorizacaoEstorno;
      const integrada = tentativa !== null;
      const estadoInicial = integrada ? "AGUARDANDO_ESTORNO" : "PENDENTE_ANALISE";
      let evidenciaQa: Prisma.InputJsonObject | null = null;

      if (integrada) {
        if (
          !autorizacao || autorizacao.id !== tentativa.autorizacaoId ||
          autorizacao.pagamentoId !== pagamentoId ||
          autorizacao.status !== "CONSUMIDA" || !autorizacao.consumidoEm ||
          !autorizacao.aprovadoEm || !autorizacao.aprovadorId ||
          autorizacao.solicitanteId === autorizacao.aprovadorId ||
          autorizacao.revogadoEm !== null ||
          autorizacao.providerRef !== pg.providerRef || autorizacao.moeda !== pg.moeda ||
          !autorizacao.valor.equals(pg.valor) ||
          tentativa.cancelamentoId !== obrigacao.id || tentativa.ambiente !== "QA" ||
          tentativa.providerRef !== pg.providerRef || tentativa.moeda !== pg.moeda ||
          !tentativa.valor.equals(pg.valor) ||
          tentativa.chaveIdempotencia !== `footera-cancelamento-refund-${pagamentoId}` ||
          tentativa.operacaoExternaExecutada || tentativa.postAutorizacaoConsumidaEm !== null ||
          tentativa.estornoProviderRef !== null
        ) throw new Error("QA_CANCELAMENTO_TENTATIVA_INVALIDA");

        const lista = opcoes.estornosSimulados;
        const avaliacao = avaliarListaEstornosCompensacaoEvento({
          pagamentoId, providerRef: tentativa.providerRef,
          valorOriginal: pg.valor, moeda: pg.moeda, estornos: lista ?? [],
        });
        if (!lista || lista.length !== 1 ||
            avaliacao.decisao !== "ESTORNO_TOTAL_PARA_REVISAO" ||
            lista[0].status !== "approved") {
          throw new Error("QA_CANCELAMENTO_EVIDENCIA_INSUFICIENTE");
        }
        evidenciaQa = {
          ambiente: "QA", origem: "LISTA_SIMULADA", operacaoExternaExecutada: false,
          pagamentoId, pagamentoProviderRef: tentativa.providerRef,
          estornoSimuladoId: String(lista[0].id), valor: pg.valor.toFixed(2), moeda: pg.moeda,
        };
        if (obrigacao.status === "ESTORNO_CONFIRMADO") {
          const anterior = tentativa.evidencia;
          if (tentativa.status !== "CONFIRMADA" || !tentativa.confirmadoEm ||
              !tentativa.evidenciaConfirmadaEm || !anterior || typeof anterior !== "object" ||
              Array.isArray(anterior) || Object.entries(evidenciaQa).some(([k,v]) => anterior[k] !== v)) {
            throw new Error("QA_CANCELAMENTO_EVIDENCIA_DIVERGENTE");
          }
        } else if (tentativa.status !== "RESULTADO_DESCONHECIDO" ||
                   tentativa.confirmadoEm !== null || tentativa.evidenciaConfirmadaEm !== null ||
                   tentativa.evidencia !== null) {
          throw new Error("QA_CANCELAMENTO_TENTATIVA_ESTADO_INVALIDO");
        }
      } else if (autorizacao || opcoes.estornosSimulados !== undefined) {
        throw new Error("QA_CANCELAMENTO_DADOS_INVALIDOS");
      }

      const vinculo = live
        ? await validarLiveVinculadaCancelamentoTx(tx, recursoId, pg.usuarioId,
            obrigacao.status === "ESTORNO_CONFIRMADO" ? "CONFIRMADO" : "PENDENTE")
        : null;

      if (live) {
        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${recursoId}
          FOR UPDATE NOWAIT
        `;

        const aula =
          await tx.aulaAoVivo.findUnique({
            where: {
              id: recursoId,
            },

            select: {
              status: true,
              iniciouEm: true,
              arquivadoEm: true,
            },
          });

        if (
          !aula ||
          aula.status !== "CANCELADA" ||
          aula.iniciouEm !== null ||
          (
            aula.arquivadoEm !== null &&
            obrigacao.status !== "ESTORNO_CONFIRMADO"
          )
        ) {
          throw new Error(
            "QA_CANCELAMENTO_LIVE_ESTADO_INVALIDO"
          );
        }
      } else {
        await tx.$queryRaw`
          SELECT "id"
          FROM "Evento"
          WHERE "id" = ${recursoId}
          FOR UPDATE NOWAIT
        `;

        const evento =
          await tx.evento.findUnique({
            where: {
              id: recursoId,
            },

            select: {
              status: true,
              aulaAoVivoId: true,
              arquivadoEm: true,
            },
          });

        if (
          !evento ||
          evento.status !== "CANCELADO" ||
          evento.aulaAoVivoId !== null ||
          (
            evento.arquivadoEm !== null &&
            obrigacao.status !== "ESTORNO_CONFIRMADO"
          )
        ) {
          throw new Error(
            "QA_CANCELAMENTO_EVENTO_ESTADO_INVALIDO"
          );
        }
      }

      const vendaCreator =
        await buscarVendaCreatorCancelamentoColetivoQaTx(
          tx,
          pg,

          obrigacao.status === "ESTORNO_CONFIRMADO"
            ? "REEMBOLSADA"
            : "CONFIRMADA"
        );

      if (vendaCreator === undefined) {
        throw new Error(
          "QA_CANCELAMENTO_CREATOR_VENDA_EXISTENTE"
        );
      }

      if (
        obrigacao.status ===
        "ESTORNO_CONFIRMADO"
      ) {
        if (
          pg.status !== "REEMBOLSADO" ||
          !pg.reembolsadoEm ||
          !beneficio.revogadoEm ||
          !obrigacao.resolvidoEm ||
          beneficio.motivoRevogacao !==
            "CANCELAMENTO_RECURSO_QA_SIMULADO"
        ) {
          throw new Error(
            "QA_CANCELAMENTO_ESTADO_INCONSISTENTE"
          );
        }

        if (live) {
          const acesso =
            await tx.aulaAoVivoAcesso.findUnique({
              where: {
                aulaAoVivoId_usuarioId: {
                  aulaAoVivoId: recursoId,
                  usuarioId: pg.usuarioId,
                },
              },

              select: {
                status: true,
              },
            });

          if (
            !acesso ||
            acesso.status !== "REVOGADO"
          ) {
            throw new Error(
              "QA_CANCELAMENTO_ACESSO_INCONSISTENTE"
            );
          }
        } else {
          const inscricao =
            await tx.inscricaoEvento.findUnique({
              where: {
                eventoId_usuarioId: {
                  eventoId: recursoId,
                  usuarioId: pg.usuarioId,
                },
              },

              select: {
                status: true,
              },
            });

          if (
            !inscricao ||
            inscricao.status !== "CANCELADA"
          ) {
            throw new Error(
              "QA_CANCELAMENTO_INSCRICAO_INCONSISTENTE"
            );
          }
        }

        return {
          pagamentoId,
          idempotente: true,
          revisaoManual: false,
        };
      }

      if (
        obrigacao.status !== estadoInicial ||
        obrigacao.resolvidoEm !== null ||
        pg.status !== "APROVADO" ||
        pg.reembolsadoEm !== null ||
        pg.canceladoEm !== null ||
        !pg.pagoEm ||
        beneficio.revogadoEm !== null
      ) {
        throw new Error(
          "QA_CANCELAMENTO_ESTADO_INVALIDO"
        );
      }

      const outroBeneficio =
        await tx.pagamentoBeneficio.findFirst({
          where: {
            id: {
              not: beneficio.id,
            },
            usuarioId: pg.usuarioId,
            recursoId,
            tipo,
            revogadoEm: null,
          },

          select: {
            id: true,
          },
        });

      if (outroBeneficio) {
        throw new Error(
          "QA_CANCELAMENTO_OUTRO_BENEFICIO_EXISTENTE"
        );
      }

      const agora = new Date();

      if (live) {
        const acesso =
          await tx.aulaAoVivoAcesso.findUnique({
            where: {
              aulaAoVivoId_usuarioId: {
                aulaAoVivoId: recursoId,
                usuarioId: pg.usuarioId,
              },
            },
          });

        if (
          !acesso ||
          acesso.status !== "ATIVO" ||
          acesso.origem !== "PAGAMENTO" ||
          !acesso.valorPago ||
          !acesso.valorPago.equals(pg.valor)
        ) {
          throw new Error(
            "QA_CANCELAMENTO_ACESSO_ORIGEM_INVALIDA"
          );
        }

        const atualizado =
          await tx.aulaAoVivoAcesso.updateMany({
            where: {
              id: acesso.id,
              status: "ATIVO",
              origem: "PAGAMENTO",
            },

            data: {
              status: "REVOGADO",
            },
          });

        if (atualizado.count !== 1) {
          throw new Error(
            "QA_CANCELAMENTO_ACESSO_CONFLITO"
          );
        }
      } else {
        const inscricao =
          await tx.inscricaoEvento.findUnique({
            where: {
              eventoId_usuarioId: {
                eventoId: recursoId,
                usuarioId: pg.usuarioId,
              },
            },
          });

        if (
          !inscricao ||
          inscricao.status !== "CONFIRMADA" ||
          inscricao.convidadoPorId !== null
        ) {
          throw new Error(
            "QA_CANCELAMENTO_INSCRICAO_ORIGEM_INVALIDA"
          );
        }

        const atualizado =
          await tx.inscricaoEvento.updateMany({
            where: {
              id: inscricao.id,
              status: "CONFIRMADA",
              convidadoPorId: null,
            },

            data: {
              status: "CANCELADA",
            },
          });

        if (atualizado.count !== 1) {
          throw new Error(
            "QA_CANCELAMENTO_INSCRICAO_CONFLITO"
          );
        }
      }

      if (vinculo?.inscricao?.status === "CONFIRMADA") {
        const alterada = await tx.inscricaoEvento.updateMany({
          where: { id: vinculo.inscricao.id, status: "CONFIRMADA", convidadoPorId: null },
          data: { status: "CANCELADA" },
        });
        if (alterada.count !== 1) throw new Error("QA_CANCELAMENTO_INSCRICAO_CONFLITO");
      }

      const revogado =
        await tx.pagamentoBeneficio.updateMany({
          where: {
            id: beneficio.id,

            pagamentoId,

            revogadoEm: null,
          },

          data: {
            revogadoEm: agora,

            motivoRevogacao:
              "CANCELAMENTO_RECURSO_QA_SIMULADO",
          },
        });

      if (revogado.count !== 1) {
        throw new Error(
          "QA_CANCELAMENTO_BENEFICIO_CONFLITO"
        );
      }

      if (opcoes.falharDepoisBeneficio) {
        throw new Error(
          "QA_CANCELAMENTO_FALHA_FORCADA"
        );
      }

      const pagamentoAtualizado =
        await tx.pagamento.updateMany({
          where: {
            id: pagamentoId,
            status: "APROVADO",
            reembolsadoEm: null,
          },
          data: {
            status: "REEMBOLSADO",
            reembolsadoEm: agora,
          },
        });

      if (
        pagamentoAtualizado.count !== 1
      ) {
        throw new Error(
          "QA_CANCELAMENTO_PAGAMENTO_CONFLITO"
        );
      }

      await finalizarVendaCreatorColetivoQaTx(
        tx,
        pg
      );

      if (opcoes.falharDepoisVendaCreator) {
        throw new Error(
          "QA_CANCELAMENTO_CREATOR_FALHA_FORCADA"
        );
      }

      const atualizado =
        await tx.billingCancelamentoRecurso
          .updateMany({
            where: {
              id: obrigacao.id,
              status: estadoInicial,
              resolvidoEm: null,
            },

            data: {
              status: "ESTORNO_CONFIRMADO",

              resolvidoEm: agora,

              observacao:
                "QA: reembolso e revogação simulados, sem operação externa.",
            },
          });

      if (atualizado.count !== 1) {
        throw new Error(
          "QA_CANCELAMENTO_OBRIGACAO_CONFLITO"
        );
      }

      if (tentativa && evidenciaQa) {
        const confirmada = await tx.billingCancelamentoRecursoTentativa.updateMany({
          where: { id: tentativa.id, status: "RESULTADO_DESCONHECIDO", ambiente: "QA",
            confirmadoEm: null, operacaoExternaExecutada: false, postAutorizacaoConsumidaEm: null },
          data: { status: "CONFIRMADA", evidencia: evidenciaQa,
            evidenciaConfirmadaEm: agora, confirmadoEm: agora,
            observacao: "QA: evidência simulada, sem envio externo." },
        });
        if (confirmada.count !== 1) throw new Error("QA_CANCELAMENTO_TENTATIVA_CONFLITO");
      }

      await tx.auditLog.create({
        data: {
          acao:
            "BILLING_CANCELAMENTO_REEMBOLSO_QA",

          entidade: "Pagamento",

          entidadeId: pagamentoId,

          descricao:
            "Reembolso financeiro simulado exclusivamente em QA.",

          meta: {
            ambiente: "QA",
            operacaoExternaExecutada: false,
            cancelamentoId: obrigacao.id,
            beneficioId: beneficio.id,
            tentativaId: tentativa?.id ?? null,
            evidencia: evidenciaQa,
          },
        },
      });

      return {
        pagamentoId,
        idempotente: false,
        revisaoManual: false,
      };
    }