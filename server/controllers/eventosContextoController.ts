import type { Request, Response } from "express";
import {
  EventoStatus,
  EventoTipo,
  type Prisma,
} from "@prisma/client";
import { prisma } from "../prisma.js";
import { getActiveContext } from "../services/activeContext.js";
import { canPermission } from "../services/permissions.js";
import {
  arquivarEventoOuLive,
  EventoArquivamentoError,
} from "../services/eventoArquivamentoService.js";
import { getIO } from "../socket.js";
import {
  normalizarConvidadosEvento,
} from "../services/liveConvidadosService.js";
import {
  LiveInscricaoError,
  normalizarVagasLive,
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
  registrarNotificacoesAlteracaoTx,
  distribuirNotificacoesAlteracao,
} from "../services/eventoNotificacaoAlteracaoService.js";
import {
  CreatorMonetizacaoError,
  exigirCreatorParaConteudoPagoTx,
} from "../services/creatorMonetizacaoService.js";

function sincronizarEventosContexto(evento: {
  clubeId?: string | null;
  escolinhaId?: string | null;
}) {
  const io = getIO?.();

  if (!io) return;

  io.to("public:eventos").emit(
    "eventos:sync",
    {
      scope: "public",
    }
  );

  if (evento.clubeId) {
    io.to(`clube:${evento.clubeId}`).emit(
      "eventos:sync",
      {
        scope: "clube",
        id: evento.clubeId,
      }
    );
  }

  if (evento.escolinhaId) {
    io.to(`escolinha:${evento.escolinhaId}`).emit(
      "eventos:sync",
      {
        scope: "escolinha",
        id: evento.escolinhaId,
      }
    );
  }
}

