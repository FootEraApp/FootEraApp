import type { Response } from "express";
import { StatusSessaoTreinoTurma, TipoMidia, TipoOrganizacao, TipoUsuario } from "@prisma/client";
import type { AuthenticatedRequest } from "../middlewares/auth.js";
import { prisma } from "../prisma.js";
import { deleteFromS3 } from "../middlewares/s3Upload.js";
import {
  getActiveContext,
} from "../services/activeContext.js";
import {
  canPermission,
} from "../services/permissions.js";
import {
  janelaDiaTreino,
  verificarLimiteDiarioNaTransacao,
  registrarRealizacaoDiaria,
  respostaErroLimiteDiario,
} from "../services/limiteDiarioTreinos.service.js";
import {
  recomputePontuacaoAtleta,
} from "../services/recomputePontuacao.js";
import { serializarBigInt } from "../utils/serializarBigInt.js";
import {
  calcularTempoAtivoMs,
  calcularDuracaoSegundos,
  prepararPausa,
  prepararRetomada,
} from "../services/tempoAtivoTreino.service.js";

type EscopoSessao = {
  usuarioId: string;

  isAdmin: boolean;

  professorId:
    string | null;

  clubeId:
    string | null;

  escolinhaId:
    string | null;
};

async function resolverEscopoSessao(
  req: AuthenticatedRequest
): Promise<EscopoSessao> {
  const usuarioId =
    String(
      req.userId ??
      (req as any).user?.id ??
      (req as any).authUser?.id ??
      ""
    ).trim();

  if (!usuarioId) {
    const err: any =
      new Error(
        "Usuário não autenticado."
      );

    err.status = 401;

    throw err;
  }

  const isAdmin =
    await canPermission(
      usuarioId,
      "VER_ADMIN"
    );

  if (isAdmin) {
    return {
      usuarioId,
      isAdmin: true,

      professorId:
        null,

      clubeId:
        null,

      escolinhaId:
        null,
    };
  }

  const contexto =
    await getActiveContext(
      usuarioId
    );

  if (!contexto) {
    const err: any =
      new Error(
        "Nenhum contexto ativo válido."
      );

    err.status = 403;

    throw err;
  }

  const podeCriarTreino =
    await canPermission(
      usuarioId,
      "CRIAR_TREINO"
    );

  if (!podeCriarTreino) {
    const err: any =
      new Error(
        "O contexto ativo não pode controlar sessões de treino."
      );

    err.status = 403;

    throw err;
  }

  /*
   * Professor pessoal.
   */
  if (
    contexto.kind ===
      "PERSONAL" &&
    contexto.tipoUsuario ===
      TipoUsuario.Professor &&
    contexto.tipoUsuarioId
  ) {
    return {
      usuarioId,
      isAdmin: false,

      professorId:
        String(
          contexto.tipoUsuarioId
        ),

      clubeId:
        null,

      escolinhaId:
        null,
    };
  }

  /*
   * Contexto de organização.
   */
  if (
    contexto.kind ===
      "ORGANIZATION" &&
    contexto
      .legacyOrganizationId
  ) {
    if (
      contexto.organizationType ===
      TipoOrganizacao.CLUBE
    ) {
      return {
        usuarioId,
        isAdmin: false,

        professorId:
          null,

        clubeId:
          String(
            contexto
              .legacyOrganizationId
          ),

        escolinhaId:
          null,
      };
    }

    if (
      contexto.organizationType ===
      TipoOrganizacao.ESCOLA
    ) {
      return {
        usuarioId,
        isAdmin: false,

        professorId:
          null,

        clubeId:
          null,

        escolinhaId:
          String(
            contexto
              .legacyOrganizationId
          ),
      };
    }
  }

  const err: any =
    new Error(
      "O contexto ativo não pode controlar sessões de turma."
    );

  err.status = 403;

  throw err;
}

async function assertInstrutor(
  req: AuthenticatedRequest
) {
  return resolverEscopoSessao(
    req
  );
}

async function turmaPertenceAoEscopo(
  escopo: EscopoSessao,
  turmaId: string
) {
  if (escopo.isAdmin) {
    return true;
  }

  const turma =
    await prisma.turma.findUnique({
      where: {
        id:
          turmaId,
      },

      select: {
        id: true,

        clubeId:
          true,

        escolinhaId:
          true,

        professores: {
          select: {
            professorId:
              true,
          },
        },
      },
    });

  if (!turma) {
    return false;
  }

  if (
    escopo.clubeId
  ) {
    return (
      turma.clubeId ===
      escopo.clubeId
    );
  }

  if (
    escopo.escolinhaId
  ) {
    return (
      turma.escolinhaId ===
      escopo.escolinhaId
    );
  }

  if (
    escopo.professorId
  ) {
    return turma.professores.some(
      (item) =>
        item.professorId ===
        escopo.professorId
    );
  }

  return false;
}

async function treinoPertenceAoEscopo(
  escopo: EscopoSessao,
  treinoId: string
) {
  if (escopo.isAdmin) {
    return true;
  }

  const treino =
    await prisma
      .treinoProgramado
      .findUnique({
        where: {
          id:
            treinoId,
        },

        select: {
          id: true,

          professorId:
            true,

          clubeId:
            true,

          escolinhaId:
            true,

          professores: {
            select: {
              professorId:
                true,
            },
          },
        },
      });

  if (!treino) {
    return false;
  }

  if (
    escopo.clubeId
  ) {
    return (
      treino.clubeId ===
      escopo.clubeId
    );
  }

  if (
    escopo.escolinhaId
  ) {
    return (
      treino.escolinhaId ===
      escopo.escolinhaId
    );
  }

  if (
    escopo.professorId
  ) {
    return (
      treino.professorId ===
        escopo.professorId ||
      treino.professores.some(
        (item) =>
          item.professorId ===
          escopo.professorId
      )
    );
  }

  return false;
}

async function podeGerenciarSessao(
  params: {
    escopo:
      EscopoSessao;

    sessaoId:
      string;
  }
) {
  const {
    escopo,
    sessaoId,
  } = params;

  if (
    escopo.isAdmin
  ) {
    return true;
  }

  const sessao =
    await prisma
      .sessaoTreinoTurma
      .findUnique({
        where: {
          id:
            sessaoId,
        },

        select: {
          id:
            true,

          turmaId:
            true,
        },
      });

  if (!sessao) {
    return false;
  }

  return turmaPertenceAoEscopo(
    escopo,
    sessao.turmaId
  );
}

export async function usuarioPodeGerenciarSessaoTreino(
  req: AuthenticatedRequest,
  sessaoId: string
): Promise<boolean> {
  try {
    const escopo = await assertInstrutor(req);

    return await podeGerenciarSessao({
      escopo,
      sessaoId,
    });
  } catch {
    return false;
  }
}

function getTodayRangeBRT() {
  const now = new Date();
  const br = new Date(now.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));

  const y = br.getFullYear();
  const m = br.getMonth();
  const d = br.getDate();

  const start = new Date(`${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00-03:00`);
  const end = new Date(`${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}T23:59:59.999-03:00`);

  return { start, end };
}

