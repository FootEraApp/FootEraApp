import { Request, Response, NextFunction } from "express";
import {
  EventoStatus,
  EventoTipo,
  type Prisma,
} from "@prisma/client";
import dayjs from "dayjs";
import { getIO } from "../socket.js";
import { prisma } from "../prisma.js";
import {
  authenticateToken,
} from "../middlewares/auth.js";
import {
  obterOrganizacaoIdPorLegado,
} from "../services/organizacoes.js";
import {
  canPermission,
} from "../services/permissions.js";
import { getActiveContext } from "../services/activeContext.js";
import {
  arquivarEventoOuLive,
  EventoArquivamentoError,
} from "../services/eventoArquivamentoService.js";
import {
  listarUsuariosComVagaLive,
} from "../services/liveInscricoesService.js";
import {
  executarTransacaoAutorizacao,
} from "../services/transacaoAutorizacaoService.js";
import {
  prepararCancelamentoEventoOuLiveTx,
  erroCancelamentoFinanceiro,
} from "../services/eventoCancelamentoFinanceiroService.js";
import {
  solicitarRevogacaoTransmissaoTx,
} from "../services/liveTransmissaoSessaoService.js";
import {
  registrarNotificacoesAlteracaoTx,
  distribuirNotificacoesAlteracao,
} from "../services/eventoNotificacaoAlteracaoService.js";
import {
  CreatorMonetizacaoError,
  exigirCreatorParaConteudoPagoTx,
} from "../services/creatorMonetizacaoService.js";

function tratarErroAutorizacaoEvento(
  error: unknown,
  res: Response,
): boolean {
  if (
    error instanceof Error &&
    error.message === "EVENTO_AUTORIZACAO_ALTERADA"
  ) {
    res.status(403).json({
      code: "EVENTO_AUTORIZACAO_ALTERADA",
      message:
        "Seu contexto ou suas permissões foram alterados. Atualize a página.",
    });

    return true;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2034"
  ) {
    res.status(409).json({
      code: "AUTHORIZATION_CONFLICT",
      message:
        "Outra operação alterou os dados simultaneamente. Tente novamente.",
    });

    return true;
  }

  return false;
}

const EVENTO_TIPO_LABEL: Record<string, string> = {
  PENEIRA: "Peneira",
  EVENTO: "Evento",
  TORNEIO: "Torneio",
  COPA: "Copa",
  LIGA: "Liga",
  AMISTOSO: "Amistoso",
  TREINO_ABERTO: "Treino aberto",
  CAMP: "Camp",
  CLINICA: "Clínica",
  SHOWCASE: "Showcase",
  WORKSHOP: "Workshop",
  PALESTRA: "Palestra",
  AULA_AO_VIVO: "Aula ao vivo",
  WEBINAR: "Webinar",
  LIVE: "Live",
};

function mapEventoTipoLabel(tipo?: string | null): string {
  if (!tipo) return "Evento";
  const upper = String(tipo).toUpperCase();
  return EVENTO_TIPO_LABEL[upper] ?? "Evento";
}

function syncEventos(opts: { clubeId?: string | null; escolinhaId?: string | null }) {
  const io = getIO?.();
  if (!io) return;
  io.to("public:eventos").emit("eventos:sync", { scope: "public" });

  if (opts.clubeId) io.to(`clube:${opts.clubeId}`).emit("eventos:sync", { scope: "clube", id: opts.clubeId });
  if (opts.escolinhaId) io.to(`escolinha:${opts.escolinhaId}`).emit("eventos:sync", { scope: "escolinha", id: opts.escolinhaId });
}

export const auth = authenticateToken;

export async function ehDonoDoClubeOuAdmin(
  req: any,
  res: Response,
  next: NextFunction,
) {
  const clubeId =
    String(
      req.params.clubeId ||
        "",
    ).trim();

  const userId =
    String(
      req.user?.id ||
        "",
    ).trim();

  if (!userId) {
    return res
      .status(401)
      .json({
        error:
          "Não autenticado.",
      });
  }

  const isAdmin =
    await canPermission(
      userId,
      "VER_ADMIN",
    );

  if (isAdmin) {
    return next();
  }

  const podeCriarEvento =
    await canPermission(
      userId,
      "CRIAR_EVENTO",
    );

  if (!podeCriarEvento) {
    return res
      .status(403)
      .json({
        error:
          "Sem permissão para criar eventos.",
      });
  }

  const activeContext =
    req.user?.activeContext;

  if (
    !activeContext ||
    activeContext.kind !== "ORGANIZATION"
  ) {
    return res.status(403).json({
      error:
        "Selecione o contexto da organização para gerenciar este clube.",
      code:
        "ORGANIZATION_CONTEXT_REQUIRED",
    });
  }

  const legacyOrganizationId =
    String(
      activeContext.legacyOrganizationId ||
        ""
    ).trim();

  const tipoOrganizacao =
    String(
      activeContext.organizationType ||
        ""
    ).toUpperCase();

  if (
    tipoOrganizacao !== "CLUBE" ||
    legacyOrganizationId !== clubeId
  ) {
    return res.status(403).json({
      error:
        "O clube informado não corresponde à organização ativa.",
      code:
        "ORGANIZATION_CONTEXT_MISMATCH",
    });
  }

  return next();
}

export async function ehDonoDaEscolinhaOuAdmin(
  req: any,
  res: Response,
  next: NextFunction,
) {
  const userId =
    String(
      req.user?.id ||
        "",
    ).trim();

  const escolinhaId =
    String(
      req.params.escolinhaId ||
        req.params.escolaId ||
        "",
    ).trim();

  if (!userId) {
    return res
      .status(401)
      .json({
        error:
          "Não autenticado.",
      });
  }

  const isAdmin =
    await canPermission(
      userId,
      "VER_ADMIN",
    );

  if (isAdmin) {
    return next();
  }

  const podeCriarEvento =
    await canPermission(
      userId,
      "CRIAR_EVENTO",
    );

  if (!podeCriarEvento) {
    return res
      .status(403)
      .json({
        error:
          "Sem permissão para criar eventos.",
      });
  }

  const activeContext =
    req.user?.activeContext;

  if (
    !activeContext ||
    activeContext.kind !== "ORGANIZATION"
  ) {
    return res.status(403).json({
      error:
        "Selecione o contexto da organização para gerenciar esta escolinha.",
      code:
        "ORGANIZATION_CONTEXT_REQUIRED",
    });
  }

  const legacyOrganizationId =
    String(
      activeContext.legacyOrganizationId ||
        ""
    ).trim();

  const tipoOrganizacao =
    String(
      activeContext.organizationType ||
        ""
    ).toUpperCase();

  if (
    tipoOrganizacao !== "ESCOLA" ||
    legacyOrganizationId !== escolinhaId
  ) {
    return res.status(403).json({
      error:
        "A escolinha informada não corresponde à organização ativa.",
      code:
        "ORGANIZATION_CONTEXT_MISMATCH",
    });
  }

  return next();
}

function linkInscricaoValido(
  valor: unknown,
): boolean {
  if (
    valor === null ||
    valor === undefined
  ) {
    return true;
  }

  if (typeof valor !== "string") {
    return false;
  }

  const texto = valor.trim();

  if (!texto) {
    return true;
  }

  try {
    const url = new URL(texto);

    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );

  } catch {
    return false;
  }
}

function parseDate(v: any): Date | null {
  if (!v) return null;
  const d = dayjs(v);
  return d.isValid() ? d.toDate() : null;
}

function validarDatasEventoPayload(params: {
  dataEvento: Date | null;
  inscricaoInicio: Date | null;
  inscricaoFim: Date | null;
  dataFim?: Date | null;
  inscricaoInicioOriginal?: Date | null;
  inscricaoFimOriginal?: Date | null;
}) {
  const now = new Date();

  const preservarInicio =
    params.inscricaoInicio != null &&
    params.inscricaoInicioOriginal != null &&
    params.inscricaoInicio.getTime() ===
      params.inscricaoInicioOriginal.getTime();

  const preservarFim =
    params.inscricaoFim != null &&
    params.inscricaoFimOriginal != null &&
    params.inscricaoFim.getTime() ===
      params.inscricaoFimOriginal.getTime();

  const {
    dataEvento,
    inscricaoInicio,
    inscricaoFim,
    dataFim,
  } = params;

  if (!dataEvento) {
    return "Data do evento é obrigatória.";
  }

  if (dataEvento.getTime() <= now.getTime()) {
    return "A data do evento não pode estar no passado.";
  }

  if (dataEvento.getFullYear() > 2050) {
    return "Ano inválido. O ano máximo permitido é 2050.";
  }

  if (inscricaoInicio) {
    if (
      inscricaoInicio.getTime() <= now.getTime() &&
      !preservarInicio
    ) {
      return "Início das inscrições não pode estar no passado.";
    }

    if (inscricaoInicio.getFullYear() > 2050) {
      return "Ano inválido no início das inscrições. O máximo permitido é 2050.";
    }
  }

  if (inscricaoFim) {
    if (
      inscricaoFim.getTime() <= now.getTime() &&
      !preservarFim
    ) {
      return "Fim das inscrições não pode estar no passado.";
    }

    if (inscricaoFim.getFullYear() > 2050) {
      return "Ano inválido no fim das inscrições. O máximo permitido é 2050.";
    }
  }

  if (inscricaoInicio && inscricaoFim && inscricaoFim.getTime() <= inscricaoInicio.getTime()) {
    return "Fim das inscrições precisa ser depois do início das inscrições.";
  }

  if (inscricaoFim && dataEvento.getTime() <= inscricaoFim.getTime()) {
    return "A data do evento precisa ser depois do fim das inscrições.";
  }

  if (inscricaoInicio && !inscricaoFim) {
    return "Informe também o fim das inscrições.";
  }

  if (!inscricaoInicio && inscricaoFim) {
    return "Informe também o início das inscrições.";
  }

  if (
    dataFim &&
    dataEvento &&
    dataFim.getTime() <= dataEvento.getTime()
  ) {
    return "A data final deve ser posterior à data do evento.";
  }

  if (dataFim && dataFim.getFullYear() > 2050) {
    return "O ano máximo da data final é 2050.";
  }

  return "";
}

export async function listarPublicos(
  req: Request & {
    user?: any;
    userId?: string;
  },
  res: Response
) {
  try {
    const creatorUsuarioId =
      String(
        req.query.creatorUsuarioId ||
          ""
      ).trim();

    const creatorTipo =
      String(
        req.query.creatorTipo ?? ""
      ).trim();

    const tiposPessoaisPermitidos = [
      "Creator",
      "Professor",
      "Olheiro",
    ];

    if (
      creatorTipo &&
      !tiposPessoaisPermitidos.some(
        tipo =>
          tipo.toLowerCase() ===
          creatorTipo.toLowerCase()
      )
    ) {
      return res.status(400).json({
        code: "CREATOR_TIPO_INVALIDO",
        message: "Tipo de perfil inválido.",
      });
    }

    if (creatorTipo && !creatorUsuarioId) {
      return res.status(400).json({
        code: "CREATOR_USUARIO_OBRIGATORIO",
        message: "Informe o usuário do perfil.",
      });
    }

    const marcaId =
      String(
        req.query.marcaId ||
          ""
      ).trim();

    const federacaoId =
      String(
        req.query.federacaoId ||
          ""
      ).trim();

    const agora =
      new Date();

    const where: any = {
      arquivadoEm: null,
      status:
        "ABERTO",

      dataEvento: {
        gte:
          agora,
      },
    };

    if (creatorUsuarioId) {
      where.creatorUsuarioId =
        creatorUsuarioId;

      if (creatorTipo) {
        where.creatorTipo = {
          equals: creatorTipo,
          mode: "insensitive",
        };

        where.organizacaoId = null;
      }
    }

    if (marcaId) {
      where.marcaId =
        marcaId;
    }

    if (federacaoId) {
      where.federacaoId =
        federacaoId;
    }

    const eventos =
      await prisma.evento.findMany({
        where,

        include: {
          clube: true,
          escolinha: true,

          inscricoes: {
            select: {
              usuarioId:
                true,

              status:
                true,
            },
          },
        },

        orderBy: {
          dataEvento:
            "asc",
        },
      });

    const userId =
      String(
        req.userId ||
          req.user?.id ||
          ""
      ).trim();

    const mapped = await Promise.all(
      eventos.map(async (ev) => {
          const {
            inscricoes,
            ...eventoPublico
          } = ev;

          const inscricoesAtivas =
            inscricoes.filter(
              (inscricao) =>
                inscricao.status !==
                "CANCELADA"
            );

          const usuariosComVaga =
            ev.aulaAoVivoId

              ? await listarUsuariosComVagaLive(
                  prisma,
                  ev.aulaAoVivoId,
                  ev.id
                )

              : new Set(
                  inscricoesAtivas.map(
                    inscricao => inscricao.usuarioId
                  )
                );

          const totalInscritos =
            usuariosComVaga.size;

          const vagasDisponiveis =
            ev.vagas == null
              ? null
              : Math.max(
                  0,
                  ev.vagas -
                    totalInscritos
                );

          const inscrito =
            Boolean(
              userId &&
              usuariosComVaga.has(userId)
            );

          return {
            ...eventoPublico,

            tipoLabel:
              mapEventoTipoLabel(
                ev.tipo
              ),

            totalInscritos,

            vagasDisponiveis,

            inscrito,
          };
        })
      );

    return res.json(
      mapped
    );
  } catch (error) {
    console.error(
      "Erro listando eventos públicos",
      error
    );

    return res.status(500).json({
      message:
        "Erro interno",
    });
  }
}

