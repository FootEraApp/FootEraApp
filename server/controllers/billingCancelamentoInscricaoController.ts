import type {
  Request,
  Response,
} from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import {
  executarTransacaoAutorizacao,
} from "../services/transacaoAutorizacaoService.js";
import {
  solicitarCancelamentoInscricaoTx,
  CancelamentoInscricaoFinanceiroError,
} from "../services/billingCancelamentoInscricaoService.js";
import {
  exigirAmbienteRegistroInscricaoRealTx,
} from "../services/billingCancelamentoInscricaoAmbienteService.js";

type AuthRequest = Request & {
  userId?: string;
  user?: {
    id?: string;
  };
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usuarioAutenticado(
  req: AuthRequest
): string {
  return String(
    req.userId ??
    req.user?.id ??
    ""
  ).trim();
}

async function exigirAmbienteQa() {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  const permitido =
    process.env.NODE_ENV === "test" &&
    process.env.BILLING_CANCELAMENTO_INSCRICAO_QA ===
      "true" &&
    !process.env.MP_ACCESS_TOKEN &&
    process.env.ENABLE_BILLING_SCHEDULER ===
      "false" &&
    process.env.ENABLE_MP_CONCILIACAO_SCHEDULER ===
      "false" &&
    ["127.0.0.1", "localhost"].includes(
      url.hostname
    ) &&
    url.port === "5433" &&
    url.pathname === "/footera_billing_qa";

  if (!permitido) {
    throw new CancelamentoInscricaoFinanceiroError(
      403,
      "CANCELAMENTO_INDIVIDUAL_QA_DISABLED",
      "Cancelamento individual ainda indisponível."
    );
  }

  const banco = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  if (
    banco[0]?.nome !==
      "footera_billing_qa"
  ) {
    throw new Error(
      "CANCELAMENTO_INDIVIDUAL_BANCO_INCORRETO"
    );
  }
}

async function resolverAmbienteCancelamentoInscricao():
  Promise<"QA" | "REAL"> {

  if (process.env.NODE_ENV === "test") {
    await exigirAmbienteQa();
    return "QA";
  }

  if (process.env.NODE_ENV !== "production") {
    throw new CancelamentoInscricaoFinanceiroError(
      403,
      "CANCELAMENTO_INDIVIDUAL_DISABLED",
      "Cancelamento individual ainda indisponível."
    );
  }

  try {
    await exigirAmbienteRegistroInscricaoRealTx(
      prisma
    );

    return "REAL";

  } catch {
    throw new CancelamentoInscricaoFinanceiroError(
      403,
      "CANCELAMENTO_INDIVIDUAL_DISABLED",
      "Cancelamento individual ainda indisponível."
    );
  }
}

export async function solicitarCancelamentoInscricao(
  req: AuthRequest,
  res: Response,
) {
  try {
    const ambiente = await resolverAmbienteCancelamentoInscricao();

    const usuarioId =
      usuarioAutenticado(req);

    const pagamentoId = String(
      req.params.pagamentoId ?? ""
    ).trim();

    if (
      !UUID.test(usuarioId) ||
      !UUID.test(pagamentoId)
    ) {
      return res.status(400).json({
        ok: false,
        code: "CANCELAMENTO_ID_INVALIDO",
      });
    }

    const resultado =
      await executarTransacaoAutorizacao(
        async tx => {
          await tx.$queryRaw`
            SELECT "id"
            FROM "Usuario"
            WHERE "id" = ${usuarioId}
            FOR SHARE
          `;

          const usuario =
            await tx.usuario.findUnique({
              where: {
                id: usuarioId,
              },

              select: {
                status: true,
                verified: true,
                tokenVersion: true,
                blockedAt: true,
                deletedAt: true,
              },
            });

          if (
            !usuario ||
            usuario.status !== "ATIVO" ||
            !usuario.verified ||
            usuario.blockedAt ||
            usuario.deletedAt ||
            usuario.tokenVersion !==
              res.locals.tokenVersionAutenticada
          ) {
            throw new CancelamentoInscricaoFinanceiroError(
              403,

              "CANCELAMENTO_AUTH_INVALIDA",

              "Autenticação indisponível."
            );
          }

          const pg =
            await tx.pagamento.findFirst({
              where: {
                id: pagamentoId,
                usuarioId,
              },

              select: {
                id: true,
                plano: true,
                status: true,
              },
            });

          if (!pg) {
            throw new CancelamentoInscricaoFinanceiroError(
              404,

              "CANCELAMENTO_PAGAMENTO_NAO_ENCONTRADO",

              "Pagamento não encontrado."
            );
          }

          const eventoDireto =
            pg.plano.startsWith("EVENTO:");

          const liveDireta =
            pg.plano.startsWith(
              "AULA_AO_VIVO:"
            );

          if (
            (!eventoDireto && !liveDireta) ||
            pg.status !== "APROVADO"
          ) {
            throw new CancelamentoInscricaoFinanceiroError(
              409,

              "CANCELAMENTO_REQUER_ANALISE_ESPECIFICA",

              "Esta modalidade ainda exige atendimento financeiro."
            );
          }

          const recursoId =
            pg.plano.split(":")[1];

          if (!UUID.test(recursoId ?? "")) {
            throw new Error(
              "CANCELAMENTO_RECURSO_INVALIDO"
            );
          }

          let eventoId: string | null =
            eventoDireto ? recursoId : null;

          let aulaAoVivoId: string | null =
            liveDireta ? recursoId : null;

          if (liveDireta) {
            const vinculo =
              await tx.evento.findUnique({
                where: {
                  aulaAoVivoId: recursoId,
                },

                select: {
                  id: true,
                },
              });

            eventoId =
              vinculo?.id ?? null;
          }

          if (eventoId) {
            await tx.$queryRaw`
              SELECT "id"
              FROM "Evento"
              WHERE "id" = ${eventoId}
              FOR UPDATE
            `;

            const evento =
              await tx.evento.findUnique({
                where: {
                  id: eventoId,
                },
              });

            if (
              !evento ||
              evento.arquivadoEm ||
              evento.status !== "ABERTO" ||
              evento.dataEvento <= new Date()
            ) {
              throw new CancelamentoInscricaoFinanceiroError(
                409,

                "CANCELAMENTO_EVENTO_REQUER_ANALISE",

                "O evento precisa de análise individual."
              );
            }

            aulaAoVivoId =
              evento.aulaAoVivoId ??
              aulaAoVivoId;
          }

          if (aulaAoVivoId) {
            await tx.$queryRaw`
              SELECT "id"
              FROM "AulaAoVivo"
              WHERE "id" = ${aulaAoVivoId}
              FOR UPDATE
            `;

            const aula =
              await tx.aulaAoVivo.findUnique({
                where: {
                  id: aulaAoVivoId,
                },
              });

            if (
              !aula ||
              aula.arquivadoEm ||
              aula.status !== "AGENDADA" ||
              aula.iniciouEm ||
              aula.dataInicio <= new Date()
            ) {
              throw new CancelamentoInscricaoFinanceiroError(
                409,

                "CANCELAMENTO_LIVE_REQUER_ANALISE",

                "A live precisa de análise individual."
              );
            }
          }

          const pagamentosRelacionados =
            await tx.pagamento.findMany({
              where: {
                usuarioId,

                plano: {
                  in: [
                    ...(eventoId
                      ? [`EVENTO:${eventoId}`]
                      : []),

                    ...(aulaAoVivoId
                      ? [`AULA_AO_VIVO:${aulaAoVivoId}`]
                      : []),
                  ],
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

          if (
            pagamentosRelacionados.length !== 1 ||
            pagamentosRelacionados[0]?.id !==
              pagamentoId
          ) {
            throw new CancelamentoInscricaoFinanceiroError(
              409,
              "CANCELAMENTO_MULTIPLAS_COMPRAS",
              "Esta participação possui compras que precisam de análise."
            );
          }

          return solicitarCancelamentoInscricaoTx(
            tx,

            {
            usuarioId,
            eventoId,
            aulaAoVivoId,
            pagamentoId,
            ambiente,
            }
          );
        }
      );

    return res.status(202).json({
      ...resultado,

      message:
        "Solicitação registrada para análise. O reembolso ainda não foi confirmado.",
    });

  } catch (erro) {
    if (
      erro instanceof
        CancelamentoInscricaoFinanceiroError
    ) {
      return res.status(erro.status).json({
        ok: false,
        code: erro.code,
        message: erro.message,
      });
    }

    if (
      erro instanceof
        Prisma.PrismaClientKnownRequestError &&

      (
        erro.code === "P2034" ||

        (
          erro.code === "P2010" &&

          String(
            erro.meta?.code ?? ""
          ) === "55P03"
        )
      )
    ) {
      return res.status(409).json({
        ok: false,

        code: "CANCELAMENTO_CONCORRENTE",

        message:
          "Existe outra operação financeira em andamento. Tente novamente.",
      });
    }

    console.error(
      "[CANCELAMENTO_INDIVIDUAL]",
      erro
    );

    return res.status(500).json({
      ok: false,

      code: "CANCELAMENTO_INDIVIDUAL_ERRO",
    });
  }
}

export async function listarMeusCancelamentosInscricao(
  req: AuthRequest,
  res: Response,
) {
  try {
    await resolverAmbienteCancelamentoInscricao();

    const usuarioId =
      usuarioAutenticado(req);

    if (!UUID.test(usuarioId)) {
      return res.status(401).json({
        ok: false,
      });
    }

    const solicitacoes =
      await prisma.billingCancelamentoInscricao.findMany({
        where: {
          usuarioId,
        },

        select: {
          id: true,
          pagamentoId: true,
          eventoId: true,
          aulaAoVivoId: true,
          plano: true,
          status: true,
          moeda: true,
          valorSolicitado: true,
          valorReembolsado: true,
          solicitadoEm: true,
          resolvidoEm: true,
        },

        orderBy: {
          solicitadoEm: "desc",
        },

        take: 100,
      });

    return res.json({
      ok: true,
      solicitacoes,
    });

  } catch (erro) {
    if (
      erro instanceof
        CancelamentoInscricaoFinanceiroError
    ) {
      return res.status(erro.status).json({
        ok: false,
        code: erro.code,
        message: erro.message,
      });
    }

    return res.status(500).json({
      ok: false,

      code: "CANCELAMENTO_CONSULTA_ERRO",
    });
  }
}