function parseDateInput(raw?: any): Date | null {
  if (!raw) return null;

  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }

  const s = String(raw).trim();
  if (!s) return null;

  const mLocal = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (mLocal) {
    const [, Y, M, D, h, mi, sec] = mLocal;
    return new Date(`${Y}-${M}-${D}T${h}:${mi}:${sec || "00"}-03:00`);
  }

  const mDate = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mDate) {
    const [, Y, M, D] = mDate;
    return new Date(`${Y}-${M}-${D}T00:00:00-03:00`);
  }

  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export async function criarSessao(req: AuthenticatedRequest, res: Response) {
  try {
    const escopo =
      await assertInstrutor(
        req
      );

    const usuarioId =
      escopo.usuarioId;

    const { treinoProgramadoId, turmaId, dataISO, dataHoraISO } = req.body as {
      treinoProgramadoId: string;
      turmaId: string;
      dataISO?: string;
      dataHoraISO?: string;
    };

    const raw = (dataHoraISO || dataISO || "").trim();
    if (!raw) {
      return res.status(400).json({ error: "dataHoraISO (ou dataISO) é obrigatório." });
    }

    const dataBR = parseDateInput(raw);
    if (!dataBR) {
      return res.status(400).json({ error: "dataHoraISO/dataISO inválida." });
    }

    if (isNaN(dataBR.getTime())) {
      return res.status(400).json({ error: "dataHoraISO/dataISO inválida." });
    }

    if (
      !dataBR ||
      Number.isNaN(dataBR.getTime())
    ) {
      return res.status(400).json({
        error: "Data e horário inválidos.",
      });
    }

    if (dataBR.getTime() < Date.now()) {
      return res.status(400).json({
        code: "DATA_PASSADA",
        message:
          "Não é possível remarcar o treino para uma data ou horário passado.",
      });
    }

    const turma =
      await prisma.turma.findUnique({
        where: {
          id:
            turmaId,
        },
      });

    if (!turma) {
      return res.status(404).json({
        error:
          "Turma não encontrada.",
      });
    }

    const turmaPermitida =
      await turmaPertenceAoEscopo(
        escopo,
        turmaId
      );

    if (!turmaPermitida) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_MISMATCH",

        error:
          "Esta turma não pertence ao contexto ativo.",
      });
    }

    const treino = await prisma.treinoProgramado.findUnique({
      where: { id: treinoProgramadoId },
      select: {
        id: true,
        nome: true,
        professorId: true,
        clubeId: true,
        escolinhaId: true,
      },
    });

    if (!treino) {
      return res.status(404).json({ error: "Treino programado não encontrado." });
    }

    const tituloTreino = String(treino.nome ?? "Treino");

    const treinoPermitido =
      await treinoPertenceAoEscopo(
        escopo,
        treinoProgramadoId
      );

    if (!treinoPermitido) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_MISMATCH",

        error:
          "Este treino não pertence ao contexto ativo.",
      });
    }

    const treinoExercicios = await prisma.treinoProgramadoExercicio.findMany({
      where: { treinoProgramadoId },
      select: {
        ordem: true,
        repeticoes: true,
        series: true,
        duracao: true,
        descanso: true,
        exercicioId: true,
        exercicioTemporarioId: true,
        exercicioPersonalizadoId: true,
      },
    });

    const sessaoId = await prisma.$transaction(async (tx) => {
    // Serializa tentativas concorrentes para a mesma turma,
    // treino e horário, evitando agendamentos duplicados.
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${`sessao:${turmaId}:${treinoProgramadoId}`}),
        hashtext(${dataBR.toISOString()})
      )::text AS lock_result
    `;

    // Verifica novamente dentro da transação,
    // depois de adquirir o bloqueio.
    const sessaoExistente = await tx.sessaoTreinoTurma.findFirst({
      where: {
        turmaId,
        treinoProgramadoId,
        data: dataBR,
      },
      select: {
        id: true,
      },
    });

    if (sessaoExistente) {
      const erro = new Error(
        "Este treino já está agendado para esta turma neste horário."
      ) as Error & { status: number; code: string };

      erro.status = 409;
      erro.code = "SESSAO_DUPLICADA";

      throw erro;
    }
    const sessao = await tx.sessaoTreinoTurma.create({
      data: { treinoProgramadoId, turmaId, criadorId: usuarioId, data: dataBR },
    });

    const dadosExercicios = treinoExercicios.map((e, idx) => ({
      sessaoId: sessao.id,
      exercicioId: e.exercicioId ?? null,
      exercicioTemporarioId: e.exercicioTemporarioId ?? null,
      exercicioPersonalizadoId: e.exercicioPersonalizadoId ?? null,
      ordem: e.ordem ?? idx + 1,
      concluido: false,
    }));

    if (dadosExercicios.length) {
      await tx.sessaoTreinoTurmaExercicio.createMany({ data: dadosExercicios });
    }

    const turmaComMembros = await tx.turma.findUnique({
      where: { id: turmaId },
      select: {
        id: true,
        membros: {
          select: {
            usuario: {
              select: {
                atleta: { select: { id: true } },
              },
            },
          },
        },
      },
    });

    const atletaIds = (turmaComMembros?.membros ?? [])
      .map((m) => m.usuario?.atleta?.id)
      .filter((id): id is string => Boolean(id))
      .map(String);

    const atletaIdsUnicos = Array.from(new Set(atletaIds));

    if (atletaIdsUnicos.length) {
      await tx.treinoAgendado.createMany({
        data: atletaIdsUnicos.map((atletaId) => ({
          titulo: tituloTreino,
          dataTreino: dataBR,
          dataExpiracao: null,
          atletaId,
          treinoProgramadoId,
          turmaId,
          sessaoTreinoTurmaId: sessao.id,
        })),
      });
    }

    return sessao.id;
  });

    const sessaoCompleta = await prisma.sessaoTreinoTurma.findUnique({
      where: { id: sessaoId },
      include: {
        turma: true,
        treino: {
          select: {
            id: true,
            nome: true,
            pontuacao: true,
            duracao: true,
            exercicios: {
              select: {
                id: true,
                exercicioId: true,
                exercicioTemporarioId: true,
                exercicioPersonalizadoId: true,
                ordem: true,
                repeticoes: true,
                duracao:true,
                descanso: true,
                series: true,
                exercicio: {
                  select: {
                    id: true,
                    nome: true,
                    objetivo: true,
                    videoDemonstrativoUrl: true,
                  },
                },
                exercicioTemporario: {
                  select: { id: true, nome: true, descricao: true, videoDemonstrativoUrl: true },
                },
                exercicioPersonalizado: {
                  select: {
                    id: true,
                    nome: true,
                    descricao: true,
                    videoDemonstrativoUrl: true,
                    videoPosterUrl: true,
                  },
                },
              },
              orderBy: { ordem: "asc" },
            },
          },
        },
        exercicios: {
          select: {
            id: true,
            exercicioId: true,
            exercicioTemporarioId: true,
            exercicioPersonalizadoId: true,
            ordem: true,
            concluido: true,
            concluidoEm: true,
            exercicio: {
              select: {
                id: true,
                nome: true,
                objetivo: true,
                videoDemonstrativoUrl: true,
              },
            },
            exercicioTemporario: {
              select: { id: true, nome: true, descricao: true, videoDemonstrativoUrl: true },
            },
            exercicioPersonalizado: {
              select: {
                id: true,
                nome: true,
                descricao: true,
                videoDemonstrativoUrl: true,
                videoPosterUrl: true,
              },
            },
          },
          orderBy: { ordem: "asc" },
        },
      },
    });

    return res.status(201).json(
      serializarBigInt(sessaoCompleta)
    );
  } catch (err: any) {
    if (err?.code === "SESSAO_DUPLICADA") {
      return res.status(409).json({
        code: "SESSAO_DUPLICADA",
        message:
          "Este treino já está agendado para esta turma na mesma data e horário. Escolha outro horário ou outro treino.",
      });
    }

    if (err?.code === "P2002") {
      const alvo = Array.isArray(err?.meta?.target)
        ? err.meta.target.map(String)
        : [];

      const duplicataSessao =
        alvo.includes("turmaId") &&
        alvo.includes("treinoProgramadoId") &&
        alvo.includes("data");

      return res.status(409).json({
        code: duplicataSessao
          ? "SESSAO_DUPLICADA"
          : "TREINO_AGENDADO_EXISTENTE",
        message: duplicataSessao
          ? "Este treino já está agendado para esta turma na mesma data e horário."
          : "Já existe um agendamento conflitante para um ou mais atletas. Verifique os treinos existentes antes de agendar novamente.",
      });
    }

    console.error("Erro criarSessao", err);

    return res.status(err?.status || 500).json({
      error:
        err?.message ||
        "Erro ao criar sessão de treino para turma.",
    });
  }
}

export async function listarSessoesInstrutor(req: AuthenticatedRequest, res: Response) {
  try {
    const escopo =
      await assertInstrutor(
        req
      );

    const usuarioId =
      escopo.usuarioId;
    if (!usuarioId) return res.status(401).json({ error: "Usuário não autenticado." });

    const onlyToday = String(req.query.onlyToday || "") === "1";
    const { start: inicio, end: fim } = getTodayRangeBRT();

    let whereBase: any = {};

    if (onlyToday) {
      whereBase.data = { gte: inicio, lte: fim };
    }

    if (
      escopo.isAdmin
    ) {
      // Admin:
      // mantém somente os filtros
      // de data existentes.
    } else if (
      escopo.professorId
    ) {
      whereBase.turma = {
        professores: {
          some: {
            professorId:
              escopo.professorId,
          },
        },
      };
    } else if (
      escopo.clubeId
    ) {
      whereBase.turma = {
        clubeId:
          escopo.clubeId,
      };
    } else if (
      escopo.escolinhaId
    ) {
      whereBase.turma = {
        escolinhaId:
          escopo.escolinhaId,
      };
    }

    const sessoes = await prisma.sessaoTreinoTurma.findMany({
      where: whereBase,
      include: {
        turma: {
          select: {
            id: true,
            nome: true,
            categoria: true,
            clubeId: true,
            escolinhaId: true,
            professores: {
              select: {
                professorId: true,
                professor: {
                  select: {
                    id: true,
                    usuario: { select: { nome: true } },
                  },
                },
              },
            },
          },
        },
        treino: {
          select: {
            id: true,
            nome: true,
            pontuacao: true,
            duracao: true,
            clubeId: true,
            escolinhaId: true,
            professorId: true,
            exercicios: {
              select: {
                id: true,
                exercicioId: true,
                exercicioTemporarioId: true,
                exercicioPersonalizadoId: true,
                ordem: true,
                repeticoes: true,
                series: true,
                duracao: true,
                descanso: true,
                exercicio: {
                  select: {
                    id: true,
                    nome: true,
                    objetivo: true,
                    videoDemonstrativoUrl: true,
                  },
                },
                exercicioTemporario: {
                  select: { id: true, nome: true, descricao: true, videoDemonstrativoUrl: true },
                },
                exercicioPersonalizado: {
                  select: {
                    id: true,
                    nome: true,
                    descricao: true,
                    videoDemonstrativoUrl: true,
                    videoPosterUrl: true,
                  },
                },
              },
              orderBy: { ordem: "asc" },
            },
          },
        },
        exercicios: {
          select: {
            id: true,
            exercicioId: true,
            exercicioTemporarioId: true,
            exercicioPersonalizadoId: true,
            ordem: true,
            concluido: true,
            concluidoEm: true,
            exercicio: {
              select: {
                id: true,
                nome: true,
                objetivo: true,
                videoDemonstrativoUrl: true,
              },
            },
            exercicioTemporario: {
              select: { id: true, nome: true, descricao: true, videoDemonstrativoUrl: true },
            },
            exercicioPersonalizado: {
              select: {
                id: true,
                nome: true,
                descricao: true,
                videoDemonstrativoUrl: true,
                videoPosterUrl: true,
              },
            },
          },
          orderBy: { ordem: "asc" },
        },
        presencas: {
          select: {
            id: true,
            atletaId: true,
            presente: true,
            atleta: {
              select: {
                id: true,
                usuario: { select: { nome: true } },
              },
            },
          },
        },
      },
      orderBy: { data: "asc" },
    });

    const enriquecidas = sessoes.map((sessao: any) => {
      const mapaExecucao = new Map<
        string,
        {
          repeticoes: string | null;
          series: number | null;
          duracao: string | null;
          descanso: string | null;
        }
      >();

      if (sessao.treino && Array.isArray(sessao.treino.exercicios)) {
        sessao.treino.exercicios.forEach((tpe: any) => {
          const key =
            tpe.exercicioId ? `E:${String(tpe.exercicioId)}`
            : tpe.exercicioTemporarioId ? `T:${String(tpe.exercicioTemporarioId)}`
            : tpe.exercicioPersonalizadoId ? `P:${String(tpe.exercicioPersonalizadoId)}`
            : "";

          if (!key) return;

          mapaExecucao.set(key, {
            repeticoes: tpe.repeticoes != null ? String(tpe.repeticoes) : null,
            series:
              tpe.series === null || tpe.series === undefined
                ? null
                : Number(tpe.series),
            duracao: tpe.duracao != null ? String(tpe.duracao) : null,
            descanso: tpe.descanso != null ? String(tpe.descanso) : null,
          });
        });
      }

      const exerciciosComDados = (Array.isArray(sessao.exercicios) ? sessao.exercicios : []).map((se: any) => {
        const key =
          se.exercicioId ? `E:${String(se.exercicioId)}`
          : se.exercicioTemporarioId ? `T:${String(se.exercicioTemporarioId)}`
          : se.exercicioPersonalizadoId ? `P:${String(se.exercicioPersonalizadoId)}`
          : "";

        const dadosExecucao = key ? mapaExecucao.get(key) : null;

        const video =
          se.exercicio?.videoDemonstrativoUrl ??
          se.exercicioTemporario?.videoDemonstrativoUrl ??
          se.exercicioPersonalizado?.videoDemonstrativoUrl ??
          null;

        const nome =
          se.exercicio?.nome ??
          se.exercicioTemporario?.nome ??
          se.exercicioPersonalizado?.nome ??
          null;

        const detalhes =
          se.exercicio?.objetivo ??
          se.exercicioTemporario?.descricao ??
          se.exercicioPersonalizado?.descricao ??
          null;

        const poster =
          se.exercicioPersonalizado?.videoPosterUrl ?? null;

        return {
          ...se,
          nome,
          detalhes,
          repeticoes: dadosExecucao?.repeticoes ?? null,
          series: dadosExecucao?.series ?? null,
          duracao: dadosExecucao?.duracao ?? null,
          descanso: dadosExecucao?.descanso ?? null,
          videoDemonstrativoUrl: video,
          videoPosterUrl: poster,
        };
      });

      return { ...sessao, exercicios: exerciciosComDados };
    });

    const nomesTemporariosSemVideo = new Set<string>();

    for (const sessao of enriquecidas as any[]) {
      for (const se of sessao.exercicios ?? []) {
        const nomeTmp = se.exercicioTemporario?.nome;
        const jaTemVideo =
          se.exercicioTemporario?.videoDemonstrativoUrl ||
          se.exercicio?.videoDemonstrativoUrl ||
          se.videoDemonstrativoUrl;

        if (nomeTmp && !jaTemVideo) {
          nomesTemporariosSemVideo.add(String(nomeTmp).trim());
        }
      }
    }

    if (nomesTemporariosSemVideo.size) {
      const nomes = Array.from(nomesTemporariosSemVideo);

      const exerciciosBase = await prisma.exercicio.findMany({
        where: {
          nome: { in: nomes, mode: "insensitive" },
          NOT: [{ videoDemonstrativoUrl: null }, { videoDemonstrativoUrl: "" }],
        },
        select: { nome: true, videoDemonstrativoUrl: true },
      });

      const mapaVideoPorNome = new Map<string, string>();
      exerciciosBase.forEach((e) => {
        if (e.videoDemonstrativoUrl) {
          mapaVideoPorNome.set(String(e.nome).trim().toLowerCase(), String(e.videoDemonstrativoUrl));
        }
      });

      for (const sessao of enriquecidas as any[]) {
        sessao.exercicios = (sessao.exercicios ?? []).map((se: any) => {
          const nomeTmp = se.exercicioTemporario?.nome;
          const temVideo =
            se.videoDemonstrativoUrl ||
            se.exercicio?.videoDemonstrativoUrl ||
            se.exercicioTemporario?.videoDemonstrativoUrl;

          if (!temVideo && nomeTmp) {
            const v = mapaVideoPorNome.get(String(nomeTmp).trim().toLowerCase());
            if (v) {
              return { ...se, videoDemonstrativoUrl: v };
            }
          }
          return se;
        });
      }
    }

    const final = (enriquecidas as any[]).map((s) => {
    const presentesNomes =
      (s.presencas ?? [])
        .filter((p: any) => p.presente)
        .map((p: any) => p.atleta?.usuario?.nome)
        .filter(Boolean)
        .map(String);

    const professoresNomes =
      (s.turma?.professores ?? [])
        .map((tp: any) => tp.professor?.usuario?.nome)
        .filter(Boolean)
        .map(String);

    return {
      ...s,
      presentesNomes,
      professoresNomes,
    };
  });

  return res.json(serializarBigInt(final));

  } catch (err: any) {
    console.error("Erro listarSessoesInstrutor:", err?.message, err?.code, err);
    return res.status(err.status || 500).json({
      error: err.message || "Erro ao listar sessões",
    });
  }
}

export async function consultarTempoSessao(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { id } = req.params;

    const escopo = await assertInstrutor(req);

    const permitido = await podeGerenciarSessao({
      escopo,
      sessaoId: String(id),
    });

    if (!permitido) {
      return res.status(403).json({
        message: "Você não pode consultar esta sessão.",
      });
    }

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id: String(id) },
      select: {
        id: true,
        status: true,
        startedAt: true,
        finishedAt: true,
        tempoAtivoAcumuladoMs: true,
        tempoAtivoDesde: true,
      },
    });

    if (!sessao) {
      return res.status(404).json({
        message: "Sessão não encontrada.",
      });
    }

    const tempoAtivoMs = calcularTempoAtivoMs({
      tempoAtivoAcumuladoMs: sessao.tempoAtivoAcumuladoMs,
      tempoAtivoDesde: sessao.tempoAtivoDesde,
    });

    return res.json({
      sessaoId: sessao.id,
      status: sessao.status,
      startedAt: sessao.startedAt,
      finishedAt: sessao.finishedAt,
      pausado:
        sessao.status === StatusSessaoTreinoTurma.EM_ANDAMENTO &&
        sessao.tempoAtivoDesde === null,
      tempoAtivoMs: Number(tempoAtivoMs),
    });
  } catch (error: any) {
    console.error("consultarTempoSessao", error);

    return res.status(error?.status || 500).json({
      message:
        error?.message ||
        "Não foi possível consultar o tempo da sessão.",
    });
  }
}

export async function pausarSessao(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { id } = req.params;

    const escopo = await assertInstrutor(req);

    const permitido = await podeGerenciarSessao({
      escopo,
      sessaoId: String(id),
    });

    if (!permitido) {
      return res.status(403).json({
        message: "Você não pode pausar esta sessão.",
      });
    }

    const resultado = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtext('footera_training_session'),
          hashtext(${String(id)})
        )::text AS lock_result
      `;

      const sessao = await tx.sessaoTreinoTurma.findUnique({
        where: { id: String(id) },
        select: {
          status: true,
          startedAt: true,
          finishedAt: true,
          tempoAtivoAcumuladoMs: true,
          tempoAtivoDesde: true,
        },
      });

      if (!sessao) {
        return { erro: "NOT_FOUND" as const };
      }

      if (
        sessao.status !== StatusSessaoTreinoTurma.EM_ANDAMENTO ||
        !sessao.startedAt ||
        sessao.finishedAt
      ) {
        return { erro: "INVALID_STATUS" as const };
      }

      if (!sessao.tempoAtivoDesde) {
        return {
          ok: true as const,
          pausado: true,
          tempoAtivoMs: Number(sessao.tempoAtivoAcumuladoMs),
        };
      }

      const estado = prepararPausa({
        tempoAtivoAcumuladoMs: sessao.tempoAtivoAcumuladoMs,
        tempoAtivoDesde: sessao.tempoAtivoDesde,
      });

      await tx.sessaoTreinoTurma.update({
        where: { id: String(id) },
        data: {
          tempoAtivoAcumuladoMs: estado.tempoAtivoAcumuladoMs,
          tempoAtivoDesde: null,
        },
      });

      return {
        ok: true as const,
        pausado: true,
        tempoAtivoMs: Number(estado.tempoAtivoAcumuladoMs),
      };
    });

    if ("erro" in resultado) {
      return res.status(
        resultado.erro === "NOT_FOUND" ? 404 : 409
      ).json({
        message:
          resultado.erro === "NOT_FOUND"
            ? "Sessão não encontrada."
            : "A sessão não está em andamento.",
      });
    }

    return res.json(resultado);
  } catch (error: any) {
    console.error("pausarSessao", error);

    return res.status(error?.status || 500).json({
      message:
        error?.message ||
        "Não foi possível pausar a sessão.",
    });
  }
}