export async function listarDoClube(req: Request, res: Response) {
  const { clubeId } = req.params;
  const { status, tipo } = req.query as { status?: string; tipo?: string };

  const where: any = {
    clubeId,
    arquivadoEm: null,
  };
  if (status) where.status = status as any;
  if (tipo) where.tipo = tipo as any;

  const eventos = await prisma.evento.findMany({
    where,
    orderBy: { dataEvento: "asc" },
  });

  const items = eventos.map((ev) => ({
    ...ev,
    tipoLabel: mapEventoTipoLabel(ev.tipo),
  }));

  res.json(items);
}

export async function listarDaEscolinha(req: Request, res: Response) {
  try {
    const escolinhaId = String(
      (req.params as any).escolinhaId || (req.params as any).escolaId || ""
    ).trim();

    if (!escolinhaId) {
      return res.status(400).json({ error: "escolinhaId é obrigatório" });
    }

    const eventos = await prisma.evento.findMany({
      where: {
        escolinhaId,
        arquivadoEm: null,
      },
      orderBy: { dataEvento: "asc" },
    });

    return res.json(eventos);
  } catch (e) {
    console.error("Erro listarDaEscolinha:", e);
    return res
      .status(500)
      .json({ error: "Erro ao listar eventos da escolinha" });
  }
}

async function exigirAutorizacaoCriacaoOrganizacao(
  params: {
    usuarioId: string;
    clubeId: string | null;
    escolinhaId: string | null;
    organizacaoId: string | null;
    live: boolean;
  },
  tx: Prisma.TransactionClient,
): Promise<void> {
  const {
    usuarioId,
    clubeId,
    escolinhaId,
    organizacaoId,
    live,
  } = params;

  if (!usuarioId) {
    throw new Error(
      "EVENTO_AUTORIZACAO_ALTERADA"
    );
  }

  if (
    !(await canPermission(
      usuarioId,
      "CRIAR_EVENTO",
      tx,
    ))
  ) {
    throw new Error(
      "EVENTO_AUTORIZACAO_ALTERADA"
    );
  }

  if (
    !live &&
    await canPermission(
      usuarioId,
      "VER_ADMIN",
      tx,
    )
  ) {
    return;
  }

  const contexto =
    await getActiveContext(
      usuarioId,
      tx,
    );

  const tipoEsperado =
    clubeId ? "CLUBE" : "ESCOLA";

  const legacyId =
    clubeId ?? escolinhaId;

  if (
    !contexto ||
    contexto.kind !== "ORGANIZATION" ||
    !organizacaoId ||
    contexto.organizationId !== organizacaoId ||
    String(contexto.organizationType) !== tipoEsperado ||
    contexto.legacyOrganizationId !== legacyId
  ) {
    throw new Error(
      "EVENTO_AUTORIZACAO_ALTERADA"
    );
  }

  if (
    live &&
    !(await canPermission(
      usuarioId,
      "CRIAR_AULA_AO_VIVO",
      tx,
    ))
  ) {
    throw new Error(
      "EVENTO_AUTORIZACAO_ALTERADA"
    );
  }
}

export async function criar(req: any, res: Response) {
  try {
    const { clubeId, escolaId, escolinhaId } = req.params as any;

    const ownerClubeId = clubeId || null;
    const ownerEscolinhaId = escolinhaId || escolaId || null;

    const organizacaoId =
      ownerClubeId
        ? await obterOrganizacaoIdPorLegado({
            tipo:
              "CLUBE",

            ownerId:
              String(
                ownerClubeId
              ),
          })
        : ownerEscolinhaId
          ? await obterOrganizacaoIdPorLegado({
              tipo:
                "ESCOLINHA",

              ownerId:
                String(
                  ownerEscolinhaId
                ),
            })
          : null;

    if (!ownerClubeId && !ownerEscolinhaId) {
      return res
        .status(400)
        .json({ error: "clubeId ou escolinhaId é obrigatório na rota" });
    }

    const {
      titulo,
      tipo,
      status,
      dataEvento,
      dataFim,
      inscricaoInicio,
      inscricaoFim,
      descricao,
      cidade,
      estado,
      pais,
      endereco,
      local,
      vagas,
      valorInscricao,
      linkInscricao,
      requisitos,
    } = req.body;

    if (!linkInscricaoValido(linkInscricao)) {
      return res.status(400).json({
        code: "LINK_INSCRICAO_INVALIDO",
        message: "Informe um link de inscrição HTTPS válido.",
      });
    }

    const dataEventoDia = parseDate(dataEvento);
    const inscricaoInicioDate = parseDate(inscricaoInicio);
    const inscricaoFimDate = parseDate(inscricaoFim);
    const dataFimDate = parseDate(dataFim);

    if (dataFim && !dataFimDate) {
      return res.status(400).json({
        code: "DATA_FINAL_INVALIDA",
        error: "Data final inválida.",
      });
    }

    const tituloNormalizado =
      typeof titulo === "string"
        ? titulo.trim().replace(/\s+/g, " ")
        : "";

    if (!tituloNormalizado) {
      return res.status(400).json({
        error: "O título do evento é obrigatório.",
      });
    }

    if (tituloNormalizado.length > 200) {
      return res.status(400).json({
        error: "O título deve ter no máximo 200 caracteres.",
      });
    }

    if (
      vagas !== null &&
      vagas !== undefined &&
      vagas !== ""
    ) {
      const numeroVagas = Number(vagas);

      if (
        !Number.isSafeInteger(numeroVagas) ||
        numeroVagas <= 0 ||
        numeroVagas > 1000
      ) {
        return res.status(400).json({
          error: "Informe uma quantidade inteira de vagas entre 1 e 1000.",
        });
      }
    }

    if (
      valorInscricao !== null &&
      valorInscricao !== undefined &&
      valorInscricao !== ""
    ) {
      const valor = Number(valorInscricao);

      if (
        !Number.isFinite(valor) ||
        valor < 0
      ) {
        return res.status(400).json({
          error: "O valor da inscrição não pode ser negativo.",
        });
      }
    }

    const erroDatas = validarDatasEventoPayload({
      dataEvento: dataEventoDia,
      inscricaoInicio: inscricaoInicioDate,
      inscricaoFim: inscricaoFimDate,
      dataFim: dataFimDate,
    });

    if (erroDatas) {
      return res.status(400).json({ error: erroDatas });
    }

    if (!dataEventoDia) {
      return res.status(400).json({ error: "Data do evento é obrigatória." });
    }

    const dataEventoValida: Date = dataEventoDia;

    let requisitosArr: string[] = [];
    if (Array.isArray(requisitos)) {
      requisitosArr = requisitos.map((r: any) => String(r).trim()).filter(Boolean);
    } else if (typeof requisitos === "string" && requisitos.trim()) {
      requisitosArr = requisitos.split(",").map((r: string) => r.trim()).filter(Boolean);
    }

    // LIVE e AULA_AO_VIVO utilizam a MESMA transmissão.
    // Outros tipos continuam como eventos convencionais.
    const tipoSolicitado = String(tipo ?? "EVENTO").trim().toUpperCase();
    const aulaAoVivoSelecionada =
      tipoSolicitado === "AULA_AO_VIVO" || tipoSolicitado === "LIVE";
    const tipoFinal = aulaAoVivoSelecionada
      ? EventoTipo.AULA_AO_VIVO
      : (tipoSolicitado as EventoTipo);

    if (!Object.values(EventoTipo).includes(tipoFinal)) {
      return res.status(400).json({
        code: "EVENTO_TIPO_INVALIDO",
        error: `Tipo de evento não permitido: ${tipoSolicitado}.`,
      });
    }

    if (aulaAoVivoSelecionada) {
      const usuarioId = String(req.userId || req.user?.id || "").trim();
      if (!usuarioId) {
        return res.status(401).json({ error: "Usuário não autenticado." });
      }

      // Não permite que uma rota administrativa crie transmissão
      // em nome de outra organização sem estar no contexto dela.
      const contexto = await getActiveContext(usuarioId);
      const tipoEsperado = ownerClubeId ? "CLUBE" : "ESCOLA";
      const idEsperado = String(ownerClubeId || ownerEscolinhaId);
      if (
        contexto?.kind !== "ORGANIZATION" ||
        String(contexto.organizationType) !== tipoEsperado ||
        String(contexto.legacyOrganizationId || "") !== idEsperado ||
        !organizacaoId ||
        String(contexto.organizationId || "") !== String(organizacaoId)
      ) {
        return res.status(403).json({
          code: "CONTEXTO_ORGANIZACAO_INVALIDO",
          error: "Selecione o perfil do clube ou da escolinha que organizará a transmissão.",
        });
      }

      if (!(await canPermission(usuarioId, "CRIAR_AULA_AO_VIVO"))) {
        return res.status(403).json({
          code: "CRIAR_AULA_AO_VIVO_NEGADO",
          error: "Seu perfil ativo não possui permissão para criar aulas ao vivo.",
        });
      }

      const precoLive =
        valorInscricao == null || valorInscricao === ""
          ? 0
          : Number(valorInscricao);

      const linkLive = String(linkInscricao ?? "").trim();

      if (linkLive) {
        try {
          const url = new URL(linkLive);

          if (url.protocol !== "https:" || !url.hostname) {
            return res.status(400).json({
              code: "LINK_INSCRICAO_INVALIDO",
              error: "Informe um link de inscrição HTTPS válido.",
            });
          }
        } catch {
          return res.status(400).json({
            code: "LINK_INSCRICAO_INVALIDO",
            error: "Informe um link de inscrição HTTPS válido.",
          });
        }
      }

      if (precoLive > 0 && linkLive) {
        return res.status(400).json({
          code: "LIVE_PAGA_LINK_EXTERNO_INCOMPATIVEL",
          error:
            "Lives pagas usam o checkout da FootEra. Retire o link externo de inscrição.",
        });
      }

      if (status && status !== "ABERTO") {
        return res.status(400).json({
          code: "LIVE_STATUS_INVALIDO",
          error: "Uma nova aula ao vivo deve iniciar com o evento em status Aberto.",
        });
      }

      const resultado =
        await executarTransacaoAutorizacao(async (tx) => {
          await exigirAutorizacaoCriacaoOrganizacao(
            {
              usuarioId,
              clubeId: ownerClubeId,
              escolinhaId: ownerEscolinhaId,
              organizacaoId,
              live: true,
            },
            tx,
          );

          await exigirCreatorParaConteudoPagoTx(
            tx,
            {
              kind: "ORGANIZATION",
              organizacaoId: organizacaoId ?? null,
            },
            precoLive,
          );

          const aula = await tx.aulaAoVivo.create({
          data: {
            titulo: tituloNormalizado,
            descricao: descricao || null,
            dataInicio: dataEventoValida,
            dataFim: dataFimDate,
            inscricaoInicio: inscricaoInicioDate,
            inscricaoFim: inscricaoFimDate,
            status: "AGENDADA",
            criadorUsuarioId: usuarioId,
            contextoKind: "ORGANIZATION",
            contextoTipo: tipoEsperado,
            contextoOrganizacaoId: organizacaoId,
            contextoLegacyOrganizationId: idEsperado,
            replayOrganizacaoId: organizacaoId,
            chatAtivo: req.body?.chatAtivo !== false,
            gravacaoAtiva: req.body?.gravacaoAtiva !== false,
            replayDisponivel: false,
            acessoPago: precoLive > 0,
            precoAcesso: precoLive,
            vagas:
              vagas != null && vagas !== ""
                ? Number(vagas)
                : null,
            linkInscricao:
              linkLive || null,
          },
        });

        const novoEvento = await tx.evento.create({
          data: {
            organizacaoId,
            ...(ownerClubeId ? { clubeId: ownerClubeId } : {}),
            ...(ownerEscolinhaId ? { escolinhaId: ownerEscolinhaId } : {}),
            aulaAoVivoId: aula.id,
            titulo: tituloNormalizado,
            tipo: EventoTipo.AULA_AO_VIVO,
            status: EventoStatus.ABERTO,
            dataEvento: dataEventoValida,
            inscricaoInicio: inscricaoInicioDate,
            inscricaoFim: inscricaoFimDate,
            descricao: descricao || null,
            cidade: cidade || null,
            estado: estado || null,
            pais: pais || null,
            endereco: endereco || local || null,
            local: local || null,
            vagas: vagas != null && vagas !== "" ? Number(vagas) : null,
            valorInscricao: precoLive,
            linkInscricao: linkLive || null,
            requisitos: requisitosArr,
          },
        });
        return { novoEvento, aula };
      });

      syncEventos({ clubeId: ownerClubeId, escolinhaId: ownerEscolinhaId });
      return res.status(201).json({
        ...resultado.novoEvento,
        aulaAoVivoId: resultado.aula.id,
        studioUrl: `/learning/live-studio?aulaId=${encodeURIComponent(resultado.aula.id)}`,
        liveUrl: `/learning/live?aulaId=${encodeURIComponent(resultado.aula.id)}`,
      });
    }

    const evento =
    await executarTransacaoAutorizacao(async (tx) => {
      const usuarioId = String(
        req.userId ||
        req.user?.id ||
        ""
      ).trim();

      await exigirAutorizacaoCriacaoOrganizacao(
        {
          usuarioId,
          clubeId: ownerClubeId,
          escolinhaId: ownerEscolinhaId,
          organizacaoId,
          live: false,
        },
        tx,
      );

      await exigirCreatorParaConteudoPagoTx(
        tx,
        {
          kind: "ORGANIZATION",
          organizacaoId: organizacaoId ?? null,
        },
        Number(valorInscricao ?? 0),
      );

      return tx.evento.create({
        data: {
        organizacaoId,
        ...(ownerClubeId ? { clubeId: ownerClubeId } : {}),
        ...(ownerEscolinhaId ? { escolinhaId: ownerEscolinhaId } : {}),
        titulo: tituloNormalizado,
        tipo: tipoFinal,
        status: (status as any) || "ABERTO",
        dataEvento: dataEventoDia,
        inscricaoInicio: inscricaoInicioDate || null,
        inscricaoFim: inscricaoFimDate || null,
        descricao: descricao || null,
        cidade: cidade || null,
        estado: estado || null,
        pais: pais || null,
        endereco: endereco || local || null,
        local: local || null,
        vagas: vagas != null && vagas !== "" ? Number(vagas) : null,
        valorInscricao:
          valorInscricao != null && valorInscricao !== ""
            ? String(valorInscricao)
            : null,
        linkInscricao: String(linkInscricao ?? "").trim() || null,
        requisitos: requisitosArr,
       },
      });
    });

    syncEventos({ clubeId: ownerClubeId, escolinhaId: ownerEscolinhaId });

    return res.status(201).json(evento);
  } catch (e) {
    if (e instanceof CreatorMonetizacaoError) {
      return res.status(e.statusCode).json({
        code: e.code,
        message: e.message,
        error: e.message,
      });
    }

    if (
      e instanceof Error &&
      "statusCode" in e &&
      e.statusCode === 400
    ) {
      return res.status(400).json({
        code: "VALOR_INVALIDO",
        message: e.message,
        error: e.message,
      });
    }

    if (
      tratarErroAutorizacaoEvento(
        e,
        res,
      )
    ) {
      return;
    }

    console.error("Erro ao criar evento:", e);
    return res.status(500).json({ error: "Erro ao criar evento" });
  }
}

