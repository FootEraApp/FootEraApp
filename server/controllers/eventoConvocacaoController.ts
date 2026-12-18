import { Response } from "express";
import { prisma } from "../prisma.js";
import type { AuthenticatedRequest } from "../middlewares/auth.js";
import {
  NotificacaoTipo,
  type Prisma,
} from "@prisma/client";
import { criarNotificacaoEEnviarPush } from "./notificacoesController.js";
import {
  getActiveContext,
} from "../services/activeContext.js";
import {
  canPermission,
} from "../services/permissions.js";
import {
  tipoEventoPermiteConvocacao,
} from "../utils/eventosConvocacao.js";
import {
  executarTransacaoAutorizacao,
} from "../services/transacaoAutorizacaoService.js";
import {
  listarAtletasAutorizadosParaConvocacao,
} from "../services/responsavelPermissoes.service.js";
import {
  registrarNotificacoesConvocacaoResponsaveisTx,
  distribuirNotificacoesAlteracao,
} from "../services/eventoNotificacaoAlteracaoService.js";

function uniq(ids: string[]) {
  return Array.from(new Set(ids.filter(Boolean).map(String)));
}

function labelPosicao(pos?: string) {
  const p = String(pos || "").toUpperCase();
  const map: Record<string, string> = {
    GOL: "GOL",
    LD: "LD",
    LE: "LE",
    ZD: "ZAG",
    ZC: "ZAG",
    ZE: "ZAG",
    VOL1: "VOL",
    VOL2: "VOL",
    MC1: "MC",
    MC2: "MC",
    MEI: "MEI",
    MEI_D: "MEI",
    MEI_E: "MEI",
    MD: "MD",
    ME: "ME",
    PD: "PD",
    PE: "PE",
    SA: "SA",
    CA: "CA",
  };
  return map[p] || p;
}

