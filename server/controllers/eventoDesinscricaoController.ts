import type {
  Request,
  Response,
} from "express";
import type { Prisma } from "@prisma/client";
import {
  executarTransacaoAutorizacao,
} from "../services/transacaoAutorizacaoService.js";
import {
  obterMeuConviteLiveTx,
} from "../services/liveConvidadosService.js";

type AuthRequest = Request & {
  userId?: string;

  user?: {
    id?: string;
  };
};

class DesinscricaoError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function cancelarInscricao(
  req: AuthRequest,
  res: Response,
  tipo: "EVENTO" | "LIVE",
) {
  const usuarioId = String(
    req.userId ||
    req.user?.id ||
    ""
  ).trim();

  const id = String(
    req.params.id || ""
  ).trim();

  if (!usuarioId) {
    return res.status(401).json({
      message: "Não autenticado.",
    });
  }

  if (!id) {
    return res.status(400).json({
      message: "Identificador inválido.",
    });
  }

  try {
    const resultado =
      await executarTransacaoAutorizacao(
        async tx => {
          const agora = new Date();

          const tokenVersionAutenticada =
            res.locals.tokenVersionAutenticada;

          await tx.$queryRaw`
            SELECT "id"
            FROM "Usuario"
            WHERE "id" = ${usuarioId}
            FOR SHARE
            `;

          const usuarioAtual =
            await tx.usuario.findUnique({
                where: {
                id: usuarioId,
                },

                select: {
                id: true,
                tokenVersion: true,
                blockedAt: true,
                deletedAt: true,
                verified: true,
                status: true,
                },
            });

            if (
            !usuarioAtual ||
            usuarioAtual.deletedAt ||
            usuarioAtual.blockedAt ||
            !usuarioAtual.verified ||
            usuarioAtual.status !== "ATIVO" ||
            !Number.isSafeInteger(tokenVersionAutenticada) ||
            usuarioAtual.tokenVersion !== tokenVersionAutenticada
            ) {
            throw new DesinscricaoError(
                403,

                "DESINSCRICAO_AUTH_INVALIDA",

                "Sua autenticação não está mais disponível. Entre novamente."
            );
            }

          let eventoId: string | null =
            tipo === "EVENTO" ? id : null;

          let aulaId: string | null =
            tipo === "LIVE" ? id : null;

          if (aulaId) {
            const vinculo =
              await tx.evento.findUnique({
                where: {
                  aulaAoVivoId: aulaId,
                },

                select: {
                  id: true,
                },
              });

            eventoId =
              vinculo?.id ?? null;
          }

          // Ordem consistente: Evento antes da Aula.
          if (eventoId) {
            await tx.$queryRaw`
              SELECT "id"
              FROM "Evento"
              WHERE "id" = ${eventoId}
              FOR UPDATE
            `;
          }

          const evento = eventoId
            ? await tx.evento.findUnique({
                where: {
                  id: eventoId,
                },
              })
            : null;

          if (tipo === "EVENTO" && !evento) {
            throw new DesinscricaoError(
              404,
              "EVENTO_NAO_ENCONTRADO",
              "Evento não encontrado."
            );
          }

          if (evento?.aulaAoVivoId) {
            aulaId =
              evento.aulaAoVivoId;
          }

          if (aulaId) {
            await tx.$queryRaw`
              SELECT "id"
              FROM "AulaAoVivo"
              WHERE "id" = ${aulaId}
              FOR UPDATE
            `;
          }

          const aula = aulaId
            ? await tx.aulaAoVivo.findUnique({
                where: {
                  id: aulaId,
                },
              })
            : null;

          if (aulaId && !aula) {
            throw new DesinscricaoError(
              404,
              "LIVE_NAO_ENCONTRADA",
              "Live não encontrada."
            );
          }

          if (
            evento &&
            (
              evento.arquivadoEm ||
              evento.status !== "ABERTO" ||
              evento.dataEvento <= agora
            )
          ) {
            throw new DesinscricaoError(
              409,
              "EVENTO_NAO_CANCELAVEL",
              "O evento não permite mais cancelar a inscrição."
            );
          }

          if (
            aula &&
            (
              aula.arquivadoEm ||
              aula.status !== "AGENDADA" ||
              aula.iniciouEm ||
              aula.dataInicio <= agora
            )
          ) {
            throw new DesinscricaoError(
              409,
              "LIVE_NAO_CANCELAVEL",
              "A live não permite mais cancelar a inscrição."
            );
          }

          if (
            aula &&
            (
              aula.metodologiaId ||
              aula.metodologiaAvulsaId ||
              aula.estruturaId ||
              aula.estruturaAvulsaId ||
              aula.itemId ||
              aula.itemAvulsaId
            )
          ) {
            throw new DesinscricaoError(
              409,
              "LIVE_VINCULADA_METODOLOGIA",
              "Esta aula possui acesso vinculado à metodologia."
            );
          }

          const planos = [
            ...(eventoId
              ? [`EVENTO:${eventoId}`]
              : []),

            ...(aulaId
              ? [`AULA_AO_VIVO:${aulaId}`]
              : []),
          ];

          const recursosIds = [
            eventoId,
            aulaId,
            ].filter(
            (valor): valor is string =>
                typeof valor === "string" &&
                valor.length > 0
            );

            const filtrosBundle: Prisma.PagamentoWhereInput[] =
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

          const pagamento =
            await tx.pagamento.findFirst({
              where: {
                usuarioId,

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
                        recursoId: {
                        in: recursosIds,
                        },
                    },
                    },
                },
                ],

                status: {
                  in: [
                    "APROVADO",
                    "PENDENTE",
                  ],
                },
                reembolsadoEm: null,
              },

              select: {
                id: true,
              },
            });

          if (
            pagamento ||
            Number(
              evento?.valorInscricao ?? 0
            ) > 0 ||
            aula?.acessoPago ||
            Number(
              aula?.precoAcesso ?? 0
            ) > 0
          ) {
            throw new DesinscricaoError(
              409,
              "CANCELAMENTO_FINANCEIRO_NECESSARIO",
              "Esta inscrição exige tratamento financeiro."
            );
          }

          const inscricao = eventoId
            ? await tx.inscricaoEvento.findUnique({
                where: {
                  eventoId_usuarioId: {
                    eventoId,
                    usuarioId,
                  },
                },
              })
            : null;

          const acesso = aulaId
            ? await tx.aulaAoVivoAcesso.findUnique({
                where: {
                  aulaAoVivoId_usuarioId: {
                    aulaAoVivoId: aulaId,
                    usuarioId,
                  },
                },
              })
            : null;

          const meuConviteLive =
            aulaId
                ? await obterMeuConviteLiveTx(
                    tx,
                    aulaId,
                    usuarioId,
                )
                : null;

            if (
            inscricao?.convidadoPorId ||
            (
                meuConviteLive &&
                meuConviteLive.status !== "RECUSADO"
            )
            ) {
            throw new DesinscricaoError(
              409,
              "PARTICIPACAO_POR_CONVITE",
              "Esta participação está vinculada a um convite."
            );
          }

          if (
            acesso &&
            acesso.status === "ATIVO" &&
            (
              acesso.origem !== "GRATUITO" ||
              Number(
                acesso.valorPago ?? 0
              ) !== 0
            )
          ) {
            throw new DesinscricaoError(
              409,
              "ACESSO_NAO_GRATUITO",
              "O acesso não permite cancelamento gratuito."
            );
          }

          if (
            inscricao &&
            ![
              "PENDENTE",
              "CONFIRMADA",
              "CANCELADA",
            ].includes(inscricao.status)
          ) {
            throw new DesinscricaoError(
              409,
              "HISTORICO_PARTICIPACAO",
              "O histórico de participação não pode ser cancelado."
            );
          }

          if (
            acesso &&
            ![
                "ATIVO",
                "CANCELADO_INSCRICAO",
            ].includes(acesso.status)
            ) {
            throw new DesinscricaoError(
                409,

                "ACESSO_NAO_CANCELAVEL",

                "O estado atual do acesso não permite cancelar a inscrição."
            );
            }

          if (!inscricao && !acesso) {
            throw new DesinscricaoError(
              404,
              "INSCRICAO_NAO_ENCONTRADA",
              "Você não possui uma inscrição interna."
            );
          }

          const inscricaoJaCancelada =
            !inscricao ||
            inscricao.status === "CANCELADA";

            const acessoJaCancelado =
            !acesso ||
            acesso.status === "CANCELADO_INSCRICAO";

            if (
            inscricaoJaCancelada &&
            acessoJaCancelado
            ) {
            return {
                ok: true,

                idempotente: true,

                inscrito: false,

                inscricaoStatus: "CANCELADA",

                eventoId,

                aulaId,
            };
            }

          if (eventoId) {
            await tx.inscricaoEvento.updateMany({
              where: {
                eventoId,
                usuarioId,
                status: {
                  in: [
                    "PENDENTE",
                    "CONFIRMADA",
                  ],
                },
              },
              data: {
                status: "CANCELADA",
              },
            });
          }

          if (aulaId) {
            await tx.aulaAoVivoAcesso.updateMany({
              where: {
                aulaAoVivoId: aulaId,
                usuarioId,
                status: "ATIVO",
                origem: "GRATUITO",
                valorPago: 0,
              },
              data: {
                status:
                  "CANCELADO_INSCRICAO",
                expiraEm: agora,
              },
            });

            await tx.livePlaybackSessao.updateMany({
              where: {
                aulaAoVivoId: aulaId,
                usuarioId,
                status: "ATIVA",
              },
              data: {
                status:
                  "REVOGACAO_PENDENTE",
                expiraEm: agora,
                revogacaoSolicitadaEm:
                  agora,
                proximaTentativaEm:
                  agora,
                motivoRevogacao:
                  "INSCRICAO_CANCELADA",
              },
            });
          }

          return {
            ok: true,
            inscrito: false,
            inscricaoStatus:
              "CANCELADA",
            eventoId,
            aulaId,
            idempotente: false,
          };
        }
      );

    return res.json(resultado);

  } catch (erro) {
    if (
      erro instanceof DesinscricaoError
    ) {
      return res.status(erro.status).json({
        code: erro.code,
        message: erro.message,
      });
    }

    console.error(
      "[DESINSCRICAO]",
      erro
    );

    return res.status(500).json({
      message:
        "Não foi possível cancelar a inscrição.",
    });
  }
}

export function cancelarMinhaInscricaoEvento(
  req: AuthRequest,
  res: Response,
) {
  return cancelarInscricao(
    req,
    res,
    "EVENTO"
  );
}

export function cancelarMinhaInscricaoLive(
  req: AuthRequest,
  res: Response,
) {
  return cancelarInscricao(
    req,
    res,
    "LIVE"
  );
}