export async function criarEventoNoContextoAtivo(req: Request & { user?: any; userId?: string }, res: Response) {
  try {
    const usuarioId = String(req.userId ?? req.user?.id ?? "").trim();
    if (!usuarioId) return res.status(401).json({ code: "AUTH_REQUIRED", message: "Entre novamente." });

    const contexto = await getActiveContext(usuarioId);
    if (!contexto) return res.status(403).json({ code: "ACTIVE_CONTEXT_REQUIRED", message: "Selecione um perfil ativo." });

    const tipoSolicitado = String(req.body?.tipo ?? "EVENTO").toUpperCase().trim();
    const live = tipoSolicitado === "LIVE" || tipoSolicitado === "AULA_AO_VIVO";
    const tipo = live ? EventoTipo.AULA_AO_VIVO : tipoSolicitado as EventoTipo;
    if (!Object.values(EventoTipo).includes(tipo)) {
      return res.status(400).json({ code: "EVENTO_TIPO_INVALIDO", message: `Tipo não permitido no schema: ${tipoSolicitado}.` });
    }
    if (!(await canPermission(usuarioId, "CRIAR_EVENTO")) || (live && !(await canPermission(usuarioId, "CRIAR_AULA_AO_VIVO")))) {
      return res.status(403).json({ code: "EVENTO_PERMISSAO_NEGADA", message: "O perfil ativo não pode criar este tipo de evento." });
    }

    const titulo = String(req.body?.titulo ?? "").trim().replace(/\s+/g, " ");
    if (!titulo || titulo.length > 200) return res.status(400).json({ message: "Informe título com até 200 caracteres." });
    const dataEvento = new Date(req.body?.dataEvento ?? "");
    if (Number.isNaN(+dataEvento) || dataEvento <= new Date() || dataEvento.getFullYear() > 2050) {
      return res.status(400).json({ message: "Informe uma data futura válida até 2050." });
    }
    const parseOptional = (v: unknown): Date | null => v ? new Date(String(v)) : null;
    const inscricaoInicio = parseOptional(req.body?.inscricaoInicio);
    const inscricaoFim = parseOptional(req.body?.inscricaoFim);
    const dataFim = parseOptional(req.body?.dataFim);
    if (
      [inscricaoInicio, inscricaoFim, dataFim].some(
        d =>
          d !== null &&
          (
            !Number.isFinite(d.getTime()) ||
            d.getFullYear() > 2050
          )
      )
    ) {
      return res.status(400).json({
        code: "DATA_ADICIONAL_INVALIDA",
        message:
          "Informe datas adicionais válidas até o ano de 2050.",
      });
    }
    if (Boolean(inscricaoInicio) !== Boolean(inscricaoFim) ||
        (inscricaoInicio && (inscricaoInicio <= new Date() || !inscricaoFim || inscricaoFim <= inscricaoInicio || inscricaoFim >= dataEvento)) ||
        (dataFim && dataFim <= dataEvento)) {
      return res.status(400).json({ message: "Confira a ordem das datas de inscrição e término." });
    }

    const vagasRaw = req.body?.vagas;
    let vagas: number | null;

    try {
      vagas = normalizarVagasLive(
        req.body?.vagas
      );
    } catch (error) {
      if (error instanceof LiveInscricaoError) {
        return res.status(error.status).json({
          code: error.code,
          message: error.message,
        });
      }

      throw error;
    }

    const precoRaw = req.body?.valorInscricao;
    const valorInscricao = precoRaw == null || precoRaw === "" ? null : Number(precoRaw);
    if (valorInscricao !== null && (!Number.isFinite(valorInscricao) || valorInscricao < 0)) return res.status(400).json({ message: "Valor inválido." });
    const linkInscricao = String(req.body?.linkInscricao ?? "").trim();
      if (linkInscricao) {
        try {
          const url = new URL(linkInscricao);
          if (url.protocol !== "https:" || !url.hostname) {
            return res.status(400).json({ code: "LINK_INSCRICAO_INVALIDO", message: "Informe um link HTTPS válido." });
          }
        } catch {
          return res.status(400).json({ code: "LINK_INSCRICAO_INVALIDO", message: "Informe um link HTTPS válido." });
        }
      }
      if (live && (valorInscricao ?? 0) > 0 && linkInscricao) {
        return res.status(400).json({
          code: "LIVE_PAGA_LINK_EXTERNO_INCOMPATIVEL",
          message: "Lives pagas usam o checkout da FootEra. Retire o link de inscrição externo.",
        });
      }
      const status = String(req.body?.status || "ABERTO").toUpperCase() as EventoStatus;
      if (!Object.values(EventoStatus).includes(status) || (live && status !== EventoStatus.ABERTO)) {
        return res.status(400).json({ message: live ? "Live nova deve iniciar em Aberto." : "Status inválido." });
      }

    const owner: {
      organizacaoId?: string;
      clubeId?: string;
      escolinhaId?: string;
      marcaId?: string;
      federacaoId?: string;
      creatorUsuarioId?: string;
      creatorTipo?: string;
    } = {};
    const contextoAula: {
      contextoKind: string;
      contextoTipo: string;
      contextoPerfilId?: string | null;
      contextoOrganizacaoId?: string | null;
      contextoLegacyOrganizationId?: string | null;
      replayOrganizacaoId?: string | null;
    } = { contextoKind: contexto.kind, contextoTipo: "" };

    if (contexto.kind === "ORGANIZATION") {
      const tipoOrg = String(contexto.organizationType ?? "").toUpperCase();
      const orgId = String(contexto.organizationId ?? "");
      const legacy = String(contexto.legacyOrganizationId ?? "");
      if (!orgId || !legacy || !["CLUBE", "ESCOLA", "MARCA", "FEDERACAO"].includes(tipoOrg)) {
        return res.status(403).json({ code: "ORGANIZATION_CONTEXT_INVALID", message: "Organização ativa incompleta." });
      }
      owner.organizacaoId = orgId;
      if (tipoOrg === "CLUBE") owner.clubeId = legacy;
      if (tipoOrg === "ESCOLA") owner.escolinhaId = legacy;
      if (tipoOrg === "MARCA") owner.marcaId = legacy;
      if (tipoOrg === "FEDERACAO") owner.federacaoId = legacy;
      contextoAula.contextoTipo = tipoOrg;
      contextoAula.contextoOrganizacaoId = orgId;
      contextoAula.contextoLegacyOrganizationId = legacy;
      contextoAula.replayOrganizacaoId = orgId;
    } else if (contexto.kind === "PERSONAL") {
      const papelOriginal = String(
        contexto.tipoUsuario ?? contexto.role ?? ""
      ).trim();

      const papeisPermitidos = ["Professor", "Olheiro", "Creator"];

      const papel = papeisPermitidos.find(
        p => p.toLowerCase() === papelOriginal.toLowerCase()
      );

      if (!papel) {
        return res.status(403).json({
          code: "PERSONAL_CONTEXT_INVALID",
          message: "Papel pessoal não autorizado.",
        });
      }
      owner.creatorUsuarioId = usuarioId;
      owner.creatorTipo = papel;
      contextoAula.contextoTipo = papel;
      contextoAula.contextoPerfilId = contexto.profileId ?? contexto.tipoUsuarioId ?? null;
    } else {
      return res.status(403).json({ code: "ACTIVE_CONTEXT_INVALID" });
    }

    const requisitos: string[] = Array.isArray(req.body?.requisitos)
      ? req.body.requisitos.map((x: unknown) => String(x).trim()).filter(Boolean)
      : String(req.body?.requisitos ?? "").split(",").map(x => x.trim()).filter(Boolean);
    const descricao = String(req.body?.descricao ?? "").trim() || null;
    const duplicado = await prisma.evento.findFirst({
      where: {
        ...owner,
        arquivadoEm: null,
        titulo: {
          equals: titulo,
          mode: "insensitive",
        },
        dataEvento,
        status: {
          not: EventoStatus.CANCELADO,
        },
      },
      select: {
        id: true,
      },
    });
    if (duplicado) return res.status(409).json({ code: "EVENTO_DUPLICADO", message: "Já existe um evento com esse título e horário nesse contexto.", eventoId: duplicado.id });

    const convidados =
      normalizarConvidadosEvento(
        req.body?.convidados
      ) ?? [];

    if (!live && convidados.length > 0) {
      return res.status(400).json({
        code: "CONVIDADOS_INVALIDOS",
        message: "Somente lives aceitam convidados.",
      });
    }

    const resultado =
      await executarTransacaoAutorizacao(async tx => {
        const contextoAtual =
          await getActiveContext(
            usuarioId,
            tx,
          );

        if (
          !contextoAtual ||
          contextoAtual.key !== contexto.key ||
          contextoAtual.profileId !== contexto.profileId ||
          contextoAtual.legacyOrganizationId !==
            contexto.legacyOrganizationId ||
          contextoAtual.organizationRole !==
            contexto.organizationRole ||
          !(await canPermission(
            usuarioId,
            "CRIAR_EVENTO",
            tx,
          )) ||
          (
            live &&
            !(await canPermission(
              usuarioId,
              "CRIAR_AULA_AO_VIVO",
              tx,
            ))
          )
        ) {
          throw new Error(
            "EVENTO_AUTORIZACAO_ALTERADA"
          );
        }

        await exigirCreatorParaConteudoPagoTx(
          tx,
          contexto.kind === "ORGANIZATION"
            ? {
                kind: "ORGANIZATION",
                organizacaoId:
                  owner.organizacaoId ?? null,
              }
            : {
                kind: "PERSONAL",
                usuarioId:
                  owner.creatorUsuarioId ?? null,
              },
          valorInscricao ?? 0,
        );

        const duplicadoAtual =
          await tx.evento.findFirst({
            where: {
              ...owner,
              arquivadoEm: null,
              titulo: {
                equals: titulo,
                mode: "insensitive",
              },
              dataEvento,
              status: {
                not: EventoStatus.CANCELADO,
              },
            },
            select: {
              id: true,
            },
          });

        if (duplicadoAtual) {
          throw new Error(
            "EVENTO_DUPLICADO"
          );
        }

      const aula = live ? await tx.aulaAoVivo.create({ data: {
        titulo, descricao, dataInicio: dataEvento, dataFim,
        inscricaoInicio, inscricaoFim, status: "AGENDADA", criadorUsuarioId: usuarioId,
        ...contextoAula, chatAtivo: req.body?.chatAtivo !== false,
        gravacaoAtiva: req.body?.gravacaoAtiva !== false,
        replayDisponivel: false,
        acessoPago: (valorInscricao ?? 0) > 0,
        precoAcesso: valorInscricao ?? 0,
        convidadoUsuarioId:
          convidados[0]?.usuarioId ?? null,

        convidadoNome:
          convidados[0]?.nome ?? null,

        convidadoDescricao:
          convidados[0]?.descricao ?? null,
      } }) : null;

      if (aula && convidados.length > 0) {
        const idsUsuarios = convidados
          .map(c => c.usuarioId)
          .filter((id): id is string => Boolean(id));

        if (idsUsuarios.length > 0) {
          const existentes = await tx.usuario.count({
            where: {
              id: {
                in: idsUsuarios,
              },

              deletedAt: null,
              blockedAt: null,
              status: "ATIVO",
              verified: true,
            },
          });

          if (existentes !== idsUsuarios.length) {
            throw new Error("CONVIDADOS_INVALIDOS");
          }
        }

        await tx.aulaAoVivoConvidado.createMany({
          data: convidados.map(c => ({
            ...c,
            aulaAoVivoId: aula.id,
          })),
        });
      }

      const evento = await tx.evento.create({ data: {
        ...owner, titulo, tipo, status, dataEvento, inscricaoInicio, inscricaoFim,
        descricao, cidade: String(req.body?.cidade || "") || null,
        estado: String(req.body?.estado || "") || null,
        pais: String(req.body?.pais || "Brasil"),
        endereco: String(req.body?.endereco || "") || null,
        local: String(req.body?.local || "") || null,
        vagas,
        valorInscricao,
        linkInscricao: linkInscricao || null,
        requisitos, aulaAoVivoId: aula?.id ?? null,
      } });
      return { evento, aula };
    });

    sincronizarEventosContexto(resultado.evento);

    return res.status(201).json({
      ...resultado.evento,
      aulaAoVivoId: resultado.aula?.id ?? null,

      ...(resultado.aula
        ? {
            studioUrl:
              `/learning/live-studio?aulaId=${resultado.aula.id}`,
          }
        : {}),
    });
  } catch (error) {
    if (error instanceof CreatorMonetizacaoError) {
      return res.status(error.statusCode).json({
        code: error.code,
        message: error.message,
        error: error.message,
      });
    }

    if (
      error instanceof Error &&
      error.message === "EVENTO_AUTORIZACAO_ALTERADA"
    ) {
      return res.status(403).json({
        code: "EVENTO_AUTORIZACAO_ALTERADA",
        message:
          "Seu contexto ou suas permissões foram alterados. Atualize a página.",
      });
    }

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2034"
    ) {
      return res.status(409).json({
        code: "AUTHORIZATION_CONFLICT",
        message:
          "Outra operação alterou os dados simultaneamente. Tente novamente.",
      });
    }

    if (
      error instanceof Error &&
      error.message === "EVENTO_DUPLICADO"
    ) {
      return res.status(409).json({
        code: "EVENTO_DUPLICADO",
        message:
          "Já existe um evento com esse título e horário neste contexto.",
      });
    }

    if (
      error instanceof Error &&
      error.message === "CONVIDADOS_INVALIDOS"
    ) {
      return res.status(400).json({
        code: "CONVIDADOS_INVALIDOS",
        message:
          "Verifique os convidados informados.",
      });
    }
    console.error("Erro criarEventoNoContextoAtivo:", error);
    return res.status(500).json({ code: "CRIAR_EVENTO_CONTEXT_ERROR", message: "Não foi possível criar evento." });
  }
}