async function podeGerenciarConvocacao(
  req: AuthenticatedRequest,
  eventoId: string,
  turmaId: string,
  db: Prisma.TransactionClient = prisma,
) {
  const usuarioId =
    String(
      req.userId ||
        req.user?.id ||
        ""
    ).trim();

  if (!usuarioId) {
    return false;
  }

  const isAdmin = await canPermission(
    usuarioId,
    "VER_ADMIN",
    db,
  );

  const activeContext =
    await getActiveContext(
      usuarioId, db,
    );

  if (!activeContext && !isAdmin) {
    return false;
  }

  const podeGerenciarTurma =
    await canPermission(
      usuarioId,
      "GERENCIAR_TURMA",
      db,
    );

  if (!podeGerenciarTurma && !isAdmin) {
    return false;
  }

  const [
    evento,
    turma,
  ] =
    await Promise.all([
      db.evento.findUnique({
        where: {
          id:
            eventoId,
        },

        select: {
          arquivadoEm: true,
          status: true,

          tipo: true,
          aulaAoVivoId: true,

          creatorTipo: true,
          organizacaoId: true,
          creatorUsuarioId:
            true,

          clubeId:
            true,

          escolinhaId:
            true,

          federacaoId:
            true,

          marcaId:
            true,

          clube: {
            select: {
              usuarioId:
                true,
            },
          },

          escolinha: {
            select: {
              usuarioId:
                true,
            },
          },

          federacao: {
            select: {
              usuarioId:
                true,
            },
          },

          marca: {
            select: {
              usuarioId:
                true,
            },
          },
        },
      }),

      db.turma.findUnique({
        where: {
          id:
            turmaId,
        },

        select: {
          id: true,
          ativo: true,
          organizacaoId: true,
          clubeId:
            true,

          escolinhaId:
            true,
          clube: {
            select: {
              usuarioId:
                true,
            },
          },

          escolinha: {
            select: {
              usuarioId:
                true,
            },
          },

          professores: {
            select: {
              professor: {
                select: {
                  usuarioId:
                    true,
                },
              },
            },
          },
        },
      }),
    ]);

  if (
    !evento ||
    !turma ||
    !turma.ativo ||
    evento.arquivadoEm ||
    evento.status !== "ABERTO" ||
    evento.aulaAoVivoId ||
    !tipoEventoPermiteConvocacao(
      evento.tipo
    )
  ) {
    return false;
  }

  let gerenciaEvento =
    false;

  if (isAdmin) {
    return true;
  }

  if (!activeContext) {
    return false;
  }

  if (
    activeContext.kind ===
      "PERSONAL"
  ) {
    const tipoPessoal =
      String(
        activeContext.tipoUsuario ||
          ""
      ).toLowerCase();

    if (
      ["creator", "professor", "olheiro"]
        .includes(tipoPessoal)
    ) {
      gerenciaEvento =
        evento.creatorUsuarioId === usuarioId &&
        String(evento.creatorTipo ?? "")
          .trim()
          .toLowerCase() === tipoPessoal &&
        evento.organizacaoId === null;
    }
  }

  if (
    activeContext.kind ===
      "ORGANIZATION"
  ) {
    const legacyId =
      String(
        activeContext
          .legacyOrganizationId ||
          ""
      ).trim();

    const organizationType =
      String(
        activeContext
          .organizationType ||
          ""
      ).toUpperCase();

    if (
      !activeContext.organizationId ||
      !legacyId ||
      evento.organizacaoId !==
        activeContext.organizationId
    ) {
      return false;
    }

    if (
      organizationType ===
        "CLUBE"
    ) {
      gerenciaEvento =
        evento.clubeId ===
        legacyId;
    }

    if (
      organizationType ===
        "ESCOLA"
    ) {
      gerenciaEvento =
        evento.escolinhaId ===
        legacyId;
    }

    if (
      organizationType ===
        "FEDERACAO"
    ) {
      gerenciaEvento =
        evento.federacaoId ===
        legacyId;
    }

    if (
      organizationType ===
        "MARCA"
    ) {
      gerenciaEvento =
        evento.marcaId ===
        legacyId;
    }
  }

  let gerenciaTurma =
  false;

  if (activeContext.kind === "PERSONAL") {
    const tipoPessoal = String(
      activeContext.tipoUsuario ?? ""
    )
      .trim()
      .toLowerCase();

    if (tipoPessoal === "professor") {
      gerenciaTurma = turma.professores.some(
        (vinculo) =>
          vinculo.professor.usuarioId === usuarioId
      );
    }
  }

  if (
    activeContext.kind ===
      "ORGANIZATION"
  ) {
    const legacyId =
      String(
        activeContext
          .legacyOrganizationId ||
          ""
      ).trim();

    const organizationType =
      String(
        activeContext
          .organizationType ||
          ""
      ).toUpperCase();

    if (
      !legacyId ||
      !activeContext.organizationId ||
      turma.organizacaoId !==
        activeContext.organizationId
    ) {
      return false;
    }

    if (
      organizationType ===
        "CLUBE"
    ) {
      gerenciaTurma =
        turma.clubeId ===
        legacyId;
    }

    if (
      organizationType ===
        "ESCOLA"
    ) {
      gerenciaTurma =
        turma.escolinhaId ===
        legacyId;
    }
  }

  return (
    gerenciaEvento &&
    gerenciaTurma
  );
}

export async function getConvocacaoEvento(req: AuthenticatedRequest, res: Response) {
  try {
    const { eventoId } = req.params;
    const turmaId = String(req.query.turmaId || "");

    if (!eventoId) return res.status(400).json({ error: "eventoId obrigatório" });
    if (!turmaId) return res.status(400).json({ error: "turmaId obrigatório" });

    const permitido =
      await podeGerenciarConvocacao(
        req,
        eventoId,
        turmaId
      );

    if (!permitido) {
      return res.status(403).json({
        error:
          "Sem permissão para visualizar esta convocação.",
      });
    }

    const c = await prisma.eventoConvocacao.findFirst({
      where: { eventoId, turmaId },
    });

    return res.json(c ?? null);
  } catch (e) {
    console.error("getConvocacaoEvento:", e);
    return res.status(500).json({ error: "Erro ao buscar convocação" });
  }
}

