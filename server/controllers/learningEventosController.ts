import type { Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../prisma.js";
import {
  MetodologiaAssinaturaOrigem,
  MetodologiaAssinaturaStatus,
  TipoUsuario,
  StatusUsuarioPapel,
} from "@prisma/client";
import { sendLiveEventAccessEmail } from "../utils/mailer.js";
import { sendError } from "../utils/httpError.js";
import {
  resolveUserContext,
} from "../services/planResolver.js";
import { getActiveContext } from "../services/activeContext.js";
import { canPermission } from "../services/permissions.js";
import {
  listarUsuariosComVagaLive,
} from "../services/liveInscricoesService.js";
import {
  IvsClient,
  GetChannelCommand,
} from "@aws-sdk/client-ivs";
import {
  criarPlaybackTokenIvs,
} from "../services/livePlaybackTokenService.js";
import {
  exigirOperacaoIvsRealPermitida,
} from "../services/ivsAmbienteService.js";
import {
  registrarSessaoPlayback,
  renovarSessaoPlayback,
  solicitarRevogacaoPlayback,
} from "../services/livePlaybackSessaoService.js";
import {
  LiveTransmissaoError,
} from "../services/liveTransmissaoSessaoService.js";
import type { Prisma } from "@prisma/client";
import { Readable } from "node:stream";
import {
  pipeline,
} from "node:stream/promises";
import {
  buscarArquivoReplayS3,
} from "../services/liveReplayStorageService.js";
import {
  resolverArquivoReplay,
  reescreverPlaylistReplay,
} from "../services/liveReplayHlsService.js";
import {
  buscarDuracaoOficialReplay,
} from "../services/liveReplayPartesService.js";
import {
  obterMeuConviteLiveTx,
} from "../services/liveConvidadosService.js";

type DbPlayback = typeof prisma | Prisma.TransactionClient;
const JWT_SECRET = process.env.JWT_SECRET || "";

const REPLAY_PUBLICO_DIAS = 7;
const REPLAY_PUBLICO_MS =
  REPLAY_PUBLICO_DIAS *
  24 *
  60 *
  60 *
  1000;

function calcularValidadeReplay(
  aula: any
) {
  const status = String(
    aula?.status || ""
  ).toUpperCase();

  if (status !== "FINALIZADA") {
    return {
      replayExpiraEm: null,
      replayExpirado: false,
      segundosRestantes: null,
    };
  }

  const finalizacaoRaw =
    aula?.finalizouEm ||
    aula?.dataFim ||
    null;

  if (!finalizacaoRaw) {
    return {
      replayExpiraEm: null,
      replayExpirado: true,
      segundosRestantes: 0,
    };
  }

  const finalizacao =
    new Date(finalizacaoRaw);

  if (
    !Number.isFinite(
      finalizacao.getTime()
    )
  ) {
    return {
      replayExpiraEm: null,
      replayExpirado: true,
      segundosRestantes: 0,
    };
  }

  const expiraEm =
    new Date(
      finalizacao.getTime() +
        REPLAY_PUBLICO_MS
    );

  const diferenca =
    expiraEm.getTime() -
    Date.now();

  return {
    replayExpiraEm:
      expiraEm,

    replayExpirado:
      diferenca <= 0,

    segundosRestantes:
      Math.max(
        0,
        Math.floor(
          diferenca / 1000
        )
      ),
  };
}

function getBearerToken(req: Request) {
  const raw = req.headers.authorization || "";
  if (!raw.startsWith("Bearer ")) return "";
  return raw.replace("Bearer ", "").trim();
}

function getUserIdFromOptionalToken(req: Request) {
  const autenticada = req as Request & {
    userId?: string;
    user?: {
      id?: string;
    };
    authUser?: {
      id?: string;
    };
  };

  return String(
    autenticada.userId ??
    autenticada.authUser?.id ??
    autenticada.user?.id ??
    ""
  ).trim();
}

function normalizeEmail(email: any) {
  return String(email || "").trim().toLowerCase();
}

function slugFromEmail(email: string) {
  return email
    .split("@")[0]
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 24);
}

async function gerarNomeDeUsuarioLearning(email: string) {
  const base = slugFromEmail(email) || "learning";
  let candidate = base;
  let count = 1;

  while (true) {
    const exists = await prisma.usuario.findFirst({
      where: { nomeDeUsuario: candidate },
      select: { id: true },
    });

    if (!exists) return candidate;

    count++;
    candidate = `${base}${count}`;
  }
}

function assinarToken(usuario: any) {
  if (!JWT_SECRET) {
    throw new Error(
      "JWT_SECRET não configurado."
    );
  }

  return jwt.sign(
    {
      id: usuario.id,
      tokenVersion:
        usuario.tokenVersion ?? 0,
    },
    JWT_SECRET,
    {
      expiresIn: "7d",
    }
  );
}

function criarErroHttp(
  mensagem: string,
  statusCode: number
) {
  const erro: any =
    new Error(mensagem);

  erro.statusCode =
    statusCode;

  erro.status =
    statusCode;

  return erro;
}

async function criarOuBuscarUsuarioLearning(params: {
  nome: string;
  email: string;
  senha?: string;
}) {
  const email = normalizeEmail(params.email);

  const existente = await prisma.usuario.findFirst({
    where: { email },
    include: {
      learningProfile: { select: { id: true } },
      atleta: { select: { id: true } },
      professor: { select: { id: true } },
      clube: { select: { id: true } },
      escolinha: { select: { id: true } },
      administrador: { select: { id: true } },
      federacao: { select: { id: true } },
      marca: { select: { id: true } },
    },
  });

  if (existente) {
    const senha =
      String(
        params.senha || ""
      );

    if (!senha) {
      throw criarErroHttp(
        "Este e-mail já possui uma conta. Informe sua senha ou entre pela tela de login.",
        401
      );
    }

    if (!existente.senhaHash) {
      throw criarErroHttp(
        "Esta conta utiliza outro método de acesso. Entre pela tela de login.",
        401
      );
    }

    const senhaCorreta =
      await bcrypt.compare(
        senha,
        existente.senhaHash
      );

    if (!senhaCorreta) {
      throw criarErroHttp(
        "E-mail ou senha inválidos.",
        401
      );
    }

    if (existente.deletedAt) {
      throw criarErroHttp(
        "Esta conta está em processo de exclusão.",
        403
      );
    }

    if (
      existente.blockedAt ||
      String(existente.status ?? "").toUpperCase() ===
        "BLOQUEADO"
    ) {
      throw criarErroHttp(
        "Esta conta está bloqueada.",
        403
      );
    }

    if (!existente.verified) {
      throw criarErroHttp(
        "Confirme seu e-mail para continuar.",
        403
      );
    }

    if (existente.learningProfile?.id) {
      const agora =
        new Date();

      await prisma.usuarioPapel.upsert({
        where: {
          usuarioId_papel: {
            usuarioId:
              existente.id,

            papel:
              TipoUsuario.Learning,
          },
        },

        update: {
          status:
            StatusUsuarioPapel.ATIVO,

          ativadoEm:
            agora,

          desativadoEm:
            null,
        },

        create: {
          usuarioId:
            existente.id,

          papel:
            TipoUsuario.Learning,

          status:
            StatusUsuarioPapel.ATIVO,

          ativadoEm:
            agora,
        },
      });
    }

    return {
      usuario: existente,
      criadoAgora: false,
    };
  }

  if (!params.senha || String(params.senha).length < 6) {
    throw new Error("A senha precisa ter pelo menos 6 caracteres.");
  }

  const senhaHash = await bcrypt.hash(String(params.senha), 10);
  const nomeDeUsuario = await gerarNomeDeUsuarioLearning(email);

  const usuario =
    await prisma.usuario.create({
      data: {
        nome: params.nome.trim(),
        nomeDeUsuario,
        email,
        senhaHash,
        tipo: TipoUsuario.Learning,
        verified: true,
        learningProfile: {
          create: {},
        },
        papeis: {
          create: {
            papel:
              TipoUsuario.Learning,

            status:
              StatusUsuarioPapel.ATIVO,

            ativadoEm:
              new Date(),

            perfilCompletoEm:
              new Date(),
          },
        },
      },

      include: {
        learningProfile: {
          select: {
            id: true,
          },
        },
      atleta: { select: { id: true } },
      professor: { select: { id: true } },
      clube: { select: { id: true } },
      escolinha: { select: { id: true } },
      administrador: { select: { id: true } },
      federacao: { select: { id: true } },
      marca: { select: { id: true } },
    },
  });

  return {
    usuario,
    criadoAgora: true,
  };
}