async function obterEventoOrganizacaoGerenciavel(
  req: any,
  db: Prisma.TransactionClient = prisma,
) {
  const usuarioId = String(req.userId || req.user?.id || "").trim();
  const eventoId = String(req.params.eventoId || "").trim();
  const clubeId = String(req.params.clubeId || "").trim();
  const escolinhaId = String(req.params.escolinhaId || "").trim();
  const tipoEsperado = clubeId ? "CLUBE" : "ESCOLA";
  const legacyId = clubeId || escolinhaId;
  if (!usuarioId || !eventoId || !legacyId) return null;
  const contexto = await getActiveContext(usuarioId, db,);
  if (
    contexto?.kind !== "ORGANIZATION" ||
    String(contexto.organizationType) !== tipoEsperado ||
    String(contexto.legacyOrganizationId || "") !== legacyId ||
    !(await canPermission(usuarioId, "CRIAR_EVENTO", db,))
  ) return null;
  if (!contexto.organizationId) return null;

  const evento = await db.evento.findFirst({
    where: {
      id: eventoId,
      arquivadoEm: null,
      ...(clubeId ? { clubeId } : { escolinhaId }),
      organizacaoId: contexto.organizationId,
    },
    include: {
      aulaAoVivo: true,
    },
  });
  return evento;
}