export async function retomarSessao(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { id } = req.params;

    const escopo = await assertInstrutor(req);

    const permitido = await podeGerenciarSessao({
      escopo,
      sessaoId: String(id),
    });

    if (!permitido) {
      return res.status(403).json({
        message: "Você não pode retomar esta sessão.",
      });
    }

    const resultado = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtext('footera_training_session'),
          hashtext(${String(id)})
        )::text AS lock_result
      `;

      const sessao = await tx.sessaoTreinoTurma.findUnique({
        where: { id: String(id) },
        select: {
          status: true,
          startedAt: true,
          finishedAt: true,
          tempoAtivoAcumuladoMs: true,
          tempoAtivoDesde: true,
        },
      });

      if (!sessao) {
        return { erro: "NOT_FOUND" as const };
      }

      if (
        sessao.status !== StatusSessaoTreinoTurma.EM_ANDAMENTO ||
        !sessao.startedAt ||
        sessao.finishedAt
      ) {
        return { erro: "INVALID_STATUS" as const };
      }

      if (sessao.tempoAtivoDesde) {
        return {
          ok: true as const,
          pausado: false,
          tempoAtivoMs: Number(
            calcularTempoAtivoMs({
              tempoAtivoAcumuladoMs:
                sessao.tempoAtivoAcumuladoMs,
              tempoAtivoDesde:
                sessao.tempoAtivoDesde,
            })
          ),
        };
      }

      const estado = prepararRetomada({
        tempoAtivoAcumuladoMs: sessao.tempoAtivoAcumuladoMs,
        tempoAtivoDesde: sessao.tempoAtivoDesde,
      });

      await tx.sessaoTreinoTurma.update({
        where: { id: String(id) },
        data: {
          tempoAtivoDesde: estado.tempoAtivoDesde,
        },
      });

      return {
        ok: true as const,
        pausado: false,
        tempoAtivoMs: Number(estado.tempoAtivoAcumuladoMs),
      };
    });

    if ("erro" in resultado) {
      return res.status(
        resultado.erro === "NOT_FOUND" ? 404 : 409
      ).json({
        message:
          resultado.erro === "NOT_FOUND"
            ? "Sessão não encontrada."
            : "Esta sessão não pode ser retomada.",
      });
    }

    return res.json(resultado);
  } catch (error: any) {
    console.error("retomarSessao", error);

    return res.status(error?.status || 500).json({
      message:
        error?.message ||
        "Não foi possível retomar a sessão.",
    });
  }
}

export async function iniciarSessao(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;
    const presentesRaw = (req.body as any)?.presentes;
    const presentes: string[] = Array.isArray(presentesRaw)
      ? presentesRaw.map((x: any) => String(x))
      : [];

    if (!Array.isArray(presentesRaw)) {
      return res.status(400).json({
        error: "Campo 'presentes' é obrigatório e deve ser um array de atletaId.",
      });
    }

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
      include: {
        turma: {
          include: {
            membros: {
              include: {
                usuario: {
                  include: {
                    atleta: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!sessao)
      return res.status(404).json({ error: "Sessão não encontrada." });

    if (
      sessao.status === StatusSessaoTreinoTurma.FINALIZADO ||
      sessao.status === StatusSessaoTreinoTurma.CANCELADO
    ) {
      return res.status(400).json({ error: "Sessão já foi encerrada." });
    }

    if (sessao.status === StatusSessaoTreinoTurma.EM_ANDAMENTO) {
      return res.status(400).json({ error: "Sessão já está em andamento." });
    }

    const escopo =
      await assertInstrutor(
        req
      );

    const ok =
      await podeGerenciarSessao({
        escopo,

        sessaoId:
          String(id),
      });

    if (!ok) {
      return res.status(403).json({
        error: "Você não pode alterar uma sessão fora do seu escopo.",
      });
    }

    const atletasTurma =
      sessao.turma.membros
        .map((m) => m.usuario.atleta)
        .filter((a): a is NonNullable<typeof a> => !!a) || [];

    const presentesSet = new Set(presentes);
    const presencasData = atletasTurma.map((at) => ({
      atletaId: at.id,
      presente: presentesSet.has(at.id),
    }));

    const atualizada = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtext('footera_training_session'),
            hashtext(${String(id)})
          )::text AS lock_result
        `;

        const sessaoAtual = await tx.sessaoTreinoTurma.findUnique({
          where: { id: String(id) },
          select: {
            status: true,
            startedAt: true,
            finishedAt: true,
            turmaId: true,
            treinoProgramadoId: true,
            data: true,
          },
        });

        if (!sessaoAtual) {
          throw new Error("SESSAO_NAO_ENCONTRADA");
        }

        if (
          sessaoAtual.status !== StatusSessaoTreinoTurma.AGENDADO ||
          sessaoAtual.startedAt !== null ||
          sessaoAtual.finishedAt !== null
        ) {
          throw new Error("SESSAO_JA_INICIADA");
        }

        if (
          sessaoAtual.turmaId !== sessao.turmaId ||
          sessaoAtual.treinoProgramadoId !== sessao.treinoProgramadoId ||
          sessaoAtual.data.getTime() !== sessao.data.getTime()
        ) {
          throw new Error("SESSAO_ALTERADA");
        }

        await tx.presencaSessaoTreino.deleteMany({
          where: { sessaoId: String(id) },
        });

        if (presencasData.length > 0) {
          await tx.presencaSessaoTreino.createMany({
            data: presencasData.map((p) => ({
              sessaoId: String(id),
              atletaId: p.atletaId,
              presente: p.presente,
            })),
          });
        }

        const agora = new Date();

        return tx.sessaoTreinoTurma.update({
          where: { id: String(id) },
          data: {
            status: StatusSessaoTreinoTurma.EM_ANDAMENTO,
            startedAt: agora,
            tempoAtivoDesde: agora,
          },
          include: {
            presencas: true,
          },
        });
      },
      {
        timeout: 15000,
        maxWait: 10000,
      }
    );

    return res.json(serializarBigInt(atualizada));
  } catch (err: any) {
    if (
      [
        "SESSAO_NAO_ENCONTRADA",
        "SESSAO_JA_INICIADA",
        "SESSAO_ALTERADA",
      ].includes(err?.message)
    ) {
      return res.status(409).json({
        code: err.message,
        message:
          "A sessão foi iniciada ou alterada por outra operação. Atualize a página e tente novamente.",
      });
    }

    console.error("Erro iniciarSessao", err);
    res
      .status(err.status || 500)
      .json({ error: err.message || "Erro ao iniciar sessão" });
  }
}