// Lista TODOS os eventos deste perfil, incluindo encerrados e cancelados.
export async function listarEventosDoContextoAtivo(req: Request & { user?: any; userId?: string }, res: Response) {
  try {
    const userId = String(req.userId ?? req.user?.id ?? "");
    if (!userId) return res.status(401).json({ message: "Não autenticado." });
    const ctx = await getActiveContext(userId);
    if (!ctx) return res.status(403).json({ message: "Selecione um perfil ativo." });
    const where: any = {
      arquivadoEm: null,
    };
    if (ctx.kind === "ORGANIZATION") {
      if (!ctx.organizationId) return res.status(403).json({ message: "Organização ativa inválida." });
      where.organizacaoId = ctx.organizationId;
    } else if (ctx.kind === "PERSONAL") {
      where.creatorUsuarioId = userId;
      where.organizacaoId = null;

      where.creatorTipo = {
        equals: String(
          ctx.tipoUsuario ?? ctx.role ?? ""
        ),
        mode: "insensitive",
      };
    } else return res.status(403).json({ message: "Contexto inválido." });
    const items = await prisma.evento.findMany({
      where,
      orderBy: {
        dataEvento: "desc",
      },
      take: 100,
      select: {
        id: true,
        titulo: true,
        tipo: true,
        status: true,
        dataEvento: true,
        aulaAoVivoId: true,
        descricao: true,
        vagas: true,
        valorInscricao: true,
      },
    });
    return res.json({ items });
  } catch (error) {
    console.error("Erro listarEventosDoContextoAtivo", error);
    return res.status(500).json({ message: "Falha ao listar eventos." });
  }
}