export async function atualizarEventoOrganizacao(req: any, res: Response) {
  try {
    const evento = await obterEventoOrganizacaoGerenciavel(req);
    if (!evento) return res.status(403).json({
      code: "EVENTO_ORGANIZACAO_ACESSO_NEGADO",
      message: "Evento não encontrado ou perfil de organização sem permissão.",
    });
    if (evento.status !== EventoStatus.ABERTO) return res.status(409).json({
      code: "EVENTO_NAO_EDITAVEL", message: "Evento encerrado ou cancelado.",
    });
    const titulo = String(req.body?.titulo ?? evento.titulo).trim();
    const dataEvento = parseDate(req.body?.dataEvento ?? evento.dataEvento);
    if (!titulo || titulo.length > 200 || !dataEvento) return res.status(400).json({
      code: "EVENTO_DADOS_INVALIDOS", message: "Informe título válido e data do evento.",
    });

    const aula = evento.aulaAoVivo;
    if (aula) {
      // Não permitir mudar dados que já estão associados a transmissão/replay.
      if (aula.status !== "AGENDADA" || aula.iniciouEm) return res.status(409).json({
        code: "LIVE_JA_INICIADA", message: "Esta aula já começou; não altere a agenda pelo evento.",
      });
      if (dataEvento <= new Date()) return res.status(400).json({
        code: "DATA_EVENTO_PASSADO", message: "A nova data deve estar no futuro.",
      });
    }
    // Protege contra troca indevida de tipo, vínculo e organização.
    if (req.body?.tipo && String(req.body.tipo).toUpperCase() !== evento.tipo)
      return res.status(400).json({ code: "TIPO_IMUTAVEL", message: "Não altere o tipo do evento após criá-lo." });
    if (req.body?.aulaAoVivoId !== undefined)
      return res.status(400).json({ code: "VINCULO_IMUTAVEL", message: "O vínculo com a aula não pode ser alterado." });
    const camposImutaveis = [
      "valorInscricao",
      "precoAcesso",
      "acessoPago",
      "tipo",
      "status",
      "aulaAoVivoId",
      "clubeId",
      "escolinhaId",
      "marcaId",
      "federacaoId",
      "organizacaoId",
      "creatorUsuarioId",
      "creatorTipo",
      "chatAtivo",
      "gravacaoAtiva",
      "replayDisponivel",

      ...(aula
        ? [
            "local",
            "cidade",
            "estado",
            "pais",
            "endereco",
            "requisitos",
          ]
        : []),
    ];

    if (camposImutaveis.some((campo) => req.body?.[campo] !== undefined)) {
      return res.status(400).json({
        code: "EVENTO_CAMPO_IMUTAVEL",
        message: "Preço, tipo e proprietário não podem ser alterados.",
      });
    }

    const dataOpcional = (
      nome: "dataFim" | "inscricaoInicio" | "inscricaoFim",
      original: Date | null | undefined
    ) => {
      if (req.body?.[nome] === undefined) return original ?? null;
      if (req.body[nome] === null || req.body[nome] === "") return null;
      return parseDate(req.body[nome]);
    };

    const inscricaoInicio = dataOpcional(
      "inscricaoInicio",
      evento.inscricaoInicio
    );

    const inscricaoFim = dataOpcional(
      "inscricaoFim",
      evento.inscricaoFim
    );

    const dataFim = dataOpcional(
      "dataFim",
      evento.aulaAoVivo?.dataFim
    );

    // Não aceitar uma data inválida como se fosse uma remoção.
    for (const nome of ["dataFim", "inscricaoInicio", "inscricaoFim"] as const) {
      const valor = req.body?.[nome];

      if (valor !== undefined && valor !== null && valor !== "" &&
          !parseDate(valor)) {
        return res.status(400).json({
          code: "DATA_INVALIDA",
          message: `O campo ${nome} contém uma data inválida.`,
        });
      }
    }

    const erroDatas = validarDatasEventoPayload({
      dataEvento,
      inscricaoInicio,
      inscricaoFim,
      dataFim,
      inscricaoInicioOriginal: evento.inscricaoInicio,
      inscricaoFimOriginal: evento.inscricaoFim,
    });

    if (erroDatas) {
      return res.status(400).json({
        code: "ORDEM_DATAS_INVALIDA",
        message: erroDatas,
      });
    }

    const texto = (campo: string, atual: string | null) =>
      req.body?.[campo] === undefined
        ? atual
        : String(req.body[campo] ?? "").trim() || null;

    const local = texto("local", evento.local);
    const cidade = texto("cidade", evento.cidade);
    const estado = texto("estado", evento.estado);
    const pais = texto("pais", evento.pais);
    const endereco = texto("endereco", evento.endereco);
    const linkInscricao = texto("linkInscricao", evento.linkInscricao);

    if (!linkInscricaoValido(linkInscricao)) {
      return res.status(400).json({
        code: "LINK_INSCRICAO_INVALIDO",
        message: "Informe um link de inscrição HTTPS válido.",
      });
    }

    // Live paga continua usando checkout interno.
    if (
      evento.aulaAoVivo?.acessoPago &&
      linkInscricao
    ) {
      return res.status(400).json({
        code: "LIVE_PAGA_LINK_EXTERNO_INCOMPATIVEL",
        message: "Live paga utiliza o checkout FootEra.",
      });
    }

    const vagas =
      req.body?.vagas === undefined
        ? evento.vagas
        : req.body.vagas === null || req.body.vagas === ""
          ? null
          : Number(req.body.vagas);

    if (
      vagas !== null &&
      (
        !Number.isSafeInteger(vagas) ||
        vagas <= 0 ||
        vagas > 1000
      )
    ) {
      return res.status(400).json({
        code: "VAGAS_INVALIDAS",
        message: "Informe um número inteiro positivo de vagas.",
      });
    }

    const requisitos =
      req.body?.requisitos === undefined
        ? evento.requisitos
        : Array.isArray(req.body.requisitos)
          ? req.body.requisitos.map((r: unknown) => String(r).trim()).filter(Boolean)
          : String(req.body.requisitos)
              .split(",")
              .map((r: string) => r.trim())
              .filter(Boolean);

    const descricao = req.body?.descricao === undefined
      ? evento.descricao : (String(req.body.descricao || "").trim() || null);

    const {
      atualizado,
      notificacoesIds,
    } = await executarTransacaoAutorizacao(async (tx) => {
      const eventoAtual =
        await obterEventoOrganizacaoGerenciavel(
          req,
          tx,
        );

      const usuarioAutorizacaoId =
        String(
          req.userId ||
          req.user?.id ||
          ""
        ).trim();

      if (
        !eventoAtual ||
        eventoAtual.id !== evento.id ||
        eventoAtual.aulaAoVivoId !== evento.aulaAoVivoId ||
        (
          eventoAtual.aulaAoVivoId &&
          !(await canPermission(
            usuarioAutorizacaoId,
            "CRIAR_AULA_AO_VIVO",
            tx,
          ))
        )
      ) {
        throw new Error(
          "EVENTO_AUTORIZACAO_ALTERADA"
        );
      }

      await tx.$queryRaw`
        SELECT "id"
        FROM "Evento"
        WHERE "id" = ${evento.id}
        FOR UPDATE
      `;

      if (aula) {
        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${aula.id}
          FOR UPDATE
        `;
      }

      const eventoAntes =
        await tx.evento.findUniqueOrThrow({
          where: {
            id: evento.id,
          },
        });

      const aulaAntes = aula
        ? await tx.aulaAoVivo.findUniqueOrThrow({
            where: {
              id: aula.id,
            },
          })
        : null;

      const inscritos = aula

        ? (
            await listarUsuariosComVagaLive(
              tx,
              aula.id,
              evento.id
            )
          ).size

        : await tx.inscricaoEvento.count({
            where: {
              eventoId: evento.id,
              status: {
                not: "CANCELADA",
              },
            },
          });

      if (
        vagas !== null &&
        vagas < inscritos
      ) {
        throw new Error(
          "VAGAS_MENORES_QUE_INSCRITOS"
        );
      }

      if (
        aula &&
        inscritos > 0 &&
        Boolean(linkInscricao) !==
          Boolean(evento.linkInscricao)
      ) {
        throw new Error(
          "MODO_INSCRICAO_ALTERADO"
        );
      }

      const alterado = await tx.evento.updateMany({
        where: {
          id: evento.id,
          arquivadoEm: null,
          status: EventoStatus.ABERTO,
        },
        data: {
          titulo,
          descricao,
          dataEvento,
          inscricaoInicio,
          inscricaoFim,
          local,
          cidade,
          estado,
          pais,
          endereco,
          vagas,
          linkInscricao,
          requisitos,
        },
      });

      if (alterado.count !== 1) {
        throw new Error("EVENTO_ESTADO_ALTERADO");
      }

      if (aula) {
        const resultado = await tx.aulaAoVivo.updateMany({
          where: { id: aula.id, status: "AGENDADA", iniciouEm: null, arquivadoEm: null, },
          data: {
            titulo,
            descricao,
            dataInicio: dataEvento,
            dataFim,
            inscricaoInicio,
            inscricaoFim,
          },
        });
        if (resultado.count !== 1) throw new Error("LIVE_ESTADO_ALTERADO");
      }
      const eventoDepois =
        await tx.evento.findUniqueOrThrow({
          where: {
            id: evento.id,
          },
        });

      const aulaDepois = aula
        ? await tx.aulaAoVivo.findUniqueOrThrow({
            where: {
              id: aula.id,
            },
          })
        : null;

      const organizador =
        await tx.usuario.findUnique({
          where: {
            id: usuarioAutorizacaoId,
          },
          select: {
            nome: true,
          },
        });

      const notificacoesIds =
        await registrarNotificacoesAlteracaoTx(
          tx,
          {
            eventoId: eventoDepois.id,

            aulaId:
              eventoDepois.aulaAoVivoId,

            actorId:
              usuarioAutorizacaoId,

            titulo:
              eventoDepois.titulo,

            organizador:
              organizador?.nome ||
              "organizador do evento",

            anterior: {
              ...eventoAntes,

              dataFim:
                aulaAntes?.dataFim ?? null,
            },

            atual: {
              ...eventoDepois,

              dataFim:
                aulaDepois?.dataFim ?? null,
            },
          }
        );

      return {
        atualizado: eventoDepois,
        notificacoesIds,
      };
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    syncEventos({ clubeId: evento.clubeId, escolinhaId: evento.escolinhaId });
    return res.json({ ...atualizado, aulaAoVivoId: evento.aulaAoVivoId });
  } catch (error: any) {
    if (
      tratarErroAutorizacaoEvento(
        error,
        res,
      )
    ) {
      return;
    }

    if (
      error?.message ===
      "MODO_INSCRICAO_ALTERADO"
    ) {
      return res.status(409).json({
        code: "MODO_INSCRICAO_ALTERADO",
        message:
          "Não é possível trocar o modo de inscrição após existirem inscrições.",
      });
    }

    if (error?.message === "VAGAS_MENORES_QUE_INSCRITOS") {
      return res.status(409).json({
        code: "VAGAS_MENORES_QUE_INSCRITOS",
        message:
          "A quantidade de vagas não pode ser menor que a quantidade de inscrições existentes.",
      });
    }

    if (
      error?.message === "LIVE_ESTADO_ALTERADO" ||
      error?.message === "EVENTO_ESTADO_ALTERADO"
    ) {
      return res.status(409).json({
        code: error.message,
        message:
          "O evento mudou de estado. Atualize a página antes de editar.",
      });
    }
    console.error("Erro atualizarEventoOrganizacao:", error);
    return res.status(500).json({ message: "Erro ao editar evento da organização." });
  }
}

export async function cancelarEventoOrganizacao(req: any, res: Response) {
  try {
    const evento = await obterEventoOrganizacaoGerenciavel(req);
    if (!evento) return res.status(403).json({
      code: "EVENTO_ORGANIZACAO_ACESSO_NEGADO",
      message: "Evento não encontrado ou perfil de organização sem permissão.",
    });
    if (evento.status === EventoStatus.CANCELADO) return res.json({ ok: true, status: "CANCELADO" });
    if (evento.aulaAoVivo && (
      evento.aulaAoVivo.status !== "AGENDADA" || evento.aulaAoVivo.iniciouEm
    )) return res.status(409).json({
      code: "LIVE_NAO_CANCELAVEL",
      message: "Live iniciada/finalizada não pode ser cancelada pelo evento. Preserve a gravação.",
    });

    const financeiro =
      await executarTransacaoAutorizacao(async (tx) => {
      const eventoAtual =
        await obterEventoOrganizacaoGerenciavel(
          req,
          tx,
        );

      const usuarioAutorizacaoId =
        String(
          req.userId ||
          req.user?.id ||
          ""
        ).trim();

      if (
        !eventoAtual ||
        eventoAtual.id !== evento.id ||
        eventoAtual.aulaAoVivoId !== evento.aulaAoVivoId ||
        (
          eventoAtual.aulaAoVivoId &&
          !(await canPermission(
            usuarioAutorizacaoId,
            "CRIAR_AULA_AO_VIVO",
            tx,
          ))
        )
      ) {
        throw new Error(
          "EVENTO_AUTORIZACAO_ALTERADA"
        );
      }

      await tx.$queryRaw`
        SELECT "id"
        FROM "Evento"
        WHERE "id" = ${evento.id}
        FOR UPDATE
      `;

      if (evento.aulaAoVivo) {
        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${evento.aulaAoVivo.id}
          FOR UPDATE
        `;
      }

      const preparacaoFinanceira =
      await prepararCancelamentoEventoOuLiveTx(
        tx,
        {
          eventoId: evento.id,

          aulaAoVivoId:
            evento.aulaAoVivoId ?? null,

          canceladoPorUsuarioId:
            usuarioAutorizacaoId,
        },
      );

      if (evento.aulaAoVivo) {
        const resultado =
          await tx.aulaAoVivo.updateMany({
            where: {
              id: evento.aulaAoVivo.id,
              status: "AGENDADA",
              arquivadoEm: null,
              iniciouEm: null,
            },

            data: {
              status: "CANCELADA",
              cancelouEm: new Date(),
              chatAtivo: false,
            },
          });

        if (resultado.count !== 1) {
          throw new Error(
            "LIVE_ESTADO_ALTERADO"
          );
        }

        await solicitarRevogacaoTransmissaoTx(
          tx,
          evento.aulaAoVivo.id,
          "EVENTO_VINCULADO_CANCELADO",
        );
      }

      const alterado = await tx.evento.updateMany({
        where: {
          id: evento.id,
          status: EventoStatus.ABERTO,
          arquivadoEm: null,
        },
        data: {
          status: EventoStatus.CANCELADO,
        },
      });

      if (alterado.count !== 1) {
        throw new Error("EVENTO_ESTADO_ALTERADO");
      }

      return preparacaoFinanceira;
    });
    syncEventos({ clubeId: evento.clubeId, escolinhaId: evento.escolinhaId });
    return res.json({
      ok: true,
      status: "CANCELADO",
      financeiro: {
        exigeEstorno:
          financeiro.exigeEstorno,
        obrigacoesCriadas:
          financeiro.obrigacoesCriadas,
        pagamentosAprovados:
          financeiro.pagamentosAprovados,
        estornoExecutado:
          false,
      },
    });
  } catch (error: any) {
    if (
      tratarErroAutorizacaoEvento(
        error,
        res,
      )
    ) {
      return;
    }

    const codigoFinanceiro =
      erroCancelamentoFinanceiro(error);

    if (codigoFinanceiro) {
      return res.status(409).json({
        code: codigoFinanceiro,

        message:
          "O cancelamento exige a regularização dos pagamentos, inscrições ou acessos associados ao conteúdo.",
      });
    }

    if (
      error?.message ===
      "RECURSO_COM_HISTORICO_FINANCEIRO"
    ) {
      return res.status(409).json({
        code:
          "RECURSO_COM_HISTORICO_FINANCEIRO",
        message:
          "Este conteúdo possui pagamentos ou pendências financeiras. É necessário concluir a análise financeira antes do cancelamento.",
      });
    }

    if (
      error?.message === "EVENTO_COM_INSCRICOES" ||
      error?.message === "LIVE_COM_ACESSOS"
    ) {
      return res.status(409).json({
        code: error.message,
        message:
          "Existem inscrições ou acessos que precisam ser tratados antes do cancelamento.",
      });
    }

    if (
      error?.message === "LIVE_ESTADO_ALTERADO" ||
      error?.message === "EVENTO_ESTADO_ALTERADO"
    ) {
      return res.status(409).json({
        code: error.message,
        message:
          "O evento mudou de estado. Atualize a página antes de editar.",
      });
    }
    console.error("Erro cancelarEventoOrganizacao:", error);
    return res.status(500).json({ message: "Erro ao cancelar evento da organização." });
  }
}