async function possuiDependenciasDeAgendamentos(
  tx: any,
  sessaoId: string
): Promise<boolean> {
  const resultado = await tx.$queryRaw<
    { bloqueado: boolean }[]
  >`
    SELECT (
      EXISTS (
        SELECT 1
        FROM "TreinoAgendado" t
        JOIN "AvaliacaoTreino" a
          ON a."treinoAgendadoId" = t.id
        WHERE t."sessaoTreinoTurmaId" = ${sessaoId}
      )
      OR EXISTS (
        SELECT 1
        FROM "TreinoAgendado" origem
        JOIN "TreinoAgendado" destino
          ON destino."reagendadoDeId" = origem.id
        WHERE origem."sessaoTreinoTurmaId" = ${sessaoId}
      )
    ) AS bloqueado
  `;

  return resultado[0]?.bloqueado === true;
}

export async function remarcarSessao(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;
    const {
      novaDataISO,
      novaDataHoraISO,
      novaTurmaId,
      novoTreinoProgramadoId,
    } = req.body as {
      novaDataISO?: string;
      novaDataHoraISO?: string;
      novaTurmaId?: string;
      novoTreinoProgramadoId?: string;
    };

    if (!novaDataISO && !novaDataHoraISO) {
      return res.status(400).json({
        error: "Campo 'novaDataHoraISO' (ou 'novaDataISO') é obrigatório.",
      });
    }

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
    });

    if (!sessao) {
      return res.status(404).json({ error: "Sessão não encontrada." });
    }

    const escopo =
      await assertInstrutor(
        req
      );

    const ok =
      await podeGerenciarSessao({
        escopo,

        sessaoId:
          String(id),
      });

    if (!ok) {
      return res.status(403).json({
        error: "Você não pode remarcar uma sessão fora do seu escopo.",
      });
    }

    const raw = String(novaDataHoraISO || novaDataISO || "").trim();
    if (!raw) {
      return res.status(400).json({ error: "Campo 'novaDataHoraISO' (ou 'novaDataISO') é obrigatório." });
    }

    const novaData = parseDateInput(raw);
    if (
      !novaData ||
      Number.isNaN(novaData.getTime())
    ) {
      return res.status(400).json({
        error: "Data e horário inválidos.",
      });
    }

    if (novaData.getTime() < Date.now()) {
      return res.status(400).json({
        code: "DATA_PASSADA",
        message:
          "Não é possível remarcar o treino para uma data ou horário passado.",
      });
    }

    const atualizada = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtext('footera_training_session'),
            hashtext(${String(id)})
          )::text AS lock_result
        `;

        const sessaoAtual = await tx.sessaoTreinoTurma.findUnique({
          where: { id },
          select: {
            status: true,
            treinoProgramadoId: true,
            turmaId: true,
            data: true,
            startedAt: true,
            finishedAt: true,
          },
        });

        if (!sessaoAtual) {
          throw new Error("SESSAO_NAO_ENCONTRADA");
        }

        if (
          sessaoAtual.status !== StatusSessaoTreinoTurma.AGENDADO ||
          sessaoAtual.startedAt !== null ||
          sessaoAtual.finishedAt !== null
        ) {
          throw new Error("SESSAO_ENCERRADA");
        }

        const turmaDestinoId =
          novaTurmaId || sessaoAtual.turmaId;

        const treinoDestinoId =
          novoTreinoProgramadoId || sessaoAtual.treinoProgramadoId;

        const agendamentosSemVinculo = await tx.treinoAgendado.count({
          where: {
            turmaId: sessaoAtual.turmaId,
            treinoProgramadoId: sessaoAtual.treinoProgramadoId,
            dataTreino: sessaoAtual.data,
            sessaoTreinoTurmaId: null,
          },
        });

        if (agendamentosSemVinculo > 0) {
          throw new Error("SESSAO_LEGADA_SEM_VINCULO");
        }

        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtext(${`sessao:${turmaDestinoId}:${treinoDestinoId}`}),
            hashtext(${novaData.toISOString()})
          )::text AS lock_result
        `;

        const duplicada = await tx.sessaoTreinoTurma.findFirst({
          where: {
            id: {
              not: String(id),
            },
            turmaId: turmaDestinoId,
            treinoProgramadoId: treinoDestinoId,
            data: novaData,
          },
          select: {
            id: true,
          },
        });

        if (duplicada) {
          throw new Error("SESSAO_DUPLICADA");
        }

        const concluidos = await tx.treinoAgendado.count({
          where: {
            treinoProgramadoId:
              sessaoAtual.treinoProgramadoId,
            turmaId: sessaoAtual.turmaId,
            dataTreino: sessaoAtual.data,
            status: "CONCLUIDO",
          },
        });

        if (concluidos > 0) {
          throw new Error("TREINOS_JA_REALIZADOS");
        }

        const turmaPermitida = await turmaPertenceAoEscopo(
          escopo,
          turmaDestinoId
        );

        if (!turmaPermitida) {
          throw new Error("TURMA_FORA_DO_ESCOPO");
        }

        const treinoPermitido = await treinoPertenceAoEscopo(
          escopo,
          treinoDestinoId
        );

        if (!treinoPermitido) {
          throw new Error("TREINO_FORA_DO_ESCOPO");
        }

        // 1. Verificar se os agendamentos vinculados estão intactos.
        const agendamentosAtuais = await tx.treinoAgendado.findMany({
          where: {
            sessaoTreinoTurmaId: id,
          },
          select: {
            id: true,
            status: true,
            startedAt: true,
            finishedAt: true,
            submissaoTreinos: {
              select: { id: true },
              take: 1,
            },
            progressoExercicios: {
              select: { id: true },
              take: 1,
            },
          },
        });

        const possuiExecucao = agendamentosAtuais.some((agendamento) =>
          agendamento.status !== "AGENDADO" ||
          agendamento.startedAt !== null ||
          agendamento.finishedAt !== null ||
          agendamento.submissaoTreinos.length > 0 ||
          agendamento.progressoExercicios.length > 0
        );

        if (possuiExecucao) {
          throw new Error("TREINOS_JA_REALIZADOS");
        }

        // 2. Impedir alteração quando já houver exercícios concluídos.
        const exerciciosConcluidos = await tx.sessaoTreinoTurmaExercicio.count({
          where: {
            sessaoId: id,
            concluido: true,
          },
        });

        if (exerciciosConcluidos > 0) {
          throw new Error("TREINOS_JA_REALIZADOS");
        }

        const presencasExistentes =
          await tx.presencaSessaoTreino.count({
            where: {
              sessaoId: String(id),
            },
          });

        if (presencasExistentes > 0) {
          throw new Error("TREINOS_JA_REALIZADOS");
        }

        // 3. Buscar os atletas da turma de destino.
        const turmaDestino = await tx.turma.findUnique({
          where: {
            id: turmaDestinoId,
          },
          select: {
            id: true,
            membros: {
              select: {
                usuario: {
                  select: {
                    atleta: {
                      select: {
                        id: true,
                      },
                    },
                  },
                },
              },
            },
          },
        });

        if (!turmaDestino) {
          throw new Error("TURMA_NAO_ENCONTRADA");
        }

        const atletaIdsDestino = Array.from(
          new Set(
            turmaDestino.membros
              .map((membro) => membro.usuario?.atleta?.id)
              .filter((atletaId): atletaId is string => Boolean(atletaId))
          )
        );

        // 4. Buscar o treino de destino.
        const treinoDestino = await tx.treinoProgramado.findUnique({
          where: {
            id: treinoDestinoId,
          },
          select: {
            id: true,
            nome: true,
          },
        });

        if (!treinoDestino) {
          throw new Error("TREINO_NAO_ENCONTRADO");
        }

        // 5. Buscar exercícios do treino de destino.
        const exerciciosDestino = await tx.treinoProgramadoExercicio.findMany({
          where: {
            treinoProgramadoId: treinoDestinoId,
          },
          select: {
            ordem: true,
            exercicioId: true,
            exercicioTemporarioId: true,
            exercicioPersonalizadoId: true,
          },
          orderBy: {
            ordem: "asc",
          },
        });

        const mudouTurma =
          sessaoAtual.turmaId !== turmaDestinoId;

        const mudouTreino =
          sessaoAtual.treinoProgramadoId !== treinoDestinoId;

        const mudouData =
          sessaoAtual.data.getTime() !== novaData.getTime();

        if (mudouData && !mudouTurma && !mudouTreino) {
          await tx.treinoAgendado.updateMany({
            where: {
              sessaoTreinoTurmaId: String(id),
            },
            data: {
              dataTreino: novaData,
            },
          });
        }

        if (mudouTurma || mudouTreino) {
          const possuiDependencias =
            await possuiDependenciasDeAgendamentos(
              tx,
              String(id)
            );

          if (possuiDependencias) {
            throw new Error(
              "AGENDAMENTOS_COM_DEPENDENCIAS"
            );
          }
        }

        if (mudouTurma || mudouTreino) {
          await tx.treinoAgendado.deleteMany({
            where: {
              sessaoTreinoTurmaId: String(id),
            },
          });

          if (atletaIdsDestino.length > 0) {
            await tx.treinoAgendado.createMany({
              data: atletaIdsDestino.map((atletaId) => ({
                titulo: treinoDestino.nome,
                atletaId,
                turmaId: turmaDestinoId,
                treinoProgramadoId: treinoDestinoId,
                dataTreino: novaData,
                dataExpiracao: null,
                sessaoTreinoTurmaId: String(id),
              })),
            });
          }
        }

        // 7. Substituir exercícios somente se o treino mudou.
        if (sessaoAtual.treinoProgramadoId !== treinoDestinoId) {
          await tx.sessaoTreinoTurmaExercicio.deleteMany({
            where: {
              sessaoId: id,
            },
          });

          if (exerciciosDestino.length > 0) {
            await tx.sessaoTreinoTurmaExercicio.createMany({
              data: exerciciosDestino.map((exercicio, indice) => ({
                sessaoId: id,
                exercicioId: exercicio.exercicioId,
                exercicioTemporarioId: exercicio.exercicioTemporarioId,
                exercicioPersonalizadoId: exercicio.exercicioPersonalizadoId,
                ordem: exercicio.ordem ?? indice + 1,
                concluido: false,
              })),
            });
          }
        }

        // 8. Atualizar a sessão.
        const sessaoAtualizada = await tx.sessaoTreinoTurma.update({
          where: {
            id,
          },
          data: {
            turmaId: turmaDestinoId,
            treinoProgramadoId: treinoDestinoId,
            data: novaData,
          },
        });

        return sessaoAtualizada;
      },
      {
        timeout: 15000,
        maxWait: 10000,
      }
    );

    return res.json(serializarBigInt(atualizada));
  } catch (err: any) {
    if (
      [
        "SESSAO_ENCERRADA",
        "TREINOS_JA_REALIZADOS",
      ].includes(err?.message)
    ) {
      return res.status(409).json({
        code: err.message,
        message:
          "Esta sessão já possui realizações ou foi encerrada e não pode ser remarcada.",
      });
    }

    if (err?.message === "SESSAO_LEGADA_SEM_VINCULO") {
      return res.status(409).json({
        code: "SESSAO_LEGADA_SEM_VINCULO",
        message:
          "Este treino foi criado antes da atualização do sistema e precisa ter seus agendamentos vinculados antes de ser editado ou excluído.",
      });
    }

    if (err?.message === "SESSAO_DUPLICADA") {
      return res.status(409).json({
        code: "SESSAO_DUPLICADA",
        message:
          "Este treino já está agendado para esta turma neste dia e horário.",
      });
    }

    if (err?.code === "P2002") {
      return res.status(409).json({
        code: "TREINO_AGENDADO_EXISTENTE",
        message:
          "Um ou mais atletas desta turma já possuem este treino agendado para o horário selecionado.",
      });
    }

    if (
      err?.message === "TURMA_FORA_DO_ESCOPO" ||
      err?.message === "TREINO_FORA_DO_ESCOPO"
    ) {
      return res.status(403).json({
        code: "ACTIVE_CONTEXT_MISMATCH",
        message:
          "Você não tem permissão para utilizar esta turma ou este treino.",
      });
    }

    if (
      err?.message === "TURMA_NAO_ENCONTRADA" ||
      err?.message === "TREINO_NAO_ENCONTRADO"
    ) {
      return res.status(404).json({
        code: err.message,
        message:
          "A turma ou o treino selecionado não foi encontrado.",
      });
    }

    if (
      err?.message ===
      "AGENDAMENTOS_COM_DEPENDENCIAS"
    ) {
      return res.status(409).json({
        code: "AGENDAMENTOS_COM_DEPENDENCIAS",
        message:
          "Este treino possui avaliações ou vínculos de reagendamento e não pode ser alterado ou excluído.",
      });
    }

    console.error("Erro remarcarSessao", err);
    res
      .status(err.status || 500)
      .json({ error: err.message || "Erro ao remarcar sessão" });
  }
}