async function buscarAulaCompleta(
  aulaId: string,
  db: DbPlayback = prisma,
) {
  return db.aulaAoVivo.findUnique({
    where: { id: aulaId },

    include: {
      criadorUsuario: {
        select: {
          id: true,
          nome: true,
          foto: true,
          tipo: true,
          nomeDeUsuario: true,
        },
      },

      convidadoUsuario: {
        select: {
          id: true,
          nome: true,
          foto: true,
          tipo: true,
          nomeDeUsuario: true,
        },
      },

      convidados: {
        orderBy: {
          ordem: "asc",
        },

        include: {
          usuario: {
            select: {
              id: true,
              nome: true,
              foto: true,
              tipo: true,
              nomeDeUsuario: true,
            },
          },
        },
      },

      metodologia: {
        select: {
          id: true,
          titulo: true,
          descricao: true,
          capaUrl: true,
          ativo: true,
          criadorUsuarioId: true,

          criadorUsuario: {
            select: {
              id: true,
              nome: true,
              foto: true,
            },
          },
        },
      },

      metodologiaAvulsa: {
        select: {
          id: true,
          titulo: true,
          descricao: true,
          capaUrl: true,
          ativo: true,
          precoAssinaturaMensal: true,
          criadorUsuarioId: true,

          criadorUsuario: {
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
}

async function validarDisponibilidadeNovaAquisicao(
  aula: {
    id: string;
    arquivadoEm: Date | null;
    status: string;
    replayDisponivel?: boolean | null;
    videoGravadoUrl?: string | null;
    finalizouEm?: Date | null;
    dataFim?: Date | null;
  },
  db: DbPlayback = prisma,
) {
  if (aula.arquivadoEm) {
    throw criarErroHttp(
      "Esta live foi arquivada e não aceita novas aquisições.",
      410
    );
  }

  if (aula.status === "CANCELADA") {
    throw criarErroHttp(
      "Esta live foi cancelada.",
      409
    );
  }

  if (aula.status === "FINALIZADA") {
    const validade = calcularValidadeReplay(aula);

    if (validade.replayExpirado) {
      throw criarErroHttp(
        "O prazo de disponibilidade deste replay terminou.",
        410
      );
    }

    const replayPrivado =
      process.env.ENABLE_REPLAY_PRIVADO === "true";

    if (
      !aula.replayDisponivel ||
      !validade.replayExpiraEm
    ) {
      throw criarErroHttp(
        "O replay desta live não está disponível.",
        409,
      );
    }

    if (replayPrivado) {
      const duracaoOficial =
        await buscarDuracaoOficialReplay(
          db,
          aula.id,
        );

      if (
        duracaoOficial == null ||
        duracaoOficial <= 0
      ) {
        throw criarErroHttp(
          "As gravações desta live ainda estão sendo preparadas.",
          409,
        );
      }

    } else if (!aula.videoGravadoUrl) {
      throw criarErroHttp(
        "O replay desta live não está disponível.",
        409,
      );
    }
  }
}

function getWebBaseUrl() {
  return (
    process.env.FRONTEND_URL ||
    process.env.WEB_BASE_URL ||
    "http://localhost:5173"
  ).replace(/\/+$/, "");
}

function normalizarTexto(value: any) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function montarLinkPublicoEvento(aula: any) {
  const base = getWebBaseUrl();

  const texto = normalizarTexto(
    [
      aula?.titulo,
      aula?.descricao,
      aula?.metodologia?.titulo,
      aula?.metodologiaAvulsa?.titulo,
    ]
      .filter(Boolean)
      .join(" ")
  );

  const isSalaCopa =
    texto.includes("sala copa") ||
    texto.includes("copa") ||
    texto.includes("copa do mundo") ||
    texto.includes("mundial");

  if (!isSalaCopa) {
    return `${base}/learning/evento/${aula.id}`;
  }

  const origem = aula?.metodologiaAvulsaId ? "avulsa" : "learning";
  const metodologiaId = aula?.metodologiaAvulsaId || aula?.metodologiaId || "";

  return `${base}/learning/evento/sala-copa?aulaId=${encodeURIComponent(
    aula.id
  )}&origem=${encodeURIComponent(origem)}&metodologiaId=${encodeURIComponent(
    metodologiaId
  )}`;
}

function montarLinkLive(aula: any) {
  const base = getWebBaseUrl();
  return `${base}/learning/live?aulaId=${encodeURIComponent(aula.id)}`;
}

async function enviarEmailEventoSeSolicitado(params: {
  receberEmail: any;
  usuario: any;
  aula: any;
}) {
  const receberEmail = params.receberEmail !== false;

  if (!receberEmail) return;

  const email = String(params.usuario?.email || "").trim();
  if (!email) return;

  const linkEvento = montarLinkPublicoEvento(params.aula);
  const linkLive = montarLinkLive(params.aula);

  try {
    await sendLiveEventAccessEmail({
      to: email,
      nome: params.usuario?.nome || params.usuario?.nomeDeUsuario || null,
      tituloEvento: params.aula?.titulo || "Evento ao vivo FootEra",
      dataInicio: params.aula?.dataInicio || null,
      linkEvento,
      linkLive,
    });
  } catch (err) {
    console.error("[learning-eventos] erro ao enviar e-mail do evento:", err);
  }
}

async function buscarAssinatura(
  params: {
    usuarioId: string;
    metodologiaId?: string | null;
    metodologiaAvulsaId?: string | null;
  },
  db: DbPlayback = prisma,
) {
  if (!params.usuarioId) return null;

  if (params.metodologiaAvulsaId) {
    return db.metodologiaAssinante.findFirst({
      where: {
        usuarioId: params.usuarioId,
        metodologiaAvulsaId: params.metodologiaAvulsaId,
        status: {
          in: [
            MetodologiaAssinaturaStatus.ATIVA,
            MetodologiaAssinaturaStatus.CONCLUIDA,
          ],
        },
        OR: [
          { expiraEm: null },
          { expiraEm: { gt: new Date() } },
        ],
      },
    });
  }

  if (params.metodologiaId) {
    return db.metodologiaAssinante.findFirst({
      where: {
        usuarioId: params.usuarioId,
        metodologiaId: params.metodologiaId,
        status: {
          in: [
            MetodologiaAssinaturaStatus.ATIVA,
            MetodologiaAssinaturaStatus.CONCLUIDA,
          ],
        },
        OR: [
          { expiraEm: null },
          { expiraEm: { gt: new Date() } },
        ],
      },
    });
  }

  return null;
}

async function criarAcessoMetodologia(params: {
  usuarioId: string;
  metodologiaId?: string | null;
  metodologiaAvulsaId?: string | null;
}) {
  const usuarioId = params.usuarioId;

  if (params.metodologiaAvulsaId) {
    const metodologiaAvulsaId = params.metodologiaAvulsaId;

    const existing = await prisma.metodologiaAssinante.findFirst({
      where: {
        usuarioId,
        metodologiaAvulsaId,
      },
    });

    if (existing) {
      return prisma.metodologiaAssinante.update({
        where: { id: existing.id },
        data: {
          status: MetodologiaAssinaturaStatus.ATIVA,
          origem: MetodologiaAssinaturaOrigem.AVULSA,
          iniciouEm: existing.iniciouEm ?? new Date(),
          expiraEm: null,
          progresso: (existing.progresso as any) || {
            concluidos: [],
            pontosGanhos: 0,
            atualizadoEm: new Date().toISOString(),
          },
        },
      });
    }

    return prisma.metodologiaAssinante.create({
      data: {
        usuarioId,
        metodologiaAvulsaId,
        origem: MetodologiaAssinaturaOrigem.AVULSA,
        status: MetodologiaAssinaturaStatus.ATIVA,
        iniciouEm: new Date(),
        expiraEm: null,
        progresso: {
          concluidos: [],
          pontosGanhos: 0,
          atualizadoEm: new Date().toISOString(),
        } as any,
      },
    });
  }

  if (params.metodologiaId) {
    const metodologiaId = params.metodologiaId;

    const existing = await prisma.metodologiaAssinante.findUnique({
      where: {
        metodologiaId_usuarioId: {
          metodologiaId,
          usuarioId,
        },
      },
    });

    if (existing) {
      return prisma.metodologiaAssinante.update({
        where: {
          metodologiaId_usuarioId: {
            metodologiaId,
            usuarioId,
          },
        },
        data: {
          status: MetodologiaAssinaturaStatus.ATIVA,
          origem: MetodologiaAssinaturaOrigem.LEARNING,
          iniciouEm: existing.iniciouEm ?? new Date(),
          progresso: (existing.progresso as any) || {
            concluidos: [],
            pontosGanhos: 0,
            atualizadoEm: new Date().toISOString(),
          },
        },
      });
    }

    return prisma.metodologiaAssinante.create({
      data: {
        usuarioId,
        metodologiaId,
        origem: MetodologiaAssinaturaOrigem.LEARNING,
        status: MetodologiaAssinaturaStatus.ATIVA,
        iniciouEm: new Date(),
        progresso: {
          concluidos: [],
          pontosGanhos: 0,
          atualizadoEm: new Date().toISOString(),
        } as any,
      },
    });
  }

  return null;
}

async function podeGerenciarEventoLearning(
  aula: any,
  userId: string,
  db: DbPlayback = prisma,
): Promise<boolean> {
  if (!userId || !aula || aula.arquivadoEm) {
    return false;
  }

  const contexto = await getActiveContext(userId, db);

  if (!contexto) {
    return false;
  }

  const podeGerenciar = await canPermission(
    userId,
    "CRIAR_AULA_AO_VIVO",
    db,
  );

  if (!podeGerenciar) {
    return false;
  }

  if (
    contexto.kind === "PERSONAL" &&
    aula.contextoKind === "PERSONAL"
  ) {
    const perfilId =
      contexto.profileId ??
      contexto.tipoUsuarioId ??
      null;

    if (!perfilId || !aula.contextoPerfilId) {
      return false;
    }

    return (
      aula.criadorUsuarioId === userId &&

      String(aula.contextoTipo ?? "")
        .toLowerCase() ===
      String(contexto.tipoUsuario ?? "")
        .toLowerCase() &&

      String(aula.contextoPerfilId) ===
        String(perfilId)
    );
  }

  if (
    contexto.kind !== "ORGANIZATION" ||
    aula.contextoKind !== "ORGANIZATION"
  ) {
    return false;
  }

  if (
    !contexto.organizationId ||
    !contexto.legacyOrganizationId ||
    !aula.contextoOrganizacaoId ||
    !aula.contextoLegacyOrganizationId
  ) {
    return false;
  }

  return (
    String(aula.contextoTipo ?? "")
      .toUpperCase() ===
    String(contexto.organizationType ?? "")
      .toUpperCase() &&

    String(aula.contextoOrganizacaoId) ===
      String(contexto.organizationId) &&

    String(aula.contextoLegacyOrganizationId) ===
      String(contexto.legacyOrganizationId)
  );
}

async function montarEventoResponse(
  params: {
    aula: any;
    userId: string;
  },
  db: DbPlayback = prisma,
) {
  const { aula, userId } = params;

  const isOwner =
    await podeGerenciarEventoLearning(
      aula,
      userId,
      db,
    );

  const meuConvite =
    userId
      ? await obterMeuConviteLiveTx(
          db,
          aula.id,
          userId,
        )
      : null;

  const isConvidadoFootEra =
    Boolean(
      meuConvite &&
      meuConvite.status !== "RECUSADO"
    );

  const podeResponderConvite =
    Boolean(meuConvite) &&
    !isOwner &&
    !aula.arquivadoEm &&
    !aula.iniciouEm &&
    aula.status === "AGENDADA" &&
    new Date(aula.dataInicio).getTime() >
      Date.now();

  const validadeReplay =
    calcularValidadeReplay(
      aula
    );

  const replayExpirado =
    validadeReplay
      .replayExpirado;

  const assinatura = await buscarAssinatura({
    usuarioId: userId,
    metodologiaId: aula.metodologiaId,
    metodologiaAvulsaId: aula.metodologiaAvulsaId,
  }, db);

  const acessoAulaAvulsa =
    !aula.metodologiaId &&
    !aula.metodologiaAvulsaId &&
    userId
      ? await buscarAcessoAulaAvulsa({
          usuarioId: userId,
          aulaAoVivoId: aula.id,
        }, db)
      : null;

  const produtoTipo = aula.metodologiaId
    ? "METODOLOGIA"
    : aula.metodologiaAvulsaId
      ? "METODOLOGIA_AVULSA"
      : "AULA_AO_VIVO";

  const precoAulaAoVivo =
    Number(
      aula.precoAcesso ?? 0
    );

  const aulaAvulsaPaga =
    produtoTipo ===
      "AULA_AO_VIVO" &&
    Number.isFinite(
      precoAulaAoVivo
    ) &&
    precoAulaAoVivo > 0;

  const aulaAvulsaGratuita =
    produtoTipo === "AULA_AO_VIVO" &&
    aula.acessoPago !== true &&
    Number.isFinite(precoAulaAoVivo) &&
    precoAulaAoVivo === 0 &&
    !aula.metodologiaId &&
    !aula.metodologiaAvulsaId &&
    !aula.estruturaId &&
    !aula.estruturaAvulsaId &&
    !aula.itemId &&
    !aula.itemAvulsaId;

  const arquivada = Boolean(aula.arquivadoEm);

  const cancelada =
    aula.status === "CANCELADA";

  const possuiDireitoAdquirido =
    !!assinatura ||
    !!acessoAulaAvulsa;

  const eventoVinculado =
    await db.evento.findUnique({
      where: {
        aulaAoVivoId: aula.id,
      },
      select: {
        inscricaoInicio: true,
        inscricaoFim: true,
        dataEvento: true,
        id: true,
        vagas: true,
        linkInscricao: true,
        status: true,
        arquivadoEm: true,
        valorInscricao: true,
      },
    });

  const vagas =
    eventoVinculado
      ? eventoVinculado.vagas
      : aula.vagas ?? null;

  const linkInscricao =
    eventoVinculado
      ? eventoVinculado.linkInscricao
      : aula.linkInscricao ?? null;

  const inscricaoInicio = eventoVinculado
    ? eventoVinculado.inscricaoInicio
    : aula.inscricaoInicio;

  const inscricaoFim = eventoVinculado
    ? eventoVinculado.inscricaoFim
    : aula.inscricaoFim;

  const exigeInscricao =
    vagas !== null ||
    Boolean(linkInscricao) ||
    Boolean(inscricaoInicio) ||
    Boolean(inscricaoFim);

  const agoraInscricao = new Date();

  const inscricoesAbertas =
    aula.status === "AGENDADA" &&
    !aula.arquivadoEm &&
    !aula.iniciouEm &&
    new Date(aula.dataInicio) > agoraInscricao &&
    (
      !eventoVinculado ||
      (
        eventoVinculado.status === "ABERTO" &&
        !eventoVinculado.arquivadoEm &&
        eventoVinculado.dataEvento > agoraInscricao
      )
    ) &&
    (
      !inscricaoInicio ||
      new Date(inscricaoInicio) <= agoraInscricao
    ) &&
    (
      !inscricaoFim ||
      new Date(inscricaoFim) > agoraInscricao
    );

    const usuariosComVaga =
      vagas !== null

        ? await listarUsuariosComVagaLive(
            db,
            aula.id,
            eventoVinculado?.id
          )

        : null;

    const vagasDisponiveis =
      vagas === null

        ? null

        : Math.max(
            0,
            vagas - (usuariosComVaga?.size ?? 0)
          );

    const acessoGratuitoAberto =
      aulaAvulsaGratuita &&
      !exigeInscricao;

    const inscricaoConfirmada =
      eventoVinculado &&
      userId &&
      aulaAvulsaGratuita

        ? await db.inscricaoEvento.findFirst({
            where: {
              eventoId: eventoVinculado.id,
              usuarioId: userId,
              status: "CONFIRMADA",
            },
            select: {
              id: true,
              convidadoPorId: true,
            },
          })

        : null;

    const possuiInscricaoGratuita =
      Boolean(
        acessoAulaAvulsa &&
        acessoAulaAvulsa.origem === "GRATUITO" &&
        Number(acessoAulaAvulsa.valorPago ?? 0) === 0
      );

    const inscritoIndividualmente =
      Boolean(
        acessoAulaAvulsa ||
        inscricaoConfirmada
      );

    const planosDesinscricao = [
      `AULA_AO_VIVO:${aula.id}`,

      ...(eventoVinculado?.id
        ? [`EVENTO:${eventoVinculado.id}`]
        : []),
    ];

    const recursosDesinscricao = [
      aula.id,
      eventoVinculado?.id,
    ].filter(
      (id): id is string =>
        typeof id === "string" &&
        id.length > 0
    );

    const filtrosBundleDesinscricao:
      Prisma.PagamentoWhereInput[] =
        planosDesinscricao.flatMap(planoId => [
          {
            plano: "BUNDLE",

            meta: {
              path: ["bundleItems"],
              array_contains: [{ planoId }],
            },
          },

          {
            plano: "BUNDLE",

            meta: {
              path: [
                "financeiroV1",
                "items",
              ],

              array_contains: [{ planoId }],
            },
          },
        ]);

    const pagamentoImpedeDesinscricao =
      userId &&
      aulaAvulsaGratuita &&
      inscritoIndividualmente

        ? Boolean(
            await db.pagamento.findFirst({
              where: {
                usuarioId: userId,

                OR: [
                  {
                    plano: {
                      in: planosDesinscricao,
                    },
                  },

                  ...filtrosBundleDesinscricao,

                  {
                    beneficios: {
                      some: {
                        recursoId: {
                          in: recursosDesinscricao,
                        },
                      },
                    },
                  },
                ],

                status: {
                  in: ["APROVADO", "PENDENTE"],
                },

                reembolsadoEm: null,
              },

              select: {
                id: true,
              },
            })
          )

        : false;

    const podeDesinscrever =
      Boolean(userId) &&
      !isOwner &&
      !isConvidadoFootEra &&

      !inscricaoConfirmada?.convidadoPorId &&

      Number(
        eventoVinculado?.valorInscricao ?? 0
      ) === 0 &&

      aulaAvulsaGratuita &&
      !pagamentoImpedeDesinscricao &&
      (
        possuiInscricaoGratuita ||
        Boolean(inscricaoConfirmada)
      ) &&
      (
        !acessoAulaAvulsa ||
        possuiInscricaoGratuita
      ) &&
      !aula.arquivadoEm &&
      aula.status === "AGENDADA" &&
      !aula.iniciouEm &&
      new Date(aula.dataInicio).getTime() >
        Date.now() &&
      (
        !eventoVinculado ||
        (
          eventoVinculado.status === "ABERTO" &&
          !eventoVinculado.arquivadoEm &&
          new Date(
            eventoVinculado.dataEvento
          ).getTime() > Date.now()
        )
      );

    const eventoIndisponivel =
      eventoVinculado?.status === "CANCELADO" ||
      (
        Boolean(eventoVinculado?.arquivadoEm) &&
        !(
          aula.status === "FINALIZADA" &&
          possuiDireitoAdquirido
        )
      );

    const temAcessoBase =
      arquivada
        ? possuiDireitoAdquirido
        : (
            isOwner ||
            isConvidadoFootEra ||
            possuiDireitoAdquirido ||
            Boolean(inscricaoConfirmada) ||
            acessoGratuitoAberto
          );

    const temAcesso =
      temAcessoBase &&
      !eventoIndisponivel &&
      !cancelada &&
      !replayExpirado &&
      (
        !arquivada ||
        aula.status === "FINALIZADA"
      );

    const convidadosLista = Array.isArray(aula.convidados)
      ? aula.convidados
          .map((c: any) => ({
            id: c.id,
            usuarioId: c.usuarioId || null,
            usuario: c.usuario || null,
            nome: c.nome || c.usuario?.nome || null,
            descricao:
              c.descricao || (c.usuario ? "Convidado FootEra" : null),
            ordem: c.ordem,
          }))
          .filter((c: any) => c.usuarioId || c.nome)
      : [];

    const temConvidado =
      convidadosLista.length > 0 ||
      !!aula.convidadoUsuario ||
      !!String(
        aula.convidadoNome || ""
      ).trim();

    const primeiroConvidado =
      convidadosLista[0] ||
      null;

    const criadorUsuario =
      aula.criadorUsuario ||
      aula.metodologiaAvulsa
        ?.criadorUsuario ||
      aula.metodologia
        ?.criadorUsuario ||
      null;

    const pessoaDestaqueLabel =
      "Creator";

    const pessoaDestaqueNome =
      criadorUsuario?.nome ||
      "Creator do evento";

    const pessoaDestaqueDescricao =
      temConvidado
        ? "Creator do evento com convidados"
        : "Creator do evento";

    const planoId = aula.metodologiaId
      ? `METODOLOGIA:${aula.metodologiaId}`
      : aula.metodologiaAvulsaId
        ? `METODOLOGIA_AVULSA:${aula.metodologiaAvulsaId}`
        : `AULA_AO_VIVO:${aula.id}`;

    const preco =
      produtoTipo ===
      "AULA_AO_VIVO"
        ? precoAulaAoVivo

        : produtoTipo ===
          "METODOLOGIA_AVULSA"
        ? Number(
            aula
              .metodologiaAvulsa
              ?.precoAssinaturaMensal ??
              0
          )
        : 0;

  const replayPrivadoObrigatorio =
    process.env.ENABLE_REPLAY_PRIVADO ===
      "true";

  const replayMarcadoDisponivel =
    aula.status === "FINALIZADA" &&

    aula.replayDisponivel === true &&

    !replayExpirado;

  let replayEfetivamenteDisponivel =
    replayMarcadoDisponivel;

  if (
    replayMarcadoDisponivel &&
    replayPrivadoObrigatorio
  ) {
    const duracaoOficial =
      await buscarDuracaoOficialReplay(
        db,
        aula.id,
      );

    replayEfetivamenteDisponivel =
      duracaoOficial !== null &&
      duracaoOficial > 0;
  }

  return {
    ...aula,
    inscricaoInicio,
    inscricaoFim,
    vagas,
    vagasDisponiveis,
    linkInscricao,
    exigeInscricao,
    inscricoesAbertas,
    streamKey: undefined,
    ivsIngestEndpoint: undefined,
    ivsStreamKeyArn: undefined,
    ivsChannelArn: undefined,
    ivsRecordingConfigurationArn:
      undefined,
    ivsRecordingS3Prefix:
      undefined,
    ivsRecordingId: undefined,
    playbackPrivadoObrigatorio:
      process.env.ENABLE_IVS_PLAYBACK_PRIVADO === "true",

    playbackCanalId:
      temAcesso &&
      aula.status === "AO_VIVO"
        ? aula.ivsChannelArn ?? null
        : null,

    urlStream:
      temAcesso &&
      aula.status === "AO_VIVO" &&
      process.env.ENABLE_IVS_PLAYBACK_PRIVADO !== "true"
        ? aula.urlStream ?? null
        : null,

    replayPrivadoObrigatorio,

    videoGravadoUrl:
      temAcesso &&
      aula.status === "FINALIZADA" &&
      aula.replayDisponivel === true &&
      !replayExpirado &&
      process.env.ENABLE_REPLAY_PRIVADO !==
        "true"
        ? aula.videoGravadoUrl ?? null
        : null,

    replayDisponivel:
      replayEfetivamenteDisponivel,

    replayExpiraEm:
      validadeReplay
        .replayExpiraEm
        ?.toISOString() ??
      null,

    replayExpirado,

    segundosRestantes:
      validadeReplay
        .segundosRestantes,
    isOwner,
    criadorUsuario: criadorUsuario,
    temConvidado,
    pessoaDestaqueLabel,
    pessoaDestaqueNome,
    pessoaDestaqueDescricao,
    convidadoUsuario: aula.convidadoUsuario || null,
    convidados: convidadosLista,
    convidadoNome: temConvidado
      ? primeiroConvidado?.nome ||
        aula.convidadoNome ||
        aula.convidadoUsuario?.nome ||
        null
      : null,
    convidadoDescricao: temConvidado
      ? primeiroConvidado?.descricao ||
        aula.convidadoDescricao ||
        "Convidado FootEra"
      : null,

    acesso: {
      precisaInscricao:
        !temAcesso &&
        !arquivada &&
        !cancelada &&
        !eventoIndisponivel &&
        !replayExpirado &&
        aulaAvulsaGratuita &&
        exigeInscricao &&
        inscricoesAbertas &&
        (
          Boolean(linkInscricao) ||
          vagasDisponiveis === null ||
          vagasDisponiveis > 0 ||
          Boolean(
            userId &&
            usuariosComVaga?.has(userId)
          )
        ),
      temAcesso,
      inscritoIndividualmente,
      podeDesinscrever,
      isOwner,
      isConvidadoFootEra,
      conviteStatus:
        meuConvite?.status ?? null,
      podeResponderConvite,
      precisaLogin:
        !cancelada &&
        !replayExpirado &&
        !userId &&
        !temAcessoBase,

      precisaPagamento:
        !arquivada &&
        !eventoIndisponivel &&
        !aulaAvulsaGratuita &&
        !cancelada &&
        !replayExpirado &&
        !!userId &&
        !temAcessoBase,

      produtoTipo,
      planoId,
      preco,

      replayExpiraEm:
        validadeReplay
          .replayExpiraEm
          ?.toISOString() ??
        null,

      replayExpirado,

      segundosRestantes:
        validadeReplay
          .segundosRestantes,

      motivo:
        cancelada
          ? "LIVE_CANCELADA"

          : replayExpirado
            ? "REPLAY_EXPIRADO"

            : temAcesso
              ? null

              : arquivada
                ? "LIVE_ARQUIVADA"

                : eventoIndisponivel
                  ? "EVENTO_INDISPONIVEL"

                  : aulaAvulsaGratuita && exigeInscricao

                    ? !inscricoesAbertas

                      ? "INSCRICOES_FECHADAS"

                      : (
                          !linkInscricao &&
                          vagasDisponiveis === 0 &&
                          !(
                            userId &&
                            usuariosComVaga?.has(userId)
                          )
                        )

                        ? "EVENT_FULL"

                        : !userId && !linkInscricao

                          ? "PRECISA_LOGIN"

                          : "PRECISA_INSCRICAO"

                    : !userId
                      ? "PRECISA_LOGIN"
                      : "PRECISA_PAGAMENTO",
    },

    metodologia: aula.metodologia
      ? {
          ...aula.metodologia,
          origem: "LEARNING",
        }
      : null,

    metodologiaAvulsa: aula.metodologiaAvulsa
      ? {
          ...aula.metodologiaAvulsa,
          origem: "AVULSA",
        }
      : null,
  };
}

export async function verificarAcessoPresencaLive(
  aulaId: string,
  usuarioId: string,
  db: DbPlayback = prisma,
): Promise<boolean> {
  if (!aulaId || !usuarioId) {
    return false;
  }

  const aula =
    await buscarAulaCompleta(
      aulaId,
      db,
    );

  if (
    !aula ||
    aula.arquivadoEm ||
    aula.status !== "AO_VIVO"
  ) {
    return false;
  }

  const evento =
    await montarEventoResponse({
      aula,
      userId: usuarioId,
    }, db);

  return evento.acesso?.temAcesso === true;
}

async function verificarAcessoProgressoReplay(
  aulaId: string,
  usuarioId: string
) {
  const aula = await buscarAulaCompleta(aulaId);

  if (!aula) {
    return {
      autorizado: false as const,
      status: 404,
      message: "Aula não encontrada.",
    };
  }

  const evento = await montarEventoResponse({
    aula,
    userId: usuarioId,
  });

  if (
    !evento.acesso?.temAcesso ||
    evento.replayExpirado ||
    evento.status !== "FINALIZADA" ||
    !evento.replayDisponivel
  ) {
    return {
      autorizado: false as const,
      status: 403,
      message:
        "Você não possui acesso ao replay desta aula.",
    };
  }

  return {
    autorizado: true as const,
    aula,
  };
}

export async function obterArquivoReplayPrivado(
  req: Request,
  res: Response,
) {
  res.setHeader(
    "Cache-Control",
    "private, no-store",
  );

  res.setHeader(
    "X-Content-Type-Options",
    "nosniff",
  );

  res.vary("Authorization");

  try {
    if (
      process.env.ENABLE_REPLAY_PRIVADO !==
        "true"
    ) {
      return res.status(503).json({
        code:
          "REPLAY_PRIVADO_DESABILITADO",
      });
    }

    const usuarioId =
      getUserIdFromOptionalToken(req);

    const aulaId =
      String(req.params.aulaId ?? "")
        .trim();

    const parteId =
      String(req.params.parteId ?? "")
        .trim();

    const arquivo =
      req.query.arquivo;

    if (!usuarioId) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",
      });
    }

    if (
      !aulaId ||

      !parteId ||

      typeof arquivo !== "string" ||

      !arquivo ||

      arquivo.length > 2048
    ) {
      return res.status(400).json({
        code:
          "REPLAY_PARAMETROS_INVALIDOS",
      });
    }

    const acesso =
      await verificarAcessoProgressoReplay(
        aulaId,
        usuarioId,
      );

    if (!acesso.autorizado) {
      return res.status(
        acesso.status
      ).json({
        message:
          acesso.message,
      });
    }

    const parte =
      await prisma.aulaAoVivoReplayParte.findFirst({
        where: {
          id: parteId,

          aulaAoVivoId: aulaId,
        },

        select: {
          id: true,
          bucket: true,
          masterKey: true,
        },
      });

    if (!parte) {
      return res.status(404).json({
        code:
          "REPLAY_PARTE_NAO_ENCONTRADA",
      });
    }

    try {
      resolverArquivoReplay(
        parte.masterKey,
        arquivo,
      );

    } catch {
      return res.status(400).json({
        code:
          "REPLAY_ARQUIVO_INVALIDO",
      });
    }

    const resultado =
      await buscarArquivoReplayS3({
        bucket:
          parte.bucket,

        masterKey:
          parte.masterKey,

        arquivo,

        range:
          req.headers.range,
      });

    if (
      resultado.tipo === "playlist"
    ) {
      const conteudo =
        reescreverPlaylistReplay({
          masterKey:
            parte.masterKey,

          arquivoPlaylist:
            arquivo,

          conteudo:
            resultado.conteudo,

          gerarUrl:
            arquivoInterno =>
              `/api/learning/eventos/aulas/${encodeURIComponent(
                aulaId
              )}/replay/partes/${encodeURIComponent(
                parte.id
              )}/arquivo?arquivo=${encodeURIComponent(
                arquivoInterno
              )}`,
        });

      res.setHeader(
        "Content-Type",
        "application/vnd.apple.mpegurl",
      );

      return res.send(conteudo);
    }

    const extensao =
      arquivo.split(".")
        .at(-1)
        ?.toLowerCase();

    const tiposMidia: Record<string, string> = {
      ts: "video/mp2t",
      m4s: "video/mp4",
      mp4: "video/mp4",
      aac: "audio/aac",
      vtt: "text/vtt",
    };

    res.setHeader(
      "Content-Type",
      tiposMidia[extensao ?? ""] ??
        "application/octet-stream",
    );

    res.setHeader(
      "Accept-Ranges",
      "bytes",
    );

    if (
      resultado.contentLength != null
    ) {
      res.setHeader(
        "Content-Length",
        resultado.contentLength,
      );
    }

    if (resultado.contentRange) {
      res.status(206);

      res.setHeader(
        "Content-Range",
        resultado.contentRange,
      );
    }

    if (
      !(resultado.body instanceof Readable)
    ) {
      throw new Error(
        "REPLAY_STREAM_INVALIDO"
      );
    }

    await pipeline(
      resultado.body,
      res,
    );

  } catch (erro: any) {
    if (res.headersSent) {
      res.destroy();
      return;
    }

    if (
      erro?.message ===
        "REPLAY_RANGE_INVALIDO"
    ) {
      return res.status(400).json({
        code:
          "REPLAY_RANGE_INVALIDO",
      });
    }

    if (
      erro?.name === "NoSuchKey" ||

      erro?.$metadata?.httpStatusCode === 404
    ) {
      return res.status(404).json({
        code:
          "REPLAY_ARQUIVO_NAO_ENCONTRADO",
      });
    }

    if (
      erro?.$metadata?.httpStatusCode === 416
    ) {
      return res.status(416).end();
    }

    console.error(
      "[REPLAY] Falha na entrega de arquivo."
    );

    return res.status(503).json({
      code:
        "REPLAY_ARQUIVO_INDISPONIVEL",
    });
  }
}

export async function listarPartesReplayPrivado(
  req: Request,
  res: Response,
) {
  res.setHeader(
    "Cache-Control",
    "private, no-store",
  );

  res.vary("Authorization");

  try {
    if (
      process.env.ENABLE_REPLAY_PRIVADO !==
        "true"
    ) {
      return res.status(503).json({
        code:
          "REPLAY_PRIVADO_DESABILITADO",
      });
    }

    const usuarioId =
      getUserIdFromOptionalToken(req);

    const aulaId =
      String(
        req.params.aulaId ?? ""
      ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        code:
          "AUTH_REQUIRED",
      });
    }

    const acesso =
      await verificarAcessoProgressoReplay(
        aulaId,
        usuarioId,
      );

    if (!acesso.autorizado) {
      return res.status(
        acesso.status
      ).json({
        message:
          acesso.message,
      });
    }

    const partes =
      await prisma.aulaAoVivoReplayParte.findMany({
        where: {
          aulaAoVivoId: aulaId,
        },

        orderBy: {
          ordem: "asc",
        },

        select: {
          id: true,
          ordem: true,
          inicioSegundos: true,
          duracaoSegundos: true,
        },
      });

    if (!partes.length) {
      return res.status(409).json({
        code:
          "REPLAY_PARTES_INDISPONIVEIS",

        message:
          "A gravação ainda está sendo preparada.",
      });
    }

    let duracaoTotal = 0;

    for (
      let i = 0;
      i < partes.length;
      i++
    ) {
      const parte =
        partes[i];

      if (
        parte.ordem !== i + 1 ||

        !Number.isFinite(
          parte.duracaoSegundos
        ) ||
        parte.duracaoSegundos <= 0 ||
        !Number.isFinite(
          parte.inicioSegundos
        ) ||
        Math.abs(
          parte.inicioSegundos - duracaoTotal
        ) > 0.01
      ) {
        throw new Error(
          "REPLAY_PARTES_INCONSISTENTES"
        );
      }

      duracaoTotal +=
        parte.duracaoSegundos;
    }

    return res.json({
      ok: true,

      aulaId,

      duracaoTotalSegundos:
        duracaoTotal,

      partes:
        partes.map(parte => ({
          ...parte,

          url:
            `/api/learning/eventos/aulas/${encodeURIComponent(
              aulaId
            )}/replay/partes/${encodeURIComponent(
              parte.id
            )}/arquivo?arquivo=master.m3u8`,
        })),
    });

  } catch {
    return res.status(503).json({
      code:
        "REPLAY_PARTES_INDISPONIVEIS",
    });
  }
}

export async function listarReplaysEmAndamento(
  req: Request,
  res: Response
) {
  res.setHeader(
    "Cache-Control",
    "private, no-store"
  );

  res.vary("Authorization");

  try {
    const usuarioId = String(
      (req as any).userId ||
      (req as any).user?.id ||
      ""
    ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const registros =
      await prisma.aulaAoVivoProgressoVideo.findMany({
        where: {
          usuarioId,
          concluido: false,
          posicaoSegundos: {
            gt: 0,
          },
        },
        orderBy: {
          atualizadoEm: "desc",
        },
        take: 50,
      });

    const autorizados = await Promise.all(
      registros.map(async (registro) => {
        try {
          const acesso =
            await verificarAcessoProgressoReplay(
              registro.aulaAoVivoId,
              usuarioId
            );

          if (!acesso.autorizado) {
            return null;
          }

          return {
            aulaAoVivoId: registro.aulaAoVivoId,
            titulo: acesso.aula.titulo,
            posicaoSegundos: registro.posicaoSegundos,
            duracaoSegundos: registro.duracaoSegundos,
            atualizadoEm: registro.atualizadoEm,
          };
        } catch {
          return null;
        }
      })
    );

    return res.json({
      items: autorizados.filter(
        (item) => item !== null
      ),
    });
  } catch (error) {
    console.error(
      "listarReplaysEmAndamento:",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível listar os replays em andamento.",
    });
  }
}

// Item 133: cobertura única, independente da posição de retomada.
type ReplayIntervalo = [number, number];

function normalizarTrechosReplay(valor: unknown, duracao: number): ReplayIntervalo[] {
  if (!Array.isArray(valor) || !Number.isFinite(duracao) || duracao <= 0) return [];
  const ordenados: ReplayIntervalo[] = [];
  for (const trecho of valor.slice(0, 10000)) {
    if (!Array.isArray(trecho) || trecho.length !== 2) continue;
    const a = Number(trecho[0]);
    const b = Number(trecho[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a) continue;
    const inicio = Math.min(duracao, a);
    const fim = Math.min(duracao, b);
    if (fim > inicio) ordenados.push([inicio, fim]);
  }
  ordenados.sort((a, b) => a[0] - b[0]);
  const unidos: ReplayIntervalo[] = [];
  for (const [a, b] of ordenados) {
    const ultimo = unidos[unidos.length - 1];
    if (ultimo && a <= ultimo[1] + 0.03) ultimo[1] = Math.max(ultimo[1], b);
    else unidos.push([a, b]);
  }
  return unidos;
}

function calcularPercentualReplay(
  trechos: unknown,
  duracao: number | null
): number {
  if (
    duracao === null ||
    !Number.isFinite(duracao) ||
    duracao <= 0
  ) {
    return 0;
  }

  const intervalos = normalizarTrechosReplay(
    trechos,
    duracao
  );

  if (intervalos.length === 0) {
    return 0;
  }

  const totalAssistido = intervalos.reduce(
    (soma, [inicio, fim]) => soma + (fim - inicio),
    0
  );

  const percentualReal = Math.min(
    100,
    Math.max(0, (totalAssistido / duracao) * 100)
  );

  // Tolerância limitada para o início e o final
  // não registrados pela amostragem do player.
  const TOLERANCIA_BORDA_SEGUNDOS = 0.5;

  const primeiro = intervalos[0];
  const ultimo = intervalos[intervalos.length - 1];

  const faltaNoInicio = primeiro[0];
  const faltaNoFinal = Math.max(
    0,
    duracao - ultimo[1]
  );

  // Exigimos cobertura contínua, de quase todo o vídeo.
  // Não atribuímos 100% a quem pulou partes do conteúdo.
  const reproducaoPraticamenteCompleta =
    intervalos.length === 1 &&
    percentualReal >= 97 &&
    faltaNoInicio <= TOLERANCIA_BORDA_SEGUNDOS &&
    faltaNoFinal <= TOLERANCIA_BORDA_SEGUNDOS;

  if (reproducaoPraticamenteCompleta) {
    return 100;
  }

  return Math.round(percentualReal * 100) / 100;
}

async function obterDuracaoReplayParaProgresso(
  aulaId: string,
  duracaoInformada: number | null,
) {
  if (
    process.env.ENABLE_REPLAY_PRIVADO !==
      "true"
  ) {
    return duracaoInformada;
  }

  const duracaoOficial =
    await buscarDuracaoOficialReplay(
      prisma,
      aulaId,
    );

  if (
    duracaoOficial == null ||

    !Number.isFinite(
      duracaoOficial
    ) ||

    duracaoOficial <= 0
  ) {
    throw criarErroHttp(
      "A duração oficial do replay ainda não está disponível.",
      409,
    );
  }

  if (
    duracaoInformada != null &&

    Math.abs(
      duracaoInformada -
      duracaoOficial
    ) > 0.5
  ) {
    throw criarErroHttp(
      "A duração do replay foi alterada. Atualize o player.",
      409,
    );
  }

  return duracaoOficial;
}

export async function registrarReproducaoReplay(req: Request, res: Response) {
  res.setHeader(
    "Cache-Control",
    "private, no-store"
  );

  res.vary("Authorization");

  try {
    const usuarioId = String((req as any).userId || (req as any).user?.id || "").trim();
    const aulaId = String(req.params.aulaId || "").trim();
    const sessaoId = String(req.body?.sessaoId || "").trim();
    const posicao = Number(req.body?.posicaoSegundos);
    let duracao = Number(req.body?.duracaoSegundos);
    const reproduzindo = req.body?.reproduzindo;
    if (!usuarioId) return res.status(401).json({ message: "Não autenticado." });
    if (!aulaId || !/^[0-9a-f-]{36}$/i.test(sessaoId) ||
      !Number.isFinite(posicao) || posicao < 0 ||
      !Number.isFinite(duracao) || duracao <= 0 || duracao > 86400 ||
      posicao > duracao + 0.5 || typeof reproduzindo !== "boolean") {
      return res.status(400).json({ message: "Amostra de replay inválida." });
    }
    const acesso = await verificarAcessoProgressoReplay(aulaId, usuarioId);
    if (!acesso.autorizado) return res.status(acesso.status).json({ message: acesso.message });

    const duracaoOficial =
      await obterDuracaoReplayParaProgresso(
        aulaId,
        duracao,
      );

    if (
      duracaoOficial == null ||
      posicao > duracaoOficial + 0.5
    ) {
      return res.status(400).json({
        code: "REPLAY_POSICAO_INVALIDA",
        message: "Posição de reprodução inválida.",
      });
    }

    duracao = duracaoOficial;

    const chave = { aulaAoVivoId: aulaId, usuarioId };
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      let atual = await prisma.aulaAoVivoProgressoVideo.findUnique({
        where: { aulaAoVivoId_usuarioId: chave },
      });
      if (!atual) {
        try {
          atual = await prisma.aulaAoVivoProgressoVideo.create({
            data: { ...chave, duracaoSegundos: duracao, trechosAssistidos: [], versao: 0 },
          });
        } catch (e: any) {
          if (e?.code === "P2002") continue;
          throw e;
        }
      }
      const agora = new Date();
      const tempo = atual.ultimaAmostraEm
        ? (agora.getTime() - atual.ultimaAmostraEm.getTime()) / 1000 : 0;
      const deslocamento = atual.ultimaAmostraPosicao === null
        ? 0 : posicao - atual.ultimaAmostraPosicao;
      const temTrechos = Array.isArray(atual.trechosAssistidos) && atual.trechosAssistidos.length > 0;
      const duracaoRegistrada = atual.duracaoSegundos ?? duracao;
      // Metadados antigos de QA podem ser corrigidos enquanto não houver cobertura.
      const duracaoValida = Math.abs(duracaoRegistrada - duracao) <= Math.max(2, duracao * 0.03);
      const duracaoFinal =
        process.env.ENABLE_REPLAY_PRIVADO === "true"
          ? duracao
          : (
              duracaoValida || !temTrechos
                ? duracao
                : duracaoRegistrada
            );
      if (Math.abs(duracaoFinal - duracao) > Math.max(2, duracaoFinal * 0.03)) {
        return res.status(409).json({ code: "REPLAY_DURACAO_DIVERGENTE", message: "Atualize o replay." });
      }
      const continuidade = reproduzindo && atual.ultimaAmostraReproduzindo &&
        atual.ultimaSessaoId === sessaoId && tempo >= 0.25 && tempo <= 4 &&
        deslocamento > 0 && deslocamento <= 6 && deslocamento <= tempo * 2.1 + 0.35;
      const trechos = normalizarTrechosReplay(atual.trechosAssistidos, duracaoFinal);
      if (continuidade && atual.ultimaAmostraPosicao !== null) {
        trechos.push([atual.ultimaAmostraPosicao, posicao]);
      }
      const unidos = normalizarTrechosReplay(trechos, duracaoFinal);
      const gravado = await prisma.aulaAoVivoProgressoVideo.updateMany({
        where: { id: atual.id, versao: atual.versao },
        data: {
          duracaoSegundos: duracaoFinal,
          trechosAssistidos: unidos as any,
          ultimaSessaoId: sessaoId,
          ultimaAmostraPosicao: posicao,
          ultimaAmostraEm: agora,
          ultimaAmostraReproduzindo: reproduzindo,
          versao: { increment: 1 },
        },
      });
      if (gravado.count === 1) return res.json({
        ok: true,
        percentualAssistido: calcularPercentualReplay(unidos, duracaoFinal),
        percentualNecessario: 90,
      });
    }
    return res.status(409).json({ code: "REPLAY_AMOSTRAS_CONCORRENTES", message: "Tente novamente." });
  } catch (error) {
    const status =
      Number(
        (error as { statusCode?: number })
          ?.statusCode
      );

    if (
      Number.isInteger(status) &&
      status >= 400 &&
      status < 500
    ) {
      return res.status(status).json({
        message:
          error instanceof Error
            ? error.message
            : "Não foi possível registrar o progresso.",
      });
    }

    console.error("registrarReproducaoReplay:", error);
    return res.status(500).json({ message: "Não foi possível registrar reprodução." });
  }
}

export async function consultarProgressoVideoAula(
  req: Request,
  res: Response
) {
  res.setHeader(
    "Cache-Control",
    "private, no-store"
  );

  res.vary("Authorization");

  try {
    const usuarioId = String(
      (req as any).userId ||
      (req as any).user?.id ||
      ""
    ).trim();

    const aulaId = String(
      req.params.aulaId || ""
    ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    if (!aulaId) {
      return res.status(400).json({
        message: "ID da aula obrigatório.",
      });
    }

    const acesso =
      await verificarAcessoProgressoReplay(
        aulaId,
        usuarioId
      );

    if (!acesso.autorizado) {
      return res.status(acesso.status).json({
        message: acesso.message,
      });
    }

    const progresso =
      await prisma.aulaAoVivoProgressoVideo.findUnique({
        where: {
          aulaAoVivoId_usuarioId: {
            aulaAoVivoId: aulaId,
            usuarioId,
          },
        },
      });

    const duracaoOficial =
      await obterDuracaoReplayParaProgresso(
        aulaId,
        null,
      );

    const duracaoResposta =
      duracaoOficial ??
      progresso?.duracaoSegundos ??
      null;

    return res.json({
      aulaAoVivoId: aulaId,
      posicaoSegundos: progresso?.posicaoSegundos ?? 0,
      duracaoSegundos: duracaoResposta,
      concluido: progresso?.concluido ?? false,
      concluidoEm: progresso?.concluidoEm ?? null,
      percentualAssistido: calcularPercentualReplay(
        progresso?.trechosAssistidos,
        duracaoResposta
      ),
    });
  } catch (error) {
    const status =
      Number(
        (error as { statusCode?: number })
          ?.statusCode
      );

    if (
      Number.isInteger(status) &&
      status >= 400 &&
      status < 500
    ) {
      return res.status(status).json({
        message:
          error instanceof Error
            ? error.message
            : "Não foi possível registrar o progresso.",
      });
    }

    console.error(
      "consultarProgressoVideoAula:",
      error
    );

    return res.status(500).json({
      message:
        "Não foi possível consultar o progresso do vídeo.",
    });
  }
}

export async function salvarProgressoVideoAula(req: Request, res: Response) {
  res.setHeader(
    "Cache-Control",
    "private, no-store"
  );

  res.vary("Authorization");

  try {
    const usuarioId = String((req as any).userId || (req as any).user?.id || "").trim();
    const aulaId = String(req.params.aulaId || "").trim();
    if (!usuarioId) return res.status(401).json({ message: "Usuário não autenticado." });
    if (!aulaId) return res.status(400).json({ message: "ID da aula obrigatório." });

    const acesso = await verificarAcessoProgressoReplay(aulaId, usuarioId);
    if (!acesso.autorizado) return res.status(acesso.status).json({ message: acesso.message });

    const posicao = Number(req.body?.posicaoSegundos);
    let duracao =
      req.body?.duracaoSegundos == null
        ? null
        : Number(req.body.duracaoSegundos);

    const reiniciar = req.body?.reiniciar === true;
    const solicitouConclusao = req.body?.concluido === true;
    const capturadoEm = new Date(req.body?.capturadoEm);
    if (!Number.isFinite(posicao) || posicao < 0 || posicao > 86400 ||
      (duracao !== null && (!Number.isFinite(duracao) || duracao <= 0 ||
      duracao > 86400 || posicao > duracao + 2)) ||
      !Number.isFinite(capturadoEm.getTime()) ||
      Math.abs(Date.now() - capturadoEm.getTime()) > 5 * 60 * 1000 ||
      (reiniciar && posicao !== 0)) {
      return res.status(400).json({ message: "Posição, duração ou captura inválida." });
    }

    duracao =
      await obterDuracaoReplayParaProgresso(
        aulaId,
        duracao,
      );

    if (
      duracao !== null &&
      posicao > duracao + 0.5
    ) {
      return res.status(400).json({
        code: "REPLAY_POSICAO_INVALIDA",
        message: "A posição ultrapassa a duração do replay.",
      });
    }

    const chave = { aulaAoVivoId: aulaId, usuarioId };
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      const progressoAnterior = await prisma.aulaAoVivoProgressoVideo.findUnique({
        where: { aulaAoVivoId_usuarioId: chave },
      });
      const duracaoRegistrada =
        process.env.ENABLE_REPLAY_PRIVADO === "true"
          ? duracao
          : progressoAnterior?.duracaoSegundos ?? duracao;

    const percentualAssistido = calcularPercentualReplay(
        progressoAnterior?.trechosAssistidos,
        duracaoRegistrada
      );
      if (solicitouConclusao && percentualAssistido < 90) {
        return res.status(409).json({
          code: "VIDEO_PERCENTUAL_INSUFICIENTE",
          message: "Assista pelo menos 90% do replay para concluir.",
          percentualAssistido,
          percentualNecessario: 90,
        });
      }
      // A conclusão e a posição de reprodução
      // são informações independentes.
      const concluido =
        solicitouConclusao &&
        !reiniciar &&
        percentualAssistido >= 90;

      const agora = new Date();

      const posicaoFinal =
        reiniciar
          ? 0
          : (
              duracaoRegistrada !== null
                ? Math.min(
                    posicao,
                    duracaoRegistrada,
                  )
                : posicao
            );

      if (!progressoAnterior) {
        try {
          const progresso = await prisma.aulaAoVivoProgressoVideo.create({
            data: {
              ...chave,
              posicaoSegundos: posicaoFinal,
              duracaoSegundos: duracao,
              capturadoEm,
              concluido,
              concluidoEm: concluido ? agora : null,
              trechosAssistidos: [],
            },
          });
          return res.json({ ok: true, progresso, percentualAssistido });
        } catch (error: any) {
          if (error?.code === "P2002") continue;
          throw error;
        }
      }

      if (capturadoEm.getTime() <= progressoAnterior.capturadoEm.getTime()) {
        return res.json({ ok: true, progresso: progressoAnterior, percentualAssistido, ignorado: true });
      }

      const update = await prisma.aulaAoVivoProgressoVideo.updateMany({
        where: {
          id: progressoAnterior.id,
          versao: progressoAnterior.versao,
          capturadoEm: { lt: capturadoEm },
        },
        data: {
          posicaoSegundos: posicaoFinal,
          capturadoEm,
          ...(
            duracao !== null &&
            (
              process.env.ENABLE_REPLAY_PRIVADO === "true" ||
              duracaoRegistrada === null
            )
              ? {
                  duracaoSegundos: duracao,
                }
              : {}
          ),

          ...(concluido
            ? {
                concluido: true,
                concluidoEm:
                  progressoAnterior.concluidoEm ?? agora,
              }
            : {}),
          versao: { increment: 1 },
        },
      });
      if (update.count !== 1) continue;
      const progresso = await prisma.aulaAoVivoProgressoVideo.findUnique({
        where: { aulaAoVivoId_usuarioId: chave },
      });
      return res.json({ ok: true, progresso, percentualAssistido });
    }
    return res.status(409).json({ code: "REPLAY_GRAVACOES_CONCORRENTES", message: "Tente novamente." });
  } catch (error) {
    const status =
      Number(
        (error as { statusCode?: number })
          ?.statusCode
      );

    if (
      Number.isInteger(status) &&
      status >= 400 &&
      status < 500
    ) {
      return res.status(status).json({
        message:
          error instanceof Error
            ? error.message
            : "Não foi possível registrar o progresso.",
      });
    }

    console.error("salvarProgressoVideoAula:", error);
    return res.status(500).json({ message: "Não foi possível salvar o progresso do vídeo." });
  }
}

export async function getAulaEventoPublica(req: Request, res: Response) {
  res.setHeader(
    "Cache-Control",
    "private, no-store"
  );

  res.vary("Authorization");

  try {
    const aulaId = String(req.params.aulaId || "").trim();
    const userId = getUserIdFromOptionalToken(req);

    const aula = await buscarAulaCompleta(aulaId);

    if (!aula) {
      return res.status(404).json({
        message: "Evento ao vivo não encontrado.",
      });
    }

    const item = await montarEventoResponse({ aula, userId });

    if (
      aula.arquivadoEm &&
      (
        aula.status !== "FINALIZADA" ||
        !item.acesso.temAcesso
      )
    ) {
      return res.status(404).json({
        code: "LIVE_ARQUIVADA",
        message: "Este evento não está mais disponível.",
      });
    }

    return res.json({
      item,
      acesso: item.acesso,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao carregar evento ao vivo.");
  }
}

export async function obterPlaybackLivePrivado(
  req: Request,
  res: Response,
) {
  res.setHeader(
    "Cache-Control",
    "private, no-store",
  );

  res.vary("Authorization");

  try {
    const aulaId =
      String(
        req.params.aulaId ?? ""
      ).trim();

    const usuarioId =
      getUserIdFromOptionalToken(req);

    if (!usuarioId) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",

        message:
          "Faça login para assistir à transmissão.",
      });
    }

    if (
      process.env.ENABLE_IVS_PLAYBACK_PRIVADO
        !== "true"
    ) {
      return res.status(503).json({
        code:
          "IVS_PLAYBACK_PRIVADO_DESABILITADO",

        message:
          "O novo serviço de reprodução ainda não está habilitado.",
      });
    }

    if (
      process.env.ENABLE_LIVE_PLAYBACK_SCHEDULER !==
        "true" ||

      process.env.ENABLE_IVS_PLAYBACK_REVOGACAO_REAL !==
        "true"
    ) {
      return res.status(503).json({
        code:
          "LIVE_PLAYBACK_PROTECAO_INCOMPLETA",

        message:
          "A proteção da reprodução ainda não está configurada.",
      });
    }

    const aula =
      await buscarAulaCompleta(aulaId);

    if (!aula) {
      return res.status(404).json({
        code:
          "AULA_NAO_ENCONTRADA",

        message:
          "Aula ao vivo não encontrada.",
      });
    }

    if (
      aula.arquivadoEm ||
      aula.status !== "AO_VIVO"
    ) {
      return res.status(409).json({
        code:
          "LIVE_INDISPONIVEL",

        message:
          "A transmissão não está disponível.",
      });
    }

    const autorizado =
      await verificarAcessoPresencaLive(
        aula.id,
        usuarioId,
      );

    if (!autorizado) {
      return res.status(403).json({
        code:
          "LIVE_ACESSO_NEGADO",

        message:
          "Você não possui acesso a esta transmissão.",
      });
    }

    if (
      !aula.ivsChannelArn ||
      !aula.urlStream
    ) {
      return res.status(409).json({
        code:
          "LIVE_PLAYBACK_INDISPONIVEL",

        message:
          "A transmissão ainda não está configurada.",
      });
    }

    const privateKeyPem =
      String(
        process.env.IVS_PLAYBACK_PRIVATE_KEY_PEM ??
        ""
      );

    const viewerIdSecret =
      String(
        process.env.IVS_PLAYBACK_VIEWER_SECRET ??
        ""
      );

    if (
      !privateKeyPem.trim() ||
      viewerIdSecret.length < 32
    ) {
      return res.status(503).json({
        code:
          "IVS_PLAYBACK_NAO_CONFIGURADO",

        message:
          "O serviço de reprodução protegida não está configurado.",
      });
    }

    await exigirOperacaoIvsRealPermitida();

    const ivs =
      new IvsClient({
        region:
          process.env.AWS_REGION ||
          process.env.AWS_DEFAULT_REGION ||
          "us-east-1",

        maxAttempts: 3,
      });

    const resposta =
      await ivs.send(
        new GetChannelCommand({
          arn: aula.ivsChannelArn,
        }),
      );

    const canal =
      resposta.channel;

    if (
      !canal ||

      canal.arn !==
        aula.ivsChannelArn ||

      canal.playbackUrl !==
        aula.urlStream ||

      canal.authorized !== true
    ) {
      return res.status(409).json({
        code:
          "IVS_CANAL_PRIVADO_NAO_CONFIRMADO",

        message:
          "A reprodução protegida ainda não está disponível para esta transmissão.",
      });
    }

    // Confirmar novamente os dados depois
    // da consulta externa.

    const aulaAtual =
      await prisma.aulaAoVivo.findUnique({
        where: {
          id: aula.id,
        },

        select: {
          status: true,
          arquivadoEm: true,
          ivsChannelArn: true,
          urlStream: true,
        },
      });

    if (
      !aulaAtual ||

      aulaAtual.arquivadoEm ||

      aulaAtual.status !== "AO_VIVO" ||

      aulaAtual.ivsChannelArn !==
        aula.ivsChannelArn ||

      aulaAtual.urlStream !==
        aula.urlStream ||

      !(await verificarAcessoPresencaLive(
        aula.id,
        usuarioId,
      ))
    ) {
      return res.status(403).json({
        code:
          "LIVE_AUTORIZACAO_ALTERADA",

        message:
          "A autorização da transmissão foi alterada.",
      });
    }

    const tokenVersionAutenticada =
      res.locals.tokenVersionAutenticada;

    if (
      !Number.isSafeInteger(
        tokenVersionAutenticada
      )
    ) {
      return res.status(401).json({
        code:
          "LIVE_PLAYBACK_AUTH_INVALIDA",
        message:
          "Sua autenticação não está disponível.",
      });
    }

    const sessaoPlayback =
      await registrarSessaoPlayback({
        aulaId:
          aula.id,
        usuarioId,
        channelArn: aula.ivsChannelArn,
        tokenVersionAutenticada,
        viewerIdSecret,
      }, verificarAcessoPresencaLive);

    const playback =
      criarPlaybackTokenIvs({
        channelArn:
          aula.ivsChannelArn,

        versaoSessao:
          sessaoPlayback.versaoSessao,

        playbackUrl:
          aula.urlStream,

        usuarioId,

        privateKeyPem,

        viewerIdSecret,
      });

    return res.json({
      ok: true,
      aulaId:
        aula.id,
      canalId:
        aula.ivsChannelArn,
      sessaoPlaybackId:
        sessaoPlayback.sessaoId,
      sessaoExpiraEm:
        sessaoPlayback.expiraEm.toISOString(),
      playbackUrl:
        playback.url,
      expiraEm:
        playback.expiraEm,
    });
  } catch (erro) {
    if (
      erro instanceof LiveTransmissaoError
    ) {
      return res.status(
        erro.statusCode
      ).json({
        code: erro.code,
        message: erro.message,
      });
    }

    console.error(
      "[LIVE-PLAYBACK] Falha ao gerar autorização."
    );

    return res.status(503).json({
      code:
        "LIVE_PLAYBACK_INDISPONIVEL",

      message:
        "Não foi possível autorizar a reprodução.",
    });
  }
}

