// server/controllers/treinosController
import {
  PrismaClient,
  PosicaoCampo,
  Categoria,
  TipoTreino,
  TreinoStatus,
  TipoMidia,
  TreinoAgendadoStatus,
  Nivel,
  Prisma,
  NotificacaoTipo,
  TipoOrganizacao,
  TipoUsuario,
  StatusUsuarioPapel,
} from "@prisma/client";
import { z } from "zod";
import { getIO } from "../socket.js";
import { recomputePontuacaoAtleta } from "server/services/recomputePontuacao.js";
import { sendError } from "../utils/httpError.js";
import { sanitizeText, basicModerationFails } from "../utils/moderation.js";
import {
  onExercicioIncluidoNoTreino,
} from "../services/statsService.js";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { can } from "server/services/entitlements.js";
import { requireUsage, planLimitFor } from "server/lib/usage.js";
import { sendLimitInfo } from "server/lib/limitInfo.js";
import { UPGRADE_HINT_BY_CAP } from "server/lib/upgradeHints.js";
import { audit } from "server/services/audit.js";
import {
  enforceFeatureLimit,
  type FeatureLimitError,
} from "server/utils/featureLimit.js";
import jwt from "jsonwebtoken";
import { startOfMonth, addMonths } from "date-fns";
import { recalcularEstatisticaExercicios } from "server/services/estatisticasExercicio.service.js";
import { prisma } from "../prisma.js";
import { deleteFromS3 } from "../middlewares/s3Upload.js";
import { criarNotificacaoEEnviarPush } from "./notificacoesController.js";
import {
  getActiveContext,
} from "../services/activeContext.js";
import {
  canPermission,
} from "../services/permissions.js";
import {
  verificarPermissaoResponsavelAtleta,
} from "../services/responsavelPermissoes.service.js";
import {
  executarComLimiteDiarioTreinos,
  consultarLimiteDiarioTreinos,
  respostaErroLimiteDiario,
  registrarRealizacaoDiaria,
  executarComBloqueioAtleta,
} from "../services/limiteDiarioTreinos.service.js";
import {
  calcularTempoAtivoMs,
  calcularDuracaoSegundos,
  prepararPausa,
  prepararRetomada,
} from "../services/tempoAtivoTreino.service.js";
import { serializarBigInt } from "../utils/serializarBigInt.js";

type Request = ExpressRequest;
type Response = ExpressResponse;

const JWT_SECRET: jwt.Secret = (() => {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET não configurado.");
  }

  return secret;
})();

type AuthenticatedRequest = ExpressRequest & {
  userId?: string;
  usuarioId?: string;
  user?: any;
  auth?: any;
};

function getUserId(req: any): string | null {
  const id =
    req?.user?.id ??
    req?.usuario?.id ??
    req?.auth?.id ??
    req?.userId ??
    req?.usuarioId ??
    null;

  return id ? String(id) : null;
}

async function recomputeFeitosTreino(treinoProgramadoId: string) {
  const rows = await prisma.submissaoTreino.findMany({
    where: {
      aprovado: true,
      treinoAgendado: { is: { treinoProgramadoId } },
    },
    select: {
      treinoAgendadoId: true,
      criadoEm: true,
    },
  });

  const uniq = new Set<string>();
  let ultimo: Date | null = null;

  for (const r of rows) {
    if (!r.treinoAgendadoId) continue;
    uniq.add(r.treinoAgendadoId);
    if (r.criadoEm && (!ultimo || r.criadoEm > ultimo)) {
      ultimo = r.criadoEm;
    }
  }

  const total = uniq.size;

  await prisma.estatisticaTreino.upsert({
    where: { treinoId: treinoProgramadoId },
    create: {
      treinoId: treinoProgramadoId,
      realizacoes: total,
      ultimoRealizadoEm: ultimo ?? null,
    },
    update: {
      realizacoes: total,
      ultimoRealizadoEm: ultimo ?? null,
    },
  });

  return total;
}

function normalizarNomeExercicio(nome: string) {
  return String(nome || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function deduplicarExerciciosPorNome<
  T extends { nome?: string; origem?: string | null },
>(itens: T[]): T[] {
  const map = new Map<string, T>();

  for (const item of itens) {
    const chave = normalizarNomeExercicio(item.nome ?? "");
    if (!chave) continue;

    const existente = map.get(chave);

    if (!existente) {
      map.set(chave, item);
      continue;
    }

    const atualEhPersonalizado = item.origem === "personalizado";
    const existenteEhPersonalizado = existente.origem === "personalizado";

    if (existenteEhPersonalizado && !atualEhPersonalizado) {
      map.set(chave, item);
    }
  }

  return Array.from(map.values());
}

function getUserFromReq(req: AuthenticatedRequest) {
  const anyReq = req as any;

  return (
    anyReq.user || anyReq.usuario || anyReq.auth?.user || anyReq.auth || null
  );
}

const SAO_PAULO_TZ = "America/Sao_Paulo";
const SAO_PAULO_OFFSET = "-03:00";

function getSaoPauloDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SAO_PAULO_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";

  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
  };
}

function parseDateInput(raw?: any): Date | null {
  if (!raw) return null;

  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }

  const s = String(raw).trim();
  if (!s) return null;

  if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(
      s,
    )
  ) {
    const dt = new Date(s);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  const mLocal = s.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (mLocal) {
    const [, Y, M, D, h, mi, sec] = mLocal;
    return new Date(
      Number(Y),
      Number(M) - 1,
      Number(D),
      Number(h),
      Number(mi),
      Number(sec || 0),
      0,
    );
  }

  const mDate = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mDate) {
    const [, Y, M, D] = mDate;
    return new Date(Number(Y), Number(M) - 1, Number(D), 12, 0, 0, 0);
  }

  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function parseDateOnlySafe(raw: any): Date {
  const s = String(raw ?? "").trim();
  if (!s) return new Date(NaN);

  const datePart = /^\d{4}-\d{2}-\d{2}T/.test(s) ? s.slice(0, 10) : s;

  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const [y, m, d] = datePart.split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
  }

  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? new Date(NaN) : dt;
}

function startOfDay(d: Date) {
  const { year, month, day } = getSaoPauloDateParts(d);
  return new Date(`${year}-${month}-${day}T00:00:00${SAO_PAULO_OFFSET}`);
}

function endOfDay(d: Date) {
  const start = startOfDay(d);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

const FAIR_USE_TURMA_MES = 30;

type CanKey = Parameters<typeof can>[1];

const CAP_CRIAR_TREINO: CanKey = "Treinos:CriarProgramado" as CanKey;
const FEAT = {
  TREINOS_ILIMITADOS: "treinos.ilimitados" as CanKey,
  ROTINAS_ILIMITADAS: "rotinas.ilimitadas" as CanKey,
  AGENDAMENTO_LOTE: "agendamento.lote" as CanKey,
  AGENDAMENTO_PESSOAL: "agendamento.pessoal" as CanKey,
} as const;

async function herdarVideoParaTemporario(nome: string): Promise<string | null> {
  const clean = String(nome || "").trim();
  if (!clean) return null;

  const ex = await prisma.exercicio.findFirst({
    where: {
      nome: { equals: clean, mode: "insensitive" },
      NOT: [{ videoDemonstrativoUrl: null }, { videoDemonstrativoUrl: "" }],
    },
    select: { videoDemonstrativoUrl: true },
  });

  return ex?.videoDemonstrativoUrl ? String(ex.videoDemonstrativoUrl) : null;
}

export async function obterLimiteDiarioTreinos(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const atletaOperacao = await resolverAtletaOperacao(req);

    if (!atletaOperacao) {
      return res.status(403).json({
        code: "ATLETA_ACCESS_DENIED",
        message:
          "Você não possui permissão para consultar os treinos deste atleta.",
      });
    }

    const resultado = await consultarLimiteDiarioTreinos(
      atletaOperacao.atletaId,
      new Date()
    );

    return res.json({
      ...resultado,
      atletaId: atletaOperacao.atletaId,
      unlimited: resultado.exempt,
    });
  } catch (error) {
    console.error(
      "[TREINOS] Erro ao consultar limite diário:",
      error
    );

    return res.status(500).json({
      code: "DAILY_TRAINING_LIMIT_QUERY_FAILED",
      message:
        "Não foi possível consultar os treinos realizados hoje.",
    });
  }
}

export async function realizadosCount(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const treinoId = String(
      req.query.treinoId || req.query.treinoProgramadoId || "",
    ).trim();

    if (!treinoId) {
      return res.json({ realizadoCount: 0 });
    }

    const realizadoCount = await prisma.treinoAgendado.count({
      where: {
        treinoProgramadoId: treinoId,
        status: "CONCLUIDO",
      },
    });

    return res.json({ realizadoCount });
  } catch (e) {
    console.error("[realizados-count]", e);
    return res.json({ realizadoCount: 0 });
  }
}

export async function agendarTreinoPessoal(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para agendar treino para este atleta.",
        });
    }

    const atletaId =
      atletaOperacao
        .atletaId;

    const atletaUsuarioId =
      atletaOperacao
        .atletaUsuarioId;

    const {
      titulo,
      dataTreino,
      descricao,
    } =
      req.body as {
        titulo: string;
        dataTreino: string;
        descricao?: string;
      };

    if (
      !titulo ||
      !dataTreino
    ) {
      return res
        .status(400)
        .json({
          message:
            "Título e data são obrigatórios.",
        });
    }

    const novaData =
      parseDateInput(
        dataTreino
      );

    if (!novaData) {
      return res
        .status(400)
        .json({
          message:
            "dataTreino inválida",
        });
    }

    const dataExpiracao =
      new Date(
        novaData.getTime() +
          3 *
            24 *
            60 *
            60 *
            1000
      );

    const treino =
      await prisma.treinoAgendado.create({
        data: {
          titulo,

          atletaId,

          dataTreino:
            novaData,

          dataExpiracao,

          dataOriginal:
            novaData,

          status:
            TreinoAgendadoStatus.AGENDADO,

          local:
            null,

          treinoProgramadoId:
            null,
        },
      });

    await audit(req, {
      acao:
        "ALTERAR_AGENDA",

      entidade:
        "TreinoAgendado",

      entidadeId:
        treino.id,

      descricao:
        "Treino pessoal agendado",

      meta: {
        atletaId,

        executadoPorResponsavel:
          atletaOperacao
            .comoResponsavel,

        dataTreino:
          novaData,

        descricao:
          descricao ??
          null,
      },
    });

    syncAgendaAtleta(
      atletaUsuarioId,
      atletaId
    );

    return res
      .status(201)
      .json(treino);
  } catch (error) {
    console.error(
      "agendarTreinoPessoal",
      error
    );

    return res
      .status(500)
      .json({
        message:
          "Erro ao agendar treino pessoal.",
      });
  }
}

export async function agendarTreinoLote(
  req: AuthenticatedRequest,
  res: Response,
) {
  const user = getUserFromReq(req);

  if (!user || !can(user, FEAT.AGENDAMENTO_LOTE)) {
    return res.status(402).json({
      code: "UPGRADE_REQUIRED",
      message: "Agendamento em lote está disponível apenas para planos Pro.",
    });
  }

  const escopo =
    await resolverEscopoTreino(
      req
    );

  if (
    !escopo ||
    ![
      "professor",
      "clube",
      "escolinha",
      "admin",
    ].includes(
      String(
        escopo.tipo
      )
    )
  ) {
    return res.status(403).json({
      code:
        "ACTIVE_CONTEXT_MISMATCH",

      message:
        "O contexto ativo não pode fazer agendamento em lote.",
    });
  }

  const { treinoProgramadoId, atletasIds, dataTreino } = req.body as {
    treinoProgramadoId: string;
    atletasIds: string[];
    dataTreino: string;
  };

  if (!treinoProgramadoId || !atletasIds?.length || !dataTreino) {
    return res
      .status(400)
      .json({ message: "Dados incompletos para agendamento em lote." });
  }

  const dt = /T/.test(String(dataTreino))
    ? parseDateInput(dataTreino)
    : parseDateOnlySafe(dataTreino);
  if (!dt) {
    return res.status(400).json({ message: "dataTreino inválida" });
  }

  const dataExpiracao = new Date(dt.getTime() + 3 * 24 * 60 * 60 * 1000);

  const tp = await prisma.treinoProgramado.findUnique({
    where: { id: treinoProgramadoId },
    select: { nome: true },
  });
  if (!tp)
    return res
      .status(404)
      .json({ message: "Treino programado não encontrado." });

  const tpFull = await prisma.treinoProgramado.findUnique({
    where: { id: treinoProgramadoId },
    select: {
      id: true,
      nome: true,
      escolinhaId: true,
      clubeId: true,
      imagemUrl: true,
      professorId: true,
      professores: { select: { professorId: true } },
    },
  });

  if (!tpFull)
    return res
      .status(404)
      .json({ message: "Treino programado não encontrado." });

  let permitido = false;

  if (escopo.isAdmin) {
    permitido = true;
  }

  if (
    escopo.tipo ===
      "professor" &&
    escopo.professorId
  ) {
    permitido =
      tpFull.professorId ===
        escopo.professorId ||
      tpFull.professores.some(
        (p) =>
          p.professorId ===
          escopo.professorId
      );
  }

  if (
    escopo.tipo ===
      "clube" &&
    escopo.clubeId
  ) {
    permitido =
      tpFull.clubeId ===
      escopo.clubeId;
  }

  if (
    escopo.tipo ===
      "escolinha" &&
    escopo.escolinhaId
  ) {
    permitido =
      tpFull.escolinhaId ===
      escopo.escolinhaId;
  }

  if (!permitido) {
    return res.status(403).json({
      message:
        "Você não pode agendar este treino (não pertence à sua organização).",
    });
  }

  if (
    !escopo.isAdmin
  ) {
    const atletasPermitidos =
      new Set<string>();

    if (
      escopo.tipo ===
        "professor" &&
      escopo.professorId
    ) {
      const relacoes =
        await prisma
          .relacaoTreinamento
          .findMany({
            where: {
              professorId:
                escopo.professorId,

              atletaId: {
                in:
                  atletasIds,
              },

              ativo:
                true,

              encerradoEm:
                null,
            },

            select: {
              atletaId:
                true,
            },
          });

      for (
        const relacao of relacoes
      ) {
        if (
          relacao.atletaId
        ) {
          atletasPermitidos.add(
            relacao.atletaId
          );
        }
      }
    }

    if (
      escopo.tipo ===
        "clube" &&
      escopo.clubeId
    ) {
      const atletas =
        await prisma.atleta.findMany({
          where: {
            id: {
              in:
                atletasIds,
            },

            OR: [
              {
                clubeId:
                  escopo.clubeId,
              },

              {
                relacoesTreinamento: {
                  some: {
                    clubeId:
                      escopo.clubeId,

                    ativo:
                      true,

                    encerradoEm:
                      null,
                  },
                },
              },
            ],
          },

          select: {
            id: true,
          },
        });

      for (
        const atleta of atletas
      ) {
        atletasPermitidos.add(
          atleta.id
        );
      }
    }

    if (
      escopo.tipo ===
        "escolinha" &&
      escopo.escolinhaId
    ) {
      const atletas =
        await prisma.atleta.findMany({
          where: {
            id: {
              in:
                atletasIds,
            },

            OR: [
              {
                escolinhaId:
                  escopo.escolinhaId,
              },

              {
                relacoesTreinamento: {
                  some: {
                    escolinhaId:
                      escopo.escolinhaId,

                    ativo:
                      true,

                    encerradoEm:
                      null,
                  },
                },
              },
            ],
          },

          select: {
            id: true,
          },
        });

      for (
        const atleta of atletas
      ) {
        atletasPermitidos.add(
          atleta.id
        );
      }
    }

    const invalidos =
      atletasIds.filter(
        (id) =>
          !atletasPermitidos.has(
            id
          )
      );

    if (
      invalidos.length
    ) {
      return res.status(403).json({
        code:
          "ATHLETE_OUTSIDE_ACTIVE_CONTEXT",

        message:
          "Um ou mais atletas não pertencem ao contexto ativo.",

        invalidos,
      });
    }
  }

  const criados = await prisma.$transaction(
    atletasIds.map((atletaId) =>
      prisma.treinoAgendado.create({
        data: {
          titulo: tp.nome ?? "Treino",
          atletaId,
          treinoProgramadoId,
          dataTreino: dt,
          dataExpiracao,
          dataOriginal: dt,
          status: TreinoAgendadoStatus.AGENDADO,
        },
      }),
    ),
  );

  syncTreinoProgramado(treinoProgramadoId);

  await prisma.estatisticaTreino.upsert({
    where: { treinoId: treinoProgramadoId },
    create: {
      treinoId: treinoProgramadoId,
      realizacoes: 0,
      ultimoRealizadoEm: null,
    },
    update: {},
  });

  const deUsuarioId = String(req.userId || user.id || "");

  if (deUsuarioId) {
    const criadosComAtleta = criados.filter(
      (treino): treino is (typeof criados)[number] & { atletaId: string } =>
        typeof treino.atletaId === "string" && treino.atletaId.trim().length > 0
    );

    await Promise.allSettled(
      criadosComAtleta.map((treino) =>
        notificarNovoTreino(
          deUsuarioId,
          treino.atletaId,
          treino.id,
          treino.titulo || tp.nome || "Treino"
        )
      )
    );
  }

  return res.status(201).json({ ok: true });
}

async function atletaTemVinculo(atletaId: string) {
  const a = await prisma.atleta.findUnique({
    where: { id: atletaId },
    select: { id: true, clubeId: true, escolinhaId: true },
  });
  if (!a) return false;
  const relCount = await prisma.relacaoTreinamento.count({
    where: { atletaId },
  });
  return !!(a.clubeId || a.escolinhaId || relCount > 0);
}

function normalizeCategorias(input: any): Categoria[] {
  if (!input) return [];

  const arr = Array.isArray(input) ? input : [input];

  const mapa: Record<string, Categoria> = {
    sub3: "Sub3" as Categoria,
    sub5: "Sub5" as Categoria,
    sub7: "Sub7" as Categoria,
    sub9: "Sub9" as Categoria,
    sub11: "Sub11" as Categoria,
    sub13: "Sub13" as Categoria,
    sub15: "Sub15" as Categoria,
    sub16: "Sub16" as Categoria,
    livre: "Livre" as Categoria,
  };

  const out = arr.map((raw) => {
    const key = String(raw || "")
      .trim()
      .replace(/-/g, "")
      .toLowerCase();

    const valor = mapa[key];
    if (!valor) throw new Error("Categoria(s) inválida(s)");
    return valor;
  });

  return Array.from(new Set(out));
}

function normalizeTipoTreino(input: any): TipoTreino | undefined {
  if (!input) return undefined;
  const s = String(input).toLowerCase();
  if (s === "fisico" || s === "físico") return "Fisico";
  if (s === "tecnico" || s === "técnico") return "Tecnico";
  if (s === "tatico" || s === "tático") return "Tatico";
  if (s === "mental") return "Mental";
  return (Object.values(TipoTreino) as string[]).includes(String(input))
    ? (input as TipoTreino)
    : undefined;
}

const SESSOES_PADRAO_TREINO = [
  "Aquecimento",
  "Coletivo",
  "Treino de finalização",
];

function normalizarSessaoTreinoNome(nome: string) {
  return String(nome || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

async function resolverSessaoTreinoId(
  sessaoTreino?: any,
  sessaoTreinoId?: any,
) {
  const id = String(sessaoTreinoId ?? "").trim();
  if (id) {
    const existe = await prisma.treinoSessao.findUnique({
      where: { id },
      select: { id: true },
    });
    return existe?.id ?? null;
  }

  const nome = String(sessaoTreino ?? "").trim();
  if (!nome) return null;

  return (
    await prisma.treinoSessao.upsert({
      where: { nomeNormalizado: normalizarSessaoTreinoNome(nome) },
      update: { nome },
      create: {
        nome,
        nomeNormalizado: normalizarSessaoTreinoNome(nome),
      },
      select: { id: true },
    })
  ).id;
}

export async function listarSessoesTreino(req: Request, res: Response) {
  try {
    for (const nome of SESSOES_PADRAO_TREINO) {
      await prisma.treinoSessao.upsert({
        where: { nomeNormalizado: normalizarSessaoTreinoNome(nome) },
        update: { nome },
        create: {
          nome,
          nomeNormalizado: normalizarSessaoTreinoNome(nome),
        },
      });
    }

    const items = await prisma.treinoSessao.findMany({
      orderBy: { nome: "asc" },
    });

    return res.json({ items });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar sessões de treino.");
  }
}

export async function getCalendarioTreinos(
  req: Request,
  res: Response
) {
  try {
    const authReq =
      req as
        AuthenticatedRequest;

    const atletaOperacao =
      await resolverAtletaOperacao(
        authReq
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          error:
            "Você não possui permissão para consultar o calendário deste atleta.",
        });
    }

    const atletaId =
      atletaOperacao
        .atletaId;

    const {
      start,
      end
    } =
      req.query;

    if (!start || !end) {
      return res
        .status(400)
        .json({ error: "Parâmetros 'start' e 'end' são obrigatórios" });
    }

    const startDate = parseDateInput(start);
    const endDate = parseDateInput(end);

    if (!startDate || !endDate) {
      return res.status(400).json({ error: "Datas 'start'/'end' inválidas" });
    }

    const treinos = await prisma.treinoAgendado.findMany({
      where: {
        atletaId,
        dataTreino: { gte: startDate, lt: endDate },
      },
      include: {
        treinoProgramado: {
          include: {
            sessaoTreino: true,
            exercicios: {
              include: {
                exercicio: true,
                exercicioPersonalizado: true,
                exercicioTemporario: true,
              },
            },
          },
        },
      },
      orderBy: { dataTreino: "asc" },
    });

    const eventos = treinos.map((t) => ({
      id: t.id,
      titulo: t.titulo,
      start: t.dataTreino,
      end: t.dataExpiracao ?? t.dataTreino,
      status: t.status,
      treinoProgramadoId: t.treinoProgramadoId,
      nivel: t.treinoProgramado?.nivel ?? null,
      categoria: t.treinoProgramado?.categoria ?? [],
      sessaoTreinoId: t.treinoProgramado?.sessaoTreinoId ?? null,
      sessaoTreino: t.treinoProgramado?.sessaoTreino ?? null,
      sessaoTreinoNome: t.treinoProgramado?.sessaoTreino?.nome ?? null,
    }));

    return res.json(eventos);
  } catch (err) {
    console.error("Erro ao buscar calendário de treinos:", err);
    return res.status(500).json({ error: "Erro ao buscar calendário" });
  }
}

async function notificarNovoTreino(
  deUsuarioId: string,
  atletaId: string,
  treinoId: string,
  titulo: string,
) {
  const atleta = await prisma.atleta.findUnique({
    where: { id: atletaId },
    select: { usuarioId: true },
  });
  if (!atleta) return;

  const saved = await prisma.mensagem.create({
    data: {
      deId: deUsuarioId,
      paraId: atleta.usuarioId,
      tipo: "NORMAL",
      conteudo: `NOVO_TREINO:${treinoId}:${titulo}`,
    },
  });

  const io =
    getIO();

  if (io) {
    const payload = {
      ...saved,
      pending: false,
    };

    io.to(
      `u:${atleta.usuarioId}`
    ).emit(
      "novaMensagem",
      payload
    );

    io.to(
      `u:${deUsuarioId}`
    ).emit(
      "novaMensagem",
      payload
    );
  }

  try {
    await criarNotificacaoEEnviarPush({
      usuarioId: atleta.usuarioId,
      actorId: deUsuarioId,
      tipo: NotificacaoTipo.TREINO,
      titulo: "Novo treino agendado",
      mensagem: `Um novo treino foi agendado para você: ${titulo}`,
      link: `/treinos/unico?agendadoId=${encodeURIComponent(treinoId)}`,
    });
  } catch (e) {
    console.warn("[notificarNovoTreino] falha ao criar push:", e);
  }
}

function syncAgendaAtleta(
  usuarioId: string,
  atletaId?: string
) {
  const io =
    getIO();

  if (
    !io ||
    !usuarioId
  ) {
    return;
  }

  io.to(
    `u:${usuarioId}`
  ).emit(
    "agenda:sync",
    {
      usuarioId,

      atletaId:
        atletaId ??
        null,
    }
  );
}

function syncTreinoProgramado(treinoProgramadoId: string) {
  const io = getIO();
  if (!io || !treinoProgramadoId) return;

  io.to("treinos:programados").emit("treinos:sync", { treinoProgramadoId });
}

type EscopoTreino = {
  usuarioId:
    string;

  isAdmin:
    boolean;

  tipo:
    | "atleta"
    | "responsavel"
    | "professor"
    | "clube"
    | "escolinha"
    | "admin"
    | null;

  id:
    string | null;

  professorId:
    string | null;

  clubeId:
    string | null;

  escolinhaId:
    string | null;

  atletaId:
    string | null;
};

async function resolverEscopoTreino(
  req: AuthenticatedRequest
): Promise<EscopoTreino | null> {
  const usuarioId =
    String(
      req.userId ??
      req.usuarioId ??
      req.user?.id ??
      ""
    ).trim();

  if (!usuarioId) {
    return null;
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

      tipo:
        "admin",

      id:
        usuarioId,

      professorId:
        null,

      clubeId:
        null,

      escolinhaId:
        null,

      atletaId:
        null,
    };
  }

  const contexto =
    await getActiveContext(
      usuarioId
    );

  if (!contexto) {
    return null;
  }

  /*
   * Contexto de organização.
   *
   * Clube FootEra — Proprietário
   * Clube FootEra — Professor
   * Escolinha X — Professor
   */
  if (
    contexto.kind ===
      "ORGANIZATION" &&
    contexto
      .legacyOrganizationId
  ) {
    const legacyId =
      String(
        contexto
          .legacyOrganizationId
      );

    if (
      contexto.organizationType ===
      TipoOrganizacao.CLUBE
    ) {
      return {
        usuarioId,
        isAdmin: false,

        tipo:
          "clube",

        id:
          legacyId,

        professorId:
          contexto.tipoUsuario ===
            TipoUsuario.Professor
            ? contexto.tipoUsuarioId ??
              null
            : null,

        clubeId:
          legacyId,

        escolinhaId:
          null,

        atletaId:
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

        tipo:
          "escolinha",

        id:
          legacyId,

        professorId:
          contexto.tipoUsuario ===
            TipoUsuario.Professor
            ? contexto.tipoUsuarioId ??
              null
            : null,

        clubeId:
          null,

        escolinhaId:
          legacyId,

        atletaId:
          null,
      };
    }
  }

  /*
   * Contexto pessoal.
   */
  if (
    contexto.kind ===
    "PERSONAL"
  ) {
    if (
      contexto.tipoUsuario ===
        TipoUsuario.Atleta &&
      contexto.tipoUsuarioId
    ) {
      return {
        usuarioId,
        isAdmin: false,

        tipo:
          "atleta",

        id:
          contexto.tipoUsuarioId,

        atletaId:
          contexto.tipoUsuarioId,

        professorId:
          null,

        clubeId:
          null,

        escolinhaId:
          null,
      };
    }

    if (
      contexto.tipoUsuario ===
        TipoUsuario.Responsavel
    ) {
      return {
        usuarioId,
        isAdmin:
          false,

        tipo:
          "responsavel",

        id:
          usuarioId,

        professorId:
          null,

        clubeId:
          null,

        escolinhaId:
          null,

        atletaId:
          null,
      };
    }

    if (
      contexto.tipoUsuario ===
        TipoUsuario.Professor &&
      contexto.tipoUsuarioId
    ) {
      return {
        usuarioId,
        isAdmin: false,

        tipo:
          "professor",

        id:
          contexto.tipoUsuarioId,

        professorId:
          contexto.tipoUsuarioId,

        clubeId:
          null,

        escolinhaId:
          null,

        atletaId:
          null,
      };
    }
  }

  return {
    usuarioId,
    isAdmin: false,

    tipo:
      null,

    id:
      null,

    professorId:
      null,

    clubeId:
      null,

    escolinhaId:
      null,

    atletaId:
      null,
  };
}

type AtletaOperacao = {
  atletaId: string;
  atletaUsuarioId: string;
  executorUsuarioId: string;
  comoResponsavel: boolean;
};

async function atletaPossuiPapelAtivo(
  atletaId: string
): Promise<boolean> {
  const atleta = await prisma.atleta.findUnique({
    where: { id: atletaId },
    select: {
      usuarioId: true,
      usuario: {
        select: {
          deletedAt: true,
          tipo: true,
          papeis: {
            select: {
              papel: true,
              status: true,
            },
          },
        },
      },
    },
  });

  if (!atleta?.usuario || atleta.usuario.deletedAt) {
    return false;
  }

  const papeis = atleta.usuario.papeis;

  if (papeis.length === 0) {
    return atleta.usuario.tipo === TipoUsuario.Atleta;
  }

  return papeis.some(
    (registro) =>
      registro.papel === TipoUsuario.Atleta &&
      registro.status === StatusUsuarioPapel.ATIVO
  );
}

async function resolverAtletaPorReferencia(
  referencia: string
) {
  const ref = String(referencia ?? "").trim();

  if (!ref) {
    return null;
  }

  const atleta = await prisma.atleta.findFirst({
    where: {
      OR: [
        { id: ref },
        { usuarioId: ref },
      ],
    },
    select: {
      id: true,
      usuarioId: true,
    },
  });

  if (!atleta) {
    return null;
  }

  if (!(await atletaPossuiPapelAtivo(atleta.id))) {
    return null;
  }

  return atleta;
}

async function resolverAtletaOperacao(
  req: AuthenticatedRequest
): Promise<AtletaOperacao | null> {
  const executorUsuarioId =
    String(
      req.userId ?? ""
    ).trim();

  if (!executorUsuarioId) {
    return null;
  }

  const contexto =
    await getActiveContext(
      executorUsuarioId
    );

  if (
    !contexto ||
    contexto.kind !==
      "PERSONAL"
  ) {
    return null;
  }

  const atletaIdSolicitado =
    String(
      req.query
        ?.atletaId ??
      req.body
        ?.atletaId ??
      ""
    ).trim();

  if (
    contexto.tipoUsuario ===
    TipoUsuario.Atleta
  ) {
    const atleta =
      await prisma.atleta.findUnique({
        where: {
          usuarioId:
            executorUsuarioId,
        },

        select: {
          id: true,
          usuarioId: true,
        },
      });

    if (!atleta) {
      return null;
    }

    if (!(await atletaPossuiPapelAtivo(atleta.id))) {
      return null;
    }

    if (
      atletaIdSolicitado &&
      atletaIdSolicitado !==
        atleta.id
    ) {
      return null;
    }

    return {
      atletaId:
        atleta.id,

      atletaUsuarioId:
        atleta.usuarioId,

      executorUsuarioId,

      comoResponsavel:
        false,
    };
  }

  if (
    contexto.tipoUsuario ===
    TipoUsuario.Responsavel
  ) {
    if (
      !atletaIdSolicitado
    ) {
      return null;
    }

    const atletaAlvo =
      await resolverAtletaPorReferencia(
        atletaIdSolicitado
      );

    if (!atletaAlvo) {
      return null;
    }

    const autorizado =
      await verificarPermissaoResponsavelAtleta({
        responsavelUsuarioId: executorUsuarioId,
        atletaId: atletaAlvo.id,
        permissao: "podeGerenciarTreinos",
      });

    if (!autorizado) {
      return null;
    }

    return {
      atletaId:
        atletaAlvo.id,

      atletaUsuarioId:
        atletaAlvo.usuarioId,

      executorUsuarioId,

      comoResponsavel:
        true,
    };
  }

  return null;
}

async function resolveEntidade(
  usuarioOuEntidadeId: string,
): Promise<
  | { tipo: "professor"; id: string }
  | { tipo: "clube"; id: string }
  | { tipo: "escolinha"; id: string }
  | null
> {
  const [prof, clube, escola] = await Promise.all([
    prisma.professor.findFirst({
      where: {
        OR: [{ id: usuarioOuEntidadeId }, { usuarioId: usuarioOuEntidadeId }],
      },
      select: { id: true },
    }),
    prisma.clube.findFirst({
      where: {
        OR: [{ id: usuarioOuEntidadeId }, { usuarioId: usuarioOuEntidadeId }],
      },
      select: { id: true },
    }),
    prisma.escolinha.findFirst({
      where: {
        OR: [{ id: usuarioOuEntidadeId }, { usuarioId: usuarioOuEntidadeId }],
      },
      select: { id: true },
    }),
  ]);
  if (prof) return { tipo: "professor", id: prof.id };
  if (clube) return { tipo: "clube", id: clube.id };
  if (escola) return { tipo: "escolinha", id: escola.id };
  return null;
}

async function getProfessoresVinculadosDaEscolinha(escolinhaId: string) {
  const links = await prisma.professorEscolinha.findMany({
    where: { escolinhaId },
    select: { professor: { select: { id: true, nome: true } } },
  });

  const fromM2M = links.map((l) => l.professor);

  const legacy = await prisma.professor.findMany({
    where: { escolinhaId },
    select: { id: true, nome: true },
  });

  const map = new Map<string, { id: string; nome: string }>();
  for (const p of [...fromM2M, ...legacy]) {
    if (p?.id) map.set(p.id, p);
  }
  return [...map.values()];
}

async function getProfessorIdsDaEscolinha(escolinhaId: string) {
  const profs = await getProfessoresVinculadosDaEscolinha(escolinhaId);
  return profs.map((p) => p.id);
}

async function getEscolinhaIdDoProfessor(
  professorId: string,
): Promise<string | null> {
  if (!professorId) return null;

  const p = await prisma.professor.findUnique({
    where: { id: professorId },
    select: { escolinhaId: true },
  });
  if (p?.escolinhaId) return p.escolinhaId;

  const link = await prisma.professorEscolinha.findFirst({
    where: { professorId },
    orderBy: { createdAt: "desc" },
    select: { escolinhaId: true },
  });

  return link?.escolinhaId ?? null;
}

async function getProfessoresVinculadosDoClube(clubeId: string) {
  const links = await prisma.professorClube.findMany({
    where: { clubeId },
    select: { professor: { select: { id: true, nome: true } } },
  });

  const fromM2M = links.map((l) => l.professor);

  const legacy = await prisma.professor.findMany({
    where: { clubeId },
    select: { id: true, nome: true },
  });

  const map = new Map<string, { id: string; nome: string }>();
  for (const p of [...fromM2M, ...legacy]) {
    if (p?.id) map.set(p.id, p);
  }
  return [...map.values()];
}

async function getProfessorIdsDoClube(clubeId: string) {
  const profs = await getProfessoresVinculadosDoClube(clubeId);
  return profs.map((p) => p.id);
}

async function getClubeIdDoProfessor(
  professorId: string,
): Promise<string | null> {
  if (!professorId) return null;

  const p = await prisma.professor.findUnique({
    where: { id: professorId },
    select: { clubeId: true },
  });
  if (p?.clubeId) return p.clubeId;

  const link = await prisma.professorClube.findFirst({
    where: { professorId },
    orderBy: { createdAt: "desc" },
    select: { clubeId: true },
  });

  return link?.clubeId ?? null;
}

