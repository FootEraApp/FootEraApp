import type { Request, Response } from "express";
import { prisma } from "../prisma.js";
import {
  BillingPendenciaEventoStatus,
  BillingCancelamentoInscricaoStatus,
  BillingCancelamentoRecursoStatus,
  Prisma,
} from "@prisma/client";
import {
  consultarPagamentoMercadoPago,
  classificarConciliacaoMercadoPago,
} from "../services/billingConciliacaoMercadoPagoService.js";
import {
  obterPagamentoMercadoPago,
} from "../services/billingMercadoPagoGateway.js";
import {
  pendenciaCorrespondeAoPagamento,
} from "../services/billingRecursoPendenciaService.js";
import {
  validarConsultorEstorno,
} from "../services/billingEstornoAdministrativoService.js";

const STATUS_VALIDOS = new Set<string>(
  Object.values(BillingPendenciaEventoStatus)
);

type TipoRecursoAdmin = "EVENTO" | "AULA_AO_VIVO";

function filtrosRecursoAdmin(req: Request) {
  const tipo = String(req.query.tipo ?? "").trim();
  const busca = String(req.query.busca ?? "").trim();
  if ((tipo && tipo !== "EVENTO" && tipo !== "AULA_AO_VIVO") ||
      busca.length > 120) return null;
  return { tipo: tipo as TipoRecursoAdmin | "", busca };
}

async function buscarRecursosAdmin(busca: string) {
  if (!busca) return { eventos: [] as string[], lives: [] as string[] };
  const [eventos, lives] = await Promise.all([
    prisma.evento.findMany({
      where: { titulo: { contains: busca, mode: "insensitive" } },
      select: { id: true },
    }),
    prisma.aulaAoVivo.findMany({
      where: { titulo: { contains: busca, mode: "insensitive" } },
      select: { id: true },
    }),
  ]);
  return { eventos: eventos.map(e => e.id), lives: lives.map(l => l.id) };
}

async function titulosRecursosAdmin<T extends {
  eventoId: string | null; aulaAoVivoId: string | null;
}>(items: T[]) {
  const eventosIds = [...new Set(items.flatMap(i => i.eventoId ? [i.eventoId] : []))];
  const livesIds = [...new Set(items.flatMap(i => i.aulaAoVivoId ? [i.aulaAoVivoId] : []))];
  const [eventos, lives] = await Promise.all([
    prisma.evento.findMany({ where: { id: { in: eventosIds } }, select: { id: true, titulo: true } }),
    prisma.aulaAoVivo.findMany({ where: { id: { in: livesIds } }, select: { id: true, titulo: true } }),
  ]);
  const eventosMap = new Map(eventos.map(e => [e.id, e.titulo]));
  const livesMap = new Map(lives.map(l => [l.id, l.titulo]));
  return items.map(item => ({
    ...item,
    eventoTitulo: item.eventoId ? eventosMap.get(item.eventoId) ?? null : null,
    aulaAoVivoTitulo: item.aulaAoVivoId ? livesMap.get(item.aulaAoVivoId) ?? null : null,
  }));
}