export async function obter(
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

    const usuarioId =
      String(
        req.userId ||
          req.user?.id ||
          ""
      ).trim();

    const ev =
      await prisma.evento.findUnique({
        where: {
          id,
          arquivadoEm: null,
        },

        include: {
          clube: {
            select: {
              id: true,
              nome: true,
              logo: true,
              usuarioId: true,
              usuario: {
                select: {
                  nomeDeUsuario: true,
                  foto: true,
                },
              },
            },
          },

          escolinha: {
            select: {
              id: true,
              nome: true,
              logo: true,
              usuarioId: true,
              usuario: {
                select: {
                  nomeDeUsuario: true,
                  foto: true,
                },
              },
            },
          },

          federacao: {
            select: {
              id: true,
              nome: true,
              logo: true,
              usuarioId: true,

              usuario: {
                select: {
                  nomeDeUsuario: true,
                  foto: true,
                },
              },
            },
          },

          marca: {
            select: {
              id: true,
              nome: true,
              logo: true,
              usuarioId: true,

              usuario: {
                select: {
                  nomeDeUsuario: true,
                  foto: true,
                },
              },
            },
          },

          aulaAoVivo: {
            select: {
              dataFim: true,
              status: true,
              arquivadoEm: true,
            },
          },

          inscricoes: {
            select: {
              usuarioId: true,
              status: true,
            },
          },
        },
      });

    if (!ev) {
      return res.status(404).json({
        error:
          "Evento não encontrado",
      });
    }

    const creator =
      ev.creatorUsuarioId
        ? await prisma.usuario.findUnique({
            where: {
              id:
                ev.creatorUsuarioId,
            },

            select: {
              id: true,
              nome: true,
              foto: true,
              nomeDeUsuario:
                true,
            },
          })
        : null;

    const inscricoesAtivas =
      ev.inscricoes.filter(
        (item) =>
          item.status !==
          "CANCELADA"
      );

    const minhaInscricao =
      usuarioId
        ? ev.inscricoes.find(
            (item) =>
              item.usuarioId ===
                usuarioId &&
              item.status !==
                "CANCELADA"
          )
        : undefined;

    const usuariosComVaga =
      ev.aulaAoVivoId

        ? await listarUsuariosComVagaLive(
            prisma,
            ev.aulaAoVivoId,
            ev.id
          )

        : new Set(
            inscricoesAtivas.map(
              item => item.usuarioId
            )
          );

    const totalInscritos =
      usuariosComVaga.size;

    const vagasDisponiveis =
      ev.vagas == null
        ? null
        : Math.max(
            0,
            ev.vagas -
              totalInscritos
          );

    const activeContext =
      req.user?.activeContext ??
      null;

    const isAdmin =
      req.user?.isAdmin ===
      true;

    let gerenciaPeloContexto = false;

    if (
      usuarioId &&
      activeContext?.kind === "PERSONAL"
    ) {
      const papel = String(
        activeContext.tipoUsuario ?? ""
      ).trim().toLowerCase();

      gerenciaPeloContexto =
        ["creator", "professor", "olheiro"].includes(papel) &&
        ev.creatorUsuarioId === usuarioId &&
        ev.organizacaoId === null &&
        String(ev.creatorTipo ?? "")
          .trim()
          .toLowerCase() === papel;
    }

    if (activeContext?.kind === "ORGANIZATION") {
      const legacyId = String(
        activeContext.legacyOrganizationId ?? ""
      ).trim();

      const organizationId = String(
        activeContext.organizationId ?? ""
      ).trim();

      const organizationType = String(
        activeContext.organizationType ?? ""
      ).toUpperCase();

      if (
        legacyId &&
        organizationId &&
        ev.organizacaoId === organizationId
      ) {
        switch (organizationType) {
          case "CLUBE":
            gerenciaPeloContexto =
              ev.clubeId === legacyId;
            break;

          case "ESCOLA":
            gerenciaPeloContexto =
              ev.escolinhaId === legacyId;
            break;

          case "FEDERACAO":
            gerenciaPeloContexto =
              ev.federacaoId === legacyId;
            break;

          case "MARCA":
            gerenciaPeloContexto =
              ev.marcaId === legacyId;
            break;
        }
      }
    }

    const temPermissaoGerenciarEvento =
      usuarioId
        ? await canPermission(
            usuarioId,
            "CRIAR_EVENTO",
          )
        : false;

    const podeGerenciar =
      Boolean(
        usuarioId &&
          (
            isAdmin ||
            (
              gerenciaPeloContexto &&
              temPermissaoGerenciarEvento
            )
          )
      );

    const podeGerenciarLive = Boolean(
      usuarioId &&
      gerenciaPeloContexto &&
      ev.aulaAoVivoId &&
      ev.status === EventoStatus.ABERTO &&
      !ev.aulaAoVivo?.arquivadoEm &&
      (
        ev.aulaAoVivo?.status === "AGENDADA" ||
        ev.aulaAoVivo?.status === "AO_VIVO"
      ) &&
      await canPermission(
        usuarioId,
        "CRIAR_AULA_AO_VIVO"
      )
    );

    const organizador =
      ev.clube
        ? {
            tipo: "Clube",
            id: ev.clube.id,
            nome: ev.clube.nome,
            logo:
              ev.clube.logo?.trim() ||
              ev.clube.usuario?.foto?.trim() ||
              null,
            fotoAlternativa: ev.clube.usuario?.foto ?? null,
            nomeDeUsuario:
              ev.clube.usuario
                ?.nomeDeUsuario ??
              null,
          }
        : ev.escolinha
        ? {
            tipo: "Escolinha",
            id:
              ev.escolinha.id,
            nome:
              ev.escolinha.nome,
            logo:
              ev.escolinha.logo?.trim() ||
              ev.escolinha.usuario?.foto?.trim() ||
              null,

            fotoAlternativa: ev.escolinha.usuario?.foto ?? null,
            nomeDeUsuario:
              ev.escolinha
                .usuario
                ?.nomeDeUsuario ??
              null,
          }
        : ev.federacao
        ? {
            tipo: "Federacao",
            id:
              ev.federacao.id,
            nome:
              ev.federacao.nome,
            logo:
              ev.federacao.logo?.trim() ||
              ev.federacao.usuario?.foto?.trim() ||
              null,
            fotoAlternativa: ev.federacao.usuario?.foto ?? null,
            nomeDeUsuario:
              ev.federacao
                .usuario
                ?.nomeDeUsuario ??
              null,
          }
        : ev.marca
        ? {
            tipo: "Marca",
            id: ev.marca.id,
            nome: ev.marca.nome,
            logo:
              ev.marca.logo?.trim() ||
              ev.marca.usuario?.foto?.trim() ||
              null,
            fotoAlternativa: ev.marca.usuario?.foto ?? null,
            nomeDeUsuario:
              ev.marca.usuario
                ?.nomeDeUsuario ??
              null,
          }
        : creator
        ? {
            tipo:
              ev.creatorTipo ||
              "Creator",

            id:
              creator.id,

            nome:
              creator.nome,

            logo:
              creator.foto?.trim() || null,

            fotoAlternativa: null,
            nomeDeUsuario:
              creator.nomeDeUsuario,
          }
        : null;

    const agora =
      new Date();

    const inscricoesAbertas =
      ev.status === "ABERTO" &&
      !ev.arquivadoEm &&
      ev.dataEvento > agora &&
      (
        !ev.aulaAoVivoId ||
        (
          ev.aulaAoVivo?.status === "AGENDADA" &&
          !ev.aulaAoVivo?.arquivadoEm
        )
      ) &&
      (
        !ev.inscricaoInicio ||
        agora >=
          ev.inscricaoInicio
      ) &&
      (
        !ev.inscricaoFim ||
        agora <=
          ev.inscricaoFim
      );

    const {
      inscricoes,
      ...eventoPublico
    } = ev;

    return res.json({
      ...eventoPublico,

      tipoLabel:
        mapEventoTipoLabel(
          ev.tipo
        ),

      organizador,

      totalInscritos,
      vagasDisponiveis,

      inscrito:
        Boolean(
          usuarioId &&
          usuariosComVaga.has(usuarioId)
        ),

      inscricaoStatus:
        usuarioId &&
        usuariosComVaga.has(usuarioId)
          ? minhaInscricao &&
            minhaInscricao.status !== "CANCELADA"
            ? minhaInscricao.status
            : "CONFIRMADA"
          : minhaInscricao?.status ?? null,

      inscricoesAbertas,
      podeGerenciar,
      podeGerenciarLive,
    });
  } catch (error) {
    console.error(
      "Erro ao obter evento:",
      error
    );

    return res.status(500).json({
      error:
        "Não foi possível carregar o evento.",
    });
  }
}

export async function participarEvento(
  req: any,
  res: Response
) {
  try {
    const eventoId =
      String(
        req.params.id || ""
      ).trim();

    const usuarioId =
      String(
        req.userId ||
          req.user?.id ||
          ""
      ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",
        message:
          "Entre na FootEra para participar deste evento.",
      });
    }

    const evento =
      await prisma.evento.findUnique({
        where: {
          id: eventoId,
          arquivadoEm: null,
        },
      });

    if (!evento) {
      return res.status(404).json({
        message:
          "Evento não encontrado.",
      });
    }

    const agora =
      new Date();

    if (
      evento.status !==
        "ABERTO" ||
      evento.dataEvento <=
        agora
    ) {
      return res.status(409).json({
        message:
          "Este evento não está disponível para inscrições.",
      });
    }

    if (
      evento.inscricaoInicio &&
      agora <
        evento.inscricaoInicio
    ) {
      return res.status(409).json({
        message:
          "As inscrições ainda não começaram.",
      });
    }

    if (
      evento.inscricaoFim &&
      agora >
        evento.inscricaoFim
    ) {
      return res.status(409).json({
        message:
          "As inscrições já foram encerradas.",
      });
    }

    const resultado = await prisma.$transaction(
      async (tx) => {
        const linhas = await tx.$queryRaw<
          Array<{ id: string }>
        >`
          SELECT "id"
          FROM "Evento"
          WHERE "id" = ${eventoId}
          FOR UPDATE
        `;

        if (linhas.length !== 1) {
          return {
            tipo: "EVENTO_INDISPONIVEL" as const,
          };
        }

        const eventoAtual = await tx.evento.findUnique({
          where: {
            id: eventoId,
            arquivadoEm: null,
          },
        });

        const agoraTx = new Date();

        if (
          !eventoAtual ||
          eventoAtual.status !== "ABERTO" ||
          eventoAtual.dataEvento <= agoraTx ||
          (eventoAtual.inscricaoInicio &&
            agoraTx < eventoAtual.inscricaoInicio) ||
          (eventoAtual.inscricaoFim &&
            agoraTx > eventoAtual.inscricaoFim)
        ) {
          return {
            tipo: "EVENTO_INDISPONIVEL" as const,
          };
        }

        if (eventoAtual.aulaAoVivoId) {
          await tx.$queryRaw`
            SELECT "id"
            FROM "AulaAoVivo"
            WHERE "id" = ${eventoAtual.aulaAoVivoId}
            FOR UPDATE
          `;

          const aulaAtual =
            await tx.aulaAoVivo.findUnique({
              where: {
                id: eventoAtual.aulaAoVivoId,
              },
            });

          if (
            !aulaAtual ||
            aulaAtual.arquivadoEm ||
            aulaAtual.status !== "AGENDADA" ||
            aulaAtual.iniciouEm ||
            aulaAtual.dataInicio <= agoraTx
          ) {
            return {
              tipo: "EVENTO_INDISPONIVEL" as const,
            };
          }

          if (
            aulaAtual.metodologiaId ||
            aulaAtual.metodologiaAvulsaId ||
            aulaAtual.estruturaId ||
            aulaAtual.estruturaAvulsaId ||
            aulaAtual.itemId ||
            aulaAtual.itemAvulsaId
          ) {
            return {
              tipo: "LIVE_METODOLOGIA" as const,
            };
          }

          const precoLive = Number(
            aulaAtual.precoAcesso ?? 0
          );

          if (
            !Number.isFinite(precoLive) ||
            precoLive < 0
          ) {
            return {
              tipo: "VALOR_INVALIDO" as const,
            };
          }

          if (
            aulaAtual.acessoPago ||
            precoLive > 0
          ) {
            return {
              tipo: "PAGAMENTO_NECESSARIO" as const,
              valor: Number(
                aulaAtual.precoAcesso ??
                eventoAtual.valorInscricao ??
                0
              ),
            };
          }
        }

        const existenteAtual =
          await tx.inscricaoEvento.findUnique({
            where: {
              eventoId_usuarioId: {
                eventoId,
                usuarioId,
              },
            },
          });

        if (
          existenteAtual &&
          existenteAtual.status !== "CANCELADA"
        ) {
          return {
            tipo: "JA_INSCRITO" as const,
            status: existenteAtual.status,
          };
        }

        const usuariosComVaga =
          eventoAtual.aulaAoVivoId

            ? await listarUsuariosComVagaLive(
                tx,
                eventoAtual.aulaAoVivoId,
                eventoId
              )

            : new Set(
                (
                  await tx.inscricaoEvento.findMany({
                    where: {
                      eventoId,
                      status: {
                        not: "CANCELADA",
                      },
                    },
                    select: {
                      usuarioId: true,
                    },
                  })
                ).map(item => item.usuarioId)
              );

        if (
          eventoAtual.aulaAoVivoId &&
          usuariosComVaga.has(usuarioId)
        ) {
          return {
            tipo: "JA_INSCRITO" as const,
            status: "CONFIRMADA" as const,
          };
        }

        const totalAtual = usuariosComVaga.size;

        if (
          eventoAtual.vagas != null &&
          totalAtual >= eventoAtual.vagas &&
          !usuariosComVaga.has(usuarioId)
        ) {
          return {
            tipo: "SEM_VAGAS" as const,
          };
        }

        if (eventoAtual.linkInscricao) {
          if (
            !linkInscricaoValido(
              eventoAtual.linkInscricao
            ) ||

            !eventoAtual.linkInscricao.trim()
          ) {
            return {
              tipo: "LINK_EXTERNO_INVALIDO" as const,
            };
          }

          return {
            tipo: "LINK_EXTERNO" as const,

            link:
              eventoAtual.linkInscricao.trim(),
          };
        }

        const valorAtual = Number(
          eventoAtual.valorInscricao ?? 0
        );

        if (
          !Number.isFinite(valorAtual) ||
          valorAtual < 0
        ) {
          return {
            tipo: "VALOR_INVALIDO" as const,
          };
        }

        if (valorAtual > 0) {
          return {
            tipo: "PAGAMENTO_NECESSARIO" as const,
            valor: valorAtual,
          };
        }

        const inscricaoAtual =
          await tx.inscricaoEvento.upsert({
            where: {
              eventoId_usuarioId: {
                eventoId,
                usuarioId,
              },
            },
            create: {
              eventoId,
              usuarioId,
              status: "CONFIRMADA",
            },
            update: {
              status: "CONFIRMADA",
            },
          });

        const totalDepois =
          eventoAtual.aulaAoVivoId

            ? (
                await listarUsuariosComVagaLive(
                  tx,
                  eventoAtual.aulaAoVivoId,
                  eventoId
                )
              ).size

            : await tx.inscricaoEvento.count({
                where: {
                  eventoId,
                  status: {
                    not: "CANCELADA",
                  },
                },
              });

        return {
          tipo: "INSCRITO" as const,
          status: inscricaoAtual.status,
          totalInscritos: totalDepois,
          vagasDisponiveis:
            eventoAtual.vagas == null
              ? null
              : Math.max(
                  0,
                  eventoAtual.vagas - totalDepois
                ),
        };
      },
      {
        maxWait: 10000,
        timeout: 15000,
      }
    );

    if (resultado.tipo === "LIVE_METODOLOGIA") {
      return res.status(409).json({
        code: "LIVE_METODOLOGIA",
        message:
          "Esta aula pertence a uma metodologia. Consulte as condições de acesso pelo Learning.",
      });
    }

    if (resultado.tipo === "EVENTO_INDISPONIVEL") {
      return res.status(409).json({
        code: "EVENT_NOT_AVAILABLE",
        message:
          "Este evento nao esta disponivel para inscricoes.",
      });
    }

    if (resultado.tipo === "JA_INSCRITO") {
      return res.json({
        ok: true,
        inscrito: true,
        status: resultado.status,
      });
    }

    if (resultado.tipo === "SEM_VAGAS") {
      return res.status(409).json({
        code: "EVENT_FULL",
        message:
          "As vagas deste evento estao esgotadas.",
      });
    }

    if (
      resultado.tipo === "LINK_EXTERNO_INVALIDO"
    ) {
      return res.status(409).json({
        code: "LINK_INSCRICAO_INVALIDO",

        message:
          "O link de inscrição deste evento precisa ser atualizado pelo organizador.",
      });
    }

    if (resultado.tipo === "LINK_EXTERNO") {
      return res.json({
        ok: true,
        external: true,
        linkInscricao: resultado.link,
      });
    }

    if (resultado.tipo === "VALOR_INVALIDO") {
      return res.status(409).json({
        code: "EVENT_INVALID_AMOUNT",
        message:
          "O valor de inscricao deste evento e invalido.",
      });
    }

    if (resultado.tipo === "PAGAMENTO_NECESSARIO") {
      return res.status(402).json({
        code: "PAYMENT_REQUIRED",
        message:
          "Este evento possui inscricao paga.",
        eventoId,
        valor: resultado.valor,
      });
    }

    return res.status(201).json({
      ok: true,
      inscrito: true,
      status: resultado.status,
      totalInscritos: resultado.totalInscritos,
      vagasDisponiveis: resultado.vagasDisponiveis,
    });
  } catch (error) {
    console.error(
      "participarEvento:",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível realizar a inscrição.",
    });
  }
}