async function buildTreinosWhereByLogin(
  req: AuthenticatedRequest
) {
  const escopo =
    await resolverEscopoTreino(
      req
    );

  if (!escopo) {
    return null;
  }

  if (
    escopo.isAdmin
  ) {
    return {};
  }

  /*
   * Professor pessoal:
   * somente treinos próprios ou
   * onde é colaborador.
   */
  if (
    escopo.tipo ===
      "professor" &&
    escopo.professorId
  ) {
    return {
      OR: [
        {
          professorId:
            escopo.professorId,
        },

        {
          professores: {
            some: {
              professorId:
                escopo.professorId,
            },
          },
        },
      ],
    };
  }

  /*
   * Clube ativo.
   *
   * Não mistura automaticamente
   * outros Clubes em que o Professor
   * dessa conta trabalha.
   */
  if (
    escopo.tipo ===
      "clube" &&
    escopo.clubeId
  ) {
    return {
      clubeId:
        escopo.clubeId,
    };
  }

  if (
    escopo.tipo ===
      "escolinha" &&
    escopo.escolinhaId
  ) {
    return {
      escolinhaId:
        escopo.escolinhaId,
    };
  }

  /*
   * Atleta:
   * continua podendo visualizar
   * treinos disponíveis por seus
   * vínculos atuais.
   */
  if (
    escopo.tipo ===
      "atleta"
  ) {
    const ctx =
      await idsInstituicoesAtuais(
        prisma,
        escopo.usuarioId
      );

    const or:
      Prisma.TreinoProgramadoWhereInput[] =
      [];

    if (
      ctx.clubes.length
    ) {
      or.push({
        clubeId: {
          in:
            ctx.clubes,
        },
      });
    }

    if (
      ctx.escolinhas.length
    ) {
      or.push({
        escolinhaId: {
          in:
            ctx.escolinhas,
        },
      });
    }

    if (
      ctx.professores.length
    ) {
      /*
      * Professor principal/legado
      * associado ao treino.
      */
      or.push({
        professorId: {
          in:
            ctx.professores,
        },
      });

      /*
      * Professor que efetivamente
      * criou o treino.
      */
      or.push({
        criadorProfessorId: {
          in:
            ctx.professores,
        },
      });

      /*
      * Professores colaboradores
      * associados ao treino.
      */
      or.push({
        professores: {
          some: {
            professorId: {
              in:
                ctx.professores,
            },
          },
        },
      });
    }

    return or.length
      ? {
          OR:
            or,
        }
      : {
          id: {
            in: [],
          },
        };
  }

  if (
    escopo.tipo ===
      "responsavel"
  ) {
    const atletaRef =
      String(
        req.query
          ?.atletaId ??
        ""
      ).trim();

    if (!atletaRef) {
      return {
        id: {
          in: [],
        },
      };
    }

  const atletaAlvo =
    await resolverAtletaPorReferencia(
      atletaRef
    );

  if (!atletaAlvo) {
    return {
      id: {
        in: [],
      },
    };
  }

  const autorizado =
    await verificarPermissaoResponsavelAtleta({
      responsavelUsuarioId: escopo.usuarioId,
      atletaId: atletaAlvo.id,
      permissao: "podeGerenciarTreinos",
    });

  if (!autorizado) {
    return {
      id: {
        in: [],
      },
    };
  }

  const ctx =
    await idsInstituicoesAtuais(
      prisma,
      atletaAlvo.usuarioId
    );

  const or:
    Prisma.TreinoProgramadoWhereInput[] =
    [];

  if (
    ctx.clubes.length
  ) {
    or.push({
      clubeId: {
        in:
          ctx.clubes,
      },
    });
  }

  if (
    ctx.escolinhas.length
  ) {
    or.push({
      escolinhaId: {
        in:
          ctx.escolinhas,
      },
    });
  }

  if (
    ctx.professores.length
  ) {
    or.push({
      professorId: {
        in:
          ctx.professores,
      },
    });

    or.push({
      criadorProfessorId: {
        in:
          ctx.professores,
      },
    });

    or.push({
      professores: {
        some: {
          professorId: {
            in:
              ctx.professores,
          },
        },
      },
    });
  }

  return or.length
    ? {
        OR:
          or,
      }
    : {
        id: {
          in: [],
        },
      };
}

  return {
    id: {
      in: [],
    },
  };
}

export async function treinosDisponiveis(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const where = await buildTreinosWhereByLogin(req);
    if (!where)
      return res.status(401).json({ message: "Usuário não autenticado." });

    const treinos = await prisma.treinoProgramado.findMany({
      where,
      include: {
        exercicios: {
          include: {
            exercicio: true,
            exercicioPersonalizado: true,
            exercicioTemporario: true,
          },
        },
        professores: {
          include: { professor: { select: { id: true, nome: true } } },
        },
        Professor: { select: { id: true, nome: true } },
        clube: { select: { id: true, nome: true } },
        escolinha: { select: { id: true, nome: true } },
        criadorProfessor: {
          select: { id: true, nome: true },
        },
        criadorUsuario: {
          select: {
            id: true,
            nome: true,
            nomeDeUsuario: true,
            tipo: true,
          },
        },
        sessaoTreino: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const resposta = treinos.map((t) => {
      const criadores: Array<{
        tipo: "Professor" | "Clube" | "Escolinha";
        id: string;
        nome: string;
      }> = [];

      if ((t as any).Professor) {
        criadores.push({
          tipo: "Professor",
          id: (t as any).Professor.id,
          nome: (t as any).Professor.nome,
        });
      }

      if (t.professores?.length) {
        for (const p of t.professores) {
          const exists = criadores.some(
            (c) => c.tipo === "Professor" && c.id === p.professor.id,
          );
          if (!exists) {
            criadores.push({
              tipo: "Professor",
              id: p.professor.id,
              nome: p.professor.nome,
            });
          }
        }
      }

      if (t.clube)
        criadores.push({ tipo: "Clube", id: t.clube.id, nome: t.clube.nome });
      if (t.escolinha)
        criadores.push({
          tipo: "Escolinha",
          id: t.escolinha.id,
          nome: t.escolinha.nome,
        });

      return {
        id: t.id,
        nome: t.nome,
        descricao: t.descricao,
        nivel: t.nivel,
        duracao: t.duracao,
        objetivo: t.objetivo,
        dicas: t.dicas,
        pontuacao: t.pontuacao ?? null,
        clubeId: (t as any).clubeId ?? null,
        escolinhaId: (t as any).escolinhaId ?? null,
        professorId: (t as any).professorId ?? null,
        criadorProfessorId: (t as any).criadorProfessorId ?? null,
        criadores,
        sessaoTreinoId: (t as any).sessaoTreinoId ?? null,
        sessaoTreino: (t as any).sessaoTreino ?? null,
        sessaoTreinoNome: (t as any).sessaoTreino?.nome ?? null,
        tipoTreino: t.tipoTreino ?? null,
        exercicios: t.exercicios.map((e) => {
          const resolved =
            e.exercicio ??
            e.exercicioTemporario ??
            e.exercicioPersonalizado ??
            null;

          return {
            id: e.id,
            ordem: e.ordem ?? null,
            series: e.series ?? null,
            repeticoes: e.repeticoes ?? "",
            duracao: e.duracao ?? null,
            descanso: e.descanso ?? null,
            descricaoExecucao: e.descricaoExecucao ?? null,
            exercicioId: e.exercicioId ?? null,
            exercicioTemporarioId: e.exercicioTemporarioId ?? null,
            exercicioPersonalizadoId: e.exercicioPersonalizadoId ?? null,
            exercicio: resolved
              ? {
                  tipo: e.exercicio
                    ? "catalogo"
                    : e.exercicioTemporario
                      ? "temporario"
                      : "personalizado",
                  id: resolved.id,
                  codigo: (resolved as any).codigo ?? null,
                  nome: resolved.nome ?? "Exercício",
                  descricao:
                    (resolved as any).descricao ??
                    (resolved as any).objetivo ??
                    null,
                  videoUrl:
                    (resolved as any).videoUrl ??
                    (resolved as any).videoDemonstrativoUrl ??
                    null,
                  videoPosterUrl: (resolved as any).videoPosterUrl ?? null,
                }
              : null,
          };
        }),
      };
    });

    return res.json(resposta);
  } catch (error) {
    console.error("Erro ao buscar treinos disponíveis:", error);
    return res
      .status(500)
      .json({ message: "Erro ao buscar treinos disponíveis" });
  }
}

export async function treinosPublicosProfessoresParceiros(
  _req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const professoresParceiros = await prisma.professor.findMany({
      where: { usuario: { is: { parceiro: true } } },
      select: { id: true },
    });

    const professorIds = professoresParceiros.map((p) => p.id);
    if (!professorIds.length) return res.json([]);

    const include = {
      exercicios: {
        include: {
          exercicio: true,
          exercicioTemporario: true,
          exercicioPersonalizado: true,
        },
        orderBy: { ordem: "asc" as const },
      },
      professores: {
        include: { professor: { select: { id: true, nome: true } } },
      },
      Professor: { select: { id: true, nome: true } },
      criadorProfessor: { select: { id: true, nome: true } },
      clube: { select: { id: true, nome: true } },
      escolinha: { select: { id: true, nome: true } },
      sessaoTreino: true,
    } satisfies Prisma.TreinoProgramadoInclude;

    const treinos = await prisma.treinoProgramado.findMany({
      where: {
        OR: [
          { criadorProfessorId: { in: professorIds } },
          { professorId: { in: professorIds } },
          { professores: { some: { professorId: { in: professorIds } } } },
        ],
      },
      include,
      orderBy: { createdAt: "desc" },
    });

    const resposta = treinos.map((t) => {
      const criadores: Array<{
        tipo: "Professor" | "Clube" | "Escolinha";
        id: string;
        nome: string;
      }> = [];

      if (t.criadorProfessor) {
        criadores.push({
          tipo: "Professor",
          id: t.criadorProfessor.id,
          nome: t.criadorProfessor.nome,
        });
      }

      if (t.Professor) {
        const exists = criadores.some(
          (c) => c.tipo === "Professor" && c.id === t.Professor!.id,
        );
        if (!exists) {
          criadores.push({
            tipo: "Professor",
            id: t.Professor.id,
            nome: t.Professor.nome,
          });
        }
      }

      for (const link of t.professores) {
        const prof = link.professor;
        const exists = criadores.some(
          (c) => c.tipo === "Professor" && c.id === prof.id,
        );
        if (!exists) {
          criadores.push({ tipo: "Professor", id: prof.id, nome: prof.nome });
        }
      }

      if (t.clube)
        criadores.push({ tipo: "Clube", id: t.clube.id, nome: t.clube.nome });
      if (t.escolinha)
        criadores.push({
          tipo: "Escolinha",
          id: t.escolinha.id,
          nome: t.escolinha.nome,
        });

      return {
        id: t.id,
        nome: t.nome,
        descricao: t.descricao,
        nivel: t.nivel,
        duracao: t.duracao,
        objetivo: t.objetivo,
        dicas: t.dicas,
        pontuacao: t.pontuacao ?? null,
        clubeId: (t as any).clubeId ?? null,
        escolinhaId: (t as any).escolinhaId ?? null,
        professorId: (t as any).professorId ?? null,
        criadorProfessorId: (t as any).criadorProfessorId ?? null,
        categoria: t.categoria ?? [],
        tipoTreino: t.tipoTreino ?? null,
        criadores,
        sessaoTreinoId: (t as any).sessaoTreinoId ?? null,
        sessaoTreino: (t as any).sessaoTreino ?? null,
        sessaoTreinoNome: (t as any).sessaoTreino?.nome ?? null,
        exercicios: t.exercicios.map((row: any) => {
          const base =
            row.exercicio ||
            row.exercicioPersonalizado ||
            row.exercicioTemporario ||
            null;

          return {
            id: String(row.id),
            ordem: row.ordem ?? null,
            exercicio: row.exercicio ?? null,
            exercicioPersonalizado: row.exercicioPersonalizado ?? null,
            exercicioTemporario: row.exercicioTemporario ?? null,
            nome: base?.nome ?? null,
            descricao:
              (base as any)?.descricao ?? (base as any)?.objetivo ?? null,
            videoDemonstrativoUrl: base?.videoDemonstrativoUrl ?? null,
            videoPosterUrl: base?.videoPosterUrl ?? null,
            nivel: base?.nivel ?? null,
            series: (base as any)?.series ?? row.series ?? null,
            repeticoes: (base as any)?.repeticoes ?? row.repeticoes ?? null,
            duracao: (base as any)?.duracao ?? row.duracao ?? null,
            descanso: (base as any)?.descanso ?? row.descanso ?? null,
          };
        }),
      };
    });

    return res.json(resposta);
  } catch (error) {
    console.error(
      "Erro ao buscar treinos públicos (professores parceiros):",
      error,
    );
    return res
      .status(500)
      .json({ message: "Erro ao buscar treinos públicos." });
  }
}

export async function salvarTreinoNaBiblioteca(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para salvar treino para este atleta.",
        });
    }

    const atletaId =
      atletaOperacao
        .atletaId;

    const atletaUsuarioId =
      atletaOperacao
        .atletaUsuarioId;

    const {
      treinoProgramadoId,
    } =
      req.body as {
        treinoProgramadoId?:
          string;
      };

    if (
      !treinoProgramadoId
    ) {
      return res
        .status(400)
        .json({
          message:
            "treinoProgramadoId é obrigatório.",
        });
    }

    const treinoProgramado =
      await prisma
        .treinoProgramado
        .findUnique({
          where: {
            id:
              treinoProgramadoId,
          },

          select: {
            nome: true,
            descricao: true,
          },
        });

    if (
      !treinoProgramado
    ) {
      return res
        .status(404)
        .json({
          message:
            "Treino programado não encontrado.",
        });
    }

    /*
     * O limite pertence à criança,
     * não ao responsável.
     *
     * Por enquanto usamos FREE como
     * fallback. Depois podemos resolver
     * o plano real do contexto Atleta.
     */
    const planoAtleta =
      "FREE";

    await enforceFeatureLimit({
      prisma,

      feature:
        "TREINO_SALVO",

      atletaId,

      usuarioId:
        atletaUsuarioId,

      plano:
        planoAtleta,
    });

    const existente =
      await prisma
        .treinoSalvo
        .findFirst({
          where: {
            usuarioId:
              atletaUsuarioId,

            treinoProgramadoId,
          },

          select: {
            id: true,
          },
        });

    if (existente) {
      return res
        .status(409)
        .json({
          message:
            "Esse treino já está na biblioteca deste atleta.",
        });
    }

    const salvo =
      await prisma
        .treinoSalvo
        .create({
          data: {
            usuarioId:
              atletaUsuarioId,

            treinoProgramadoId,

            titulo:
              treinoProgramado
                .nome ??
              "Treino salvo",

            conteudo:
              treinoProgramado
                .descricao ??
              "Treino salvo na sua biblioteca.",
          },
        });

    await audit(req, {
      acao:
        "ALTERAR_AGENDA",

      entidade:
        "TreinoSalvo",

      entidadeId:
        salvo.id,

      descricao:
        "Treino salvo na biblioteca",

      meta: {
        atletaId,

        treinoProgramadoId,

        executadoPorResponsavel:
          atletaOperacao
            .comoResponsavel,
      },
    });

    return res
      .status(201)
      .json(salvo);
  } catch (err: any) {
    if (
      (err as FeatureLimitError)
        ?.code ===
      "LIMIT_REACHED"
    ) {
      const fl =
        err as FeatureLimitError;

      const capability =
        fl.capability;

      const window =
        fl.window;

      const allowed =
        fl.allowed;

      const remaining =
        fl.remaining;

      const upgradeHint =
        UPGRADE_HINT_BY_CAP[
          capability
        ];

      return sendLimitInfo(
        res,
        {
          capability,
          window,
          allowed,
          remaining,

          ...(upgradeHint
            ? {
                upgradeHint,
              }
            : {}),
        }
      );
    }

    console.error(
      "salvarTreinoNaBiblioteca",
      err
    );

    return res
      .status(500)
      .json({
        message:
          "Erro ao salvar treino na biblioteca.",
      });
  }
}

export async function listarTodosTreinosProgramados(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const where = await buildTreinosWhereByLogin(req);
    if (!where)
      return res.status(401).json({ message: "Usuário não autenticado." });

    const rows = await prisma.treinoProgramado.findMany({
      where,
      include: {
        exercicios: {
          select: {
            id: true,
            ordem: true,
            repeticoes: true,
            series: true,
            duracao: true,
            descanso: true,
            descricaoExecucao: true,
            exercicioId: true,
            exercicioPersonalizadoId: true,
            exercicioTemporarioId: true,
            exercicio: {
              select: {
                id: true,
                nome: true,
                objetivo: true,
                videoDemonstrativoUrl: true,
                nivel: true,
              },
            },

            exercicioTemporario: {
              select: {
                id: true,
                nome: true,
                descricao: true,
                videoDemonstrativoUrl: true,
                videoPosterUrl: true,
                nivel: true,
              },
            },

            exercicioPersonalizado: {
              select: {
                id: true,
                nome: true,
                descricao: true,
                videoDemonstrativoUrl: true,
                videoPosterUrl: true,
                nivel: true,
              },
            },
          },
        },
        professores: {
          include: { professor: { select: { id: true, nome: true } } },
        },
        Professor: { select: { id: true, nome: true } },
        clube: { select: { id: true, nome: true } },
        escolinha: { select: { id: true, nome: true } },
        criadorProfessor: {
          select: { id: true, nome: true },
        },
        criadorUsuario: {
          select: {
            id: true,
            nome: true,
            nomeDeUsuario: true,
            tipo: true,
          },
        },
        sessaoTreino: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const treinoIds = rows.map((t) => t.id);
    const subsAll = await prisma.submissaoTreino.groupBy({
      by: ["treinoAgendadoId"],
      where: {
        treinoAgendado: {
          treinoProgramadoId: { in: treinoIds },
        },
      },
      _count: { _all: true },
    });

    const subsApproved = await prisma.submissaoTreino.groupBy({
      by: ["treinoAgendadoId"],
      where: {
        aprovado: true,
        treinoAgendado: {
          treinoProgramadoId: { in: treinoIds },
        },
      },
      _count: { _all: true },
    });

    const agIdsAll = subsAll.map((x) => x.treinoAgendadoId);
    const agIdsAp = subsApproved.map((x) => x.treinoAgendadoId);
    const agMap = await prisma.treinoAgendado.findMany({
      where: { id: { in: Array.from(new Set([...agIdsAll, ...agIdsAp])) } },
      select: { id: true, treinoProgramadoId: true },
    });

    const treinoByAg: Record<string, string> = {};
    for (const a of agMap)
      treinoByAg[String(a.id)] = String(a.treinoProgramadoId);

    const enviadosMap: Record<string, number> = {};
    for (const row of subsAll) {
      const treinoId = treinoByAg[String(row.treinoAgendadoId)];
      if (!treinoId) continue;
      enviadosMap[treinoId] =
        (enviadosMap[treinoId] || 0) + (row._count?._all || 0);
    }

    const aprovadosMap: Record<string, number> = {};
    for (const row of subsApproved) {
      const treinoId = treinoByAg[String(row.treinoAgendadoId)];
      if (!treinoId) continue;
      aprovadosMap[treinoId] =
        (aprovadosMap[treinoId] || 0) + (row._count?._all || 0);
    }

    const statsRows = await prisma.estatisticaTreino.findMany({
      where: { treinoId: { in: treinoIds } },
      select: { treinoId: true, realizacoes: true },
    });

    const feitosMap: Record<string, number> = {};
    for (const s of statsRows)
      feitosMap[String(s.treinoId)] = Number(s.realizacoes ?? 0);

    const out = rows.map((t) => {
      const criadores: { tipo: string; id: string; nome: string }[] = [];
      if (t.criadorUsuario) {
        criadores.push({
          tipo: String(t.criadorUsuario.tipo),
          id: t.criadorUsuario.id,
          nome:
            t.criadorUsuario.nome ||
            t.criadorUsuario.nomeDeUsuario,
        });
      }

      if (t.criadorProfessor) {
        criadores.push({
          tipo: "Professor",
          id: t.criadorProfessor.id,
          nome: t.criadorProfessor.nome,
        });
      }
      if ((t as any).clube) {
        criadores.push({
          tipo: "clube",
          id: (t as any).clube.id,
          nome: (t as any).clube.nome,
        });
      }

      if ((t as any).escolinha) {
        criadores.push({
          tipo: "escolinha",
          id: (t as any).escolinha.id,
          nome: (t as any).escolinha.nome,
        });
      }

      if ((t as any).Professor) {
        criadores.push({
          tipo: "professor",
          id: (t as any).Professor.id,
          nome: (t as any).Professor.nome,
        });
      }

      const clubeId =
        String((t as any).clubeId ?? (t as any).clube?.id ?? "").trim() || null;

      const escolinhaId =
        String(
          (t as any).escolinhaId ?? (t as any).escolinha?.id ?? "",
        ).trim() || null;

      const professorId =
        String(
          (t as any).professorId ?? (t as any).Professor?.id ?? "",
        ).trim() || null;
      const professoresIds: string[] = Array.from(
        new Set(
          (Array.isArray((t as any).professores) ? (t as any).professores : [])
            .map((p: any) =>
              String(p?.professorId ?? p?.professor?.id ?? p?.id ?? "").trim(),
            )
            .filter(Boolean),
        ),
      );

      const criadoresNomes = Array.from(
        new Set([
          ...criadores.map((c) => String(c.nome || "").trim()).filter(Boolean),
        ]),
      );

      return {
        id: String(t.id),
        nome: String(t.nome ?? ""),
        categoria: Array.isArray(t.categoria)
          ? t.categoria.map(String)
          : [],
        createdAt: (t as any).createdAt ?? null,
        descricao: t.descricao ?? undefined,
        nivel: String((t as any).nivel ?? ""),
        dataAgendada: (t as any).dataAgendada ?? undefined,
        duracao:
          typeof (t as any).duracao === "number"
            ? (t as any).duracao
            : undefined,
        objetivo: (t as any).objetivo ?? undefined,
        dicas: Array.isArray((t as any).dicas) ? (t as any).dicas : [],
        pontuacao:
          typeof (t as any).pontuacao === "number"
            ? (t as any).pontuacao
            : undefined,
        submissoesEnviadas: enviadosMap[t.id] ?? 0,
        submissoesAprovadas: aprovadosMap[t.id] ?? 0,
        realizacoes: feitosMap[t.id] ?? 0,
        sessaoTreinoId: (t as any).sessaoTreinoId ?? null,
        sessaoTreino: (t as any).sessaoTreino ?? null,
        sessaoTreinoNome: (t as any).sessaoTreino?.nome ?? null,
        clubeId,
        escolinhaId,
        professorId,
        professoresIds,
        criadores,
        criadoresNomes,
        exercicios: (Array.isArray((t as any).exercicios)
          ? (t as any).exercicios
          : []
        ).map((row: any) => {
          const base =
            row.exercicio ||
            row.exercicioPersonalizado ||
            row.exercicioTemporario ||
            null;

          return {
            id: String(row.id),
            ordem: row.ordem ?? null,
            exercicio: row.exercicio ?? null,
            exercicioPersonalizado: row.exercicioPersonalizado ?? null,
            exercicioTemporario: row.exercicioTemporario ?? null,
            nome: base?.nome ?? null,
            descricao:
              (base as any)?.descricao ?? (base as any)?.objetivo ?? null,
            videoDemonstrativoUrl: base?.videoDemonstrativoUrl ?? null,
            videoPosterUrl: base?.videoPosterUrl ?? null,
            nivel: base?.nivel ?? null,
            series: (base as any)?.series ?? row.series ?? null,
            repeticoes: (base as any)?.repeticoes ?? row.repeticoes ?? null,
            duracao: (base as any)?.duracao ?? row.duracao ?? null,
            descanso: (base as any)?.descanso ?? row.descanso ?? null,
          };
        }),
      };
    });

    return res.json(out);
  } catch (e) {
    console.error(e);
    return res
      .status(500)
      .json({ message: "Erro ao buscar treinos programados" });
  }
}

export async function obterTreinoProgramadoPorId(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;

    const treino = await prisma.treinoProgramado.findUnique({
      where: { id },
      include: {
        exercicios: {
          select: {
            id: true,
            ordem: true,
            repeticoes: true,
            series: true,
            duracao: true,
            descanso: true,
            descricaoExecucao: true,
            exercicioId: true,
            exercicioPersonalizadoId: true,
            exercicioTemporarioId: true,
            exercicio: {
              select: {
                id: true,
                nome: true,
                objetivo: true,
                videoDemonstrativoUrl: true,
                nivel: true,
                series: true,
                repeticoes: true,
                duracao: true,
                descanso: true,
              },
            },

            exercicioTemporario: {
              select: {
                id: true,
                nome: true,
                descricao: true,
                videoDemonstrativoUrl: true,
                videoPosterUrl: true,
                nivel: true,
              },
            },

            exercicioPersonalizado: {
              select: {
                id: true,
                nome: true,
                descricao: true,
                videoDemonstrativoUrl: true,
                videoPosterUrl: true,
                nivel: true,
                series: true,
                repeticoes: true,
                duracao: true,
                descanso: true,
              },
            },
          },
        },

        professores: {
          include: { professor: { select: { id: true, nome: true } } },
        },
        Professor: { select: { id: true, nome: true } },
        clube: { select: { id: true, nome: true } },
        escolinha: { select: { id: true, nome: true } },
        sessaoTreino: true,
      },
    });

    if (!treino)
      return res.status(404).json({ message: "Treino não encontrado" });

    const out = {
      ...treino,
      exercicios: (Array.isArray((treino as any).exercicios)
        ? (treino as any).exercicios
        : []
      ).map((row: any) => {
        const exBase =
          row.exercicio ||
          row.exercicioPersonalizado ||
          row.exercicioTemporario;

        return {
          id: row.id,
          ordem: row.ordem,
          repeticoes: row.repeticoes ?? null,
          series: row.series ?? null,
          duracao: row.duracao ?? null,
          descanso: row.descanso ?? null,
          descricaoExecucao: row.descricaoExecucao ?? null,
          exercicioId: row.exercicioId ?? null,
          sessaoTreinoId: (treino as any).sessaoTreinoId ?? null,
          sessaoTreino: (treino as any).sessaoTreino ?? null,
          sessaoTreinoNome: (treino as any).sessaoTreino?.nome ?? null,
          exercicioPersonalizadoId: row.exercicioPersonalizadoId ?? null,
          exercicioTemporarioId: row.exercicioTemporarioId ?? null,
          exercicio: exBase
            ? {
                id: exBase.id,
                nome: exBase.nome,
                descricao:
                  (exBase as any).descricao ?? (exBase as any).objetivo ?? null,
                nivel: (exBase as any).nivel ?? null,
                series: (exBase as any).series ?? null,
                repeticoes: (exBase as any).repeticoes ?? null,
                duracao: (exBase as any).duracao ?? null,
                descanso: (exBase as any).descanso ?? null,
                videoDemonstrativoUrl:
                  (exBase as any).videoDemonstrativoUrl ?? null,
              }
            : null,
        };
      }),
    };

    return res.json(out);
  } catch (e) {
    console.error(e);
    return res
      .status(500)
      .json({ message: "Erro ao buscar treino programado" });
  }
}

export async function agendarTreino(req: AuthenticatedRequest, res: Response) {
  try {
    const escopo =
      await resolverEscopoTreino(
        req
      );

    if (!escopo) {
      return res.status(401).json({
        message:
          "Usuário não autenticado.",
      });
    }

    const {
      titulo,
      dataTreino,
      dataExpiracao,
      atletaId: atletaIdBody,
      tipoUsuarioId,
      treinoProgramadoId: treinoProgramadoIdRaw,
      programadoId,
      turmaId: turmaIdRaw,
      elencoId: elencoIdRaw,
    } = req.body;

    const treinoProgramadoId = String(
      treinoProgramadoIdRaw ?? programadoId ?? "",
    ).trim();
    if (!treinoProgramadoId) {
      return res.status(400).json({ message: "treinoProgramadoId inválido" });
    }

    const turmaId = typeof turmaIdRaw === "string" ? turmaIdRaw.trim() : "";
    const elencoId = typeof elencoIdRaw === "string" ? elencoIdRaw.trim() : "";
    const atletaRef = String(atletaIdBody ?? tipoUsuarioId ?? "").trim();

    if (!dataTreino) {
      return res.status(400).json({ message: "Dados incompletos." });
    }

    if (!atletaRef && !turmaId && !elencoId) {
      return res.status(400).json({ message: "Dados incompletos." });
    }

    const atleta = atletaRef
      ? await prisma.atleta.findFirst({
          where: { OR: [{ id: atletaRef }, { usuarioId: atletaRef }] },
          select: { id: true, usuarioId: true },
        })
      : null;

    if (atletaRef && !atleta) {
      return res.status(404).json({ message: "Atleta não encontrado." });
    }

    const atletaId = atleta?.id ?? "";

    const contextoAtivo =
      req.userId
        ? await getActiveContext(
            String(req.userId)
          )
        : null;

    const contextoPessoalAtletaOuResponsavel =
      contextoAtivo?.kind ===
        "PERSONAL" &&
      (
        contextoAtivo.tipoUsuario ===
          TipoUsuario.Atleta ||
        contextoAtivo.tipoUsuario ===
          TipoUsuario.Responsavel
      );

    let atletaOperacao:
      AtletaOperacao | null =
      null;

    if (
      atleta &&
      contextoPessoalAtletaOuResponsavel
    ) {
      atletaOperacao =
        await resolverAtletaOperacao(
          req
        );

      if (
        !atletaOperacao ||
        atletaOperacao.atletaId !==
          atleta.id
      ) {
        return res
          .status(403)
          .json({
            code:
              "ATLETA_ACCESS_DENIED",

            message:
              "Você não possui permissão para agendar treino para este atleta.",
          });
      }
    }

    const tp = await prisma.treinoProgramado.findUnique({
      where: { id: treinoProgramadoId },
      select: {
        id: true,
        nome: true,
        professorId: true,
        criadorProfessorId: true,
        clubeId: true,
        escolinhaId: true,
        professores: {
          select: { professorId: true },
        },
      },
    });

    if (!tp) {
      return res
        .status(404)
        .json({ message: "Treino programado não encontrado." });
    }

    const tituloFinal =
      titulo && String(titulo).trim()
        ? String(titulo).trim()
        : (tp.nome ?? "Treino");

    const quandoBase = /T/.test(String(dataTreino))
      ? parseDateInput(dataTreino)
      : parseDateOnlySafe(dataTreino);

    if (!quandoBase) {
      return res.status(400).json({ message: "dataTreino inválida" });
    }

    const exp = dataExpiracao
      ? parseDateInput(dataExpiracao)
      : new Date(quandoBase.getTime() + 3 * 24 * 60 * 60 * 1000);

    if (!exp) {
      return res.status(400).json({ message: "dataExpiracao inválida" });
    }

    if (turmaId && !atletaRef) {
      if (!req.userId) {
        return res.status(401).json({ message: "Usuário não autenticado" });
      }

      const turmaOwnerOr:
        Prisma.TurmaWhereInput[] =
        [];

      if (
        escopo.tipo ===
          "professor" &&
        escopo.professorId
      ) {
        turmaOwnerOr.push({
          professores: {
            some: {
              professorId:
                escopo.professorId,
            },
          },
        });
      }

      if (
        escopo.tipo ===
          "clube" &&
        escopo.clubeId
      ) {
        turmaOwnerOr.push({
          clubeId:
            escopo.clubeId,
        });
      }

      if (
        escopo.tipo ===
          "escolinha" &&
        escopo.escolinhaId
      ) {
        turmaOwnerOr.push({
          escolinhaId:
            escopo.escolinhaId,
        });
      }

      if (
        escopo.isAdmin
      ) {
        turmaOwnerOr.push({
          id:
            turmaId,
        });
      }

      if (
        !turmaOwnerOr.length
      ) {
        return res.status(403).json({
          code:
            "ACTIVE_CONTEXT_MISMATCH",

          message:
            "O contexto ativo não pode agendar treino para esta turma.",
        });
      }

      const turmaOk = await prisma.turma.findFirst({
        where: {
          id: turmaId,
          ...(turmaOwnerOr.length ? { OR: turmaOwnerOr } : {}),
        },
        select: { id: true },
      });

      if (!turmaOk) {
        return res
          .status(403)
          .json({ message: "Sem permissão para agendar para esta turma." });
      }

      const membros = await prisma.turmaUsuario.findMany({
        where: { turmaId },
        select: { usuarioId: true },
      });

      const usuarioIds = membros
        .map((m) => String(m.usuarioId))
        .filter(Boolean);

      if (!usuarioIds.length) {
        return res
          .status(400)
          .json({ message: "Esta turma não possui alunos." });
      }

      const atletas = await prisma.atleta.findMany({
        where: { usuarioId: { in: usuarioIds } },
        select: { id: true, usuarioId: true },
      });

      if (!atletas.length) {
        return res.status(400).json({
          message: "Nenhum atleta encontrado para os usuários da turma.",
        });
      }

      const dayStart = startOfDay(quandoBase);
      const dayEnd = endOfDay(quandoBase);

      const existentes = await prisma.treinoAgendado.findMany({
        where: {
          atletaId: { in: atletas.map((a) => a.id) },
          treinoProgramadoId,
          status: { not: TreinoAgendadoStatus.CONCLUIDO },
          dataTreino: { gte: dayStart, lt: dayEnd },
        },
        select: { atletaId: true },
      });

      const jaTem = new Set(existentes.map((e) => String(e.atletaId)));

      const paraCriar = atletas.filter((a) => !jaTem.has(String(a.id)));

      if (!paraCriar.length) {
        return res.status(409).json({
          message:
            "Já existe treino agendado para todos os atletas desta turma neste dia.",
          total: atletas.length,
          criados: 0,
          ignorados: atletas.length,
        });
      }

      const criados = await prisma.$transaction(
        paraCriar.map((a) =>
          prisma.treinoAgendado.create({
            data: {
              titulo: tituloFinal,
              atletaId: a.id,
              treinoProgramadoId,
              turmaId,
              dataTreino: quandoBase,
              dataExpiracao: exp,
              dataOriginal: quandoBase,
              status: TreinoAgendadoStatus.AGENDADO,
              criadoPorProfessorId:
                escopo.professorId ??
                null,
            },
          }),
        ),
      );

      for (const a of paraCriar) {
        if (a.usuarioId) syncAgendaAtleta(a.usuarioId, a.id);
      }

      syncTreinoProgramado(treinoProgramadoId);

      return res.status(201).json({
        message: "Treino agendado para a turma com sucesso!",
        total: atletas.length,
        criados: criados.length,
        ignorados: atletas.length - criados.length,
        turmaId,
        treinoProgramadoId,
        dataTreino: quandoBase,
      });
    }

    if (!atleta) {
      return res.status(400).json({
        message: "atletaId é obrigatório (quando não for turma/elenco).",
      });
    }

    const resolvedMe =
      escopo;
    const tipoUser =
      escopo.tipo;
    const ehProprioAtleta = Boolean(
      req.userId && atleta.usuarioId && atleta.usuarioId === req.userId,
    );

    const treinoPertenceAoPapelAtivo =
      Boolean(
        (
          resolvedMe.tipo ===
            "professor" &&
          resolvedMe.professorId &&
          (
            tp.professorId ===
              resolvedMe.professorId ||
            tp.criadorProfessorId ===
              resolvedMe.professorId ||
            tp.professores.some(
              ({
                professorId,
              }) =>
                professorId ===
                resolvedMe.professorId
            )
          )
        ) ||
        (
          resolvedMe.tipo ===
            "clube" &&
          tp.clubeId ===
            resolvedMe.clubeId
        ) ||
        (
          resolvedMe.tipo ===
            "escolinha" &&
          tp.escolinhaId ===
            resolvedMe.escolinhaId
        )
      );

    const podeAgendarParaSiMesmo =
      ehProprioAtleta && treinoPertenceAoPapelAtivo;

    if (
      [
        "professor",
        "clube",
        "escolinha",
      ].includes(
        String(tipoUser)
      ) &&
      !podeAgendarParaSiMesmo
    ) {
      let temVinc =
        false;

      /*
      * Professor pessoal.
      */
      if (
        escopo.tipo ===
          "professor" &&
        escopo.professorId
      ) {
        temVinc =
          Boolean(
            await prisma
              .relacaoTreinamento
              .findFirst({
                where: {
                  atletaId,

                  professorId:
                    escopo.professorId,

                  ativo:
                    true,

                  encerradoEm:
                    null,
                },

                select: {
                  id: true,
                },
              })
          );
      }

      /*
      * Clube ativo.
      */
      if (
        escopo.tipo ===
          "clube" &&
        escopo.clubeId
      ) {
        temVinc =
          Boolean(
            await prisma.atleta.findFirst({
              where: {
                id:
                  atletaId,

                OR: [
                  {
                    clubeId:
                      escopo.clubeId,
                  },

                  {
                    relacoesTreinamento: {
                      some: {
                        clubeId:
                          escopo.clubeId,

                        ativo:
                          true,

                        encerradoEm:
                          null,
                      },
                    },
                  },
                ],
              },

              select: {
                id: true,
              },
            })
          );
      }

      /*
      * Escolinha ativa.
      */
      if (
        escopo.tipo ===
          "escolinha" &&
        escopo.escolinhaId
      ) {
        temVinc =
          Boolean(
            await prisma.atleta.findFirst({
              where: {
                id:
                  atletaId,

                OR: [
                  {
                    escolinhaId:
                      escopo.escolinhaId,
                  },

                  {
                    relacoesTreinamento: {
                      some: {
                        escolinhaId:
                          escopo.escolinhaId,

                        ativo:
                          true,

                        encerradoEm:
                          null,
                      },
                    },
                  },
                ],
              },

              select: {
                id: true,
              },
            })
          );
      }

      /*
      * Observação também precisa
      * pertencer ao contexto atual.
      */
      let ehObservado =
        false;

      if (
        escopo.professorId
      ) {
        ehObservado =
          Boolean(
            await prisma
              .atletaObservado
              .findFirst({
                where: {
                  atletaId,

                  professorId:
                    escopo.professorId,
                },

                select: {
                  id: true,
                },
              })
          );
      }

      if (
        escopo.clubeId
      ) {
        ehObservado =
          Boolean(
            await prisma
              .atletaObservado
              .findFirst({
                where: {
                  atletaId,

                  clubeId:
                    escopo.clubeId,
                },

                select: {
                  id: true,
                },
              })
          );
      }

      if (
        escopo.escolinhaId
      ) {
        ehObservado =
          Boolean(
            await prisma
              .atletaObservado
              .findFirst({
                where: {
                  atletaId,

                  escolinhaId:
                    escopo.escolinhaId,
                },

                select: {
                  id: true,
                },
              })
          );
      }

      const atletaAtual =
        await prisma.atleta.findUnique({
          where: {
            id:
              atletaId,
          },

          select: {
            clubeId:
              true,

            escolinhaId:
              true,
          },
        });

      const vinculoDireto =
        Boolean(
          escopo.clubeId &&
          atletaAtual?.clubeId ===
            escopo.clubeId
        ) ||
        Boolean(
          escopo.escolinhaId &&
          atletaAtual?.escolinhaId ===
            escopo.escolinhaId
        );

      if (
        !temVinc &&
        !ehObservado &&
        !vinculoDireto
      ) {
        /*
        * Se veio uma turma específica,
        * atleta precisa ser membro dela
        * E a turma precisa pertencer
        * ao contexto ativo.
        */
        if (turmaId) {
          const membro =
            await prisma
              .turmaUsuario
              .findFirst({
                where: {
                  turmaId,

                  usuarioId:
                    atleta.usuarioId ??
                    "__none__",
                },

                select: {
                  id: true,
                },
              });

          const turmaOwnerOr:
            Prisma.TurmaWhereInput[] =
            [];

          if (
            escopo.professorId
          ) {
            turmaOwnerOr.push({
              professores: {
                some: {
                  professorId:
                    escopo.professorId,
                },
              },
            });
          }

          if (
            escopo.clubeId
          ) {
            turmaOwnerOr.push({
              clubeId:
                escopo.clubeId,
            });
          }

          if (
            escopo.escolinhaId
          ) {
            turmaOwnerOr.push({
              escolinhaId:
                escopo.escolinhaId,
            });
          }

          const turmaOk =
            turmaOwnerOr.length
              ? await prisma.turma.findFirst({
                  where: {
                    id:
                      turmaId,

                    OR:
                      turmaOwnerOr,
                  },

                  select: {
                    id: true,
                  },
                })
              : null;

          if (
            !membro ||
            !turmaOk
          ) {
            return res.status(403).json({
              message:
                "Você não tem permissão para agendar para esta turma/atleta.",
            });
          }
        } else if (elencoId) {
          const membro =
            await prisma
              .atletaElenco
              .findFirst({
                where: {
                  elencoId,
                  atletaId,
                },

                select: {
                  id: true,
                },
              });

          const elencoOwnerOr:
            Prisma.ElencoWhereInput[] =
            [];

          if (
            escopo.professorId
          ) {
            elencoOwnerOr.push({
              professorId:
                escopo.professorId,
            });
          }

          if (
            escopo.clubeId
          ) {
            elencoOwnerOr.push({
              clubeId:
                escopo.clubeId,
            });
          }

          if (
            escopo.escolinhaId
          ) {
            elencoOwnerOr.push({
              escolinhaId:
                escopo.escolinhaId,
            });
          }

          const elencoOk =
            elencoOwnerOr.length
              ? await prisma.elenco.findFirst({
                  where: {
                    id:
                      elencoId,

                    OR:
                      elencoOwnerOr,
                  },

                  select: {
                    id: true,
                  },
                })
              : null;

          if (
            !membro ||
            !elencoOk
          ) {
            return res.status(403).json({
              message:
                "Você não tem permissão para agendar para este elenco/atleta.",
            });
          }
        } else {
          return res.status(403).json({
            message:
              "Você não possui vínculo nem observação com este atleta no contexto ativo.",
          });
        }
      }
    }

    const dayStart = startOfDay(quandoBase);
    const dayEnd = endOfDay(quandoBase);

    const existenteMesmoDia = await prisma.treinoAgendado.findFirst({
      where: {
        atletaId,
        treinoProgramadoId,
        status: { not: TreinoAgendadoStatus.CONCLUIDO },
        dataTreino: { gte: dayStart, lt: dayEnd },
      },
      select: { id: true },
    });

    if (existenteMesmoDia) {
      return res.status(409).json({
        message: "Já existe um treino agendado para este atleta neste dia.",
        treinoAgendadoId: existenteMesmoDia.id,
      });
    }

    const criado = await prisma.treinoAgendado.create({
      data: {
        titulo: tituloFinal,
        atletaId,
        treinoProgramadoId,
        turmaId: turmaId || null,
        dataTreino: quandoBase,
        dataExpiracao: exp,
        dataOriginal: quandoBase,
        status: TreinoAgendadoStatus.AGENDADO,
        criadoPorProfessorId:
          escopo.professorId ??
          null,
      },
    });

    syncAgendaAtleta(atleta.usuarioId!, atletaId);
    syncTreinoProgramado(treinoProgramadoId);

    if (treinoProgramadoId) {
      await prisma.estatisticaTreino.upsert({
        where: { treinoId: treinoProgramadoId },
        create: {
          treinoId: treinoProgramadoId,
          realizacoes: 0,
          ultimoRealizadoEm: null,
        },
        update: { ultimoRealizadoEm: new Date() },
      });
    }

    await audit(req, {
      acao: "ALTERAR_AGENDA",
      entidade: "TreinoAgendado",
      entidadeId: criado.id,
      descricao: "Agendamento criado",
      meta: {
        atletaId,
        dataTreino:
          criado.dataTreino,
        status:
          "Agendado",
        executadoPorResponsavel:
          atletaOperacao
            ?.comoResponsavel ??
          false,
      },
    });

    await notificarNovoTreino(req.userId!, atletaId, criado.id, tituloFinal);

    return res.status(201).json(criado);
  } catch (e) {
    console.error("agendarTreino", e);
    return res.status(500).json({ message: "Erro ao agendar treino." });
  }
}

export const excluirTreinoAgendado =
  async (
    req:
      AuthenticatedRequest,

    res:
      Response,
  ) => {
    try {
      const { id } =
        req.params;

      const atletaOperacao =
        await resolverAtletaOperacao(
          req
        );

      if (
        !atletaOperacao
      ) {
        return res
          .status(403)
          .json({
            code:
              "ATLETA_ACCESS_DENIED",

            error:
              "Você não possui permissão para excluir este treino.",
          });
      }

      const ag =
        await prisma
          .treinoAgendado
          .findUnique({
            where: {
              id,
            },

            select: {
              id: true,
              atletaId: true,
              treinoProgramadoId:
                true,
              dataTreino: true,
            },
          });

      if (!ag) {
        return res
          .status(200)
          .json({
            message:
              "Já não existe.",
          });
      }

      if (
        !ag.atletaId ||
        ag.atletaId !==
          atletaOperacao
            .atletaId
      ) {
        return res
          .status(403)
          .json({
            code:
              "ATLETA_ACCESS_DENIED",

            error:
              "Sem permissão para excluir este treino.",
          });
      }

      await prisma
        .treinoAgendado
        .delete({
          where: {
            id,
          },
        });

      await audit(req, {
        acao:
          "ALTERAR_AGENDA",

        entidade:
          "TreinoAgendado",

        entidadeId:
          id,

        descricao:
          "Agendamento cancelado",

        meta: {
          atletaId:
            ag.atletaId,

          dataTreino:
            ag.dataTreino,

          status:
            "Cancelado",

          executadoPorResponsavel:
            atletaOperacao
              .comoResponsavel,
        },
      });

      syncAgendaAtleta(
        atletaOperacao
          .atletaUsuarioId,

        atletaOperacao
          .atletaId
      );

      if (
        ag.treinoProgramadoId
      ) {
        syncTreinoProgramado(
          String(
            ag.treinoProgramadoId
          )
        );
      }

      return res
        .status(200)
        .json({
          message:
            "Treino agendado deletado.",
        });
    } catch (error) {
      console.error(
        "Erro ao deletar treino agendado:",
        error
      );

      return res
        .status(500)
        .json({
          error:
            "Erro ao excluir treino agendado.",
        });
    }
  };

async function idsInstituicoesAtuais(
  client: PrismaClient,
  atletaUsuarioId: string,
) {
  const atleta = await client.atleta.findUnique({
    where: { usuarioId: atletaUsuarioId },
    select: { id: true, clubeId: true, escolinhaId: true },
  });

  if (!atleta) {
    return {
      atletaId: null,
      clubes: [],
      escolinhas: [],
      professores: [] as string[],
    };
  }

  const rels = await client.relacaoTreinamento.findMany({
    where: {
      atletaId: atleta.id,
      NOT: { ativo: false },
    },
    select: { clubeId: true, escolinhaId: true, professorId: true },
  });

  const clubesDiretos = new Set<string>();
  const escolinhasDiretas = new Set<string>();
  const professoresDiretos = new Set<string>();

  if (atleta.clubeId) clubesDiretos.add(atleta.clubeId);
  if (atleta.escolinhaId) escolinhasDiretas.add(atleta.escolinhaId);

  for (const r of rels) {
    if (r.clubeId) clubesDiretos.add(r.clubeId);
    if (r.escolinhaId) escolinhasDiretas.add(r.escolinhaId);
    if (r.professorId) professoresDiretos.add(r.professorId);
  }

  const clubesViaProfessor = new Set<string>();
  const escolinhasViaProfessor = new Set<string>();
  const profArr = [...professoresDiretos];

  if (profArr.length) {
    const [pRows, linksClube, linksEscola] = await Promise.all([
      client.professor.findMany({
        where: { id: { in: profArr } },
        select: { id: true, clubeId: true, escolinhaId: true },
      }),
      client.professorClube.findMany({
        where: { professorId: { in: profArr } },
        select: { clubeId: true },
      }),
      client.professorEscolinha.findMany({
        where: { professorId: { in: profArr } },
        select: { escolinhaId: true },
      }),
    ]);

    for (const p of pRows) {
      if (p.clubeId) clubesViaProfessor.add(p.clubeId);
      if (p.escolinhaId) escolinhasViaProfessor.add(p.escolinhaId);
    }
    for (const l of linksClube)
      if (l.clubeId) clubesViaProfessor.add(l.clubeId);
    for (const l of linksEscola)
      if (l.escolinhaId) escolinhasViaProfessor.add(l.escolinhaId);
  }

  const professores = new Set<string>(professoresDiretos);
  const clubesDiretosArr = [...clubesDiretos];
  const escolasDiretasArr = [...escolinhasDiretas];

  if (clubesDiretosArr.length) {
    const profsDoClube = await Promise.all(
      clubesDiretosArr.map((cid) => getProfessorIdsDoClube(cid)),
    );
    for (const pid of profsDoClube.flat()) professores.add(pid);
  }

  if (escolasDiretasArr.length) {
    const profsDaEscolinha = await Promise.all(
      escolasDiretasArr.map((eid) => getProfessorIdsDaEscolinha(eid)),
    );
    for (const pid of profsDaEscolinha.flat()) professores.add(pid);
  }

  const clubes = new Set<string>([...clubesDiretos, ...clubesViaProfessor]);
  const escolinhas = new Set<string>([
    ...escolinhasDiretas,
    ...escolinhasViaProfessor,
  ]);

  return {
    atletaId: atleta.id,
    clubes: [...clubes],
    escolinhas: [...escolinhas],
    professores: [...professores],
  };
}

export async function getTreinosProgramadosStats(req: any, res: any) {
  try {
    const idsRaw = String(req.query.ids || "").trim();
    const ids = idsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (!ids.length) {
      return res.json({
        realizadoCountByTreinoId: {},
        exerciciosCountByTreinoId: {},
      });
    }

    const aprovadas = await prisma.submissaoTreino.groupBy({
      by: ["treinoAgendadoId"],
      where: {
        treinoAgendado: { treinoProgramadoId: { in: ids } },
      },
      _count: { _all: true },
    });

    const agIds = aprovadas.map((x) => x.treinoAgendadoId);
    const agMap = await prisma.treinoAgendado.findMany({
      where: { id: { in: agIds } },
      select: { id: true, treinoProgramadoId: true },
    });

    const treinoByAg: Record<string, string> = {};
    for (const a of agMap)
      treinoByAg[String(a.id)] = String(a.treinoProgramadoId);

    const realizadoCountByTreinoId: Record<string, number> = {};

    for (const row of aprovadas) {
      const ag = await prisma.treinoAgendado.findUnique({
        where: { id: row.treinoAgendadoId },
        select: { treinoProgramadoId: true },
      });

      const treinoId = String(ag?.treinoProgramadoId ?? "");
      if (!treinoId) continue;

      realizadoCountByTreinoId[treinoId] =
        (realizadoCountByTreinoId[treinoId] || 0) + 1;
    }

    const treinos = await prisma.treinoProgramado.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        exercicios: { select: { id: true } },
      },
    });

    const exerciciosCountByTreinoId: Record<string, number> = {};
    for (const t of treinos) {
      exerciciosCountByTreinoId[String(t.id)] = Array.isArray(t.exercicios)
        ? t.exercicios.length
        : 0;
      if (realizadoCountByTreinoId[String(t.id)] == null)
        realizadoCountByTreinoId[String(t.id)] = 0;
    }

    return res.json({ realizadoCountByTreinoId, exerciciosCountByTreinoId });
  } catch (e) {
    console.error("[getTreinosProgramadosStats]", e);
    return res
      .status(500)
      .json({ error: "Erro ao calcular stats dos treinos." });
  }
}