export async function listarPendenciasEventoAdmin(
  req: Request,
  res: Response
) {
  try {
    const paginaRaw = Number(req.query.pagina ?? 1);
    const limiteRaw = Number(req.query.limite ?? 20);

    if (
      !Number.isSafeInteger(paginaRaw) ||
      paginaRaw < 1 ||
      !Number.isSafeInteger(limiteRaw) ||
      limiteRaw < 1
    ) {
      return res.status(400).json({
        code: "PAGINACAO_INVALIDA",
      });
    }

    const pagina = Math.min(paginaRaw, 100000);
    const limite = Math.min(limiteRaw, 100);

    const statusRaw = String(
      req.query.status ?? ""
    ).trim();

    if (
      statusRaw &&
      !STATUS_VALIDOS.has(statusRaw)
    ) {
      return res.status(400).json({
        code: "STATUS_INVALIDO",
      });
    }

    const pagamentoId = String(
      req.query.pagamentoId ?? ""
    ).trim();

    const filtros = filtrosRecursoAdmin(req);
    if (!filtros) return res.status(400).json({ ok: false, code: "FILTRO_INVALIDO" });
    const { tipo, busca } = filtros;
    const recursos = await buscarRecursosAdmin(busca);
    const texto = { contains: busca, mode: "insensitive" as const };

    const where: Prisma.BillingPendenciaEventoWhereInput = {
      ...(tipo ? { pagamento: { plano: { startsWith: tipo + ":" } } } : {}),
      ...(busca ? { OR: [
        { id: texto }, { pagamentoId: texto }, { eventoId: texto },
        { aulaAoVivoId: texto }, { providerRef: texto },
        { pagamento: { usuarioId: texto } },
        { pagamento: { usuario: { nome: texto } } },
        { pagamento: { usuario: { nomeDeUsuario: texto } } },
        { eventoId: { in: recursos.eventos } },
        { aulaAoVivoId: { in: recursos.lives } },
      ] } : {}),
      ...(statusRaw
        ? {
            status:
              statusRaw as BillingPendenciaEventoStatus,
          }
        : {}),
      ...(pagamentoId
        ? { pagamentoId }
        : {}),
    };

    const [total, registros] =
      await prisma.$transaction([
        prisma.billingPendenciaEvento.count({
          where,
        }),
        prisma.billingPendenciaEvento.findMany({
          where,
          orderBy: [
            { criadoEm: "desc" },
            { id: "desc" },
          ],
          skip: (pagina - 1) * limite,
          take: limite,
          select: {
            id: true,
            pagamentoId: true,
            eventoId: true,
            aulaAoVivoId: true,
            motivo: true,
            status: true,
            providerRef: true,
            valor: true,
            moeda: true,
            observacao: true,
            criadoEm: true,
            atualizadoEm: true,
            resolvidoEm: true,
            pagamento: {
              select: {
                usuarioId: true,
                plano: true,
                status: true,
                provider: true,
                criadoEm: true,
                pagoEm: true,
                usuario: {
                  select: {
                    id: true,
                    nome: true,
                  },
                },
              },
            },
          },
        }),
      ]);

    return res.status(200).json({
      ok: true,
      pagina,
      limite,
      total,
      totalPaginas: Math.ceil(total / limite),
      items: (await titulosRecursosAdmin(registros)).map((item) => ({
        ...item,
        valor: item.valor.toFixed(2),
        pagamento: {
          ...item.pagamento,
        },
      })),
    });
  } catch (erro) {
    console.error(
      "[admin][billing] Erro ao listar pendências:",
      erro
    );

    return res.status(500).json({
      ok: false,
      code: "BILLING_PENDENCIAS_LIST_ERROR",
    });
  }
}

export async function verificarPendenciaEventoNoMpAdmin(
  req: Request,
  res: Response
) {
  try {
    const pagamentoId = String(
      req.params.pagamentoId ?? ""
    ).trim();

    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        pagamentoId
      )
    ) {
      return res.status(400).json({
        ok: false,
        code: "PAGAMENTO_ID_INVALIDO",
      });
    }

    const pendencia =
      await prisma.billingPendenciaEvento.findUnique({
        where: {
          pagamentoId,
        },
        include: {
          pagamento: true,
        },
      });

    if (!pendencia) {
      return res.status(404).json({
        ok: false,
        code: "PENDENCIA_NAO_ENCONTRADA",
      });
    }

    const pg = pendencia.pagamento;

    if (
      pg.provider !== "MERCADOPAGO" ||
      pg.id !== pendencia.pagamentoId ||
      !pendenciaCorrespondeAoPagamento(
        pendencia,
        pg.plano
      ) ||
      pg.providerRef !== pendencia.providerRef ||
      !/^\d+$/.test(pendencia.providerRef) ||
      pg.moeda !== "BRL" ||
      pendencia.moeda !== pg.moeda ||
      !pg.valor.equals(pendencia.valor) ||
      !pg.valor.isFinite() ||
      pg.valor.lessThanOrEqualTo(0) ||
      !pg.valor.mul(100).isInteger()
    ) {
      return res.status(409).json({
        ok: false,
        code: "PENDENCIA_DADOS_INCONSISTENTES",
      });
    }

    // Somente consulta o provedor.
    // Nenhum pagamento ou pendencia sera atualizado.
    const mp = await obterPagamentoMercadoPago(
      pendencia.providerRef,
      consultarPagamentoMercadoPago
    );

    const classificacao =
      classificarConciliacaoMercadoPago(
        {
          id: pg.id,
          provider: pg.provider,
          providerRef: pg.providerRef,
          valor: pg.valor,
          moeda: pg.moeda,
          status: pg.status,
        },
        mp
      );

    // A classificação APROVAR serve à conciliação
    // normal. Para eventos sem vaga, ela NUNCA
    // autoriza conceder a inscrição.
    const identidadeFinanceiraConfirmada =
      ![
        "PROVEDOR_OU_ID_INVALIDO",
        "IDENTIDADE_NAO_COMPROVADA",
        "REFERENCIA_DIVERGENTE",
        "VALOR_OU_MOEDA_DIVERGENTE",
      ].includes(classificacao.motivo);

    return res.status(200).json({
      ok: true,
      pagamentoId: pg.id,
      pendenciaId: pendencia.id,
      statusPendencia: pendencia.status,
      statusPagamentoLocal: pg.status,
      mercadoPago: {
        id: String(mp.id ?? ""),
        status: String(mp.status ?? ""),
        statusDetail: mp.status_detail ?? null,
      },
      classificacao: {
        acao: classificacao.acao,
        motivo: classificacao.motivo,
        identidadeFinanceiraConfirmada,
      },
      exigeAnalise:
        true,
      podeAprovarAutomaticamente:
        false,
      estornoExecutado:
        false,
    });
  } catch (erro) {
    console.error(
      "[admin][billing] Falha na consulta externa:",
      erro
    );

    return res.status(503).json({
      ok: false,
      code: "MP_CONSULTA_INDISPONIVEL",
    });
  }
}