export async function atualizarProgresso(req: AuthenticatedRequest, res: Response) {
  try {
    const { id } = req.params;

    const { exerciciosConcluidosIds } = req.body as { exerciciosConcluidosIds: string[] };

    if (!Array.isArray(exerciciosConcluidosIds)) {
      return res.status(400).json({ error: "Campo 'exerciciosConcluidosIds' deve ser um array de IDs." });
    }

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
      include: { exercicios: true },
    });

    if (!sessao) return res.status(404).json({ error: "Sessão não encontrada." });

    const escopo =
      await assertInstrutor(
        req
      );

    const ok =
      await podeGerenciarSessao({
        escopo,

        sessaoId:
          String(id),
      });

    if (!ok) {
      return res.status(403).json({
        error: "Você não pode alterar uma sessão fora do seu escopo.",
      });
    }

    const concluidoSet = new Set(exerciciosConcluidosIds);
    const updates = sessao.exercicios.map((ex) =>
      prisma.sessaoTreinoTurmaExercicio.update({
        where: { id: ex.id },
        data: {
          concluido: concluidoSet.has(ex.id),
          concluidoEm: concluidoSet.has(ex.id) ? new Date() : null,
        },
      }),
    );

    await Promise.all(updates);

    const atualizada = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
      include: { exercicios: true },
    });

    return res.json(serializarBigInt(atualizada));
  } catch (err: any) {
    console.error("Erro atualizarProgresso", err);
    return res.status(err.status || 500).json({ error: err.message || "Erro ao atualizar progresso" });
  }
}