export async function upsertConvocacaoEvento(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { eventoId } = req.params;

    const {
      turmaId,
      nome,
      formacao,
      escala,
      reservasIds,
    } = req.body ?? {};

    if (!eventoId) {
      return res.status(400).json({
        error: "eventoId obrigatório",
      });
    }

    if (!turmaId) {
      return res.status(400).json({
        error: "turmaId obrigatório",
      });
    }

    const permitido =
      await podeGerenciarConvocacao(
        req,
        eventoId,
        String(turmaId)
      );

    if (!permitido) {
      return res.status(403).json({
        error:
          "Sem permissão para salvar esta convocação.",
      });
    }

    if (!eventoId) return res.status(400).json({ error: "eventoId obrigatório" });
    if (!turmaId) return res.status(400).json({ error: "turmaId obrigatório" });

    const reservasRaw =
      reservasIds ??
      req.body?.reservas ??
      [];

    if (
      !Array.isArray(reservasRaw) ||
      reservasRaw.some(
        id => typeof id !== "string" || !id.trim()
      )
    ) {
      return res.status(400).json({
        code: "RESERVAS_INVALIDOS",
        message:
          "Informe identificadores válidos dos atletas reservas.",
      });
    }

    const reservas = uniq(
      reservasRaw.map(id => id.trim())
    );

    if (reservas.length !== reservasRaw.length) {
      return res.status(400).json({
        code: "RESERVA_DUPLICADO",
        message:
          "O mesmo atleta não pode ser reservado duas vezes.",
      });
    }

    if (reservas.length > 11) {
      return res.status(400).json({ error: "Reservas não pode passar de 11." });
    }

    if (
      !escala ||
      typeof escala !== "object" ||
      Array.isArray(escala)
    ) {
      return res.status(400).json({
        code: "ESCALA_INVALIDA",
        message: "Informe uma escalação válida.",
      });
    }

    const escalaObj: Record<string, string | null> =
      Object.create(null);

    for (const [posicao, atletaId] of Object.entries(escala)) {
      if (atletaId === null || atletaId === "") {
        escalaObj[posicao] = null;
        continue;
      }

      if (
        typeof atletaId !== "string" ||
        !atletaId.trim()
      ) {
        return res.status(400).json({
          code: "ATLETAS_INVALIDOS",
          message:
            "Informe identificadores válidos de atletas.",
        });
      }

      escalaObj[posicao] = atletaId.trim();
    }

    const titularesRaw = Object.values(escalaObj)
      .filter((id): id is string => id !== null);

    const titularesIds = uniq(titularesRaw);

    if (titularesRaw.length !== titularesIds.length) {
      return res.status(400).json({
        code: "ATLETA_DUPLICADO",
        message:
          "O mesmo atleta não pode ocupar duas posições na escalação.",
      });
    }

    if (titularesIds.length !== 11) {
      return res.status(400).json({ error: `Titulares precisam ser exatamente 11. Atual: ${titularesIds.length}` });
    }

    const dup = reservas.filter((id) => titularesIds.includes(id));
    if (dup.length) {
      return res.status(400).json({ error: "Um atleta não pode ser titular e reserva ao mesmo tempo." });
    }

    const posByAtleta: Record<string, string> = {};

    for (const [pos, atletaId] of Object.entries(escalaObj)) {
      if (atletaId) {
        posByAtleta[String(atletaId).trim()] = String(pos);
      }
    }

    const actorConvocacaoId = String(
      req.userId ||
      req.user?.id ||
      ""
    ).trim();

    if (!actorConvocacaoId) {
      return res.status(401).json({
        error: "Não autenticado",
      });
    }

    const {
      evento,
      saved,
      notificacoesResponsaveisIds,
    } = await executarTransacaoAutorizacao(async tx => {
        const autorizado =
          await podeGerenciarConvocacao(
            req,
            eventoId,
            String(turmaId),
            tx,
          );

        if (!autorizado) {
          throw new Error(
            "CONVOCACAO_PERMISSAO_ALTERADA"
          );
        }

        await tx.$queryRaw`
          SELECT "id"
          FROM "Evento"
          WHERE "id" = ${eventoId}
          FOR UPDATE
        `;

        const evento = await tx.evento.findUnique({
          where: {
            id: eventoId,
          },
        });

        if (!evento) {
          throw new Error("EVENTO_NOT_FOUND");
        }

        if (
          evento.arquivadoEm ||
          evento.status !== "ABERTO" ||
          evento.aulaAoVivoId ||
          !tipoEventoPermiteConvocacao(
            evento.tipo
          )
        ) {
          throw new Error(
            "EVENTO_NAO_CONVOCAVEL"
          );
        }

        const turmaAtual = await tx.turma.findUnique({
          where: {
            id: String(turmaId),
          },
          select: {
            id: true,
            ativo: true,
          },
        });

        if (!turmaAtual || !turmaAtual.ativo) {
          throw new Error("TURMA_INDISPONIVEL");
        }

        const idsConvocados = [
          ...titularesIds,
          ...reservas,
        ];

        const atletasConvocados =
          await tx.atleta.findMany({
            where: {
              id: {
                in: idsConvocados,
              },
            },
            select: {
              id: true,
              usuarioId: true,
            },
          });

        if (
          atletasConvocados.length !==
          idsConvocados.length
        ) {
          throw new Error("ATLETAS_INVALIDOS");
        }

        const membrosTurma =
          await tx.turmaUsuario.findMany({
            where: {
              turmaId: String(turmaId),
            },
            select: {
              usuarioId: true,
            },
          });

        const usuariosDaTurma = new Set(
          membrosTurma.map(membro => membro.usuarioId)
        );

        if (
          atletasConvocados.some(
            atleta =>
              !usuariosDaTurma.has(atleta.usuarioId)
          )
        ) {
          throw new Error("ATLETA_FORA_DA_TURMA");
        }

        const saved =
          await tx.eventoConvocacao.upsert({
            where: {
              eventoId_turmaId: {
                eventoId,
                turmaId,
              },
            },

            create: {
              eventoId,
              turmaId,
              nome: nome || "Convocação",
              formacao: formacao || null,
              escala: escalaObj,
              reservasIds: reservas,
            },

            update: {
              nome: nome || "Convocação",
              formacao: formacao || null,
              escala: escalaObj,
              reservasIds: reservas,
            },
          });

        const convocadosDesejados = [
          ...titularesIds.map(id => ({
            atletaId: id,
            tipo: "TITULAR" as const,
            posicao: posByAtleta[id] || null,
          })),

          ...reservas.map(id => ({
            atletaId: id,
            tipo: "RESERVA" as const,
            posicao: null,
          })),
        ];

        const idsConvocadosDesejados = [
          ...new Set(
            convocadosDesejados.map(
              convocado => convocado.atletaId
            )
          ),
        ];

        // Remove somente quem saiu da convocação.
        await tx.eventoConvocado.deleteMany({
          where: {
            eventoId,
            turmaId,
            atletaId: {
              notIn: idsConvocadosDesejados,
            },
          },
        });

        // Preserva o status dos atletas que continuam convocados.
        for (const convocado of convocadosDesejados) {
          await tx.eventoConvocado.upsert({
            where: {
              eventoId_turmaId_atletaId: {
                eventoId,
                turmaId,
                atletaId: convocado.atletaId,
              },
            },

            create: {
              eventoId,
              turmaId,
              atletaId: convocado.atletaId,
              tipo: convocado.tipo,
              posicao: convocado.posicao,
              status: "PENDENTE",
            },
            update: {
              tipo: convocado.tipo,
              posicao: convocado.posicao,
            },
          });
        }

        const notificacoesResponsaveisIds =
          await registrarNotificacoesConvocacaoResponsaveisTx(
            tx,
            {
              eventoId,

              turmaId: String(turmaId),

              actorId: actorConvocacaoId,
            }
          );

        return {
          evento,
          saved,
          notificacoesResponsaveisIds,
        };
      });

    await distribuirNotificacoesAlteracao(
      notificacoesResponsaveisIds
    );

    const convocadosAtivos =
      await prisma.eventoConvocado.findMany({
        where: {
          eventoId,

          turmaId,

          status: {
            in: [
              "PENDENTE",
              "CONFIRMADO",
            ],
          },
        },

        select: {
          atletaId: true,
        },
      });

    const allIds = convocadosAtivos.map(
      convocado => convocado.atletaId
    );

    const atletas = await prisma.atleta.findMany({
      where: {
        id: {
          in: allIds,
        },
      },

      select: {
        id: true,
        usuarioId: true,
      },
    });

    const inicioStr = evento.dataEvento ? new Date(evento.dataEvento as any).toLocaleString("pt-BR") : "";
    const linkEvento =
      `/evento/${encodeURIComponent(
        eventoId
      )}`;

    const deId = String(req.userId || req.user?.id || "").trim();
    if (!deId) return res.status(401).json({ error: "Não autenticado" });

    const msgTag = `[CONVOCACAO_EVENTO:${eventoId}:${turmaId}]`;

    const notifs = atletas.map((a) => {
      const isReserva = reservas.includes(a.id);
      const posRaw = isReserva ? "RESERVA" : (posByAtleta[a.id] || "TITULAR");
      const posKey = posByAtleta[a.id];
      const pos = isReserva ? "Reserva" : (posKey ? `Titular (${labelPosicao(posKey)})` : "Titular");

      return {
        usuarioId: a.usuarioId,
        titulo: `Convocação: ${evento.titulo}`,
        mensagem:
          `Você foi convocado para o evento "${evento.titulo}" como ${pos}.` +
          (inicioStr ? ` Data/Hora: ${inicioStr}.` : "") +
          ` Acesse: ${linkEvento}`,
        link: linkEvento,
      };
    });

    await prisma.notificacao.deleteMany({
      where: {
        tipo: NotificacaoTipo.CONVOCACAO,
        agrupamentoKey: null,
        usuarioId: {
          in:
            atletas.map(
              (a) =>
                a.usuarioId
            ),
        },

        OR: [
          {
            link:
              `/eventos/${eventoId}`,
          },
          {
            link:
              linkEvento,
          },
        ],
      },

    });

    await Promise.allSettled(
      notifs
        .filter((n) => !!n.usuarioId)
        .map((n) =>
          criarNotificacaoEEnviarPush({
            usuarioId: n.usuarioId,
            actorId: deId,
            tipo: NotificacaoTipo.CONVOCACAO,
            titulo: n.titulo,
            mensagem: n.mensagem,
            link: n.link,
          })
        )
    );

    await prisma.mensagem.deleteMany({
      where: {
        paraId: { in: atletas.map((a) => a.usuarioId) },
        conteudo: { contains: msgTag },
      },
    });

    await prisma.mensagem.createMany({
      data: atletas.map((a) => {
        const isReserva = reservas.includes(a.id);
        const posKey = isReserva ? null : posByAtleta[a.id];
        const posLabel = isReserva ? "Reserva" : (posKey ? `Titular (${labelPosicao(posKey)})` : "Titular");

        const conteudo =
          `${msgTag}\n` +
          `📣 Convocação: ${evento.titulo}\n` +
          `✅ Você foi convocado como ${posLabel}.` +
          (inicioStr ? `\n🗓️ Data/Hora: ${inicioStr}` : "") +
          `\n🔗 Link: ${linkEvento}`;

        return {
          deId,
          paraId: a.usuarioId,
          conteudo,
          tipo: "NORMAL" as const,
          atletaId: a.id,
        };
      }),
    });

    return res.json(saved);
  } catch (e) {
    if (
      e instanceof Error &&
      e.message === "CONVOCACAO_PERMISSAO_ALTERADA"
    ) {
      return res.status(403).json({
        code: "CONVOCACAO_PERMISSAO_ALTERADA",
        message:
          "Você não possui mais permissão para gerenciar esta convocação.",
      });
    }

    if (
      typeof e === "object" &&
      e !== null &&
      "code" in e &&
      e.code === "P2034"
    ) {
      return res.status(409).json({
        code: "AUTHORIZATION_CONFLICT",
        message:
          "Os dados foram alterados simultaneamente. Atualize a página e tente novamente.",
      });
    }

    if (
      e instanceof Error &&
      e.message === "EVENTO_NOT_FOUND"
    ) {
      return res.status(404).json({
        error: "Evento não encontrado.",
      });
    }

    if (
      e instanceof Error &&
      e.message === "EVENTO_NAO_CONVOCAVEL"
    ) {
      return res.status(409).json({
        code: "EVENTO_NAO_CONVOCAVEL",
        message:
          "Eventos cancelados, encerrados ou apagados não aceitam novas convocações.",
      });
    }

    if (e instanceof Error) {
      if (e.message === "TURMA_INDISPONIVEL") {
        return res.status(409).json({
          code: e.message,
          message:
            "Esta turma não está disponível para convocação.",
        });
      }

      if (e.message === "ATLETAS_INVALIDOS") {
        return res.status(400).json({
          code: e.message,
          message:
            "Um ou mais atletas informados são inválidos.",
        });
      }

      if (e.message === "ATLETA_FORA_DA_TURMA") {
        return res.status(400).json({
          code: e.message,
          message:
            "Todos os convocados precisam pertencer à turma selecionada.",
        });
      }
    }

    console.error("upsertConvocacaoEvento:", e);

    return res.status(500).json({
      error: "Erro ao salvar convocação",
    });
  }
}

