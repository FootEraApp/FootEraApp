import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import {
  buscarVendaCreatorInscricaoTx,
} from "./billingCancelamentoInscricaoCreatorQaService.js";
import {
  exigirAmbienteRegistroInscricaoRealTx,
} from "./billingCancelamentoInscricaoAmbienteService.js";

type SolicitarCancelamentoParams = {
  usuarioId: string;
  eventoId?: string | null;
  aulaAoVivoId?: string | null;
  pagamentoId: string;
  ambiente?: "QA" | "REAL";
};

export class CancelamentoInscricaoFinanceiroError
  extends Error {

  constructor(
    public readonly status: number,
    public readonly code: string,

    mensagem: string,
  ) {
    super(mensagem);
  }
}

function obterPlanosBundle(
  meta: Prisma.JsonValue | null,
): Set<string> {
  const planos = new Set<string>();

  if (
    !meta ||
    typeof meta !== "object" ||
    Array.isArray(meta)
  ) {
    return planos;
  }

  const dados = meta as Record<string, unknown>;

  const financeiro =
    dados.financeiroV1 &&
    typeof dados.financeiroV1 === "object" &&
    !Array.isArray(dados.financeiroV1)

      ? dados.financeiroV1 as Record<string, unknown>

      : null;

  const listas = [
    dados.bundleItems,
    financeiro?.items,
  ];

  for (const lista of listas) {
    if (!Array.isArray(lista)) {
      continue;
    }

    for (const item of lista) {
      if (
        item &&
        typeof item === "object" &&
        typeof item.planoId === "string"
      ) {
        planos.add(item.planoId);
      }
    }
  }

  return planos;
}