export async function finalizarSessao(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
      include: {
        treino: true,
        presencas: {
          include: {
            atleta: {
              select: {
                id: true,
                usuarioId: true,
              },
            },
          },
        },
      },
    });

    if (!sessao)
      return res.status(404).json({ error: "Sessão não encontrada." });

    const escopo =
      await assertInstrutor(
        req
      );

    const ok =
      await podeGerenciarSessao({
        escopo,

        sessaoId:
          String(id),
      });

    if (!ok) {
      return res.status(403).json({
        error: "Você não pode alterar uma sessão fora do seu escopo.",
      });
    }

    if (sessao.status !== StatusSessaoTreinoTurma.EM_ANDAMENTO && sessao.status !== StatusSessaoTreinoTurma.AGENDADO) {
      return res
        .status(400)
        .json({ error: "Sessão já foi finalizada ou cancelada." });
    }

    const agora = new Date();
    const inicio = sessao.startedAt ?? sessao.data;

    const presentes = sessao.presencas.filter(
      (p: any) => p.presente && p.atleta,
    );

    const { inicio: inicioDia, fim: fimDia } =
      janelaDiaTreino(sessao.data);

    const outrasSessoesMesmoTreino =
      await prisma.sessaoTreinoTurma.count({
        where: {
          id: { not: String(id) },
          turmaId: sessao.turmaId,
          treinoProgramadoId: sessao.treinoProgramadoId,
          data: {
            gte: inicioDia,
            lt: fimDia,
          },
          status: {
            not: StatusSessaoTreinoTurma.CANCELADO,
          },
        },
      });

    if (outrasSessoesMesmoTreino > 0) {
      return res.status(409).json({
        code: "TRAINING_SESSION_AMBIGUOUS",
        message:
          "Existe outra sessão da mesma turma e do mesmo treino neste dia. Não é possível identificar com segurança qual agendamento deve ser concluído.",
      });
    }

    const idsPresentes = [
      ...new Set<string>(
        presentes.map((p: any) => String(p.atletaId))
      ),
    ].sort();

    const resultadoFinalizacao = await prisma.$transaction(
      async (tx) => {
        // Impede que a mesma sessão seja finalizada
        // simultaneamente por duas requisições.
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtext('footera_training_session'),
            hashtext(${String(id)})
          )::text AS lock_result
        `;

        const sessaoAtual = await tx.sessaoTreinoTurma.findUnique({
          where: { id: String(id) },
          select: {
            id: true,
            status: true,
            startedAt: true,
            finishedAt: true,
            tempoAtivoAcumuladoMs: true,
            tempoAtivoDesde: true,
          },
        });

        if (
          !sessaoAtual ||
          (
            sessaoAtual.status !==
              StatusSessaoTreinoTurma.AGENDADO &&
            sessaoAtual.status !==
              StatusSessaoTreinoTurma.EM_ANDAMENTO
          )
        ) {
          throw new Error("SESSAO_JA_FINALIZADA");
        }

        // Calcula a duração oficial da sessão.
        // O tempo pausado não entra na contagem.
        const estadoTempo = {
          tempoAtivoAcumuladoMs:
            sessaoAtual.tempoAtivoAcumuladoMs,

          tempoAtivoDesde:
            sessaoAtual.tempoAtivoDesde,
        };

        const tempoFinalMs = calcularTempoAtivoMs(
          estadoTempo,
          agora
        );

        const duracaoRealSegundos =
          calcularDuracaoSegundos(
            estadoTempo,
            agora
          );

        // Mantém pelo menos 1 minuto para as regras
        // antigas de pontuação que trabalham em minutos.
        const minutosReal = Math.max(
          1,
          Math.round(duracaoRealSegundos / 60)
        );

        const minutosBase =
          typeof sessao.treino.duracao === "number" &&
          sessao.treino.duracao > 0
            ? sessao.treino.duracao
            : minutosReal;

        let penalidadeAtraso = false;

        let minutosConsiderados = minutosBase;

        // Mantém a regra de pontuação que já existia.
        if (minutosReal > minutosBase + 2) {
          penalidadeAtraso = true;

          minutosConsiderados = Math.max(
            1,
            Math.round(minutosBase / 2)
          );
        }

        const pontosBase =
          sessao.treino.pontuacao ?? 0;

        const pontosAplicados =
          penalidadeAtraso
            ? Math.round(pontosBase / 2)
            : pontosBase;

        for (const atletaId of idsPresentes) {
          // Mesmo bloqueio usado pelos treinos livres
          // e pelas conclusões individuais.
          await tx.$queryRaw`
            SELECT pg_advisory_xact_lock(
              hashtext('footera_daily_training'),
              hashtext(${atletaId})
            )::text AS lock_result
          `;

          const agendamentos = await tx.treinoAgendado.findMany({
            where: {
              atletaId,
              sessaoTreinoTurmaId: String(id),
              treinoProgramadoId: sessao.treinoProgramadoId,
              turmaId: sessao.turmaId,
            },
            select: {
              id: true,
              status: true,
              finishedAt: true,
            },
          });

          // Não escolher arbitrariamente um agendamento
          // quando há registros duplicados para o dia.
          if (agendamentos.length !== 1) {
            throw new Error(
              `AGENDAMENTO_TURMA_AMBIGUO:${atletaId}`
            );
          }

          const agendado = agendamentos[0];
          const jaConcluido =
            agendado.status === "CONCLUIDO";

          await verificarLimiteDiarioNaTransacao(tx, {
            atletaId,
            data: agora,
            jaContado: jaConcluido,
          });

          const submissaoExistente =
            await tx.submissaoTreino.findUnique({
              where: {
                atletaId_treinoAgendadoId: {
                  atletaId,
                  treinoAgendadoId: agendado.id,
                },
              },
              select: {
                id: true,
                aprovado: true,
              },
            });

          const realizadoEm =
            agendado.finishedAt ?? agora;

          if (!jaConcluido) {
            await tx.submissaoTreino.upsert({
              where: {
                atletaId_treinoAgendadoId: {
                  atletaId,
                  treinoAgendadoId: agendado.id,
                },
              },
              create: {
                atletaId,
                treinoAgendadoId: agendado.id,
                aprovado: true,
                duracaoMinutos: minutosConsiderados,
                pontosCreditados: pontosAplicados,
                pontuacaoSnapshot: pontosAplicados,
              },
              update: {
                aprovado: true,
                duracaoMinutos: minutosConsiderados,
                pontosCreditados: pontosAplicados,
                pontuacaoSnapshot: pontosAplicados,
              },
            });

            await tx.treinoAgendado.update({
              where: { id: agendado.id },
              data: {
                status: "CONCLUIDO",
                execucaoStatus: "COMPLETED",
                finishedAt: realizadoEm,
                // Tempo real da sessão, sem pausas.
                duracaoSegundos: duracaoRealSegundos,
              },
            });

            const atleta = presentes.find(
              (p: any) => String(p.atletaId) === atletaId
            );

            const usuarioId = atleta?.atleta?.usuarioId;

            if (usuarioId) {
              await tx.treinoUsuario.upsert({
                where: {
                  treinoId_usuarioId: {
                    treinoId: agendado.id,
                    usuarioId,
                  },
                },
                create: {
                  treinoId: agendado.id,
                  usuarioId,
                  status: "COMPLETED",
                  startedAt: inicio,
                  completedAt: realizadoEm,
                },
                update: {
                  status: "COMPLETED",
                  completedAt: realizadoEm,
                },
              });
            }

            // Evita creditar novamente uma submissão
            // que já estava aprovada anteriormente.
            if (!submissaoExistente?.aprovado) {
              if (usuarioId) {
                await tx.atividadeRecente.create({
                  data: {
                    usuarioId,
                    tipo: "TREINO_TURMA",
                    titulo:
                      sessao.treino?.nome ??
                      "Treino em turma",
                    imagemUrl:
                      sessao.treino?.imagemUrl ?? null,
                    link: sessao.treino?.id
                      ? `/treinos/unico?programadoId=${encodeURIComponent(
                          sessao.treino.id
                        )}`
                      : "/trainings",
                  },
                });
              }
            }
          }

          // Persiste o consumo da vaga mesmo
          // se o agendamento for apagado depois.
          await registrarRealizacaoDiaria(tx, {
            atletaId,
            origem: "AGENDADO",
            origemId: agendado.id,
            realizadoEm,
          });
        }

        const finalizada =
          await tx.sessaoTreinoTurma.update({
            where: {
              id: String(id),
            },

            data: {
              status:
                StatusSessaoTreinoTurma.FINALIZADO,

              finishedAt: agora,

              duracaoMinutosReal:
                minutosReal,

              penalidadeAtraso,

              // Salva o tempo acumulado definitivo.
              tempoAtivoAcumuladoMs:
                tempoFinalMs,

              // Encerra a contagem.
              tempoAtivoDesde: null,
            },

            include: {
              presencas: true,
            },
          });

        return {
          finalizada,
          duracaoRealSegundos,
          minutosReal,
          minutosConsiderados,
          pontosAplicados,
          penalidadeAtraso,
        };
      },
      {
        timeout: 60000,
        maxWait: 10000,
      }
    );

    const {
      finalizada,
      duracaoRealSegundos,
      minutosReal,
      minutosConsiderados,
      pontosAplicados,
      penalidadeAtraso,
    } = resultadoFinalizacao;

    const resultadosPontuacao = await Promise.allSettled(
      idsPresentes.map((atletaId) =>
        recomputePontuacaoAtleta(atletaId)
      )
    );

    for (const [indice, resultado] of
      resultadosPontuacao.entries()) {
      if (resultado.status === "rejected") {
        console.error(
          "[finalizarSessao] Falha ao recalcular pontuação:",
          idsPresentes[indice],
          resultado.reason
        );
      }
    }

    return res.json(
      serializarBigInt({
        ...finalizada,
        duracaoRealSegundos,
        minutosReal,
        minutosConsiderados,
        pontosAplicadosPorAtleta: pontosAplicados,
        penalidadeAtraso,
      })
    );
  } catch (err: any) {
    const limite = respostaErroLimiteDiario(err);

    if (limite) {
      return res.status(403).json(limite);
    }

    if (err?.message === "SESSAO_JA_FINALIZADA") {
      return res.status(409).json({
        code: "SESSION_ALREADY_FINISHED",
        message: "Esta sessão já foi finalizada.",
      });
    }

    if (
      typeof err?.message === "string" &&
      err.message.startsWith("AGENDAMENTO_TURMA_AMBIGUO:")
    ) {
      return res.status(409).json({
        code: "TRAINING_SCHEDULE_MISMATCH",
        message:
          "Um atleta presente não possui um agendamento único para esta sessão.",
      });
    }

    console.error("Erro finalizarSessao", err);

    return res.status(err?.status || 500).json({
      message: err?.message || "Erro ao finalizar sessão.",
    });
  }
}

export async function excluirSessao(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
      include: {
        exercicios: true,
        presencas: true,
      },
    });

    if (!sessao) {
      return res.status(404).json({ error: "Sessão não encontrada." });
    }

    const escopo =
      await assertInstrutor(
        req
      );

    const ok =
      await podeGerenciarSessao({
        escopo,

        sessaoId:
          String(id),
      });

    if (!ok) {
      return res.status(403).json({
        error: "Você não pode excluir uma sessão fora do seu escopo.",
      });
    }

    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtext('footera_training_session'),
            hashtext(${String(id)})
          )::text AS lock_result
        `;

        const sessaoAtual = await tx.sessaoTreinoTurma.findUnique({
          where: { id },
          select: {
            status: true,
            treinoProgramadoId: true,
            turmaId: true,
            data: true,
            startedAt: true,
            finishedAt: true,
          },
        });

        if (!sessaoAtual) {
          throw new Error("SESSAO_NAO_ENCONTRADA");
        }

        if (
          sessaoAtual.status !== StatusSessaoTreinoTurma.AGENDADO ||
          sessaoAtual.startedAt !== null ||
          sessaoAtual.finishedAt !== null
        ) {
          throw new Error("SESSAO_COM_TREINOS_REALIZADOS");
        }

        const agendamentosSemVinculo = await tx.treinoAgendado.count({
          where: {
            turmaId: sessaoAtual.turmaId,
            treinoProgramadoId: sessaoAtual.treinoProgramadoId,
            dataTreino: sessaoAtual.data,
            sessaoTreinoTurmaId: null,
          },
        });

        if (agendamentosSemVinculo > 0) {
          throw new Error("SESSAO_LEGADA_SEM_VINCULO");
        }

        const concluidos = await tx.treinoAgendado.count({
          where: {
            treinoProgramadoId:
              sessaoAtual.treinoProgramadoId,
            turmaId: sessaoAtual.turmaId,
            dataTreino: sessaoAtual.data,
            status: "CONCLUIDO",
          },
        });

        if (concluidos > 0) {
          throw new Error("SESSAO_COM_TREINOS_REALIZADOS");
        }

        const agendamentosEmExecucao = await tx.treinoAgendado.count({
          where: {
            sessaoTreinoTurmaId: id,
            OR: [
              { startedAt: { not: null } },
              { finishedAt: { not: null } },
              { status: "CONCLUIDO" },
              {
                submissaoTreinos: {
                  some: {},
                },
              },
              {
                progressoExercicios: {
                  some: {},
                },
              },
              {
                status: {
                  not: "AGENDADO",
                },
              },
            ],
          },
        });

        if (agendamentosEmExecucao > 0) {
          throw new Error("SESSAO_COM_TREINOS_REALIZADOS");
        }

        const presencasRegistradas = await tx.presencaSessaoTreino.count({
          where: {
            sessaoId: id,
          },
        });

        if (presencasRegistradas > 0) {
          throw new Error("SESSAO_COM_TREINOS_REALIZADOS");
        }

        const possuiDependencias =
          await possuiDependenciasDeAgendamentos(
            tx,
            String(id)
          );

        if (possuiDependencias) {
          throw new Error(
            "AGENDAMENTOS_COM_DEPENDENCIAS"
          );
        }

        await tx.treinoAgendado.deleteMany({
          where: {
            sessaoTreinoTurmaId: id,
            status: {
              not: "CONCLUIDO",
            },
          },
        });

        await tx.presencaSessaoTreino.deleteMany({
          where: { sessaoId: id },
        });

        await tx.sessaoTreinoTurmaExercicio.deleteMany({
          where: { sessaoId: id },
        });

        await tx.sessaoTreinoTurma.delete({
          where: { id },
        });
      },
      {
        timeout: 15000,
        maxWait: 10000,
      }
    );

    return res.json({ success: true });
  } catch (err: any) {
    if (
      err?.message === "SESSAO_COM_TREINOS_REALIZADOS"
    ) {
      return res.status(409).json({
        code: "SESSION_HAS_COMPLETED_TRAININGS",
        message:
          "Esta sessão possui treinos realizados e não pode ser excluída.",
      });
    }

    if (err?.message === "SESSAO_LEGADA_SEM_VINCULO") {
      return res.status(409).json({
        code: "SESSAO_LEGADA_SEM_VINCULO",
        message:
          "Este treino foi criado antes da atualização do sistema e precisa ter seus agendamentos vinculados antes de ser editado ou excluído.",
      });
    }

    if (
      err?.message ===
      "AGENDAMENTOS_COM_DEPENDENCIAS"
    ) {
      return res.status(409).json({
        code: "AGENDAMENTOS_COM_DEPENDENCIAS",
        message:
          "Este treino possui avaliações ou vínculos de reagendamento e não pode ser alterado ou excluído.",
      });
    }

    console.error("Erro excluirSessao", err);
    res.status(err.status || 500).json({
      error: err.message || "Erro ao excluir sessão",
    });
  }
}