export async function responderMinhaConvocacao(
  req: AuthenticatedRequest,
  res: Response,
) {
  const usuarioId = String(
    req.userId ||
    req.user?.id ||
    ""
  ).trim();

  const eventoId = String(
    req.params.eventoId ?? ""
  ).trim();

  const turmaId = String(
    req.params.turmaId ?? ""
  ).trim();

  const resposta = String(
    req.body?.status ?? ""
  ).trim().toUpperCase();

  const atletaIdSolicitado =
    String(
      req.body?.atletaId ?? ""
    ).trim();

  if (!usuarioId) {
    return res.status(401).json({
      ok: false,
      message: "Não autenticado.",
    });
  }

  if (
    !eventoId ||
    !turmaId ||
    (
      resposta !== "CONFIRMADO" &&
      resposta !== "RECUSADO"
    )
  ) {
    return res.status(400).json({
      ok: false,

      code: "CONVOCACAO_RESPOSTA_INVALIDA",

      message: "Resposta inválida.",
    });
  }

  const statusResposta:
    "CONFIRMADO" | "RECUSADO" =
      resposta;

  try {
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
                blockedAt: true,
                deletedAt: true,
                tokenVersion: true,
              },
            });

          if (
            !usuario ||
            usuario.status !== "ATIVO" ||
            !usuario.verified ||
            usuario.blockedAt ||
            usuario.deletedAt ||
            !Number.isSafeInteger(
              res.locals.tokenVersionAutenticada
            ) ||
            usuario.tokenVersion !==
              res.locals.tokenVersionAutenticada
          ) {
            throw new Error(
              "CONVOCACAO_AUTH_INVALIDA"
            );
          }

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

              select: {
                id: true,
                tipo: true,
                status: true,
                dataEvento: true,
                arquivadoEm: true,
                aulaAoVivoId: true,
              },
            });

          if (
            !evento ||
            evento.arquivadoEm ||
            evento.status !== "ABERTO" ||
            evento.aulaAoVivoId ||
            evento.dataEvento <= new Date() ||
            !tipoEventoPermiteConvocacao(
              evento.tipo
            )
          ) {
            throw new Error(
              "CONVOCACAO_INDISPONIVEL"
            );
          }

          const atletasAutorizados =
            await listarAtletasAutorizadosParaConvocacao(
              usuarioId,
              tx
            );

          const atletaIdEfetivo =
            atletaIdSolicitado ||
            (
              atletasAutorizados.length === 1
                ? atletasAutorizados[0]
                : ""
            );

          if (
            !atletaIdEfetivo ||
            !atletasAutorizados.includes(
              atletaIdEfetivo
            )
          ) {
            throw new Error(
              "CONVOCACAO_ATLETA_NAO_AUTORIZADO"
            );
          }

          const convocacao =
            await tx.eventoConvocado.findUnique({
              where: {
                eventoId_turmaId_atletaId: {
                  eventoId,
                  turmaId,
                  atletaId: atletaIdEfetivo,
                },
              },
            });

          if (!convocacao) {
            throw new Error(
              "CONVOCACAO_NAO_ENCONTRADA"
            );
          }

          if (
            convocacao.status === statusResposta
          ) {
            return {
              ok: true,

              idempotente: true,

              convocacaoId: convocacao.id,

              status: convocacao.status,
            };
          }

          const atualizada =
            await tx.eventoConvocado.updateMany({
              where: {
                id: convocacao.id,

                status: convocacao.status,
              },

              data: {
                status: statusResposta,
              },
            });

          if (atualizada.count !== 1) {
            throw new Error(
              "CONVOCACAO_RESPOSTA_CONCORRENTE"
            );
          }

          return {
            ok: true,

            idempotente: false,

            convocacaoId: convocacao.id,

            status: statusResposta,
          };
        }
      );

    return res.json(resultado);

  } catch (erro) {
    const code =
      erro instanceof Error
        ? erro.message
        : "CONVOCACAO_ERRO";

    if (
      code === "CONVOCACAO_AUTH_INVALIDA" ||
      code === "CONVOCACAO_ATLETA_NAO_AUTORIZADO"
    ) {
      return res.status(403).json({
        ok: false,
        code,
        message: "Você não possui autorização para responder a esta convocação.",
      });
    }

    if (
      code === "CONVOCACAO_ATLETA_NAO_ENCONTRADO" ||
      code === "CONVOCACAO_NAO_ENCONTRADA"
    ) {
      return res.status(404).json({
        ok: false,
        code,
        message: "Convocação não encontrada.",
      });
    }

    if (
      code === "CONVOCACAO_INDISPONIVEL" ||
      code === "CONVOCACAO_RESPOSTA_CONCORRENTE" ||
      (
        typeof erro === "object" &&
        erro !== null &&
        "code" in erro &&
        erro.code === "P2034"
      )
    ) {
      return res.status(409).json({
        ok: false,
        code,
        message:
          "Não foi possível responder à convocação neste momento.",
      });
    }

    console.error(
      "[CONVOCACAO_RESPOSTA]",
      erro
    );

    return res.status(500).json({
      ok: false,

      code: "CONVOCACAO_ERRO",

      message:
        "Não foi possível responder à convocação.",
    });
  }
}