export async function listarCancelamentosRecursoAdmin(
  req: Request,
  res: Response,
) {
  try {
    const autenticada = req as Request & {
      userId?: string;
      user?: { id?: string };
      authUser?: { id?: string };
    };

    const operadorId = String(
      autenticada.userId ??
      autenticada.user?.id ??
      autenticada.authUser?.id ??
      ""
    ).trim();

    try {
      await validarConsultorEstorno(
        operadorId
      );
    } catch {
      return res.status(403).json({
        ok: false,

        code:
          "BILLING_OPERADOR_FINANCEIRO_NAO_AUTORIZADO",
      });
    }

    const paginaRaw =
      Number(req.query.pagina ?? 1);

    const limiteRaw =
      Number(req.query.limite ?? 20);

    if (
      !Number.isSafeInteger(paginaRaw) ||
      paginaRaw < 1 ||
      !Number.isSafeInteger(limiteRaw) ||
      limiteRaw < 1
    ) {
      return res.status(400).json({
        ok: false,
        code: "PAGINACAO_INVALIDA",
      });
    }

    const pagina =
      Math.min(paginaRaw, 100000);

    const limite =
      Math.min(limiteRaw, 100);

    const status = String(
      req.query.status ?? ""
    ).trim();

    const statusValidos =
      new Set<string>(
        Object.values(
          BillingCancelamentoRecursoStatus
        )
      );

    if (
      status &&
      !statusValidos.has(status)
    ) {
      return res.status(400).json({
        ok: false,
        code: "STATUS_INVALIDO",
      });
    }

    const pagamentoId = String(
      req.query.pagamentoId ?? ""
    ).trim();

    const where: Prisma.BillingCancelamentoRecursoWhereInput = {
      ...(status
        ? {
            status:
              status as BillingCancelamentoRecursoStatus,
          }
        : {}),

      ...(pagamentoId
        ? { pagamentoId }
        : {}),
    };

    const [total, registros] =
      await prisma.$transaction([
        prisma.billingCancelamentoRecurso.count({
          where,
        }),

        prisma.billingCancelamentoRecurso.findMany({
          where,

          orderBy: [
            { criadoEm: "desc" },
            { id: "desc" },
          ],

          skip: (pagina - 1) * limite,

          take: limite,

          select: {
            id: true,
            pagamentoId: true,
            eventoId: true,
            aulaAoVivoId: true,
            usuarioId: true,
            motivo: true,
            status: true,
            valor: true,
            moeda: true,
            observacao: true,
            criadoEm: true,
            resolvidoEm: true,

            pagamento: {
              select: {
                plano: true,
                status: true,
                provider: true,
                pagoEm: true,
                reembolsadoEm: true,

                autorizacaoEstorno: {
                  select: {
                    id: true,
                    status: true,
                    aprovadoEm: true,
                    expiraEm: true,
                    consumidoEm: true,
                    revogadoEm: true,
                  },
                },

                usuario: {
                  select: {
                    id: true,
                    nome: true,
                  },
                },
              },
            },
          },
        }),
      ]);

    return res.status(200).json({
      ok: true,

      pagina,

      limite,

      total,

      totalPaginas:
        Math.ceil(total / limite),

      items: registros.map(item => ({
        ...item,

        valor:
          item.valor.toFixed(2),
      })),

      somenteConsulta: true,

      estornoExecutado: false,
    });
  } catch (erro) {
    console.error(
      "[admin][billing] Erro ao listar cancelamentos:",
      erro
    );

    return res.status(500).json({
      ok: false,

      code:
        "BILLING_CANCELAMENTOS_LIST_ERROR",
    });
  }
}