export async function getTreinosAgendados(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    if (!req.userId) {
      return res.status(401).json({ error: "Usuário não autenticado" });
    }

    const turmaId =
      typeof req.query.turmaId === "string" ? req.query.turmaId.trim() : "";
    const monthRaw =
      typeof req.query.month === "string" ? req.query.month.trim() : "";

    const monthStart = (() => {
      if (!monthRaw) return startOfMonth(new Date());
      const m = monthRaw.match(/^(\d{4})-(\d{2})$/);
      if (!m) return startOfMonth(new Date());
      const y = Number(m[1]);
      const mm = Number(m[2]);
      if (!Number.isFinite(y) || !Number.isFinite(mm) || mm < 1 || mm > 12)
        return startOfMonth(new Date());
      return new Date(y, mm - 1, 1, 0, 0, 0, 0);
    })();

    const inicioMes = startOfMonth(monthStart);
    const inicioProximoMes = addMonths(inicioMes, 2);

    const apenasFuturos = String(req.query.apenasFuturos || "") === "1";
    const apenasComSubmissao =
      String(req.query.apenasComSubmissao || "") === "1";
    const agora = new Date();

    if (turmaId) {
      const escopo =
        await resolverEscopoTreino(
          req
        );

      if (!escopo) {
        return res.status(403).json({
          error:
            "Sem permissão",
        });
      }

      const turmaOwnerOr:
        Prisma.TurmaWhereInput[] =
        [];

      if (
        escopo.tipo ===
          "professor" &&
        escopo.professorId
      ) {
        turmaOwnerOr.push({
          professores: {
            some: {
              professorId:
                escopo.professorId,
            },
          },
        });
      }

      if (
        escopo.tipo ===
          "clube" &&
        escopo.clubeId
      ) {
        turmaOwnerOr.push({
          clubeId:
            escopo.clubeId,
        });
      }

      if (
        escopo.tipo ===
          "escolinha" &&
        escopo.escolinhaId
      ) {
        turmaOwnerOr.push({
          escolinhaId:
            escopo.escolinhaId,
        });
      }

      if (
        escopo.isAdmin
      ) {
        turmaOwnerOr.push({
          id:
            turmaId,
        });
      }

      if (
        !escopo.isAdmin &&
        !turmaOwnerOr.length
      ) {
        return res.status(403).json({
          code:
            "ACTIVE_CONTEXT_MISMATCH",

          error:
            "O contexto ativo não possui acesso a esta turma.",
        });
      }

      const turmaOk = await prisma.turma.findFirst({
        where: {
          id: turmaId,
          ...(turmaOwnerOr.length ? { OR: turmaOwnerOr } : {}),
        },
        select: { id: true, nome: true, clubeId: true, escolinhaId: true },
      });

      if (!turmaOk) {
        return res
          .status(403)
          .json({ error: "Você não tem acesso a esta turma." });
      }

      const rows = await prisma.treinoAgendado.findMany({
        where: {
          turmaId: turmaId,
          dataTreino: { gte: inicioMes, lt: inicioProximoMes },
        },
        include: {
          atleta: {
            select: {
              id: true,
              usuarioId: true,
              usuario: {
                select: { nome: true, foto: true },
              },
            },
          },
          treinoProgramado: {
            select: {
              id: true,
              nome: true,
              nivel: true,
              imagemUrl: true,
              categoria: true,
              tipoTreino: true,
              dataAgendada: true,
              sessaoTreino: true,
              sessaoTreinoId: true,
              criadorProfessor: { include: { usuario: true } },
              Professor: { include: { usuario: true } },
              clube: true,
              escolinha: true,
              professores: {
                include: { professor: { include: { usuario: true } } },
              },
              exercicios: {
                include: {
                  exercicio: true,
                  exercicioPersonalizado: true,
                  exercicioTemporario: true,
                },
                orderBy: { ordem: "asc" as const },
              },
            },
          },
          submissaoTreinos: {
            select: {
              id: true,
              aprovado: true,
              atletaId: true,
              treinoAgendadoId: true,
            },
          },
        },
        orderBy: { dataTreino: "asc" },
      });

      if (!rows.length) return res.json([]);

      const grupos = new Map<string, typeof rows>();

      for (const r of rows) {
        const dt = r.dataTreino ? new Date(r.dataTreino) : null;
        if (!dt || Number.isNaN(dt.getTime())) continue;

        const parts = new Intl.DateTimeFormat("sv-SE", {
          timeZone: "America/Sao_Paulo",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).formatToParts(dt);

        const get = (type: string) =>
          parts.find((p) => p.type === type)?.value ?? "";

        const y = get("year");
        const m = get("month");
        const d = get("day");
        const hh = get("hour");
        const mm = get("minute");

        const treinoKey = String(
          r.treinoProgramadoId ?? r.treinoProgramado?.id ?? r.titulo ?? r.id,
        );

        const key = `${turmaId}__${y}-${m}-${d}__${hh}:${mm}__${treinoKey}`;

        const atual = grupos.get(key) ?? [];
        atual.push(r);
        grupos.set(key, atual);
      }

      const agora = new Date();

      const resultado = Array.from(grupos.values()).map((items) => {
        const base = items[0];
        const dataTreino = base.dataTreino ? new Date(base.dataTreino) : null;
        const totalAgendados = items.length;
        const totalAprovados = items.reduce((acc, item) => {
          const aprovou = item.submissaoTreinos?.some(
            (s) => s.aprovado === true,
          );
          return acc + (aprovou ? 1 : 0);
        }, 0);

        const totalEnviados = items.reduce((acc, item) => {
          return acc + (item.submissaoTreinos?.length ?? 0);
        }, 0);

        const maioriaConcluiu = totalAprovados >= Math.ceil(totalAgendados / 2);

        let statusTurma: "CONCLUIDO" | "PENDENTE" | "PERDIDO" = "PENDENTE";

        if (maioriaConcluiu) {
          statusTurma = "CONCLUIDO";
        } else if (dataTreino) {
          const limite = new Date(dataTreino.getTime() + 60 * 60 * 1000);
          if (agora > limite) {
            statusTurma = "PERDIDO";
          }
        }

        return {
          id: `${base.id}__grupo`,
          titulo: base.treinoProgramado?.nome ?? base.titulo ?? "Treino",
          treinoProgramadoId:
            base.treinoProgramadoId ?? base.treinoProgramado?.id ?? null,
          treinoProgramado: base.treinoProgramado ?? null,
          sessaoTreinoId: base.treinoProgramado?.sessaoTreinoId ?? null,
          sessaoTreino: base.treinoProgramado?.sessaoTreino ?? null,
          sessaoTreinoNome: base.treinoProgramado?.sessaoTreino?.nome ?? null,
          dataTreino: base.dataTreino
            ? new Date(base.dataTreino).toISOString()
            : null,
          dataExpiracao: base.dataExpiracao
            ? new Date(base.dataExpiracao).toISOString()
            : null,
          dataOriginal: base.dataOriginal
            ? new Date(base.dataOriginal).toISOString()
            : null,
          turmaId: turmaId,
          turmaNome: turmaOk.nome ?? null,
          alunosCount: totalAgendados,
          submissao: {
            enviados: totalEnviados,
            aprovados: totalAprovados,
            feito: totalAprovados > 0,
            maioriaConcluiu,
            totalAgendados,
          },
          meuStatus: statusTurma,
          status: statusTurma,
          execucaoStatus: statusTurma,
          atleta: null,
        };
      });

      let filtrado = resultado;

      if (apenasFuturos) {
        const hoje = startOfDay(new Date());
        filtrado = filtrado.filter((r: any) => {
          if (!r.dataTreino) return true;
          const dt = new Date(r.dataTreino);
          if (Number.isNaN(dt.getTime())) return true;
          return dt >= hoje;
        });
      }

      if (apenasComSubmissao) {
        filtrado = filtrado.filter(
          (r: any) => (r.submissao?.enviados ?? 0) > 0,
        );
      }

      return res.json(filtrado);
    }

    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_CONTEXT_REQUIRED",

          message:
            "Você não possui permissão para acessar os treinos deste atleta.",
        });
    }

    const atletaId =
      atletaOperacao.atletaId;

    const atletaUsuarioId =
      atletaOperacao
        .atletaUsuarioId;

    const whereBase: any = {
      atletaId,
    };

    const rows = await prisma.treinoAgendado.findMany({
      where: {
        AND: [
          whereBase,
          {
            OR: [
              { dataTreino: { gte: inicioMes, lt: inicioProximoMes } },
              { dataTreino: null },
            ],
          },
        ],
      },
      include: {
        treinoProgramado: {
          include: {
            exercicios: {
              include: {
                exercicio: true,
                exercicioPersonalizado: true,
                exercicioTemporario: true,
              },
            },
            professores: {
              include: { professor: { select: { id: true, nome: true } } },
            },
            Professor: { select: { id: true, nome: true } },
            clube: { select: { id: true, nome: true } },
            escolinha: { select: { id: true, nome: true } },
            sessaoTreino: true,
          },
        },
      },
      orderBy: { dataTreino: "asc" },
    });

    const agIds = rows.map((r) => r.id);

    const tuRows = await prisma.treinoUsuario.findMany({
      where: { treinoId: { in: agIds }, usuarioId: atletaUsuarioId! },
      select: {
        treinoId: true,
        status: true,
        startedAt: true,
        completedAt: true,
      },
    });
    const tuMap = new Map(tuRows.map((r) => [r.treinoId, r]));

    const subRows = await prisma.submissaoTreino.findMany({
      where: { treinoAgendadoId: { in: agIds }, atletaId },
      select: { treinoAgendadoId: true, aprovado: true },
    });

    const subMap = new Map<string, { enviados: number; aprovados: number }>();
    for (const s of subRows) {
      const k = s.treinoAgendadoId!;
      const cur = subMap.get(k) ?? { enviados: 0, aprovados: 0 };
      cur.enviados += 1;
      if (s.aprovado === true) cur.aprovados += 1;
      subMap.set(k, cur);
    }

    const normalizados = rows.map((r) => {
      const tu = tuMap.get(r.id);
      const sub = subMap.get(r.id) ?? { enviados: 0, aprovados: 0 };

      let meu: TreinoStatus = TreinoStatus.PENDING;
      if (sub.aprovados > 0) meu = TreinoStatus.COMPLETED;
      else if (tu?.status && tu.status !== TreinoStatus.COMPLETED)
        meu = tu.status;
      else if (r.dataExpiracao && r.dataExpiracao < agora)
        meu = TreinoStatus.EXPIRED;

      return {
        ...r,
        dataTreino: r.dataTreino ? new Date(r.dataTreino).toISOString() : null,
        dataExpiracao: r.dataExpiracao
          ? new Date(r.dataExpiracao).toISOString()
          : null,
        dataOriginal: r.dataOriginal
          ? new Date(r.dataOriginal).toISOString()
          : null,
        meuStatus: meu,
        startedAt: tu?.startedAt ?? null,
        completedAt: tu?.completedAt ?? null,
        sessaoTreinoId: r.treinoProgramado?.sessaoTreinoId ?? null,
        sessaoTreino: r.treinoProgramado?.sessaoTreino ?? null,
        sessaoTreinoNome: r.treinoProgramado?.sessaoTreino?.nome ?? null,
        treinoProgramado: r.treinoProgramado
          ? {
              ...r.treinoProgramado,
              sessaoTreinoId: r.treinoProgramado.sessaoTreinoId ?? null,
              sessaoTreino: r.treinoProgramado.sessaoTreino ?? null,
              sessaoTreinoNome: r.treinoProgramado.sessaoTreino?.nome ?? null,
            }
          : null,
        submissao: {
          enviados: sub.enviados,
          aprovados: sub.aprovados,
          feito: sub.aprovados > 0,
        },
      };
    });

    let resultado = normalizados;

    if (apenasFuturos) {
      const hoje = startOfDay(new Date());

      resultado = resultado.filter((r: any) => {
        if (!r.dataTreino) return true;
        const dt = new Date(r.dataTreino);
        if (Number.isNaN(dt.getTime())) return true;

        return dt >= hoje;
      });
    }
    return res.json(
      serializarBigInt(resultado)
    );
  } catch (e) {
    console.error("getTreinosAgendados", e);
    return res.status(500).json({ error: "Erro ao buscar treinos agendados" });
  }
}

export async function concluirTreino(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          error:
            "Você não possui permissão para concluir treino para este atleta.",
        });
    }

    const atletaId =
      atletaOperacao.atletaId;

    const atletaUsuarioId =
      atletaOperacao
        .atletaUsuarioId;

    const treinoAgendadoId = String(
      (req.body?.treinoAgendadoId ?? req.params?.id) || "",
    );

    let { pontos, tempoSeg, repeticoes, duracaoMinutos } =
      (req.body ?? {}) as {
        pontos?: number;
        tempoSeg?: number;
        repeticoes?: number;
        duracaoMinutos?: number;
      };

    const agendado = await prisma.treinoAgendado.findUnique({
      where: { id: treinoAgendadoId },
      include: {
        atleta: { select: { usuarioId: true } },
        treinoProgramado: {
          select: {
            pontuacao: true,
            duracao: true,
            tipoTreino: true,
            nome: true,
          },
        },
      },
    });
    if (!agendado)
      return res.status(404).json({ error: "Treino agendado não encontrado" });
    if (
      !agendado.atletaId ||
      agendado.atletaId !==
        atletaId
    ) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          error:
            "Este treino não pertence ao atleta selecionado.",
        });
    }

    const titulo =
      agendado.treinoProgramado?.nome ?? agendado.titulo ?? "Treino";
    let conteudo = `🏅 Concluí o treino: ${titulo}`;
    if (Number.isFinite(Number(repeticoes)))
      conteudo += ` — ${repeticoes} rep.`;
    if (Number.isFinite(Number(tempoSeg)))
      conteudo += ` — ${Math.round(Number(tempoSeg))}s`;

    const pontosTemplate =
      typeof pontos === "number" && pontos >= 0
        ? pontos
        : (agendado.treinoProgramado?.pontuacao ?? 0);

    const obs = req.body?.observacao
      ? sanitizeText(req.body.observacao, 800)
      : null;
    if (obs) {
      const fail = basicModerationFails(obs);
      if (fail) return res.status(422).json({ message: fail });
    }

    const duracaoFinal = Number.isFinite(Number(duracaoMinutos))
      ? Number(duracaoMinutos)
      : (agendado.treinoProgramado?.duracao ?? undefined);

    const temVinc = await atletaTemVinculo(atletaId);

    const dataCommon: any = {
      aprovado: temVinc ? null : true,
      pontuacaoSnapshot: temVinc ? undefined : pontosTemplate,
      pontosCreditados: temVinc ? undefined : pontosTemplate,
      duracaoMinutos: duracaoFinal,
      treinoTituloSnapshot:
        agendado.treinoProgramado?.nome ?? agendado.titulo ?? undefined,
      tipoTreinoSnapshot: agendado.treinoProgramado?.tipoTreino ?? undefined,
      tempoSeg: Number.isFinite(Number(tempoSeg))
        ? Number(tempoSeg)
        : undefined,
      repeticoes: Number.isFinite(Number(repeticoes))
        ? Number(repeticoes)
        : undefined,
      observacao: obs ?? undefined,
    };


    const resultadoConclusao =
      await executarComLimiteDiarioTreinos({
        atletaId,
        data: new Date(),

        jaContado: async (tx) => {
          const atual = await tx.treinoAgendado.findUnique({
            where: { id: treinoAgendadoId },
            select: {
              atletaId: true,
              status: true,
            },
          });

          if (!atual || atual.atletaId !== atletaId) {
            throw new Error("ATLETA_ACCESS_DENIED");
          }

          if (atual.status === "CONCLUIDO") {
            throw new Error("TREINO_JA_CONCLUIDO");
          }

          return false;
        },

        gravar: async (tx) => {
          const existenteSub =
            await tx.submissaoTreino.findFirst({
              where: { atletaId, treinoAgendadoId },
              orderBy: { criadoEm: "desc" },
            });

          const submissao = existenteSub
            ? await tx.submissaoTreino.update({
                where: { id: existenteSub.id },
                data: dataCommon,
              })
            : await tx.submissaoTreino.create({
                data: {
                  atletaId,
                  treinoAgendadoId,
                  ...dataCommon,
                },
              });

          const finalizadoEm = new Date();

          await tx.treinoUsuario.upsert({
            where: {
              treinoId_usuarioId: {
                treinoId: treinoAgendadoId,
                usuarioId: atletaUsuarioId,
              },
            },

            update: {
              status: TreinoStatus.COMPLETED,
              completedAt: finalizadoEm,
            },

            create: {
              treinoId: treinoAgendadoId,
              usuarioId: atletaUsuarioId,
              status: TreinoStatus.COMPLETED,
              startedAt: finalizadoEm,
              completedAt: finalizadoEm,
            },
          });

          await tx.treinoAgendado.update({
            where: { id: treinoAgendadoId },
            data: {
              status: TreinoAgendadoStatus.CONCLUIDO,
              execucaoStatus: TreinoStatus.COMPLETED,
              finishedAt: finalizadoEm,
              duracaoSegundos:
                Number.isFinite(Number(tempoSeg))
                  ? Number(tempoSeg)
                  : duracaoFinal
                    ? duracaoFinal * 60
                    : undefined,
            },
          });

          await registrarRealizacaoDiaria(tx, {
            atletaId,
            origem: "AGENDADO",
            origemId: treinoAgendadoId,
            realizadoEm: finalizadoEm,
          });

          return {
            submissao,
            existenteSub,
          };
        },
      });

    const {
      submissao,
      existenteSub,
    } = resultadoConclusao;

    const aprovadoAgora =
      dataCommon.aprovado === true;

    const jaAprovadaAntes =
      existenteSub?.aprovado === true;

    if (aprovadoAgora && !jaAprovadaAntes) {
      if (agendado.treinoProgramadoId) {
        try {
          await recomputeFeitosTreino(
            String(agendado.treinoProgramadoId)
          );
        } catch (error) {
          console.warn(
            "Falha ao recalcular realizações:",
            error
          );
        }
      }

      await prisma.atividadeRecente.create({
        data: {
          usuarioId: atletaUsuarioId,
          tipo: agendado.treinoProgramado?.tipoTreino
            ? `Treino ${agendado.treinoProgramado.tipoTreino}`
            : "Treino",
          titulo: titulo || "Treino concluído",
          imagemUrl: null,
          link:
            `/submissao?treinoAgendadoId=${treinoAgendadoId}`,
          createdAt: new Date(),
        },
      }).catch(() => {});

      await recomputePontuacaoAtleta(atletaId)
        .catch(() => {});
    }

    try {
      const post = await prisma.postagem.create({
        data: {
          usuarioId: atletaUsuarioId,
          autorContextoKey: "personal:Atleta",
          conteudo,
          tipoMidia: TipoMidia.Documento,
          imagemUrl: null,
          videoUrl: null,
        },

        include: {
          usuario: {
            select: {
              id: true,
              nome: true,
              foto: true,
              tipo: true,
            },
          },
          curtidas: true,
          comentarios: {
            include: {
              usuario: {
                select: {
                  id: true,
                  nome: true,
                  foto: true,
                },
              },
            },
          },
        },
      });

      const seguidores = await prisma.seguidor.findMany({
        where: {
          seguidoUsuarioId: atletaUsuarioId,
        },
        select: {
          seguidorUsuarioId: true,
        },
      });

      getIO()?.to([
        `u:${atletaUsuarioId}`,
        ...seguidores.map(
          (s) => `u:${s.seguidorUsuarioId}`
        ),
      ]).emit("feed:novoPost", post);
    } catch (error) {
      console.warn(
        "Treino concluído, mas não foi possível publicar no feed:",
        error
      );
    }

    syncAgendaAtleta(atletaUsuarioId, atletaId);
    if (agendado.treinoProgramadoId)
      syncTreinoProgramado(String(agendado.treinoProgramadoId));

    res.json({
      ok: true,
      pontos: temVinc ? 0 : pontosTemplate,
      submissao,
      pendenteValidacao: temVinc,
    });
  } catch (e) {
    const limite = respostaErroLimiteDiario(e);

    if (limite) {
      return res.status(403).json(limite);
    }

    if (
      e instanceof Error &&
      e.message === "TREINO_JA_CONCLUIDO"
    ) {
      return res.status(409).json({
        code: "TRAINING_ALREADY_COMPLETED",
        message: "Este treino já foi concluído.",
      });
    }

    if (
      e instanceof Error &&
      e.message === "ATLETA_ACCESS_DENIED"
    ) {
      return res.status(403).json({
        code: "ATLETA_ACCESS_DENIED",
        message: "Este treino não pertence ao atleta.",
      });
    }
    console.error(e);
    res.status(500).json({ error: "Erro ao concluir treino" });
  }
}