function mapEventoToAgendaItem(ev: any) {
  return {
    id: ev.id,
    tipo: (ev.tipo as any) || "EVENTO",
    tipoLabel: mapEventoTipoLabel(ev.tipo),
    titulo: ev.titulo,
    inicio: ev.dataEvento,
    fim: null,
    origem: "EVENTO" as const,
  };
}

export async function minhaAgenda(req: any, res: Response) {
  try {
    const {
      alvoId,
      atletaId:
        atletaIdQuery,
      from,
      to,
    } =
      req.query as {
        alvoId?: string;
        atletaId?: string;
        from?: string;
        to?: string;
      };

    const agora = new Date();
    const fromDate = parseDate(from) || agora;
    const toDate = parseDate(to) || null;

    const usuarioId =
      String(
        req.user?.id || ""
      ).trim();

    const atletaIdSolicitado =
      String(
        atletaIdQuery ?? ""
      ).trim();

    const activeContext =
      req.user?.activeContext ??
      null;

    const tipoContexto =
      normalizarTipo(
        activeContext?.tipoUsuario
      );

    const tipoUsuarioIdContexto =
      activeContext?.tipoUsuarioId
        ? String(
            activeContext.tipoUsuarioId
          )
        : null;

    const legacyOrganizationId =
      activeContext
        ?.legacyOrganizationId
        ? String(
            activeContext
              .legacyOrganizationId
          )
        : null;

    const organizationType =
      String(
        activeContext
          ?.organizationType || ""
      ).toUpperCase();

    const where: any = {
      arquivadoEm: null,
      dataEvento: {
        gte: fromDate,
      },
      status: EventoStatus.ABERTO,
    };

    if (toDate) {
      where.dataEvento.lte = toDate;
    }

    if (alvoId) {
      const clube =
        await prisma.clube.findUnique({
          where: {
            id:
              String(alvoId),
          },

          select: {
            id: true,
          },
        });

      if (clube) {
          where.clubeId =
            clube.id;
        }
      } else if (
        activeContext?.kind ===
          "ORGANIZATION" &&
        legacyOrganizationId
      ) {
        if (
          organizationType ===
          "CLUBE"
        ) {
          where.clubeId =
            legacyOrganizationId;
        }

        if (
          organizationType ===
          "ESCOLA"
        ) {
          where.escolinhaId =
            legacyOrganizationId;
        }

        if (
          organizationType ===
          "FEDERACAO"
        ) {
          where.federacaoId =
            legacyOrganizationId;
        }

        if (
          organizationType ===
          "MARCA"
        ) {
          where.marcaId =
            legacyOrganizationId;
        }
      } else if (
        activeContext?.kind ===
          "PERSONAL" &&
        tipoContexto ===
          "creator" &&
        usuarioId
      ) {
        where.creatorUsuarioId =
          usuarioId;
      }

    if (
      activeContext?.kind ===
        "PERSONAL" &&
      tipoContexto ===
        "responsavel" &&
      usuarioId &&
      atletaIdSolicitado
    ) {
      const vinculo =
        await prisma.responsavelAtleta.findUnique({
          where: {
            responsavelUsuarioId_atletaId:
              {
                responsavelUsuarioId:
                  usuarioId,

                atletaId:
                  atletaIdSolicitado,
              },
          },

          include: {
            atleta: {
              select: {
                id: true,
                usuarioId: true,
              },
            },
          },
        });

      if (
        !vinculo ||
        vinculo.status !==
          "ATIVO"
      ) {
        return res
          .status(403)
          .json({
            code:
              "ATLETA_ACCESS_DENIED",

            error:
              "Você não possui acesso à agenda deste atleta.",
          });
      }

      const atletaId =
        vinculo.atleta.id;

      const atletaUsuarioId =
        vinculo.atleta
          .usuarioId;

      const eventoWhereAtleta: any = {
        arquivadoEm: null,

        status:
          EventoStatus.ABERTO,

        dataEvento: {
          gte:
            fromDate,
        },
      };

      if (toDate) {
        eventoWhereAtleta
          .dataEvento.lte =
          toDate;
      }

      const [
        convocacoes,
        inscricoes,
      ] =
        await Promise.all([
          prisma.eventoConvocado.findMany({
            where: {
              atletaId,

              status: {
                in: ["PENDENTE", "CONFIRMADO"],
              },

              evento: eventoWhereAtleta,
            },

            include: {
              evento: {
                select: {
                  id: true,
                  tipo: true,
                  titulo: true,
                  dataEvento:
                    true,
                },
              },
            },
          }),

          prisma.inscricaoEvento.findMany({
            where: {
              usuarioId:
                atletaUsuarioId,

              status: {
                not:
                  "CANCELADA",
              },

              evento:
                eventoWhereAtleta,
            },

            include: {
              evento: {
                select: {
                  id: true,
                  tipo: true,
                  titulo: true,
                  dataEvento:
                    true,
                },
              },
            },
          }),
        ]);

      const mapa =
        new Map<
          string,
          {
            id: string;
            tipo: any;
            titulo: string;
            inicio: Date;
            fim: null;
          }
        >();

      for (
        const item of
          convocacoes
      ) {
        mapa.set(
          item.evento.id,
          {
            id:
              item.evento.id,

            tipo:
              item.evento.tipo ??
              "EVENTO",

            titulo:
              item.evento
                .titulo,

            inicio:
              item.evento
                .dataEvento,

            fim:
              null,
          }
        );
      }

      for (
        const item of
          inscricoes
      ) {
        mapa.set(
          item.evento.id,
          {
            id:
              item.evento.id,

            tipo:
              item.evento.tipo ??
              "EVENTO",

            titulo:
              item.evento
                .titulo,

            inicio:
              item.evento
                .dataEvento,

            fim:
              null,
          }
        );
      }

      return res.json(
        Array.from(
          mapa.values()
        ).sort(
          (a, b) =>
            new Date(
              a.inicio
            ).getTime() -
            new Date(
              b.inicio
            ).getTime()
        )
      );
    }

    if (
      activeContext?.kind ===
        "PERSONAL" &&
      tipoContexto ===
        "atleta" &&
      usuarioId
    ) {
      const atletaId =
        tipoUsuarioIdContexto;

      if (!atletaId) {
        return res.json([]);
      }

      const eventoWhereAtleta:
        any = {
          arquivadoEm: null,

          status: "ABERTO",

        dataEvento: {
          gte:
            fromDate,
        },
      };

      if (toDate) {
        eventoWhereAtleta
          .dataEvento.lte =
          toDate;
      }

      if (alvoId) {
        const clube =
          await prisma.clube.findUnique({
            where: {
              id:
                String(alvoId),
            },

            select: {
              id: true,
            },
          });

        if (clube) {
          eventoWhereAtleta.clubeId =
            clube.id;
        }
      }

      const [
        convocacoes,
        inscricoes,
      ] = await Promise.all([
        prisma.eventoConvocado.findMany({
          where: {
            atletaId,

            status: {
              in: ["PENDENTE", "CONFIRMADO"],
            },

            evento: eventoWhereAtleta,
          },

          include: {
            evento: {
              select: {
                id: true,
                tipo: true,
                titulo: true,
                dataEvento: true,
              },
            },
          },

          orderBy: {
            evento: {
              dataEvento:
                "asc",
            },
          },

          take: 200,
        }),

        prisma.inscricaoEvento.findMany({
          where: {
            usuarioId,

            status: {
              not:
                "CANCELADA",
            },

            evento:
              eventoWhereAtleta,
          },

          include: {
            evento: {
              select: {
                id: true,
                tipo: true,
                titulo: true,
                dataEvento: true,
              },
            },
          },

          take: 200,
        }),
      ]);

      const mapa =
        new Map<
          string,
          {
            id: string;
            tipo: any;
            titulo: string;
            inicio: Date;
            fim: null;
          }
        >();

      for (
        const item of convocacoes
      ) {
        mapa.set(
          item.evento.id,
          {
            id:
              item.evento.id,

            tipo:
              item.evento.tipo ??
              "EVENTO",

            titulo:
              item.evento.titulo,

            inicio:
              item.evento.dataEvento,

            fim:
              null,
          }
        );
      }

      for (
        const item of inscricoes
      ) {
        mapa.set(
          item.evento.id,
          {
            id:
              item.evento.id,

            tipo:
              item.evento.tipo ??
              "EVENTO",

            titulo:
              item.evento.titulo,

            inicio:
              item.evento.dataEvento,

            fim:
              null,
          }
        );
      }

      const items =
        Array.from(
          mapa.values()
        ).sort(
          (a, b) =>
            new Date(
              a.inicio
            ).getTime() -
            new Date(
              b.inicio
            ).getTime()
        );

      return res.json(items);
    }

    const eventos = await prisma.evento.findMany({
      where,
      orderBy: { dataEvento: "asc" },
      take: 100,
    });

    const items = eventos.map(mapEventoToAgendaItem);
    return res.json(items);

  } catch (e) {
    console.error("Erro em eventos.minhaAgenda:", e);
    return res
      .status(500)
      .json({ error: "Erro ao carregar agenda de eventos" });
  }
}