export async function
listarCancelamentosInscricaoAdmin(
  req: Request,
  res: Response,
) {
  try {
    const autenticada = req as Request & {
      userId?: string;

      user?: {
        id?: string;
      };
    };

    const operadorId = String(
      autenticada.userId ??
      autenticada.user?.id ??
      ""
    ).trim();

    try {
      await validarConsultorEstorno(
        operadorId
      );

    } catch {
      return res.status(403).json({
        ok: false,

        code:
          "BILLING_OPERADOR_FINANCEIRO_NAO_AUTORIZADO",
      });
    }

    const pagina = Number(
      req.query.pagina ?? 1
    );

    const limite = Number(
      req.query.limite ?? 20
    );

    if (
      !Number.isSafeInteger(pagina) ||
      pagina < 1 ||
      pagina > 100000 ||
      !Number.isSafeInteger(limite) ||
      limite < 1 ||
      limite > 100
    ) {
      return res.status(400).json({
        ok: false,

        code: "PAGINACAO_INVALIDA",
      });
    }

    const statusRaw = String(req.query.status ?? "").trim();
    if (statusRaw && !Object.values(BillingCancelamentoInscricaoStatus).some(s => s === statusRaw)) {
      return res.status(400).json({ ok: false, code: "STATUS_INVALIDO" });
    }
    const filtros = filtrosRecursoAdmin(req);
    if (!filtros) return res.status(400).json({ ok: false, code: "FILTRO_INVALIDO" });
    const { tipo, busca } = filtros;
    const recursos = await buscarRecursosAdmin(busca);
    const texto = { contains: busca, mode: "insensitive" as const };
    const where: Prisma.BillingCancelamentoInscricaoWhereInput = {
      ...(statusRaw ? { status: statusRaw as BillingCancelamentoInscricaoStatus } : {}),
      ...(tipo ? { plano: { startsWith: tipo + ":" } } : {}),
      ...(busca ? { OR: [
        { id: texto }, { pagamentoId: texto }, { eventoId: texto },
        { aulaAoVivoId: texto }, { usuarioId: texto },
        { usuario: { nome: texto } }, { usuario: { nomeDeUsuario: texto } },
        { eventoId: { in: recursos.eventos } },
        { aulaAoVivoId: { in: recursos.lives } },
      ] } : {}),
    };

    const [total, items] =
      await prisma.$transaction([
        prisma.billingCancelamentoInscricao.count({ where }),
        prisma.billingCancelamentoInscricao.findMany({
          where,
          orderBy: [
            {
              solicitadoEm: "desc",
            },
            {
              id: "desc",
            },
          ],
          skip: (pagina - 1) * limite,
          take: limite,
          select: {
            id: true,
            usuarioId: true,
            pagamentoId: true,
            eventoId: true,
            aulaAoVivoId: true,
            plano: true,
            status: true,
            motivo: true,
            observacao: true,
            valorSolicitado: true,
            valorReembolsado: true,
            moeda: true,
            solicitadoEm: true,
            resolvidoEm: true,
            analisadoPorId: true,
            analisadoEm: true,
            motivoDecisao: true,
            intencaoEstornoEm: true,
            estornoConfirmadoEm: true,

            tentativa: {
              select: {
                id: true,
                status: true,
                ambiente: true,
                autorizacaoId: true,
                executorId: true,
                estornoProviderRef: true,
                evidenciaConfirmadaEm: true,
                operacaoExternaExecutada: true,
                criadoEm: true,
                confirmadoEm: true,
                observacao: true,
              },
            },

            usuario: {
              select: {
                nome: true,
              },
            },

            pagamento: {
              select: {
                status: true,
                valor: true,
                moeda: true,
                pagoEm: true,
              },
            },
          },
        }),
      ]);

    return res.json({
      ok: true,
      pagina,
      limite,
      total,

      totalPaginas:
        Math.ceil(total / limite),

      items: await titulosRecursosAdmin(items),
    });

  } catch (erro) {
    console.error(
      "[ADMIN_CANCELAMENTO_INSCRICAO]",
      erro
    );

    return res.status(500).json({
      ok: false,

      code: "BILLING_CANCELAMENTOS_LIST_ERROR",
    });
  }
}