export async function iniciarTreino(req: AuthenticatedRequest, res: Response) {
  try {
    const treinoAgendadoId = req.params.id;
    const usuarioId = req.userId!;

    const ag = await prisma.treinoAgendado.findUnique({
      where: { id: treinoAgendadoId },
      select: { atleta: { select: { usuarioId: true } } },
    });
    if (!ag)
      return res.status(404).json({ error: "Treino agendado não encontrado" });
    if (ag.atleta?.usuarioId !== usuarioId)
      return res
        .status(403)
        .json({ error: "Você não pode iniciar este treino" });

    const started = await prisma.treinoUsuario.upsert({
      where: { treinoId_usuarioId: { treinoId: treinoAgendadoId, usuarioId } },
      create: {
        treinoId: treinoAgendadoId,
        usuarioId,
        status: TreinoStatus.IN_PROGRESS,
        startedAt: new Date(),
      },
      update: { status: TreinoStatus.IN_PROGRESS, startedAt: new Date() },
    });
    res.json({ ok: true, started, startedAt: started.startedAt });
  } catch (e) {
    console.error("iniciarTreino", e);
    res.status(500).json({ error: "Erro ao iniciar treino" });
  }
}

export async function getExercicios(req: AuthenticatedRequest, res: Response) {
  try {
    const exercicios = await prisma.exercicio.findMany({
      where: {
        AND: [{ criadoPorId: null }],
      },
      orderBy: [{ nome: "asc" }],
      select: {
        id: true,
        nome: true,
        objetivo: true,
        nivel: true,
        faixaEtaria:
          true,
        videoDemonstrativoUrl:
          true,
        criadoPorId:
          true,
        series: true,
        repeticoes: true,
        duracao: true,
        descanso: true,
      },
    });

    const out =
      deduplicarExerciciosPorNome(
        exercicios.map((e) => ({
          ...e,

          videoPosterUrl:
            null,

          origem:
            "catalogo" as const,
        })),
      );

    return res.json(out);
  } catch (err) {
    console.error("Erro ao buscar exercícios:", err);
    return res.status(500).json({ error: "Erro interno do servidor" });
  }
}

export async function getMeusExercicios(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const personalizados = await prisma.exercicioPersonalizado.findMany({
      where: {
        criadorUsuarioId: userId,
      },
      orderBy: [{ atualizadoEm: "desc" }, { nome: "asc" }],
      take: 500,
    });

    return res.json(
      personalizados.map((p: any) => ({
        id: String(p.id),
        nome: p.nome ?? "Exercício",
        codigo: p.codigo ?? null,
        descricao: p.descricao ?? null,
        objetivo: p.descricao ?? null,
        nivel: p.nivel ?? null,
        categorias: Array.isArray(p.categorias) ? p.categorias : [],
        videoDemonstrativoUrl: p.videoDemonstrativoUrl ?? null,
        videoPosterUrl: p.videoPosterUrl ?? null,
        thumbUrl: p.videoPosterUrl ?? null,
        series: p.series ?? null,
        repeticoes: p.repeticoes ?? null,
        duracao: p.duracao ?? null,
        descanso: p.descanso ?? null,
        origem: "personalizado",
        exercicioId: null,
        criadorUsuarioId: p.criadorUsuarioId ?? null,
        exercicioPersonalizadoId: String(p.id),
      })),
    );
  } catch (error) {
    console.error("Erro ao listar meus exercícios:", error);
    return res.status(500).json({ message: "Erro ao listar meus exercícios." });
  }
}

export async function getPontuacoes(req: Request, res: Response) {
  try {
    const raw = (req.query.atletaIds as string) || "";
    const atletaIds = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!atletaIds.length)
      return res.status(400).json({ error: "Informe 1+ atletaIds" });

    const rows = await prisma.pontuacaoAtleta.findMany({
      where: { atletaId: { in: atletaIds } },
      select: {
        atletaId: true,
        pontuacaoTotal: true,
        pontuacaoPerformance: true,
        pontuacaoDisciplina: true,
        pontuacaoResponsabilidade: true,
        ultimaAtualizacao: true,
      },
    });

    const payload = rows.map((r) => {
      const mediaGeral = Math.round(
        (r.pontuacaoPerformance +
          r.pontuacaoDisciplina +
          r.pontuacaoResponsabilidade) /
          3,
      );
      return {
        atletaId: r.atletaId,
        total: r.pontuacaoTotal,
        performance: r.pontuacaoPerformance,
        disciplina: r.pontuacaoDisciplina,
        responsabilidade: r.pontuacaoResponsabilidade,
        mediaGeral,
        ultimaAtualizacao: r.ultimaAtualizacao,
      };
    });

    return res.json(payload);
  } catch (err) {
    console.error("Erro ao buscar pontuações:", err);
    return res.status(500).json({ error: "Erro ao buscar pontuações" });
  }
}

async function getEscalaCore(elencoId: string, res: Response) {
  try {
    const elenco = await prisma.elenco.findUnique({
      where: { id: elencoId },
      select: {
        id: true,
        nome: true,
        maxJogadores: true,
        escala: true,
        formacao: true,
      },
    });

    if (!elenco) {
      return res.json(null);
    }

    const escala =
      (elenco.escala as Record<string, string | null> | null) ?? null;

    const formacao =
      (elenco.formacao as {
        defesa: number;
        meio: number;
        atacantes: number;
      } | null) ?? null;

    return res.json({
      id: elenco.id,
      nome: elenco.nome,
      maxJogadores: elenco.maxJogadores,
      escala,
      formacao,
    });
  } catch (err) {
    console.error("Erro ao buscar escala do elenco:", err);
    return res.status(500).json({ error: "Erro ao buscar escala do elenco" });
  }
}

export async function getEscalaPorElencoId(req: Request, res: Response) {
  const { id } = req.params;
  if (!id) return res.status(400).json({ error: "id é obrigatório" });
  return getEscalaCore(id, res);
}

export async function getEscalaPorDono(req: Request, res: Response) {
  try {
    const raw = (req.query.tipoUsuarioId ?? "") as string;
    const tipoUsuarioId = String(raw).trim();
    if (!tipoUsuarioId) {
      return res.status(400).json({ error: "tipoUsuarioId é obrigatório" });
    }

    const elenco = await prisma.elenco.findFirst({
      where: {
        ativo: true,
        OR: [
          { professorId: tipoUsuarioId },
          { escolinhaId: tipoUsuarioId },
          { clubeId: tipoUsuarioId },
        ],
      },
      orderBy: { dataCriacao: "desc" },
    });

    if (!elenco) return res.json(null);

    return getEscalaCore(elenco.id, res);
  } catch (err) {
    console.error("Erro ao buscar escala por dono:", err);
    return res.status(500).json({ error: "Erro ao buscar escala por dono" });
  }
}

export async function listarSubmissoesParaValidacao(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const status =
      String(
        (
          req.query.status ??
          "pendente"
        ) as string
      )
        .trim()
        .toLowerCase();

    const escopo =
      await resolverEscopoTreino(
        req
      );

    if (
      !escopo ||
      ![
        "professor",
        "clube",
        "escolinha",
        "admin",
      ].includes(
        String(
          escopo.tipo
        )
      )
    ) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_MISMATCH",

        message:
          "O contexto ativo não pode validar submissões de treino.",
      });
    }

    const atletaIds =
      new Set<string>();
    const whereRel:
      Prisma.RelacaoTreinamentoWhereInput =
      escopo.tipo ===
        "professor" &&
      escopo.professorId
        ? {
            professorId:
              escopo.professorId,
          }
        : escopo.tipo ===
            "clube" &&
          escopo.clubeId
          ? {
              clubeId:
                escopo.clubeId,
            }
          : escopo.tipo ===
              "escolinha" &&
            escopo.escolinhaId
            ? {
                escolinhaId:
                  escopo.escolinhaId,
              }
            : {};

    if (!escopo.isAdmin) {
      const rels =
        await prisma
          .relacaoTreinamento
          .findMany({
            where: {
              ...whereRel,

              atletaId: {
                not:
                  null,
              },
            },

            select: {
              atletaId:
                true,
            },
          });

      rels.forEach(
        (r) =>
          r.atletaId &&
          atletaIds.add(
            r.atletaId
          )
      );

      if (
        escopo.tipo ===
          "clube" &&
        escopo.clubeId
      ) {
        const diretos =
          await prisma
            .atleta
            .findMany({
              where: {
                clubeId:
                  escopo.clubeId,
              },

              select: {
                id:
                  true,
              },
            });

        diretos.forEach(
          (a) =>
            atletaIds.add(
              a.id
            )
        );
      }

      if (
        escopo.tipo ===
          "escolinha" &&
        escopo.escolinhaId
      ) {
        const diretos =
          await prisma
            .atleta
            .findMany({
              where: {
                escolinhaId:
                  escopo.escolinhaId,
              },

              select: {
                id:
                  true,
              },
            });

        diretos.forEach(
          (a) =>
            atletaIds.add(
              a.id
            )
        );
      }

      if (
        atletaIds.size === 0
      ) {
        return res.json({
          items: [],
          total: 0,
          limit: 0,
          offset: 0,
        });
      }
    }

    const where: any =
      escopo.isAdmin
        ? {}
        : {
            atletaId: {
              in:
                Array.from(
                  atletaIds
                ),
            },
          };
    switch (status) {
      case "pendente":
        where.OR = [
          { aprovado: { equals: null } },
          {
            AND: [
              { aprovado: false },
              {
                OR: [
                  { pontosCreditados: { equals: null } },
                  { pontosCreditados: 0 },
                ],
              },
            ],
          },
        ];
        break;
      case "aprovados":
      case "aprovadas":
        where.aprovado = true;
        break;
      case "reprovados":
      case "reprovadas":
        where.aprovado = false;
        break;
    }

    const orderBy = { criadoEm: "desc" as const };
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const [subs, total] = await prisma.$transaction([
      prisma.submissaoTreino.findMany({
        where,
        include: {
          atleta: {
            select: { id: true, nome: true, foto: true, usuarioId: true },
          },
          treinoAgendado: {
            select: {
              id: true,
              titulo: true,
              treinoProgramado: {
                select: { id: true, nome: true, pontuacao: true },
              },
            },
          },
          midias: { select: { url: true } },
        },
        orderBy,
        take: limit,
        skip: offset,
      }),
      prisma.submissaoTreino.count({ where }),
    ]);

    const items = subs.map((s) => {
      const pontosBase =
        s.pontuacaoSnapshot ??
        s.treinoAgendado?.treinoProgramado?.pontuacao ??
        0;
      return {
        id: s.id,
        criadoEm:
          s.criadoEm instanceof Date
            ? s.criadoEm.toISOString()
            : (s as any).criadoEm,
        aprovado: s.aprovado,
        pontosSugeridos: pontosBase || 0,
        atleta: {
          id: s.atleta?.id,
          usuarioId: s.atleta?.usuarioId,
          nome: s.atleta?.nome ?? "",
          foto: s.atleta?.foto ?? null,
        },
        treino: {
          agendadoId: s.treinoAgendado?.id,
          titulo:
            s.treinoAgendado?.titulo ??
            s.treinoAgendado?.treinoProgramado?.nome ??
            "Treino",
          programadoId: s.treinoAgendado?.treinoProgramado?.id ?? null,
        },
        midias: s.midias?.map((m) => m.url) ?? [],
      };
    });

    return res.json({ items, total, limit, offset });
  } catch (err) {
    console.error("Erro em listarSubmissoesParaValidacao:", err);
    return res.status(500).json({ message: "Erro ao buscar submissões" });
  }
}

export async function listarElencos(req: Request, res: Response) {
  try {
    const raw = (req.query.tipoUsuarioId ?? "") as string;
    const tipoUsuarioId = String(raw).trim();
    if (!tipoUsuarioId)
      return res.status(400).json({ error: "tipoUsuarioId é obrigatório" });

    const elencos = await prisma.elenco.findMany({
      where: {
        OR: [
          { professorId: tipoUsuarioId },
          { escolinhaId: tipoUsuarioId },
          { clubeId: tipoUsuarioId },
        ],
        ativo: true,
      },
      orderBy: { dataCriacao: "desc" },
    });

    if (!elencos.length) return res.json([]);

    const elencoIds = elencos.map((e) => e.id);
    const vinculos = await prisma.atletaElenco.findMany({
      where: { elencoId: { in: elencoIds } },
    });

    const porElenco = new Map<
      string,
      { atletaId: string; posicao: PosicaoCampo }[]
    >();
    for (const v of vinculos) {
      const arr = porElenco.get(v.elencoId) ?? [];
      arr.push({ atletaId: v.atletaId, posicao: v.posicao });
      porElenco.set(v.elencoId, arr);
    }

    const resposta = elencos.map((e) => ({
      ...e,
      atletas: porElenco.get(e.id) ?? [],
    }));
    return res.json(resposta);
  } catch (err) {
    console.error("Erro ao listar elencos:", err);
    return res.status(500).json({ error: "Erro ao listar elencos" });
  }
}

export async function criarElenco(req: AuthenticatedRequest, res: Response) {
  try {
    const {
      nome,
      maxJogadores = 11,
      tipoUsuario,
      tipoUsuarioId,
      atletas,
      escala,
      ativo = true,
      turmaId,
    } = req.body as {
      nome?: string;
      maxJogadores?: number;
      tipoUsuario?: "professor" | "escolinha" | "clube";
      tipoUsuarioId?: string;
      atletas?: { atletaId: string; posicao: PosicaoCampo }[];
      escala?: Record<PosicaoCampo, string | null>;
      ativo?: boolean;
      turmaId?: string | null;
    };

    if (!nome) return res.status(400).json({ error: "nome é obrigatório" });
    if (!tipoUsuarioId) {
      return res.status(400).json({ error: "tipoUsuarioId é obrigatório" });
    }
    if (
      !tipoUsuario ||
      !["professor", "escolinha", "clube"].includes(tipoUsuario)
    ) {
      return res.status(400).json({ error: "tipoUsuario inválido" });
    }

    const turmaIdFinal =
      typeof turmaId === "string" && turmaId.trim().length > 0
        ? turmaId.trim()
        : null;

    const dataCreate: any = {
      nome,
      maxJogadores,
      ativo,
      turmaId: turmaIdFinal,
    };

    if (tipoUsuario === "professor") dataCreate.professorId = tipoUsuarioId;
    if (tipoUsuario === "escolinha") dataCreate.escolinhaId = tipoUsuarioId;
    if (tipoUsuario === "clube") dataCreate.clubeId = tipoUsuarioId;

    const elenco = await prisma.elenco.create({ data: dataCreate });

    let vinculos: { atletaId: string; posicao: PosicaoCampo }[] = [];

    if (Array.isArray(atletas) && atletas.length) {
      vinculos = atletas;
    } else if (escala && typeof escala === "object") {
      vinculos = Object.entries(escala)
        .filter(([, atletaId]) => !!atletaId)
        .map(([pos, atletaId]) => ({
          posicao: pos as PosicaoCampo,
          atletaId: atletaId as string,
        }));
    }

    if (vinculos.length) {
      await prisma.atletaElenco.createMany({
        data: vinculos.map((v) => ({
          elencoId: elenco.id,
          atletaId: v.atletaId,
          posicao: v.posicao,
        })),
        skipDuplicates: true,
      });
    }

    return res.status(201).json({ ...elenco, atletasCount: vinculos.length });
  } catch (err) {
    console.error("Erro ao criar elenco:", err);
    return res.status(500).json({ error: "Erro ao criar elenco" });
  }
}

export async function atualizarAgendamento(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;

    const { dataTreino } =
      req.body ?? {};

    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para remarcar este treino.",
        });
    }

    const dt =
      dataTreino
        ? parseDateInput(
            dataTreino
          )
        : null;

    if (
      dataTreino &&
      !dt
    ) {
      return res
        .status(400)
        .json({
          message:
            "dataTreino inválida",
        });
    }

    const existente =
      await prisma.treinoAgendado.findUnique({
        where: {
          id,
        },

        select: {
          id: true,
          atletaId: true,
          treinoProgramadoId: true,
        },
      });

    if (!existente) {
      return res
        .status(404)
        .json({
          message:
            "Treino agendado não encontrado.",
        });
    }

    if (
      !existente.atletaId ||
      existente.atletaId !==
        atletaOperacao.atletaId
    ) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Este treino não pertence ao atleta selecionado.",
        });
    }

    const row =
      await prisma.treinoAgendado.update({
        where: {
          id,
        },

        data: {
          dataTreino:
            dt,
        },
      });

    await audit(req, {
      acao:
        "ALTERAR_AGENDA",

      entidade:
        "TreinoAgendado",

      entidadeId:
        id,

      descricao:
        "Agendamento alterado",

      meta: {
        atletaId:
          row.atletaId,

        dataTreino:
          row.dataTreino,

        status:
          "Agendado",

        executadoPorResponsavel:
          atletaOperacao.comoResponsavel,
      },
    });

    syncAgendaAtleta(
      atletaOperacao.atletaUsuarioId,
      atletaOperacao.atletaId
    );

    if (
      row.treinoProgramadoId
    ) {
      syncTreinoProgramado(
        String(
          row.treinoProgramadoId
        )
      );
    }

    return res.json(
      row
    );
  } catch (error) {
    console.error(
      "atualizarAgendamento",
      error
    );

    return res
      .status(500)
      .json({
        message:
          "Erro ao alterar agendamento.",
      });
  }
}

export async function atualizarElenco(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;
    const { nome, maxJogadores, ativo, atletas, escala, turmaId } =
      req.body as {
        nome?: string;
        maxJogadores?: number;
        ativo?: boolean;
        atletas?: { atletaId: string; posicao: PosicaoCampo }[];
        escala?: Record<PosicaoCampo, string | null>;
        turmaId?: string | null;
      };

    const exists = await prisma.elenco.findUnique({ where: { id } });
    if (!exists)
      return res.status(404).json({ error: "Elenco não encontrado" });

    const dono = {
      professorId: exists.professorId ?? null,
      clubeId: exists.clubeId ?? null,
      escolinhaId: exists.escolinhaId ?? null,
    };

    const vinculadosAtuais = await prisma.atletaElenco.findMany({
      where: { elencoId: id },
      select: { atletaId: true },
    });

    const dataUpdate: any = {};
    if (typeof nome === "string") dataUpdate.nome = nome;
    if (typeof maxJogadores === "number")
      dataUpdate.maxJogadores = maxJogadores;
    if (typeof ativo === "boolean") dataUpdate.ativo = ativo;
    if (typeof turmaId === "string") {
      dataUpdate.turmaId = turmaId.trim().length ? turmaId.trim() : null;
    }

    const elenco = await prisma.elenco.update({
      where: { id },
      data: dataUpdate,
    });

    let vinculos: { atletaId: string; posicao: PosicaoCampo }[] = [];
    if (Array.isArray(atletas) && atletas.length) {
      vinculos = atletas;
    } else if (escala && typeof escala === "object") {
      vinculos = Object.entries(escala)
        .filter(([, atletaId]) => !!atletaId)
        .map(([pos, atletaId]) => ({
          posicao: pos as PosicaoCampo,
          atletaId: atletaId as string,
        }));
    }

    await prisma.atletaElenco.deleteMany({ where: { elencoId: id } });

    if (vinculos.length) {
      await prisma.atletaElenco.createMany({
        data: vinculos.map((v) => ({
          elencoId: id,
          atletaId: v.atletaId,
          posicao: v.posicao,
        })),
        skipDuplicates: true,
      });
    }

    const setNovos = new Set(vinculos.map((v) => v.atletaId));
    const removidos = vinculadosAtuais
      .map((v) => v.atletaId)
      .filter((a) => !setNovos.has(a));

    if (removidos.length) {
      await prisma.treinoAgendado.updateMany({
        where: {
          atletaId: { in: removidos },
          treinoProgramado: {
            is: {
              OR: [
                ...(dono.clubeId ? [{ clubeId: dono.clubeId }] : []),
                ...(dono.escolinhaId
                  ? [{ escolinhaId: dono.escolinhaId }]
                  : []),
                ...(dono.professorId
                  ? [{ professorId: dono.professorId }]
                  : []),
              ],
            },
          },
        },
        data: { dataExpiracao: new Date() },
      });
    }

    return res.json({ ...elenco, atletasCount: vinculos.length });
  } catch (err) {
    console.error("Erro ao atualizar elenco:", err);
    return res.status(500).json({ error: "Erro ao atualizar elenco" });
  }
}

export const atletasVinculados = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  try {
    const escopo =
      await resolverEscopoTreino(
        req
      );

    if (
      !escopo ||
      ![
        "professor",
        "clube",
        "escolinha",
        "admin",
      ].includes(
        String(
          escopo.tipo
        )
      )
    ) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_MISMATCH",

        error:
          "O contexto ativo não pode listar atletas vinculados.",
      });
    }

    const tipoUsuarioId =
      escopo.professorId ??
      escopo.clubeId ??
      escopo.escolinhaId ??
      "";

    const turmaId =
      typeof req.query.turmaId === "string" && req.query.turmaId.trim()
        ? String(req.query.turmaId)
        : undefined;

    const incluirPontuacao = String(req.query.incluirPontuacao ?? "") === "1";

    if (!tipoUsuarioId) {
      return res.json([]);
    }

    const whereBase:
      Prisma.AtletaWhereInput =
      {
        OR: [],
      };

    if (
      escopo.tipo ===
        "professor" &&
      escopo.professorId
    ) {
      (
        whereBase.OR as
        Prisma.AtletaWhereInput[]
      ).push({
        relacoesTreinamento: {
          some: {
            professorId:
              escopo.professorId,

            NOT: {
              ativo:
                false,
            },
          },
        },
      });
    }

    if (
      escopo.tipo ===
        "clube" &&
      escopo.clubeId
    ) {
      (
        whereBase.OR as
        Prisma.AtletaWhereInput[]
      ).push(
        {
          relacoesTreinamento: {
            some: {
              clubeId:
                escopo.clubeId,

              NOT: {
                ativo:
                  false,
              },
            },
          },
        },

        {
          clubeId:
            escopo.clubeId,
        }
      );
    }

    if (
      escopo.tipo ===
        "escolinha" &&
      escopo.escolinhaId
    ) {
      (
        whereBase.OR as
        Prisma.AtletaWhereInput[]
      ).push(
        {
          relacoesTreinamento: {
            some: {
              escolinhaId:
                escopo.escolinhaId,

              NOT: {
                ativo:
                  false,
              },
            },
          },
        },

        {
          escolinhaId:
            escopo.escolinhaId,
        }
      );
    }

    if (turmaId) {
      const membros = await prisma.turmaUsuario.findMany({
        where: { turmaId },
        select: { usuarioId: true },
      });
      const usuarioIds = membros.map((m) => m.usuarioId);

      whereBase.usuarioId = {
        in: usuarioIds.length ? usuarioIds : ["__none__"],
      };
    }

    const selectBase: any = {
      id: true,
      usuarioId: true,
      idade: true,
      posicao: true,
      categoria: true,
      usuario: {
        select: {
          nome: true,
          foto: true,
        },
      },
    };

    if (incluirPontuacao) {
      selectBase.pontuacao = {
        select: {
          pontuacaoTotal: true,
        },
      };
    }

    const atletasRaw = await prisma.atleta.findMany({
      where: whereBase,
      select: selectBase,
      orderBy: { usuario: { nome: "asc" } },
    });

    type AtletaComUsuarioEPontuacao = {
      id: string;
      usuarioId: string | null;
      idade: number | null;
      posicao: any;
      categoria: string[] | null;
      usuario?: {
        nome: string | null;
        foto: string | null;
      } | null;
      pontuacao?: {
        pontuacaoTotal: number | null;
      } | null;
    };

    const atletas = atletasRaw as unknown as AtletaComUsuarioEPontuacao[];

    const payload = atletas.map((a) => ({
      id: a.id,
      usuarioId: a.usuarioId,
      atletaId: a.id,
      nome: a.usuario?.nome ?? "Atleta",
      foto: a.usuario?.foto ?? null,
      idade: a.idade ?? null,
      posicao: a.posicao ?? null,
      categoria:
        Array.isArray(a.categoria) && a.categoria.length
          ? a.categoria[0]
          : null,
      pontuacao: a.pontuacao?.pontuacaoTotal ?? null,
    }));

    return res.json(payload);
  } catch (e) {
    console.error("GET /treinos/atletas-vinculados erro:", e);
    return res.status(500).json({ error: "Erro ao listar atletas vinculados" });
  }
};