export async function renovarPlaybackLivePrivado(
  req: Request,
  res: Response,
) {
  res.setHeader(
    "Cache-Control",
    "private, no-store",
  );

  res.vary("Authorization");

  try {
    if (
      process.env.ENABLE_IVS_PLAYBACK_PRIVADO
        !== "true"
    ) {
      return res.status(503).json({
        code:
          "IVS_PLAYBACK_PRIVADO_DESABILITADO",
      });
    }

    const aulaId =
      String(
        req.params.aulaId ?? ""
      ).trim();

    const sessaoId =
      String(
        req.body?.sessaoId ?? ""
      ).trim();

    const usuarioId =
      getUserIdFromOptionalToken(req);

    const tokenVersionAutenticada =
      res.locals.tokenVersionAutenticada;

    const uuidValido =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (
      !uuidValido.test(aulaId) ||

      !uuidValido.test(sessaoId)
    ) {
      return res.status(400).json({
        code:
          "LIVE_PLAYBACK_PARAMETROS_INVALIDOS",
      });
    }

    if (
      !usuarioId ||

      !Number.isSafeInteger(
        tokenVersionAutenticada
      )
    ) {
      return res.status(401).json({
        code:
          "LIVE_PLAYBACK_AUTH_INVALIDA",
      });
    }

    const autorizado =
      await verificarAcessoPresencaLive(
        aulaId,
        usuarioId,
      );

    if (!autorizado) {
      await solicitarRevogacaoPlayback({
        aulaId,
        usuarioId,
        sessaoId,

        motivo:
          "ESPECTADOR_PERDEU_ACESSO",
      });

      return res.status(403).json({
        code:
          "LIVE_ACESSO_NEGADO",

        message:
          "Você não possui mais acesso à transmissão.",
      });
    }

    const sessao =
      await renovarSessaoPlayback({
        aulaId,
        sessaoId,
        usuarioId,
        tokenVersionAutenticada,
      }, verificarAcessoPresencaLive);

    return res.json({
      ok: true,

      sessaoPlaybackId:
        sessao.sessaoId,

      sessaoExpiraEm:
        sessao.expiraEm.toISOString(),
    });

  } catch (erro) {
    if (
      erro instanceof LiveTransmissaoError
    ) {
      return res.status(
        erro.statusCode
      ).json({
        code: erro.code,
        message: erro.message,
      });
    }

    return res.status(503).json({
      code:
        "LIVE_PLAYBACK_RENOVACAO_INDISPONIVEL",

      message:
        "Não foi possível confirmar sua autorização.",
    });
  }
}