type RequisicaoEventoContexto = Request & {
  user?: { id?: string };
  userId?: string;
};

async function eventoGerenciavelNoContexto(
  req: RequisicaoEventoContexto,
  db: Prisma.TransactionClient = prisma,
) {
  const userId = String(req.userId ?? req.user?.id ?? "").trim();
  const eventoId = String(req.params.eventoId ?? "").trim();
  if (!userId || !eventoId) return null;
  if (
    !(await canPermission(
      userId,
      "CRIAR_EVENTO",
      db,
    ))
  ) {
    return null;
  }
  const ctx = await getActiveContext(userId, db);
  if (!ctx) return null;

  const where: any = {
    id: eventoId,
    arquivadoEm: null,
  };
  if (ctx.kind === "ORGANIZATION") {
    if (!ctx.organizationId || !ctx.organizationType) return null;
    where.organizacaoId = ctx.organizationId;
    const tipo = String(ctx.organizationType).toUpperCase();
    const legacy = ctx.legacyOrganizationId;
    if (!legacy) return null;
    if (tipo === "CLUBE") where.clubeId = legacy;
    else if (tipo === "ESCOLA") where.escolinhaId = legacy;
    else if (tipo === "MARCA") where.marcaId = legacy;
    else if (tipo === "FEDERACAO") where.federacaoId = legacy;
    else return null;
  } else if (ctx.kind === "PERSONAL") {
    const papel = String(ctx.tipoUsuario ?? ctx.role ?? "");
    const permitido = ["Professor", "Olheiro", "Creator"].find(
      p => p.toLowerCase() === papel.toLowerCase()
    );
    if (!permitido) return null;
    where.creatorUsuarioId = userId;
    where.organizacaoId = null;
    where.creatorTipo = { equals: permitido, mode: "insensitive" };
  } else return null;

  return db.evento.findFirst({
    where,
    include: {
      aulaAoVivo: {
        include: {
          convidados: {
            orderBy: {
              ordem: "asc",
            },
            include: {
              usuario: {
                select: {
                  id: true,
                  nome: true,
                  nomeDeUsuario: true,
                },
              },
            },
          },
        },
      },
    },
  });
}