export async function obterSessao(req: AuthenticatedRequest, res: Response) {
  try {
    const { id } = req.params;

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
      include: {
        treino: { select: { id: true, nome: true, pontuacao: true, duracao: true } },
        turma: { select: { id: true, nome: true, clubeId: true, escolinhaId: true } },
        presencas: {
          include: {
            atleta: {
              select: {
                id: true,
                usuario: { select: { nome: true } },
              },
            },
          },
        },
      },
    });

    if (!sessao) return res.status(404).json({ error: "Sessão não encontrada." });

    const escopo =
      await assertInstrutor(
        req
      );

    const ok =
      await podeGerenciarSessao({
        escopo,

        sessaoId:
          String(id),
      });

    if (!ok) {
      return res.status(403).json({
        error: "Você não pode acessar uma sessão fora do seu escopo.",
      });
    }

    const alunos = (sessao.presencas || []).map((p: any) => ({
      atletaId: String(p.atletaId),
      presente: Boolean(p.presente),
      nome: p.atleta?.usuario?.nome ?? "Atleta",
    }));

    const presentes = alunos.filter((a) => a.presente);

    return res.json({
      id: sessao.id,
      status: sessao.status,
      treino: sessao.treino,
      turma: sessao.turma,
      alunos,
      presentes,
    });
  } catch (err: any) {
    console.error("Erro obterSessao", err);
    return res.status(err.status || 500).json({ error: err.message || "Erro ao obter sessão" });
  }
}

