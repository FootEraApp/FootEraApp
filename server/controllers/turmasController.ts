// Users\carol\OneDrive\Documentos\Estagio Footera\footera_final\FootEraApp\server/controllers/turmasController
import type { Request, Response } from "express";
import type { AuthenticatedRequest } from "../middlewares/auth.js";
import { prisma } from "../prisma.js";
import { sendError } from "../utils/httpError.js";
import {
  TipoOrganizacao,
  TipoUsuario,
} from "@prisma/client";
import {
  obterOrganizacaoIdPorLegado,
} from "../services/organizacoes.js";
import {
  hasRole,
} from "../services/roles.js";
import {
  getActiveContext,
} from "../services/activeContext.js";
import {
  canPermission,
} from "../services/permissions.js";

function uniqById<T extends { id: string }>(arr: T[]) {
  const map = new Map<string, T>();
  for (const item of arr) {
    if (item?.id && !map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

function parseCategoriasTurma(input: any): string[] {
  if (Array.isArray(input)) {
    return input.map(String).map((x) => x.trim()).filter(Boolean);
  }

  if (typeof input === "string" && input.trim()) {
    return [input.trim()];
  }

  return [];
}

async function buscarContextoUsuarioLogado(
  req: AuthenticatedRequest,
) {
  const userId =
    String(
      req.userId ||
        (req as any).userCtx?.id ||
        (req as any).user?.id ||
        "",
    ).trim();

  if (!userId) {
    return null;
  }

  const [
    activeContext,
    isAdmin,
  ] = await Promise.all([
    getActiveContext(
      userId
    ),

    canPermission(
      userId,
      "VER_ADMIN"
    ),
  ]);

  if (!activeContext) {
    return null;
  }

  let clubeId:
    string | null = null;

  let escolinhaId:
    string | null = null;

  let professorId:
    string | null = null;

  if (
    activeContext.kind ===
    "ORGANIZATION"
  ) {
    const legacyId =
      activeContext
        .legacyOrganizationId ??
      null;

    if (
      activeContext.organizationType ===
      TipoOrganizacao.CLUBE
    ) {
      clubeId =
        legacyId;
    }

    if (
      activeContext.organizationType ===
      TipoOrganizacao.ESCOLA
    ) {
      escolinhaId =
        legacyId;
    }

    /*
     * Exemplo:
     * Clube FootEra FC — Professor
     *
     * A turma pertence ao Clube,
     * mas a pessoa também atua
     * nela como aquele Professor.
     */
    if (
      activeContext.tipoUsuario ===
      TipoUsuario.Professor
    ) {
      professorId =
        activeContext.tipoUsuarioId ??
        null;
    }
  } else {
    if (
      activeContext.tipoUsuario ===
      TipoUsuario.Professor
    ) {
      professorId =
        activeContext.tipoUsuarioId ??
        null;
    }

    if (
      activeContext.tipoUsuario ===
      TipoUsuario.Clube
    ) {
      clubeId =
        activeContext.tipoUsuarioId ??
        null;
    }

    if (
      activeContext.tipoUsuario ===
      TipoUsuario.Escolinha
    ) {
      escolinhaId =
        activeContext.tipoUsuarioId ??
        null;
    }
  }

  return {
    userId,

    isAdmin,

    activeContext,

    papelAtivo:
      activeContext.tipoUsuario,

    clubeId,
    escolinhaId,
    professorId,
  };
}

async function podeAcessarTurma(
  req: AuthenticatedRequest,
  turmaId: string
) {
  const contexto =
    await buscarContextoUsuarioLogado(req);

  if (!contexto) {
    return {
      autorizado: false,
      turma: null,
    };
  }

  const podeGerenciar =
    await canPermission(
      contexto.userId,
      "GERENCIAR_TURMA",
    );

  if (!podeGerenciar) {
    return {
      autorizado: false,
      turma: null,
    };
  }

  const turma =
    await prisma.turma.findUnique({
      where: {
        id: turmaId,
      },

      select: {
        id: true,
        ativo: true,
        clubeId: true,
        escolinhaId: true,

        professores: {
          select: {
            professorId: true,
          },
        },
      },
    });

  if (!turma || turma.ativo === false) {
    return {
      autorizado: false,
      turma: null,
    };
  }

  const autorizado =
    contexto.isAdmin ||

    (
      Boolean(contexto.clubeId) &&
      turma.clubeId === contexto.clubeId
    ) ||

    (
      Boolean(contexto.escolinhaId) &&
      turma.escolinhaId === contexto.escolinhaId
    ) ||

    (
      Boolean(contexto.professorId) &&
      turma.professores.some(
        item =>
          item.professorId ===
          contexto.professorId
      )
    );

  return {
    autorizado,
    turma,
    contexto,
  };
}

async function buscarUsuarioIdsPermitidosNaTurma(
  turmaId: string
): Promise<Set<string>> {
  const turma =
    await prisma.turma.findUnique({
      where: {
        id: turmaId,
      },

      select: {
        clubeId: true,
        escolinhaId: true,

        professores: {
          select: {
            professorId: true,
          },
        },
      },
    });

  if (!turma) {
    return new Set();
  }

  const professorIds =
    turma.professores
      .map(
        (item) =>
          item.professorId
      )
      .filter(Boolean);

  const vinculosDiretos: any[] = [];

  if (turma.clubeId) {
    vinculosDiretos.push({
      clubeId:
        turma.clubeId,
    });
  }

  if (turma.escolinhaId) {
    vinculosDiretos.push({
      escolinhaId:
        turma.escolinhaId,
    });
  }

  const relacoesPermitidas: any[] = [];

  if (turma.clubeId) {
    relacoesPermitidas.push({
      clubeId:
        turma.clubeId,
    });
  }

  if (turma.escolinhaId) {
    relacoesPermitidas.push({
      escolinhaId:
        turma.escolinhaId,
    });
  }

  if (professorIds.length > 0) {
    relacoesPermitidas.push({
      professorId: {
        in: professorIds,
      },
    });
  }

  if (relacoesPermitidas.length > 0) {
    vinculosDiretos.push({
      relacoesTreinamento: {
        some: {
          atletaId: {
            not: null,
          },

          ativo: true,
          encerradoEm: null,

          OR:
            relacoesPermitidas,
        },
      },
    });
  }

  if (vinculosDiretos.length === 0) {
    return new Set();
  }

  const atletas =
    await prisma.atleta.findMany({
      where: {
        OR: vinculosDiretos,
      },

      select: {
        usuarioId: true,
      },
    });

  return new Set(
    atletas
      .map(
        (atleta) =>
          atleta.usuarioId
      )
      .filter(
        (id): id is string =>
          typeof id === "string" &&
          id.length > 0
      )
  );
}

export async function getAlunosTurma(req: AuthenticatedRequest, res: Response) {
  const { id } = req.params;

  const acesso =
    await podeAcessarTurma(req, id);

  if (!acesso.turma) {
    return res.status(404).json({
      error: "Turma não encontrada.",
    });
  }

  if (!acesso.autorizado) {
    return res.status(403).json({
      error:
        "Você não possui acesso a esta turma.",
    });
  }

  try {
    const usuarioLogadoId = String((req as any).userId || (req as any).userCtx?.id || "").trim();
    const turma = await prisma.turma.findUnique({
      where: { id },
      select: { id: true, clubeId: true, escolinhaId: true },
    });

    if (!turma) {
      return res.status(404).json({ error: "Turma não encontrada" });
    }

    const membros = await prisma.turmaUsuario.findMany({
      where: { turmaId: id },
      include: {
        usuario: { select: { id: true, nome: true, foto: true } },
      },
    });

    const usuarioIdsFromVinculo = membros.map((m) => m.usuarioId).filter(Boolean);

    const usuarioIdsTurma = Array.from(
      new Set(
        usuarioIdsFromVinculo
          .map(String)
          .map((id) => id.trim())
          .filter(Boolean)
      )
    );

    let disponiveis: Array<{
      atletaId: string | null;
      usuarioId: string;
      id: string;
      posicao: string | null;
      vinculado: boolean;
      vinculoTipo: string;
      vinculoProfessorId: string | null;
      usuario: { id: string; nome: string; foto: string | null };
    }> = [];

    const contextoAtual =
      await buscarContextoUsuarioLogado(
        req,
      );

    const professorIdLogado =
      contextoAtual?.professorId ??
      null;

    if (professorIdLogado) {
      const rels = await prisma.relacaoTreinamento.findMany({
        where: {
          professorId: professorIdLogado,
          ativo: true,
          encerradoEm: null,
        },
        select: {
          atleta: {
            select: {
              id: true,
              usuarioId: true,
              posicao: true,
              usuario: { select: { id: true, nome: true, foto: true } },
            },
          },
        },
        take: 2000,
      });

      const base = rels
        .map((r) => r.atleta)
        .filter((a): a is NonNullable<typeof a> => Boolean(a?.usuarioId));

      const map = new Map<string, typeof base[number]>();
      for (const a of base) map.set(String(a.usuarioId), a);

      disponiveis = Array.from(map.values()).map((a) => ({
        atletaId: String(a.id),
        usuarioId: String(a.usuarioId),
        id: String(a.id),
        posicao: (a.posicao as any) ?? null,
        vinculado: true,
        vinculoTipo: "RELACAO_PROFESSOR",
        vinculoProfessorId: professorIdLogado,
        usuario: {
          id: String(a.usuario?.id ?? a.usuarioId),
          nome: String(a.usuario?.nome ?? "Atleta"),
          foto: (a.usuario?.foto ?? null) as any,
        },
      }));
    }

    const usuarioIdsTodos = Array.from(
      new Set([...usuarioIdsTurma, ...disponiveis.map((d) => d.usuarioId)].map(String))
    ).filter(Boolean);

    const ownerClubeId = turma.clubeId ? String(turma.clubeId) : null;
    const ownerEscolinhaId = turma.escolinhaId ? String(turma.escolinhaId) : null;

    type VinculoTipo =
      | "CLUBE"
      | "ESCOLINHA"
      | "RELACAO_INSTITUICAO"
      | "RELACAO_PROFESSOR"
      | "NENHUM";

    type VinculoInfo = {
      vinculado: boolean;
      tipo: VinculoTipo;
      professorId?: string | null;
    };

    const vinculoByUsuarioId = new Map<string, VinculoInfo>();

    if (!ownerClubeId && !ownerEscolinhaId) {
      for (const uid of usuarioIdsTodos) {
        const isDisponivel = disponiveis.some((d) => d.usuarioId === uid);
        vinculoByUsuarioId.set(uid, {
          vinculado: isDisponivel, 
          tipo: isDisponivel ? "RELACAO_PROFESSOR" : "NENHUM",
          professorId: isDisponivel ? professorIdLogado : null,
        });
      }
    } else {
      const professorIdsDaInstituicao = new Set<string>();

      const profsDiretos = await prisma.professor.findMany({
        where: {
          OR: [
            ...(ownerClubeId ? [{ clubeId: ownerClubeId }] : []),
            ...(ownerEscolinhaId ? [{ escolinhaId: ownerEscolinhaId }] : []),
          ],
        },
        select: { id: true },
      });
      profsDiretos.forEach((p) => professorIdsDaInstituicao.add(String(p.id)));

      if (ownerClubeId) {
        const profClubes = await prisma.professorClube.findMany({
          where: { clubeId: ownerClubeId },
          select: { professorId: true },
        });
        profClubes.forEach((p) => professorIdsDaInstituicao.add(String(p.professorId)));
      }

      if (ownerEscolinhaId) {
        const profEscolinhas = await prisma.professorEscolinha.findMany({
          where: { escolinhaId: ownerEscolinhaId },
          select: { professorId: true },
        });
        profEscolinhas.forEach((p) => professorIdsDaInstituicao.add(String(p.professorId)));
      }

      const professorIdsArr = Array.from(professorIdsDaInstituicao);

      if (usuarioIdsTodos.length) {
        const atletasParaChecar = await prisma.atleta.findMany({
          where: { usuarioId: { in: usuarioIdsTodos } },
          select: {
            usuarioId: true,
            clubeId: true,
            escolinhaId: true,
            relacoesTreinamento: {
              where: {
                ativo: true,
                encerradoEm: null,
                OR: [
                  ...(ownerClubeId ? [{ clubeId: ownerClubeId }] : []),
                  ...(ownerEscolinhaId ? [{ escolinhaId: ownerEscolinhaId }] : []),
                  ...(professorIdsArr.length ? [{ professorId: { in: professorIdsArr } }] : []),
                ],
              },
              select: { professorId: true, clubeId: true, escolinhaId: true },
              take: 50,
            },
          },
        });

        for (const a of atletasParaChecar) {
          const uid = String(a.usuarioId);

          const directClube = ownerClubeId && a.clubeId === ownerClubeId;
          const directEscolinha = ownerEscolinhaId && a.escolinhaId === ownerEscolinhaId;

          if (directClube) {
            vinculoByUsuarioId.set(uid, { vinculado: true, tipo: "CLUBE" });
            continue;
          }
          if (directEscolinha) {
            vinculoByUsuarioId.set(uid, { vinculado: true, tipo: "ESCOLINHA" });
            continue;
          }

          const relacaoInstituicao = (a.relacoesTreinamento ?? []).find((r) => {
            const rClubeOk = ownerClubeId && r.clubeId === ownerClubeId;
            const rEscolinhaOk = ownerEscolinhaId && r.escolinhaId === ownerEscolinhaId;
            return Boolean(rClubeOk || rEscolinhaOk);
          });

          if (relacaoInstituicao) {
            vinculoByUsuarioId.set(uid, { vinculado: true, tipo: "RELACAO_INSTITUICAO" });
            continue;
          }

          const relacaoProfessor = (a.relacoesTreinamento ?? []).find((r) => {
            if (!r.professorId) return false;
            return professorIdsDaInstituicao.has(String(r.professorId));
          });

          if (relacaoProfessor) {
            vinculoByUsuarioId.set(uid, {
              vinculado: true,
              tipo: "RELACAO_PROFESSOR",
              professorId: relacaoProfessor.professorId ? String(relacaoProfessor.professorId) : null,
            });
            continue;
          }

          vinculoByUsuarioId.set(uid, { vinculado: false, tipo: "NENHUM" });
        }
      }

      for (const uid of usuarioIdsTodos) {
        if (!vinculoByUsuarioId.has(uid)) {
          vinculoByUsuarioId.set(uid, { vinculado: false, tipo: "NENHUM" });
        }
      }
    }

    const atletas = usuarioIdsTodos.length
      ? await prisma.atleta.findMany({
          where: { usuarioId: { in: usuarioIdsTodos } },
          select: { id: true, usuarioId: true, posicao: true },
        })
      : [];

    const atletaByUsuarioId = new Map(
      atletas.map((a) => [String(a.usuarioId), { atletaId: String(a.id), posicao: (a.posicao as any) ?? null }])
    );

    const usuarios = usuarioIdsTodos.length
      ? await prisma.usuario.findMany({
          where: { id: { in: usuarioIdsTodos } },
          select: { id: true, nome: true, foto: true },
        })
      : [];

    const usuarioById = new Map(usuarios.map((u) => [String(u.id), u]));

    const alunos = usuarioIdsTodos.map((usuarioId) => {
      const atletaInfo = atletaByUsuarioId.get(usuarioId) ?? null;
      const u = usuarioById.get(usuarioId) ?? null;

      const vinc = vinculoByUsuarioId.get(usuarioId) ?? {
        vinculado: false,
        tipo: "NENHUM" as const,
        professorId: null,
      };

      return {
        atletaId: atletaInfo?.atletaId ?? null,
        usuarioId,
        id: atletaInfo?.atletaId ?? usuarioId,
        posicao: atletaInfo?.posicao ?? null,
        vinculado: vinc.vinculado,
        vinculoTipo: vinc.tipo,
        vinculoProfessorId: vinc.professorId ?? null,
        inTurma: usuarioIdsTurma.includes(usuarioId),
        usuario: {
          id: u?.id ?? usuarioId,
          nome: u?.nome ?? "Atleta",
          foto: (u?.foto ?? null) as any,
        },
      };
    });

    const naoVinculadosUsuarioIds =
      alunos
        .filter(
          (aluno) =>
            aluno.inTurma &&
            !aluno.vinculado
        )
        .map(
          (aluno) =>
            aluno.usuarioId
        );

    if (
      naoVinculadosUsuarioIds.length > 0
    ) {
      await prisma.turmaUsuario.deleteMany({
        where: {
          turmaId: id,

          usuarioId: {
            in:
              naoVinculadosUsuarioIds,
          },
        },
      });
    }

    const removidosSet = new Set(
      naoVinculadosUsuarioIds
    );

    const usuarioIdsTurmaValidos =
      usuarioIdsTurma.filter(
        (usuarioId) =>
          !removidosSet.has(usuarioId)
      );

    const alunosVinculados =
      alunos.filter(
        (aluno) =>
          aluno.vinculado === true
      );
      
    return res.json({
      alunos: alunosVinculados,
      usuarioIds:
        usuarioIdsTurmaValidos,
      atletaIds:
        alunosVinculados
          .filter(
            (aluno) =>
              aluno.inTurma === true
          )
          .map(
            (aluno) =>
              aluno.atletaId
          )
          .filter(Boolean),
      naoVinculadosUsuarioIds,
      disponiveis:
        disponiveis.filter(
          (atleta) =>
            atleta.vinculado === true
        ),

      usuarioIdsTodos:
        alunosVinculados.map(
          (aluno) =>
            aluno.usuarioId
        ),
    });
  } catch (e) {
    console.error("[turmas] erro ao buscar alunos da turma", id, e);
    return res.status(500).json({ error: "Erro interno ao buscar alunos" });
  }
}

export async function obterAlunosTurma(req: Request, res: Response) {
  const { id } = req.params;

  const membros = await prisma.turmaUsuario.findMany({
    where: { turmaId: id },
    select: { usuarioId: true },
  });

  const usuarioIds = membros.map((m) => m.usuarioId).filter(Boolean);

  const atletas = usuarioIds.length
    ? await prisma.atleta.findMany({
        where: { usuarioId: { in: usuarioIds } },
        select: { id: true, usuarioId: true },
      })
    : [];

  const atletaIds = atletas.map((a) => a.id);

  return res.json({ usuarioIds, atletaIds });
}

export async function listarMinhasTurmas(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const contexto =
      await buscarContextoUsuarioLogado(
        req,
      );

    if (!contexto) {
      return res.status(401).json({
        error:
          "Não autenticado.",
      });
    }

    const tipoUsuarioId =
      contexto.clubeId ??
      contexto.escolinhaId ??
      contexto.professorId ??
      null;

    if (!tipoUsuarioId) {
      return res.json({
        items: [],
      });
    }

    const turmas =
      await prisma.turma.findMany({
        where: {
          ativo: true,

          OR: [
            {
              clubeId: tipoUsuarioId,
            },
            {
              escolinhaId: tipoUsuarioId,
            },
            {
              professores: {
                some: {
                  professorId:
                    tipoUsuarioId,
                },
              },
            },
          ],
        },

        select: {
          id: true,
          nome: true,
          categoria: true,
          descricao: true,
          ativo: true,
          clubeId: true,
          escolinhaId: true,
          vagas: true,

          clube: {
            select: {
              id: true,
              nome: true,
            },
          },

          escolinha: {
            select: {
              id: true,
              nome: true,
            },
          },

          professores: {
            select: {
              professor: {
                select: {
                  id: true,
                  nome: true,
                  fotoUrl: true,

                  usuario: {
                    select: {
                      nomeDeUsuario:
                        true,
                    },
                  },
                },
              },
            },
          },

          _count: {
            select: {
              membros: true,
            },
          },
        },

        orderBy: [
          {
            nome: "asc",
          },
          {
            createdAt: "asc",
          },
        ],
      });

    const items = turmas.map((turma) => {
      const profsRaw = (
        turma.professores ?? []
      )
        .map(
          (turmaProfessor) =>
            turmaProfessor.professor
        )
        .filter(Boolean) as Array<{
        id: string;
        nome: string;
        usuario: {
          nome: string;
        } | null;
      }>;

      const professores =
        uniqById(profsRaw);

      const professorNomes =
        professores
          .map(
            (professor) =>
              professor.usuario?.nome?.trim() ||
              professor.nome?.trim()
          )
          .filter(
            (nome): nome is string =>
              Boolean(nome)
          );

      let origemTipo:
        | "Clube"
        | "Escolinha"
        | "Professor" = "Professor";

      let origemNome =
        professorNomes.join(", ") ||
        "Professor";

      if (turma.clube) {
        origemTipo = "Clube";
        origemNome = turma.clube.nome;
      } else if (turma.escolinha) {
        origemTipo = "Escolinha";
        origemNome =
          turma.escolinha.nome;
      }

      return {
        id: turma.id,
        nome: turma.nome,
        categoria:
          turma.categoria ?? null,
        descricao:
          turma.descricao ?? null,
        ativo: turma.ativo,

        professorIds:
          professores.map(
            (professor) =>
              professor.id
          ),

        professorNomes,
        professorNome:
          professorNomes.join(", ") ||
          null,

        alunosCount:
          turma._count.membros,
        vagas:
          turma.vagas ?? null,

        origemTipo,
        origemNome,
      };
    });

    return res.json({
      items,
    });
  } catch (error) {
    console.error(
      "[listarMinhasTurmas] erro:",
      error
    );

    return res.status(500).json({
      error: "Erro ao listar turmas",
    });
  }
}

export async function listarTurmas(req: AuthenticatedRequest, res: Response) {
  try {
    const contexto =
      await buscarContextoUsuarioLogado(
        req
      );

    if (!contexto) {
      return res.status(401).json({
        message:
          "Não autenticado.",
      });
    }
    const ownerTipoRaw = req.query.ownerTipo ? String(req.query.ownerTipo).trim() : "";
    const ownerIdRaw = req.query.ownerId ? String(req.query.ownerId).trim() : "";
    const professorId = req.query.professorId
      ? String(req.query.professorId).trim()
      : undefined;

    if ((!ownerTipoRaw || !ownerIdRaw) && !professorId) {
      return res.status(400).json({
        message: "Informe ownerTipo + ownerId OU professorId",
      });
    }

    const where: any = {
      ativo: true,
    };
    const ownerTipoNorm = ownerTipoRaw.toLowerCase();

    if (!contexto.isAdmin) {
      if (
        ownerTipoNorm ===
          "clube" &&
        ownerIdRaw &&
        contexto.clubeId !==
          ownerIdRaw
      ) {
        return res.status(403).json({
          code:
            "ACTIVE_CONTEXT_MISMATCH",

          message:
            "Troque para o contexto deste clube para acessar suas turmas.",
        });
      }

      if (
        ownerTipoNorm ===
          "escolinha" &&
        ownerIdRaw &&
        contexto.escolinhaId !==
          ownerIdRaw
      ) {
        return res.status(403).json({
          code:
            "ACTIVE_CONTEXT_MISMATCH",

          message:
            "Troque para o contexto desta escolinha para acessar suas turmas.",
        });
      }

      if (
        professorId &&
        !ownerIdRaw &&
        contexto.professorId !==
          professorId
      ) { 
        return res.status(403).json({
          code:
            "ACTIVE_CONTEXT_MISMATCH",

          message:
            "Troque para o perfil Professor correspondente para acessar estas turmas.",
        });
      }
    }

    if (ownerTipoRaw && ownerIdRaw) {
      if (ownerTipoNorm === "clube") where.clubeId = ownerIdRaw;
      else if (ownerTipoNorm === "escolinha") where.escolinhaId = ownerIdRaw;
      else {
        return res.status(400).json({
          message: "ownerTipo deve ser Clube ou Escolinha",
        });
      }
    }

    if (professorId) {
      where.professores = { some: { professorId } };
    }

    const rows = await prisma.turma.findMany({
      where,
      include: {
        professores: {
          include: {
            professor: {
              select: { id: true, nome: true },
            },
          },
        },
        _count: { select: { membros: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const items = rows.map((t) => {
      const profsRaw = (t.professores ?? [])
        .map((tp) => tp?.professor ?? null)
        .filter((p): p is { id: string; nome: string } => Boolean(p?.id));

      const profs = uniqById(profsRaw);

      const ownerTipo =
        t.clubeId
          ? "Clube"
          : t.escolinhaId
          ? "Escolinha"
          : null;

      const ownerId =
        t.clubeId ??
        t.escolinhaId ??
        null;

      return {
        id: t.id,
        nome: t.nome,
        vagas:
          t.vagas ?? null,
        categoria:
          t.categoria,
        descricao:
          (t as any).descricao ??
          null,
        professorIds:
          profs.map(
            (professor) =>
              professor.id
          ),
        professorNomes:
          profs.map(
            (professor) =>
              professor.nome
          ),
        professorNome:
          profs
            .map(
              (professor) =>
                professor.nome
            )
            .join(", ") ||
          null,
        alunosCount:
          t._count.membros,
        ownerTipo,
        ownerId,
        criadoPorProfessorId:
          !ownerId &&
          professorId
            ? professorId
            : null,
      };
    });

    return res.json(items);
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar turmas");
  }
}

export async function listarTurmasComoProfessor(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const contexto =
      await buscarContextoUsuarioLogado(
        req,
      );

    if (!contexto) {
      return res.status(401).json({
        message:
          "Não autenticado",
      });
    }

    if (
      !contexto.professorId
    ) {
      return res.status(200).json({
        items: [],
      });
    }

    const professorId =
      contexto.professorId;

    const rows = await prisma.turma.findMany({
      where: {
        professores: {
          some: { professorId },
        },
        ativo: true,
      },
      include: {
        professores: {
          include: { professor: { select: { id: true, nome: true } } },
        },
        _count: { select: { membros: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const items = rows.map((t) => {
      const profsRaw = (t.professores ?? [])
        .map((tp) => tp?.professor ?? null)
        .filter((p): p is { id: string; nome: string } => Boolean(p?.id));

      const profs = uniqById(profsRaw);
      const ownerTipo = t.clubeId ? "Clube" : t.escolinhaId ? "Escolinha" : null;
      const ownerId = t.clubeId ?? t.escolinhaId ?? null;

      return {
        id: t.id,
        nome: t.nome,
        vagas:
          t.vagas ?? null,
        categoria: t.categoria ?? null,
        descricao: (t as any).descricao ?? null,
        professorIds: profs.map((p) => p.id),
        professorNomes: profs.map((p) => p.nome),
        professorNome: profs.map((p) => p.nome).join(", ") || null,
        alunosCount: t._count.membros,
        ownerTipo,
        ownerId,
        criadoPorProfessorId: !ownerId ? professorId : null,
      };
    });

    return res.json({ items });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar turmas do professor");
  }
}

export async function criarTurma(
  req: AuthenticatedRequest,
  res: Response,
) {
  try {
    const userId =
      String(
        req.userId ||
          (req as any)
            .userCtx?.id ||
          (req as any)
            .user?.id ||
          "",
      ).trim();

    if (!userId) {
      return res.status(401).json({
        message:
          "Não autenticado.",
      });
    }

    const podeCriarTurma =
      await canPermission(
        userId,
        "GERENCIAR_TURMA",
      );

    if (!podeCriarTurma) {
      return res.status(403).json({
        code:
          "PERMISSION_DENIED",

        permission:
          "GERENCIAR_TURMA",

        message:
          "Seu perfil ativo não pode criar turmas.",
      });
    }

    const contexto =
      await buscarContextoUsuarioLogado(
        req,
      );

    if (!contexto) {
      return res.status(403).json({
        message:
          "Não foi possível identificar seu perfil ativo.",
      });
    }

    const {
      ownerTipo,
      ownerId,
      nome,
      descricao,
      categoria,
      professorId,
      atletaIds,
      usuarioIds,
      vagas,
    } = req.body || {};

    let ownerTipoEfetivo:
      | "Clube"
      | "Escolinha"
      | null = null;

    let ownerIdEfetivo:
      string | null = null;

    if (contexto.isAdmin) {
      if (
        ownerTipo === "Clube" &&
        ownerId
      ) {
        ownerTipoEfetivo =
          "Clube";

        ownerIdEfetivo =
          String(ownerId);
      }

      if (
        ownerTipo === "Escolinha" &&
        ownerId
      ) {
        ownerTipoEfetivo =
          "Escolinha";

        ownerIdEfetivo =
          String(ownerId);
      }
    } else if (contexto.clubeId) {
      ownerTipoEfetivo =
        "Clube";

      ownerIdEfetivo =
        contexto.clubeId;
    } else if (
      contexto.escolinhaId
    ) {
      ownerTipoEfetivo =
        "Escolinha";

      ownerIdEfetivo =
        contexto.escolinhaId;
    }

    if (!nome) {
      return res.status(400).json({
        message: "nome é obrigatório",
      });
    }

    let vagasNormalizadas:
      number | null = null;

    if (
      vagas !== undefined &&
      vagas !== null &&
      vagas !== ""
    ) {
      const numero =
        Number(vagas);

      if (
        !Number.isInteger(numero) ||
        numero <= 0
      ) {
        return res.status(400).json({
          message:
            "A quantidade de vagas deve ser um número inteiro maior que zero.",
        });
      }

      vagasNormalizadas =
        numero;
    }

    const usuarioLogadoId = String((req as any).userId || (req as any).userCtx?.id || "").trim();

    let professorIds: string[] = Array.isArray(req.body?.professorIds)
      ? req.body.professorIds.map(String).filter(Boolean)
      : professorId
        ? [String(professorId)]
        : [];

    if (
      !ownerTipoEfetivo &&
      !ownerIdEfetivo &&
      !contexto.isAdmin
    ) {
      if (
        !contexto.professorId
      ) {
        return res.status(403).json({
          message:
            "Apenas um perfil Professor pode criar uma turma independente.",
        });
      }

      professorIds = [
        contexto.professorId,
      ];
    }

    if (
      !ownerTipoEfetivo &&
      !ownerIdEfetivo &&
      professorIds.length === 0
    ) {
      return res.status(400).json({
        message: "Não foi possível identificar o professor para criar a turma.",
      });
    }

    const data: any = {
      nome: String(nome).trim(),
      categoria: parseCategoriasTurma(categoria),
      vagas: vagasNormalizadas,
    };

    if (descricao !== undefined) {
      data.descricao = String(descricao || "").trim() || null;
    }

    if (
      ownerTipoEfetivo &&
      ownerIdEfetivo
    ) {
      if (
        ownerTipoEfetivo ===
        "Clube"
      ) {
        data.clubeId =
          ownerIdEfetivo;

        data.organizacaoId =
          await obterOrganizacaoIdPorLegado({
            tipo:
              "CLUBE",

            ownerId:
              ownerIdEfetivo,
          });
      } else {
        data.escolinhaId =
          ownerIdEfetivo;

        data.organizacaoId =
          await obterOrganizacaoIdPorLegado({
            tipo:
              "ESCOLINHA",

            ownerId:
              ownerIdEfetivo,
          });
      }
    }

    let usuarioIdsFinal: string[] = [];

    if (Array.isArray(usuarioIds)) {
      usuarioIdsFinal.push(
        ...usuarioIds.map(String).filter((x) => x && x.trim())
      );
    }

    if (Array.isArray(atletaIds) && atletaIds.length) {
      const atletas = await prisma.atleta.findMany({
        where: { id: { in: atletaIds.map(String) } },
        select: { usuarioId: true },
      });

      usuarioIdsFinal.push(
        ...atletas
          .map((a) => a.usuarioId)
          .filter((id): id is string => Boolean(id))
      );
    }

    usuarioIdsFinal = Array.from(new Set(usuarioIdsFinal));

    if (
      vagasNormalizadas != null &&
      usuarioIdsFinal.length >
        vagasNormalizadas
    ) {
      return res.status(400).json({
        code: "TURMA_LOTADA",

        message:
          `A turma possui ${vagasNormalizadas} vagas, ` +
          `mas foram informados ${usuarioIdsFinal.length} participantes.`,
      });
    }

    if (
      professorIds.length > 0
    ) {
      const professores =
        await prisma.professor.findMany({
          where: {
            id: {
              in:
                professorIds,
            },
          },

          select: {
            id: true,
            usuarioId: true,
          },
        });

      if (
        professores.length !==
        professorIds.length
      ) {
        return res.status(400).json({
          message:
            "Existe professor inválido na seleção.",
        });
      }

      const papeisValidos =
        await Promise.all(
          professores.map(
            async (
              professor
            ) => {
              if (
                !professor.usuarioId
              ) {
                return false;
              }

              return hasRole(
                professor.usuarioId,
                TipoUsuario.Professor
              );
            }
          )
        );

      if (
        papeisValidos.some(
          (ativo) =>
            !ativo
        )
      ) {
        return res.status(409).json({
          code:
            "PROFESSOR_ROLE_INACTIVE",

          message:
            "Um dos professores selecionados não possui o papel Professor ativo.",
        });
      }

      if (
        ownerTipoEfetivo ===
          "Clube" &&
        ownerIdEfetivo
      ) {
        const vinculados =
          await prisma.professorClube.findMany({
            where: {
              clubeId:
                ownerIdEfetivo,

              professorId: {
                in:
                  professorIds,
              },
            },

            select: {
              professorId:
                true,
            },
          });

        const idsPermitidos =
          new Set(
            vinculados.map(
              (vinculo) =>
                vinculo.professorId
            )
          );

        if (
          professorIds.some(
            (id) =>
              !idsPermitidos.has(id)
          )
        ) {
          return res.status(403).json({
            code:
              "PROFESSOR_NOT_LINKED",

            message:
              "Um dos professores não está vinculado a este clube.",
          });
        }
      }

      if (
        ownerTipoEfetivo ===
          "Escolinha" &&
        ownerIdEfetivo
      ) {
        const vinculados =
          await prisma.professorEscolinha.findMany({
            where: {
              escolinhaId:
                ownerIdEfetivo,

              professorId: {
                in:
                  professorIds,
              },
            },

            select: {
              professorId:
                true,
            },
          });

        const idsPermitidos =
          new Set(
            vinculados.map(
              (vinculo) =>
                vinculo.professorId
            )
          );

        if (
          professorIds.some(
            (id) =>
              !idsPermitidos.has(id)
          )
        ) {
          return res.status(403).json({
            code:
              "PROFESSOR_NOT_LINKED",

            message:
              "Um dos professores não está vinculado a esta escolinha.",
          });
        }
      }
    }

    const turma =
      await prisma.turma.create({
        data,
      });

    if (professorIds.length) {
      await prisma.turmaProfessor.createMany({
        data: professorIds.map(
          (pid) => ({
            turmaId: turma.id,
            professorId: pid,
          })
        ),

        skipDuplicates: true,
      });
    }

    if (usuarioIdsFinal.length) {
      await prisma.turmaUsuario.createMany({
        data: usuarioIdsFinal.map(
          (uid) => ({
            turmaId: turma.id,
            usuarioId: uid,
          })
        ),

        skipDuplicates: true,
      });
    }

    return res.status(201).json({
      id: turma.id,
      totalMembros: usuarioIdsFinal.length,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar turma");
  }
}

export async function updateTurma(req: AuthenticatedRequest, res: Response) {
  try {
    const { id } = req.params;

    const acesso =
      await podeAcessarTurma(req, id);

    if (!acesso.turma) {
      return res.status(404).json({
        message: "Turma não encontrada.",
      });
    }

    if (!acesso.autorizado) {
      return res.status(403).json({
        message:
          "Você não pode editar esta turma.",
      });
    }

    const {
      nome,
      categoria,
      descricao,
      ativo,
      vagas,
    } = req.body as Partial<{
      nome: string;
      categoria:
        string | string[];
      descricao: string;
      ativo: boolean;
      vagas:
        number | string | null;
    }>;

    const data: any = {};
    if (vagas !== undefined) {
      if (
        vagas === null ||
        vagas === ""
      ) {
        data.vagas =
          null;
      } else {
        const numero =
          Number(vagas);

        if (
          !Number.isInteger(numero) ||
          numero <= 0
        ) {
          return res.status(400).json({
            message:
              "A quantidade de vagas deve ser um número inteiro maior que zero.",
          });
        }

        const membrosAtuais =
          await prisma.turmaUsuario.count({
            where: {
              turmaId: id,
            },
          });

        if (
          numero <
          membrosAtuais
        ) {
          return res.status(400).json({
            message:
              `A turma já possui ${membrosAtuais} participantes. O limite não pode ser menor que isso.`,
          });
        }

        data.vagas =
          numero;
      }
    }
    if (nome !== undefined) data.nome = nome;
    if (categoria !== undefined) data.categoria = parseCategoriasTurma(categoria);
    if (descricao !== undefined) data.descricao = descricao;
    if (ativo !== undefined) data.ativo = Boolean(ativo);

    const up = await prisma.turma.update({ where: { id }, data });
    res.json(up);
  } catch (e: any) {
    sendError(res, e, "Falha ao atualizar turma");
  }
}

export async function setProfessoresTurma(req: AuthenticatedRequest, res: Response) {
  try {
    const turmaId = String(req.params.id);

    const acesso =
      await podeAcessarTurma(
        req,
        turmaId
      );

    if (!acesso.turma) {
      return res.status(404).json({
        message: "Turma não encontrada.",
      });
    }

    if (!acesso.autorizado) {
      return res.status(403).json({
        message:
          "Você não pode atribuir professores nesta turma.",
      });
    }

    const professorIds: string[] = Array.isArray(req.body?.professorIds)
      ? req.body.professorIds.map(String).filter(Boolean)
      : [];

    if (
      professorIds.length > 0
    ) {
      const professores =
        await prisma.professor.findMany({
          where: {
            id: {
              in:
                professorIds,
            },
          },

          select: {
            id: true,
            usuarioId: true,
          },
        });

      if (
        professores.length !==
        professorIds.length
      ) {
        return res.status(400).json({
          message:
            "Existe professor inválido na seleção.",
        });
      }

      const papeisValidos =
        await Promise.all(
          professores.map(
            async (
              professor
            ) => {
              if (
                !professor.usuarioId
              ) {
                return false;
              }

              return hasRole(
                professor.usuarioId,
                TipoUsuario.Professor
              );
            }
          )
        );

      const professorInativo =
        papeisValidos.some(
          (ativo) =>
            !ativo
        );

      if (professorInativo) {
        return res.status(409).json({
          code:
            "PROFESSOR_ROLE_INACTIVE",

          message:
            "Um dos professores selecionados não possui o papel Professor ativo.",
        });
      }

      if (
        acesso.turma.clubeId
      ) {
        const vinculados =
          await prisma.professorClube.findMany({
            where: {
              clubeId:
                acesso.turma.clubeId,

              professorId: {
                in:
                  professorIds,
              },
            },

            select: {
              professorId:
                true,
            },
          });

        const permitidos =
          new Set(
            vinculados.map(
              (item) =>
                item.professorId
            )
          );

        if (
          professorIds.some(
            (id) =>
              !permitidos.has(id)
          )
        ) {
          return res.status(403).json({
            code:
              "PROFESSOR_NOT_LINKED",

            message:
              "Um dos professores não está vinculado a este clube.",
          });
        }
      }

      if (
        acesso.turma.escolinhaId
      ) {
        const vinculados =
          await prisma.professorEscolinha.findMany({
            where: {
              escolinhaId:
                acesso.turma.escolinhaId,

              professorId: {
                in:
                  professorIds,
              },
            },

            select: {
              professorId:
                true,
            },
          });

        const permitidos =
          new Set(
            vinculados.map(
              (item) =>
                item.professorId
            )
          );

        if (
          professorIds.some(
            (id) =>
              !permitidos.has(id)
          )
        ) {
          return res.status(403).json({
            code:
              "PROFESSOR_NOT_LINKED",

            message:
              "Um dos professores não está vinculado a esta escolinha.",
          });
        }
      }
    }

    await prisma.$transaction([
      prisma.turmaProfessor.deleteMany({ where: { turmaId } }),
      ...(professorIds.length
        ? [prisma.turmaProfessor.createMany({
            data: professorIds.map((professorId) => ({ turmaId, professorId })),
            skipDuplicates: true,
          })]
        : []),
    ]);

    return res.json({ ok: true, turmaId, total: professorIds.length });
  } catch (e: any) {
    return sendError(res, e, "Falha ao atribuir professores");
  }
}

export async function deleteTurma(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const { id } = req.params;

    const acesso =
      await podeAcessarTurma(req, id);

    if (!acesso.turma) {
      return res.status(404).json({
        message: "Turma não encontrada.",
      });
    }

    if (!acesso.autorizado) {
      return res.status(403).json({
        message:
          "Você não pode remover esta turma.",
      });
    }

    await prisma.$transaction([
      prisma.turma.update({
        where: {
          id,
        },
        data: {
          ativo: false,
        },
      }),

      prisma.elenco.updateMany({
        where: {
          turmaId: id,
          ativo: true,
        },
        data: {
          ativo: false,
        },
      }),
    ]);

    return res.json({
      ok: true,
      id,
    });
  } catch (error: any) {
    return sendError(
      res,
      error,
      "Falha ao remover turma"
    );
  }
}

export async function professoresDisponiveis(req: Request, res: Response) {
  try {
    const { ownerTipo, ownerId } = req.query as { ownerTipo?: "Escolinha" | "Clube"; ownerId?: string };

    if (!ownerTipo || !ownerId) return res.status(400).json({ message: "Informe ownerTipo e ownerId" });

    const where: any = {};
    if (ownerTipo === "Escolinha") where.escolinhaId = ownerId;
    if (ownerTipo === "Clube") where.clubeId = ownerId;

    const profs = await prisma.professor.findMany({
      where,
      select: { id: true, nome: true, codigo: true, cref: true, usuarioId: true },
      orderBy: { nome: "asc" },
    });

    res.json({ items: profs });
  } catch (e: any) {
    sendError(res, e, "Falha ao listar professores");
  }
}

export async function substituirAlunosTurma(req: AuthenticatedRequest, res: Response) {
  const { id } = req.params;

  const acesso =
    await podeAcessarTurma(req, id);

  if (!acesso.turma) {
    return res.status(404).json({
      message: "Turma não encontrada.",
    });
  }

  if (!acesso.autorizado) {
    return res.status(403).json({
      message:
        "Você não pode alterar os alunos desta turma.",
    });
  }

  const usuarioIdsBrutos: unknown =
    req.body?.usuarioIds;

  const usuarioIdsRecebidos: string[] =
    Array.isArray(usuarioIdsBrutos)
      ? Array.from(
          new Set<string>(
            usuarioIdsBrutos
              .map((valor: unknown) =>
                String(valor).trim()
              )
              .filter(
                (usuarioId: string) =>
                  usuarioId.length > 0
              )
          )
        )
      : [];

  const usuarioIdsPermitidos =
    await buscarUsuarioIdsPermitidosNaTurma(
      id
    );

  const usuarioIdsInvalidos =
    usuarioIdsRecebidos.filter(
      (usuarioId) =>
        !usuarioIdsPermitidos.has(
          usuarioId
        )
    );

  if (
    usuarioIdsInvalidos.length > 0
  ) {
    return res.status(400).json({
      message:
        "Existem atletas que não possuem mais vínculo com o responsável da turma.",

      usuarioIdsInvalidos,
    });
  }

  const usuarioIds =
    usuarioIdsRecebidos;

  const turma = await prisma.turma.findUnique({ where: { id } });
  if (!turma) return res.status(404).json({ message: "Turma não encontrada" });

  if (
    turma.vagas != null &&
    usuarioIds.length > turma.vagas
  ) {
    return res.status(400).json({
      code: "TURMA_LOTADA",

      message:
        `Esta turma possui limite de ${turma.vagas} vagas. ` +
        `Você tentou adicionar ${usuarioIds.length} participantes.`,
    });
  }

  const atuais = await prisma.turmaUsuario.findMany({
    where: { turmaId: id },
    select: { usuarioId: true },
  });
  const atuaisSet = new Set(atuais.map(a => a.usuarioId));
  const novosSet  = new Set(usuarioIds.map(String));

  const paraRemover = [...atuaisSet].filter(u => !novosSet.has(u));
  const paraAdicionar = [...novosSet].filter(u => !atuaisSet.has(u));

  if (paraRemover.length === 0 && paraAdicionar.length === 0) {
    const total = await prisma.turmaUsuario.count({ where: { turmaId: id } });
    return res.json({ ok: true, added: 0, removed: 0, total });
  }

  await prisma.$transaction([
      ...paraRemover.map(u =>
      prisma.turmaUsuario.delete({
        where: { turmaId_usuarioId: { turmaId: id, usuarioId: u } },
      })
    ),
    ...paraAdicionar.map(u =>
      prisma.turmaUsuario.create({
        data: { turmaId: id, usuarioId: u },
      })
    ),
  ]);

  const total = await prisma.turmaUsuario.count({ where: { turmaId: id } });

  return res.json({
    ok: true,
    added: paraAdicionar.length,
    removed: paraRemover.length,
    total,
  });
}

export async function frequencia(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const turmaId = String(req.params.id || "").trim();
    if (!turmaId) return res.status(400).json({ message: "turmaId inválido" });

    const acesso =
      await podeAcessarTurma(
        req,
        turmaId,
      );

    if (!acesso.turma) {
      return res.status(404).json({
        message:
          "Turma não encontrada.",
      });
    }

    if (!acesso.autorizado) {
      return res.status(403).json({
        message:
          "Você não pode visualizar a frequência desta turma.",
      });
    }

    const year = Number(req.query.year || new Date().getFullYear());
    if (!Number.isFinite(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ message: "year inválido" });
    }

    const start = new Date(Date.UTC(year, 0, 1, 0, 0, 0));
    const end = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0));
    const membros = await prisma.turmaUsuario.findMany({
      where: { turmaId },
      select: { usuarioId: true },
    });

    const usuarioIds = membros.map((m) => String(m.usuarioId)).filter(Boolean);

    const atletas = usuarioIds.length
      ? await prisma.atleta.findMany({
          where: { usuarioId: { in: usuarioIds } },
          select: {
            id: true,
            usuarioId: true,
            nome: true,
            sobrenome: true,
            usuario: { select: { nome: true, foto: true } }, 
          },
        })
      : [];

    const atletaNomeByAtletaId = new Map<string, { nome: string; foto: string | null }>();

    for (const a of atletas) {
      const aid = String(a.id);

      const nomeBase = String(a.nome || a.usuario?.nome || "").trim();
      const sobrenomeBase = String(a.sobrenome || "").trim();
      const nome = [nomeBase, sobrenomeBase].filter(Boolean).join(" ").trim() || "Atleta";

      atletaNomeByAtletaId.set(aid, { nome, foto: (a.usuario?.foto ?? null) as any });
    }

    const agendados = await prisma.treinoAgendado.findMany({
      where: {
        turmaId,
        dataTreino: { gte: start, lt: end },
      },
      select: {
        id: true,
        atletaId: true,
        dataTreino: true,
      },
    });

    const agendadosIds = agendados.map((t) => String(t.id)).filter(Boolean);
    const realizadosTreinoAgendadoIds = new Set<string>();
    const contagemPorAtleta = new Map<string, number>();
    const realizadosPorMes = Array.from({ length: 12 }).map(() => 0);

    if (agendadosIds.length) {
      const submissoes = await prisma.submissaoTreino.findMany({
        where: {
          treinoAgendadoId: { in: agendadosIds },
          criadoEm: { gte: start, lt: end },
        },
        select: { treinoAgendadoId: true, atletaId: true, criadoEm: true },
      });

      for (const s of submissoes) {
        const tid = String(s.treinoAgendadoId || "");
        if (tid) realizadosTreinoAgendadoIds.add(tid);

        const aid = s.atletaId ? String(s.atletaId) : "";
        if (aid) contagemPorAtleta.set(aid, (contagemPorAtleta.get(aid) || 0) + 1);

        const m = new Date(s.criadoEm).getUTCMonth();
        if (m >= 0 && m < 12) realizadosPorMes[m] += 1;
      }
    }

    const agendadosPorMes = Array.from({ length: 12 }).map(() => 0);

    for (const a of agendados) {
      const d = a?.dataTreino ? new Date(a.dataTreino) : null;
      if (!d) continue;
      const m = d.getUTCMonth();
      if (m >= 0 && m < 12) agendadosPorMes[m] += 1;
    }

    const historicoMensal = Array.from({ length: 12 }).map((_, i) => ({
      mes: i + 1,
      agendados: agendadosPorMes[i],
      realizados: realizadosPorMes[i],
    }));

    const topAtletas = Array.from(contagemPorAtleta.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([atletaId, qtd]) => ({
        atletaId,
        qtd,
        nome: atletaNomeByAtletaId.get(atletaId)?.nome ?? "Atleta",
        foto: atletaNomeByAtletaId.get(atletaId)?.foto ?? null,
      }));

    return res.json({
      turmaId,
      year,
      totalAlunos: usuarioIds.length,
      totalAgendados: agendados.length,
      totalRealizados: realizadosTreinoAgendadoIds.size,
      topAtletas,
      historicoMensal,
    });
  } catch (e: any) {
    return sendError(res, e, "Falha ao carregar frequência.");
  }
}

export async function participarTurma(
  req: AuthenticatedRequest,
  res: Response
) {
  try {
    const turmaId =
      String(
        req.params.id || ""
      ).trim();

    const usuarioId =
      String(
        req.userId ||
          (req as any).user?.id ||
          ""
      ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",
        message:
          "Entre na FootEra para participar desta turma.",
      });
    }

    const contextoAtivo =
      await getActiveContext(
        usuarioId
      );

    const atletaAtivo =
      contextoAtivo?.kind ===
        "PERSONAL" &&
      contextoAtivo.tipoUsuario ===
        TipoUsuario.Atleta &&
      await hasRole(
        usuarioId,
        TipoUsuario.Atleta
      );

    if (!atletaAtivo) {
      return res.status(403).json({
        code:
          "ATLETA_ACTIVE_ROLE_REQUIRED",

        message:
          "Use seu perfil de Atleta para participar desta turma.",
      });
    }

    if (!turmaId) {
      return res.status(400).json({
        message:
          "ID da turma é obrigatório.",
      });
    }

    const [turma, atleta] =
      await Promise.all([
        prisma.turma.findFirst({
          where: {
            id: turmaId,
            ativo: true,
          },

          select: {
            id: true,
            vagas: true,
          },
        }),

        prisma.atleta.findUnique({
          where: {
            usuarioId,
          },

          select: {
            id: true,
          },
        }),
      ]);

    if (!turma) {
      return res.status(404).json({
        message:
          "Turma não encontrada.",
      });
    }

    if (!atleta) {
      return res.status(403).json({
        code: "ATLETA_REQUIRED",
        message:
          "Você precisa possuir um perfil de Atleta para participar desta turma.",
      });
    }

    const permitidos =
      await buscarUsuarioIdsPermitidosNaTurma(
        turmaId
      );

    if (
      !permitidos.has(
        usuarioId
      )
    ) {
      return res.status(403).json({
        code: "VINCULO_REQUIRED",
        message:
          "Você precisa possuir vínculo com o responsável desta turma para participar.",
      });
    }

    const membroExistente =
      await prisma.turmaUsuario.findUnique({
        where: {
          turmaId_usuarioId: {
            turmaId,
            usuarioId,
          },
        },

        select: {
          id: true,
        },
      });

    if (membroExistente) {
      const membrosCount =
        await prisma.turmaUsuario.count({
          where: {
            turmaId,
          },
        });

      return res.json({
        ok: true,
        participando: true,
        membrosCount,

        vagasDisponiveis:
          turma.vagas == null
            ? null
            : Math.max(
                0,
                turma.vagas -
                  membrosCount
              ),
      });
    }

    const membrosCountAtual =
      await prisma.turmaUsuario.count({
        where: {
          turmaId,
        },
      });

    if (
      turma.vagas != null &&
      membrosCountAtual >=
        turma.vagas
    ) {
      return res.status(409).json({
        code:
          "TURMA_LOTADA",

        message:
          "Esta turma está lotada.",
      });
    }

    await prisma.turmaUsuario.upsert({
      where: {
        turmaId_usuarioId: {
          turmaId,
          usuarioId,
        },
      },

      create: {
        turmaId,
        usuarioId,
      },

      update: {},
    });

    const membrosCount =
      await prisma.turmaUsuario.count({
        where: {
          turmaId,
        },
      });

    return res.status(201).json({
      ok: true,
      participando: true,
      membrosCount,
      vagasDisponiveis:
        turma.vagas == null
          ? null
          : Math.max(
              0,
              turma.vagas -
                membrosCount
            ),
    });
  } catch (error) {
    console.error(
      "[turma/participar]",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível participar da turma.",
    });
  }
}

export async function getTurmaPublica(
  req: Request & {
    user?: any;
    userId?: string;
  },
  res: Response
) {
  try {
    const id =
      String(
        req.params.id || ""
      ).trim();

    if (!id) {
      return res.status(400).json({
        error:
          "ID da turma é obrigatório.",
      });
    }

    const turma =
      await prisma.turma.findFirst({
        where: {
          id,
          ativo: true,
        },

        select: {
          id: true,
          nome: true,
          descricao: true,
          categoria: true,
          createdAt: true,
          vagas: true,
          clube: {
            select: {
              id: true,
              nome: true,
              logo: true,

              usuario: {
                select: {
                  nomeDeUsuario:
                    true,
                },
              },
            },
          },

          escolinha: {
            select: {
              id: true,
              nome: true,
              logo: true,

              usuario: {
                select: {
                  nomeDeUsuario:
                    true,
                },
              },
            },
          },

          professores: {
            take: 1,

            orderBy: {
              createdAt: "asc",
            },

            select: {
              professor: {
                select: {
                  id: true,
                  nome: true,
                  fotoUrl: true,

                  usuario: {
                    select: {
                      nomeDeUsuario: true,
                    },
                  },
                },
              },
            },
          },

          _count: {
            select: {
              membros: true,
              professores: true,
            },
          },
        },
      });

    if (!turma) {
      return res.status(404).json({
        error:
          "Turma não encontrada.",
      });
    }

    const membrosCount =
      turma._count.membros;

    const vagasDisponiveis =
      turma.vagas == null
        ? null
        : Math.max(
            0,
            turma.vagas -
              membrosCount
          );
          
    const organizacao =
      turma.clube
        ? {
            tipo: "Clube",
            id:
              turma.clube.id,
            nome:
              turma.clube.nome,
            logo:
              turma.clube.logo,
            nomeDeUsuario:
              turma.clube
                .usuario
                ?.nomeDeUsuario ??
              null,
          }
        : turma.escolinha
        ? {
            tipo:
              "Escolinha",
            id:
              turma.escolinha.id,
            nome:
              turma.escolinha.nome,
            logo:
              turma.escolinha.logo,
            nomeDeUsuario:
              turma.escolinha
                .usuario
                ?.nomeDeUsuario ??
              null,
          }
        : null;

    const professorResponsavel =
      turma.professores[0]
        ?.professor;

    const responsavel =
      organizacao
        ? {
            ...organizacao,
            foto:
              organizacao.logo,
          }
        : professorResponsavel
        ? {
            tipo:
              "Professor",

            id:
              professorResponsavel.id,

            nome:
              professorResponsavel.nome,

            foto:
              professorResponsavel
                .fotoUrl,

            nomeDeUsuario:
              professorResponsavel
                .usuario
                ?.nomeDeUsuario ??
              null,
          }
        : null;

    const usuarioId =
      String(
        req.userId ||
          req.user?.id ||
          ""
      ).trim();

    let participando = false;
    let podeParticipar = false;

    if (usuarioId) {
      const [membro, atleta] =
        await Promise.all([
          prisma.turmaUsuario.findUnique({
            where: {
              turmaId_usuarioId: {
                turmaId:
                  turma.id,

                usuarioId,
              },
            },

            select: {
              id: true,
            },
          }),

          prisma.atleta.findUnique({
            where: {
              usuarioId,
            },

            select: {
              id: true,
            },
          }),
        ]);

      participando =
        Boolean(membro);

      if (atleta) {
        const permitidos =
          await buscarUsuarioIdsPermitidosNaTurma(
            turma.id
          );

        podeParticipar =
          permitidos.has(
            usuarioId
          );
      }
    }

    return res.json({
      id: turma.id,
      nome: turma.nome,
      descricao:
        turma.descricao,
      categoria:
        turma.categoria,
      createdAt:
        turma.createdAt,
      organizacao,
      responsavel,
      membrosCount,
      vagas:
        turma.vagas,
      vagasDisponiveis,
      lotada:
        turma.vagas != null &&
        vagasDisponiveis === 0,
      professoresCount:
        turma._count
          .professores,
      participando,
      podeParticipar,
    });
  } catch (error) {
    console.error(
      "[turma/publica]",
      error
    );

    return res.status(500).json({
      error:
        "Não foi possível carregar a turma.",
    });
  }
}