export async function listarMinhasConvocacoesEvento(
  req: AuthenticatedRequest,
  res: Response,
) {
  const usuarioId = String(
    req.userId ||
    req.user?.id ||
    ""
  ).trim();

  const eventoId = String(
    req.params.eventoId ?? ""
  ).trim();

  if (!usuarioId) {
    return res.status(401).json({
      ok: false,
    });
  }

  if (!eventoId) {
    return res.status(400).json({
      ok: false,
      code: "EVENTO_INVALIDO",
    });
  }

  try {
    const atletasAutorizados =
      await listarAtletasAutorizadosParaConvocacao(
        usuarioId
      );

    if (atletasAutorizados.length === 0) {
      return res.json({
        ok: true,
        convocacoes: [],
      });
    }

    const convocacoes =
      await prisma.eventoConvocado.findMany({
        where: {
          eventoId,
          atletaId: {
            in: atletasAutorizados,
          },
        },

        select: {
          id: true,
          atletaId: true,
          eventoId: true,
          turmaId: true,
          tipo: true,
          posicao: true,
          status: true,
        },
      });

    const atletas =
      await prisma.atleta.findMany({
        where: {
          id: {
            in: atletasAutorizados,
          },
        },

        select: {
          id: true,

          usuario: {
            select: {
              nome: true,
            },
          },
        },
      });

    const nomesAtletas = new Map(
      atletas.map(atleta => [
        atleta.id,
        atleta.usuario.nome,
      ])
    );

    return res.json({
      ok: true,
      convocacoes: convocacoes.map(
        convocacao => ({
          ...convocacao,
          nomeAtleta:
            nomesAtletas.get(
              convocacao.atletaId
            ) ?? "Atleta",
        })
      ),
    });
  } catch (erro) {
    console.error(
      "[MINHAS_CONVOCACOES]",
      erro
    );

    return res.status(500).json({
      ok: false,
      code: "CONVOCACAO_CONSULTA_ERRO",
    });
  }
}