export async function salvarVideosExecucaoSessao(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;
    const escopo =
      await assertInstrutor(
        req
      );

    const ok =
      await podeGerenciarSessao({
        escopo,

        sessaoId:
          String(id),
      });

    if (!ok) {
      return res.status(403).json({
        error: "Você não pode alterar uma sessão fora do seu escopo.",
      });
    }

    const sessao = await prisma.sessaoTreinoTurma.findUnique({
      where: { id },
      select: {
        id: true,
        treinoProgramadoId: true,
        turmaId: true,
      },
    });

    if (!sessao) {
      return res.status(404).json({ error: "Sessão não encontrada." });
    }

    const { updates } = req.body as {
      updates?: Array<{
        exerciseRowId: string;
        kind: "catalogo" | "temporario" | "personalizado";
        entityId: string;
        existingUrl?: string | null;
        uploadedUrl: string;
        selectedUrl?: string | null;
        saveMode: "SESSION_ONLY" | "UPDATE_OFFICIAL";
        officialChoice?: "KEEP_OLD" | "USE_NEW" | null;
      }>;
    };

    if (!Array.isArray(updates) || !updates.length) {
      return res.status(400).json({ error: "Nenhuma atualização enviada." });
    }

    await prisma.$transaction(async (tx) => {
      for (const item of updates) {
        if (!item.uploadedUrl) continue;

        let kind = item.kind;
        let entityId = item.entityId;

        if (item.exerciseRowId) {
          const row = await tx.sessaoTreinoTurmaExercicio.findUnique({
            where: { id: item.exerciseRowId },
            select: {
              exercicioId: true,
              exercicioTemporarioId: true,
              exercicioPersonalizadoId: true,
            },
          });

          if (row?.exercicioId) {
            kind = "catalogo";
            entityId = row.exercicioId;
          } else if (row?.exercicioTemporarioId) {
            kind = "temporario";
            entityId = row.exercicioTemporarioId;
          } else if (row?.exercicioPersonalizadoId) {
            kind = "personalizado";
            entityId = row.exercicioPersonalizadoId;
          }
        }

        if (!entityId) continue;

        const usuarioId =
          escopo.usuarioId;

        if (item.saveMode === "SESSION_ONLY") {
          await tx.midia.create({
            data: {
              titulo: `Execução do exercício ${item.exerciseRowId}`,
              tipo: TipoMidia.Video,
              url: item.uploadedUrl,
              dataEnvio: new Date(),
              descricao: JSON.stringify({
                origem: "sessao_turma_execucao_instrutor",
                sessaoId: id,
                treinoProgramadoId: sessao.treinoProgramadoId,
                turmaId: sessao.turmaId,
                exerciseRowId: item.exerciseRowId,
                kind: item.kind,
                entityId: item.entityId,
                criadoPorUsuarioId: usuarioId,
              }),
              storageClass: "HOT" as any,
            } as any,
          });

          continue;
        }

        if (item.saveMode === "UPDATE_OFFICIAL") {
          if (item.officialChoice === "KEEP_OLD") {
            continue;
          }

          if (item.officialChoice !== "USE_NEW") {
            continue;
          }

          if (kind === "catalogo") {
            const atual = await tx.exercicio.findUnique({
              where: { id: entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicio.update({
              where: { id: entityId },
              data: {
                videoDemonstrativoUrl: item.uploadedUrl,
              },
            });

            if (
              atual?.videoDemonstrativoUrl &&
              atual.videoDemonstrativoUrl !== item.uploadedUrl &&
              atual.videoDemonstrativoUrl.includes("amazonaws.com")
            ) {
              await deleteFromS3(atual.videoDemonstrativoUrl);
            }

            continue;
          }

          if (kind === "temporario") {
            const atual = await tx.exercicioTemporario.findUnique({
              where: { id: entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicioTemporario.update({
              where: { id: entityId },
              data: {
                videoDemonstrativoUrl: item.uploadedUrl,
              },
            });

            if (
              atual?.videoDemonstrativoUrl &&
              atual.videoDemonstrativoUrl !== item.uploadedUrl &&
              atual.videoDemonstrativoUrl.includes("amazonaws.com")
            ) {
              await deleteFromS3(atual.videoDemonstrativoUrl);
            }

            continue;
          }

          if (kind === "personalizado") {
            const atual = await tx.exercicioPersonalizado.findUnique({
              where: { id: entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicioPersonalizado.update({
              where: { id: entityId },
              data: {
                videoDemonstrativoUrl: item.uploadedUrl,
              },
            });

            if (
              atual?.videoDemonstrativoUrl &&
              atual.videoDemonstrativoUrl !== item.uploadedUrl &&
              atual.videoDemonstrativoUrl.includes("amazonaws.com")
            ) {
              await deleteFromS3(atual.videoDemonstrativoUrl);
            }

            continue;
          }
        }
      }
    });

    return res.json({ ok: true });
  } catch (err: any) {
    console.error("Erro salvarVideosExecucaoSessao", err);
    return res.status(err.status || 500).json({
      error: err.message || "Erro ao salvar vídeos da sessão.",
    });
  }
}