export async function obterEventoNoContextoAtivo(
  req: RequisicaoEventoContexto,
  res: Response
) {
  try {
    const evento = await eventoGerenciavelNoContexto(req);

    if (!evento) {
      return res.status(403).json({
        code: "EVENTO_CONTEXTO_NEGADO",
        message:
          "Este evento não pertence ao perfil ativo ou você não possui permissão.",
      });
    }

    return res.json({
      id: evento.id,
      titulo: evento.titulo,
      tipo: evento.tipo,
      status: evento.status,
      descricao: evento.descricao,
      dataEvento: evento.dataEvento,
      dataFim: evento.aulaAoVivo?.dataFim ?? null,
      inscricaoInicio: evento.inscricaoInicio,
      inscricaoFim: evento.inscricaoFim,
      cidade: evento.cidade,
      estado: evento.estado,
      pais: evento.pais,
      endereco: evento.endereco,
      local: evento.local,
      vagas: evento.vagas,
      requisitos: evento.requisitos,
      linkInscricao: evento.linkInscricao,
      valorInscricao: evento.valorInscricao,
      aulaAoVivoId: evento.aulaAoVivoId,
      chatAtivo: evento.aulaAoVivo?.chatAtivo ?? true,
      gravacaoAtiva: evento.aulaAoVivo?.gravacaoAtiva ?? true,
      convidados:
      evento.aulaAoVivo?.convidados.length
        ? evento.aulaAoVivo.convidados.map(c => ({
            usuarioId: c.usuarioId,
            nome: c.nome ?? c.usuario?.nome ?? "",
            descricao: c.descricao ?? "",
          }))
        : evento.aulaAoVivo &&
            (
              evento.aulaAoVivo.convidadoUsuarioId ||
              evento.aulaAoVivo.convidadoNome
            )
          ? [{
              usuarioId:
                evento.aulaAoVivo.convidadoUsuarioId,

              nome:
                evento.aulaAoVivo.convidadoNome ?? "",

              descricao:
                evento.aulaAoVivo.convidadoDescricao ?? "",
            }]
          : [],
    });
  } catch (error) {
    console.error("obterEventoNoContextoAtivo", error);

    return res.status(500).json({
      code: "EVENTO_CONSULTA_ERRO",
      message: "Não foi possível carregar o evento.",
    });
  }
}