export async function solicitarCancelamentoInscricaoTx(tx: Prisma.TransactionClient, params: SolicitarCancelamentoParams,
) {
  const {
    usuarioId,
    eventoId,
    aulaAoVivoId,
    pagamentoId,
    ambiente = "QA",
    } = params;

    if (ambiente === "REAL") {
    await exigirAmbienteRegistroInscricaoRealTx(tx);
    } else if (process.env.NODE_ENV !== "test") {
    throw new CancelamentoInscricaoFinanceiroError(
        403,
        "CANCELAMENTO_INDIVIDUAL_AMBIENTE_INVALIDO",
        "Ambiente de cancelamento inválido."
    );
    }

  const planos = [
    ...(eventoId
      ? [`EVENTO:${eventoId}`]
      : []),

    ...(aulaAoVivoId
      ? [`AULA_AO_VIVO:${aulaAoVivoId}`]
      : []),
  ];

  if (planos.length === 0) {
    throw new CancelamentoInscricaoFinanceiroError(
      400,

      "CANCELAMENTO_RECURSO_INVALIDO",

      "Evento ou live inválido."
    );
  }

  const filtrosBeneficios:
    Prisma.PagamentoBeneficioWhereInput[] = [
      ...(eventoId
        ? [{
            tipo: "EVENTO" as const,

            recursoId: eventoId,

            itemKey: `EVENTO:${eventoId}`,
          }]
        : []),

      ...(aulaAoVivoId
        ? [{
            tipo: "AULA_AO_VIVO" as const,

            recursoId: aulaAoVivoId,

            itemKey:
              `AULA_AO_VIVO:${aulaAoVivoId}`,
          }]
        : []),
    ];

  const filtrosBundle:
    Prisma.PagamentoWhereInput[] =
      planos.flatMap(planoId => [
        {
          plano: "BUNDLE",

          meta: {
            path: ["bundleItems"],

            array_contains: [
              { planoId },
            ],
          },
        },

        {
          plano: "BUNDLE",

          meta: {
            path: [
              "financeiroV1",
              "items",
            ],

            array_contains: [
              { planoId },
            ],
          },
        },
      ]);

  const pagamentos =
    await tx.pagamento.findMany({
      where: {
        usuarioId,
        id: pagamentoId,
        status: {
          in: [
            "APROVADO",
            "PENDENTE",
          ],
        },
        reembolsadoEm: null,
        canceladoEm: null,
        OR: [
          {
            plano: {
              in: planos,
            },
          },
          ...filtrosBundle,
          {
            beneficios: {
              some: {
                usuarioId,
                revogadoEm: null,
                OR: filtrosBeneficios,
              },
            },
          },
        ],
      },

      select: {
        id: true,
      },

      orderBy: {
        id: "asc",
      },
    });

  if (pagamentos.length === 0) {
    throw new CancelamentoInscricaoFinanceiroError(
      404,

      "CANCELAMENTO_PAGAMENTO_NAO_ENCONTRADO",

      "Não foi encontrada uma compra elegível para análise."
    );
  }

  // Bloqueia os pagamentos em ordem consistente.
  for (const pagamento of pagamentos) {
    await tx.$queryRaw`
      SELECT "id"
      FROM "Pagamento"
      WHERE "id" = ${pagamento.id}
      FOR UPDATE NOWAIT
    `;
  }

  const solicitacoes: Array<{
    id: string;
    pagamentoId: string;
    plano: string;
    status: string;
    criadaAgora: boolean;
  }> = [];

  for (const referencia of pagamentos) {
    const pagamento =
      await tx.pagamento.findUniqueOrThrow({
        where: {
          id: referencia.id,
        },

        include: {
          beneficios: true,
          cancelamentoRecurso: true,
          compensacaoEvento: true,
          autorizacaoEstorno: true,
          pendenciaEvento: true,
          operacaoCheckout: true,
        },
      });

    if (
      pagamento.usuarioId !== usuarioId ||
      !["APROVADO", "PENDENTE"].includes(
        pagamento.status
      ) ||
      pagamento.reembolsadoEm ||
      pagamento.canceladoEm
    ) {
      throw new CancelamentoInscricaoFinanceiroError(
        409,
        "CANCELAMENTO_PAGAMENTO_ALTERADO",
        "A situação do pagamento foi alterada. Atualize a página."
      );
    }

    // O próprio comprador pode consultar/repetir a mesma solicitação
    // enquanto a autorização financeira individual estiver em análise.
    if (pagamento.autorizacaoEstorno &&
        !pagamento.cancelamentoRecurso && !pagamento.compensacaoEvento &&
        !pagamento.pendenciaEvento && planos.includes(pagamento.plano)) {
      const existente = await tx.billingCancelamentoInscricao.findUnique({
        where:{pagamentoId_plano:{pagamentoId:pagamento.id,plano:pagamento.plano}},
      });
      if (existente && existente.usuarioId === usuarioId &&
          existente.eventoId === (eventoId ?? null) &&
          existente.aulaAoVivoId === (aulaAoVivoId ?? null) &&
          existente.status !== "RECUSADO") {
        solicitacoes.push({id:existente.id,pagamentoId:pagamento.id,
          plano:existente.plano,status:existente.status,criadaAgora:false});
        continue;
      }
    }

    if (
      pagamento.cancelamentoRecurso ||
      pagamento.compensacaoEvento ||
      pagamento.autorizacaoEstorno ||
      pagamento.pendenciaEvento
    ) {
      throw new CancelamentoInscricaoFinanceiroError(
        409,
        "CANCELAMENTO_OPERACAO_FINANCEIRA_EXISTENTE",
        "Já existe uma operação financeira associada a esta compra."
      );
    }

    if (
      pagamento.provider !== "MERCADOPAGO" ||
      pagamento.moeda !== "BRL" ||
      !pagamento.valor.isFinite() ||
      pagamento.valor.lessThanOrEqualTo(0) ||
      !pagamento.valor.mul(100).isInteger()
    ) {
      throw new CancelamentoInscricaoFinanceiroError(
        409,
        "CANCELAMENTO_PAGAMENTO_REQUER_ANALISE",
        "Esta compra precisa de atendimento financeiro."
      );
    }

    if (
        pagamento.status !== "APROVADO" ||
        !planos.includes(
            pagamento.plano
        )
    ) {
    throw new CancelamentoInscricaoFinanceiroError(
        409,
        "CANCELAMENTO_MODALIDADE_NAO_HOMOLOGADA",
        "Esta modalidade ainda não está disponível para cancelamento individual."
    );
    }

    const compraDireta =
      planos.includes(pagamento.plano);

    const beneficiosRelacionados =
      pagamento.beneficios.filter(
        beneficio =>
          beneficio.usuarioId === usuarioId &&

          beneficio.revogadoEm === null &&

          planos.includes(beneficio.itemKey) &&

          beneficio.itemKey ===
            `${beneficio.tipo}:${beneficio.recursoId}`
      );

    const beneficioRevogado =
    pagamento.beneficios.some(
        beneficio =>
        beneficio.usuarioId === usuarioId &&
        beneficio.itemKey === pagamento.plano &&
        beneficio.revogadoEm !== null
    );

    if (beneficioRevogado) {
    throw new CancelamentoInscricaoFinanceiroError(
        409,
        "CANCELAMENTO_BENEFICIO_JA_REVOGADO",
        "O benefício desta compra já foi revogado. Consulte seu histórico financeiro."
    );
    }

    const planosBundle =
    obterPlanosBundle(pagamento.meta);

    const planosSolicitados = compraDireta
    ? [pagamento.plano]

    : Array.from(
        new Set([
            ...beneficiosRelacionados.map(
            beneficio => beneficio.itemKey
            ),

            ...planos.filter(
            plano => planosBundle.has(plano)
            ),
        ])
        );

    if (planosSolicitados.length === 0) {
    throw new CancelamentoInscricaoFinanceiroError(
        409,

        "CANCELAMENTO_BENEFICIO_NAO_IDENTIFICADO",

        "Não foi possível identificar o produto correspondente à solicitação."
    );
    }

    for (
      const plano of planosSolicitados
    ) {
      const existente =
        await tx.billingCancelamentoInscricao.findUnique({
          where: {
            pagamentoId_plano: {
              pagamentoId: pagamento.id,

              plano,
            },
          },
        });

      if (existente) {
        if (existente.usuarioId !== usuarioId) {
            throw new CancelamentoInscricaoFinanceiroError(
            409,
            "CANCELAMENTO_PROPRIETARIO_DIVERGENTE",
            "A solicitação possui informações inconsistentes."
            );
        }

        solicitacoes.push({
          id: existente.id,

          pagamentoId:
            existente.pagamentoId,

          plano: existente.plano,

          status: existente.status,

          criadaAgora: false,
        });

        continue;
      }

      const compraDiretaSimples =
        compraDireta &&
        pagamento.beneficios.length === 1 &&
        beneficiosRelacionados.length === 1 &&
        pagamento.beneficios[0].itemKey ===
            pagamento.plano &&
        pagamento.providerRef !== null &&
        /^\d+$/.test(
            pagamento.providerRef
        );

      const vendaCreator =
        await buscarVendaCreatorInscricaoTx(
            tx,
            pagamento,
            "CONFIRMADA",
            ambiente
        );

      const vendaCreatorRequerRevisao =
        vendaCreator === undefined;

      const outraCompraDireta =
        await tx.pagamento.findFirst({
            where: {
            id: {
                not: pagamento.id,
            },

            usuarioId,

            plano: {
                in: planos,
            },

            status: {
                in: [
                "APROVADO",
                "PENDENTE",
                ],
            },

            reembolsadoEm: null,
            canceladoEm: null,
            },

            select: {
            id: true,
            },
        });

      const precisaRevisaoManual =
        !compraDiretaSimples ||
        Boolean(outraCompraDireta) ||
        vendaCreatorRequerRevisao;

      const status =
        precisaRevisaoManual
            ? "REVISAO_MANUAL"
            : "SOLICITADO";

      const solicitacao =
        await tx.billingCancelamentoInscricao.create({
          data: {
            usuarioId,
            pagamentoId: pagamento.id,
            eventoId: eventoId ?? null,
            aulaAoVivoId: aulaAoVivoId ?? null,
            plano,
            chaveIdempotencia:
              `footera-inscricao-${randomUUID()}`,
            status,
            motivo:
              "CANCELAMENTO_SOLICITADO_PELO_USUARIO",
            providerRef:
              pagamento.providerRef,
            valorSolicitado:
                compraDireta
                    ? pagamento.valor
                    : null,
            moeda:
              pagamento.moeda,
            observacao:
              precisaRevisaoManual
                ? "Compra complexa. Necessita análise dos direitos e valores individuais."
                : null,
          },
        });

      solicitacoes.push({
        id: solicitacao.id,

        pagamentoId:
          solicitacao.pagamentoId,

        plano:
          solicitacao.plano,

        status:
          solicitacao.status,

        criadaAgora: true,
      });
    }
  }

  return {
    ok: true,
    cancelamentoSolicitado: true,
    estornoConfirmado: false,
    solicitacoes,
  };
}