export async function restaurarTreinos(req: Request, res: Response) {
  const { nomes } = req.body as { nomes: string[] };

  if (!Array.isArray(nomes) || nomes.length === 0) {
    return res.status(400).json({ error: "Informe 'nomes: string[]'." });
  }

  const restaurados = [];

  for (const nomeRaw of nomes) {
    const nome = String(nomeRaw || "").trim();
    if (!nome) continue;

    const existente = await prisma.treinoProgramado.findFirst({
      where: {
        nome: { equals: nome, mode: "insensitive" },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (existente) {
      const atualizado = await prisma.treinoProgramado.update({
        where: { id: existente.id },
        data: {
          naoExpira: true,
          dataAgendada: null,
        },
      });

      restaurados.push(atualizado);
      continue;
    }

    const criado = await prisma.treinoProgramado.create({
      data: {
        nome,
        codigo: `${nome}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        nivel: Nivel.Base,
        tipoTreino: TipoTreino.Fisico,
        categoria: [],
        duracao: 60,
        pontuacao: 15,
        dicas: [],
        naoExpira: true,
        dataAgendada: null,
      },
    });

    restaurados.push(criado);
  }

  return res.json({ ok: true, restaurados: restaurados.length });
}

const criarTreinoProgramadoBaseSchema = z
  .object({
    nome: z.string().trim().min(1, "nome é obrigatório"),
    nivel: z.nativeEnum(Nivel, {
      errorMap: () => ({ message: "Nivel inválido" }),
    }),
    exercicios: z.array(z.any(), {
      invalid_type_error: "exercicios deve ser uma lista",
    }),
  })
  .passthrough();

export async function criarTreinoProgramado(
  req: AuthenticatedRequest,
  res: Response,
) {
  let userCtx: any = getUserFromReq(req);

  const rawPayload = (req.body as any)?.payload;
  if (rawPayload && typeof rawPayload === "string") {
    try {
      const parsed = JSON.parse(rawPayload);
      req.body = { ...(req.body as any), ...parsed };
    } catch (e) {
      return res.status(400).json({ message: "Payload inválido (JSON)." });
    }
  }

  if (!userCtx) {
    const authHeader =
      (req.headers.authorization as string | undefined) ||
      (req.headers.Authorization as string | undefined);

    if (authHeader) {
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7)
        : authHeader;

      try {
        userCtx = jwt.verify(token, JWT_SECRET) as any;
        (req as any).userCtx = userCtx;
        (req as any).userId = userCtx.id;
      } catch (e) {
        console.error("[criarTreinoProgramado] Erro ao decodificar JWT:", e);
      }
    }
  }

  if (!userCtx) {
    return res.status(401).json({
      code: "UNAUTHENTICATED",
      message: "Usuário não autenticado.",
    });
  }

  const tipoStr = String(
    userCtx.tipo ?? userCtx.tipoUsuario ?? "",
  ).toLowerCase();
  if (!userCtx.plano) userCtx.plano = "FREE";
  userCtx.plano = String(userCtx.plano ?? "FREE")
    .trim()
    .toUpperCase();

  const isOrganizador =
    tipoStr === "professor" || tipoStr === "clube" || tipoStr === "escolinha";

  if (!can(userCtx, CAP_CRIAR_TREINO) && !isOrganizador) {
    return res.status(403).json({
      code: "FORBIDDEN",
      message: "Seu plano não permite criar novos treinos programados.",
    });
  }

  try {
    let bodyValidado: any;
    try {
      bodyValidado = criarTreinoProgramadoBaseSchema.parse(req.body ?? {});
    } catch (e: any) {
      if (e?.name === "ZodError") {
        return res.status(400).json({
          message: e.errors[0]?.message || "Dados inválidos.",
          details: e.errors,
        });
      }
      throw e;
    }

    const {
      nome,
      descricao,
      nivel,
      exercicios,
      tipoTreino,
      objetivo,
      duracao,
      dataTreino,
      dataAgendada,
      dicas,
      tipoUsuario,
      tipoUsuarioId,
      atletasIds = [],
      elencosIds = [],
      pontuacao,
      imagemUrl,
      parceiro,
      sessaoTreino,
      sessaoTreinoId,
    } = bodyValidado;

    const tokenUser =
      (req as any).user as
        | {
            id?: string;

            tipo?: string;

            tipoUsuarioId?:
              string;

            activeContext?: {
              kind?:
                string;

              tipoUsuarioId?:
                string | null;

              organizationType?:
                string | null;

              organizationRole?:
                string | null;

              legacyOrganizationId?:
                string | null;
            };
          }
        | undefined;

    const tipoNormHeaderBody = String(
      tokenUser?.tipo || (req.headers["x-tipo"] as string) || tipoUsuario || "",
    )
      .toLowerCase()
      .trim();

    const activeContext =
      tokenUser
        ?.activeContext ??
      null;

    const contextoOrganizacao =
      activeContext?.kind ===
      "ORGANIZATION";

    let tipoNorm =
      (tipoStr ||
        tipoNormHeaderBody)
        .toLowerCase()
        .trim();

    let tipoUsuarioIdFinal =
      String(
        tokenUser
          ?.tipoUsuarioId ||
          (
            req.headers[
              "x-tipousuarioid"
            ] as string
          ) ||
          tipoUsuarioId ||
          ""
      ).trim();

    let professorCriadorContextoId =
      "";

    if (
      contextoOrganizacao
    ) {
      const organizationType =
        String(
          activeContext
            ?.organizationType ??
          ""
        ).toUpperCase();

      const legacyOrganizationId =
        String(
          activeContext
            ?.legacyOrganizationId ??
          ""
        ).trim();

      if (
        !legacyOrganizationId
      ) {
        return res.status(409).json({
          code:
            "ORGANIZATION_LEGACY_ID_MISSING",

          message:
            "A organização ativa ainda não possui vínculo com o perfil legado.",
        });
      }

      if (
        organizationType ===
        "CLUBE"
      ) {
        tipoNorm =
          "clube";
      } else if (
        organizationType ===
        "ESCOLA"
      ) {
        tipoNorm =
          "escolinha";
      } else {
        return res.status(403).json({
          code:
            "CONTEXT_CANNOT_CREATE_TRAINING",

          message:
            "Este contexto não pode criar treinos.",
        });
      }

      tipoUsuarioIdFinal =
        legacyOrganizationId;

      if (
        activeContext
          ?.organizationRole ===
        "PROFESSOR"
      ) {
        professorCriadorContextoId =
          String(
            activeContext
              ?.tipoUsuarioId ??
            ""
          ).trim();
      }
    }

    const nivelEnum = nivel as Nivel;
    const usuarioIdToken =
      (req as any).userId ||
      (req as any).user?.id ||
      (req as any).user?.usuarioId ||
      "";

    const usuarioDb = await prisma.usuario.findUnique({
      where: { id: String(usuarioIdToken) },
      select: { parceiro: true },
    });

    const usuarioEhParceiro = Boolean(usuarioDb?.parceiro);
    const bypassLimitesTreinoParceiro =
      tipoNorm === "professor" && usuarioEhParceiro;
    const parceiroSolicitado = Boolean(parceiro);

    if (parceiroSolicitado && !usuarioEhParceiro) {
      return res.status(403).json({
        code: "FORBIDDEN",
        message:
          "Apenas usuários parceiros podem publicar treinos como parceiros.",
      });
    }

    const parceiroFinal = tipoNorm === "professor" ? parceiroSolicitado : false;

    if (!tipoUsuarioIdFinal || !usuarioIdToken) {
      console.warn("[criarTreinoProgramado] Dados inválidos:", {
        tipoUsuarioIdFinal,
        usuarioIdToken,
      });
      return res.status(400).json({ error: "Dados inválidos" });
    }

    let categorias: Categoria[] = [];
    const catRaw = req.body?.categoria;

    const categoriaVazia =
      catRaw == null ||
      catRaw === "" ||
      (Array.isArray(catRaw) && catRaw.length === 0);

    if (!categoriaVazia) {
      try {
        categorias = normalizeCategorias(catRaw);
      } catch {
        return res.status(400).json({
          error: "Categoria(s) inválida(s)",
          recebida: catRaw,
        });
      }
    }

    let tipoTreinoNorm: TipoTreino | undefined = undefined;
    if (tipoTreino !== undefined) {
      tipoTreinoNorm = normalizeTipoTreino(tipoTreino);
      if (!tipoTreinoNorm && tipoTreino !== null) {
        return res.status(400).json({ message: "TipoTreino inválido" });
      }
    }

    const when = dataTreino || dataAgendada || null;

    const pontuacaoNum = Number.isFinite(Number(pontuacao))
      ? Math.max(0, Math.floor(Number(pontuacao)))
      : null;

    if (
      tipoNorm === "professor" &&
      !bypassLimitesTreinoParceiro &&
      !can(userCtx, FEAT.TREINOS_ILIMITADOS)
    ) {
      const profId = String(tipoUsuarioIdFinal);
      const ativos = await prisma.treinoProgramado.count({
        where: {
          NOT: [{ naoExpira: true }],
          OR: [
            { Professor: { is: { id: profId } } },
            { professores: { some: { professorId: profId } } },
          ],
        },
      });

      const limAtivos = planLimitFor(
        userCtx.plano ?? "FREE",
        "planos_ativos_total",
      );

      if (ativos >= limAtivos) {
        return res.status(402).json({
          code: "UPGRADE_REQUIRED",
          message:
            "Você atingiu o limite de planos/rotinas ativos para o seu plano.",
        });
      }
    }

    if (
      tipoNorm === "professor" &&
      !bypassLimitesTreinoParceiro &&
      !can(userCtx, FEAT.ROTINAS_ILIMITADAS)
    ) {
      const profId = String(tipoUsuarioIdFinal);
      const templates = await prisma.treinoProgramado.count({
        where: { naoExpira: true, Professor: { is: { id: profId } } },
      });

      const limTpl = planLimitFor(userCtx.plano ?? "FREE", "templates_total");
      if (templates >= limTpl) {
        return res.status(402).json({
          code: "UPGRADE_REQUIRED",
          message:
            "Você atingiu o limite de templates salvos para o seu plano.",
        });
      }
    }

    const whenDate = when ? parseDateInput(when) : null;
    if (whenDate && Number.isNaN(whenDate.getTime())) {
      return res.status(400).json({ message: "dataAgendada inválida" });
    }

    const body = req.body as any;

    let professorIdToConnect: string | null = null;

    if (tipoNorm === "professor") {
      const prof = await prisma.professor.findFirst({
        where: {
          OR: [{ id: tipoUsuarioIdFinal }, { usuarioId: tipoUsuarioIdFinal }],
        },
        select: { id: true },
      });

      if (!prof?.id) {
        return res.status(400).json({
          code: "PROFESSOR_NOT_FOUND",
          message:
            "Não encontrei o professor do usuário logado (tipoUsuarioId inválido).",
          recebida: tipoUsuarioIdFinal,
        });
      }

      professorIdToConnect = prof.id;
    }

    const apagarTreinoProgramadoId = String(
      (req.body as any)?.apagarTreinoProgramadoId || "",
    ).trim();

    const plan = String(
      (req.user as any)?.plano || (req.user as any)?.plan || "FREE",
    )
      .trim()
      .toUpperCase();

    const limit = planLimitFor(plan, "treinos_programados_mes");

    if (!bypassLimitesTreinoParceiro && Number.isFinite(limit)) {
      const ownerWhere =
        tipoNorm === "clube"
          ? { clubeId: String(tipoUsuarioIdFinal) }
          : tipoNorm === "escolinha" || tipoNorm === "escola"
            ? { escolinhaId: String(tipoUsuarioIdFinal) }
            : tipoNorm === "professor"
              ? professorIdToConnect
                ? {
                    OR: [
                      { criadorProfessorId: professorIdToConnect },
                      { professorId: professorIdToConnect },
                    ],
                  }
                : null
              : null;

      if (ownerWhere) {
        const result = await prisma.$transaction(async (tx) => {
          if (apagarTreinoProgramadoId) {
            await tx.treinoProgramado.deleteMany({
              where: {
                id: apagarTreinoProgramadoId,
                ...ownerWhere,
              },
            });
          }

          const used = await tx.treinoProgramado.count({ where: ownerWhere });

          if (used >= Number(limit)) {
            const meus = await tx.treinoProgramado.findMany({
              where: ownerWhere,
              select: { id: true, nome: true, createdAt: true },
              orderBy: { createdAt: "desc" },
              take: 20,
            });

            return { allowed: false as const, used, meus };
          }

          return { allowed: true as const };
        });

        if (!result.allowed) {
          return res.status(400).json({
            code: "LIMIT_TREINOS_PROGRAMADOS",
            message: `Você já possui ${Number(limit)} treinos. Escolha um para apagar e liberar espaço.`,
            meus: result.meus,
          });
        }
      }
    }

    if (tipoNorm === "professor") {
      const prof = await prisma.professor.findFirst({
        where: {
          OR: [{ id: tipoUsuarioIdFinal }, { usuarioId: tipoUsuarioIdFinal }],
        },
        select: { id: true },
      });

      if (!prof?.id) {
        return res.status(400).json({
          code: "PROFESSOR_NOT_FOUND",
          message:
            "Não encontrei o professor do usuário logado (tipoUsuarioId inválido).",
          recebida: tipoUsuarioIdFinal,
        });
      }

      professorIdToConnect = prof.id;
    }

    const professorCriadorId =
      professorCriadorContextoId ||
      (
        tipoNorm === "professor"
          ? (
              professorIdToConnect ??
              ""
            )
          : ""
      );

    const colaboradoresEntradaRaw =
      body.colaboradoresProfessorIds ??
      body.professoresIds ??
      body.colaboradoresIds ??
      body.criadoresIds ??
      [];

    const colaboradoresEntrada: string[] = Array.isArray(
      colaboradoresEntradaRaw,
    )
      ? (colaboradoresEntradaRaw as unknown[])
          .map((v: unknown) => String(v).trim())
          .filter(Boolean)
      : typeof colaboradoresEntradaRaw === "string"
        ? colaboradoresEntradaRaw
            .split(",")
            .map((v: string) => v.trim())
            .filter(Boolean)
        : [];

    const colaboradoresEntradaUniq = [...new Set(colaboradoresEntrada)].filter(
      (id) => id && id !== professorCriadorId,
    );

    let colaboradoresProfessorIds: string[] = [];
    if (colaboradoresEntradaUniq.length) {
      const profs = await prisma.professor.findMany({
        where: {
          OR: [
            { id: { in: colaboradoresEntradaUniq } },
            { usuarioId: { in: colaboradoresEntradaUniq } },
          ],
        },
        select: { id: true },
      });

      colaboradoresProfessorIds = profs.map((p) => p.id);

      if (profs.length !== colaboradoresEntradaUniq.length) {
        return res.status(400).json({
          message:
            "Um ou mais colaboradores são inválidos (não encontrei professor por id/usuarioId).",
          recebidos: colaboradoresEntradaUniq,
          encontrados: colaboradoresProfessorIds,
        });
      }
    }

    const nomeFinal = String(nome || "").trim();
    const whereMesmoDono =
      tipoNorm === "professor"
        ? {
            OR: [
              { professorId: professorIdToConnect! },
              { criadorProfessorId: professorIdToConnect! },
            ],
          }
        : tipoNorm === "clube"
          ? { clubeId: String(tipoUsuarioIdFinal) }
          : tipoNorm === "escolinha"
            ? { escolinhaId: String(tipoUsuarioIdFinal) }
            : tipoNorm === "admin"
              ? { criadorUsuarioId: String(tipoUsuarioIdFinal) }
              : {};

    const jaExisteNome = await prisma.treinoProgramado.findFirst({
      where: {
        nome: { equals: nomeFinal, mode: "insensitive" },
        ...whereMesmoDono,
      },
      select: { id: true, nome: true },
    });

    if (jaExisteNome) {
      return res.status(409).json({
        code: "TREINO_NOME_DUPLICADO_DO_MESMO_DONO",
        message:
          "Esse treino não pode ser criado porque você já possui um treino com esse nome. Se quiser criar, mude o nome do treino.",
        treinoExistenteId: jaExisteNome.id,
        treinoExistenteNome: jaExisteNome.nome,
      });
    }

    const objetivoFinal =
      (typeof (body as any).objetivo === "string" &&
        (body as any).objetivo.trim()) ||
      (typeof (body as any).metas === "string" && (body as any).metas.trim()) ||
      null;

    const sessaoTreinoIdFinal = await resolverSessaoTreinoId(
      sessaoTreino,
      sessaoTreinoId,
    );

    const treino = await prisma.treinoProgramado.create({
      data: {
        codigo:
          typeof body.codigo === "string" ? body.codigo.trim() : undefined,
        nome: nomeFinal,
        descricao: descricao ?? null,
        nivel: nivelEnum,
        tipoTreino: tipoTreinoNorm ?? null,
        categoria: categorias,
        dicas: Array.isArray(dicas) ? dicas : [],
        duracao: duracao != null ? Number(duracao) : null,
        objetivo: objetivoFinal,
        dataAgendada: whenDate,
        pontuacao: pontuacaoNum,
        imagemUrl: imagemUrl || null,
        parceiro: parceiroFinal,
        sessaoTreinoId: sessaoTreinoIdFinal,
        ...(tipoNorm === "professor"
          ? { professorId: professorIdToConnect! }
          : {}),
        ...(tipoNorm === "clube"
          ? { clubeId: String(tipoUsuarioIdFinal) }
          : {}),
        ...(tipoNorm === "escolinha"
          ? { escolinhaId: String(tipoUsuarioIdFinal) }
          : {}),
        ...(professorCriadorId
          ? { criadorProfessorId: professorCriadorId }
          : {}),
        professores: colaboradoresProfessorIds.length
          ? {
              createMany: {
                data: colaboradoresProfessorIds.map((professorId) => ({
                  professorId,
                  papel: "COLABORADOR",
                })),
                skipDuplicates: true,
              },
            }
          : undefined,
      },
      include: {
        professores: {
          include: { professor: { select: { id: true, nome: true } } },
        },
        clube: { select: { id: true, nome: true } },
        escolinha: { select: { id: true, nome: true } },
      },
    });

    const metodologiaIdsRaw = (req.body as any)?.metodologiaIds;
    const metodologiaIds: string[] = Array.isArray(metodologiaIdsRaw)
      ? metodologiaIdsRaw.map((x: any) => String(x).trim()).filter(Boolean)
      : [];

    if (metodologiaIds.length) {
      const userId = String(usuarioIdToken);
      const metas = await prisma.metodologia.findMany({
        where: { id: { in: metodologiaIds }, criadorUsuarioId: userId },
        select: { id: true },
      });

      if (metas.length !== metodologiaIds.length) {
        return res.status(403).json({
          code: "FORBIDDEN",
          message:
            "Você só pode vincular treinos às metodologias que você criou.",
          recebidas: metodologiaIds,
          permitidas: metas.map((m) => m.id),
        });
      }

      await prisma.metodologiaTreino.createMany({
        data: metodologiaIds.map((metodologiaId) => ({
          metodologiaId,
          treinoProgramadoId: treino.id,
        })),
        skipDuplicates: true,
      });
    }

    const exItems: any[] = Array.isArray(exercicios) ? exercicios : [];

    const exsOficiais = exItems.filter((e) => {
      const id = String(e?.exercicioId ?? "").trim();
      return !!id;
    });

    const exsTemporarios = exItems.filter((e) => {
      const id = String(e?.exercicioId ?? "").trim();
      const nomeTemp = String(e?.nome ?? "").trim();
      return !id && !!nomeTemp;
    });

    if (!exsOficiais.length && !exsTemporarios.length) {
      return res.status(400).json({
        message: "Adicione pelo menos 1 exercício (catálogo ou personalizado).",
      });
    }

    const promoverParaBancoSeBater = async (tx: any, nomeTemp: string) => {
      const nomeNorm = nomeTemp.trim();
      const achado = await tx.exercicio.findFirst({
        where: {
          OR: [
            { nome: { equals: nomeNorm, mode: "insensitive" } },
            { nome: { contains: nomeNorm, mode: "insensitive" } },
          ],
        },
        select: { id: true },
      });
      return achado?.id ?? null;
    };

    await prisma.$transaction(async (tx) => {
      if (exsOficiais.length) {
        for (let idx = 0; idx < exsOficiais.length; idx++) {
          const e = exsOficiais[idx];
          const exercicioId = String(e.exercicioId).trim();

          const repeticoesFinal = String(
            e.repeticoes ?? e.repeticoesStr ?? e.reps ?? "",
          ).trim();

          const seriesFinal =
            Number.isFinite(Number(e.series)) && Number(e.series) > 0
              ? Number(e.series)
              : null;

          const duracaoFinal =
            e.duracao != null && String(e.duracao).trim() !== ""
              ? String(e.duracao).trim()
              : null;

          const descansoFinal =
            e.descanso != null && String(e.descanso).trim() !== ""
              ? String(e.descanso).trim()
              : null;
          const descricaoSalvar =
            typeof e?.descricao === "string" && e.descricao.trim()
              ? e.descricao.trim()
              : typeof e?.observacao === "string" && e.observacao.trim()
                ? e.observacao.trim()
                : typeof e?.descricaoExecucao === "string" &&
                    e.descricaoExecucao.trim()
                  ? e.descricaoExecucao.trim()
                  : null;

          if (
            e.exercicioId &&
            typeof e.descricao === "string" &&
            e.descricao.trim()
          ) {
            await tx.exercicio.update({
              where: { id: String(e.exercicioId) },
              data: {
                objetivo: descricaoSalvar,
              },
            });
          }

          if (
            e.exercicioPersonalizadoId &&
            typeof e.descricao === "string" &&
            e.descricao.trim()
          ) {
            await tx.exercicioPersonalizado.update({
              where: { id: String(e.exercicioPersonalizadoId) },
              data: {
                descricao:
                  typeof e.descricao === "string" && e.descricao.trim()
                    ? e.descricao.trim()
                    : null,
              },
            });
          }

          if (
            e.exercicioTemporarioId &&
            typeof e.descricao === "string" &&
            e.descricao.trim()
          ) {
            await tx.exercicioTemporario.update({
              where: { id: String(e.exercicioTemporarioId) },
              data: {
                descricao:
                  typeof e.descricao === "string" && e.descricao.trim()
                    ? e.descricao.trim()
                    : null,
              },
            });
          }

          const dadosExecucaoBase = {
            series:
              Number.isFinite(Number(e.series)) && Number(e.series) > 0
                ? Number(e.series)
                : null,
            repeticoes:
              e.repeticoes != null && String(e.repeticoes).trim() !== ""
                ? String(e.repeticoes).trim()
                : null,
            duracao:
              e.duracao != null && String(e.duracao).trim() !== ""
                ? String(e.duracao).trim()
                : null,
            descanso:
              e.descanso != null && String(e.descanso).trim() !== ""
                ? String(e.descanso).trim()
                : null,
          };

          if (e.exercicioId) {
            await tx.exercicio.update({
              where: { id: String(e.exercicioId) },
              data: dadosExecucaoBase,
            });
          }

          if (e.exercicioPersonalizadoId) {
            await tx.exercicioPersonalizado.update({
              where: { id: String(e.exercicioPersonalizadoId) },
              data: dadosExecucaoBase,
            });
          }

          await tx.treinoProgramadoExercicio.create({
            data: {
              treinoProgramadoId: treino.id,
              exercicioId,
              ordem: Number.isFinite(Number(e.ordem))
                ? Number(e.ordem)
                : idx + 1,
              repeticoes: repeticoesFinal,
              series: seriesFinal,
              duracao: duracaoFinal,
              descanso: descansoFinal,
              descricaoExecucao: descricaoSalvar,
            },
          });
        }
      }

      for (let i = 0; i < exsTemporarios.length; i++) {
        const e = exsTemporarios[i];
        const nomeTemp = String(e?.nome ?? "").trim();
        if (!nomeTemp) continue;

        const exercicioBancoId = await promoverParaBancoSeBater(tx, nomeTemp);

        if (exercicioBancoId) {
          const repeticoesFinal = String(
            e.repeticoes ?? e.repeticoesStr ?? e.reps ?? "",
          ).trim();
          const seriesFinal =
            Number.isFinite(Number(e.series)) && Number(e.series) > 0
              ? Number(e.series)
              : null;
          const duracaoFinal =
            e.duracao != null && String(e.duracao).trim() !== ""
              ? String(e.duracao).trim()
              : null;
          const descansoFinal =
            e.descanso != null && String(e.descanso).trim() !== ""
              ? String(e.descanso).trim()
              : null;

          const descricaoSalvar =
            typeof e.descricao === "string" && e.descricao.trim()
              ? e.descricao.trim()
              : typeof e.observacao === "string" && e.observacao.trim()
                ? e.observacao.trim()
                : typeof e.descricaoExecucao === "string" &&
                    e.descricaoExecucao.trim()
                  ? e.descricaoExecucao.trim()
                  : null;

          if (
            exercicioBancoId &&
            typeof e.descricao === "string" &&
            e.descricao.trim()
          ) {
            await tx.exercicio.update({
              where: { id: String(exercicioBancoId) },
              data: {
                objetivo: descricaoSalvar,
              },
            });
          }

          await tx.treinoProgramadoExercicio.create({
            data: {
              treinoProgramadoId: treino.id,
              exercicioId: exercicioBancoId,
              ordem: Number.isFinite(Number(e.ordem))
                ? Number(e.ordem)
                : exsOficiais.length + i + 1,
              repeticoes: repeticoesFinal,
              series: seriesFinal,
              duracao: duracaoFinal,
              descanso: descansoFinal,
              descricaoExecucao: descricaoSalvar,
            },
          });

          await tx.exercicio.update({
            where: { id: exercicioBancoId },
            data: {
              repeticoes: repeticoesFinal || null,
              series: seriesFinal,
              duracao: duracaoFinal,
              descanso: descansoFinal,
              objetivo: descricaoSalvar,
            },
          });

          continue;
        }

        const criadorUsuarioId = String(usuarioIdToken);
        const videoHerdado = await herdarVideoParaTemporario(nomeTemp);
        const descricaoFinal =
          typeof e.descricao === "string" && e.descricao.trim()
            ? e.descricao.trim()
            : typeof e.exercicioPersonalizado?.descricao === "string" &&
                e.exercicioPersonalizado.descricao.trim()
              ? e.exercicioPersonalizado.descricao.trim()
              : null;

        const providedEpId = String(e.exercicioPersonalizadoId ?? "").trim();
        let pers: {
          id: string;
          videoDemonstrativoUrl: string | null;
          videoPosterUrl: string | null;
        } | null = null;

        if (providedEpId) {
          pers = await tx.exercicioPersonalizado.findUnique({
            where: { id: providedEpId },
            select: {
              id: true,
              videoDemonstrativoUrl: true,
              videoPosterUrl: true,
            },
          });
        }

        if (!pers) {
          pers = await tx.exercicioPersonalizado.findFirst({
            where: {
              criadorUsuarioId,
              nome: { equals: nomeTemp, mode: "insensitive" },
            },
            select: {
              id: true,
              videoDemonstrativoUrl: true,
              videoPosterUrl: true,
            },
          });
        }

        const repeticoesPersonalizado = String(
          e.repeticoes ?? e.repeticoesStr ?? e.reps ?? "",
        ).trim();

        const seriesPersonalizado =
          Number.isFinite(Number(e.series)) && Number(e.series) > 0
            ? Number(e.series)
            : null;

        const duracaoPersonalizado =
          e.duracao != null && String(e.duracao).trim() !== ""
            ? String(e.duracao).trim()
            : null;

        const descansoPersonalizado =
          e.descanso != null && String(e.descanso).trim() !== ""
            ? String(e.descanso).trim()
            : null;

        if (!pers) {
          pers = await tx.exercicioPersonalizado.create({
            data: {
              criadorUsuarioId,
              nome: nomeTemp,
              descricao: descricaoFinal,
              nivel: nivelEnum,
              categorias: categorias ?? [],
              videoPosterUrl: e.videoPosterUrl ?? null,
              videoDemonstrativoUrl:
                e.videoDemonstrativoUrl ?? e.videoUrl ?? videoHerdado ?? null,
              repeticoes: repeticoesPersonalizado || null,
              series: seriesPersonalizado,
              duracao: duracaoPersonalizado,
              descanso: descansoPersonalizado,
            },
            select: {
              id: true,
              videoDemonstrativoUrl: true,
              videoPosterUrl: true,
            },
          });
        }

        if (!pers) throw new Error("Falha ao criar ExercicioPersonalizado.");

        await tx.exercicioPersonalizado.update({
          where: { id: pers.id },
          data: {
            descricao: descricaoFinal,
            repeticoes: repeticoesPersonalizado || null,
            series: seriesPersonalizado,
            duracao: duracaoPersonalizado,
            descanso: descansoPersonalizado,
          },
        });

        if (typeof e.descricao === "string" && e.descricao.trim() && pers) {
          await tx.exercicioPersonalizado.update({
            where: { id: pers.id },
            data: {
              descricao: e.descricao.trim(),
              series:
                Number.isFinite(Number(e.series)) && Number(e.series) > 0
                  ? Number(e.series)
                  : null,
              repeticoes:
                e.repeticoes != null && String(e.repeticoes).trim() !== ""
                  ? String(e.repeticoes).trim()
                  : null,
              duracao:
                e.duracao != null && String(e.duracao).trim() !== ""
                  ? String(e.duracao).trim()
                  : null,
              descanso:
                e.descanso != null && String(e.descanso).trim() !== ""
                  ? String(e.descanso).trim()
                  : null,
            },
          });
        }

        const novoVideo =
          e.videoDemonstrativoUrl ?? e.videoUrl ?? videoHerdado ?? null;
        if (
          (!pers.videoDemonstrativoUrl || pers.videoDemonstrativoUrl === "") &&
          novoVideo
        ) {
          await tx.exercicioPersonalizado.update({
            where: { id: pers.id },
            data: { videoDemonstrativoUrl: novoVideo },
          });
        }

        const novoPoster = e.videoPosterUrl ?? null;
        if (
          (!pers.videoPosterUrl || pers.videoPosterUrl === "") &&
          novoPoster
        ) {
          await tx.exercicioPersonalizado.update({
            where: { id: pers.id },
            data: { videoPosterUrl: novoPoster },
          });
        }

        const descricaoSalvar =
          typeof e.descricao === "string" && e.descricao.trim()
            ? e.descricao.trim()
            : typeof e.observacao === "string" && e.observacao.trim()
              ? e.observacao.trim()
              : typeof e.descricaoExecucao === "string" &&
                  e.descricaoExecucao.trim()
                ? e.descricaoExecucao.trim()
                : null;

        await tx.treinoProgramadoExercicio.create({
          data: {
            treinoProgramadoId: treino.id,
            exercicioPersonalizadoId: pers.id,
            ordem: Number.isFinite(Number(e.ordem))
              ? Number(e.ordem)
              : exsOficiais.length + i + 1,
            series:
              Number.isFinite(Number(e.series)) && Number(e.series) > 0
                ? Number(e.series)
                : null,
            duracao:
              e.duracao != null && String(e.duracao).trim() !== ""
                ? String(e.duracao).trim()
                : null,
            descanso:
              e.descanso != null && String(e.descanso).trim() !== ""
                ? String(e.descanso).trim()
                : null,
            descricaoExecucao: descricaoSalvar,
            repeticoes: String(
              e.repeticoes ?? e.repeticoesStr ?? e.reps ?? "1",
            ),
          },
        });
      }
    });

    await syncTreinoProgramado(treino.id);

    try {
      const rowsIncluidos = await prisma.treinoProgramadoExercicio.findMany({
        where: {
          treinoProgramadoId: treino.id,
          exercicioId: { not: null },
        },
        select: { exercicioId: true },
      });

      const exercicioIdsIncluidos = Array.from(
        new Set(rowsIncluidos.map((r) => r.exercicioId!).filter(Boolean)),
      );

      if (exercicioIdsIncluidos.length) {
        await recalcularEstatisticaExercicios(exercicioIdsIncluidos);
      }
    } catch (e) {
      console.warn(
        "[criarTreinoProgramado] Falha ao recalcular estatísticas de exercícios:",
        e,
      );
    }

    const atletasFromElencos = elencosIds.length
      ? await prisma.atletaElenco.findMany({
          where: { elencoId: { in: elencosIds } },
          select: { atletaId: true },
        })
      : [];

    const atletasUniqRaw = Array.from(
      new Set([
        ...(atletasIds || []),
        ...atletasFromElencos.map((a) => a.atletaId),
      ]),
    );

    const atletasResolvidos = atletasUniqRaw.length
      ? await prisma.atleta.findMany({
          where: {
            OR: [
              { id: { in: atletasUniqRaw } },
              { usuarioId: { in: atletasUniqRaw } },
            ],
          },
          select: { id: true },
        })
      : [];

    const atletaIdsResolved: string[] = Array.from(
      new Set(atletasResolvidos.map((a) => a.id)),
    );

    if (atletaIdsResolved.length > 0) {
      try {
        const whenDateAg = treino.dataAgendada ?? new Date();
        const dataExpiracao = new Date(
          whenDateAg.getTime() + 3 * 24 * 60 * 60 * 1000,
        );

        await prisma.treinoAgendado.createMany({
          data: atletaIdsResolved.map((atletaId) => ({
            titulo: treino.nome,
            atletaId,
            treinoProgramadoId: treino.id,
            dataTreino: whenDateAg,
            dataExpiracao,
            dataOriginal: whenDateAg,
            status: TreinoAgendadoStatus.AGENDADO,
          })),
          skipDuplicates: true,
        });
      } catch (e) {
        console.error(
          "[criarTreinoProgramado] ERRO ao auto-agendar para atletas (não é crítico):",
          e,
        );
      }
    }

    return res.status(201).json(treino);
  } catch (err: any) {
    if (err?.code === "P2002") {
      const target = err?.meta?.target;
      const fields = Array.isArray(target) ? target : [target].filter(Boolean);

      if (fields.includes("nome")) {
        return res.status(409).json({
          code: "NOME_JA_UTILIZADO",
          message:
            "Esse nome já está sendo utilizado. Troque o título do treino e tente novamente.",
        });
      }

      if (fields.includes("codigo")) {
        return res.status(409).json({
          code: "CODIGO_JA_UTILIZADO",
          message:
            "Esse código já está sendo utilizado. Gere outro e tente novamente.",
        });
      }

      return res.status(409).json({
        code: "DUPLICADO",
        message:
          "Já existe um treino com dados únicos repetidos (nome/código).",
      });
    }

    console.error(
      "Erro ao criar treino (catch geral):",
      err?.message,
      err?.code,
      err?.meta,
      err,
    );

    return sendError(res, err, "Erro ao criar treino");
  }
}

const atualizarTreinoProgramadoBaseSchema = z
  .object({
    nome: z.string().trim().min(1, "nome não pode ser vazio").optional(),
    nivel: z
      .nativeEnum(Nivel, { errorMap: () => ({ message: "Nivel inválido" }) })
      .optional(),
    exercicios: z
      .array(z.any(), { invalid_type_error: "exercicios deve ser uma lista" })
      .optional(),
  })
  .passthrough();

export async function atualizarTreinoProgramado(
  req: AuthenticatedRequest,
  res: Response,
) {
  let body: any = req.body;

  const rawPayload = body?.payload;
  if (rawPayload && typeof rawPayload === "string") {
    try {
      const parsed = JSON.parse(rawPayload);
      body = { ...body, ...parsed };
    } catch {
      return res.status(400).json({ message: "Payload inválido (JSON)." });
    }
  }

  try {
    const { id } = req.params;
    const usuarioId = req.userId;

    if (!usuarioId)
      return res.status(401).json({ message: "Não autenticado." });

    const treinoAtual = await prisma.treinoProgramado.findUnique({
      where: { id },
      select: {
        id: true,
        professorId: true,
        clubeId: true,
        escolinhaId: true,
        professores: { select: { professorId: true } },
      },
    });

    if (!treinoAtual)
      return res
        .status(404)
        .json({ message: "Treino programado não encontrado." });

    const resolved = await resolveEntidade(usuarioId);
    if (!resolved) {
      return res
        .status(403)
        .json({ message: "Sem permissão para editar este treino." });
    }

    let permitido = false;

    if (resolved.tipo === "professor") {
      permitido =
        treinoAtual.professorId === resolved.id ||
        treinoAtual.professores.some((p) => p.professorId === resolved.id);

      if (!permitido && treinoAtual.escolinhaId) {
        const escolinhaDoProfessor = await getEscolinhaIdDoProfessor(
          resolved.id,
        );
        if (
          escolinhaDoProfessor &&
          treinoAtual.escolinhaId === escolinhaDoProfessor
        ) {
          permitido = true;
        }
      }

      if (!permitido && treinoAtual.clubeId) {
        const clubeDoProfessor = await getClubeIdDoProfessor(resolved.id);
        if (clubeDoProfessor && treinoAtual.clubeId === clubeDoProfessor) {
          permitido = true;
        }
      }
    } else if (resolved.tipo === "clube") {
      permitido = treinoAtual.clubeId === resolved.id;

      if (!permitido) {
        const profIds = await getProfessorIdsDoClube(resolved.id);
        if (profIds.length) {
          permitido =
            (treinoAtual.professorId
              ? profIds.includes(treinoAtual.professorId)
              : false) ||
            treinoAtual.professores.some((p) =>
              profIds.includes(p.professorId),
            );
        }
      }
    } else if (resolved.tipo === "escolinha") {
      permitido = treinoAtual.escolinhaId === resolved.id;

      if (!permitido) {
        const profIds = await getProfessorIdsDaEscolinha(resolved.id);
        if (profIds.length) {
          permitido =
            (treinoAtual.professorId
              ? profIds.includes(treinoAtual.professorId)
              : false) ||
            treinoAtual.professores.some((p) =>
              profIds.includes(p.professorId),
            );
        }
      }
    }

    if (!permitido) {
      return res
        .status(403)
        .json({ message: "Sem permissão para editar este treino." });
    }

    let bodyValidado: any;
    try {
      bodyValidado = atualizarTreinoProgramadoBaseSchema.parse(body ?? {});
    } catch (e: any) {
      if (e?.name === "ZodError") {
        return res.status(400).json({
          message: e.errors[0]?.message || "Dados inválidos.",
          details: e.errors,
        });
      }
      throw e;
    }

    let {
      nome,
      codigo,
      descricao,
      nivel,
      categoria,
      tipoTreino,
      dataAgendada,
      objetivo,
      duracao,
      dicas,
      imagemUrl,
      metas,
      pontuacao,
      expiraEm,
      naoExpira,
      exercicios = [],
      tipoUsuario,
      tipoUsuarioId,
      sessaoTreino,
      sessaoTreinoId,
    } = bodyValidado;

    if (nome || codigo) {
      const OR: any[] = [];
      if (nome) {
        OR.push({
          nome: { equals: String(nome).trim(), mode: "insensitive" },
        });
      }
      if (codigo) {
        OR.push({ codigo: String(codigo).trim() });
      }

      const mesmoDono =
        String(tipoUsuario || "").toLowerCase() === "professor"
          ? {
              OR: [
                { professorId: String(tipoUsuarioId) },
                { criadorProfessorId: String(tipoUsuarioId) },
              ],
            }
          : String(tipoUsuario || "").toLowerCase() === "clube"
            ? { clubeId: String(tipoUsuarioId) }
            : String(tipoUsuario || "").toLowerCase() === "escolinha" ||
                String(tipoUsuario || "").toLowerCase() === "escola"
              ? { escolinhaId: String(tipoUsuarioId) }
              : String(tipoUsuario || "").toLowerCase() === "admin"
                ? { criadorUsuarioId: String(tipoUsuarioId) }
                : {};

      const dup = await prisma.treinoProgramado.findFirst({
        where: {
          id: { not: id },
          ...mesmoDono,
          OR,
        },
        select: { id: true, nome: true, codigo: true },
      });

      if (dup) {
        return res.status(400).json({
          message:
            "Já existe treino com esse nome ou código para este mesmo dono.",
          duplicado: dup,
        });
      }
    }

    let categoriasNorm: Categoria[] | undefined = undefined;
    if (categoria !== undefined) {
      try {
        categoriasNorm = normalizeCategorias(categoria);
      } catch {
        return res.status(400).json({ message: "Categoria(s) inválida(s)" });
      }
    }

    const tipoTreinoNorm =
      tipoTreino !== undefined
        ? ((): TipoTreino | undefined => {
            const s = String(tipoTreino).toLowerCase();
            if (s === "fisico" || s === "físico") return "Fisico";
            if (s === "tecnico" || s === "técnico") return "Tecnico";
            if (s === "tatico" || s === "tático") return "Tatico";
            if (s === "mental") return "Mental";
            return (Object.values(TipoTreino) as string[]).includes(
              String(tipoTreino),
            )
              ? (tipoTreino as TipoTreino)
              : undefined;
          })()
        : undefined;

    if (tipoTreino !== undefined && !tipoTreinoNorm) {
      return res.status(400).json({ message: "TipoTreino inválido" });
    }

    const donoUpdate: any = {};

    const criadorProfessorId =
      (body as any)?.criadorProfessorId ?? (body as any)?.professorId ?? null;

    if ((!tipoUsuario || !tipoUsuarioId) && criadorProfessorId) {
      donoUpdate.professorId = String(criadorProfessorId);
      donoUpdate.clubeId = null;
      donoUpdate.escolinhaId = null;
    }

    if (tipoUsuario || tipoUsuarioId) {
      const s = String(tipoUsuario || "").toLowerCase();
      donoUpdate.professorId = null;
      donoUpdate.clubeId = null;
      donoUpdate.escolinhaId = null;

      if (s === "professor") donoUpdate.professorId = String(tipoUsuarioId);
      if (s === "clube") donoUpdate.clubeId = String(tipoUsuarioId);
      if (s === "escolinha" || s === "escola")
        donoUpdate.escolinhaId = String(tipoUsuarioId);
    }

    if (Object.keys(donoUpdate).length) {
      const alvoProfessorId: string | null = donoUpdate.professorId ?? null;
      const alvoClubeId: string | null = donoUpdate.clubeId ?? null;
      const alvoEscolinhaId: string | null = donoUpdate.escolinhaId ?? null;

      let alvoPermitido = false;

      if (alvoProfessorId) {
        if (resolved.tipo === "professor" && alvoProfessorId === resolved.id) {
          alvoPermitido = true;
        } else if (resolved.tipo === "clube") {
          const profIds = await getProfessorIdsDoClube(resolved.id);
          alvoPermitido = profIds.includes(alvoProfessorId);
        } else if (resolved.tipo === "escolinha") {
          const profIds = await getProfessorIdsDaEscolinha(resolved.id);
          alvoPermitido = profIds.includes(alvoProfessorId);
        }
      } else if (alvoClubeId) {
        alvoPermitido =
          resolved.tipo === "clube" && alvoClubeId === resolved.id;
      } else if (alvoEscolinhaId) {
        alvoPermitido =
          resolved.tipo === "escolinha" && alvoEscolinhaId === resolved.id;
      } else {
        alvoPermitido = true;
      }

      if (!alvoPermitido) {
        return res
          .status(403)
          .json({ message: "Você não pode atribuir este treino a este dono." });
      }
    }

    const exs: any[] = Array.isArray(exercicios) ? exercicios : [];
    const exsBanco = exs.filter((e) => e.exercicioId);

    const antigos = await prisma.treinoProgramadoExercicio.findMany({
      where: { treinoProgramadoId: id },
      select: { exercicioId: true },
    });
    const antigosSet = new Set(
      antigos.map((a) => a.exercicioId).filter(Boolean) as string[],
    );

    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      async function herdarVideoParaTemporarioTx(
        tx: Prisma.TransactionClient,
        nome: string,
      ) {
        const clean = String(nome || "").trim();
        if (!clean) return null;

        const ex = await (tx as any).exercicio.findFirst({
          where: {
            nome: { equals: clean, mode: "insensitive" },
            NOT: [
              { videoDemonstrativoUrl: null },
              { videoDemonstrativoUrl: "" },
            ],
          },
          select: { videoDemonstrativoUrl: true },
        });

        return ex?.videoDemonstrativoUrl
          ? String(ex.videoDemonstrativoUrl)
          : null;
      }

      const atualTp = await (tx as any).treinoProgramado.findUnique({
        where: { id },
        select: { professorId: true, criadoPorProfessorId: true },
      });

      const criadorId: string | null =
        atualTp?.criadoPorProfessorId ?? atualTp?.professorId ?? null;

      const colabRaw =
        (body as any)?.colaboradoresProfessorIds ??
        (body as any)?.professoresColabIds ??
        (body as any)?.professoresIds ??
        (body as any)?.colaboradoresIds ??
        [];

      const colaboradoresEntrada: string[] = Array.isArray(colabRaw)
        ? (colabRaw as unknown[]).map((v) => String(v).trim()).filter(Boolean)
        : [];

      const uniq = [...new Set(colaboradoresEntrada)].filter(
        (x) => x && x !== criadorId,
      );

      const profs = uniq.length
        ? await (tx as any).professor.findMany({
            where: { OR: [{ id: { in: uniq } }, { usuarioId: { in: uniq } }] },
            select: { id: true },
          })
        : [];

      const colaboradoresFiltrados = profs.map((p: any) => p.id);

      await (tx as any).treinoProgramadoProfessor.deleteMany({
        where: { treinoProgramadoId: id },
      });

      if (colaboradoresFiltrados.length) {
        await (tx as any).treinoProgramadoProfessor.createMany({
          data: colaboradoresFiltrados.map((professorId: string) => ({
            treinoProgramadoId: id,
            professorId,
            papel: "COLABORADOR",
          })),
          skipDuplicates: true,
        });
      }

      const sessaoTreinoIdFinal =
        sessaoTreino !== undefined || sessaoTreinoId !== undefined
          ? await resolverSessaoTreinoId(sessaoTreino, sessaoTreinoId)
          : undefined;

      await tx.treinoProgramado.update({
        where: { id },
        data: {
          ...(nome !== undefined ? { nome } : {}),
          ...(codigo !== undefined ? { codigo } : {}),
          ...(descricao !== undefined ? { descricao } : {}),
          ...(nivel !== undefined ? { nivel } : {}),
          ...(categoriasNorm !== undefined
            ? { categoria: categoriasNorm }
            : {}),
          ...(tipoTreinoNorm !== undefined
            ? { tipoTreino: tipoTreinoNorm }
            : {}),
          ...(dataAgendada !== undefined
            ? {
                dataAgendada: dataAgendada
                  ? (() => {
                      const d = parseDateInput(dataAgendada);
                      if (!d) throw new Error("dataAgendada inválida");
                      return d;
                    })()
                  : null,
              }
            : {}),
          ...(objetivo !== undefined ? { objetivo } : {}),
          ...(sessaoTreinoIdFinal !== undefined
            ? { sessaoTreinoId: sessaoTreinoIdFinal }
            : {}),
          ...(duracao !== undefined
            ? { duracao: duracao != null ? Number(duracao) : null }
            : {}),
          ...(dicas !== undefined
            ? { dicas: Array.isArray(dicas) ? dicas : [] }
            : {}),
          ...(imagemUrl !== undefined ? { imagemUrl } : {}),
          ...(metas !== undefined ? { metas } : {}),
          ...(pontuacao !== undefined
            ? { pontuacao: pontuacao != null ? Number(pontuacao) : null }
            : {}),
          ...(expiraEm !== undefined
            ? {
                expiraEm: expiraEm
                  ? (() => {
                      const d = parseDateInput(expiraEm);
                      if (!d) throw new Error("expiraEm inválida");
                      return d;
                    })()
                  : null,
              }
            : {}),
          ...(naoExpira !== undefined ? { naoExpira: Boolean(naoExpira) } : {}),
          ...donoUpdate,
        },
      });

      const metodologiaIdsRaw = (body as any)?.metodologiaIds;
      const metodologiaIds: string[] = Array.isArray(metodologiaIdsRaw)
        ? metodologiaIdsRaw.map((x: any) => String(x).trim()).filter(Boolean)
        : [];

      if (Array.isArray(metodologiaIdsRaw)) {
        const userId = getUserId(req);
        if (!userId) throw new Error("Não autenticado.");

        if (metodologiaIds.length) {
          const metas = await (tx as any).metodologia.findMany({
            where: { id: { in: metodologiaIds }, criadorUsuarioId: userId },
            select: { id: true },
          });

          if (metas.length !== metodologiaIds.length) {
            throw new Error(
              "Você só pode vincular às metodologias que você criou.",
            );
          }
        }

        await (tx as any).metodologiaTreino.deleteMany({
          where: {
            treinoProgramadoId: id,
            ...(metodologiaIds.length
              ? { metodologiaId: { notIn: metodologiaIds } }
              : {}),
          },
        });

        if (metodologiaIds.length) {
          await (tx as any).metodologiaTreino.createMany({
            data: metodologiaIds.map((metodologiaId) => ({
              metodologiaId,
              treinoProgramadoId: id,
            })),
            skipDuplicates: true,
          });
        }
      }

      if (exsBanco.length) {
        const novosOficiais = exsBanco
          .map((e) => e?.exercicioId ?? e?.id)
          .filter(Boolean) as string[];
        const apenasNovos = novosOficiais.filter(
          (exId) => !antigosSet.has(exId),
        );

        if (apenasNovos.length) {
          const professorIdForStats =
            typeof tipoUsuario === "string" &&
            String(tipoUsuario).toLowerCase() === "professor"
              ? String(tipoUsuarioId)
              : undefined;

          await Promise.all(
            apenasNovos.map((exercicioId: string) =>
              onExercicioIncluidoNoTreino({
                treinoId: id,
                exercicioId,
                professorId: professorIdForStats,
              }),
            ),
          );
        }
      }
      const keepTempIds = new Set<string>();
      const novosOficiais: string[] = [];
      const exerciciosBody: any[] = Array.isArray((body as any)?.exercicios)
        ? (body as any).exercicios
        : Array.isArray(exercicios)
          ? exercicios
          : [];

      await tx.treinoProgramadoExercicio.deleteMany({
        where: { treinoProgramadoId: id },
      });

      for (let i = 0; i < exerciciosBody.length; i++) {
        const ex = exerciciosBody[i] ?? {};
        const repeticoes = String(
          ex?.repeticoes ?? ex?.repeticao ?? ex?.reps ?? "",
        );
        const ordem = Number.isFinite(Number(ex?.ordem))
          ? Number(ex.ordem)
          : i + 1;
        const exercicioId = ex?.exercicioId ?? ex?.id ?? null;
        if (exercicioId) {
          const exId = String(exercicioId);
          const repeticoesFinal = String(
            ex?.repeticoes ?? ex?.repeticao ?? ex?.reps ?? "",
          ).trim();
          const seriesFinal =
            Number.isFinite(Number(ex.series)) && Number(ex.series) > 0
              ? Number(ex.series)
              : null;
          const duracaoFinal =
            ex.duracao != null && String(ex.duracao).trim() !== ""
              ? String(ex.duracao).trim()
              : null;
          const descansoFinal =
            ex.descanso != null && String(ex.descanso).trim() !== ""
              ? String(ex.descanso).trim()
              : null;

          const descricaoSalvar =
            typeof ex?.descricao === "string" && ex.descricao.trim()
              ? ex.descricao.trim()
              : typeof ex?.observacao === "string" && ex.observacao.trim()
                ? ex.observacao.trim()
                : typeof ex?.descricaoExecucao === "string" &&
                    ex.descricaoExecucao.trim()
                  ? ex.descricaoExecucao.trim()
                  : null;

          await tx.treinoProgramadoExercicio.create({
            data: {
              treinoProgramadoId: id,
              exercicioId: exId,
              repeticoes: repeticoesFinal,
              ordem,
              series: seriesFinal,
              duracao: duracaoFinal,
              descanso: descansoFinal,
              descricaoExecucao: descricaoSalvar,
            },
          });

          await tx.exercicio.update({
            where: { id: exId },
            data: {
              repeticoes: repeticoesFinal || null,
              series: seriesFinal,
              duracao: duracaoFinal,
              descanso: descansoFinal,
              objetivo: descricaoSalvar,
            },
          });

          novosOficiais.push(exId);
          continue;
        }

        const exercicioPersonalizadoId = ex?.exercicioPersonalizadoId ?? null;
        if (exercicioPersonalizadoId) {
          const persId = String(exercicioPersonalizadoId);

          const descricaoSalvar =
            typeof ex?.descricao === "string" && ex.descricao.trim()
              ? ex.descricao.trim()
              : typeof ex?.observacao === "string" && ex.observacao.trim()
                ? ex.observacao.trim()
                : typeof ex?.descricaoExecucao === "string" &&
                    ex.descricaoExecucao.trim()
                  ? ex.descricaoExecucao.trim()
                  : null;

          const pers = await tx.exercicioPersonalizado.findUnique({
            where: { id: persId },
            select: {
              id: true,
              videoDemonstrativoUrl: true,
              videoPosterUrl: true,
            },
          });

          if (!pers) {
            throw new Error(`ExercicioPersonalizadoId inválido no índice ${i}`);
          }

          const novoVideo =
            (ex?.videoDemonstrativoUrl ?? ex?.videoUrl ?? null)
              ? String(ex?.videoDemonstrativoUrl ?? ex?.videoUrl)
              : null;

          const novoPoster = ex?.videoPosterUrl
            ? String(ex.videoPosterUrl)
            : null;

          const repeticoesFinal = String(
            ex?.repeticoes ?? ex?.repeticao ?? ex?.reps ?? "",
          ).trim();

          const seriesFinal =
            Number.isFinite(Number(ex?.series)) && Number(ex.series) > 0
              ? Number(ex.series)
              : null;

          const duracaoFinal =
            ex?.duracao != null && String(ex.duracao).trim() !== ""
              ? String(ex.duracao).trim()
              : null;

          const descansoFinal =
            ex?.descanso != null && String(ex.descanso).trim() !== ""
              ? String(ex.descanso).trim()
              : null;

          await tx.exercicioPersonalizado.update({
            where: { id: persId },
            data: {
              descricao: descricaoSalvar,
              repeticoes: repeticoesFinal || null,
              series: seriesFinal,
              duracao: duracaoFinal,
              descanso: descansoFinal,
              ...((!pers.videoDemonstrativoUrl ||
                pers.videoDemonstrativoUrl === "") &&
              novoVideo
                ? { videoDemonstrativoUrl: novoVideo }
                : {}),
              ...((!pers.videoPosterUrl || pers.videoPosterUrl === "") &&
              novoPoster
                ? { videoPosterUrl: novoPoster }
                : {}),
            },
          });

          await tx.treinoProgramadoExercicio.create({
            data: {
              treinoProgramadoId: id,
              exercicioPersonalizadoId: persId,
              repeticoes: repeticoesFinal,
              ordem,
              series: seriesFinal,
              duracao: duracaoFinal,
              descanso: descansoFinal,
              descricaoExecucao: descricaoSalvar,
            },
          });

          continue;
        }

        const exercicioTemporarioId =
          ex?.exercicioTemporarioId ?? ex?.tempId ?? null;
        if (exercicioTemporarioId) {
          const tempId = String(exercicioTemporarioId);
          const descricaoSalvar =
            typeof ex?.descricao === "string" && ex.descricao.trim()
              ? ex.descricao.trim()
              : typeof ex?.observacao === "string" && ex.observacao.trim()
                ? ex.observacao.trim()
                : typeof ex?.descricaoExecucao === "string" &&
                    ex.descricaoExecucao.trim()
                  ? ex.descricaoExecucao.trim()
                  : null;

          const exists = await tx.exercicioTemporario.findFirst({
            where: { id: tempId, treinoProgramadoId: id },
            select: { id: true },
          });

          if (!exists) {
            throw new Error(
              `ExercicioTemporarioId inválido (não pertence ao treino) no índice ${i}`,
            );
          }

          await tx.exercicioTemporario.update({
            where: { id: tempId },
            data: { descricao: descricaoSalvar },
          });

          await tx.treinoProgramadoExercicio.create({
            data: {
              treinoProgramadoId: id,
              exercicioTemporarioId: tempId,
              repeticoes,
              ordem,
              series:
                Number.isFinite(Number(ex.series)) && Number(ex.series) > 0
                  ? Number(ex.series)
                  : null,
              duracao:
                ex.duracao != null && String(ex.duracao).trim() !== ""
                  ? String(ex.duracao).trim()
                  : null,
              descanso:
                ex.descanso != null && String(ex.descanso).trim() !== ""
                  ? String(ex.descanso).trim()
                  : null,
              descricaoExecucao: descricaoSalvar,
            },
          });

          keepTempIds.add(tempId);
          continue;
        }

        const tempObj =
          ex?.exercicioTemporario ??
          ex?.temporario ??
          ex?.exercicio_temporario ??
          null;

        if (tempObj) {
          const nomeTemp = String(
            tempObj?.nome ?? tempObj?.titulo ?? "",
          ).trim();
          if (!nomeTemp)
            throw new Error(`Exercício temporário sem nome no índice ${i}`);

          const videoHerdado = await herdarVideoParaTemporarioTx(
            tx as any,
            nomeTemp,
          );

          let temp = await tx.exercicioTemporario.findFirst({
            where: {
              treinoProgramadoId: id,
              nome: { equals: nomeTemp, mode: "insensitive" },
            },
            select: {
              id: true,
              videoDemonstrativoUrl: true,
              videoPosterUrl: true,
            },
          });

          const descricaoSalvar =
            typeof ex?.descricao === "string" && ex.descricao.trim()
              ? ex.descricao.trim()
              : typeof ex?.observacao === "string" && ex.observacao.trim()
                ? ex.observacao.trim()
                : typeof ex?.descricaoExecucao === "string" &&
                    ex.descricaoExecucao.trim()
                  ? ex.descricaoExecucao.trim()
                  : null;

          if (!temp) {
            temp = await tx.exercicioTemporario.create({
              data: {
                treinoProgramadoId: id,
                codigo: null,
                nome: nomeTemp,
                descricao: descricaoSalvar,
                nivel: nivel !== undefined ? nivel : "Base",
                categorias: categoriasNorm ?? [],
                videoDemonstrativoUrl:
                  tempObj?.videoDemonstrativoUrl ??
                  tempObj?.videoUrl ??
                  videoHerdado ??
                  null,
                videoPosterUrl:
                  tempObj?.videoPosterUrl ?? ex?.videoPosterUrl ?? null,
              },
              select: {
                id: true,
                videoDemonstrativoUrl: true,
                videoPosterUrl: true,
              },
            });
          } else {
            if (
              (!temp.videoDemonstrativoUrl ||
                temp.videoDemonstrativoUrl === "") &&
              videoHerdado
            ) {
              await tx.exercicioTemporario.update({
                where: { id: temp.id },
                data: { videoDemonstrativoUrl: videoHerdado },
              });
            }

            if (descricaoSalvar) {
              await tx.exercicioTemporario.update({
                where: { id: temp.id },
                data: { descricao: descricaoSalvar },
              });
            }
          }

          const posterNovo =
            tempObj?.videoPosterUrl ?? ex?.videoPosterUrl ?? null;

          if (
            (!temp.videoPosterUrl || temp.videoPosterUrl === "") &&
            posterNovo
          ) {
            await tx.exercicioTemporario.update({
              where: { id: temp.id },
              data: { videoPosterUrl: String(posterNovo) },
            });
          }

          await tx.treinoProgramadoExercicio.create({
            data: {
              treinoProgramadoId: id,
              exercicioTemporarioId: temp.id,
              repeticoes,
              ordem,
              series:
                Number.isFinite(Number(ex.series)) && Number(ex.series) > 0
                  ? Number(ex.series)
                  : null,
              duracao:
                ex.duracao != null && String(ex.duracao).trim() !== ""
                  ? String(ex.duracao).trim()
                  : null,
              descanso:
                ex.descanso != null && String(ex.descanso).trim() !== ""
                  ? String(ex.descanso).trim()
                  : null,
              descricaoExecucao: descricaoSalvar,
            },
          });

          keepTempIds.add(temp.id);
          continue;
        }

        throw new Error(
          `Exercício inválido no índice ${i} (sem exercicioId e sem temporário)`,
        );
      }

      if (keepTempIds.size) {
        await tx.exercicioTemporario.deleteMany({
          where: {
            treinoProgramadoId: id,
            id: { notIn: Array.from(keepTempIds) },
          },
        });
      }
    });

    const novosOficiais = exsBanco
      .map((e) => e.exercicioId)
      .filter(Boolean) as string[];
    const novosIds = novosOficiais.map((s) => String(s).trim()).filter(Boolean);
    const exercicioIds = Array.from(
      new Set([...Array.from(antigosSet), ...novosIds]),
    ).filter(Boolean);

    if (exercicioIds.length) {
      await recalcularEstatisticaExercicios(exercicioIds);
    }

    const updated = await prisma.treinoProgramado.findUnique({
      where: { id },
      include: {
        exercicios: {
          include: {
            exercicio: true,
            exercicioPersonalizado: true,
            exercicioTemporario: true,
          },
        },
        professores: {
          include: { professor: { select: { id: true, nome: true } } },
        },
        Professor: { select: { id: true, nome: true } },
        clube: { select: { id: true, nome: true } },
        escolinha: { select: { id: true, nome: true } },
      },
    });
    return res.json(updated);
  } catch (err) {
    console.error("Erro em atualizarTreinoProgramado:", err);
    return res.status(500).json({ message: "Erro ao atualizar treino" });
  }
}

export const deletarTreinoProgramado = async (req: any, res: any) => {
  try {
    const { id } = req.params;
    const usuarioId = req.userId;

    if (!usuarioId)
      return res.status(401).json({ message: "Não autenticado." });

    const treino = await prisma.treinoProgramado.findUnique({
      where: { id },
      select: {
        id: true,
        professorId: true,
        clubeId: true,
        escolinhaId: true,
        professores: { select: { professorId: true } },
      },
    });

    if (!treino)
      return res.status(404).json({ message: "Treino não encontrado." });

    const resolved = await resolveEntidade(usuarioId);
    if (!resolved) {
      return res
        .status(403)
        .json({ message: "Sem permissão para excluir este treino." });
    }

    let permitido = false;

    if (resolved.tipo === "professor") {
      permitido =
        treino.professorId === resolved.id ||
        treino.professores.some((p) => p.professorId === resolved.id);

      if (!permitido && treino.escolinhaId) {
        const escolinhaDoProfessor = await getEscolinhaIdDoProfessor(
          resolved.id,
        );
        if (
          escolinhaDoProfessor &&
          treino.escolinhaId === escolinhaDoProfessor
        ) {
          permitido = true;
        }
      }

      if (!permitido && treino.clubeId) {
        const clubeDoProfessor = await getClubeIdDoProfessor(resolved.id);
        if (clubeDoProfessor && treino.clubeId === clubeDoProfessor) {
          permitido = true;
        }
      }
    } else if (resolved.tipo === "clube") {
      permitido = treino.clubeId === resolved.id;

      if (!permitido) {
        const profIds = await getProfessorIdsDoClube(resolved.id);
        if (profIds.length) {
          permitido =
            (treino.professorId
              ? profIds.includes(treino.professorId)
              : false) ||
            treino.professores.some((p) => profIds.includes(p.professorId));
        }
      }
    } else if (resolved.tipo === "escolinha") {
      permitido = treino.escolinhaId === resolved.id;

      if (!permitido) {
        const profIds = await getProfessorIdsDaEscolinha(resolved.id);
        if (profIds.length) {
          permitido =
            (treino.professorId
              ? profIds.includes(treino.professorId)
              : false) ||
            treino.professores.some((p) => profIds.includes(p.professorId));
        }
      }
    }

    if (!permitido) {
      return res
        .status(403)
        .json({ message: "Sem permissão para excluir este treino." });
    }

    await prisma.$transaction(async (tx) => {
      const now = new Date();
      const futuros = await tx.treinoAgendado.findMany({
        where: {
          treinoProgramadoId: id,
          dataTreino: { gte: now },
        },
        select: { id: true },
      });

      const futurosIds = futuros.map((a) => a.id);

      if (futurosIds.length) {
        await tx.submissaoTreino.deleteMany({
          where: { treinoAgendadoId: { in: futurosIds } },
        });

        await tx.treinoAgendado.deleteMany({
          where: { id: { in: futurosIds } },
        });
      }

      await tx.atividadeRecente.deleteMany({
        where: { id: id },
      });

      await tx.treinoProgramadoExercicio.deleteMany({
        where: { treinoProgramadoId: id },
      });

      await tx.exercicioTemporario.deleteMany({
        where: { treinoProgramadoId: id },
      });

      await tx.treinoProgramado.delete({ where: { id } });
    });

    return res.json({
      ok: true,
      message:
        "Treino excluído. Agendamentos futuros e submissões relacionadas foram removidos.",
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao excluir treino.");
  }
};

export async function validarSubmissaoTreino(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;
    const { aprovado, pontos } = req.body as {
      aprovado: boolean;
      pontos?: number;
    };

    const sub = await prisma.submissaoTreino.findUnique({
      where: { id },
      include: {
        atleta: true,
        treinoAgendado: {
          include: {
            treinoProgramado: {
              select: {
                id: true,
                pontuacao: true,
                nome: true,
                tipoTreino: true,
                duracao: true,
                professorId: true,
                clubeId: true,
                escolinhaId: true,
                professores: { select: { professorId: true } },
              },
            },
          },
        },
      },
    });

    if (!sub)
      return res.status(404).json({ message: "Submissão não encontrada" });

    const wasApprovedBefore = sub.aprovado === true;

    const escopo =
      await resolverEscopoTreino(
        req
      );

    if (
      !escopo ||
      ![
        "professor",
        "clube",
        "escolinha",
        "admin",
      ].includes(
        String(
          escopo.tipo
        )
      )
    ) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_MISMATCH",

        message:
          "O contexto ativo não pode validar esta submissão.",
      });
    }

    let vinculo:
      { id: string } |
      null =
      null;

    if (
      !escopo.isAdmin
    ) {
      const whereVinculo:
        Prisma.RelacaoTreinamentoWhereInput =
        escopo.tipo ===
          "professor" &&
        escopo.professorId
          ? {
              atletaId:
                sub.atletaId,

              professorId:
                escopo.professorId,
            }
          : escopo.tipo ===
              "clube" &&
            escopo.clubeId
            ? {
                atletaId:
                  sub.atletaId,

                clubeId:
                  escopo.clubeId,
              }
            : {
                atletaId:
                  sub.atletaId,

                escolinhaId:
                  escopo.escolinhaId!,
              };

      vinculo =
        await prisma
          .relacaoTreinamento
          .findFirst({
            where:
              whereVinculo,

            select: {
              id:
                true,
            },
          });
    }

    const tp = sub.treinoAgendado?.treinoProgramado;

    if (aprovado === true && !wasApprovedBefore && tp?.id) {
      try {
        await recomputeFeitosTreino(String(tp.id));
      } catch (e) {
        console.warn(
          "recomputeFeitosTreino falhou em validarSubmissaoTreino:",
          e,
        );
      }
    }

    const donoTreino =
      escopo.isAdmin ||
      Boolean(
        tp &&
        (
          (
            escopo.tipo ===
              "professor" &&
            escopo.professorId &&
            (
              tp.professorId ===
                escopo.professorId ||
              tp.professores
                ?.some(
                  (p) =>
                    p.professorId ===
                    escopo.professorId
                )
            )
          ) ||
          (
            escopo.tipo ===
              "clube" &&
            escopo.clubeId &&
            tp.clubeId ===
              escopo.clubeId
          ) ||
          (
            escopo.tipo ===
              "escolinha" &&
            escopo.escolinhaId &&
            tp.escolinhaId ===
              escopo.escolinhaId
          )
        )
      );

    if (!vinculo && !donoTreino) {
      return res.status(403).json({
        message: "Você não possui vínculo/direito para validar esta submissão.",
      });
    }

    const checklist = (req.body?.checklist ?? null) as {
      templateId: string;
      answers: { itemId: string; value: any; comment?: string }[];
    } | null;

    let pontosDoChecklist: number | null = null;

    if (checklist?.templateId && Array.isArray(checklist.answers)) {
      const existing = await prisma.submissionChecklist.findFirst({
        where: { submissaoTreinoId: sub.id },
      });
      const chk = existing
        ? await prisma.submissionChecklist.update({
            where: { id: existing.id },
            data: { templateId: checklist.templateId },
          })
        : await prisma.submissionChecklist.create({
            data: {
              templateId: checklist.templateId,
              context: "SUBMISSAO_TREINO",
              submissaoTreinoId: sub.id,
            },
          });

      await prisma.checklistAnswer.deleteMany({
        where: { checklistId: chk.id },
      });
      await prisma.checklistAnswer.createMany({
        data: checklist.answers.map((a) => ({
          checklistId: chk.id,
          itemId: a.itemId,
          value: a.value,
          comment: a.comment,
        })),
      });

      const tpl = await prisma.checklistTemplate.findUnique({
        where: { id: checklist.templateId },
        include: { items: true },
      });
      if (tpl) {
        pontosDoChecklist = 0;
        for (const it of tpl.items) {
          const ans =
            checklist.answers.find((a) => a.itemId === it.id)?.value || {};
          if (it.type === "BOOLEAN") {
            if (ans?.bool === true) pontosDoChecklist += it.weight;
          } else if (it.type === "SCORE") {
            const n = Number(ans?.score ?? 0);
            if (Number.isFinite(n))
              pontosDoChecklist += Math.max(0, n) * it.weight;
          } else if (it.type === "SELECT") {
            const v = String(ans?.select || "").toLowerCase();
            if (["aprovada", "aprovado", "ok"].includes(v))
              pontosDoChecklist += it.weight;
          }
        }
      }
    }

    const treinoIdForKey =
      (sub as any).treinoAgendadoId || sub.treinoAgendado?.id || null;
    const usuarioIdDoAtleta = sub.atleta?.usuarioId || null;

    if (treinoIdForKey && usuarioIdDoAtleta) {
      await prisma.treinoUsuario.upsert({
        where: {
          treinoId_usuarioId: {
            treinoId: treinoIdForKey,
            usuarioId: usuarioIdDoAtleta,
          },
        },
        update: { status: TreinoStatus.COMPLETED, completedAt: new Date() },
        create: {
          treinoId: treinoIdForKey,
          usuarioId: usuarioIdDoAtleta,
          status: TreinoStatus.COMPLETED,
          startedAt: new Date(),
          completedAt: new Date(),
        },
      });
    }

    const pontosBase =
      sub.pontuacaoSnapshot ??
      sub.treinoAgendado?.treinoProgramado?.pontuacao ??
      0;
    const pontosFinais = aprovado
      ? Number.isFinite(Number(pontos))
        ? Number(pontos)
        : (pontosDoChecklist ?? pontosBase ?? 0)
      : 0;

    const atualizado = await prisma.submissaoTreino.update({
      where: { id: sub.id },
      data: {
        aprovado,
        pontosCreditados: pontosFinais || null,
        pontuacaoSnapshot: pontosFinais || null,
        treinoTituloSnapshot:
          sub.treinoAgendado?.treinoProgramado?.nome ??
          sub.treinoAgendado?.titulo ??
          undefined,
        tipoTreinoSnapshot:
          sub.treinoAgendado?.treinoProgramado?.tipoTreino ?? undefined,
        duracaoMinutos:
          sub.treinoAgendado?.treinoProgramado?.duracao ?? undefined,
        usuarioId:
          usuarioIdDoAtleta ??
          undefined,
      },
    });

    try {
      const usuarioIdAtleta = sub.atleta?.usuarioId || null;
      const treinoTitulo =
        sub.treinoAgendado?.treinoProgramado?.nome ||
        sub.treinoAgendado?.titulo ||
        "treino";

      if (usuarioIdAtleta) {
        await criarNotificacaoEEnviarPush({
          usuarioId: usuarioIdAtleta,
          actorId: req.userId || null,
          tipo: NotificacaoTipo.TREINO,
          titulo: aprovado ? "Treino aprovado" : "Treino reprovado",
          mensagem: aprovado
            ? `Seu treino "${treinoTitulo}" foi aprovado.`
            : `Seu treino "${treinoTitulo}" foi reprovado.`,
          link: treinoIdForKey
            ? `/treinos/unico?agendadoId=${encodeURIComponent(
                String(treinoIdForKey),
              )}`
            : "/treinos",
        });
      }
    } catch (e) {
      console.warn("[validarSubmissaoTreino] falha ao criar push:", e);
    }

    try {
      await recomputePontuacaoAtleta(sub.atletaId);
    } catch (e) {
      console.warn(
        "recomputePontuacaoAtleta falhou (não é crítico para a aprovação):",
        e,
      );
    }

    await audit(req, {
      acao: "VALIDAR_SUBMISSAO_TREINO",
      entidade: "SubmissaoTreino",
      entidadeId: atualizado.id,
      descricao: aprovado ? "Submissão aprovada" : "Submissão reprovada",
      meta: {
        atletaId: sub.atletaId,
        treinoAgendadoId: sub.treinoAgendadoId,
        treinoProgramadoId: tp?.id ?? null,
        aprovado,
        pontosBase,
        pontosChecklist: pontosDoChecklist,
        pontosInformados: Number.isFinite(Number(pontos))
          ? Number(pontos)
          : null,
        pontosFinais,
        validadorEntidade: {
          tipo:
            escopo.tipo,

          professorId:
            escopo.professorId,

          clubeId:
            escopo.clubeId,

          escolinhaId:
            escopo.escolinhaId,

          isAdmin:
            escopo.isAdmin,
        },
      },
    });

    return res.json({
      ok: true,
      aprovado,
      pontosFinais,
      submissao: atualizado,
    });
  } catch (e) {
    console.error("validarSubmissaoTreino", e);
    return res.status(500).json({ message: "Erro ao validar submissão" });
  }
}

export async function listarMinhasSubmissoesTreino(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (
      !atletaOperacao
    ) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para consultar as submissões deste atleta.",
        });
    }

    const atletaId =
      atletaOperacao
        .atletaId;

    const subs =
      await prisma
        .submissaoTreino
        .findMany({
          where: {
            atletaId,
          },

          include: {
            treinoAgendado: {
              select: {
                id: true,

                treinoProgramadoId:
                  true,
              },
            },
          },

          orderBy: {
            criadoEm:
              "desc",
          },
        });

    const payload =
      subs.map(
        (s) => ({
          id:
            s.id,

          aprovado:
            s.aprovado,

          treinoAgendadoId:
            s.treinoAgendadoId,

          treinoProgramadoId:
            s.treinoAgendado
              ?.treinoProgramadoId ??
            null,
        })
      );

    return res.json(
      payload
    );
  } catch (error) {
    console.error(
      "Erro em listarMinhasSubmissoesTreino:",
      error
    );

    return res
      .status(500)
      .json({
        message:
          "Erro ao buscar submissões do atleta",
      });
  }
}

export async function statusDesafiosSemanais(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          error:
            "Você não possui permissão para consultar os desafios deste atleta.",
        });
    }

    const atletaId =
      atletaOperacao
        .atletaId;

    const startOfIsoWeek = (d: Date): Date => {
      const x = new Date(d);
      x.setHours(0, 0, 0, 0);
      const day = (x.getDay() + 6) % 7;
      x.setDate(x.getDate() - day);
      return x;
    };

    const w0 = startOfIsoWeek(new Date());
    const windows: { start: Date; end: Date; index: number }[] = Array.from(
      { length: 4 },
      (_, i) => {
        const start = new Date(w0);
        start.setDate(start.getDate() - i * 7);
        const end = new Date(start);
        end.setDate(end.getDate() + 3);
        return { start, end, index: i + 1 };
      },
    );

    const since = windows[3].start;

    const subs = await prisma.submissaoDesafio.findMany({
      where: {
        atletaId,
        createdAt: { gte: since },
      },
      select: { aprovado: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });

    const weeks = windows.map((w) => {
      const inRange = subs.filter(
        (s: { aprovado: boolean | null; createdAt: Date }) =>
          s.createdAt >= w.start && s.createdAt < w.end,
      );
      const approved = inRange.filter(
        (s: { aprovado: boolean | null }) => s.aprovado === true,
      ).length;
      const rejected = inRange.filter(
        (s: { aprovado: boolean | null }) => s.aprovado === false,
      ).length;

      let status: "success" | "fail" | "none" = "none";
      if (approved > 0) status = "success";
      else if (inRange.length > 0) status = "fail";

      return {
        index: w.index,
        start: w.start.toISOString(),
        end: w.end.toISOString(),
        status,
        count: { total: inRange.length, approved, rejected },
      };
    });

    return res.json({ weeks });
  } catch (e) {
    console.error("statusDesafiosSemanais error:", e);
    return res.status(500).json({ error: "Erro ao montar checker semanal" });
  }
}

export async function listarAgendados(req: Request, res: Response) {
  try {
    const atletaId = String(req.query.atletaId);
    const apenasFuturos = String(req.query.apenasFuturos || "1") === "1";

    if (!atletaId)
      return res.status(400).json({ message: "atletaId obrigatório" });

    const where: any = { atletaId };
    if (apenasFuturos) where.dataTreino = { gte: startOfDay(new Date()) };

    const itens = await prisma.treinoAgendado.findMany({
      where,
      orderBy: { dataTreino: "asc" },
      include: { treinoProgramado: true },
    });

    res.json(itens);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Erro ao listar agendados", err });
  }
}

export async function getTreinoStatus(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const treinoId =
      String(
        req.params
          .treinoId ??
        ""
      ).trim();

    if (!treinoId) {
      return res
        .status(400)
        .json({
          message:
            "treinoId é obrigatório.",
        });
    }

    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (
      !atletaOperacao
    ) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para consultar este treino.",
        });
    }

    const agendado =
      await prisma
        .treinoAgendado
        .findUnique({
          where: {
            id:
              treinoId,
          },

          select: {
            atletaId:
              true,
          },
        });

    if (
      agendado?.atletaId &&
      agendado.atletaId !==
        atletaOperacao
          .atletaId
    ) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Este treino não pertence ao atleta selecionado.",
        });
    }

    const tu =
      await prisma
        .treinoUsuario
        .findUnique({
          where: {
            treinoId_usuarioId:
              {
                treinoId,

                usuarioId:
                  atletaOperacao
                    .atletaUsuarioId,
              },
          },

          select: {
            status: true,
            startedAt: true,
            completedAt: true,
          },
        });

    return res.json(
      tu ?? {
        status:
          "PENDING",

        startedAt:
          null,

        completedAt:
          null,
      }
    );
  } catch (error) {
    console.error(
      "getTreinoStatus",
      error
    );

    return res
      .status(500)
      .json({
        message:
          "Erro ao consultar status do treino.",
      });
  }
}

export async function agendarRotinaMensal(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    let user: any = getUserFromReq(req);

    if (!user) {
      const authHeader =
        (req.headers.authorization as string | undefined) ||
        (req.headers.Authorization as string | undefined);

      if (authHeader) {
        const token = authHeader.startsWith("Bearer ")
          ? authHeader.slice(7)
          : authHeader;

        try {
          user = jwt.verify(token, JWT_SECRET) as any;
          (req as any).user = user;
          (req as any).userId = user.id;
        } catch {}
      }
    }

    if (!user) {
      return res.status(401).json({
        code: "UNAUTHENTICATED",
        message: "Usuário não autenticado.",
      });
    }

    const escopo =
      await resolverEscopoTreino(
        req
      );

    if (
      !escopo ||
      ![
        "professor",
        "clube",
        "escolinha",
        "admin",
      ].includes(
        String(
          escopo.tipo
        )
      )
    ) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_MISMATCH",

        message:
          "O contexto ativo não pode agendar rotina mensal.",
      });
    }

    const podeCriarTreino =
      await canPermission(
        escopo.usuarioId,
        "CRIAR_TREINO"
      );

    if (
      !escopo.isAdmin &&
      !podeCriarTreino
    ) {
      return res.status(403).json({
        code:
          "PERMISSION_DENIED",

        message:
          "O contexto ativo não possui permissão para agendar treinos.",
      });
    }

    const {
      treinoProgramadoId,
      datas = [],
      atletaIds = [],
      elencosIds = [],
      turmaIds = [],
      incluirObservados = false,
    } = req.body as {
      treinoProgramadoId: string;
      datas: string[];
      atletaIds?: string[];
      elencosIds?: string[];
      turmaIds?: string[];
      incluirObservados?: boolean;
    };

    if (!treinoProgramadoId || !Array.isArray(datas) || datas.length === 0) {
      return res
        .status(400)
        .json({ message: "Informe treinoProgramadoId e ao menos uma data." });
    }

    const tp = await prisma.treinoProgramado.findUnique({
      where: { id: String(treinoProgramadoId) },
    });
    if (!tp) {
      return res
        .status(404)
        .json({ message: "Treino programado não encontrado." });
    }

    if (
      !escopo.isAdmin
    ) {
      const treinoPermitido =
        (
          escopo.tipo ===
            "professor" &&
          escopo.professorId &&
          tp.professorId ===
            escopo.professorId
        ) ||
        (
          escopo.tipo ===
            "clube" &&
          escopo.clubeId &&
          tp.clubeId ===
            escopo.clubeId
        ) ||
        (
          escopo.tipo ===
            "escolinha" &&
          escopo.escolinhaId &&
          tp.escolinhaId ===
            escopo.escolinhaId
        );

      if (!treinoPermitido) {
        return res.status(403).json({
          code:
            "ACTIVE_CONTEXT_MISMATCH",

          message:
            "Este treino não pertence ao contexto ativo.",
        });
      }
    }

    const turmaIdsClean = Array.isArray(turmaIds)
      ? turmaIds
          .map(String)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const atletasFromTurmas = turmaIdsClean.length
      ? await (async () => {

         const turmaOwnerOr:
            Prisma.TurmaWhereInput[] =
            [];

          if (
            escopo.tipo ===
              "professor" &&
            escopo.professorId
          ) {
            turmaOwnerOr.push({
              professores: {
                some: {
                  professorId:
                    escopo.professorId,
                },
              },
            });
          }

          if (
            escopo.tipo ===
              "clube" &&
            escopo.clubeId
          ) {
            turmaOwnerOr.push({
              clubeId:
                escopo.clubeId,
            });
          }

          if (
            escopo.tipo ===
              "escolinha" &&
            escopo.escolinhaId
          ) {
            turmaOwnerOr.push({
              escolinhaId:
                escopo.escolinhaId,
            });
          }

          const turmasOk = await prisma.turma.findMany({
            where: {
              id: {
                in:
                  turmaIdsClean,
              },

              ...(
                escopo.isAdmin
                  ? {}
                  : {
                      OR:
                        turmaOwnerOr,
                    }
              ),
            },
            select: { id: true },
          });

          const turmasOkIds = new Set(turmasOk.map((t) => String(t.id)));
          const turmasValidas = turmaIdsClean.filter((id) =>
            turmasOkIds.has(String(id)),
          );

          if (!turmasValidas.length) {
            return [] as Array<{ atletaId: string; turmaId: string }>;
          }

          const membros = await prisma.turmaUsuario.findMany({
            where: { turmaId: { in: turmasValidas } },
            select: { turmaId: true, usuarioId: true },
          });

          const usuarioIds = Array.from(
            new Set(membros.map((m) => String(m.usuarioId)).filter(Boolean)),
          );

          if (!usuarioIds.length) {
            return [] as Array<{ atletaId: string; turmaId: string }>;
          }

          const atletas = await prisma.atleta.findMany({
            where: { usuarioId: { in: usuarioIds } },
            select: { id: true, usuarioId: true },
          });

          const atletaIdByUsuarioId = new Map(
            atletas.map((a) => [String(a.usuarioId), String(a.id)]),
          );

          const pares: Array<{ atletaId: string; turmaId: string }> = [];
          const seen = new Set<string>();

          for (const m of membros) {
            const atletaId = atletaIdByUsuarioId.get(String(m.usuarioId));
            const turmaId = String(m.turmaId || "").trim();

            if (!atletaId || !turmaId) continue;

            const key = `${atletaId}__${turmaId}`;
            if (seen.has(key)) continue;
            seen.add(key);

            pares.push({ atletaId, turmaId });
          }

          return pares;
        })()
      : [];

    const atletasDiretos = atletaIds.length
      ? await prisma.atleta.findMany({
          where: {
            OR: [{ id: { in: atletaIds } }, { usuarioId: { in: atletaIds } }],
          },
          select: { id: true },
        })
      : [];

    const atletasFromElencos = elencosIds.length
      ? await prisma.atletaElenco.findMany({
          where: { elencoId: { in: elencosIds } },
          select: { atletaId: true },
        })
      : [];

    let observados:
      { id: string }[] =
      [];

    if (
      incluirObservados &&
      !escopo.isAdmin
    ) {
      let whereObservado:
        Prisma.AtletaObservadoWhereInput |
        null =
        null;

      if (
        escopo.tipo ===
          "professor" &&
        escopo.professorId
      ) {
        whereObservado = {
          professorId:
            escopo.professorId,
        };
      }

      if (
        escopo.tipo ===
          "clube" &&
        escopo.clubeId
      ) {
        whereObservado = {
          clubeId:
            escopo.clubeId,
        };
      }

      if (
        escopo.tipo ===
          "escolinha" &&
        escopo.escolinhaId
      ) {
        whereObservado = {
          escolinhaId:
            escopo.escolinhaId,
        };
      }

      if (whereObservado) {
        observados =
          await prisma
            .atletaObservado
            .findMany({
              where:
                whereObservado,

              select: {
                atletaId:
                  true,
              },
            })
            .then(
              (rows) =>
                rows.map(
                  (x) => ({
                    id:
                      x.atletaId,
                  })
                )
            );
      }
    }

    const atletaIdsDiretosFinal = Array.from(
      new Set(
        [
          ...atletasDiretos.map((a) => String(a.id)),
          ...atletasFromElencos.map((a) => String(a.atletaId)),
          ...observados.map((a) => String(a.id)),
        ].filter(Boolean),
      ),
    );

    const atletaIdsTurmasFinal = Array.from(
      new Set(atletasFromTurmas.map((a) => String(a.atletaId)).filter(Boolean)),
    );

    const atletaIdsFinal = Array.from(
      new Set([...atletaIdsDiretosFinal, ...atletaIdsTurmasFinal]),
    );

    if (atletaIdsFinal.length === 0) {
      return res
        .status(400)
        .json({ message: "Nenhum atleta resolvido para receber a rotina." });
    }

    let fairUseInfo: {
      exceeded: boolean;
      current: number;
      after: number;
      limit: number;
    } | null = null;

    if (
      escopo.tipo ===
        "escolinha" &&
      escopo.escolinhaId &&
      elencosIds.length
    ) {
      const agora = new Date();
      const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1);
      const fimMes = new Date(agora.getFullYear(), agora.getMonth() + 1, 1);

      const agMes = await prisma.treinoAgendado.count({
        where: {
          atletaId: { in: atletaIdsFinal },
          treinoProgramado: { escolinhaId: escopo.escolinhaId },
          dataTreino: { gte: inicioMes, lt: fimMes },
        },
      });

      const novos = datas.length * atletaIdsFinal.length;
      const totalDepois = agMes + novos;

      fairUseInfo = {
        exceeded: totalDepois > FAIR_USE_TURMA_MES,
        current: agMes,
        after: totalDepois,
        limit: FAIR_USE_TURMA_MES,
      };
    }

    if (fairUseInfo?.exceeded) {
      return res.status(429).json({
        message: "Limite mensal de agendamentos por turma excedido.",
        fairUse: fairUseInfo,
      });
    }

    const datasParsed = datas
      .map((s) => parseDateInput(s))
      .filter((d): d is Date => !!d && !Number.isNaN(d.getTime()));

    if (!datasParsed.length) {
      return res
        .status(400)
        .json({ message: "Nenhuma data válida em 'datas'." });
    }

    if (user?.plano !== "PRO") {
      const okUso = await requireUsage(
        req as any,
        res,
        "agendamento_rotina_mensal",
      );
      if (!okUso) return;
    }

    const criadoPorProfessorId =
      escopo.professorId ??
      null;

    const toCreate: Array<Prisma.TreinoAgendadoCreateManyInput> = [];

    for (const dt of datasParsed) {
      const dataExpiracao = new Date(dt.getTime() + 3 * 24 * 60 * 60 * 1000);

      for (const item of atletasFromTurmas) {
        toCreate.push({
          titulo: tp.nome ?? "Treino",
          atletaId: item.atletaId,
          treinoProgramadoId: tp.id,
          turmaId: item.turmaId,
          dataTreino: dt,
          dataOriginal: dt,
          dataExpiracao,
          status: TreinoAgendadoStatus.AGENDADO,
          criadoPorProfessorId,
        });
      }

      for (const atletaId of atletaIdsDiretosFinal) {
        toCreate.push({
          titulo: tp.nome ?? "Treino",
          atletaId,
          treinoProgramadoId: tp.id,
          turmaId: null,
          dataTreino: dt,
          dataOriginal: dt,
          dataExpiracao,
          status: TreinoAgendadoStatus.AGENDADO,
          criadoPorProfessorId,
        });
      }
    }

    const seenCreate = new Set<string>();

    const toCreateUnique = toCreate.filter((item) => {
      const key = [
        item.atletaId,
        item.treinoProgramadoId,
        item.turmaId ?? "sem-turma",
        item.dataTreino instanceof Date
          ? item.dataTreino.toISOString()
          : String(item.dataTreino),
      ].join("__");

      if (seenCreate.has(key)) return false;
      seenCreate.add(key);
      return true;
    });

    const created = await prisma.treinoAgendado.createMany({
      data: toCreateUnique,
      skipDuplicates: true,
    });

    await prisma.estatisticaTreino.upsert({
      where: { treinoId: tp.id },
      create: {
        treinoId: tp.id,
        realizacoes: 0,
        ultimoRealizadoEm: new Date(),
      },
      update: { ultimoRealizadoEm: new Date() },
    });

    await audit(req as any, {
      acao: "AGENDAR_ROTINA_MENSAL",
      entidade: "TreinoAgendado",
      entidadeId: tp.id,
      descricao: "Rotina mensal agendada",
      meta: {
        treinoProgramadoId: tp.id,
        totalSolicitado: toCreateUnique.length,
        totalCriado: created.count,
        datas: datasParsed.map((d) => d.toISOString().slice(0, 10)),
        atletasCount: atletaIdsFinal.length,
        incluirObservados: Boolean(incluirObservados),
        fairUse: fairUseInfo ?? null,
      },
    });

    return res.status(201).json({
      ok: true,
      treinoProgramadoId: tp.id,
      solicitado: toCreateUnique.length,
      criado: created.count,
      atletas: atletaIdsFinal.length,
      datas: datasParsed.map((d) => d.toISOString().slice(0, 10)),
      fairUse: fairUseInfo,
    });
  } catch (e) {
    console.error("agendarRotinaMensal", e);
    return res.status(500).json({ message: "Erro ao agendar rotina mensal." });
  }
}

export async function expirarTreinosVencidos(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const now = new Date();

    const vencidos = await prisma.treinoAgendado.findMany({
      where: { dataExpiracao: { lt: now } },
      select: {
        id: true,
        atleta: { select: { usuarioId: true } },
      },
    });

    let marcados = 0;

    for (const ag of vencidos) {
      const usuarioId = ag.atleta?.usuarioId;
      if (!usuarioId) continue;

      const tu = await prisma.treinoUsuario.findUnique({
        where: { treinoId_usuarioId: { treinoId: ag.id, usuarioId } },
        select: { status: true },
      });

      if (!tu || tu.status !== TreinoStatus.COMPLETED) {
        await prisma.treinoUsuario.upsert({
          where: { treinoId_usuarioId: { treinoId: ag.id, usuarioId } },
          update: { status: TreinoStatus.EXPIRED },
          create: { treinoId: ag.id, usuarioId, status: TreinoStatus.EXPIRED },
        });
        marcados++;
      }
    }

    return res.json({ ok: true, marcados });
  } catch (e) {
    console.error("expirarTreinosVencidos", e);
    return res
      .status(500)
      .json({ message: "Erro ao expirar treinos vencidos." });
  }
}

export async function consultarTempoTreinoAgendado(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { id } = req.params;

    const atletaOperacao = await resolverAtletaOperacao(req);

    if (!atletaOperacao) {
      return res.status(403).json({
        message: "Você não possui permissão para consultar este treino.",
      });
    }

    const treino = await prisma.treinoAgendado.findUnique({
      where: { id },
      select: {
        id: true,
        atletaId: true,
        startedAt: true,
        finishedAt: true,
        execucaoStatus: true,
        duracaoSegundos: true,
        tempoAtivoAcumuladoMs: true,
        tempoAtivoDesde: true,
      },
    });

    if (!treino) {
      return res.status(404).json({
        message: "Treino não encontrado.",
      });
    }

    if (treino.atletaId !== atletaOperacao.atletaId) {
      return res.status(403).json({
        message: "Este treino não pertence ao atleta selecionado.",
      });
    }

    const agora = new Date();

    const tempoAtivoMs = calcularTempoAtivoMs(
      {
        tempoAtivoAcumuladoMs: treino.tempoAtivoAcumuladoMs,
        tempoAtivoDesde: treino.tempoAtivoDesde,
      },
      agora
    );

    return res.json({
      treinoAgendadoId: treino.id,
      status: treino.execucaoStatus,
      startedAt: treino.startedAt,
      finishedAt: treino.finishedAt,
      pausado:
        treino.startedAt !== null &&
        treino.tempoAtivoDesde === null &&
        treino.finishedAt === null,
      tempoAtivoMs: Number(tempoAtivoMs),
      duracaoSegundos:
        treino.duracaoSegundos ??
        calcularDuracaoSegundos(
          {
            tempoAtivoAcumuladoMs: treino.tempoAtivoAcumuladoMs,
            tempoAtivoDesde: treino.tempoAtivoDesde,
          },
          agora
        ),
    });

  } catch (error) {
    console.error("consultarTempoTreinoAgendado", error);

    return res.status(500).json({
      message: "Não foi possível consultar o cronômetro.",
    });
  }
}

export async function pausarTreinoAgendado(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { id } = req.params;

    const atletaOperacao = await resolverAtletaOperacao(req);

    if (!atletaOperacao) {
      return res.status(403).json({
        message: "Você não possui permissão para pausar este treino.",
      });
    }

    const resultado = await executarComBloqueioAtleta({
      atletaId: atletaOperacao.atletaId,

      gravar: async (tx) => {
        const treino = await tx.treinoAgendado.findUnique({
          where: { id },
          select: {
            id: true,
            atletaId: true,
            startedAt: true,
            finishedAt: true,
            execucaoStatus: true,
            tempoAtivoAcumuladoMs: true,
            tempoAtivoDesde: true,
          },
        });

        if (!treino || treino.atletaId !== atletaOperacao.atletaId) {
          return { erro: "NOT_FOUND" as const };
        }

        if (
          treino.execucaoStatus !== TreinoStatus.IN_PROGRESS ||
          !treino.startedAt ||
          treino.finishedAt
        ) {
          return { erro: "INVALID_STATUS" as const };
        }

        if (!treino.tempoAtivoDesde) {
          return {
            ok: true as const,
            pausado: true,
            tempoAtivoMs: Number(treino.tempoAtivoAcumuladoMs),
          };
        }

        const agora = new Date();

        const estado = prepararPausa(
          {
            tempoAtivoAcumuladoMs: treino.tempoAtivoAcumuladoMs,
            tempoAtivoDesde: treino.tempoAtivoDesde,
          },
          agora
        );

        await tx.treinoAgendado.update({
          where: { id },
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
      },
    });

    if ("erro" in resultado) {
      return res.status(resultado.erro === "NOT_FOUND" ? 404 : 409).json({
        message:
          resultado.erro === "NOT_FOUND"
            ? "Treino não encontrado ou sem permissão."
            : "Este treino não está em andamento.",
      });
    }

    return res.json(resultado);
  } catch (error) {
    console.error("pausarTreinoAgendado", error);

    return res.status(500).json({
      message: "Não foi possível pausar o treino.",
    });
  }
}

export async function retomarTreinoAgendado(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { id } = req.params;

    const atletaOperacao = await resolverAtletaOperacao(req);

    if (!atletaOperacao) {
      return res.status(403).json({
        message: "Você não possui permissão para retomar este treino.",
      });
    }

    const resultado = await executarComBloqueioAtleta({
      atletaId: atletaOperacao.atletaId,

      gravar: async (tx) => {
        const treino = await tx.treinoAgendado.findUnique({
          where: { id },
          select: {
            id: true,
            atletaId: true,
            startedAt: true,
            finishedAt: true,
            execucaoStatus: true,
            tempoAtivoAcumuladoMs: true,
            tempoAtivoDesde: true,
          },
        });

        if (!treino || treino.atletaId !== atletaOperacao.atletaId) {
          return { erro: "NOT_FOUND" as const };
        }

        if (
          treino.execucaoStatus !== TreinoStatus.IN_PROGRESS ||
          !treino.startedAt ||
          treino.finishedAt
        ) {
          return { erro: "INVALID_STATUS" as const };
        }

        if (treino.tempoAtivoDesde) {
          return {
            ok: true as const,
            pausado: false,
            tempoAtivoMs: Number(
              calcularTempoAtivoMs({
                tempoAtivoAcumuladoMs: treino.tempoAtivoAcumuladoMs,
                tempoAtivoDesde: treino.tempoAtivoDesde,
              })
            ),
          };
        }

        const agora = new Date();

        const estado = prepararRetomada(
          {
            tempoAtivoAcumuladoMs: treino.tempoAtivoAcumuladoMs,
            tempoAtivoDesde: treino.tempoAtivoDesde,
          },
          agora
        );

        await tx.treinoAgendado.update({
          where: { id },
          data: {
            tempoAtivoDesde: estado.tempoAtivoDesde,
          },
        });

        return {
          ok: true as const,
          pausado: false,
          tempoAtivoMs: Number(estado.tempoAtivoAcumuladoMs),
        };
      },
    });

    if ("erro" in resultado) {
      return res.status(resultado.erro === "NOT_FOUND" ? 404 : 409).json({
        message:
          resultado.erro === "NOT_FOUND"
            ? "Treino não encontrado ou sem permissão."
            : "Este treino não pode ser retomado.",
      });
    }

    return res.json(resultado);
  } catch (error) {
    console.error("retomarTreinoAgendado", error);

    return res.status(500).json({
      message: "Não foi possível retomar o treino.",
    });
  }
}

export async function iniciarTreinoAgendado(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;
    const usuarioId = req.userId!;

    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para iniciar este treino.",
        });
    }

    const ag = await prisma.treinoAgendado.findUnique({
      where: { id },
      include: { atleta: { select: { usuarioId: true } } },
    });

    if (!ag) {
      return res
        .status(404)
        .json({ message: "Treino agendado não encontrado." });
    }

    if (
      !ag.atletaId ||
      ag.atletaId !==
        atletaOperacao.atletaId
    ) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Este treino não pertence ao atleta selecionado.",
        });
    }

    if (
      ag.status === TreinoAgendadoStatus.CONCLUIDO ||
      ag.execucaoStatus === TreinoStatus.COMPLETED
    ) {
      return res.status(409).json({
        code: "TRAINING_ALREADY_COMPLETED",
        message:
          "Este treino já foi concluído e não pode ser reiniciado.",
      });
    }

    const now = new Date();

    const atletaUsuarioId =
      atletaOperacao
        .atletaUsuarioId;

    const [updated, treinoUsuario] =
      await executarComBloqueioAtleta({
        atletaId: atletaOperacao.atletaId,

        gravar: async (tx) => {
          const atual = await tx.treinoAgendado.findUnique({
            where: { id },
            select: {
              atletaId: true,
              status: true,
              execucaoStatus: true,
              startedAt: true,
              finishedAt: true,
              tempoAtivoAcumuladoMs: true,
              tempoAtivoDesde: true,
            },
          });

          if (
            !atual ||
            atual.atletaId !== atletaOperacao.atletaId
          ) {
            throw new Error("ATLETA_ACCESS_DENIED");
          }

          if (
            atual.status === TreinoAgendadoStatus.CONCLUIDO ||
            atual.execucaoStatus === TreinoStatus.COMPLETED
          ) {
            throw new Error("TREINO_JA_CONCLUIDO");
          }

          const startedAt = atual.startedAt ?? now;

          const tempoAtivoDesde =
            atual.tempoAtivoDesde ??
            (
              atual.startedAt === null
                ? now
                : null
            );

          const updated = await tx.treinoAgendado.update({
            where: { id },
            data: {
              startedAt,
              status: TreinoAgendadoStatus.EM_ANDAMENTO,
              execucaoStatus: TreinoStatus.IN_PROGRESS,
              tempoAtivoDesde,
            },
          });

          const treinoUsuario = await tx.treinoUsuario.upsert({
            where: {
              treinoId_usuarioId: {
                treinoId: id,
                usuarioId: atletaUsuarioId,
              },
            },
            create: {
              treinoId: id,
              usuarioId: atletaUsuarioId,
              status: TreinoStatus.IN_PROGRESS,
              startedAt,
            },
            update: {
              status: TreinoStatus.IN_PROGRESS,
              startedAt,
              completedAt: null,
            },
          });

          return [updated, treinoUsuario] as const;
        },
      });

    await audit(req, {
      acao: "ALTERAR_AGENDA",
      entidade: "TreinoAgendado",
      entidadeId: id,
      descricao: "Treino agendado iniciado",
      meta: {
        atletaId: updated.atletaId ?? null,
        dataTreino: updated.dataTreino,
        status: "EmAndamento",
      },
    });

    return res.json(
      serializarBigInt({
        ok: true,
        treino: updated,
        treinoUsuario,
        startedAt: treinoUsuario.startedAt,
      })
    );
  } catch (e) {
    const limite = respostaErroLimiteDiario(e);

    if (limite) {
      return res.status(403).json(limite);
    }

    if (
      e instanceof Error &&
      e.message === "TREINO_JA_CONCLUIDO"
    ) {
      return res.status(409).json({
        code: "TRAINING_ALREADY_COMPLETED",
        message: "Este treino já foi concluído.",
      });
    }

    if (
      e instanceof Error &&
      e.message === "ATLETA_ACCESS_DENIED"
    ) {
      return res.status(403).json({
        code: "ATLETA_ACCESS_DENIED",
        message: "Este treino não pertence ao atleta.",
      });
    }
    console.error("iniciarTreinoAgendado", e);
    return res
      .status(500)
      .json({ message: "Erro ao iniciar treino agendado." });
  }
}

export async function finalizarTreinoAgendado(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } =
      req.params;

    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para finalizar este treino.",
        });
    }

    const atletaUsuarioId =
      atletaOperacao
        .atletaUsuarioId;

    const ag = await prisma.treinoAgendado.findUnique({
      where: { id },
      include: {
        atleta: { select: { id: true, usuarioId: true } },
        treinoProgramado: {
          select: {
            id: true,
            nome: true,
            pontuacao: true,
            duracao: true,
            tipoTreino: true,
            imagemUrl: true,
          },
        },
      },
    });

    if (!ag) {
      return res
        .status(404)
        .json({ message: "Treino agendado não encontrado." });
    }

    if (
      !ag.atletaId ||
      ag.atletaId !==
        atletaOperacao
          .atletaId
    ) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Este treino não pertence ao atleta selecionado.",
        });
    }

    const { metodologiaId } = req.body as {
      metodologiaId?: string | null;
    };

    if (!ag.startedAt) {
      return res.status(400).json({
        message: "Treino ainda não foi iniciado (chame /start antes).",
      });
    }

    const finishedAt = new Date();

    const resultadoFinalizacao =
      await executarComLimiteDiarioTreinos({
        atletaId: atletaOperacao.atletaId,
        data: finishedAt,

        jaContado: async (tx) => {
          const atual = await tx.treinoAgendado.findUnique({
            where: { id },
            select: {
              atletaId: true,
              status: true,
              execucaoStatus: true,
            },
          });

          if (
            !atual ||
            atual.atletaId !== atletaOperacao.atletaId
          ) {
            throw new Error("ATLETA_ACCESS_DENIED");
          }

          if (
            atual.status === TreinoAgendadoStatus.CONCLUIDO ||
            atual.execucaoStatus === TreinoStatus.COMPLETED
          ) {
            throw new Error("TREINO_JA_CONCLUIDO");
          }

          return false;
        },

        gravar: async (tx) => {
          const execucaoAtual = await tx.treinoAgendado.findUniqueOrThrow({
            where: { id },
            select: {
              tempoAtivoAcumuladoMs: true,
              tempoAtivoDesde: true,
            },
          });

          const duracao = calcularDuracaoSegundos({
            tempoAtivoAcumuladoMs:
              execucaoAtual.tempoAtivoAcumuladoMs,
            tempoAtivoDesde:
              execucaoAtual.tempoAtivoDesde,
          }, finishedAt);

          const tempoFinalMs = calcularTempoAtivoMs({
            tempoAtivoAcumuladoMs:
              execucaoAtual.tempoAtivoAcumuladoMs,
            tempoAtivoDesde:
              execucaoAtual.tempoAtivoDesde,
          }, finishedAt);

          const pontos = Number(
            ag.treinoProgramado?.pontuacao ?? 0
          );

          const duracaoMinutos = Math.max(
            1,
            Math.round(duracao / 60) ||
              Number(ag.treinoProgramado?.duracao ?? 1)
          );

          const existingSub =
            await tx.submissaoTreino.findFirst({
              where: {
                atletaId: atletaOperacao.atletaId,
                treinoAgendadoId: id,
              },
              select: {
                id: true,
                aprovado: true,
              },
              orderBy: {
                criadoEm: "desc",
              },
            });

          const submissaoFinal = existingSub
            ? await tx.submissaoTreino.update({
                where: { id: existingSub.id },
                data: {
                  aprovado: true,
                  pontosCreditados: pontos,
                  pontuacaoSnapshot: pontos,
                  duracaoMinutos,
                  duracaoSegundos: duracao,
                  tipoTreinoSnapshot:
                    ag.treinoProgramado?.tipoTreino ?? undefined,
                  treinoTituloSnapshot:
                    ag.treinoProgramado?.nome ??
                    ag.titulo ??
                    "Treino",
                },
              })
            : await tx.submissaoTreino.create({
                data: {
                  atletaId: atletaOperacao.atletaId,
                  usuarioId: atletaUsuarioId,
                  treinoAgendadoId: id,
                  aprovado: true,
                  pontosCreditados: pontos,
                  pontuacaoSnapshot: pontos,
                  duracaoMinutos,
                  duracaoSegundos: duracao,
                  tipoTreinoSnapshot:
                    ag.treinoProgramado?.tipoTreino ?? undefined,
                  treinoTituloSnapshot:
                    ag.treinoProgramado?.nome ??
                    ag.titulo ??
                    "Treino",
                },
              });

          const updated = await tx.treinoAgendado.update({
            where: { id },
            data: {
              finishedAt,
              duracaoSegundos: duracao,
              status: TreinoAgendadoStatus.CONCLUIDO,
              execucaoStatus: TreinoStatus.COMPLETED,
              tempoAtivoAcumuladoMs: tempoFinalMs,
              tempoAtivoDesde: null,
            },
          });

          const treinoUsuario =
            await tx.treinoUsuario.upsert({
              where: {
                treinoId_usuarioId: {
                  treinoId: id,
                  usuarioId: atletaUsuarioId,
                },
              },
              create: {
                treinoId: id,
                usuarioId: atletaUsuarioId,
                status: TreinoStatus.COMPLETED,
                startedAt: ag.startedAt ?? finishedAt,
                completedAt: finishedAt,
              },
              update: {
                status: TreinoStatus.COMPLETED,
                completedAt: finishedAt,
              },
            });

          await registrarRealizacaoDiaria(tx, {
            atletaId: atletaOperacao.atletaId,
            origem: "AGENDADO",
            origemId: id,
            realizadoEm: finishedAt,
          });

          return {
            updated,
            treinoUsuario,
            submissaoFinal,
            duracao,
            eraPrimeiraAprovacao:
              !existingSub?.aprovado,
          };
        },
      });

    const {
      updated,
      treinoUsuario,
      submissaoFinal,
      duracao,
      eraPrimeiraAprovacao,
    } = resultadoFinalizacao;

    if (eraPrimeiraAprovacao) {
      await prisma.atividadeRecente
        .create({
          data: {
            usuarioId: atletaUsuarioId,
            tipo: ag.treinoProgramado?.tipoTreino
              ? `Treino ${ag.treinoProgramado.tipoTreino}`
              : "Treino",
            titulo:
              ag.treinoProgramado?.nome ??
              ag.titulo ??
              "Treino concluído",
            imagemUrl:
              ag.treinoProgramado?.imagemUrl ?? null,
            createdAt: new Date(),
          },
        })
        .catch(() => {});

      await recomputePontuacaoAtleta(
        atletaOperacao.atletaId
      ).catch(() => {});
    }

    await audit(req, {
      acao: "ALTERAR_AGENDA",
      entidade: "TreinoAgendado",
      entidadeId: id,
      descricao: "Treino agendado finalizado",
      meta: {
        atletaId: updated.atletaId ?? null,
        dataTreino: updated.dataTreino,
        status: "Concluido",
        duracaoSegundos: duracao,
        metodologiaId: metodologiaId ?? null,
      },
    });

    if (updated.atletaId && ag.atleta?.usuarioId) {
      syncAgendaAtleta(ag.atleta.usuarioId, updated.atletaId);
    }

    return res.json(
      serializarBigInt({
        ok: true,
        treino: updated,
        treinoUsuario,
        submissao: submissaoFinal,
        finishedAt,
        duracaoSegundos: duracao,
      })
    );
  } catch (e) {
    const limite = respostaErroLimiteDiario(e);

    if (limite) {
      return res.status(403).json(limite);
    }

    if (
      e instanceof Error &&
      e.message === "TREINO_JA_CONCLUIDO"
    ) {
      return res.status(409).json({
        code: "TRAINING_ALREADY_COMPLETED",
        message: "Este treino já foi concluído.",
      });
    }

    if (
      e instanceof Error &&
      e.message === "ATLETA_ACCESS_DENIED"
    ) {
      return res.status(403).json({
        code: "ATLETA_ACCESS_DENIED",
        message: "Este treino não pertence ao atleta.",
      });
    }
    console.error("finalizarTreinoAgendado", e);
    return res
      .status(500)
      .json({ message: "Erro ao finalizar treino agendado." });
  }
}

export async function relacaoStatus(req: Request, res: Response) {
  const atletaId = String(req.query.atletaId || "");
  const organizadorId = String(req.query.organizadorId || "");

  if (!atletaId || !organizadorId) {
    return res
      .status(400)
      .json({ error: "atletaId e organizadorId são obrigatórios" });
  }

  try {
    const rel = await prisma.relacaoTreinamento.findFirst({
      where: {
        atletaId,
        ativo: true,
        OR: [
          { professorId: organizadorId },
          { clubeId: organizadorId },
          { escolinhaId: organizadorId },
        ],
      },
    });

    return res.json({ ativo: !!rel });
  } catch (err) {
    console.error("Erro relacaoStatus:", err);
    return res.status(500).json({ error: "Erro ao consultar status" });
  }
}

export async function getTreinosRealizadosCount(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const idsParam = req.query.ids;

    let ids: string[] = [];
    if (Array.isArray(idsParam)) {
      ids = idsParam
        .map(String)
        .flatMap((s) => s.split(","))
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      ids = String(idsParam ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }

    if (!ids.length) return res.json({});

    const rows = await prisma.treinoRealizado.groupBy({
      by: ["treinoId"],
      where: { treinoId: { in: ids } },
      _count: { _all: true },
    });

    const map: Record<string, number> = {};
    for (const r of rows) {
      map[r.treinoId] = r._count._all;
    }

    for (const id of ids) {
      if (map[id] == null) map[id] = 0;
    }

    return res.json(map);
  } catch (e) {
    console.error("getTreinosRealizadosCount error:", e);
    return res.status(500).json({ error: "Erro ao contar treinos realizados" });
  }
}

function startEndOfDayISO(dayISO: string) {
  const [y, m, d] = dayISO.split("-").map(Number);
  const start = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
  const end = new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
  return { start, end };
}

export async function listarAlunosTreinoAgendadoTurma(
  req: Request,
  res: Response,
) {
  try {
    const turmaId = String(req.query.turmaId ?? "").trim();
    const treinoProgramadoId = String(
      req.query.treinoProgramadoId ?? "",
    ).trim();
    const day = String(req.query.day ?? "").trim();

    if (!turmaId || !treinoProgramadoId || !day) {
      return res.status(400).json({
        message: "Informe turmaId, treinoProgramadoId e day (YYYY-MM-DD).",
      });
    }

    const { start, end } = startEndOfDayISO(day);

    const membros = await prisma.turmaUsuario.findMany({
      where: { turmaId },
      select: { usuarioId: true },
    });
    const usuarioIds = membros.map((m) => m.usuarioId).filter(Boolean);

    if (!usuarioIds.length) return res.json({ items: [] });

    const atletas = await prisma.atleta.findMany({
      where: { usuarioId: { in: usuarioIds } },
      select: {
        id: true,
        usuarioId: true,
        nome: true,
        sobrenome: true,
        foto: true,
      },
    });
    const atletaIds = atletas.map((a) => a.id);

    if (!atletaIds.length) return res.json({ items: [] });

    const ags = await prisma.treinoAgendado.findMany({
      where: {
        treinoProgramadoId,
        atletaId: { in: atletaIds },
        dataTreino: { gte: start, lte: end },
      },
      select: {
        atleta: {
          select: { usuarioId: true, nome: true, sobrenome: true, foto: true },
        },
      },
    });

    const map = new Map<
      string,
      { usuarioId: string; nome: string; foto: string | null }
    >();

    for (const row of ags) {
      const a = row.atleta;
      if (!a?.usuarioId) continue;

      const nome =
        [a.nome, a.sobrenome].filter(Boolean).join(" ").trim() || "Atleta";
      map.set(String(a.usuarioId), {
        usuarioId: String(a.usuarioId),
        nome,
        foto: a.foto ?? null,
      });
    }

    return res.json({ items: Array.from(map.values()) });
  } catch (e: any) {
    return res.status(500).json({
      message: e?.message ?? "Erro ao buscar alunos do treino agendado.",
    });
  }
}

export async function listarExerciciosPersonalizados(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const itens = await prisma.exercicioPersonalizado.findMany({
      where: {
      },
      orderBy: [{ atualizadoEm: "desc" }, { nome: "asc" }],
      take: 500,
    });

    return res.json(
      itens.map((p: any) => ({
        id: String(p.id),
        nome: p.nome ?? "Exercício",
        codigo: p.codigo ?? null,
        descricao: p.descricao ?? null,
        objetivo: p.descricao ?? null,
        nivel: p.nivel ?? null,
        categorias: Array.isArray(p.categorias) ? p.categorias : [],
        videoDemonstrativoUrl: p.videoDemonstrativoUrl ?? null,
        videoPosterUrl: p.videoPosterUrl ?? null,
        thumbUrl: p.videoPosterUrl ?? null,
        series: p.series ?? null,
        repeticoes: p.repeticoes ?? null,
        duracao: p.duracao ?? null,
        descanso: p.descanso ?? null,
        origem: "personalizado",
        exercicioPersonalizadoId: String(p.id),
      })),
    );
  } catch (error) {
    console.error("Erro ao listar exercícios personalizados:", error);
    return res
      .status(500)
      .json({ message: "Erro ao listar exercícios personalizados." });
  }
}

export async function atualizarExercicioPersonalizado(req: any, res: Response) {
  const userId = String(req.user?.id || "").trim();
  if (!userId) return res.status(401).json({ message: "Não autenticado." });

  const id = String(req.params?.id || "").trim();
  if (!id) return res.status(400).json({ message: "id inválido." });

  const {
    nome,
    descricao,
    nivel,
    categorias,
    videoDemonstrativoUrl,
    videoPosterUrl,
  } = req.body ?? {};

  const atual = await prisma.exercicioPersonalizado.findFirst({
    where: { id, criadorUsuarioId: userId },
  });
  if (!atual)
    return res.status(404).json({ message: "Exercício não encontrado." });

  const updated = await prisma.exercicioPersonalizado.update({
    where: { id },
    data: {
      ...(typeof nome === "string" ? { nome: nome.trim() } : {}),
      ...(typeof descricao === "string" ? { descricao: descricao.trim() } : {}),
      ...(nivel ? { nivel } : {}),
      ...(Array.isArray(categorias) ? { categorias } : {}),
      ...(videoDemonstrativoUrl !== undefined ? { videoDemonstrativoUrl } : {}),
      ...(videoPosterUrl !== undefined ? { videoPosterUrl } : {}),
    },
  });

  return res.json(updated);
}

export async function deletarExercicioPersonalizado(req: any, res: Response) {
  const userId = String(req.user?.id || "").trim();
  if (!userId) return res.status(401).json({ message: "Não autenticado." });

  const id = String(req.params?.id || "").trim();
  if (!id) return res.status(400).json({ message: "id inválido." });

  const atual = await prisma.exercicioPersonalizado.findFirst({
    where: { id, criadorUsuarioId: userId },
  });
  if (!atual)
    return res.status(404).json({ message: "Exercício não encontrado." });

  const emUso = await prisma.treinoProgramadoExercicio.count({
    where: { exercicioPersonalizadoId: id },
  });
  if (emUso > 0) {
    return res.status(409).json({
      message:
        "Este exercício já está em uso em um treino. Remova do treino antes de excluir.",
    });
  }

  await prisma.exercicioPersonalizado.delete({ where: { id } });
  return res.json({ ok: true });
}

export async function listarExecucoesEmAndamento(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    if (!req.userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const atletaOperacao =
      await resolverAtletaOperacao(req);

    if (!atletaOperacao) {
      return res.status(403).json({
        code: "ATLETA_CONTEXT_REQUIRED",
        message:
          "Você não possui permissão para consultar os treinos deste atleta.",
      });
    }

    const treinos =
      await prisma.treinoAgendado.findMany({
        where: {
          atletaId: atletaOperacao.atletaId,

          execucaoStatus:
            TreinoStatus.IN_PROGRESS,

          finishedAt: null,

          startedAt: {
            not: null,
          },
        },

        orderBy: {
          startedAt: "desc",
        },

        select: {
          id: true,
          titulo: true,
          treinoProgramadoId: true,

          metodologiaOrigemId: true,
          metodologiaEstruturaId: true,
          metodologiaItemId: true,
          metodologiaOrigemTipo: true,

          execucaoStatus: true,
          startedAt: true,
          finishedAt: true,

          tempoAtivoAcumuladoMs: true,
          tempoAtivoDesde: true,
        },
      });

    const agora = new Date();

    const items = treinos.map((treino) => {
      const tempoAtivoMs =
        calcularTempoAtivoMs(
          {
            tempoAtivoAcumuladoMs:
              treino.tempoAtivoAcumuladoMs,

            tempoAtivoDesde:
              treino.tempoAtivoDesde,
          },
          agora
        );

      return {
        id: treino.id,
        titulo: treino.titulo,

        treinoProgramadoId:
          treino.treinoProgramadoId,

        metodologiaOrigemId:
          treino.metodologiaOrigemId,

        metodologiaEstruturaId:
          treino.metodologiaEstruturaId,

        metodologiaItemId:
          treino.metodologiaItemId,

        metodologiaOrigemTipo:
          treino.metodologiaOrigemTipo,

        execucaoStatus:
          treino.execucaoStatus,

        startedAt:
          treino.startedAt,

        finishedAt:
          treino.finishedAt,

        tempoAtivoMs:
          Number(tempoAtivoMs),

        pausado:
          treino.tempoAtivoDesde === null,
      };
    });

    return res.status(200).json({
      items,
      total: items.length,
    });
  } catch (error) {
    console.error(
      "listarExecucoesEmAndamento:",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível consultar os treinos em andamento.",
    });
  }
}

export async function consultarExecucaoMetodologia(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const usuarioId = req.userId;

    if (!usuarioId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const treinoProgramadoId = String(
      req.params.id || ""
    ).trim();

    const metodologiaId = String(
      req.query.metodologiaId || ""
    ).trim();

    const estruturaId = String(
      req.query.estruturaId || ""
    ).trim();

    const metodologiaItemId = String(
      req.query.metodologiaItemId || ""
    ).trim();

    const origemTipo = String(
      req.query.origemTipo || ""
    ).trim();

    if (
      !treinoProgramadoId ||
      !metodologiaId ||
      !estruturaId ||
      !metodologiaItemId
    ) {
      return res.status(400).json({
        code: "METODOLOGIA_CONTEXT_REQUIRED",
        message:
          "Não foi possível identificar o treino da metodologia.",
      });
    }

    const contextoAtual =
      await getActiveContext(usuarioId);

    const atleta = await prisma.atleta.findUnique({
      where: { usuarioId },
      select: { id: true },
    });

    const executandoComoAtleta =
      contextoAtual?.kind === "PERSONAL" &&
      contextoAtual.tipoUsuario === TipoUsuario.Atleta;

    if (
      executandoComoAtleta &&
      !atleta?.id
    ) {
      return res.status(403).json({
        code: "ATLETA_ACCESS_DENIED",
        message:
          "O perfil de atleta ativo não foi encontrado.",
      });
    }

    const vinculosUsuario = executandoComoAtleta
      ? []
      : await prisma.treinoUsuario.findMany({
          where: {
            usuarioId,
          },

          select: {
            treinoId: true,
          },
        });

    const idsTreinosUsuario = vinculosUsuario.map(
      (vinculo) => vinculo.treinoId
    );

    const execucao =
      await prisma.treinoAgendado.findFirst({
        where: {
          treinoProgramadoId,
          finishedAt: null,

          metodologiaOrigemId:
            metodologiaId,

          metodologiaEstruturaId:
            estruturaId,

          metodologiaItemId,

          ...(origemTipo
            ? {
                metodologiaOrigemTipo:
                  origemTipo,
              }
            : {}),

          ...(executandoComoAtleta
            ? {
                atletaId: atleta!.id,
              }
            : {
                id: {
                  in: idsTreinosUsuario,
                },
              }),

          status: {
            in: [
              TreinoAgendadoStatus.AGENDADO,
              TreinoAgendadoStatus.EM_ANDAMENTO,
            ],
          },

          execucaoStatus: {
            in: [
              TreinoStatus.PENDING,
              TreinoStatus.IN_PROGRESS,
            ],
          },
        },

        orderBy: {
          startedAt: "desc",
        },

        select: {
          id: true,
          status: true,
          execucaoStatus: true,
          startedAt: true,
          finishedAt: true,
          tempoAtivoAcumuladoMs: true,
          tempoAtivoDesde: true,
        },
      });

    if (!execucao) {
      return res.json({
        encontrada: false,
        treinoAgendadoId: null,
        status: "PENDING",
        tempoAtivoMs: 0,
        pausado: true,
      });
    }

    const tempoAtivoMs =
      calcularTempoAtivoMs({
        tempoAtivoAcumuladoMs:
          execucao.tempoAtivoAcumuladoMs,

        tempoAtivoDesde:
          execucao.tempoAtivoDesde,
      });

    return res.json({
      encontrada: true,

      treinoAgendadoId:
        execucao.id,

      status:
        execucao.execucaoStatus,

      startedAt:
        execucao.startedAt,

      finishedAt:
        execucao.finishedAt,

      tempoAtivoMs:
        Number(tempoAtivoMs),

      pausado:
        execucao.tempoAtivoDesde === null,
    });
  } catch (error) {
    console.error(
      "consultarExecucaoMetodologia",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível consultar o treino da metodologia.",
    });
  }
}

export async function iniciarTreinoViaMetodologia(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const usuarioId = req.userId;
    if (!usuarioId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const treinoProgramadoId = String(req.params.id || "").trim();

    const {
      metodologiaId,
      estruturaId,
      metodologiaItemId,
      origemTipo,
    } = req.body as {
      metodologiaId?: string;
      estruturaId?: string;
      metodologiaItemId?: string;
      origemTipo?: string;
    };

    if (!treinoProgramadoId) {
      return res
        .status(400)
        .json({ message: "treinoProgramadoId é obrigatório." });
    }

    const [atleta, professor, clube, escolinha, usuario] = await Promise.all([
      prisma.atleta.findUnique({
        where: { usuarioId },
        select: { id: true },
      }),
      prisma.professor.findFirst({
        where: { usuarioId },
        select: { id: true },
      }),
      prisma.clube.findFirst({
        where: { usuarioId },
        select: { id: true },
      }),
      prisma.escolinha.findFirst({
        where: { usuarioId },
        select: { id: true },
      }),
      prisma.usuario.findUnique({
        where: { id: usuarioId },
        select: { id: true, tipo: true },
      }),
    ]);

    const podeExecutar =
      !!atleta?.id ||
      !!professor?.id ||
      !!clube?.id ||
      !!escolinha?.id ||
      String(usuario?.tipo || "").toLowerCase() === "admin";

    const contextoAtual = await getActiveContext(usuarioId);

    const executandoComoAtleta =
      contextoAtual?.kind === "PERSONAL" &&
      contextoAtual.tipoUsuario === TipoUsuario.Atleta;

    const atletaIdOperacao = executandoComoAtleta
      ? atleta?.id ?? null
      : null;

    if (executandoComoAtleta && !atletaIdOperacao) {
      return res.status(403).json({
        code: "ATLETA_ACCESS_DENIED",
        message: "O perfil de atleta ativo não foi encontrado.",
      });
    }

    if (!podeExecutar) {
      return res.status(403).json({
        message: "Seu tipo de usuário não pode iniciar treino via metodologia.",
      });
    }
    const treinoProgramado = await prisma.treinoProgramado.findUnique({
      where: { id: treinoProgramadoId },
      select: { id: true, nome: true },
    });

    if (!treinoProgramado) {
      return res
        .status(404)
        .json({ message: "Treino programado não encontrado." });
    }

    const now = new Date();
    const startDay = startOfDay(now);
    const endDay = endOfDay(now);

    const atletaId = atletaIdOperacao;

    const executarInicio = async (
      tx: Prisma.TransactionClient
    ) => {
      let agendado =
        await tx.treinoAgendado.findFirst({
          where: {
            treinoProgramadoId,
            dataTreino: {
              gte: startDay,
              lt: endDay,
            },
            ...(atletaId
              ? { atletaId }
              : {
                  titulo: {
                    startsWith:
                      `[METODOLOGIA:${usuarioId}]`,
                  },
                }),
          },
          orderBy: { startedAt: "desc" },
        });

      if (
        agendado &&
        (
          agendado.metodologiaOrigemId !==
            (metodologiaId || null) ||

          agendado.metodologiaEstruturaId !==
            (estruturaId || null) ||

          agendado.metodologiaItemId !==
            (metodologiaItemId || null)
        )
      ) {
        throw new Error(
          "TREINO_METODOLOGIA_ORIGEM_DIFERENTE"
        );
      }

      if (!agendado) {
        const dataExpiracao = new Date(
          now.getTime() + 3 * 86400000
        );

        agendado =
          await tx.treinoAgendado.create({
            data: {
              titulo: atletaId
                ? (treinoProgramado.nome ?? "Treino")
                : `[METODOLOGIA:${usuarioId}] ${
                    treinoProgramado.nome ?? "Treino"
                  }`,
              atletaId: atletaId ?? null,
              treinoProgramadoId,
              dataTreino: now,
              dataOriginal: now,
              dataExpiracao,
              status:
                TreinoAgendadoStatus.AGENDADO,
              metodologiaOrigemId:
                metodologiaId || null,
              metodologiaEstruturaId:
                estruturaId || null,
              metodologiaItemId:
                metodologiaItemId || null,
              metodologiaOrigemTipo:
                origemTipo || null,
            },
          });
      }

      if (
        agendado.status ===
          TreinoAgendadoStatus.CONCLUIDO ||
        agendado.execucaoStatus ===
          TreinoStatus.COMPLETED
      ) {
        throw new Error("TREINO_JA_CONCLUIDO");
      }

      const startedAt = agendado.startedAt ?? now;

      const tempoAtivoDesde =
        agendado.tempoAtivoDesde ??
        (
          agendado.startedAt === null
            ? now
            : null
        );

      const treinoUsuario =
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
            status: TreinoStatus.IN_PROGRESS,
            startedAt,
          },
          update: {
            status: TreinoStatus.IN_PROGRESS,
            startedAt,
            completedAt: null,
          },
        });

      const treinoAtualizado =
        await tx.treinoAgendado.update({
          where: { id: agendado.id },
          data: {
            status:
              TreinoAgendadoStatus.EM_ANDAMENTO,
            execucaoStatus:
              TreinoStatus.IN_PROGRESS,
            startedAt,
            tempoAtivoDesde,
          },
        });

      return {
        treinoAtualizado,
        treinoUsuario,
      };
    };

    const resultado = atletaId
      ? await executarComBloqueioAtleta({
          atletaId,
          gravar: executarInicio,
        })
      : await prisma.$transaction(executarInicio);

    return res.json(
      serializarBigInt({
        ok: true,
        treinoAgendadoId:
          resultado.treinoAtualizado.id,
        treino: resultado.treinoAtualizado,
        treinoUsuario: resultado.treinoUsuario,
        startedAt:
          resultado.treinoUsuario.startedAt,
      })
    );
  } catch (e: any) {
    const limite = respostaErroLimiteDiario(e);

    if (limite) {
      return res.status(403).json(limite);
    }

    if (
      e?.message ===
      "TREINO_METODOLOGIA_ORIGEM_DIFERENTE"
    ) {
      return res.status(409).json({
        code: "TRAINING_ORIGIN_CONFLICT",
        message:
          "Já existe uma execução deste treino vinculada a outro contexto. Não foi possível iniciar uma nova execução.",
      });
    }

    if (e?.message === "TREINO_JA_CONCLUIDO") {
      return res.status(409).json({
        code: "TRAINING_ALREADY_COMPLETED",
        message:
          "Este treino de metodologia já foi concluído.",
      });
    }

    return sendError(
      res,
      e,
      "Erro ao iniciar treino via metodologia."
    );
  }
}

export async function uploadExecucaoVideoTreino(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const file = (req as any).file as Express.Multer.File | undefined;

    if (!file) {
      return res.status(400).json({ message: "Arquivo não enviado." });
    }

    const location = (file as any).location || null;
    if (!location) {
      return res
        .status(500)
        .json({ message: "Upload sem URL retornada pelo S3." });
    }

    return res.status(201).json({
      ok: true,
      url: location,
      key: (file as any).key ?? null,
      mimetype: file.mimetype ?? null,
      size: file.size ?? null,
      originalname: file.originalname ?? null,
    });
  } catch (e) {
    console.error("uploadExecucaoVideoTreino", e);
    return res
      .status(500)
      .json({ message: "Erro ao enviar vídeo de execução." });
  }
}

export async function salvarVideosExecucaoTreino(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const { id } = req.params;
    const usuarioId = req.userId!;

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
      return res.status(400).json({ message: "Nenhuma atualização enviada." });
    }

    if (!usuarioId) {
      return res.status(401).json({ message: "Usuário não autenticado." });
    }

    const treinoAgendado = await prisma.treinoAgendado.findUnique({
      where: { id },
      include: {
        treinoProgramado: {
          include: {
            exercicios: true,
          },
        },
      },
    });

    if (!treinoAgendado) {
      return res
        .status(404)
        .json({ message: "Treino agendado não encontrado." });
    }

    await prisma.$transaction(async (tx) => {
      for (const item of updates) {
        if (!item.uploadedUrl || !item.selectedUrl || !item.entityId) continue;

        if (item.saveMode === "UPDATE_OFFICIAL") {
          if (item.kind === "catalogo") {
            const atual = await tx.exercicio.findUnique({
              where: { id: item.entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicio.update({
              where: { id: item.entityId },
              data: {
                videoDemonstrativoUrl: item.selectedUrl,
              },
            });

            if (
              atual?.videoDemonstrativoUrl &&
              atual.videoDemonstrativoUrl !== item.selectedUrl &&
              atual.videoDemonstrativoUrl.includes("amazonaws.com")
            ) {
              await deleteFromS3(atual.videoDemonstrativoUrl);
            }
          }

          if (item.kind === "temporario") {
            const atual = await tx.exercicioTemporario.findUnique({
              where: { id: item.entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicioTemporario.update({
              where: { id: item.entityId },
              data: {
                videoDemonstrativoUrl: item.selectedUrl,
              },
            });

            if (
              atual?.videoDemonstrativoUrl &&
              atual.videoDemonstrativoUrl !== item.selectedUrl &&
              atual.videoDemonstrativoUrl.includes("amazonaws.com")
            ) {
              await deleteFromS3(atual.videoDemonstrativoUrl);
            }
          }

          if (item.kind === "personalizado") {
            const atual = await tx.exercicioPersonalizado.findUnique({
              where: { id: item.entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicioPersonalizado.update({
              where: { id: item.entityId },
              data: {
                videoDemonstrativoUrl: item.selectedUrl,
              },
            });

            if (
              atual?.videoDemonstrativoUrl &&
              atual.videoDemonstrativoUrl !== item.selectedUrl &&
              atual.videoDemonstrativoUrl.includes("amazonaws.com")
            ) {
              await deleteFromS3(atual.videoDemonstrativoUrl);
            }
          }
        }

        if (item.saveMode === "SESSION_ONLY") {
          await tx.midia.create({
            data: {
              titulo: `Execução do exercício ${item.exerciseRowId}`,
              tipo: TipoMidia.Video,
              url: item.uploadedUrl,
              dataEnvio: new Date(),
              descricao: JSON.stringify({
                origem: "treino_execucao_instrutor",
                treinoAgendadoId: id,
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

          if (item.officialChoice !== "USE_NEW" || !item.uploadedUrl) {
            continue;
          }

          if (item.kind === "catalogo") {
            const atual = await tx.exercicio.findUnique({
              where: { id: item.entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicio.update({
              where: { id: item.entityId },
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

          if (item.kind === "temporario") {
            const atual = await tx.exercicioTemporario.findUnique({
              where: { id: item.entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicioTemporario.update({
              where: { id: item.entityId },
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

          if (item.kind === "personalizado") {
            const atual = await tx.exercicioPersonalizado.findUnique({
              where: { id: item.entityId },
              select: { videoDemonstrativoUrl: true },
            });

            await tx.exercicioPersonalizado.update({
              where: { id: item.entityId },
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
  } catch (e) {
    console.error("salvarVideosExecucaoTreino", e);
    return res
      .status(500)
      .json({ message: "Erro ao salvar vídeos da execução." });
  }
}

export async function listarFavoritosTreinos(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const usuarioId = getUserId(req);

    if (!usuarioId) {
      return res.status(401).json({ message: "Usuário não autenticado." });
    }

    const favoritos = await prisma.treinoFavorito.findMany({
      where: { usuarioId },
      orderBy: { criadoEm: "desc" },
      select: {
        treinoProgramadoId: true,
        criadoEm: true,
      },
    });

    return res.json({
      items: favoritos.map((f) => ({
        id: f.treinoProgramadoId,
        treinoProgramadoId: f.treinoProgramadoId,
        criadoEm: f.criadoEm,
      })),
      ids: favoritos.map((f) => f.treinoProgramadoId),
      keys: favoritos.map((f) => `TREINO:${f.treinoProgramadoId}`),
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar favoritos de treinos.");
  }
}

export async function alternarFavoritoTreino(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const usuarioId = getUserId(req);

    if (!usuarioId) {
      return res.status(401).json({ message: "Usuário não autenticado." });
    }

    const treinoProgramadoId = String(
      req.body?.treinoProgramadoId || req.body?.id || "",
    ).trim();

    if (!treinoProgramadoId) {
      return res.status(400).json({
        message: "Informe o id do treino.",
      });
    }

    const treinoExiste = await prisma.treinoProgramado.findUnique({
      where: { id: treinoProgramadoId },
      select: { id: true },
    });

    if (!treinoExiste) {
      return res.status(404).json({
        message: "Treino não encontrado.",
      });
    }

    const existente = await prisma.treinoFavorito.findUnique({
      where: {
        usuarioId_treinoProgramadoId: {
          usuarioId,
          treinoProgramadoId,
        },
      },
    });

    if (existente) {
      await prisma.treinoFavorito.delete({
        where: { id: existente.id },
      });

      return res.json({
        favorito: false,
        id: treinoProgramadoId,
        treinoProgramadoId,
        key: `TREINO:${treinoProgramadoId}`,
      });
    }

    await prisma.treinoFavorito.create({
      data: {
        usuarioId,
        treinoProgramadoId,
      },
    });

    return res.json({
      favorito: true,
      id: treinoProgramadoId,
      treinoProgramadoId,
      key: `TREINO:${treinoProgramadoId}`,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao favoritar treino.");
  }
}

export async function removerFavoritoTreino(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const usuarioId = getUserId(req);

    if (!usuarioId) {
      return res.status(401).json({ message: "Usuário não autenticado." });
    }

    const treinoProgramadoId = String(req.params.id || "").trim();

    if (!treinoProgramadoId) {
      return res.status(400).json({
        message: "Favorito inválido.",
      });
    }

    await prisma.treinoFavorito.deleteMany({
      where: {
        usuarioId,
        treinoProgramadoId,
      },
    });

    return res.json({
      ok: true,
      favorito: false,
      id: treinoProgramadoId,
      treinoProgramadoId,
      key: `TREINO:${treinoProgramadoId}`,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao remover favorito de treino.");
  }
}

export async function iniciarTreinoPublico(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const executorUsuarioId =
      getUserId(req);

    if (!executorUsuarioId) {
      return res
        .status(401)
        .json({
          code:
            "AUTH_REQUIRED",

          message:
            "Entre na FootEra para iniciar este treino.",
        });
    }

    const atletaOperacao =
      await resolverAtletaOperacao(
        req
      );

    if (!atletaOperacao) {
      return res
        .status(403)
        .json({
          code:
            "ATLETA_ACCESS_DENIED",

          message:
            "Você não possui permissão para iniciar este treino para o atleta selecionado.",
        });
    }

    const atletaId =
      atletaOperacao
        .atletaId;

    const atletaUsuarioId =
      atletaOperacao
        .atletaUsuarioId;

    const treinoProgramadoId = String(req.params.id || "").trim();

    if (!treinoProgramadoId) {
      return res.status(400).json({
        message: "treinoProgramadoId é obrigatório.",
      });
    }

    const treinoProgramado =
      await prisma
        .treinoProgramado
        .findUnique({
          where: {
            id:
              treinoProgramadoId,
          },

          select: {
            id: true,
            nome: true,
            metodologia: true,
          },
        });

    if (!treinoProgramado) {
      return res.status(404).json({
        message: "Treino não encontrado.",
      });
    }

    if (treinoProgramado.metodologia) {
      return res.status(403).json({
        code: "LEARNING_REQUIRED",
        message:
          "Este treino faz parte de uma metodologia. Acesse-o pelo Learning.",
      });
    }

    if (!atletaId) {
      return res.status(403).json({
        code: "ATLETA_REQUIRED",
        message:
          "Você precisa ter um perfil de Atleta para realizar este treino.",
      });
    }

    const now = new Date();
    const dayStart = startOfDay(now);
    const dayEnd = endOfDay(now);

    const resultadoInicio =
      await executarComBloqueioAtleta({
        atletaId,

        gravar: async (tx) => {
          let agendado =
            await tx.treinoAgendado.findFirst({
              where: {
                atletaId,
                treinoProgramadoId,
                status: {
                  in: [
                    TreinoAgendadoStatus.AGENDADO,
                    TreinoAgendadoStatus.EM_ANDAMENTO,
                  ],
                },
                OR: [
                  {
                    dataTreino: {
                      gte: dayStart,
                      lt: dayEnd,
                    },
                  },
                  { dataTreino: null },
                ],
              },
              orderBy: { dataTreino: "desc" },
            });

          let criadoAgora = false;

          if (!agendado) {
            const dataExpiracao = new Date(
              now.getTime() + 3 * 86400000
            );

            agendado =
              await tx.treinoAgendado.create({
                data: {
                  titulo:
                    treinoProgramado.nome || "Treino",
                  atletaId,
                  treinoProgramadoId,
                  dataTreino: now,
                  dataOriginal: now,
                  dataExpiracao,
                  status:
                    TreinoAgendadoStatus.AGENDADO,
                },
              });

            criadoAgora = true;
          }

          if (
            agendado.status ===
              TreinoAgendadoStatus.CONCLUIDO ||
            agendado.execucaoStatus ===
              TreinoStatus.COMPLETED
          ) {
            throw new Error("TREINO_JA_CONCLUIDO");
          }

          const startedAt =
            agendado.startedAt ?? now;

          const treinoAtualizado =
            await tx.treinoAgendado.update({
              where: { id: agendado.id },
              data: {
                status:
                  TreinoAgendadoStatus.EM_ANDAMENTO,
                execucaoStatus:
                  TreinoStatus.IN_PROGRESS,
                startedAt,
              },
            });

          const treinoUsuario =
            await tx.treinoUsuario.upsert({
              where: {
                treinoId_usuarioId: {
                  treinoId: agendado.id,
                  usuarioId: atletaUsuarioId,
                },
              },
              create: {
                treinoId: agendado.id,
                usuarioId: atletaUsuarioId,
                status: TreinoStatus.IN_PROGRESS,
                startedAt,
              },
              update: {
                status: TreinoStatus.IN_PROGRESS,
                startedAt,
                completedAt: null,
              },
            });

          return {
            treinoAtualizado,
            treinoUsuario,
            criadoAgora,
          };
        },
      });

    const {
      treinoAtualizado,
      treinoUsuario,
      criadoAgora,
    } = resultadoInicio;

    syncAgendaAtleta(atletaUsuarioId, atletaId);

    syncTreinoProgramado(treinoProgramadoId);

    return res.json({
      ok: true,
      criadoAgora,

      treinoAgendadoId: treinoAtualizado.id,

      treinoProgramadoId,

      treino: treinoAtualizado,

      treinoUsuario,

      startedAt: treinoUsuario.startedAt,
    });
  } catch (error) {
    const limite = respostaErroLimiteDiario(error);

    if (limite) {
      return res.status(403).json(limite);
    }

    if (
      error instanceof Error &&
      error.message === "TREINO_JA_CONCLUIDO"
    ) {
      return res.status(409).json({
        code: "TRAINING_ALREADY_COMPLETED",
        message: "Este treino já foi concluído.",
      });
    }
    console.error("iniciarTreinoPublico", error);

    return res.status(500).json({
      message: "Não foi possível iniciar o treino.",
    });
  }
}

async function verificarAcessoProgressoTreino(
  req: AuthenticatedRequest,
  treinoAgendadoId: string
) {
  const usuarioId = getUserId(req);

  if (!usuarioId) {
    return {
      autorizado: false as const,
      status: 401,
      message: "Usuário não autenticado.",
    };
  }

  const treino = await prisma.treinoAgendado.findUnique({
    where: {
      id: treinoAgendadoId,
    },
    select: {
      id: true,
      atletaId: true,
      treinoProgramadoId: true,
      finishedAt: true,
      execucaoStatus: true,
    },
  });

  if (!treino) {
    return {
      autorizado: false as const,
      status: 404,
      message: "Treino não encontrado.",
    };
  }

  const atletaOperacao =
    await resolverAtletaOperacao(req);

  const acessoComoAtleta =
    !!atletaOperacao &&
    !!treino.atletaId &&
    treino.atletaId === atletaOperacao.atletaId;

  const vinculoUsuario =
    await prisma.treinoUsuario.findFirst({
      where: {
        treinoId: treinoAgendadoId,
        usuarioId,
      },
      select: {
        treinoId: true,
      },
    });

  if (!acessoComoAtleta && !vinculoUsuario) {
    return {
      autorizado: false as const,
      status: 403,
      message:
        "Você não possui permissão para acessar o progresso deste treino.",
    };
  }

  return {
    autorizado: true as const,
    treino,
  };
}

export async function consultarProgressoExerciciosTreino(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const treinoAgendadoId = String(
      req.params.id || ""
    ).trim();

    if (!treinoAgendadoId) {
      return res.status(400).json({
        message: "ID do treino é obrigatório.",
      });
    }

    const acesso = await verificarAcessoProgressoTreino(
      req,
      treinoAgendadoId
    );

    if (!acesso.autorizado) {
      return res.status(acesso.status).json({
        message: acesso.message,
      });
    }

    const progresso =
      await prisma.treinoAgendadoExercicioProgresso.findMany({
        where: {
          treinoAgendadoId,
        },
        select: {
          exercicioChave: true,
          concluido: true,
          concluidoEm: true,
          atualizadoEm: true,
        },
        orderBy: {
          criadoEm: "asc",
        },
      });

    const checklist: Record<string, boolean> = {};

    for (const item of progresso) {
      checklist[item.exercicioChave] = item.concluido;
    }

    return res.json({
      ok: true,
      treinoAgendadoId,
      checklist,
      progresso,
    });
  } catch (error) {
    console.error(
      "consultarProgressoExerciciosTreino:",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível consultar o progresso dos exercícios.",
    });
  }
}

export async function atualizarProgressoExercicioTreino(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const treinoAgendadoId = String(
      req.params.id || ""
    ).trim();

    const exercicioChave = String(
      req.body?.exercicioChave || ""
    ).trim();

    const concluido = req.body?.concluido;

    if (!treinoAgendadoId || !exercicioChave) {
      return res.status(400).json({
        message:
          "Treino e exercício são obrigatórios.",
      });
    }

    if (typeof concluido !== "boolean") {
      return res.status(400).json({
        message:
          "O campo concluido deve ser true ou false.",
      });
    }

    const acesso = await verificarAcessoProgressoTreino(
      req,
      treinoAgendadoId
    );

    if (!acesso.autorizado) {
      return res.status(acesso.status).json({
        message: acesso.message,
      });
    }

    const treino = acesso.treino;

    if (!treino.treinoProgramadoId) {
      return res.status(409).json({
        message:
          "Este treino não possui um treino programado associado.",
      });
    }

    if (
      treino.finishedAt ||
      treino.execucaoStatus === TreinoStatus.COMPLETED
    ) {
      return res.status(409).json({
        message:
          "Não é possível alterar exercícios de um treino finalizado.",
      });
    }

    const exercicio =
      await prisma.treinoProgramadoExercicio.findFirst({
        where: {
          id: exercicioChave,
          treinoProgramadoId:
            treino.treinoProgramadoId,
        },
        select: {
          id: true,
        },
      });

    if (!exercicio) {
      return res.status(404).json({
        message:
          "Este exercício não pertence ao treino informado.",
      });
    }

    const agora = new Date();

    const progresso =
      await prisma.treinoAgendadoExercicioProgresso.upsert({
        where: {
          treinoAgendadoId_exercicioChave: {
            treinoAgendadoId,
            exercicioChave,
          },
        },
        create: {
          treinoAgendadoId,
          exercicioChave,
          concluido,
          concluidoEm: concluido ? agora : null,
        },
        update: {
          concluido,
          concluidoEm: concluido ? agora : null,
        },
        select: {
          id: true,
          treinoAgendadoId: true,
          exercicioChave: true,
          concluido: true,
          concluidoEm: true,
          atualizadoEm: true,
        },
      });

    return res.json({
      ok: true,
      progresso,
    });
  } catch (error) {
    console.error(
      "atualizarProgressoExercicioTreino:",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível atualizar o progresso do exercício.",
    });
  }
}