export async function listarMinhasAulasLearning(
  req: Request,
  res: Response
) {
  res.setHeader(
    "Cache-Control",
    "private, no-store"
  );

  res.vary("Authorization");

  try {
    const usuarioId =
      String(
        (req as any).userId ||
          (req as any).user?.id ||
          (req as any).userCtx?.id ||
          ""
      ).trim();

    if (!usuarioId) {
      return res.status(401).json({
        message:
          "Usuário não autenticado.",
      });
    }

    const agora =
      new Date();

    const [
      acessos,
      presencas,
      assinaturas,
    ] = await Promise.all([
      prisma.aulaAoVivoAcesso
        .findMany({
          where: {
            usuarioId,

            status:
              "ATIVO",

            OR: [
              {
                expiraEm:
                  null,
              },
              {
                expiraEm: {
                  gt:
                    agora,
                },
              },
            ],
          },

          select: {
            aulaAoVivoId:
              true,

            origem:
              true,
          },
        }),

      prisma.aulaAoVivoPresenca
        .findMany({
          where: {
            usuarioId,
          },

          select: {
            aulaAoVivoId:
              true,

            entrouAoVivo:
              true,
          },
        }),

      prisma.metodologiaAssinante
        .findMany({
          where: {
            usuarioId,

            status: {
              in: [
                MetodologiaAssinaturaStatus.ATIVA,
                MetodologiaAssinaturaStatus.CONCLUIDA,
              ],
            },
          },

          select: {
            metodologiaId:
              true,

            metodologiaAvulsaId:
              true,

            status:
              true,

            expiraEm:
              true,
          },
        }),
    ]);

    const aulaIds =
      new Set<string>();

    const origemPorAula =
      new Map<
        string,
        string
      >();

    for (
      const acesso of acessos
    ) {
      if (
        !acesso.aulaAoVivoId
      ) {
        continue;
      }

      aulaIds.add(
        acesso.aulaAoVivoId
      );

      const origem =
        String(
          acesso.origem ||
            ""
        ).toUpperCase();

      if (
        origem.includes(
          "GRATUIT"
        )
      ) {
        origemPorAula.set(
          acesso.aulaAoVivoId,
          "GRATUITO"
        );
      } else {
        origemPorAula.set(
          acesso.aulaAoVivoId,
          "COMPRA"
        );
      }
    }

    for (
      const presenca of presencas
    ) {
      if (
        !presenca.aulaAoVivoId
      ) {
        continue;
      }

      aulaIds.add(
        presenca.aulaAoVivoId
      );

      if (
        !origemPorAula.has(
          presenca.aulaAoVivoId
        )
      ) {
        origemPorAula.set(
          presenca.aulaAoVivoId,
          "PRESENCA"
        );
      }
    }

    const metodologiaIds =
      new Set<string>();

    const metodologiaAvulsaIds =
      new Set<string>();

    for (
      const assinatura of
      assinaturas
    ) {
      const expirada =
        assinatura.expiraEm &&
        assinatura.expiraEm <= agora;

      if (expirada) {
        continue;
      }

      if (
        assinatura.metodologiaId
      ) {
        metodologiaIds.add(
          assinatura.metodologiaId
        );
      }

      if (
        assinatura
          .metodologiaAvulsaId
      ) {
        metodologiaAvulsaIds.add(
          assinatura
            .metodologiaAvulsaId
        );
      }
    }

    const criterios: any[] =
      [];

    if (
      aulaIds.size > 0
    ) {
      criterios.push({
        id: {
          in:
            Array.from(
              aulaIds
            ),
        },
      });
    }

    if (
      metodologiaIds.size >
      0
    ) {
      criterios.push({
        metodologiaId: {
          in:
            Array.from(
              metodologiaIds
            ),
        },
      });
    }

    if (
      metodologiaAvulsaIds
        .size > 0
    ) {
      criterios.push({
        metodologiaAvulsaId: {
          in:
            Array.from(
              metodologiaAvulsaIds
            ),
        },
      });
    }

    if (
      criterios.length ===
      0
    ) {
      return res.json({
        items: [],
      });
    }

    const aulas =
      await prisma.aulaAoVivo
        .findMany({
          where: {
            status: {
              not:
                "CANCELADA",
            },

            OR:
              criterios,
          },

          orderBy: {
            dataInicio:
              "desc",
          },

          select: {
            id:
              true,
            arquivadoEm: true,
            titulo:
              true,

            descricao:
              true,

            status:
              true,

            dataInicio:
              true,

            dataFim:
              true,

            iniciouEm:
              true,

            finalizouEm:
              true,

            replayDisponivel:
              true,

            precoAcesso:
              true,

            acessoPago:
              true,

            thumbUrl:
              true,

            duracaoMin:
              true,

            metodologiaId:
              true,

            metodologiaAvulsaId:
              true,

            criadorUsuarioId:
              true,

            criadorUsuario: {
              select: {
                id:
                  true,

                nome:
                  true,

                nomeDeUsuario:
                  true,

                foto:
                  true,
              },
            },

            metodologia: {
              select: {
                titulo:
                  true,

                capaUrl:
                  true,
              },
            },

            metodologiaAvulsa: {
              select: {
                titulo:
                  true,

                capaUrl:
                  true,
              },
            },
          },
        });

    const SETE_DIAS_MS =
      7 *
      24 *
      60 *
      60 *
      1000;

    const items =
      aulas.map((aula) => {
        const finalizacaoRaw =
          aula.finalizouEm ||
          aula.dataFim ||
          null;

        const finalizacao =
          finalizacaoRaw
            ? new Date(
                finalizacaoRaw
              )
            : null;

        const replayExpiraEm =
          finalizacao &&
          !Number.isNaN(
            finalizacao.getTime()
          )
            ? new Date(
                finalizacao.getTime() +
                  SETE_DIAS_MS
              )
            : null;

        const replayExpirado =
          aula.status ===
            "FINALIZADA" &&
          !!replayExpiraEm &&
          replayExpiraEm <=
            agora;

        const acessoDireto =
          aulaIds.has(
            aula.id
          );

        const possuiAcessoAdquirido =
          acessos.some(
            acesso =>
              acesso.aulaAoVivoId === aula.id
          ) ||

          Boolean(
            aula.metodologiaId &&
            metodologiaIds.has(aula.metodologiaId)
          ) ||

          Boolean(
            aula.metodologiaAvulsaId &&
            metodologiaAvulsaIds.has(
              aula.metodologiaAvulsaId
            )
          );

        const replayAutorizado =
          aula.status === "FINALIZADA" &&
          aula.replayDisponivel === true &&
          !replayExpirado &&
          (
            !aula.arquivadoEm ||
            possuiAcessoAdquirido
          );

        let origemAcesso =
          origemPorAula.get(
            aula.id
          ) || "";

        if (
          !origemAcesso &&
          (
            (
              aula.metodologiaId &&
              metodologiaIds.has(
                aula.metodologiaId
              )
            ) ||
            (
              aula
                .metodologiaAvulsaId &&
              metodologiaAvulsaIds.has(
                aula
                  .metodologiaAvulsaId
              )
            )
          )
        ) {
          origemAcesso =
            "ASSINATURA";
        }

        if (
          !origemAcesso &&
          acessoDireto
        ) {
          origemAcesso =
            "ACESSO";
        }

        return {
          id:
            aula.id,

          titulo:
            aula.titulo,

          descricao:
            aula.descricao,

          status:
            aula.status,

          dataInicio:
            aula.dataInicio,

          iniciouEm:
            aula.iniciouEm,

          finalizouEm:
            aula.finalizouEm ||
            aula.dataFim,

          duracaoMin:
            aula.duracaoMin,

          thumbUrl:
            aula.thumbUrl ||
            aula.metodologiaAvulsa
              ?.capaUrl ||
            aula.metodologia
              ?.capaUrl ||
            null,

          replayDisponivel: replayAutorizado,

          arquivada: Boolean(aula.arquivadoEm),

          replayExpiraEm:
            replayExpiraEm
              ?.toISOString() ??
            null,

          replayExpirado,

          segundosRestantes:
            replayExpiraEm
              ? Math.max(
                  0,
                  Math.floor(
                    (
                      replayExpiraEm.getTime() -
                      agora.getTime()
                    ) /
                      1000
                  )
                )
              : null,

          precoAcesso:
            Number(
              aula.precoAcesso ??
                0
            ),

          acessoPago:
            aula.acessoPago ===
              true ||
            Number(
              aula.precoAcesso ??
                0
            ) > 0,

          origemAcesso:
            origemAcesso ||
            "ACESSO",

          criadorUsuario:
            aula.criadorUsuario,

          metodologiaId:
            aula.metodologiaId,

          metodologiaAvulsaId:
            aula
              .metodologiaAvulsaId,

          metodologiaTitulo:
            aula.metodologiaAvulsa
              ?.titulo ||
            aula.metodologia
              ?.titulo ||
            null,
        };
      });

    return res.json({
      items,
    });
  } catch (error: any) {
    console.error(
      "Erro ao listar aulas do Learning:",
      error
    );

    return res.status(500).json({
      message:
        error?.message ||
        "Erro ao carregar suas aulas ao vivo.",
    });
  }
}