export async function eventosDoAtleta(
  req: any,
  res: Response
) {
  try {
    const usuarioId =
      String(
        req.user?.id ||
          req.userId ||
          ""
      ).trim();

    if (!usuarioId) {
      return res.json([]);
    }

    const activeContext =
      req.user?.activeContext ??
      null;

    const contextoAtletaAtivo =
      activeContext?.kind ===
        "PERSONAL" &&
      normalizarTipo(
        activeContext?.tipoUsuario
      ) ===
        "atleta";

    if (!contextoAtletaAtivo) {
      return res.json([]);
    }

    const atletaId =
      String(
        activeContext?.profileId ||
          activeContext?.tipoUsuarioId ||
          ""
      ).trim();

    if (!atletaId) {
      return res.json([]);
    }

    const atleta =
      await prisma.atleta.findFirst({
        where: {
          id:
            atletaId,

          usuarioId,
        },

        select: {
          id: true,
        },
      });

    if (!atleta?.id) {
      return res.json([]);
    }

    const agora =
      new Date();

    const [
      convocacoes,
      inscricoes,
    ] =
      await Promise.all([
        prisma.eventoConvocado.findMany({
          where: {
            atletaId: atleta.id,

            status: {
              in: ["PENDENTE", "CONFIRMADO"],
            },

            evento: {
              arquivadoEm: null,

              status: "ABERTO",

              dataEvento: {
                gte: agora,
              },
            },
          },

          include: {
            evento: {
              select: {
                id: true,
                tipo: true,
                titulo: true,
                dataEvento:
                  true,
              },
            },
          },

          take: 200,
        }),

        prisma.inscricaoEvento.findMany({
          where: {
            usuarioId,

            status: {
              not:
                "CANCELADA",
            },

            evento: {
              status:
                "ABERTO",

              dataEvento: {
                gte:
                  agora,
              },
            },
          },

          include: {
            evento: {
              select: {
                id: true,
                tipo: true,
                titulo: true,
                dataEvento:
                  true,
              },
            },
          },

          take: 200,
        }),
      ]);

    const mapa =
      new Map<string, any>();

    for (
      const item of
      convocacoes
    ) {
      mapa.set(
        item.evento.id,
        {
          id:
            item.evento.id,

          tipo:
            item.evento.tipo ??
            "EVENTO",

          titulo:
            item.evento.titulo,

          inicio:
            item.evento
              .dataEvento,

          fim:
            null,
        }
      );
    }

    for (
      const item of
      inscricoes
    ) {
      mapa.set(
        item.evento.id,
        {
          id:
            item.evento.id,

          tipo:
            item.evento.tipo ??
            "EVENTO",

          titulo:
            item.evento.titulo,

          inicio:
            item.evento
              .dataEvento,

          fim:
            null,
        }
      );
    }

    const items =
      Array.from(
        mapa.values()
      ).sort(
        (a, b) =>
          new Date(
            a.inicio
          ).getTime() -
          new Date(
            b.inicio
          ).getTime()
      );

    return res.json(
      items
    );
  } catch (error) {
    console.error(
      "Erro em eventos.eventosDoAtleta:",
      error
    );

    return res.status(500).json({
      error:
        "Erro ao carregar eventos do atleta",
    });
  }
}