export async function atualizarEventoNoContextoAtivo(
  req: RequisicaoEventoContexto, res: Response
) {
  try {
    const evento = await eventoGerenciavelNoContexto(req);
    if (!evento) return res.status(403).json({ code: "EVENTO_CONTEXTO_NEGADO", message: "Evento indisponivel neste perfil ativo." });
    if (evento.status !== EventoStatus.ABERTO) return res.status(409).json({ code: "EVENTO_NAO_EDITAVEL", message: "Evento encerrado ou cancelado." });
    const aula = evento.aulaAoVivo;
    const usuarioId = String(
      req.userId ?? req.user?.id ?? ""
    ).trim();

    if (
      aula &&
      !(await canPermission(
        usuarioId,
        "CRIAR_AULA_AO_VIVO"
      ))
    ) {
      return res.status(403).json({
        code: "LIVE_PERMISSAO_NEGADA",
        message:
          "Seu perfil ativo não possui permissão para gerenciar esta live.",
      });
    }

    if (
      aula &&
      (
        aula.arquivadoEm ||
        aula.status !== "AGENDADA" ||
        aula.iniciouEm
      )
    ) {
      return res.status(409).json({ code: "LIVE_JA_INICIADA", message: "Nao e permitido editar live iniciada ou finalizada." });
    }
    const imutaveis = [
      "tipo",
      "status",
      "valorInscricao",
      "precoAcesso",
      "acessoPago",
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
            "endereco",
            "cidade",
            "estado",
            "pais",
            "requisitos",
          ]
        : []),
    ];
    if (imutaveis.some(k => req.body?.[k] !== undefined)) return res.status(400).json({ code: "CAMPO_IMUTAVEL", message: "Um ou mais campos enviados não podem ser alterados." });
    const titulo = req.body?.titulo === undefined ? evento.titulo : String(req.body.titulo ?? "").trim();
    if (!titulo || titulo.length > 200) return res.status(400).json({ code: "TITULO_INVALIDO" });
    const parseData = (valor: unknown): Date | null => {
      if (valor === null || valor === undefined || valor === "") return null;
      const d = new Date(String(valor));
      return Number.isFinite(d.getTime()) ? d : null;
    };
    const dataEvento = req.body?.dataEvento === undefined ? evento.dataEvento : parseData(req.body.dataEvento);
    if (!dataEvento || dataEvento <= new Date() || dataEvento.getFullYear() > 2050) return res.status(400).json({ code: "DATA_EVENTO_INVALIDA", message: "Informe data futura valida ate 2050." });
    const opcionais = ["dataFim", "inscricaoInicio", "inscricaoFim"] as const;
    for (const nome of opcionais) {
      const v = req.body?.[nome];
      if (v !== undefined && v !== null && v !== "" && !parseData(v)) return res.status(400).json({ code: "DATA_INVALIDA", message: `${nome} invalida.` });
    }
    const insInicio = req.body?.inscricaoInicio === undefined ? evento.inscricaoInicio : parseData(req.body.inscricaoInicio);
    const insFim = req.body?.inscricaoFim === undefined ? evento.inscricaoFim : parseData(req.body.inscricaoFim);
    const dataFim = req.body?.dataFim === undefined ? (aula?.dataFim ?? null) : parseData(req.body.dataFim);
    if (Boolean(insInicio) !== Boolean(insFim) || (insInicio && (insInicio <= new Date() &&
      !(
        evento.inscricaoInicio &&
        insInicio.getTime() === evento.inscricaoInicio.getTime()
      ) || !insFim || insInicio >= insFim)) || (insFim && (insFim >= dataEvento || (
        insFim <= new Date() &&
        !(
          evento.inscricaoFim &&
          insFim.getTime() === evento.inscricaoFim.getTime()
        )
      ))) || (dataFim && dataFim <= dataEvento) || [insInicio, insFim, dataFim].some(d => d && d.getFullYear() > 2050)) {
      return res.status(400).json({ code: "ORDEM_DATAS_INVALIDA", message: "Respeite: inicio inscricoes < fim inscricoes < evento < data final." });
    }
    const texto = (campo: string, atual: string | null) => req.body?.[campo] === undefined ? atual : String(req.body[campo] ?? "").trim() || null;
    const descricao = texto("descricao", evento.descricao);
    const cidade = texto("cidade", evento.cidade);
    const estado = texto("estado", evento.estado);
    const pais = texto("pais", evento.pais);
    const endereco = texto("endereco", evento.endereco);
    const local = texto("local", evento.local);
    const linkInscricao = texto("linkInscricao", evento.linkInscricao);
    if (linkInscricao) {
      try { const url = new URL(linkInscricao); if (url.protocol !== "https:" || !url.hostname) throw new Error(); }
      catch { return res.status(400).json({ code: "LINK_INVALIDO", message: "Informe um link HTTPS valido." }); }
    }
    if (
      aula &&
      linkInscricao &&
      (
        aula.acessoPago ||
        Number(aula.precoAcesso ?? 0) > 0 ||
        Number(evento.valorInscricao ?? 0) > 0
      )
    ) {
      return res.status(400).json({
        code: "LIVE_PAGA_LINK_EXTERNO_INCOMPATIVEL",
        message:
          "Live paga utiliza o checkout da FootEra.",
      });
    }
    let vagas: number | null;

    try {
      vagas =
        req.body?.vagas === undefined
          ? evento.vagas
          : normalizarVagasLive(
              req.body.vagas
            );
    } catch (error) {
      if (error instanceof LiveInscricaoError) {
        return res.status(error.status).json({
          code: error.code,
          message: error.message,
        });
      }

      throw error;
    }

    const requisitos = req.body?.requisitos === undefined ? evento.requisitos : (Array.isArray(req.body.requisitos) ? req.body.requisitos : String(req.body.requisitos ?? "").split(",")).map((r: unknown) => String(r).trim()).filter(Boolean);

    const convidados =
      normalizarConvidadosEvento(
        req.body?.convidados
      );

    if (
      !aula &&
      convidados !== undefined &&
      convidados.length > 0
    ) {
      return res.status(400).json({
        code: "CONVIDADOS_INVALIDOS",
        message:
          "Somente lives aceitam convidados.",
      });
    }

    const {
      resultado,
      notificacoesIds,
    } = await executarTransacaoAutorizacao(async tx => {
      const eventoAutorizado =
        await eventoGerenciavelNoContexto(
          req,
          tx,
        );

      if (
        !eventoAutorizado ||
        eventoAutorizado.id !== evento.id ||
        eventoAutorizado.aulaAoVivoId !== evento.aulaAoVivoId ||
        (
          eventoAutorizado.aulaAoVivoId &&
          !(await canPermission(
            usuarioId,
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
      if (aula) {
        const alterada = await tx.aulaAoVivo.updateMany({
          where: {
            id: aula.id,
            arquivadoEm: null,
            status: "AGENDADA",
            iniciouEm: null,
          },
          data: {
            titulo,
            descricao,
            dataInicio: dataEvento,
            dataFim,
            inscricaoInicio: insInicio,
            inscricaoFim: insFim,

            ...(convidados !== undefined
              ? {
                  convidadoUsuarioId:
                    convidados[0]?.usuarioId ?? null,

                  convidadoNome:
                    convidados[0]?.nome ?? null,

                  convidadoDescricao:
                    convidados[0]?.descricao ?? null,
                }
              : {}),
          }
        });
        if (alterada.count !== 1) throw new Error("LIVE_ESTADO_ALTERADO");
        if (convidados !== undefined) {
          const idsUsuarios = convidados
            .map(c => c.usuarioId)
            .filter((id): id is string => Boolean(id));

          const convidadosAnteriores =
            await tx.aulaAoVivoConvidado.findMany({
              where: {
                aulaAoVivoId: aula.id,
              },
              select: {
                usuarioId: true,
              },
            });

          const idsAnteriores = new Set(
            convidadosAnteriores
              .map(c => c.usuarioId)
              .filter(
                (id): id is string => Boolean(id)
              )
          );

          if (aula.convidadoUsuarioId) {
            idsAnteriores.add(
              aula.convidadoUsuarioId
            );
          }

          const novosIds = idsUsuarios.filter(
            id => !idsAnteriores.has(id)
          );

          if (novosIds.length > 0) {
            const existentes =
              await tx.usuario.count({
                where: {
                  id: {
                    in: novosIds,
                  },
                  deletedAt: null,
                  blockedAt: null,
                  status: "ATIVO",
                  verified: true,
                },
              });

            if (existentes !== novosIds.length) {
              throw new Error(
                "CONVIDADOS_INVALIDOS"
              );
            }
          }

          await tx.aulaAoVivoConvidado.deleteMany({
            where: {
              aulaAoVivoId: aula.id,
            },
          });

          if (convidados.length > 0) {
            await tx.aulaAoVivoConvidado.createMany({
              data: convidados.map(c => ({
                ...c,
                aulaAoVivoId: aula.id,
              })),
            });
          }
        }
      }
      // updateMany condicional impede substituir um evento que foi cancelado durante a edicao.
      const alterado = await tx.evento.updateMany({
        where: {
          id: evento.id,
          arquivadoEm: null,
          status: EventoStatus.ABERTO,
        },
        data: { titulo, descricao, dataEvento, inscricaoInicio: insInicio, inscricaoFim: insFim, cidade, estado, pais, endereco, local, linkInscricao, vagas, requisitos }
      });
      if (alterado.count !== 1) throw new Error("EVENTO_ESTADO_ALTERADO");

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

            aulaId:
              eventoDepois.aulaAoVivoId,

            actorId: usuarioId,

            titulo: eventoDepois.titulo,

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
        resultado: eventoDepois,
        notificacoesIds,
      };
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    sincronizarEventosContexto(evento);
    return res.json({ ...resultado, aulaAoVivoId: evento.aulaAoVivoId });
  } catch (erro: any) {
    if (
      erro instanceof Error &&
      erro.message === "EVENTO_AUTORIZACAO_ALTERADA"
    ) {
      return res.status(403).json({
        code: "EVENTO_AUTORIZACAO_ALTERADA",
        message:
          "Seu contexto ou suas permissões foram alterados. Atualize a página.",
      });
    }

    if (
      typeof erro === "object" &&
      erro !== null &&
      "code" in erro &&
      erro.code === "P2034"
    ) {
      return res.status(409).json({
        code: "AUTHORIZATION_CONFLICT",
        message:
          "Outra operação alterou os dados simultaneamente. Tente novamente.",
      });
    }

    if (
      erro instanceof Error &&
      erro.message === "MODO_INSCRICAO_ALTERADO"
    ) {
      return res.status(409).json({
        code: "MODO_INSCRICAO_ALTERADO",
        message:
          "Não é possível trocar o modo de inscrição após existirem inscrições.",
      });
    }

    if (
      erro instanceof Error &&
      erro.message === "CONVIDADOS_INVALIDOS"
    ) {
      return res.status(400).json({
        code: "CONVIDADOS_INVALIDOS",
        message:
          "Verifique os convidados informados.",
      });
    }
    if (["VAGAS_MENORES_QUE_INSCRITOS", "LIVE_ESTADO_ALTERADO", "EVENTO_ESTADO_ALTERADO"].includes(erro?.message)) return res.status(409).json({ code: erro.message, message: "Dados mudaram. Atualize a pagina e tente novamente." });
    console.error("atualizarEventoNoContextoAtivo", erro);
    return res.status(500).json({ code: "EVENTO_ATUALIZACAO_ERRO", message: "Nao foi possivel editar." });
  }
}

export async function cancelarEventoNoContextoAtivo(
  req: RequisicaoEventoContexto, res: Response
) {
  try {
    const evento = await eventoGerenciavelNoContexto(req);
    if (!evento) return res.status(403).json({ code: "EVENTO_CONTEXTO_NEGADO" });
    if (evento.status === EventoStatus.CANCELADO) return res.json({ ok: true, status: "CANCELADO" });
    if (evento.status !== EventoStatus.ABERTO) return res.status(409).json({ code: "EVENTO_NAO_CANCELAVEL" });
    const aula = evento.aulaAoVivo;
    const usuarioId = String(
      req.userId ?? req.user?.id ?? ""
    ).trim();

    if (
      aula &&
      !(await canPermission(
        usuarioId,
        "CRIAR_AULA_AO_VIVO"
      ))
    ) {
      return res.status(403).json({
        code: "LIVE_PERMISSAO_NEGADA",
        message:
          "Seu perfil ativo não possui permissão para gerenciar esta live.",
      });
    }

    if (
      aula &&
      (
        aula.arquivadoEm ||
        aula.status !== "AGENDADA" ||
        aula.iniciouEm
      )
    ) {
      return res.status(409).json({
        code: "LIVE_NAO_CANCELAVEL",
        message: "Esta live não pode mais ser cancelada.",
      });
    }

    const financeiro =
    await executarTransacaoAutorizacao(async tx => {
      const eventoAutorizado =
        await eventoGerenciavelNoContexto(
          req,
          tx,
        );

      if (
        !eventoAutorizado ||
        eventoAutorizado.id !== evento.id ||
        eventoAutorizado.aulaAoVivoId !== evento.aulaAoVivoId ||
        (
          eventoAutorizado.aulaAoVivoId &&
          !(await canPermission(
            usuarioId,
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

      const preparacaoFinanceira =
      await prepararCancelamentoEventoOuLiveTx(
        tx,
        {
          eventoId: evento.id,

          aulaAoVivoId:
            evento.aulaAoVivoId ?? null,

          canceladoPorUsuarioId:
            usuarioId,
        },
      );

      if (aula) {
        const atualizada = await tx.aulaAoVivo.updateMany({
          where: {
            id: aula.id,
            arquivadoEm: null,
            status: "AGENDADA",
            iniciouEm: null,
          },
          data: {
            status: "CANCELADA",
            cancelouEm: new Date(),
            chatAtivo: false,
          },
        });

        if (atualizada.count !== 1) {
          throw new Error("LIVE_ESTADO_ALTERADO");
        }
      }

      const alterado = await tx.evento.updateMany({
        where: {
          id: evento.id,
          arquivadoEm: null,
          status: EventoStatus.ABERTO,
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
    sincronizarEventosContexto(evento);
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
  } catch (erro: any) {
    if (
      erro instanceof Error &&
      erro.message === "EVENTO_AUTORIZACAO_ALTERADA"
    ) {
      return res.status(403).json({
        code: "EVENTO_AUTORIZACAO_ALTERADA",
        message:
          "Seu contexto ou suas permissões foram alterados. Atualize a página.",
      });
    }

    if (
      typeof erro === "object" &&
      erro !== null &&
      "code" in erro &&
      erro.code === "P2034"
    ) {
      return res.status(409).json({
        code: "AUTHORIZATION_CONFLICT",
        message:
          "Outra operação alterou os dados simultaneamente. Tente novamente.",
      });
    }

    const codigoFinanceiro =
      erroCancelamentoFinanceiro(erro);

    if (codigoFinanceiro) {
      return res.status(409).json({
        code: codigoFinanceiro,

        message:
          "Existem pagamentos, inscrições ou acessos que precisam ser regularizados antes do cancelamento.",
      });
    }

    if (
      erro?.message ===
      "RECURSO_COM_HISTORICO_FINANCEIRO"
    ) {
      return res.status(409).json({
        code:
          "RECURSO_COM_HISTORICO_FINANCEIRO",
        message:
          "Este conteúdo possui registros financeiros que precisam ser tratados antes do cancelamento.",
      });
    }

    if (
      [
        "LIVE_ESTADO_ALTERADO",
        "EVENTO_ESTADO_ALTERADO",
        "EVENTO_COM_INSCRICOES",
        "LIVE_COM_ACESSOS",
      ].includes(erro?.message)
    ) {
      return res.status(409).json({
        code: erro.message,
        message:
          erro.message === "EVENTO_COM_INSCRICOES"
            ? "Este evento possui inscrições que precisam ser tratadas antes do cancelamento."
            : erro.message === "LIVE_COM_ACESSOS"
              ? "Esta live possui acessos concedidos."
              : "O conteúdo mudou de estado. Atualize a página.",
      });
    }
    console.error("cancelarEventoNoContextoAtivo", erro);
    return res.status(500).json({ code: "EVENTO_CANCELAMENTO_ERRO" });
  }
}

export async function arquivarEventoNoContextoAtivo(
  req: RequisicaoEventoContexto,
  res: Response
) {
  try {
    const usuarioId = String(
      req.userId ?? req.user?.id ?? ""
    ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",
        message: "Entre novamente.",
      });
    }

    const evento =
      await eventoGerenciavelNoContexto(req);

    if (!evento) {
      return res.status(403).json({
        code: "EVENTO_CONTEXTO_NEGADO",
        message:
          "Evento indisponível neste perfil ativo.",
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
        message:
          "Seu perfil não pode gerenciar esta live.",
      });
    }

    const resultado =
      await arquivarEventoOuLive({
        usuarioId,
        eventoId: evento.id,
      });

    sincronizarEventosContexto(evento);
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
      "arquivarEventoNoContextoAtivo",
      erro
    );

    return res.status(500).json({
      code: "EVENTO_ARQUIVAMENTO_ERRO",
      message: "Não foi possível apagar o evento.",
    });
  }
}