export async function inscreverAulaEvento(req: Request, res: Response) {
  try {
    const aulaId = String(req.params.aulaId || "").trim();
    const aula = await buscarAulaCompleta(aulaId);

    if (!aula) {
      return res.status(404).json({
        message: "Evento ao vivo não encontrado.",
      });
    }

    await validarDisponibilidadeNovaAquisicao(aula);

    const validadeReplay =
      calcularValidadeReplay(
        aula
      );

    if (
      aula.status ===
        "FINALIZADA" &&
      validadeReplay
        .replayExpirado
    ) {
      return res.status(410).json({
        code:
          "REPLAY_EXPIRADO",

        message:
          "Este replay não está mais disponível. O prazo de sete dias terminou.",

        replayExpiraEm:
          validadeReplay
            .replayExpiraEm,
      });
    }

    let userId = getUserIdFromOptionalToken(req);
    let usuario: any = null;
    let criadoAgora = false;

    if (userId) {
      usuario = await prisma.usuario.findUnique({
        where: { id: userId },
        include: {
          learningProfile: { select: { id: true } },
          atleta: { select: { id: true } },
          professor: { select: { id: true } },
          clube: { select: { id: true } },
          escolinha: { select: { id: true } },
          administrador: { select: { id: true } },
          federacao: { select: { id: true } },
          marca: { select: { id: true } },
        },
      });
    }

    if (!usuario) {
      const { nome, email, senha } = req.body || {};

      if (!nome || !email) {
        return res.status(400).json({
          message: "Nome e e-mail são obrigatórios.",
        });
      }

      const result = await criarOuBuscarUsuarioLearning({
        nome: String(nome),
        email: String(email),
        senha: String(senha || ""),
      });

      usuario = result.usuario;
      criadoAgora = result.criadoAgora;
      userId = usuario.id;
    }

    const token =
      assinarToken(usuario);

    const contexto =
      await resolveUserContext(
        usuario.id
      );

    const aulaAtual =
      await prisma.aulaAoVivo.findUnique({
        where: {
          id: aula.id,
        },
      });

    if (!aulaAtual) {
      return res.status(404).json({
        message: "Live não encontrada.",
      });
    }

    await validarDisponibilidadeNovaAquisicao(aulaAtual);

    await enviarEmailEventoSeSolicitado({
        receberEmail: req.body?.receberEmail,
        usuario,
        aula,
    });

    return res.status(201).json({
      ok: true,
      message: "Inscrição iniciada.",
      criadoAgora,
      token,
      usuario: {
        id:
          usuario.id,

        nome:
          usuario.nome,

        email:
          usuario.email,

        tipo:
          contexto.tipo,

        nomeDeUsuario:
          usuario.nomeDeUsuario,

        tipoUsuarioId:
          contexto.tipoUsuarioId,

        activeContext:
          contexto.activeContext,
      },
      acesso: {
        aulaId: aula.id,
        metodologiaId: aula.metodologiaId,
        metodologiaAvulsaId: aula.metodologiaAvulsaId,
        status: "PENDENTE_PAGAMENTO",
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao inscrever no evento.");
  }
}

export async function comprarAulaEvento(req: Request, res: Response) {
  try {
    const aulaId = String(req.params.aulaId || "").trim();
    const userId = getUserIdFromOptionalToken(req);

    if (!userId) {
      return res.status(401).json({
        message: "Faça login ou crie sua conta para continuar.",
      });
    }

    const aula = await buscarAulaCompleta(aulaId);

    if (!aula) {
      return res.status(404).json({
        message: "Evento ao vivo não encontrado.",
      });
    }

    await validarDisponibilidadeNovaAquisicao(aula);
    const validadeReplay =
      calcularValidadeReplay(
        aula
      );

    if (
      aula.status ===
        "FINALIZADA" &&
      validadeReplay
        .replayExpirado
    ) {
      return res.status(410).json({
        code:
          "REPLAY_EXPIRADO",

        message:
          "Este replay expirou e não pode mais ser comprado.",

        replayExpiraEm:
          validadeReplay
            .replayExpiraEm,
      });
    }

    const evento = await montarEventoResponse({ aula, userId });

    if (evento.acesso?.temAcesso) {
      return res.json({
        ok: true,
        message: "Acesso já liberado.",
        acesso: evento.acesso,
      });
    }

    const produtoTipo = evento.acesso?.produtoTipo;
    const planoId = evento.acesso?.planoId;
    const preco = Number(evento.acesso?.preco || 0);

    if (produtoTipo === "METODOLOGIA" || produtoTipo === "METODOLOGIA_AVULSA") {
      return res.status(402).json({
        ok: false,
        message:
          produtoTipo === "METODOLOGIA"
            ? "Para assistir esta aula, você precisa adquirir a metodologia."
            : "Para assistir esta aula, você precisa adquirir a metodologia avulsa.",
        acesso: evento.acesso,
        redirectTo: `/pagamentos?planoId=${encodeURIComponent(
          String(planoId || "")
        )}`,
      });
    }

    if (produtoTipo === "AULA_AO_VIVO" && preco > 0) {
      return res.status(402).json({
        ok: false,
        message: "Para assistir este evento, você precisa pagar o acesso.",
        acesso: evento.acesso,
        redirectTo: `/pagamentos?planoId=${encodeURIComponent(
          String(planoId || "")
        )}`,
      });
    }

    const acessoLiberado =
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "Evento"
          WHERE "aulaAoVivoId" = ${aula.id}
          FOR UPDATE
        `;

        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${aula.id}
          FOR UPDATE
        `;

        const aulaAtual =
          await tx.aulaAoVivo.findUnique({
            where: {
              id: aula.id,
            },
          });

        if (!aulaAtual) {
          throw criarErroHttp(
            "Live não encontrada.",
            404
          );
        }

        await validarDisponibilidadeNovaAquisicao(
          aulaAtual, tx
        );

        const precoAtual =
          Number(aulaAtual.precoAcesso ?? 0);

        if (
          aulaAtual.metodologiaId ||
          aulaAtual.metodologiaAvulsaId ||
          aulaAtual.estruturaId ||
          aulaAtual.estruturaAvulsaId ||
          aulaAtual.itemId ||
          aulaAtual.itemAvulsaId ||
          aulaAtual.acessoPago ||
          !Number.isFinite(precoAtual) ||
          precoAtual !== 0
        ) {
          throw criarErroHttp(
            "Esta live não permite aquisição gratuita direta.",
            409
          );
        }

        const acessoExistente =
          await tx.aulaAoVivoAcesso.findUnique({
            where: {
              aulaAoVivoId_usuarioId: {
                aulaAoVivoId: aulaAtual.id,
                usuarioId: userId,
              },
            },
          });

        if (acessoExistente) {
          if (
            acessoExistente.status === "ATIVO" &&
            (
              !acessoExistente.expiraEm ||
              acessoExistente.expiraEm > new Date()
            )
          ) {
            return acessoExistente;
          }

          const podeReativarInscricaoGratuita =
            acessoExistente.status ===
              "CANCELADO_INSCRICAO" &&

            acessoExistente.origem ===
              "GRATUITO" &&

            Number(
              acessoExistente.valorPago ?? 0
            ) === 0;

          if (!podeReativarInscricaoGratuita) {
            throw criarErroHttp(
              "Já existe um acesso anterior que precisa ser regularizado.",
              409
            );
          }
        }

        const eventoVinculado =
          await tx.evento.findUnique({
            where: {
              aulaAoVivoId: aulaAtual.id,
            },
            select: {
              id: true,
              status: true,
              arquivadoEm: true,
              vagas: true,
              linkInscricao: true,
              dataEvento: true,
              inscricaoInicio: true,
              inscricaoFim: true,
              valorInscricao: true,
            },
          });

        const vagas = eventoVinculado
          ? eventoVinculado.vagas
          : aulaAtual.vagas;

        const linkInscricao = eventoVinculado
          ? eventoVinculado.linkInscricao
          : aulaAtual.linkInscricao;

        const agora = new Date();

        if (
          eventoVinculado &&
          (
            eventoVinculado.arquivadoEm ||
            eventoVinculado.status !== "ABERTO" ||
            eventoVinculado.dataEvento <= agora ||
            Number(eventoVinculado.valorInscricao ?? 0) !== 0
          )
        ) {
          throw criarErroHttp(
            "Este evento não permite novas inscrições gratuitas.",
            409
          );
        }

        if (linkInscricao) {
          throw criarErroHttp(
            "A inscrição desta live deve ser realizada pelo site externo informado pelo organizador.",
            409
          );
        }

        const inscricaoInicio = eventoVinculado
          ? eventoVinculado.inscricaoInicio
          : aulaAtual.inscricaoInicio;

        const inscricaoFim = eventoVinculado
          ? eventoVinculado.inscricaoFim
          : aulaAtual.inscricaoFim;

        const exigeInscricao =
          vagas !== null ||
          Boolean(inscricaoInicio) ||
          Boolean(inscricaoFim);

        if (exigeInscricao) {
          if (
            aulaAtual.status !== "AGENDADA" ||
            aulaAtual.dataInicio <= agora ||
            (
              eventoVinculado &&
              eventoVinculado.status !== "ABERTO"
            )
          ) {
            throw criarErroHttp(
              "As inscrições desta live foram encerradas.",
              409
            );
          }

          if (
            inscricaoInicio &&
            inscricaoInicio > agora
          ) {
            throw criarErroHttp(
              "As inscrições ainda não começaram.",
              409
            );
          }

          if (
            inscricaoFim &&
            inscricaoFim <= agora
          ) {
            throw criarErroHttp(
              "As inscrições já foram encerradas.",
              409
            );
          }
        }

        const usuariosInscritos =
          await listarUsuariosComVagaLive(
            tx,
            aulaAtual.id,
            eventoVinculado?.id
          );

        if (
          vagas !== null &&
          usuariosInscritos.size >= vagas &&
          !usuariosInscritos.has(userId)
        ) {
          throw Object.assign(
            criarErroHttp(
              "As vagas desta live estão esgotadas.",
              409
            ),
            {
              code: "EVENT_FULL",
            }
          );
        }

        if (acessoExistente) {
          const reativado =
            await tx.aulaAoVivoAcesso.updateMany({
              where: {
                id: acessoExistente.id,

                usuarioId: userId,

                aulaAoVivoId: aulaAtual.id,

                status: "CANCELADO_INSCRICAO",

                origem: "GRATUITO",

                valorPago: 0,
              },

              data: {
                status: "ATIVO",

                pagoEm: new Date(),

                expiraEm: null,
              },
            });

          if (reativado.count !== 1) {
            throw criarErroHttp(
              "O estado da inscrição foi alterado. Atualize a página.",
              409
            );
          }

          return tx.aulaAoVivoAcesso.findUniqueOrThrow({
            where: {
              id: acessoExistente.id,
            },
          });
        }

        return tx.aulaAoVivoAcesso.create({
          data: {
            aulaAoVivoId: aulaAtual.id,
            usuarioId: userId,
            status: "ATIVO",
            origem: "GRATUITO",
            valorPago: 0,
            pagoEm: new Date(),
            expiraEm: null,
          },
        });
      });

    return res.json({
      ok: true,
      message: "Acesso gratuito liberado.",
      acessoLiberado,
      acesso: {
        ...evento.acesso,
        temAcesso: true,
        precisaInscricao: false,
        precisaLogin: false,
        precisaPagamento: false,
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao liberar acesso.");
  }
}

export async function getSalaCopaPublica(req: Request, res: Response) {
  res.setHeader(
    "Cache-Control",
    "private, no-store"
  );

  res.vary("Authorization");

  try {
    const aulaId = String(req.query.aulaId || "").trim();
    const userId = getUserIdFromOptionalToken(req);

    if (!aulaId) {
      return res.json({
        ok: true,
        evento: {
          slug: "sala-copa",
          titulo: "Sala Copa",
          descricao:
            "Encontros ao vivo para quem quer aprender, debater e evoluir no esporte.",
          dataInicio: null,
          dataFim: null,
          status: "AGENDADA",
          thumbUrl: null,
          aulaId: null,
          metodologiaId: null,
          metodologiaAvulsaId: null,
          origem: "AVULSA",
          preco: 49.9,
          criadorUsuario: null,
          acesso: {
            temAcesso: false,
            motivo: "SEM_AULA_VINCULADA",
          },
        },
      });
    }

    const aula = await buscarAulaCompleta(aulaId);

    if (!aula) {
      return res.status(404).json({
        message: "Aula da Sala Copa não encontrada.",
      });
    }

    const evento = await montarEventoResponse({ aula, userId });
    if (
      aula.arquivadoEm &&
      (
        aula.status !== "FINALIZADA" ||
        !evento.acesso.temAcesso
      )
    ) {
      return res.status(404).json({
        code: "LIVE_ARQUIVADA",
        message: "Este evento não está mais disponível.",
      });
    }

    const metodologia = aula.metodologiaAvulsa || aula.metodologia || null;

    return res.json({
        ok: true,
        evento: {
            slug: "sala-copa",
            id: aula.id,
            aulaId: aula.id,
            titulo: aula.titulo || metodologia?.titulo || "Sala Copa",
            descricao:
            aula.descricao ||
            metodologia?.descricao ||
            "Encontros ao vivo para quem quer aprender, debater e evoluir no esporte.",
            dataInicio: aula.dataInicio || null,
            dataFim: aula.dataFim || null,
            inscricaoInicio: evento.inscricaoInicio ?? null,
            inscricaoFim: evento.inscricaoFim ?? null,
            vagas: evento.vagas,
            linkInscricao: evento.linkInscricao,
            exigeInscricao: evento.exigeInscricao,
            vagasDisponiveis: evento.vagasDisponiveis,
            inscricoesAbertas: evento.inscricoesAbertas,
            status: aula.status || "AGENDADA",
            thumbUrl: aula.thumbUrl || metodologia?.capaUrl || null,
            urlStream: null,
            videoGravadoUrl: null,
            replayDisponivel: evento.replayDisponivel === true,
            chatAtivo: aula.chatAtivo ?? true,
            gravacaoAtiva: aula.gravacaoAtiva ?? true,
            metodologiaId: aula.metodologiaId || null,
            metodologiaAvulsaId: aula.metodologiaAvulsaId || null,
            origem: aula.metodologiaAvulsaId ? "AVULSA" : "LEARNING",
            metodologiaTitulo: metodologia?.titulo || null,
            metodologiaDescricao: metodologia?.descricao || null,
            metodologiaCapaUrl: metodologia?.capaUrl || null,
            preco: Number(evento?.acesso?.preco ?? 0),
            criadorUsuario:
              evento.criadorUsuario ||
              null,
            temConvidado: evento.temConvidado,
            pessoaDestaqueLabel: evento.pessoaDestaqueLabel,
            pessoaDestaqueNome: evento.pessoaDestaqueNome,
            pessoaDestaqueDescricao: evento.pessoaDestaqueDescricao,

            convidados: evento.convidados || [],
            convidadoUsuario: evento.convidadoUsuario || null,
            convidadoNome: evento.convidadoNome || null,
            convidadoDescricao: evento.convidadoDescricao || null,

            isOwner: evento.isOwner,
            acesso: evento.acesso,
        },
        });
  } catch (e: any) {
    return sendError(res, e, "Erro ao carregar evento Sala Copa.");
  }
}

export async function inscreverSalaCopa(req: Request, res: Response) {
  try {
    const aulaId = String(req.body?.aulaId || "").trim();

    if (aulaId) {
      req.params.aulaId = aulaId;
      return inscreverAulaEvento(req, res);
    }

    let userId = getUserIdFromOptionalToken(req);
    let usuario: any = null;
    let criadoAgora = false;

    if (userId) {
      usuario = await prisma.usuario.findUnique({
        where: { id: userId },
        include: {
          learningProfile: { select: { id: true } },
          atleta: { select: { id: true } },
          professor: { select: { id: true } },
          clube: { select: { id: true } },
          escolinha: { select: { id: true } },
          administrador: { select: { id: true } },
          federacao: { select: { id: true } },
          marca: { select: { id: true } },
        },
      });
    }

    if (!usuario) {
      const { nome, email, senha } = req.body || {};

      if (!nome || !email) {
        return res.status(400).json({
          message: "Nome e e-mail são obrigatórios.",
        });
      }

      const result = await criarOuBuscarUsuarioLearning({
        nome: String(nome),
        email: String(email),
        senha: String(senha || ""),
      });

      usuario = result.usuario;
      criadoAgora = result.criadoAgora;
      userId = usuario.id;
    }

    const token =
      assinarToken(usuario);

    const contexto =
      await resolveUserContext(
        usuario.id
      );

    return res.status(201).json({
      ok: true,
      message: "Inscrição iniciada.",
      criadoAgora,
      token,
      usuario: {
        id:
          usuario.id,

        nome:
          usuario.nome,

        email:
          usuario.email,

        tipo:
          contexto.tipo,

        nomeDeUsuario:
          usuario.nomeDeUsuario,

        tipoUsuarioId:
          contexto.tipoUsuarioId,

        activeContext:
          contexto.activeContext,
      },
      acesso: {
        aulaId: null,
        metodologiaId: req.body?.metodologiaId || null,
        metodologiaAvulsaId: req.body?.metodologiaAvulsaId || null,
        status: "PENDENTE_PAGAMENTO",
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao inscrever no evento.");
  }
}

export async function comprarSalaCopa(req: Request, res: Response) {
  try {
    const aulaId = String(req.body?.aulaId || "").trim();

    if (aulaId) {
      req.params.aulaId = aulaId;
      return comprarAulaEvento(req, res);
    }

    const userId = getUserIdFromOptionalToken(req);

    if (!userId) {
      return res.status(401).json({
        message: "Faça login ou crie sua conta para comprar o acesso.",
      });
    }

    const metodologiaId = String(req.body?.metodologiaId || "").trim();
    const metodologiaAvulsaId = String(req.body?.metodologiaAvulsaId || "").trim();

    if (!metodologiaId && !metodologiaAvulsaId) {
      return res.status(400).json({
        message: "Informe a aulaId, metodologiaId ou metodologiaAvulsaId.",
      });
    }

    if (metodologiaId) {
      const planoId =
        `METODOLOGIA:${metodologiaId}`;

      return res.status(402).json({
        ok: false,

        message:
          "Para acessar este conteúdo, assine o plano Learning.",

        redirectTo:
          `/pagamentos?planoId=${encodeURIComponent(
            planoId
          )}`,
      });
    }

    const produto =
      await prisma
        .metodologiaAvulsa
        .findUnique({
          where: {
            id:
              metodologiaAvulsaId,
          },

          select: {
            id: true,
            precoAssinaturaMensal:
              true,
          },
        });

    if (!produto) {
      return res.status(404).json({
        message:
          "Metodologia não encontrada.",
      });
    }

    const preco =
      Number(
        produto
          .precoAssinaturaMensal ??
          0
      );

    const planoId =
      `METODOLOGIA_AVULSA:${metodologiaAvulsaId}`;

    if (preco > 0) {
      return res.status(402).json({
        ok: false,
        message:
          "Para acessar este conteúdo, conclua o pagamento.",
        preco,
        redirectTo:
          `/pagamentos?planoId=${encodeURIComponent(
            planoId
          )}`,
      });
    }

    const acessoLiberado =
      await criarAcessoMetodologia({
        usuarioId: userId,
        metodologiaId:
          metodologiaId ||
          null,
        metodologiaAvulsaId:
          metodologiaAvulsaId ||
          null,
      });

    return res.json({
      ok: true,
      message:
        "Acesso gratuito liberado.",
      acessoLiberado,
      acesso: {
        aulaId: null,
        metodologiaId:
          metodologiaId ||
          null,
        metodologiaAvulsaId:
          metodologiaAvulsaId ||
          null,
        status:
          "CONFIRMADO",
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao liberar acesso.");
  }
}

async function buscarAcessoAulaAvulsa(
  params: {
    usuarioId: string;
    aulaAoVivoId: string;
  },
  db: DbPlayback = prisma,
) {
  if (!params.usuarioId || !params.aulaAoVivoId) {
    return null;
  }

  return db.aulaAoVivoAcesso.findFirst({
    where: {
      usuarioId: params.usuarioId,
      aulaAoVivoId: params.aulaAoVivoId,
      status: "ATIVO",

      OR: [
        {
          expiraEm: null,
        },
        {
          expiraEm: {
            gt: new Date(),
          },
        },
      ],
    },
  });
}