function normalizarTipo(tipo?: string | null) {
  return String(tipo || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function contextoCreatorAtivo(req: any) {
  const activeContext =
    req.user?.activeContext;

  return (
    activeContext?.kind ===
      "PERSONAL" &&
    String(
      activeContext.tipoUsuario ||
        ""
    ).toLowerCase() ===
      "creator"
  );
}

export async function listarMeusEventosCreator(req: any, res: Response) {
  try {
    const usuarioId = String(req.user?.id || "").trim();

    if (!usuarioId) {
      return res.status(401).json({ error: "Não autenticado." });
    }

    if (
      !contextoCreatorAtivo(req)
    ) {
      return res.status(403).json({
        error:
          "Selecione seu perfil Creator para acessar estes eventos.",
        code:
          "CREATOR_CONTEXT_REQUIRED",
      });
    }

    const eventos = await prisma.evento.findMany({
      where: {
        creatorUsuarioId: usuarioId,
        organizacaoId: null,
        arquivadoEm: null,
        creatorTipo: {
          equals: "Creator",
          mode: "insensitive",
        },
      },
      orderBy: { dataEvento: "asc" },
    });

    return res.json(
      eventos.map((ev) => ({
        ...ev,
        tipoLabel: mapEventoTipoLabel(ev.tipo),
      }))
    );
  } catch (e) {
    console.error("Erro listarMeusEventosCreator:", e);
    return res.status(500).json({ error: "Erro ao listar eventos do creator." });
  }
}

export async function criarEventoCreator(req: any, res: Response) {
  try {
    const usuarioId = String(req.user?.id || "").trim();

    if (!usuarioId) {
      return res.status(401).json({ error: "Não autenticado." });
    }

    const podeCriar =
      await canPermission(
        usuarioId,
        "CRIAR_EVENTO",
      );

    if (!podeCriar) {
      return res.status(403).json({
        error: "Este tipo de usuário não pode criar eventos.",
      });
    }

    if (
      !contextoCreatorAtivo(req)
    ) {
      return res.status(403).json({
        error:
          "Selecione seu perfil Creator para criar eventos nesta área.",
        code:
          "CREATOR_CONTEXT_REQUIRED",
      });
    }

    const {
      titulo,
      tipo,
      status,
      dataEvento,
      inscricaoInicio,
      inscricaoFim,
      descricao,
      cidade,
      estado,
      pais,
      endereco,
      local,
      vagas,
      valorInscricao,
      linkInscricao,
      requisitos,
    } = req.body;

    if (!linkInscricaoValido(linkInscricao)) {
      return res.status(400).json({
        code: "LINK_INSCRICAO_INVALIDO",
        message: "Informe um link de inscrição HTTPS válido.",
      });
    }

    if (
      vagas !== undefined &&
      vagas !== null &&
      vagas !== ""
    ) {
      const numeroVagas = Number(vagas);

      if (
        (
          typeof vagas !== "number" &&
          typeof vagas !== "string"
        ) ||
        !Number.isSafeInteger(numeroVagas) ||
        numeroVagas <= 0 ||
        numeroVagas > 1000
      ) {
        return res.status(400).json({
          code: "VAGAS_INVALIDAS",
          message:
            "Informe uma quantidade inteira entre 1 e 1000 vagas.",
        });
      }
    }

    const dataEventoDia = parseDate(dataEvento);
    const inscricaoInicioDate = parseDate(inscricaoInicio);
    const inscricaoFimDate = parseDate(inscricaoFim);

    const erroDatas = validarDatasEventoPayload({
      dataEvento: dataEventoDia,
      inscricaoInicio: inscricaoInicioDate,
      inscricaoFim: inscricaoFimDate,
    });

    if (erroDatas) {
      return res.status(400).json({ error: erroDatas });
    }

    if (!dataEventoDia) {
      return res.status(400).json({ error: "Data do evento é obrigatória." });
    }

    const dataEventoValida: Date = dataEventoDia;
    const tituloNormalizado = String(titulo || "").trim();

    const eventoDuplicado = await prisma.evento.findFirst({
      where: {
        creatorUsuarioId: usuarioId,
        organizacaoId: null,
        dataEvento: dataEventoValida,
        arquivadoEm: null,
        creatorTipo: {
          equals: "Creator",
          mode: "insensitive",
        },
        titulo: {
          equals: tituloNormalizado,
          mode: "insensitive",
        },

        status: {
          not: "CANCELADO",
        },
      },

      select: {
        id: true,
      },
    });

    if (eventoDuplicado) {
      return res.status(409).json({
        error:
          "Você já possui um evento com esse mesmo nome e horário.",
        code: "EVENTO_DUPLICADO",
        eventoId: eventoDuplicado.id,
      });
    }

    let requisitosArr: string[] = [];

    if (Array.isArray(requisitos)) {
      requisitosArr = requisitos.map((r: any) => String(r).trim()).filter(Boolean);
    } else if (typeof requisitos === "string" && requisitos.trim()) {
      requisitosArr = requisitos
        .split(",")
        .map((r: string) => r.trim())
        .filter(Boolean);
    }

    const data: any = {
      creatorUsuarioId: usuarioId,
      creatorTipo: "creator",

      titulo: tituloNormalizado,
      tipo: (tipo as any) || "EVENTO",
      status: (status as any) || "ABERTO",
      dataEvento: dataEventoValida,
      inscricaoInicio: inscricaoInicioDate || null,
      inscricaoFim: inscricaoFimDate || null,
      descricao: descricao || null,
      cidade: cidade || null,
      estado: estado || null,
      pais: pais || null,
      endereco: endereco || local || null,
      local: local || null,
      vagas: vagas != null && vagas !== "" ? Number(vagas) : null,
      valorInscricao:
        valorInscricao != null && valorInscricao !== ""
          ? String(valorInscricao)
          : null,
      linkInscricao: String(linkInscricao ?? "").trim() || null,
      requisitos: requisitosArr,
    };

    const evento =
      await executarTransacaoAutorizacao(async tx => {
        const contextoAtual =
          await getActiveContext(
            usuarioId,
            tx,
          );

        if (
          contextoAtual?.kind !== "PERSONAL" ||
          String(
            contextoAtual.tipoUsuario
          ).toLowerCase() !== "creator" ||
          !(await canPermission(
            usuarioId,
            "CRIAR_EVENTO",
            tx,
          ))
        ) {
          throw new Error(
            "EVENTO_AUTORIZACAO_ALTERADA"
          );
        }

        await exigirCreatorParaConteudoPagoTx(
          tx,
          {
            kind: "PERSONAL",
            usuarioId,
          },
          Number(valorInscricao ?? 0),
        );

        return tx.evento.create({
          data,
        });
      });

    syncEventos({
      clubeId: data.clubeId || null,
      escolinhaId: data.escolinhaId || null,
    });

    return res.status(201).json({
      ...evento,
      tipoLabel: mapEventoTipoLabel(evento.tipo),
    });
  } catch (e) {
    if (e instanceof CreatorMonetizacaoError) {
      return res.status(e.statusCode).json({
        code: e.code,
        message: e.message,
        error: e.message,
      });
    }

    if (
      e instanceof Error &&
      "statusCode" in e &&
      e.statusCode === 400
    ) {
      return res.status(400).json({
        code: "VALOR_INVALIDO",
        message: e.message,
        error: e.message,
      });
    }

    if (
      tratarErroAutorizacaoEvento(
        e,
        res,
      )
    ) {
      return;
    }

    console.error("Erro criarEventoCreator:", e);
    return res.status(500).json({ error: "Erro ao criar evento do creator." });
  }
}

export async function getEventoCreatorById(req: any, res: Response) {
  try {
    const usuarioId = String(req.user?.id || "").trim();
    const { id } = req.params;

    if (!usuarioId) {
      return res.status(401).json({ error: "Não autenticado." });
    }

    if (
      !contextoCreatorAtivo(req)
    ) {
      return res.status(403).json({
        error:
          "Selecione seu perfil Creator para acessar este evento.",
        code:
          "CREATOR_CONTEXT_REQUIRED",
      });
    }

    const evento = await prisma.evento.findFirst({
      where: {
        id: String(id),
        creatorUsuarioId: usuarioId,
        organizacaoId: null,
        arquivadoEm: null,
        creatorTipo: {
          equals: "Creator",
          mode: "insensitive",
        },
      },
      include: {
        aulaAoVivo: {
          select: {
            dataFim: true,
          },
        },
      },
    });

    if (!evento) {
      return res.status(404).json({ error: "Evento não encontrado." });
    }

    return res.json({
      ...evento,
      tipoLabel: mapEventoTipoLabel(evento.tipo),
    });
  } catch (e) {
    console.error("Erro getEventoCreatorById:", e);
    return res.status(500).json({ error: "Erro ao buscar evento." });
  }
}

export async function atualizarEventoCreator(req: any, res: Response) {
  try {
    const usuarioId = String(req.user?.id || "").trim();
    const { id } = req.params;

    if (!usuarioId) {
      return res.status(401).json({ error: "Não autenticado." });
    }

    const podeCriar =
      await canPermission(
        usuarioId,
        "CRIAR_EVENTO",
      );

    if (
      !contextoCreatorAtivo(req)
    ) {
      return res.status(403).json({
        error:
          "Selecione seu perfil Creator para editar eventos nesta área.",
        code:
          "CREATOR_CONTEXT_REQUIRED",
      });
    }

    if (!podeCriar) {
      return res.status(403).json({
        error: "Este tipo de usuário não pode editar eventos.",
      });
    }

    const existente = await prisma.evento.findFirst({
      where: {
        id: String(id),
        creatorUsuarioId: usuarioId,
        organizacaoId: null,
        arquivadoEm: null,
        creatorTipo: {
          equals: "Creator",
          mode: "insensitive",
        },
      },
    });

    if (!existente) {
      return res.status(404).json({ error: "Evento não encontrado." });
    }

    if (existente.status !== "ABERTO") {
      return res.status(409).json({
        code: "EVENTO_NAO_EDITAVEL",
        message: "Eventos encerrados ou cancelados não podem ser editados.",
      });
    }

    if (
      [
        "tipo",
        "status",
        "valorInscricao",
        "precoAcesso",
        "acessoPago",
        "aulaAoVivoId",
        "creatorUsuarioId",
        "organizacaoId",
      ].some((campo) => req.body?.[campo] !== undefined)
    ) {
      return res.status(400).json({
        code: "EVENTO_CAMPO_IMUTAVEL",
        message: "Tipo, preço, status e proprietário não podem ser alterados na edição.",
      });
    }

    if (existente.aulaAoVivoId) {
      return res.status(409).json({
        code: "LIVE_REQUER_EDICAO_SINCRONIZADA",
        message: "Esta live deve ser editada pelo fluxo que sincroniza Evento e AulaAoVivo.",
      });
    }

    const {
      titulo,
      dataEvento,
      inscricaoInicio,
      inscricaoFim,
      descricao,
      cidade,
      estado,
      pais,
      endereco,
      local,
      vagas,
      linkInscricao,
      requisitos,
    } = req.body;

    const dataEventoDia =
      dataEvento === undefined
        ? existente.dataEvento
        : parseDate(dataEvento);

    const inscricaoInicioDate =
      inscricaoInicio === undefined
        ? existente.inscricaoInicio
        : parseDate(inscricaoInicio);

    const inscricaoFimDate =
      inscricaoFim === undefined
        ? existente.inscricaoFim
        : parseDate(inscricaoFim);

    if (
      (
        inscricaoInicio !== undefined &&
        inscricaoInicio !== null &&
        inscricaoInicio !== "" &&
        !inscricaoInicioDate
      ) ||
      (
        inscricaoFim !== undefined &&
        inscricaoFim !== null &&
        inscricaoFim !== "" &&
        !inscricaoFimDate
      )
    ) {
      return res.status(400).json({
        code: "DATA_INSCRICAO_INVALIDA",
        message: "Informe datas de inscrição válidas.",
      });
    }

    const erroDatas = validarDatasEventoPayload({
      dataEvento: dataEventoDia,
      inscricaoInicio: inscricaoInicioDate,
      inscricaoFim: inscricaoFimDate,
      inscricaoInicioOriginal: existente.inscricaoInicio,
      inscricaoFimOriginal: existente.inscricaoFim,
    });

    if (erroDatas) {
      return res.status(400).json({ error: erroDatas });
    }

    if (!dataEventoDia) {
      return res.status(400).json({ error: "Data do evento é obrigatória." });
    }

    const dataEventoValida: Date = dataEventoDia;
    const tituloNormalizado =
      titulo === undefined
        ? existente.titulo
        : String(titulo || "").trim();

    if (
      !tituloNormalizado ||
      tituloNormalizado.length > 200
    ) {
      return res.status(400).json({
        code: "TITULO_INVALIDO",
        message: "Informe um título com até 200 caracteres.",
      });
    }

    const vagasFinal =
      vagas === undefined
        ? existente.vagas
        : vagas === null || vagas === ""
          ? null
          : Number(vagas);

    if (
      vagasFinal !== null &&
      (
        !Number.isSafeInteger(vagasFinal) ||
        vagasFinal <= 0 ||
        vagasFinal > 1000
      )
    ) {
      return res.status(400).json({
        code: "VAGAS_INVALIDAS",
        message: "Informe uma quantidade inteira e positiva de vagas.",
      });
    }

    const eventoDuplicado = await prisma.evento.findFirst({
      where: {
        creatorUsuarioId: usuarioId,
        organizacaoId: null,
        dataEvento: dataEventoValida,
        arquivadoEm: null,
        creatorTipo: {
          equals: "Creator",
          mode: "insensitive",
        },
        titulo: {
          equals: tituloNormalizado,
          mode: "insensitive",
        },

        status: {
          not: "CANCELADO",
        },

        id: {
          not: String(id),
        },
      },

      select: {
        id: true,
      },
    });

    if (eventoDuplicado) {
      return res.status(409).json({
        error:
          "Você já possui outro evento com esse mesmo nome e horário.",
        code: "EVENTO_DUPLICADO",
      });
    }

    let requisitosArr: string[] = [];

    if (Array.isArray(requisitos)) {
      requisitosArr = requisitos.map((r: any) => String(r).trim()).filter(Boolean);
    } else if (typeof requisitos === "string" && requisitos.trim()) {
      requisitosArr = requisitos
        .split(",")
        .map((r: string) => r.trim())
        .filter(Boolean);
    }

    const data = {
      titulo: tituloNormalizado,
      dataEvento: dataEventoValida,
      inscricaoInicio: inscricaoInicioDate,
      inscricaoFim: inscricaoFimDate,

      descricao:
        descricao === undefined
          ? existente.descricao
          : descricao || null,

      cidade:
        cidade === undefined
          ? existente.cidade
          : cidade || null,

      estado:
        estado === undefined
          ? existente.estado
          : estado || null,

      pais:
        pais === undefined
          ? existente.pais
          : pais || null,

      endereco:
        endereco === undefined
          ? existente.endereco
          : endereco || local || null,

      local:
        local === undefined
          ? existente.local
          : local || null,

      vagas: vagasFinal,

      linkInscricao:
        linkInscricao === undefined
          ? existente.linkInscricao
          : String(linkInscricao || "").trim() || null,

      requisitos:
        requisitos === undefined
          ? existente.requisitos
          : requisitosArr,
    };

    if (!linkInscricaoValido(data.linkInscricao)) {
      return res.status(400).json({
        code: "LINK_INSCRICAO_INVALIDO",
        message: "Informe um link de inscrição HTTPS válido.",
      });
    }

    const {
      evento,
      notificacoesIds,
    } = await executarTransacaoAutorizacao(async tx => {
        const contextoAtual =
          await getActiveContext(
            usuarioId,
            tx,
          );

        if (
          contextoAtual?.kind !== "PERSONAL" ||
          String(
            contextoAtual.tipoUsuario
          ).toLowerCase() !== "creator" ||
          !(await canPermission(
            usuarioId,
            "CRIAR_EVENTO",
            tx,
          ))
        ) {
          throw new Error(
            "EVENTO_AUTORIZACAO_ALTERADA"
          );
        }

      await tx.$queryRaw`
        SELECT "id"
        FROM "Evento"
        WHERE "id" = ${existente.id}
        FOR UPDATE
      `;

      const eventoAntes =
        await tx.evento.findUniqueOrThrow({
          where: {
            id: existente.id,
          },
        });

      if (vagasFinal !== null) {
        const inscritos = await tx.inscricaoEvento.count({
          where: {
            eventoId: existente.id,
            status: {
              not: "CANCELADA",
            },
          },
        });

        if (vagasFinal < inscritos) {
          throw new Error("VAGAS_MENORES_QUE_INSCRITOS");
        }
      }

      const alterado = await tx.evento.updateMany({
        where: {
          id: existente.id,
          creatorUsuarioId: usuarioId,
          organizacaoId: null,
          arquivadoEm: null,
          status: EventoStatus.ABERTO,
          aulaAoVivoId: null,

          creatorTipo: {
            equals: "Creator",
            mode: "insensitive",
          },
        },
        data,
      });

      if (alterado.count !== 1) {
        throw new Error("EVENTO_ESTADO_ALTERADO");
      }

      const eventoDepois =
        await tx.evento.findUniqueOrThrow({
          where: {
            id: existente.id,
          },
        });

      const organizador =
        await tx.usuario.findUnique({
          where: {
            id: usuarioId,
          },

          select: {
            nome: true,
          },
        });

      const notificacoesIds =
        await registrarNotificacoesAlteracaoTx(
          tx,
          {
            eventoId: eventoDepois.id,

            actorId: usuarioId,

            titulo: eventoDepois.titulo,

            organizador:
              organizador?.nome || "Creator",

            anterior: eventoAntes,

            atual: eventoDepois,
          }
        );

      return {
        evento: eventoDepois,
        notificacoesIds,
      };
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    syncEventos({
      clubeId: evento.clubeId || null,
      escolinhaId: evento.escolinhaId || null,
    });

    return res.json({
      ...evento,
      tipoLabel: mapEventoTipoLabel(evento.tipo),
    });
  } catch (e: any) {
    if (
      tratarErroAutorizacaoEvento(
        e,
        res,
      )
    ) {
      return;
    }

    if (e?.message === "VAGAS_MENORES_QUE_INSCRITOS") {
      return res.status(409).json({
        code: "VAGAS_MENORES_QUE_INSCRITOS",
        message:
          "A quantidade de vagas não pode ser menor que a quantidade de inscrições existentes.",
      });
    }

    if (
      e?.code === "P2025" ||
      e?.message === "EVENTO_ESTADO_ALTERADO"
    ) {
      return res.status(409).json({
        code: "EVENTO_ESTADO_ALTERADO",
        message:
          "Este evento foi cancelado, apagado ou alterado. Atualize a página.",
      });
    }

    console.error("Erro atualizarEventoCreator:", e);

    return res.status(500).json({
      error: "Erro ao editar evento.",
    });
  }
}

export async function deletarEventoCreator(
  req: any,
  res: Response
) {
  try {
    const usuarioId = String(
      req.user?.id || ""
    ).trim();

    const id = String(
      req.params.id || ""
    ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        error: "Não autenticado.",
      });
    }

    if (
      !contextoCreatorAtivo(req) ||
      !(await canPermission(
        usuarioId,
        "CRIAR_EVENTO"
      ))
    ) {
      return res.status(403).json({
        code: "CREATOR_CONTEXT_REQUIRED",
        message:
          "Selecione um perfil Creator autorizado.",
      });
    }

    const evento = await prisma.evento.findFirst({
      where: {
        id,
        creatorUsuarioId: usuarioId,
        organizacaoId: null,
        creatorTipo: {
          equals: "Creator",
          mode: "insensitive",
        },
        arquivadoEm: null,
      },
    });

    if (!evento) {
      return res.status(404).json({
        message: "Evento não encontrado.",
      });
    }

    if (
      evento.aulaAoVivoId &&
      !(await canPermission(
        usuarioId,
        "CRIAR_AULA_AO_VIVO"
      ))
    ) {
      return res.status(403).json({
        code: "LIVE_PERMISSAO_NEGADA",
        message: "Sem permissão para gerenciar a live.",
      });
    }

    const resultado =
      await arquivarEventoOuLive({
        usuarioId,
        eventoId: evento.id,
      });

    syncEventos({
      clubeId: evento.clubeId,
      escolinhaId: evento.escolinhaId,
    });

    return res.json({
      ...resultado,
      message: "Evento apagado com sucesso.",
    });
  } catch (erro) {
    if (erro instanceof EventoArquivamentoError) {
      return res.status(erro.statusCode).json({
        code: erro.code,
        message: erro.message,
      });
    }

    console.error(
      "Erro deletarEventoCreator:",
      erro
    );

    return res.status(500).json({
      message: "Erro ao apagar evento.",
    });
  }
}