import type { Request, Response } from "express";
import {
  IvsClient,
  CreateChannelCommand,
  CreateStreamKeyCommand,
  GetRecordingConfigurationCommand,
} from "@aws-sdk/client-ivs";
import {
  S3Client,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { prisma } from "../lib/prisma.js";
import { criarNotificacaoEEnviarPush } from "./notificacoesController.js";
import { NotificacaoTipo, type Prisma } from "@prisma/client";
import {
  getActiveContext,
  type ActiveContext,
} from "../services/activeContext.js";
import {
  canPermission,
} from "../services/permissions.js";
import {
  verificarAcessoPresencaLive,
} from "./learningEventosController.js";
import {
  arquivarEventoOuLive,
  EventoArquivamentoError,
} from "../services/eventoArquivamentoService.js";
import { getIO } from "../socket.js";
import {
  normalizarConvidadosEvento,
  validarUsuariosConvidados,
} from "../services/liveConvidadosService.js";
import {
  LiveInscricaoError,
  normalizarVagasLive,
  normalizarLinkInscricaoLive,
  validarLinkLivePaga,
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
  exigirOperacaoIvsRealPermitida,
} from "../services/ivsAmbienteService.js";
import {
  solicitarRevogacaoTransmissaoTx,
  reservarSessaoTransmissao,
  encerrarSessaoTransmissao,
  exigirSessaoAtivaTransmissaoTx,
  LiveTransmissaoError,
} from "../services/liveTransmissaoSessaoService.js";
import {
  provisionarTransmissaoIvs,
} from "../services/liveIvsProvisionamentoService.js";
import {
  criarGatewayProvisionamentoIvsReal,
  exigirConfiguracaoPlaybackPrivado,
  listarHistoricoTransmissoesIvs,
} from "../services/ivsService.js";
import {
  descobrirGravacoesReplay,
  type CanalReplay,
} from "../services/liveReplayDescobertaService.js";
import {
  criarGatewayDescobertaReplayReal,
} from "../services/liveReplayStorageService.js";
import {
  persistirPartesReplay,
} from "../services/liveReplayPartesService.js";
import {
  classificarHistoricoReplay,
  verificarCoberturaTemporalReplay,
  provisionamentoSemEntregaConfirmada,
} from "../services/liveReplayHistoricoService.js";
import {
  registrarNotificacoesAlteracaoTx,
  distribuirNotificacoesAlteracao,
  listarDestinatariosNotificacaoEventoTx,
} from "../services/eventoNotificacaoAlteracaoService.js";
import {
  CreatorMonetizacaoError,
  exigirCreatorParaConteudoPagoTx,
} from "../services/creatorMonetizacaoService.js";

type AuthRequest = Request & {
  user?: {
    id?: string;
    userId?: string;
    usuarioId?: string;
    tipo?: string;
  };
};

function getAuthUserId(req: AuthRequest) {
  return String(
    req.user?.id ||
      req.user?.userId ||
      req.user?.usuarioId ||
      ""
  ).trim();
}

function getContextoAulaData(
  contexto: ActiveContext,
) {
  if (
    contexto.kind ===
    "PERSONAL"
  ) {
    return {
      contextoKind:
        "PERSONAL",

      contextoTipo:
        String(
          contexto.tipoUsuario
        ),

      contextoPerfilId:
        contexto.profileId ??
        contexto.tipoUsuarioId ??
        null,

      contextoOrganizacaoId:
        null,

      contextoLegacyOrganizationId:
        null,
    };
  }

  return {
    contextoKind:
      "ORGANIZATION",

    contextoTipo:
      contexto.organizationType
        ? String(
            contexto.organizationType
          )
        : null,

    contextoPerfilId:
      null,

    contextoOrganizacaoId:
      contexto.organizationId ??
      null,

    contextoLegacyOrganizationId:
      contexto
        .legacyOrganizationId ??
      null,
  };
}

function getContextoAulaWhere(
  contexto: ActiveContext,
): Prisma.AulaAoVivoWhereInput {
  if (
    contexto.kind ===
    "PERSONAL"
  ) {
    return {
      contextoKind:
        "PERSONAL",

      contextoTipo:
        String(
          contexto.tipoUsuario
        ),

      contextoPerfilId:
        contexto.profileId ??
        contexto.tipoUsuarioId ??
        null,
    };
  }

  return {
    contextoKind:
      "ORGANIZATION",

    contextoTipo:
      contexto.organizationType
        ? String(
            contexto.organizationType
          )
        : null,

    contextoOrganizacaoId:
      contexto.organizationId ??
      null,

    contextoLegacyOrganizationId:
      contexto
        .legacyOrganizationId ??
      null,
  };
}

async function getContextoCriacaoAula(
  userId: string,
  db: Prisma.TransactionClient = prisma,
) {
  const podeCriar =
    await canPermission(
      userId,
      "CRIAR_AULA_AO_VIVO",
      db,
    );

  if (!podeCriar) {
    return {
      erro: {
        status: 403,
        code:
          "CRIAR_AULA_AO_VIVO_NEGADO",
        message:
          "Seu perfil ativo não possui permissão para criar aulas ao vivo.",
      },
      contexto: null,
    };
  }

  const contexto =
    await getActiveContext(
      userId,
      db,
    );

  if (!contexto) {
    return {
      erro: {
        status: 403,
        code:
          "ACTIVE_CONTEXT_REQUIRED",
        message:
          "Selecione um perfil ativo para criar a aula ao vivo.",
      },
      contexto: null,
    };
  }

  return {
    erro: null,
    contexto,
  };
}

function getAwsRegion() {
  return process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1";
}

function parseOptionalDate(value: any) {
  if (!value) return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "INVALID_DATE";
  }

  return date;
}

function validarDatasAulaAoVivo(params: {
  dataInicio: Date;
  dataFim?: Date | null;
  inscricaoInicio?: Date | null;
  inscricaoFim?: Date | null;
  inscricaoInicioOriginal?: Date | null;
  inscricaoFimOriginal?: Date | null;
}) {
  const { dataInicio, dataFim, inscricaoInicio, inscricaoFim } = params;

  const agora = new Date();

  const preservarInicio =
    inscricaoInicio != null &&
    params.inscricaoInicioOriginal != null &&
    inscricaoInicio.getTime() ===
      params.inscricaoInicioOriginal.getTime();

  const preservarFim =
    inscricaoFim != null &&
    params.inscricaoFimOriginal != null &&
    inscricaoFim.getTime() ===
      params.inscricaoFimOriginal.getTime();

  const datas = [
    dataInicio,
    dataFim,
    inscricaoInicio,
    inscricaoFim,
  ];

  if (
    datas.some(
      data =>
        data != null &&
        (
          !Number.isFinite(data.getTime()) ||
          data.getFullYear() > 2050
        )
    )
  ) {
    return "Informe datas válidas até o ano de 2050.";
  }

  if (dataFim && dataFim <= dataInicio) {
    return "Data final precisa ser maior que a data de início.";
  }

  if (
    inscricaoInicio &&
    inscricaoInicio <= agora &&
    !preservarInicio
  ) {
    return "Início das inscrições não pode estar no passado.";
  }

  if (
    inscricaoFim &&
    inscricaoFim <= agora &&
    !preservarFim
  ) {
    return "Fim das inscrições não pode estar no passado.";
  }

  if (inscricaoInicio && inscricaoFim && inscricaoFim <= inscricaoInicio) {
    return "Fim das inscrições precisa ser depois do início das inscrições.";
  }

  if (inscricaoFim && dataInicio <= inscricaoFim) {
    return "A data da live precisa ser depois do fim das inscrições.";
  }

  if (inscricaoInicio && !inscricaoFim) {
    return "Informe também o fim das inscrições.";
  }

  if (!inscricaoInicio && inscricaoFim) {
    return "Informe também o início das inscrições.";
  }

  if (!Number.isFinite(dataInicio.getTime())) {
    return "Data de início inválida.";
  }

  if (dataFim && !Number.isFinite(dataFim.getTime())) {
    return "Data final inválida.";
  }

  if (dataInicio <= new Date()) {
    return "A data da aula precisa estar no futuro.";
  }

  return "";
}

function getIvsClient() {
  return new IvsClient({
    region: getAwsRegion(),
  });
}

const s3 = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
});

async function listarTodosObjetosS3(
  bucket: string,
  prefix: string
) {
  const objetos: Array<{
    Key?: string;
    LastModified?: Date;
  }> = [];

  let continuationToken:
    | string
    | undefined;

  do {
    const pagina = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken:
          continuationToken,
      })
    );

    objetos.push(
      ...(pagina.Contents ?? [])
    );

    continuationToken =
      pagina.IsTruncated
        ? pagina.NextContinuationToken
        : undefined;
  } while (continuationToken);

  return objetos;
}

async function getAulaComOwner(
  aulaId: string,
  db: Prisma.TransactionClient = prisma,
) {
  return db.aulaAoVivo.findUnique({
    where: {
      id: aulaId,
      arquivadoEm: null,
    },
    include: {
      convidados: {
        orderBy: { ordem: "asc" },
        include: {
          usuario: {
            select: {
              id: true,
              nome: true,
              foto: true,
              tipo: true,
              nomeDeUsuario: true,
              email: true,
            },
          },
        },
      },
      convidadoUsuario: {
        select: {
          id: true,
          nome: true,
          foto: true,
          tipo: true,
          nomeDeUsuario: true,
          email: true,
        },
      },
      metodologia: {
        select: {
          id: true,
          titulo: true,
          capaUrl: true,
          criadorUsuarioId: true,
        },
      },
      metodologiaAvulsa: {
        select: {
          id: true,
          titulo: true,
          capaUrl: true,
          criadorUsuarioId: true,
        },
      },
      estrutura: {
        select: {
          id: true,
          titulo: true,
        },
      },
      estruturaAvulsa: {
        select: {
          id: true,
          titulo: true,
        },
      },
      item: {
        select: {
          id: true,
          titulo: true,
          tipo: true,
        },
      },
      itemAvulsa: {
        select: {
          id: true,
          titulo: true,
          tipo: true,
        },
      },
    },
  });
}

async function isDonoDaAula(
  aula: any,
  userId: string,
  db: Prisma.TransactionClient = prisma,
) {
  if (!aula || !userId) {
    return false;
  }

  const contexto =
    await getActiveContext(
      userId,
      db,
    );

  if (!contexto) {
    return false;
  }

  const podeGerenciar =
    await canPermission(
      userId,
      "CRIAR_AULA_AO_VIVO",
      db,
    );

  if (!podeGerenciar) {
    return false;
  }

  const aulaTemContexto =
    Boolean(
      aula.contextoKind ||
        aula.contextoTipo ||
        aula.contextoPerfilId ||
        aula.contextoOrganizacaoId ||
        aula.contextoLegacyOrganizationId
    );

  if (!aulaTemContexto) {
    return false;
  }

  if (contexto.kind === "PERSONAL") {
    const perfilId =
      contexto.profileId ??
      contexto.tipoUsuarioId ??
      null;

    if (!perfilId || !aula.contextoPerfilId) {
      return false;
    }

    return (
      aula.criadorUsuarioId === userId &&
      aula.contextoKind === "PERSONAL" &&
      String(aula.contextoTipo || "").toLowerCase() ===
        String(contexto.tipoUsuario || "").toLowerCase() &&
      String(aula.contextoPerfilId) ===
        String(perfilId)
    );
  }

  const mesmoOrganizationId =
    Boolean(
      contexto.organizationId &&
        aula.contextoOrganizacaoId &&
        String(
          aula.contextoOrganizacaoId
        ) ===
          String(
            contexto.organizationId
          )
    );

  const mesmoLegacyId =
    Boolean(
      contexto.legacyOrganizationId &&
        aula.contextoLegacyOrganizationId &&
        String(
          aula.contextoLegacyOrganizationId
        ) ===
          String(
            contexto.legacyOrganizationId
          )
    );

  const mesmoTipo =
    String(
      aula.contextoTipo ||
        ""
    ) ===
    String(
      contexto.organizationType ||
        ""
    );

  return (
    aula.contextoKind === "ORGANIZATION" &&
    mesmoTipo &&
    mesmoOrganizationId &&
    mesmoLegacyId
  );
}

async function exigirAutorizacaoLive(
  tx: Prisma.TransactionClient,
  aulaId: string,
  userId: string,
) {
  const aulaAtual =
    await getAulaComOwner(
      aulaId,
      tx,
    );

  if (
    !aulaAtual ||
    !(await isDonoDaAula(
      aulaAtual,
      userId,
      tx,
    ))
  ) {
    throw new Error(
      "LIVE_AUTORIZACAO_ALTERADA"
    );
  }

  return aulaAtual;
}

function tratarErroAutorizacaoLive(
  error: unknown,
  res: Response,
): boolean {
  if (
    error instanceof Error &&
    error.message === "LIVE_AUTORIZACAO_ALTERADA"
  ) {
    res.status(403).json({
      code: "LIVE_AUTORIZACAO_ALTERADA",
      message:
        "Seu perfil não possui mais autorização para gerenciar esta live.",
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
        "Outra operação alterou este conteúdo. Atualize a página e tente novamente.",
    });

    return true;
  }

  return false;
}

async function getDestinatariosPushAulaAoVivo(
  aula: any
): Promise<string[]> {
  const { usuariosValidos } =
    await listarDestinatariosNotificacaoEventoTx(
      prisma,
      {
        aulaId: aula.id,

        incluirOrganizadores: true,
      }
    );

  return usuariosValidos.map(
    usuario => usuario.id
  );
}

function sanitizeAulaForResponse(
  aula: any,
  isOwner: boolean
) {
  if (!aula) return null;

  return {
    ...aula,

    metodologiaId:
      aula.metodologiaId ||
      aula.metodologia?.id ||
      null,

    metodologiaAvulsaId:
      aula.metodologiaAvulsaId ||
      aula.metodologiaAvulsa?.id ||
      null,

    estruturaId:
      aula.estruturaId ||
      aula.estrutura?.id ||
      null,

    estruturaAvulsaId:
      aula.estruturaAvulsaId ||
      aula.estruturaAvulsa?.id ||
      null,

    itemId:
      aula.itemId ||
      aula.item?.id ||
      null,

    itemAvulsaId:
      aula.itemAvulsaId ||
      aula.itemAvulsa?.id ||
      null,

    streamKey: undefined,

    videoGravadoUrl:
      process.env.ENABLE_REPLAY_PRIVADO ===
        "true"
          ? null
          : aula.videoGravadoUrl ?? null,

    ivsIngestEndpoint: isOwner
      ? aula.ivsIngestEndpoint
      : undefined,

    ivsStreamKeyArn: undefined,

    ivsChannelArn: isOwner
      ? aula.ivsChannelArn
      : undefined,

    ivsRecordingConfigurationArn: isOwner
      ? aula.ivsRecordingConfigurationArn
      : undefined,

    ivsRecordingS3Prefix: isOwner
      ? aula.ivsRecordingS3Prefix
      : undefined,

    ivsRecordingId: isOwner
      ? aula.ivsRecordingId
      : undefined,
  };
}

const LIVE_ONLINE_WINDOW_SECONDS = 30;

async function calcularMetricasPresencaAula(
  aulaId: string,
  status?: string | null
) {
  const desde = new Date(
    Date.now() - LIVE_ONLINE_WINDOW_SECONDS * 1000
  );

  const totalOnline =
    status === "AO_VIVO"
      ? await prisma.aulaAoVivoPresenca.count({
          where: {
            aulaAoVivoId: aulaId,
            entrouAoVivo: true,
            saiuEm: null,
            ultimoPingEm: {
              gte: desde,
            },
          },
        })
      : 0;

  const totalAcessosUnicos =
    await prisma.aulaAoVivoPresenca.count({
      where: {
        aulaAoVivoId: aulaId,
      },
    });

  return {
    totalOnline,
    totalParticipantes: totalAcessosUnicos,
    totalAcessosUnicos,
  };
}

async function registrarPresencaInterna(
  aulaId: string,
  usuarioId: string,
  reproduzindo = false
) {
  const aula = await prisma.aulaAoVivo.findUnique({
    where: { id: aulaId, arquivadoEm: null, },
    select: {
      id: true,
      status: true,
    },
  });

  if (!aula) {
    throw new Error("Aula ao vivo não encontrada.");
  }

  const estaAoVivo = aula.status === "AO_VIVO";
  const estaEmReplay = aula.status === "FINALIZADA";

  let segundosAcumulados = 0;

  if (estaAoVivo || estaEmReplay) {
    segundosAcumulados = await prisma.$transaction(
      async (tx) => {
        const agoraInicial = new Date();

        // Garante que a linha exista antes de bloqueá-la.
        await tx.aulaAoVivoPresenca.upsert({
          where: {
            aulaAoVivoId_usuarioId: {
              aulaAoVivoId: aulaId,
              usuarioId,
            },
          },
          create: {
            aulaAoVivoId: aulaId,
            usuarioId,
            entrouEm: agoraInicial,
            ultimoPingEm: agoraInicial,
            saiuEm: null,
            entrouAoVivo: estaAoVivo,
            segundosAoVivoAcumulados: 0,
            ultimoPingReproduzindo: false,
          },
          update: {},
        });

        // Serializa as atualizações deste usuário/aula.
        const linhas = await tx.$queryRaw<
          Array<{
            ultimoPingEm: Date;
            saiuEm: Date | null;
            ultimoPingReproduzindo: boolean;
            segundosAoVivoAcumulados: number;
          }>
        >`
          SELECT
            "ultimoPingEm",
            "saiuEm",
            "ultimoPingReproduzindo",
            "segundosAoVivoAcumulados"
          FROM "AulaAoVivoPresenca"
          WHERE "aulaAoVivoId" = ${aulaId}
            AND "usuarioId" = ${usuarioId}
          FOR UPDATE
        `;

        const anterior = linhas[0];
        const agora = new Date();

        const intervaloSegundos = anterior
          ? (agora.getTime() -
              new Date(anterior.ultimoPingEm).getTime()) /
            1000
          : 0;

        // Só contabiliza quando dois pings consecutivos
        // indicam reprodução durante uma live.
        const intervaloValido =
          estaAoVivo &&
          reproduzindo &&
          anterior?.ultimoPingReproduzindo === true &&
          anterior?.saiuEm == null &&
          intervaloSegundos > 0 &&
          intervaloSegundos <= 20;

        const incremento = intervaloValido
          ? intervaloSegundos
          : 0;

        const registro = await tx.aulaAoVivoPresenca.update({
          where: {
            aulaAoVivoId_usuarioId: {
              aulaAoVivoId: aulaId,
              usuarioId,
            },
          },
          data: {
            ultimoPingEm: agora,
            saiuEm: null,
            entrouAoVivo: estaAoVivo
              ? true
              : undefined,
            ultimoPingReproduzindo:
              estaAoVivo && reproduzindo,
            ...(incremento > 0
              ? {
                  segundosAoVivoAcumulados: {
                    increment: incremento,
                  },
                }
              : {}),
          },
          select: {
            segundosAoVivoAcumulados: true,
          },
        });

        return registro.segundosAoVivoAcumulados;
      }
    );
  }

  const metricas = await calcularMetricasPresencaAula(
    aulaId,
    aula.status
  );

  await prisma.aulaAoVivo.update({
    where: { id: aulaId },
    data: {
      totalParticipantes: metricas.totalAcessosUnicos,
    },
  });

  return {
    ...metricas,
    segundosAoVivoAcumulados: segundosAcumulados,
    elegivelConclusao:
      estaAoVivo && segundosAcumulados >= 300,
  };
}

export async function getAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    const owner = await isDonoDaAula(aula, userId);

    if (!owner) {
      return res.status(403).json({
        code:
          "ROTA_INTERNA_DO_CRIADOR",

        message:
          "Essa rota é exclusiva do responsável pela transmissão. Utilize a página pública do evento.",
      });
    }

    const eventoVinculado =
      await prisma.evento.findUnique({
        where: {
          aulaAoVivoId: aula.id,
        },
        select: {
          id: true,
        },
      });

    const metricas = await calcularMetricasPresencaAula(aula.id, aula.status);

    res.setHeader(
      "Cache-Control",
      "private, no-store"
    );

    return res.json({
      item: {
        ...sanitizeAulaForResponse(aula, owner),
        eventoId:
          eventoVinculado?.id ?? null,
        totalOnline: metricas.totalOnline,
        totalParticipantes: metricas.totalParticipantes,
      },
      isOwner: owner,
    });
  } catch (error) {
    console.error("Erro em getAulaAoVivo:", error);
    return res.status(500).json({
      message: "Erro ao carregar aula ao vivo.",
    });
  }
}

export async function getBroadcastConfigSessao(
  req: AuthRequest,
  res: Response,
) {
  res.setHeader(
    "Cache-Control",
    "no-store",
  );

  const usuarioId =
    getAuthUserId(req);

  const aulaId =
    String(req.params.id ?? "").trim();

  const tokenVersionAutenticada =
    res.locals.tokenVersionAutenticada;

  const dispositivoId =
    req.body?.dispositivoId;

  if (!usuarioId) {
    return res.status(401).json({
      code: "AUTH_REQUIRED",

      message:
        "Usuário não autenticado.",
    });
  }

  if (
    !aulaId ||
    typeof dispositivoId !== "string" ||
    !dispositivoId.trim() ||
    dispositivoId.length > 128
  ) {
    return res.status(400).json({
      code: "LIVE_DISPOSITIVO_INVALIDO",

      message:
        "Identificação da transmissão inválida.",
    });
  }

  if (
    !Number.isSafeInteger(
      tokenVersionAutenticada
    ) ||
    tokenVersionAutenticada < 0
  ) {
    return res.status(401).json({
      code:
        "LIVE_TOKEN_VERSION_ALTERADA",

      message:
        "Faça login novamente.",
    });
  }

  let credenciais:
    | {
        aulaId: string;
        usuarioId: string;
        sessaoId: string;
        token: string;
        tokenVersionAutenticada: number;
      }
    | undefined;

  try {
    if (
      process.env.ENABLE_LIVE_TRANSMISSAO_V2
        !== "true" ||
      process.env.ENABLE_LIVE_TRANSMISSAO_SCHEDULER
        !== "true" ||
      process.env.ENABLE_LIVE_IVS_REVOGACAO_REAL
        !== "true" ||
      process.env.ENABLE_LIVE_IVS_RECONCILIACAO_REAL
        !== "true"
    ) {
      return res.status(503).json({
        code:
          "LIVE_TRANSMISSAO_V2_DESABILITADA",
        message:
          "O novo serviço de transmissão ainda não está habilitado.",
      });
    }

    await exigirOperacaoIvsRealPermitida();

    const sessao =
      await reservarSessaoTransmissao({
        aulaId,
        usuarioId,
        dispositivoId,
        tokenVersionAutenticada,
      });

    credenciais = {
      aulaId,
      usuarioId,

      sessaoId:
        sessao.sessaoId,

      token:
        sessao.token,

      tokenVersionAutenticada,
    };

    const config =
      await provisionarTransmissaoIvs(
        credenciais,
        criarGatewayProvisionamentoIvsReal(),
      );

    return res.json({
      item: {
        ingestEndpoint:
          config.ingestEndpoint,

        streamKey:
          config.streamKey,

        playbackUrl:
          config.playbackUrl,

        sessaoId:
          sessao.sessaoId,

        tokenSessao:
          sessao.token,

        expiraEm:
          config.expiraEm,
      },
    });

  } catch (error) {

    if (credenciais) {
      try {
        await encerrarSessaoTransmissao(
          credenciais,
        );

      } catch {
        // O monitor persistido deve recuperar
        // sessoes cujo encerramento falhou.

        console.error(
          "[LIVE-IVS] Encerramento pendente.",
          {
            sessaoId:
              credenciais.sessaoId,
          },
        );
      }
    }

    if (
      error instanceof LiveTransmissaoError
    ) {
      return res.status(
        error.statusCode,
      ).json({
        code:
          error.code,

        message:
          error.message,
      });
    }

    if (
      error instanceof Error &&
      [
        "IVS_OPERACAO_REAL_BLOQUEADA_QA",
        "IVS_OPERACAO_REAL_DESABILITADA",
        "IVS_OPERACAO_REAL_BANCO_INVALIDO",
      ].includes(error.message)
    ) {
      return res.status(503).json({
        code: error.message,

        message:
          "A transmissão real está desativada neste ambiente.",
      });
    }

    console.error(
      "[LIVE-IVS] Falha ao configurar transmissao.",
    );

    return res.status(503).json({
      code:
        "LIVE_CONFIGURACAO_INDISPONIVEL",

      message:
        "Não foi possível configurar a transmissão.",
    });
  }
}

export async function getBroadcastConfig(req: AuthRequest, res: Response) {
  res.setHeader(
    "Cache-Control",
    "no-store",
  );

  if (
    process.env.ENABLE_LIVE_TRANSMISSAO_V2 === "true"
  ) {
    return getBroadcastConfigSessao(
      req,
      res,
    );
  }

  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    if (! (await isDonoDaAula(aula, userId))) {
      return res.status(403).json({
        message: "Somente um responsável autorizado pela organização ou pela aula pode configurar esta transmissão.",
      });
    }

    if (aula.status === "FINALIZADA" || aula.status === "CANCELADA") {
      return res.status(400).json({
        message: "Essa aula já foi finalizada ou cancelada.",
      });
    }

    const provisionamentoV2 =
      await prisma.liveIvsProvisionamento.findFirst({
        where: {
          aulaAoVivoId: aula.id,
        },

        select: {
          id: true,
        },
      });

    if (provisionamentoV2) {
      return res.status(409).json({
        code:
          "LIVE_TRANSMISSAO_V2_REQUIRED",

        message:
          "Esta live exige o novo serviço de transmissão.",
      });
    }

    await exigirOperacaoIvsRealPermitida();

    if (
      aula.ivsIngestEndpoint &&
      aula.streamKey &&
      aula.urlStream
    ) {
      const config =
        await executarTransacaoAutorizacao(
          async (tx) => {
            const atual =
              await exigirAutorizacaoLive(
                tx,
                id,
                userId,
              );

            if (
              atual.status !== "AGENDADA" &&
              atual.status !== "AO_VIVO"
            ) {
              throw new Error(
                "LIVE_ESTADO_ALTERADO"
              );
            }

            if (
              !atual.ivsChannelArn ||
              !atual.ivsIngestEndpoint ||
              !atual.streamKey ||
              !atual.urlStream
            ) {
              throw new Error(
                "LIVE_TRANSMISSAO_NAO_CONFIGURADA"
              );
            }

            return {
              ingestEndpoint:
                atual.ivsIngestEndpoint,

              streamKey:
                atual.streamKey,

              playbackUrl:
                atual.urlStream,

              channelArn:
                atual.ivsChannelArn,

              streamKeyArn:
                atual.ivsStreamKeyArn,
            };
          },
        );

      res.setHeader(
        "Cache-Control",
        "no-store"
      );

      return res.json({
        item: config,
      });
    }

    await exigirOperacaoIvsRealPermitida();

    const ivs = getIvsClient();

    const channelName = `footera-aula-${aula.id}`.slice(0, 128);

    const gravacaoSolicitada =
      aula.gravacaoAtiva &&
      process.env
        .IVS_RECORDING_ENABLED ===
        "true";

    const arnConfiguracaoGravacao =
      String(
        process.env
          .IVS_RECORDING_CONFIGURATION_ARN ||
          ""
      ).trim();

    let recordingConfigurationArn:
      | string
      | undefined;

    if (gravacaoSolicitada) {
      if (!arnConfiguracaoGravacao) {
        await prisma.aulaAoVivo.update({
          where: {
            id: aula.id,
          },
          data: {
            ivsRecordingConfigurationArn:
              null,
            ivsRecordingStatus:
              "NAO_CONFIGURADA",
          },
        });

        return res.status(503).json({
          code:
            "IVS_RECORDING_ARN_NAO_CONFIGURADO",

          message:
            "A gravação automática está ativa, mas IVS_RECORDING_CONFIGURATION_ARN não foi configurado no servidor.",
        });
      }

      const padraoArn =
        /^arn:aws:ivs:([a-z0-9-]+):(\d{12}):recording-configuration\/([A-Za-z0-9-]+)$/;

      const resultadoArn =
        arnConfiguracaoGravacao.match(
          padraoArn
        );

      if (!resultadoArn) {
        await prisma.aulaAoVivo.update({
          where: {
            id: aula.id,
          },
          data: {
            ivsRecordingConfigurationArn:
              null,
            ivsRecordingStatus:
              "NAO_CONFIGURADA",
          },
        });

        return res.status(500).json({
          code:
            "IVS_RECORDING_ARN_INVALIDO",

          message:
            "IVS_RECORDING_CONFIGURATION_ARN está inválido. Informe o ARN real de uma Recording Configuration do Amazon IVS, e não a AWS Access Key.",
        });
      }

      const [
        ,
        regiaoArn,
        contaArn,
      ] = resultadoArn;

      const regiaoConfigurada =
        getAwsRegion();

      if (
        regiaoArn !==
        regiaoConfigurada
      ) {
        return res.status(500).json({
          code:
            "IVS_RECORDING_REGIAO_DIFERENTE",

          message:
            `A configuração de gravação pertence à região ${regiaoArn}, mas o servidor está usando ${regiaoConfigurada}.`,
        });
      }

      const contaConfigurada =
        String(
          process.env
            .AWS_ACCOUNT_ID || ""
        ).trim();

      if (
        contaConfigurada &&
        contaArn !==
          contaConfigurada
      ) {
        return res.status(500).json({
          code:
            "IVS_RECORDING_CONTA_DIFERENTE",

          message:
            "A configuração de gravação pertence a outra conta AWS.",
        });
      }

      const configuracaoResposta =
        await ivs.send(
          new GetRecordingConfigurationCommand({
            arn:
              arnConfiguracaoGravacao,
          })
        );

      const configuracao =
        configuracaoResposta
          .recordingConfiguration;

      if (
        !configuracao ||
        configuracao.state !==
          "ACTIVE"
      ) {
        await prisma.aulaAoVivo.update({
          where: {
            id: aula.id,
          },
          data: {
            ivsRecordingConfigurationArn:
              null,
            ivsRecordingStatus:
              "NAO_CONFIGURADA",
          },
        });

        return res.status(503).json({
          code:
            "IVS_RECORDING_NAO_ATIVA",

          message:
            "A configuração de gravação do Amazon IVS ainda não está ativa.",
        });
      }

      const bucketPrincipal =
        String(
          process.env.AWS_S3_BUCKET ?? ""
        ).trim();

      const bucketEsperado =
        String(
          process.env.IVS_RECORDING_S3_BUCKET ||
          bucketPrincipal
        ).trim();

      const bucketConfigurado =
        String(
          configuracao
            .destinationConfiguration
            ?.s3
            ?.bucketName ?? ""
        ).trim();

      if (
        !bucketPrincipal ||

        bucketEsperado !==
          bucketPrincipal ||

        bucketConfigurado !==
          bucketPrincipal
      ) {
        return res.status(503).json({
          code:
            "IVS_BUCKET_GRAVACAO_INCONSISTENTE",

          message:
            "A configuração de gravação deve utilizar o bucket de conteúdo do aplicativo.",
        });
      }

      recordingConfigurationArn =
        arnConfiguracaoGravacao;
    }

    exigirConfiguracaoPlaybackPrivado();

    const command = new CreateChannelCommand({
      name: channelName,
      type: "STANDARD",
      latencyMode: "LOW",
      authorized: process.env.ENABLE_IVS_PLAYBACK_PRIVADO === "true",
      recordingConfigurationArn,
      tags: {
        app: "footera",
        aulaAoVivoId: aula.id,
        gravacaoAtiva: String(!!recordingConfigurationArn),
      },
    });

    const result = await ivs.send(command);
    const channel = result.channel;

    if (!channel?.arn || !channel?.ingestEndpoint || !channel?.playbackUrl) {
      return res.status(500).json({
        message: "A AWS IVS não retornou todos os dados necessários do canal.",
      });
    }

    let streamKey = result.streamKey;

    if (!streamKey?.value) {
      const streamKeyResult = await ivs.send(
        new CreateStreamKeyCommand({
          channelArn: channel.arn,
        })
      );

      streamKey = streamKeyResult.streamKey;
    }

    if (!streamKey?.value) {
      return res.status(500).json({
        message: "A AWS IVS não retornou a stream key da transmissão.",
      });
    }

    const accountId =
      recordingConfigurationArn
        ?.split(":")[4] ||
      process.env.AWS_ACCOUNT_ID ||
      null;

    const updated =
      await executarTransacaoAutorizacao(
        async (tx) => {
          const atual =
            await exigirAutorizacaoLive(
              tx,
              id,
              userId,
            );

          if (
            atual.status !== "AGENDADA" &&
            atual.status !== "AO_VIVO"
          ) {
            throw new Error(
              "LIVE_ESTADO_ALTERADO"
            );
          }

          if (
            atual.ivsChannelArn ||
            atual.ivsIngestEndpoint ||
            atual.streamKey
          ) {
            throw new Error(
              "LIVE_CONFIGURACAO_CONCORRENTE"
            );
          }

          return tx.aulaAoVivo.update({
            where: {
              id: aula.id,
              arquivadoEm: null,
              status: {
                in: [
                  "AGENDADA",
                  "AO_VIVO",
                ],
              },
            },

      data: {
        provedorStream: "AWS_IVS",
        ivsChannelArn: channel.arn || null,
        ivsStreamKeyArn: streamKey.arn || null,
        ivsIngestEndpoint: channel.ingestEndpoint,
        streamKey: streamKey.value,
        urlStream: channel.playbackUrl,

        ivsRecordingConfigurationArn: recordingConfigurationArn || null,
        ivsRecordingS3Prefix:
          recordingConfigurationArn &&
          accountId
            ? `ivs/v1/${accountId}/`
            : null,
        ivsRecordingStatus: recordingConfigurationArn ? "CONFIGURADA" : null,
      },
      });
    },
  );

    res.setHeader(
      "Cache-Control",
      "no-store"
    );

    return res.json({
      item: {
        ingestEndpoint: updated.ivsIngestEndpoint,
        streamKey: updated.streamKey,
        playbackUrl: updated.urlStream,
        channelArn: updated.ivsChannelArn,
        streamKeyArn: updated.ivsStreamKeyArn,
        recordingConfigurationArn: updated.ivsRecordingConfigurationArn,
        recordingStatus: updated.ivsRecordingStatus,
      },
    });
  } catch (error: any) {

    if (
      [
        "IVS_OPERACAO_REAL_BLOQUEADA_QA",
        "IVS_OPERACAO_REAL_DESABILITADA",
        "IVS_OPERACAO_REAL_BANCO_INVALIDO",
      ].includes(error?.message)
    ) {
      return res.status(503).json({
        code: error.message,
        message:
          "As operações reais de transmissão estão desativadas neste ambiente.",
      });
    }

    if (
      tratarErroAutorizacaoLive(
        error,
        res,
      )
    ) {
      return;
    }

    if (
      error?.message ===
        "LIVE_ESTADO_ALTERADO" ||
      error?.message ===
        "LIVE_CONFIGURACAO_CONCORRENTE" ||
      error?.message ===
        "LIVE_TRANSMISSAO_NAO_CONFIGURADA" ||
      error?.code === "P2025"
    ) {
      return res.status(409).json({
        code:
          error?.message ===
          "LIVE_CONFIGURACAO_CONCORRENTE"
            ? "LIVE_CONFIGURACAO_CONCORRENTE"
            : "LIVE_ESTADO_ALTERADO",

        message:
          "A configuração da transmissão foi alterada. Atualize o estúdio e tente novamente.",
      });
    }

    console.error(
      "Erro em getBroadcastConfig:",
      error
    );

    if (
      error?.name ===
        "ResourceNotFoundException" ||
      error?.Code ===
        "ResourceNotFoundException"
    ) {
      return res.status(503).json({
        code:
          "IVS_RECORDING_CONFIG_NAO_ENCONTRADA",

        message:
          "A configuração de gravação informada não foi encontrada na conta ou região da AWS. Revise IVS_RECORDING_CONFIGURATION_ARN.",
      });
    }

    if (
      error?.name ===
        "AccessDeniedException" ||
      error?.name ===
        "UnauthorizedException"
    ) {
      return res.status(403).json({
        code:
          "IVS_SEM_PERMISSAO",

        message:
          "As credenciais da AWS não possuem permissão para criar ou consultar canais e configurações de gravação do IVS.",
      });
    }

    return res.status(500).json({
      code:
        "IVS_BROADCAST_CONFIG_ERROR",

      message:
        "Não foi possível preparar a transmissão no Amazon IVS.",
    });
  }
}

export async function atualizarAulaAoVivoAvulsa(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({ message: "Usuário não autenticado." });
    }

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({ message: "Aula ao vivo não encontrada." });
    }

    if (! (await isDonoDaAula(aula, userId))) {
      return res.status(403).json({ message: "Sem permissão para editar esta aula." });
    }

    const contexto =
      await getActiveContext(
        userId
      );

    if (!contexto) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_REQUIRED",
        message:
          "Selecione um perfil ativo para editar esta aula ao vivo.",
      });
    }

    const contextoWhere =
      getContextoAulaWhere(
        contexto
      );

    if (
      aula.metodologiaId ||
      aula.metodologiaAvulsaId ||
      aula.estruturaId ||
      aula.estruturaAvulsaId ||
      aula.itemId ||
      aula.itemAvulsaId
    ) {
      return res.status(400).json({
        message:
          "Esta aula pertence a uma metodologia. Edite pelo editor do Learning.",
      });
    }

    const eventoVinculado =
      await prisma.evento.findUnique({
        where: {
          aulaAoVivoId: id,
        },
        select: {
          id: true,
        },
      });

    if (eventoVinculado) {
      return res.status(409).json({
        code: "LIVE_VINCULADA_A_EVENTO",
        eventoId: eventoVinculado.id,
        message:
          "Edite esta live pelo gerenciamento do evento vinculado.",
      });
    }

    const {
      titulo,
      descricao,
      dataInicio,
      dataFim,
      inscricaoInicio,
      inscricaoFim,
      convidados,
    } = req.body || {};

    const inicio =
      dataInicio === undefined
        ? aula.dataInicio
        : dataInicio
          ? new Date(dataInicio)
          : null;

    if (!inicio || Number.isNaN(inicio.getTime())) {
      return res.status(400).json({ message: "Data de início inválida." });
    }

    if (inicio <= new Date()) {
      return res.status(400).json({ message: "Data de início não pode estar no passado." });
    }

    const fim =
      dataFim === undefined
        ? aula.dataFim
        : dataFim === null || dataFim === ""
          ? null
          : new Date(dataFim);

    const inicioInscricao =
      inscricaoInicio === undefined
        ? aula.inscricaoInicio
        : parseOptionalDate(inscricaoInicio);

    const fimInscricao =
      inscricaoFim === undefined
        ? aula.inscricaoFim
        : parseOptionalDate(inscricaoFim);

    if (inicioInscricao === "INVALID_DATE") {
      return res.status(400).json({ message: "Início das inscrições inválido." });
    }

    if (fimInscricao === "INVALID_DATE") {
      return res.status(400).json({ message: "Fim das inscrições inválido." });
    }

    const erroDatas = validarDatasAulaAoVivo({
      dataInicio: inicio,
      dataFim: fim,
      inscricaoInicio: inicioInscricao,
      inscricaoFim: fimInscricao,
      inscricaoInicioOriginal: aula.inscricaoInicio,
      inscricaoFimOriginal: aula.inscricaoFim,
    });

    if (erroDatas) {
      return res.status(400).json({ message: erroDatas });
    }

    if (fim && Number.isNaN(fim.getTime())) {
      return res.status(400).json({ message: "Data final inválida." });
    }

    if (fim && fim <= inicio) {
      return res.status(400).json({
        message: "Data final precisa ser maior que a data de início.",
      });
    }

    const tituloFinal =
      String(titulo || "").trim() ||
      aula.titulo;

    const aulaDuplicada = await prisma.aulaAoVivo.findFirst({
      where: {
        ...contextoWhere,
        titulo: {
          equals: tituloFinal,
          mode: "insensitive",
        },
        arquivadoEm: null,
        dataInicio: inicio,
        metodologiaId: null,
        metodologiaAvulsaId: null,
        itemId: null,
        itemAvulsaId: null,
        status: {
          not: "CANCELADA",
        },
        id: {
          not: id,
        },
      },

      select: {
        id: true,
      },
    });

    if (aulaDuplicada) {
      return res.status(409).json({
        code: "AULA_AO_VIVO_DUPLICADA",
        message:
          "Você já possui outra aula ao vivo com esse mesmo nome e horário.",
        aulaId: aulaDuplicada.id,
      });
    }

    const camposImutaveis = [
      "precoAcesso",
      "valorInscricao",
      "acessoPago",
      "status",
      "tipo",
      "chatAtivo",
      "gravacaoAtiva",
      "replayDisponivel",
      "local",
      "endereco",
      "cidade",
      "estado",
      "pais",
      "requisitos",
    ];

    if (
      camposImutaveis.some(
        campo =>
          req.body?.[campo] !== undefined
      )
    ) {
      return res.status(400).json({
        code: "CAMPO_IMUTAVEL",
        message:
          "Um ou mais campos enviados não podem ser alterados.",
      });
    }

    if (aula.status !== "AGENDADA" || aula.iniciouEm) {
      return res.status(409).json({
        code: "LIVE_NAO_EDITAVEL",
        message: "Somente lives agendadas e não iniciadas podem ser editadas.",
      });
    }

    const convidadosValidados = normalizarConvidadosEvento(convidados);
    const vagasSolicitadas =
      req.body?.vagas === undefined
        ? undefined
        : normalizarVagasLive(req.body.vagas);

    const linkSolicitado =
      req.body?.linkInscricao === undefined
        ? undefined
        : normalizarLinkInscricaoLive(
            req.body.linkInscricao
          );

    const {
      updated,
      notificacoesIds,
    } = await executarTransacaoAutorizacao(async (tx) => {
        await exigirAutorizacaoLive(
          tx,
          id,
          userId,
        );

      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${id}
        FOR UPDATE
      `;

      const aulaBloqueada =
        await tx.aulaAoVivo.findUnique({
          where: { id },
        });

      if (
        !aulaBloqueada ||
        aulaBloqueada.arquivadoEm ||
        aulaBloqueada.status !== "AGENDADA" ||
        aulaBloqueada.iniciouEm
      ) {
        throw new Error("LIVE_ESTADO_ALTERADO");
      }

      const vagasFinais =
        vagasSolicitadas === undefined
          ? aulaBloqueada.vagas
          : vagasSolicitadas;

      const linkFinal =
        linkSolicitado === undefined
          ? aulaBloqueada.linkInscricao
          : linkSolicitado;

      validarLinkLivePaga(
        linkFinal,
        aulaBloqueada.acessoPago,
        aulaBloqueada.precoAcesso
      );

      const usuariosInscritos =
        await listarUsuariosComVagaLive(
          tx,
          id
        );

      if (
        vagasFinais !== null &&
        vagasFinais < usuariosInscritos.size
      ) {
        throw new LiveInscricaoError(
          "VAGAS_MENORES_QUE_INSCRITOS",
          "A quantidade de vagas não pode ser menor que a quantidade de inscrições existentes.",
          409
        );
      }

      if (
        linkFinal !== aulaBloqueada.linkInscricao &&
        usuariosInscritos.size > 0 &&
        Boolean(linkFinal) !==
          Boolean(aulaBloqueada.linkInscricao)
      ) {
        throw new LiveInscricaoError(
          "MODO_INSCRICAO_ALTERADO",
          "Não é possível trocar o modo de inscrição após existirem inscrições.",
          409
        );
      }

      if (convidadosValidados !== undefined) {
        const convidadosAnteriores =
          await tx.aulaAoVivoConvidado.findMany({
            where: {
              aulaAoVivoId: id,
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

        const aulaAtual =
          await tx.aulaAoVivo.findUniqueOrThrow({
            where: { id },
            select: {
              convidadoUsuarioId: true,
            },
          });

        if (aulaAtual.convidadoUsuarioId) {
          idsAnteriores.add(
            aulaAtual.convidadoUsuarioId
          );
        }

        await validarUsuariosConvidados(
          tx,
          convidadosValidados,
          idsAnteriores
        );
      }
      const alterada = await tx.aulaAoVivo.updateMany({
        where: {
          ...contextoWhere,

          id,
          status: "AGENDADA",
          iniciouEm: null,
          arquivadoEm: null,

          metodologiaId: null,
          metodologiaAvulsaId: null,
          estruturaId: null,
          estruturaAvulsaId: null,
          itemId: null,
          itemAvulsaId: null,

          ...(contexto.kind === "PERSONAL"
            ? {
                criadorUsuarioId: userId,
              }
            : {}),
        },
        data: {
          vagas: vagasFinais,
          linkInscricao: linkFinal,

          titulo: tituloFinal,
          descricao:
            descricao === undefined
              ? aula.descricao
              : String(descricao || "").trim() || null,
          dataInicio: inicio,
          dataFim: fim,
          inscricaoInicio: inicioInscricao,
          inscricaoFim: fimInscricao,
          ...(convidadosValidados !== undefined
            ? {
                convidadoUsuarioId:
                  convidadosValidados[0]?.usuarioId ?? null,

                convidadoNome:
                  convidadosValidados[0]?.nome ?? null,

                convidadoDescricao:
                  convidadosValidados[0]?.descricao ?? null,
              }
            : {}),
        },
      });

      if (alterada.count !== 1) {
        throw new Error("LIVE_ESTADO_ALTERADO");
      }

      const aulaAtualizada = await tx.aulaAoVivo.findUniqueOrThrow({
        where: { id },
      });

      if (aula.itemId) {
        await tx.metodologiaEstruturaItem.update({
          where: { id: aula.itemId },
          data: {
            titulo: String(titulo || "").trim() || aula.titulo,
            descricao:
              descricao === undefined
                ? aula.descricao
                : String(descricao || "").trim() || null,
            duracaoMin: null,
            thumbUrl: aula.thumbUrl || null,
          },
        });
      }

      if (aula.itemAvulsaId) {
        await tx.metodologiaAvulsaEstruturaItem.update({
          where: { id: aula.itemAvulsaId },
          data: {
            titulo: String(titulo || "").trim() || aula.titulo,
            descricao:
              descricao === undefined
                ? aula.descricao
                : String(descricao || "").trim() || null,
            duracaoMin: null,
            thumbUrl: aula.thumbUrl || null,
          },
        });
      }

      if (convidadosValidados !== undefined) {
        await tx.aulaAoVivoConvidado.deleteMany({
          where: {
            aulaAoVivoId: id,
          },
        });

        if (convidadosValidados.length > 0) {
          await tx.aulaAoVivoConvidado.createMany({
            data: convidadosValidados.map(c => ({
              ...c,
              aulaAoVivoId: id,
            })),
          });
        }
      }

      const organizador =
        await tx.usuario.findUnique({
          where: {
            id: userId,
          },

          select: {
            nome: true,
          },
        });

      const notificacoesIds =
        await registrarNotificacoesAlteracaoTx(
          tx,
          {
            aulaId: aulaAtualizada.id,

            actorId: userId,

            titulo: aulaAtualizada.titulo,

            organizador:
              organizador?.nome ||
              "organizador da live",

            anterior: aulaBloqueada,

            atual: aulaAtualizada,
          }
        );

      return {
        updated: aulaAtualizada,
        notificacoesIds,
      };
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    res.setHeader(
      "Cache-Control",
      "private, no-store"
    );

    return res.json({
      item: sanitizeAulaForResponse(
        updated,
        true
      ),
    });
  } catch (error: any) {
    if (
      tratarErroAutorizacaoLive(
        error,
        res,
      )
    ) {
      return;
    }

    if (error instanceof LiveInscricaoError) {
      return res.status(error.status).json({
        code: error.code,
        message: error.message,
      });
    }

    if (error?.message === "LIVE_ESTADO_ALTERADO") {
      return res.status(409).json({
        code: "LIVE_ESTADO_ALTERADO",
        message:
          "A live foi iniciada ou alterada durante a edição. Atualize a página.",
      });
    }

    if (error?.message === "CONVIDADOS_INVALIDOS") {
      return res.status(400).json({
        code: "CONVIDADOS_INVALIDOS",
        message: "Informe uma lista válida de convidados.",
      });
    }

    console.error("Erro em atualizarAulaAoVivoAvulsa:", error);

    return res.status(500).json({
      message: "Erro ao atualizar aula ao vivo.",
    });
  }
}

export async function deletarAulaAoVivoAvulsa(
  req: AuthRequest,
  res: Response
) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    if (!(await isDonoDaAula(aula, userId))) {
      return res.status(403).json({
        message:
          "Sem permissão para apagar esta aula.",
      });
    }

    // Uma live vinculada a evento precisa ser
    // gerenciada pelo controller de eventos.
    const eventoVinculado =
      await prisma.evento.findUnique({
        where: {
          aulaAoVivoId: id,
        },
        select: {
          id: true,
        },
      });

    if (eventoVinculado) {
      return res.status(409).json({
        code: "LIVE_VINCULADA_A_EVENTO",
        eventoId: eventoVinculado.id,
        message:
          "Apague esta live pelo gerenciamento do evento vinculado.",
      });
    }

    const resultado =
      await arquivarEventoOuLive({
        usuarioId: userId,
        aulaAoVivoId: id,
      });

    return res.json({
      ...resultado,
      message: "Live apagada com sucesso.",
    });
  } catch (erro) {
    if (erro instanceof EventoArquivamentoError) {
      return res.status(erro.statusCode).json({
        code: erro.code,
        message: erro.message,
      });
    }

    console.error(
      "Erro em deletarAulaAoVivoAvulsa:",
      erro
    );

    return res.status(500).json({
      message: "Erro ao apagar aula ao vivo.",
    });
  }
}

function obterCredenciaisInicioTransmissao(
  req: AuthRequest,
  res: Response,
) {
  const usuarioId =
    getAuthUserId(req);

  const aulaId =
    String(req.params.id ?? "").trim();

  const sessaoId =
    req.body?.sessaoId;

  const token =
    req.body?.tokenSessao;

  const tokenVersionAutenticada =
    res.locals.tokenVersionAutenticada;

  if (!usuarioId) {
    throw new LiveTransmissaoError(
      "AUTH_REQUIRED",
      401,
      "Usuário não autenticado.",
    );
  }

  if (
    !aulaId ||

    typeof sessaoId !== "string" ||

    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
      .test(sessaoId) ||

    typeof token !== "string" ||

    !/^[a-f0-9]{64}$/.test(token)
  ) {
    throw new LiveTransmissaoError(
      "LIVE_CREDENCIAIS_INVALIDAS",
      400,
      "Credenciais de transmissão inválidas.",
    );
  }

  if (
    !Number.isSafeInteger(
      tokenVersionAutenticada
    ) ||

    tokenVersionAutenticada < 0
  ) {
    throw new LiveTransmissaoError(
      "LIVE_TOKEN_VERSION_ALTERADA",
      401,
      "Faça login novamente.",
    );
  }

  return {
    aulaId,
    usuarioId,
    sessaoId,
    token,
    tokenVersionAutenticada,
  };
}

export async function iniciarAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    if (! (await isDonoDaAula(aula, userId))) {
      return res.status(403).json({
        message: "Você não possui permissão para iniciar esta transmissão.",
      });
    }

    if (aula.status === "FINALIZADA" || aula.status === "CANCELADA") {
      return res.status(400).json({
        message: "Essa aula já foi finalizada ou cancelada.",
      });
    }

    const usarSessaoTransmissao =
      process.env.ENABLE_LIVE_TRANSMISSAO_V2
        === "true";

    if (
      aula.status === "AO_VIVO" &&
      !usarSessaoTransmissao
    ) {
      return res.status(409).json({
        code: "LIVE_JA_INICIADA",

        message:
          "Esta transmissão já foi iniciada.",
      });
    }

    const credenciaisTransmissao =
      usarSessaoTransmissao
        ? obterCredenciaisInicioTransmissao(
            req,
            res,
          )
        : null;

    const resultadoInicio =
      await executarTransacaoAutorizacao(async (tx) => {
        const aulaAtual =
          await exigirAutorizacaoLive(
            tx,
            id,
            userId,
          );

        if (credenciaisTransmissao) {
          const autorizacao =
            await exigirSessaoAtivaTransmissaoTx(
              tx,
              credenciaisTransmissao,
            );

          const provisionamento =
            await tx.liveIvsProvisionamento.findUnique({
              where: {
                sessaoId:
                  autorizacao.sessao.id,
              },
            });

          if (
            !provisionamento ||

            provisionamento.aulaAoVivoId !== id ||

            provisionamento.status !==
              "CONFIGURADO" ||

            provisionamento.ivsChannelArn !==
              aulaAtual.ivsChannelArn ||

            provisionamento.ivsStreamKeyArn !==
              aulaAtual.ivsStreamKeyArn ||

            !aulaAtual.ivsChannelArn ||

            !aulaAtual.ivsStreamKeyArn ||

            !aulaAtual.ivsIngestEndpoint ||

            !aulaAtual.urlStream ||

            aulaAtual.streamKey !== null
          ) {
            throw new LiveTransmissaoError(
              "LIVE_TRANSMISSAO_NAO_CONFIGURADA",
              409,
              "A sessão de transmissão não está configurada corretamente.",
            );
          }

        } else {
          // Compatibilidade temporaria com o fluxo antigo.
          // Nunca permitir que uma sessao V2 utilize
          // o caminho antigo para iniciar a transmissao.

          const provisionamentoV2 =
            await tx.liveIvsProvisionamento.findFirst({
              where: {
                aulaAoVivoId: id,
              },

              select: {
                id: true,
              },
            });

          if (provisionamentoV2) {
            throw new LiveTransmissaoError(
              "LIVE_TRANSMISSAO_V2_REQUIRED",
              409,
              "Esta live exige o novo serviço de transmissão.",
            );
          }

          if (
            !aulaAtual.ivsChannelArn ||
            !aulaAtual.ivsIngestEndpoint ||
            !aulaAtual.streamKey ||
            !aulaAtual.urlStream
          ) {
            throw new Error(
              "LIVE_TRANSMISSAO_NAO_CONFIGURADA"
            );
          }
        }

        if (
          credenciaisTransmissao &&
          aulaAtual.status === "AO_VIVO"
        ) {
          return {
            aula: aulaAtual,
            iniciouAgora: false,
          };
        }

        const aulaIniciada =
          await tx.aulaAoVivo.update({
          where: {
            id,
            arquivadoEm: null,
            status: "AGENDADA",
            iniciouEm: null,
          },

          data: {
            status: "AO_VIVO",
            iniciouEm: new Date(),
            chatAtivo: aulaAtual.chatAtivo,
            provedorStream: "AWS_IVS",
            urlStream: aulaAtual.urlStream,
          },

          include: {
            metodologia: {
              select: {
                id: true,
                titulo: true,
                capaUrl: true,
                criadorUsuarioId: true,
              },
            },

            metodologiaAvulsa: {
              select: {
                id: true,
                titulo: true,
                capaUrl: true,
                criadorUsuarioId: true,
              },
            },
          },
        });

        await tx.aulaAoVivoMensagem.create({
          data: {
            aulaAoVivoId: id,
            usuarioId: userId,
            tipo: "SISTEMA",
            mensagem:
              "A transmissão foi iniciada.",
          },
        });

        return {
          aula: aulaIniciada,
          iniciouAgora: true,
        };
      });

    const updated =
      resultadoInicio.aula;

    if (resultadoInicio.iniciouAgora) {
      try {
        const tituloAula =
          updated.titulo ||
          updated.metodologia?.titulo ||
          updated.metodologiaAvulsa?.titulo ||
          "Aula ao vivo";

        const aulaCompleta =
          await getAulaComOwner(id);

        const destinatarios =
          await getDestinatariosPushAulaAoVivo(
            aulaCompleta || updated
          );

        await Promise.allSettled(
          destinatarios
            .filter(
              uid => uid && uid !== userId
            )
            .map(uid =>
              criarNotificacaoEEnviarPush({
                usuarioId: uid,
                actorId: userId,

                tipo:
                  NotificacaoTipo.EVENTO,

                titulo:
                  "Aula ao vivo começou",

                mensagem:
                  `${tituloAula} está ao vivo agora.`,

                link:
                  `/learning/live?aulaId=${id}`,
              })
            )
        );

      } catch (e) {
        console.warn(
          "[iniciarAulaAoVivo] falha ao enviar push:",
          e
        );
      }
    }

    const metricas = await registrarPresencaInterna(id, userId);

    return res.json({
      message:
        resultadoInicio.iniciouAgora
          ? "Live iniciada com sucesso."
          : "Transmissão retomada com sucesso.",

      iniciouAgora:
        resultadoInicio.iniciouAgora,

      item: {
        ...sanitizeAulaForResponse(
          updated,
          true,
        ),

        totalOnline:
          metricas.totalOnline,

        totalParticipantes:
          metricas.totalParticipantes,
      },
    });
  } catch (error) {
    if (
      error instanceof LiveTransmissaoError
    ) {
      return res.status(
        error.statusCode,
      ).json({
        code:
          error.code,

        message:
          error.message,
      });
    }

    if (
      error instanceof Error &&
      error.message ===
        "LIVE_TRANSMISSAO_NAO_CONFIGURADA"
    ) {
      return res.status(409).json({
        code: "LIVE_TRANSMISSAO_NAO_CONFIGURADA",
        message:
          "Configure a transmissão no estúdio antes de iniciar a live.",
      });
    }

    if (
      error instanceof Error &&
      error.message === "LIVE_AUTORIZACAO_ALTERADA"
    ) {
      return res.status(403).json({
        code: "LIVE_AUTORIZACAO_ALTERADA",
        message:
          "Seu perfil não possui mais autorização para gerenciar esta live.",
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
          "Outra operação alterou este conteúdo. Atualize a página.",
      });
    }

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2025"
    ) {
      return res.status(409).json({
        code: "LIVE_ESTADO_ALTERADO",
        message:
          "A live mudou de estado. Atualize a página.",
      });
    }

    console.error("Erro em iniciarAulaAoVivo:", error);

    return res.status(500).json({
      message: "Erro ao iniciar live.",
    });
  }
}

export async function finalizarAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    if (! (await isDonoDaAula(aula, userId))) {
      return res.status(403).json({
        message: "Você não possui permissão para finalizar esta transmissão.",
      });
    }

    if (
      aula.status !== "AO_VIVO" ||
      !aula.iniciouEm
    ) {
      return res.status(409).json({
        code: "LIVE_NAO_FINALIZAVEL",
        message:
          "Somente uma live em andamento pode ser finalizada.",
      });
    }

    const agora = new Date();

    const inicioReal =
      aula.iniciouEm ||
      aula.dataInicio ||
      agora;

    const inicioTimestamp =
      new Date(inicioReal).getTime();

    const duracaoMin =
      Number.isFinite(inicioTimestamp)
        ? Math.max(
            1,
            Math.ceil(
              (
                agora.getTime() -
                inicioTimestamp
              ) /
                60_000
            )
          )
        : null;

    const updated =
     await executarTransacaoAutorizacao(async (tx) => {
        await exigirAutorizacaoLive(
          tx,
          id,
          userId,
        );

      await tx.$queryRaw`
        SELECT "id"
        FROM "Evento"
        WHERE "aulaAoVivoId" = ${id}
        FOR UPDATE
      `;

      const aulaAtualizada = await tx.aulaAoVivo.update({
      where: {
        id,
        arquivadoEm: null,
        status: "AO_VIVO",
        iniciouEm: {
          not: null,
        },
      },
      data: {
        status: "FINALIZADA",
        finalizouEm: agora,
        dataFim: agora,
        duracaoMin,
        chatAtivo: false,
        replayDisponivel: false,
        ivsRecordingStatus:
          aula.gravacaoAtiva &&
          aula.ivsRecordingConfigurationArn
            ? "PROCESSANDO"
            : "NAO_CONFIGURADA",
      },
      include: {
        metodologia: {
          select: {
            id: true,
            titulo: true,
            capaUrl: true,
            criadorUsuarioId: true,
          },
        },
        metodologiaAvulsa: {
          select: {
            id: true,
            titulo: true,
            capaUrl: true,
            criadorUsuarioId: true,
          },
        },
      },
    });

      await tx.evento.updateMany({
        where: {
          aulaAoVivoId: id,
          arquivadoEm: null,
          status: "ABERTO",
        },
        data: {
          status: "ENCERRADO",
        },
      });

      await solicitarRevogacaoTransmissaoTx(
        tx,
        id,
        "LIVE_FINALIZADA",
      );

      return aulaAtualizada;
    });

    getIO()?.to("public:eventos").emit(
      "eventos:sync",
      {
        scope: "public",
      }
    );

    let totalParticipantes =
      updated.totalParticipantes ?? 0;

    try {
      await prisma.aulaAoVivoMensagem.create({
        data: {
          aulaAoVivoId: id,
          usuarioId: userId,
          tipo: "SISTEMA",
          mensagem:
            "A transmissão foi finalizada.",
        },
      });
    } catch (error) {
      console.error(
        "Falha ao registrar mensagem de finalização:",
        error
      );
    }

    try {
      await prisma.aulaAoVivoPresenca.updateMany({
        where: {
          aulaAoVivoId: id,
          saiuEm: null,
        },
        data: {
          saiuEm: agora,
        },
      });

      const metricas =
        await calcularMetricasPresencaAula(
          id,
          "FINALIZADA"
        );

      totalParticipantes =
        metricas.totalParticipantes;
    } catch (error) {
      console.error(
        "Falha ao atualizar métricas da live finalizada:",
        error
      );
    }

    return res.json({
      message: "Live finalizada com sucesso.",
      item: {
        ...sanitizeAulaForResponse(updated, true),
        totalOnline: 0,
        totalParticipantes,
      },
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "LIVE_AUTORIZACAO_ALTERADA"
    ) {
      return res.status(403).json({
        code: "LIVE_AUTORIZACAO_ALTERADA",
        message:
          "Seu perfil não possui mais autorização para gerenciar esta live.",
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
          "Outra operação alterou este conteúdo. Atualize a página.",
      });
    }

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2025"
    ) {
      return res.status(409).json({
        code: "LIVE_ESTADO_ALTERADO",
        message:
          "A live mudou de estado. Atualize a página.",
      });
    }

    console.error("Erro em finalizarAulaAoVivo:", error);

    return res.status(500).json({
      message: "Erro ao finalizar live.",
    });
  }
}

export async function cancelarAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    if (! (await isDonoDaAula(aula, userId))) {
      return res.status(403).json({
        message: "Apenas o dono da metodologia pode cancelar essa live.",
      });
    }

    if (aula.status === "AO_VIVO") {
      return res.status(400).json({
        message: "Finalize a live antes de cancelar.",
      });
    }

    const eventoVinculado = await prisma.evento.findFirst({
      where: {
        aulaAoVivoId: id,
      },
      select: {
        id: true,
      },
    });

    if (eventoVinculado) {
      return res.status(409).json({
        code: "LIVE_VINCULADA_A_EVENTO",
        message:
          "Cancele esta live pelo gerenciamento do evento vinculado.",
      });
    }

    if (aula.status !== "AGENDADA" || aula.iniciouEm) {
      return res.status(409).json({
        code: "LIVE_NAO_CANCELAVEL",
        message: "Somente lives agendadas e não iniciadas podem ser canceladas.",
      });
    }

    const alterada =
      await executarTransacaoAutorizacao(
        async tx => {
          await exigirAutorizacaoLive(
            tx,
            id,
            userId,
          );
        await tx.$queryRaw`
          SELECT "id"
          FROM "AulaAoVivo"
          WHERE "id" = ${id}
          FOR UPDATE
        `;

        const aulaAtual =
          await tx.aulaAoVivo.findUnique({
            where: {
              id,
            },
          });

        if (
          !aulaAtual ||
          aulaAtual.arquivadoEm ||
          aulaAtual.status !== "AGENDADA" ||
          aulaAtual.iniciouEm
        ) {
          throw new Error("LIVE_ESTADO_ALTERADO");
        }

        const vinculoAtual =
          await tx.evento.findUnique({
            where: {
              aulaAoVivoId: id,
            },
            select: {
              id: true,
            },
          });

        if (vinculoAtual) {
          throw new Error(
            "LIVE_VINCULADA_A_EVENTO"
          );
        }

        const preparacaoFinanceira =
        await prepararCancelamentoEventoOuLiveTx(
          tx,
          {
            aulaAoVivoId: id,

            canceladoPorUsuarioId:
              userId,
          },
        );

        const resultado =
          await tx.aulaAoVivo.updateMany({
            where: {
              id,
              status: "AGENDADA",
              iniciouEm: null,
              arquivadoEm: null,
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
          id,
          "LIVE_CANCELADA",
        );

        return {
          ...resultado,
          financeiro:
            preparacaoFinanceira,
        };
      }
    );

    if (alterada.count !== 1) {
      return res.status(409).json({
        code: "LIVE_ESTADO_ALTERADO",
        message: "A live mudou de estado. Atualize a página.",
      });
    }

    const updated = await prisma.aulaAoVivo.findUniqueOrThrow({
      where: { id },
    });

    return res.json({
      message: alterada.financeiro.exigeEstorno
        ? "Live cancelada. As devoluções financeiras aguardam processamento."
        : "Live cancelada com sucesso.",
      item:
        sanitizeAulaForResponse(updated, true),
      financeiro: {
        exigeEstorno:
          alterada.financeiro.exigeEstorno,
        obrigacoesCriadas:
          alterada.financeiro.obrigacoesCriadas,
        pagamentosAprovados:
          alterada.financeiro.pagamentosAprovados,
        estornoExecutado:
          false,
      },
    });
  } catch (error) {
    if (
      tratarErroAutorizacaoLive(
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
          "Esta live possui pagamentos ou acessos que precisam ser regularizados antes do cancelamento.",
      });
    }

    if (error instanceof Error) {
      const mensagens: Record<string, string> = {
        LIVE_ESTADO_ALTERADO:
          "A live mudou de estado. Atualize a página.",

        LIVE_COM_ACESSOS:
          "Esta live possui acessos que precisam ser tratados antes do cancelamento.",

        LIVE_VINCULADA_A_EVENTO:
          "Cancele esta live pelo gerenciamento do evento vinculado.",

        RECURSO_COM_HISTORICO_FINANCEIRO:
          "Esta live possui registros financeiros que precisam ser tratados antes do cancelamento.",
      };

      if (mensagens[error.message]) {
        return res.status(409).json({
          code: error.message,
          message: mensagens[error.message],
        });
      }
    }

    console.error("Erro em cancelarAulaAoVivo:", error);

    return res.status(500).json({
      message: "Erro ao cancelar live.",
    });
  }
}

export async function registrarPresencaAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const aula = await prisma.aulaAoVivo.findUnique({
      where: { id, arquivadoEm: null, },
      select: {
        id: true,
        status: true,
      },
    });

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    if (aula.status === "AO_VIVO") {
      const autorizado = await verificarAcessoPresencaLive(
        id,
        userId
      );

      if (!autorizado) {
        return res.status(403).json({
          code: "ACESSO_AULA_NEGADO",
          message: "Você não possui acesso a esta aula.",
        });
      }
    }

    const metricas = await registrarPresencaInterna(
      id,
      userId,
      req.body?.reproduzindo === true
    );

    return res.json({
      ok: true,
      totalOnline:
        metricas.totalOnline,
      totalParticipantes:
        metricas
          .totalParticipantes,
      totalAcessosUnicos:
        metricas
          .totalAcessosUnicos,
      segundosAoVivoAcumulados:
        metricas.segundosAoVivoAcumulados,
      elegivelConclusao:
        metricas.elegivelConclusao,
    });
  } catch (error: any) {
    console.error("Erro em registrarPresencaAulaAoVivo:", error);

    return res.status(500).json({
      message: error?.message || "Erro ao registrar presença na live.",
    });
  }
}

export async function sairPresencaAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    await prisma.aulaAoVivoPresenca.updateMany({
      where: {
        aulaAoVivoId: id,
        usuarioId: userId,
      },
      data: {
        saiuEm: new Date(),
        ultimoPingReproduzindo: false,
      },
    });

    const aula = await prisma.aulaAoVivo.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
      },
    });

    const metricas = await calcularMetricasPresencaAula(id, aula?.status);

    return res.json({
      ok: true,
      totalOnline:
        metricas.totalOnline,
      totalParticipantes:
        metricas
          .totalParticipantes,
      totalAcessosUnicos:
        metricas
          .totalAcessosUnicos,
    });
  } catch (error: any) {
    console.error("Erro em sairPresencaAulaAoVivo:", error);

    return res.status(500).json({
      message: error?.message || "Erro ao sair da presença da live.",
    });
  }
}

export async function listarMensagensAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const { id } = req.params;

    const aula = await prisma.aulaAoVivo.findUnique({
      where: { id, arquivadoEm: null, },
      select: { id: true },
    });

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    const userId = getAuthUserId(req);

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const autorizado =
      await verificarAcessoPresencaLive(
        id,
        userId
      );

    if (!autorizado) {
      return res.status(403).json({
        code: "LIVE_ACESSO_NEGADO",
        message:
          "Você não possui acesso ao chat desta live.",
      });
    }

    const mensagens = await prisma.aulaAoVivoMensagem.findMany({
      where: {
        aulaAoVivoId: id,
        deletada: false,
      },
      orderBy: {
        criadoEm: "asc",
      },
      take: 200,
      include: {
        usuario: {
          select: {
            id: true,
            nome: true,
            nomeDeUsuario: true,
            foto: true,
            tipo: true,
          },
        },
      },
    });

    return res.json({
      items: mensagens,
    });
  } catch (error) {
    console.error("Erro em listarMensagensAulaAoVivo:", error);

    return res.status(500).json({
      message: "Erro ao carregar mensagens da live.",
    });
  }
}

export async function enviarMensagemAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id } = req.params;
    const { mensagem, tipo } = req.body || {};

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const texto = String(mensagem || "").trim();

    if (!texto) {
      return res.status(400).json({
        message: "Mensagem vazia.",
      });
    }

    if (texto.length > 500) {
      return res.status(400).json({
        message: "A mensagem não pode passar de 500 caracteres.",
      });
    }

    const aula = await prisma.aulaAoVivo.findUnique({
      where: { id, arquivadoEm: null, },
      select: {
        id: true,
        chatAtivo: true,
        status: true,
      },
    });

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    const autorizado =
      await verificarAcessoPresencaLive(
        id,
        userId
      );

    if (!autorizado) {
      return res.status(403).json({
        code: "LIVE_ACESSO_NEGADO",
        message:
          "Você não possui acesso ao chat desta live.",
      });
    }

    if (!aula.chatAtivo) {
      return res.status(400).json({
        message: "O chat desta aula está desativado.",
      });
    }

    const novaMensagem = await prisma.aulaAoVivoMensagem.create({
      data: {
        aulaAoVivoId: id,
        usuarioId: userId,
        mensagem: texto,
        tipo: tipo === "ALERTA" ? "ALERTA" : tipo === "SISTEMA" ? "SISTEMA" : "TEXTO",
      },
      include: {
        usuario: {
          select: {
            id: true,
            nome: true,
            nomeDeUsuario: true,
            foto: true,
            tipo: true,
          },
        },
      },
    });

    await prisma.aulaAoVivo.update({
      where: { id },
      data: {
        totalMensagens: {
          increment: 1,
        },
      },
    });

    return res.status(201).json({
      message: "Mensagem enviada.",
      item: novaMensagem,
    });
  } catch (error) {
    console.error("Erro em enviarMensagemAulaAoVivo:", error);

    return res.status(500).json({
      message: "Erro ao enviar mensagem.",
    });
  }
}

export async function deletarMensagemAulaAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);
    const { id, mensagemId } = req.params;

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const aula = await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message: "Aula ao vivo não encontrada.",
      });
    }

    const mensagem = await prisma.aulaAoVivoMensagem.findUnique({
      where: { id: mensagemId },
      select: {
        id: true,
        aulaAoVivoId: true,
        usuarioId: true,
      },
    });

    if (!mensagem || mensagem.aulaAoVivoId !== id) {
      return res.status(404).json({
        message: "Mensagem não encontrada.",
      });
    }

    const owner = await isDonoDaAula(aula, userId);
    const autor = String(mensagem.usuarioId) === String(userId);

    if (!owner && !autor) {
      return res.status(403).json({
        message: "Você não tem permissão para remover essa mensagem.",
      });
    }

    const updated = await prisma.aulaAoVivoMensagem.update({
      where: { id: mensagemId },
      data: {
        deletada: true,
        deletadaEm: new Date(),
        deletadaPorId: userId,
      },
    });

    const totalMensagens =
      await prisma
        .aulaAoVivoMensagem
        .count({
          where: {
            aulaAoVivoId:
              id,

            deletada:
              false,
          },
        });

    await prisma.aulaAoVivo.update({
      where: {
        id,
      },

      data: {
        totalMensagens,
      },
    });

    return res.json({
      message: "Mensagem removida.",
      item: updated,
      totalMensagens,
    });
  } catch (error) {
    console.error("Erro em deletarMensagemAulaAoVivo:", error);

    return res.status(500).json({
      message: "Erro ao remover mensagem.",
    });
  }
}

const REPLAY_PUBLICO_DIAS = 7;

const REPLAY_PUBLICO_MS =
  REPLAY_PUBLICO_DIAS *
  24 *
  60 *
  60 *
  1000;

function calcularDuracaoReplaySegundos(
  aula: any
) {
  const inicio =
    aula.iniciouEm ||
    aula.dataInicio ||
    null;

  const fim =
    aula.finalizouEm ||
    aula.dataFim ||
    null;

  if (inicio && fim) {
    const inicioTimestamp =
      new Date(inicio).getTime();

    const fimTimestamp =
      new Date(fim).getTime();

    if (
      Number.isFinite(
        inicioTimestamp
      ) &&
      Number.isFinite(
        fimTimestamp
      ) &&
      fimTimestamp >=
        inicioTimestamp
    ) {
      return Math.floor(
        (
          fimTimestamp -
          inicioTimestamp
        ) /
          1000
      );
    }
  }

  const duracaoMin =
    Number(
      aula.duracaoMin || 0
    );

  return duracaoMin > 0
    ? duracaoMin * 60
    : 0;
}

export async function listarAulasPublicasPorContexto(
  req: Request,
  res: Response
) {
  try {
    const contextoKind =
      String(
        req.query.contextoKind ||
          ""
      )
        .trim()
        .toUpperCase();

    const contextoTipo =
      String(
        req.query.contextoTipo ||
          ""
      ).trim();

    const contextoPerfilId =
      String(
        req.query.contextoPerfilId ||
          ""
      ).trim();

    const contextoOrganizacaoId =
      String(
        req.query.contextoOrganizacaoId ||
          ""
      ).trim();

    const contextoLegacyOrganizationId =
      String(
        req.query
          .contextoLegacyOrganizationId ||
          ""
      ).trim();

    if (
      contextoKind !==
        "PERSONAL" &&
      contextoKind !==
        "ORGANIZATION"
    ) {
      return res.status(400).json({
        code:
          "CONTEXTO_KIND_INVALIDO",
        message:
          "contextoKind deve ser PERSONAL ou ORGANIZATION.",
      });
    }

    if (!contextoTipo) {
      return res.status(400).json({
        code:
          "CONTEXTO_TIPO_OBRIGATORIO",
        message:
          "contextoTipo é obrigatório.",
      });
    }

    let contextoWhere:
      Prisma.AulaAoVivoWhereInput;

    if (
      contextoKind ===
      "PERSONAL"
    ) {
      if (!contextoPerfilId) {
        return res.status(400).json({
          code:
            "CONTEXTO_PERFIL_ID_OBRIGATORIO",
          message:
            "contextoPerfilId é obrigatório para contexto PERSONAL.",
        });
      }

      contextoWhere = {
        contextoKind:
          "PERSONAL",

        contextoTipo,

        contextoPerfilId,
      };
    } else {
      if (
        !contextoOrganizacaoId &&
        !contextoLegacyOrganizationId
      ) {
        return res.status(400).json({
          code:
            "CONTEXTO_ORGANIZACAO_ID_OBRIGATORIO",
          message:
            "Informe contextoOrganizacaoId ou contextoLegacyOrganizationId.",
        });
      }

      const organizacoes:
        Prisma.AulaAoVivoWhereInput[] =
        [];

      if (
        contextoOrganizacaoId
      ) {
        organizacoes.push({
          contextoOrganizacaoId,
        });
      }

      if (
        contextoLegacyOrganizationId
      ) {
        organizacoes.push({
          contextoLegacyOrganizationId,
        });
      }

      contextoWhere = {
        contextoKind:
          "ORGANIZATION",

        contextoTipo,

        OR:
          organizacoes,
      };
    }

    const agora =
      new Date();

    const aulas =
      await prisma.aulaAoVivo.findMany({
        where: {
          arquivadoEm: null,
          AND: [
            contextoWhere,
            {
              status: {
                in: [
                  "AGENDADA",
                  "AO_VIVO",
                ],
              },

              OR: [
                {
                  status:
                    "AO_VIVO",
                },
                {
                  dataInicio: {
                    gte:
                      agora,
                  },
                },
              ],
            },
          ],
        },

        orderBy: {
          dataInicio:
            "asc",
        },

        take:
          50,

        select: {
          id: true,
          titulo: true,
          descricao: true,
          status: true,

          dataInicio: true,
          dataFim: true,

          inscricaoInicio:
            true,
          inscricaoFim:
            true,

          thumbUrl: true,

          acessoPago: true,
          precoAcesso: true,

          vagas: true,
          linkInscricao: true,

          totalParticipantes:
            true,

          contextoKind: true,
          contextoTipo: true,
          contextoPerfilId: true,
          contextoOrganizacaoId:
            true,
          contextoLegacyOrganizationId:
            true,

          convidados: {
            orderBy: {
              ordem:
                "asc",
            },

            select: {
              id: true,
              nome: true,
              descricao: true,

              usuario: {
                select: {
                  id: true,
                  nome: true,
                  nomeDeUsuario:
                    true,
                  foto: true,
                },
              },
            },
          },
        },
      });

    const idsAulas = aulas.map(
      aula => aula.id
    );

    const eventosVinculados =
      idsAulas.length > 0

        ? await prisma.evento.findMany({
            where: {
              aulaAoVivoId: {
                in: idsAulas,
              },
            },
            select: {
              id: true,
              aulaAoVivoId: true,
              vagas: true,
              linkInscricao: true,
              valorInscricao: true,
              arquivadoEm: true,
              status: true,
            },
          })

        : [];

    const eventosPorAula = new Map(
      eventosVinculados
        .filter(evento =>
          Boolean(evento.aulaAoVivoId)
        )
        .map(evento => [
          evento.aulaAoVivoId!,
          evento,
        ])
    );

    const aulasVisiveis = aulas.filter(aula => {
      const evento =
        eventosPorAula.get(aula.id);

      return (
        !evento?.arquivadoEm &&
        evento?.status !== "CANCELADO"
      );
    });

    const items = await Promise.all(
      aulasVisiveis.map(async aula => {
        const evento =
          eventosPorAula.get(aula.id);

        const usuariosInscritos =
          await listarUsuariosComVagaLive(
            prisma,
            aula.id,
            evento?.id
          );

        return {
          ...aula,

          eventoId:
            evento?.id ?? null,

          aulaAoVivoId:
            aula.id,

          vagas:
            evento
              ? evento.vagas
              : aula.vagas,

          linkInscricao:
            evento
              ? evento.linkInscricao
              : aula.linkInscricao,

          totalInscritos:
            usuariosInscritos.size,
        };
      })
    );

    return res.json({
      items,
    });
  } catch (error) {
    console.error(
      "Erro em listarAulasPublicasPorContexto:",
      error
    );

    return res.status(500).json({
      message:
        "Erro ao carregar aulas ao vivo.",
    });
  }
}

export async function listarReplaysPublicosPorContexto(
  req: Request,
  res: Response
) {
  try {
    const contextoKind =
      String(
        req.query.contextoKind ||
          ""
      )
        .trim()
        .toUpperCase();

    const contextoTipo =
      String(
        req.query.contextoTipo ||
          ""
      ).trim();

    const contextoPerfilId =
      String(
        req.query.contextoPerfilId ||
          ""
      ).trim();

    const contextoOrganizacaoId =
      String(
        req.query.contextoOrganizacaoId ||
          ""
      ).trim();

    const contextoLegacyOrganizationId =
      String(
        req.query
          .contextoLegacyOrganizationId ||
          ""
      ).trim();

    if (
      contextoKind !==
        "PERSONAL" &&
      contextoKind !==
        "ORGANIZATION"
    ) {
      return res.status(400).json({
        code:
          "CONTEXTO_KIND_INVALIDO",

        message:
          "contextoKind deve ser PERSONAL ou ORGANIZATION.",
      });
    }

    if (!contextoTipo) {
      return res.status(400).json({
        code:
          "CONTEXTO_TIPO_OBRIGATORIO",

        message:
          "contextoTipo é obrigatório.",
      });
    }

    let contextoWhere:
      Prisma.AulaAoVivoWhereInput;

    if (
      contextoKind ===
      "PERSONAL"
    ) {
      if (!contextoPerfilId) {
        return res.status(400).json({
          code:
            "CONTEXTO_PERFIL_ID_OBRIGATORIO",

          message:
            "contextoPerfilId é obrigatório para contexto PERSONAL.",
        });
      }

      contextoWhere = {
        contextoKind:
          "PERSONAL",

        contextoTipo,

        contextoPerfilId,
      };
    } else {
      if (
        !contextoOrganizacaoId &&
        !contextoLegacyOrganizationId
      ) {
        return res.status(400).json({
          code:
            "CONTEXTO_ORGANIZACAO_ID_OBRIGATORIO",

          message:
            "Informe contextoOrganizacaoId ou contextoLegacyOrganizationId.",
        });
      }

      const organizacoes:
        Prisma.AulaAoVivoWhereInput[] =
        [];

      if (
        contextoOrganizacaoId
      ) {
        organizacoes.push({
          contextoOrganizacaoId,
        });
      }

      if (
        contextoLegacyOrganizationId
      ) {
        organizacoes.push({
          contextoLegacyOrganizationId,
        });
      }

            // Preservar os replays cadastrados diretamente
      // no contexto da organização.
      const contextosPermitidos: Prisma.AulaAoVivoWhereInput[] = [
        {
          contextoKind: "ORGANIZATION",
          contextoTipo,
          OR: organizacoes,
        },
      ];

      // Resolver a organização real, mesmo quando
      // o perfil fornece apenas o ID antigo do clube/escola.
      let organizacaoRealId = contextoOrganizacaoId;

      if (!organizacaoRealId && contextoLegacyOrganizationId) {
        if (contextoTipo.toUpperCase() === "CLUBE") {
          const clube = await prisma.clube.findUnique({
            where: {
              id: contextoLegacyOrganizationId,
            },
            select: {
              organizacaoId: true,
            },
          });

          organizacaoRealId = clube?.organizacaoId ?? "";
        }

        if (
          contextoTipo.toUpperCase() === "ESCOLA" ||
          contextoTipo.toUpperCase() === "ESCOLINHA"
        ) {
          const escolinha = await prisma.escolinha.findUnique({
            where: {
              id: contextoLegacyOrganizationId,
            },
            select: {
              organizacaoId: true,
            },
          });

          organizacaoRealId = escolinha?.organizacaoId ?? "";
        }
      }

      // Incluir somente replays explicitamente
      // associados à organização.
      if (organizacaoRealId) {
        const organizacao = await prisma.organizacao.findUnique({
          where: {
            id: organizacaoRealId,
          },
          select: {
            ativo: true,
            tipo: true,
          },
        });

        if (
          organizacao?.ativo &&
          organizacao.tipo === contextoTipo.toUpperCase()
        ) {
          contextosPermitidos.push({
            replayOrganizacaoId: organizacaoRealId,
          });
        }
      }

      contextoWhere = {
        OR: contextosPermitidos,
      };
    } // Fecha o else do contexto ORGANIZATION

    const agora =
      new Date();

    const limite =
      new Date(
        agora.getTime() -
          REPLAY_PUBLICO_MS
      );

    const aulas =
      await prisma.aulaAoVivo.findMany({
        where: {
          ...contextoWhere,
          arquivadoEm: null,
          status:
            "FINALIZADA",

          replayDisponivel:
            true,

          ...(
            process.env.ENABLE_REPLAY_PRIVADO === "true"
              ? {
                  partesReplay: {
                    some: {},
                  },
                }
              : {
                  videoGravadoUrl: {
                    not: null,
                  },
                }
          ),
          AND: [
            {
              OR: [
                {
                  finalizouEm: {
                    gte:
                      limite,

                    lte:
                      agora,
                  },
                },

                {
                  finalizouEm:
                    null,

                  dataFim: {
                    gte:
                      limite,

                    lte:
                      agora,
                  },
                },
              ],
            },
          ],
        },

        orderBy: {
          finalizouEm:
            "desc",
        },

        take:
          30,

        select: {
          id: true,
          titulo: true,
          descricao: true,

          dataInicio: true,
          dataFim: true,
          iniciouEm: true,
          finalizouEm: true,

          duracaoMin: true,
          thumbUrl: true,

          precoAcesso: true,
          acessoPago: true,

          criadorUsuarioId:
            true,

          criadorUsuario: {
            select: {
              id: true,
              nome: true,
              nomeDeUsuario: true,
              foto: true,
              tipo: true,
            },
          },

          metodologia: {
            select: {
              id: true,
              titulo: true,
              capaUrl: true,

              criadorUsuario: {
                select: {
                  id: true,
                  nome: true,
                  nomeDeUsuario:
                    true,
                  foto: true,
                  tipo: true,
                },
              },
            },
          },

          metodologiaAvulsa: {
            select: {
              id: true,
              titulo: true,
              capaUrl: true,

              criadorUsuario: {
                select: {
                  id: true,
                  nome: true,
                  nomeDeUsuario:
                    true,
                  foto: true,
                  tipo: true,
                },
              },
            },
          },
        },
      });

    const idsAulas =
      aulas.map(aula => aula.id);

    const eventosVinculados =
      idsAulas.length > 0

        ? await prisma.evento.findMany({
            where: {
              aulaAoVivoId: {
                in: idsAulas,
              },

              arquivadoEm: null,
            },

            select: {
              id: true,
              aulaAoVivoId: true,
            },
          })

        : [];

    const eventosPorAula =
      new Map(
        eventosVinculados
          .filter(
            evento =>
              Boolean(evento.aulaAoVivoId)
          )
          .map(evento => [
            evento.aulaAoVivoId!,
            evento.id,
          ])
      );

    const items =
      aulas
        .map((aula) => {
          const finalizouEm =
            aula.finalizouEm ||
            aula.dataFim;

          if (!finalizouEm) {
            return null;
          }

          const expiraEm =
            new Date(
              finalizouEm.getTime() +
                REPLAY_PUBLICO_MS
            );

          const segundosRestantes =
            Math.max(
              0,
              Math.floor(
                (
                  expiraEm.getTime() -
                  agora.getTime()
                ) /
                  1000
              )
            );

          if (
            segundosRestantes <=
            0
          ) {
            return null;
          }

          const criador =
            aula.criadorUsuario ||
            aula
              .metodologiaAvulsa
              ?.criadorUsuario ||
            aula.metodologia
              ?.criadorUsuario ||
            null;

          const preco =
            Number(
              aula.precoAcesso ??
                0
            );

          const acessoPago =
            aula.acessoPago ===
              true ||
            (
              Number.isFinite(
                preco
              ) &&
              preco > 0
            );

          return {
            id:
              aula.id,

            eventoId:
              eventosPorAula.get(aula.id) ??
              null,

            titulo:
              aula.titulo,

            descricao:
              aula.descricao,

            dataInicio:
              aula.dataInicio,

            iniciouEm:
              aula.iniciouEm,

            finalizouEm,

            duracaoSegundos:
              calcularDuracaoReplaySegundos(
                aula
              ),

            thumbUrl:
              aula.thumbUrl ||
              aula.metodologiaAvulsa
                ?.capaUrl ||
              aula.metodologia
                ?.capaUrl ||
              null,

            acessoPago,

            precoAcesso:
              acessoPago
                ? preco
                : 0,

            replayExpiraEm:
              expiraEm,

            segundosRestantes,

            criador,

            metodologiaTitulo:
              aula
                .metodologiaAvulsa
                ?.titulo ||
              aula.metodologia
                ?.titulo ||
              null,
          };
        })
        .filter(Boolean);

    return res.json({
      items,

      validadeDias:
        REPLAY_PUBLICO_DIAS,
    });
  } catch (error) {
    console.error(
      "Erro ao listar replays públicos:",
      error
    );

    return res.status(500).json({
      message:
        "Erro ao carregar replays.",
    });
  }
}

export async function listarMinhasAulasAoVivo(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);

    if (!userId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    const contexto =
      await getActiveContext(
        userId
      );

    if (!contexto) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_REQUIRED",
        message:
          "Selecione um perfil ativo para visualizar suas aulas ao vivo.",
      });
    }

    const contextoWhere =
      getContextoAulaWhere(
        contexto
      );

    const aulas = await prisma.aulaAoVivo.findMany({
      where: {
        AND: [
          contextoWhere,
          { arquivadoEm: null },
        ],
      },
      orderBy: [
        {
          status: "asc",
        },
        {
          dataInicio: "asc",
        },
      ],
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
                email: true,
                foto: true,
                tipo: true,
              },
            },
          },
        },

        convidadoUsuario: {
          select: {
            id: true,
            nome: true,
            nomeDeUsuario: true,
            email: true,
            foto: true,
            tipo: true,
          },
        },

        metodologia: {
          select: {
            id: true,
            titulo: true,
            capaUrl: true,
          },
        },

        metodologiaAvulsa: {
          select: {
            id: true,
            titulo: true,
            capaUrl: true,
          },
        },
      },
    });

    const eventosVinculados =
      await prisma.evento.findMany({
        where: {
          arquivadoEm: null,

          aulaAoVivoId: {
            in: aulas.map(aula => aula.id),
          },
        },

        select: {
          id: true,
          aulaAoVivoId: true,
          vagas: true,
        },
      });

    const eventoPorAula = new Map(
      eventosVinculados
        .filter(evento =>
          Boolean(evento.aulaAoVivoId)
        )
        .map(evento => [
          evento.aulaAoVivoId!,
          evento,
        ])
    );

    return res.json({
      items: aulas.map(aula => {
        const evento =
          eventoPorAula.get(aula.id);

        return {
          ...sanitizeAulaForResponse(
            aula,
            false,
          ),

          eventoId:
            evento?.id ?? null,

          vagas:
            evento
              ? evento.vagas
              : aula.vagas,
        };
      }),
    });
  } catch (error) {
    console.error("Erro em listarMinhasAulasAoVivo:", error);

    return res.status(500).json({
      message: "Erro ao listar suas aulas ao vivo.",
    });
  }
}

export async function criarAulaAoVivoAvulsa(req: AuthRequest, res: Response) {
  try {
    const userId = getAuthUserId(req);

    if (!userId) {
      return res.status(401).json({ message: "Usuário não autenticado." });
    }

    const {
      erro:
        erroContexto,
      contexto,
    } =
      await getContextoCriacaoAula(
        userId
      );

    if (
      erroContexto ||
      !contexto
    ) {
      return res
        .status(
          erroContexto?.status ??
            403
        )
        .json({
          code:
            erroContexto?.code ??
            "CRIAR_AULA_AO_VIVO_NEGADO",

          message:
            erroContexto?.message ??
            "Sem permissão para criar aula ao vivo.",
        });
    }

    const contextoData =
      getContextoAulaData(
        contexto
      );

    const contextoWhere =
      getContextoAulaWhere(
        contexto
      );

    const {
      titulo,
      descricao,
      dataInicio,
      dataFim,
      inscricaoInicio,
      inscricaoFim,
      chatAtivo,
      gravacaoAtiva,
      convidados,
      precoAcesso,
      acessoPago,
    } = req.body || {};

    const tituloTrim = String(titulo || "").trim();

    if (!tituloTrim) {
      return res.status(400).json({ message: "Título é obrigatório." });
    }

    const inicio = dataInicio ? new Date(dataInicio) : null;

    if (!inicio || Number.isNaN(inicio.getTime())) {
      return res.status(400).json({ message: "Data de início inválida." });
    }

    if (inicio <= new Date()) {
      return res.status(400).json({
        message: "Data de início não pode estar no passado.",
      });
    }

    const fim = dataFim ? new Date(dataFim) : null;

    const inicioInscricao = parseOptionalDate(inscricaoInicio);
    const fimInscricao = parseOptionalDate(inscricaoFim);

    if (inicioInscricao === "INVALID_DATE") {
      return res.status(400).json({ message: "Início das inscrições inválido." });
    }

    if (fimInscricao === "INVALID_DATE") {
      return res.status(400).json({ message: "Fim das inscrições inválido." });
    }

    const erroDatas = validarDatasAulaAoVivo({
      dataInicio: inicio,
      dataFim: fim,
      inscricaoInicio: inicioInscricao,
      inscricaoFim: fimInscricao,
    });

    if (erroDatas) {
      return res.status(400).json({ message: erroDatas });
    }

    if (fim && Number.isNaN(fim.getTime())) {
      return res.status(400).json({ message: "Data final inválida." });
    }

    if (fim && fim <= inicio) {
      return res.status(400).json({
        message: "Data final precisa ser maior que a data de início.",
      });
    }

    const aulaDuplicada = await prisma.aulaAoVivo.findFirst({
      where: {
        ...contextoWhere,
        arquivadoEm: null,
        titulo: {
          equals: tituloTrim,
          mode: "insensitive",
        },
        dataInicio: inicio,
        metodologiaId: null,
        metodologiaAvulsaId: null,
        itemId: null,
        itemAvulsaId: null,
        status: {
          not: "CANCELADA",
        },
      },
      select: {
        id: true,
        titulo: true,
        dataInicio: true,
      },
    });

    if (aulaDuplicada) {
      return res.status(409).json({
        code: "AULA_AO_VIVO_DUPLICADA",
        message:
          "Você já possui uma aula ao vivo com esse mesmo nome e horário.",
        aulaId: aulaDuplicada.id,
      });
    }

    const vagas =
      normalizarVagasLive(req.body?.vagas);

    const linkInscricao =
      normalizarLinkInscricaoLive(
        req.body?.linkInscricao
      );

    const precoFinal =
      precoAcesso == null || precoAcesso === ""
        ? null
        : Number(precoAcesso);

    if (
      precoFinal !== null &&
      (
        !Number.isFinite(precoFinal) ||
        precoFinal < 0 ||
        precoFinal > 99999999.99
      )
    ) {
      throw new LiveInscricaoError(
        "PRECO_INVALIDO",
        "Informe um valor de acesso válido."
      );
    }

    const acessoPagoFinal =
      acessoPago === true ||
      acessoPago === "true" ||
      Number(precoFinal ?? 0) > 0;

    if (
      acessoPagoFinal &&
      Number(precoFinal ?? 0) <= 0
    ) {
      throw new LiveInscricaoError(
        "PRECO_INVALIDO",
        "Uma live paga precisa possuir um valor positivo."
      );
    }

    validarLinkLivePaga(
      linkInscricao,
      acessoPagoFinal,
      precoFinal
    );

    const convidadosValidados =
      normalizarConvidadosEvento(convidados) ?? [];

    const created =
      await executarTransacaoAutorizacao(async (tx) => {
        const {
          erro: erroContextoAtual,
          contexto: contextoAtual,
        } = await getContextoCriacaoAula(
          userId,
          tx,
        );

        if (
          erroContextoAtual ||
          !contextoAtual ||
          contextoAtual.key !== contexto.key ||
          contextoAtual.profileId !== contexto.profileId ||
          contextoAtual.legacyOrganizationId !==
            contexto.legacyOrganizationId ||
          contextoAtual.organizationRole !==
            contexto.organizationRole
        ) {
          throw new Error(
            "LIVE_AUTORIZACAO_ALTERADA"
          );
        }

      await exigirCreatorParaConteudoPagoTx(
        tx,
        contextoAtual.kind === "ORGANIZATION"
          ? {
              kind: "ORGANIZATION",
              organizacaoId:
                contextoData.contextoOrganizacaoId ?? null,
            }
          : {
              kind: "PERSONAL",
              usuarioId: userId,
            },
        Number(precoFinal ?? 0),
      );

      await validarUsuariosConvidados(
        tx,
        convidadosValidados
      );
      const aula = await tx.aulaAoVivo.create({
        data: {
          titulo: tituloTrim,
          descricao: String(descricao || "").trim() || null,
          dataInicio: inicio,
          dataFim: fim,
          inscricaoInicio: inicioInscricao,
          inscricaoFim: fimInscricao,
          status: "AGENDADA",
          chatAtivo: chatAtivo !== false,
          gravacaoAtiva: gravacaoAtiva !== false,
          replayDisponivel: false,
          criadorUsuarioId: userId,
          ...contextoData,
          precoAcesso: precoFinal,
          acessoPago: acessoPagoFinal,

          vagas,
          linkInscricao,

          convidadoUsuarioId:
            convidadosValidados[0]?.usuarioId ?? null,

          convidadoNome:
            convidadosValidados[0]?.nome ?? null,

          convidadoDescricao:
            convidadosValidados[0]?.descricao ?? null,
        },
      });

      const convidadosNormalizados =
        convidadosValidados.map(c => ({
          ...c,
          aulaAoVivoId: aula.id,
        }));

      if (convidadosNormalizados.length) {
        await tx.aulaAoVivoConvidado.createMany({
          data: convidadosNormalizados,
        });
      }

      return aula;
    });

    res.setHeader(
      "Cache-Control",
      "private, no-store"
    );

    return res.status(201).json({
      item: sanitizeAulaForResponse(
        created,
        true
      ),
    });
  } catch (error: any) {
    if (error instanceof CreatorMonetizacaoError) {
      return res.status(error.statusCode).json({
        code: error.code,
        message: error.message,
        error: error.message,
      });
    }

    if (
      tratarErroAutorizacaoLive(
        error,
        res,
      )
    ) {
      return;
    }

    if (error instanceof LiveInscricaoError) {
      return res.status(error.status).json({
        code: error.code,
        message: error.message,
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
    console.error("Erro em criarAulaAoVivoAvulsa:", error);
    return res.status(500).json({
      message: error?.message || "Erro ao criar aula ao vivo.",
    });
  }
}

function extrairChannelIdDoArn(channelArn?: string | null) {
  if (!channelArn) return null;

  const partes = channelArn.split("/");
  return partes[partes.length - 1] || null;
}

function montarUrlS3Publica(
  bucket: string,
  key: string
) {
  const basePublica = String(
    process.env
      .IVS_RECORDING_PUBLIC_BASE_URL ||
      ""
  )
    .trim()
    .replace(/\/+$/, "");

  if (basePublica) {
    return `${basePublica}/${key}`;
  }

  const region =
    process.env.AWS_REGION ||
    "us-east-1";

  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
}

function extrairRecordingIdDoMasterKey(masterKey: string) {
  // ivs/v1/account/channel/2026/5/18/20/55/RECORDING_ID/media/hls/master.m3u8
  const partes = masterKey.split("/");
  const mediaIndex = partes.indexOf("media");

  if (mediaIndex <= 0) return null;

  return partes[mediaIndex - 1] || null;
}

type SincronizarReplayInternoResultado = {
  httpStatus: number;
  processing: boolean;
  replayDisponivel: boolean;
  code?: string;
  message: string;
  item?: any;
  replay?: {
    prefix?: string;
    masterKey?: string;
    replayKeyPreferido?: string;
    videoGravadoUrl?: string | null;
    recordingId?: string | null;
    thumbUrl?: string | null;
  };
};

async function sincronizarReplayPartesInterno(
  aulaId: string,
): Promise<SincronizarReplayInternoResultado> {
  const aula =
    await prisma.aulaAoVivo.findUnique({
      where: {
        id: aulaId,
      },

      include: {
        provisionamentosIvs: {
          select: {
            id: true,
            status: true,
            ivsChannelArn: true,
            recordingConfigurationArn: true,
            configuradoEm: true,
            revogadoEm: true,
          },
        },
      },
    });

  if (!aula) {
    return {
      httpStatus: 404,
      processing: false,
      replayDisponivel: false,

      code:
        "AULA_NAO_ENCONTRADA",

      message:
        "Aula não encontrada.",
    };
  }

  if (
    aula.status !== "FINALIZADA" ||

    !aula.finalizouEm ||

    !aula.gravacaoAtiva ||

    !aula.ivsChannelArn ||

    !aula.ivsRecordingConfigurationArn
  ) {
    return {
      httpStatus: 409,
      processing: false,
      replayDisponivel: false,

      code:
        "REPLAY_NAO_CONFIGURADO",

      message:
        "A aula não possui uma gravação finalizada.",
    };
  }

  if (
    Date.now() >=
      aula.finalizouEm.getTime() +
      7 * 24 * 60 * 60 * 1000
  ) {
    return {
      httpStatus: 410,
      processing: false,
      replayDisponivel: false,

      code:
        "REPLAY_EXPIRADO",

      message:
        "O prazo de disponibilidade do replay terminou.",
    };
  }

  const bucket =
    String(
      process.env.AWS_S3_BUCKET ?? ""
    ).trim();

  const bucketGravacoes =
    String(
      process.env.IVS_RECORDING_S3_BUCKET ||
      bucket
    ).trim();

  if (
    !bucket ||
    bucket !== bucketGravacoes
  ) {
    throw new Error(
      "REPLAY_BUCKET_INCONSISTENTE"
    );
  }

  await exigirOperacaoIvsRealPermitida();

  const provisionamentoInconsistente =
    aula.provisionamentosIvs.some(
      item =>
        item.ivsChannelArn !== null &&
        item.configuradoEm !== null &&
        item.recordingConfigurationArn === null
    );

  if (provisionamentoInconsistente) {
    return {
      httpStatus: 202,
      processing: true,
      replayDisponivel: false,
      code:
        "REPLAY_PROVISIONAMENTO_INCONSISTENTE",
      message:
        "As configurações das gravações anteriores precisam ser verificadas.",
    };
  }

  const historicoGravado =
    aula.provisionamentosIvs.filter(
      item =>
        item.ivsChannelArn !== null
    );

  const aindaPossuiTransmissao =
    aula.provisionamentosIvs.some(
      item =>
        item.status !== "REVOGADO"
    );

  if (aindaPossuiTransmissao) {
    return {
      httpStatus: 202,
      processing: true,
      replayDisponivel: false,

      code:
        "REPLAY_AGUARDANDO_ENCERRAMENTO",

      message:
        "Aguardando o encerramento das transmissões.",
    };
  }

  const canais: CanalReplay[] =
    historicoGravado.map(
      item => ({
        channelArn:
          item.ivsChannelArn!,

        provisionamentoId:
          item.id,
      })
    );

  if (
    !canais.some(
      item =>
        item.channelArn ===
          aula.ivsChannelArn
    )
  ) {
    canais.push({
      channelArn:
        aula.ivsChannelArn,

      provisionamentoId:
        null,
    });
  }

  const configuracoes =
    new Set<string>([
      aula.ivsRecordingConfigurationArn,

      ...historicoGravado
        .map(
          item =>
            item.recordingConfigurationArn
        )
        .filter(
          (arn): arn is string =>
            Boolean(arn)
        ),
    ]);

  const ivs =
    getIvsClient();

  for (const arn of configuracoes) {
    const resposta =
      await ivs.send(
        new GetRecordingConfigurationCommand({
          arn,
        })
      );

    const destino =
      resposta.recordingConfiguration
        ?.destinationConfiguration
        ?.s3
        ?.bucketName;

    if (destino !== bucket) {
      throw new Error(
        "REPLAY_DESTINO_INCONSISTENTE"
      );
    }
  }

  const historicosPorCanal =
    new Map<
      string,
      Awaited<
        ReturnType<
          typeof listarHistoricoTransmissoesIvs
        >
      >
    >();

  for (const canal of canais) {
    const historico =
      await listarHistoricoTransmissoesIvs(
        canal.channelArn
      );

    historicosPorCanal.set(
      canal.channelArn,
      historico,
    );

    if (
      historico.some(
        sessao =>
          sessao.finalizouEm === null
      )
    ) {
      return {
        httpStatus: 202,

        processing: true,

        replayDisponivel: false,

        code:
          "REPLAY_TRANSMISSAO_AINDA_ATIVA",

        message:
          "Aguardando o encerramento das transmissões.",
      };
    }
  }

  for (const canal of canais) {
    canal.semEntregaConfirmada = false;

    // Nunca ignorar canais legados
    // utilizando essa classificação.
    if (canal.provisionamentoId === null) {
      continue;
    }

    const provisionamento =
      historicoGravado.find(
        item =>
          item.id ===
          canal.provisionamentoId
      );

    const historico =
      historicosPorCanal.get(
        canal.channelArn
      );

    if (
      !provisionamento ||
      !historico
    ) {
      continue;
    }

    canal.semEntregaConfirmada =
      process.env.ENABLE_REPLAY_IGNORAR_CANAL_NAO_ENTREGUE ===
        "true" &&

      provisionamentoSemEntregaConfirmada({
        status:
          provisionamento.status,

        configuradoEm:
          provisionamento.configuradoEm,

        revogadoEm:
          provisionamento.revogadoEm,

        historico,
      });
  }

  const descoberta =
    await descobrirGravacoesReplay({
      bucket,
      canais,
      accountId:
        String(
          process.env.AWS_ACCOUNT_ID ?? ""
        ).trim(),
      region:
        getAwsRegion(),

    }, criarGatewayDescobertaReplayReal());

  if (!descoberta.completo) {
    return {
      httpStatus: 202,
      processing: true,
      replayDisponivel: false,

      code:
        "REPLAY_PARTES_PROCESSANDO",

      message:
        "As gravações ainda estão sendo preparadas.",
    };
  }

  for (const canal of canais) {
    if (
      descoberta.canaisSemGravacaoConfirmados
        .includes(canal.channelArn)
    ) {
      continue;
    }

    const historico =
      historicosPorCanal.get(
        canal.channelArn
      );

    if (!historico) {
      throw new Error(
        "REPLAY_HISTORICO_INDISPONIVEL"
      );
    }

    const provisionamento =
      historicoGravado.find(
        item =>
          item.id ===
            canal.provisionamentoId
      );

    const gravacoesDoCanal =
      descoberta.partes.filter(
        parte =>
          parte.channelArn ===
            canal.channelArn
      );

    if (
      canal.provisionamentoId !== null &&
      (
        !provisionamento ||
        provisionamento.status !== "REVOGADO" ||
        !provisionamento.revogadoEm
      )
    ) {
      return {
        httpStatus: 202,
        processing: true,
        replayDisponivel: false,

        code:
          "REPLAY_REVOGACAO_PENDENTE",

        message:
          "Aguardando a confirmação do encerramento da transmissão.",
      };
    }

    const situacao =
      classificarHistoricoReplay({
        revogadoEm:
          canal.provisionamentoId !== null
            ? provisionamento?.revogadoEm ?? null
            : aula.finalizouEm,

        historico,

        gravacoesConcluidas:
          gravacoesDoCanal.length,
      });

    const coberturaCompleta =
      verificarCoberturaTemporalReplay({
        historico,

        gravacoes:
          gravacoesDoCanal.map(
            parte => ({
              iniciouEm:
                parte.iniciouEm,

              finalizouEm:
                parte.finalizouEm,
            })
          ),
      });

    if (!coberturaCompleta) {
      console.warn(
        "[REPLAY] Divergência entre histórico e gravações.",
        {
          aulaId: aula.id,

          totalSessoes:
            historico.length,

          totalGravacoes:
            gravacoesDoCanal.length,
        }
      );

      if (
        process.env.ENABLE_REPLAY_COBERTURA_ESTRITA ===
          "true" ||

        canais.length > 1
      ) {
        return {
          httpStatus: 202,

          processing: true,

          replayDisponivel: false,

          code:
            "REPLAY_COBERTURA_PENDENTE",

          message:
            "Aguardando a confirmação de todas as gravações.",
        };
      }
    }

    if (
      situacao !==
        "GRAVACAO_IDENTIFICADA"
    ) {
      return {
        httpStatus: 202,

        processing: true,

        replayDisponivel: false,

        code:
          "REPLAY_HISTORICO_PENDENTE",

        message:
          "Aguardando a confirmação das gravações.",
      };
    }
  }

  const resultado =
    await persistirPartesReplay({
      aulaId: aula.id,

      bucket,

      channelArnEsperado:
        aula.ivsChannelArn,

      finalizouEmEsperado:
        aula.finalizouEm,

      gravacoes:
        descoberta.partes,
    });

  return {
    httpStatus: 200,

    processing: false,

    replayDisponivel: true,

    message:
      `Replay sincronizado com ${resultado.totalPartes} parte(s).`,

    item:
      sanitizeAulaForResponse(
        resultado.aula,
        true,
      ),
  };
}

export async function sincronizarReplayInterno(
  aulaId: string
): Promise<SincronizarReplayInternoResultado> {
  if (
    process.env.ENABLE_REPLAY_PRIVADO === "true"
  ) {
    return sincronizarReplayPartesInterno(
      aulaId,
    );
  }

  if (
    process.env.ENABLE_REPLAY_PREPARACAO_PARTES === "true"
  ) {
    const aulaExistente =
      await prisma.aulaAoVivo.findUnique({
        where: {
          id: aulaId,
        },

        select: {
          replayDisponivel: true,
          videoGravadoUrl: true,
        },
      });

    if (
      aulaExistente?.replayDisponivel === true &&
      aulaExistente.videoGravadoUrl
    ) {
      return sincronizarReplayPartesInterno(
        aulaId,
      );
    }
  }

  const id = String(
    aulaId || ""
  ).trim();

  if (!id) {
    return {
      httpStatus: 400,
      processing: false,
      replayDisponivel: false,
      code: "AULA_ID_NAO_INFORMADO",
      message:
        "Aula ao vivo não informada.",
    };
  }

  const aula =
    await prisma.aulaAoVivo.findUnique({
      where: {
        id,
      },
    });

  if (!aula) {
    return {
      httpStatus: 404,
      processing: false,
      replayDisponivel: false,
      code: "AULA_NAO_ENCONTRADA",
      message:
        "Aula ao vivo não encontrada.",
    };
  }

  if (
    aula.status !== "FINALIZADA"
  ) {
    return {
      httpStatus: 409,
      processing: false,
      replayDisponivel: false,
      code: "LIVE_NAO_FINALIZADA",
      message:
        "O replay só pode ser sincronizado depois que a live for finalizada.",
      item: aula,
    };
  }

  if (!aula.ivsChannelArn) {
    return {
      httpStatus: 400,
      processing: false,
      replayDisponivel: false,
      code: "CANAL_IVS_NAO_CONFIGURADO",
      message:
        "Aula ainda não possui canal IVS.",
      item: aula,
    };
  }

  if (
    !aula.gravacaoAtiva ||
    !aula.ivsRecordingConfigurationArn
  ) {
    const updated =
      await prisma.aulaAoVivo.update({
        where: {
          id: aula.id,
        },

        data: {
          replayDisponivel: false,

          ivsRecordingStatus:
            "NAO_CONFIGURADA",
        },
      });

    return {
      httpStatus: 409,
      processing: false,
      replayDisponivel: false,
      code: "GRAVACAO_NAO_CONFIGURADA",
      message:
        "Esta transmissão foi criada sem uma configuração de gravação da AWS IVS e não possui replay automático.",
      item: updated,
    };
  }

  if (
    aula.replayDisponivel &&
    aula.videoGravadoUrl
  ) {
    return {
      httpStatus: 200,
      processing: false,
      replayDisponivel: true,
      message:
        "Replay já estava disponível.",

      item: aula,

      replay: {
        videoGravadoUrl:
          aula.videoGravadoUrl,

        thumbUrl:
          aula.thumbUrl,
      },
    };
  }

  const bucket =
    String(
      process.env.IVS_RECORDING_S3_BUCKET ||
      process.env.AWS_S3_BUCKET ||
      ""
    ).trim();

  if (!bucket) {
    return {
      httpStatus: 500,
      processing: false,
      replayDisponivel: false,
      code: "BUCKET_S3_NAO_CONFIGURADO",
      message:
        "Bucket S3 não configurado. Configure AWS_S3_BUCKET ou IVS_RECORDING_S3_BUCKET.",
    };
  }

  const bucketPrincipal =
    String(
      process.env.AWS_S3_BUCKET ?? ""
    ).trim();

  if (
    !bucketPrincipal ||
    bucket !== bucketPrincipal
  ) {
    return {
      httpStatus: 503,

      processing: false,

      replayDisponivel: false,

      code:
        "IVS_BUCKET_GRAVACAO_INCONSISTENTE",

      message:
        "O bucket de gravações deve corresponder ao bucket de conteúdo configurado.",
    };
  }

  await exigirOperacaoIvsRealPermitida();

  const clienteIvsGravacao =
    getIvsClient();

  const configuracaoGravacao =
    await clienteIvsGravacao.send(
      new GetRecordingConfigurationCommand({
        arn: aula.ivsRecordingConfigurationArn,
      }),
    );

  const bucketConfigurado =
    configuracaoGravacao
      .recordingConfiguration
      ?.destinationConfiguration
      ?.s3
      ?.bucketName;

  if (bucketConfigurado !== bucket) {
    return {
      httpStatus: 503,

      processing: false,

      replayDisponivel: false,

      code:
        "IVS_DESTINO_GRAVACAO_INCONSISTENTE",

      message:
        "A configuração de gravação do IVS não corresponde ao bucket configurado.",
    };
  }

  const channelId =
    extrairChannelIdDoArn(
      aula.ivsChannelArn
    );

  if (!channelId) {
    return {
      httpStatus: 400,
      processing: false,
      replayDisponivel: false,
      code: "CHANNEL_ID_NAO_IDENTIFICADO",
      message:
        "Não foi possível identificar o channelId da aula.",
    };
  }

  const arnCanal =
    String(
      aula.ivsChannelArn ?? ""
    ).trim();

  const resultadoArn =
    /^arn:aws:ivs:([a-z0-9-]+):(\d{12}):channel\/([a-zA-Z0-9-]+)$/
      .exec(arnCanal);

  if (!resultadoArn) {
    return {
      httpStatus: 409,
      processing: false,
      replayDisponivel: false,
      code:
        "IVS_CHANNEL_ARN_INVALIDO",
      message:
        "Não foi possível identificar o canal da gravação.",
    };
  }

  const [
    ,
    regiaoArn,
    accountId,
    channelIdArn,
  ] = resultadoArn;

  const contaConfigurada =
    String(
      process.env.AWS_ACCOUNT_ID ?? ""
    ).trim();

  if (
    regiaoArn !== getAwsRegion() ||
    !contaConfigurada ||
    accountId !== contaConfigurada ||
    channelIdArn !== channelId
  ) {
    return {
      httpStatus: 409,
      processing: false,
      replayDisponivel: false,
      code:
        "IVS_CANAL_PROPRIEDADE_INCONSISTENTE",
      message:
        "O canal da gravação não pertence à configuração esperada.",
    };
  }

  const prefix =
    `ivs/v1/${accountId}/${channelIdArn}/`;

  console.log(
    "[REPLAY] Procurando gravação:",
    {
      aulaId: aula.id,
      bucket,
      prefix,
    }
  );

  const objetos =
    await listarTodosObjetosS3(
      bucket,
      prefix
    );

  const chavesDisponiveis =
    new Set(
      objetos
        .map(objeto => objeto.Key)
        .filter(
          (key): key is string =>
            typeof key === "string"
        )
    );

  const masters =
    objetos
      .filter((objeto) => {
        const key = objeto.Key;

        if (
          !key ||

          !key.startsWith(prefix) ||

          !key.endsWith(
            "/media/hls/master.m3u8"
          )
        ) {
          return false;
        }

        const prefixoGravacao =
          key.replace(
            /\/media\/hls\/master\.m3u8$/,
            ""
          );

        const concluiu =
          chavesDisponiveis.has(
            `${prefixoGravacao}/events/recording-ended.json`
          );

        const falhou =
          chavesDisponiveis.has(
            `${prefixoGravacao}/events/recording-failed.json`
          );

        return concluiu && !falhou;
      })
      .sort(
        (a, b) => {
          const timeA =
            a.LastModified
              ?.getTime?.() || 0;

          const timeB =
            b.LastModified
              ?.getTime?.() || 0;

          return timeB - timeA;
        }
      );

  if (masters.length > 1) {
    return {
      httpStatus: 202,

      processing: true,

      replayDisponivel: false,

      code:
        "REPLAY_MULTIPLAS_GRAVACOES_PENDENTE",

      message:
        "A live possui múltiplas gravações que precisam ser organizadas.",
    };
  }

  const master = masters[0];

  if (!master?.Key) {
    const updated =
      await prisma.aulaAoVivo.update({
        where: {
          id: aula.id,
        },

        data: {
          replayDisponivel:
            false,

          ivsRecordingStatus:
            "PROCESSANDO",
        },
      });

    return {
      httpStatus: 202,
      processing: true,
      replayDisponivel: false,
      code: "REPLAY_PROCESSANDO",
      message:
        "A gravação ainda está sendo processada pela AWS.",
      item: updated,

      replay: {
        prefix,
      },
    };
  }

  const masterKey =
    master.Key;

  const recordingId =
    extrairRecordingIdDoMasterKey(
      masterKey
    );

  const prefixoDaGravacao =
    masterKey.replace(
      /\/media\/hls\/master\.m3u8$/,
      ""
    );

  const objetosDaGravacao =
    objetos.filter(
      (objeto) =>
        objeto.Key?.startsWith(
          `${prefixoDaGravacao}/`
        )
    );

  const replayKeyPreferido =
    masterKey;

  const videoGravadoUrl =
    montarUrlS3Publica(
      bucket,
      replayKeyPreferido
    );

  const thumbnail =
    objetosDaGravacao
      .filter(
        (objeto) =>
          objeto.Key?.includes(
            "/media/thumbnails/"
          ) &&
          /\.(jpg|jpeg|png)$/i.test(
            objeto.Key
          )
      )
      .sort(
        (a, b) => {
          const timeA =
            a.LastModified
              ?.getTime?.() || 0;

          const timeB =
            b.LastModified
              ?.getTime?.() || 0;

          return timeB - timeA;
        }
      )[0];

  const thumbUrl =
    thumbnail?.Key
      ? montarUrlS3Publica(
          bucket,
          thumbnail.Key
        )
      : aula.thumbUrl;

  const updated =
    await prisma.aulaAoVivo.update({
      where: {
        id: aula.id,
      },

      data: {
        ivsRecordingId:
          recordingId ||
          aula.ivsRecordingId,

        videoGravadoUrl,

        thumbUrl,

        replayDisponivel:
          true,

        ivsRecordingStatus:
          "DISPONIVEL",
      },
    });

  console.log(
    `[REPLAY] Replay sincronizado automaticamente: ${aula.id}`
  );

  return {
    httpStatus: 200,
    processing: false,
    replayDisponivel: true,
    message:
      "Replay sincronizado com sucesso.",

    item: updated,

    replay: {
      prefix,
      masterKey,
      replayKeyPreferido,
      videoGravadoUrl,
      recordingId,
      thumbUrl,
    },
  };
}

export async function sincronizarReplayAulaAoVivo(
  req: AuthRequest,
  res: Response
) {
  try {
    const userId =
      getAuthUserId(req);

    const { id } =
      req.params;

    if (!userId) {
      return res.status(401).json({
        message:
          "Usuário não autenticado.",
      });
    }

    const aula =
      await getAulaComOwner(id);

    if (!aula) {
      return res.status(404).json({
        message:
          "Aula ao vivo não encontrada.",
      });
    }

    if (! (await isDonoDaAula(aula, userId))) {
      return res.status(403).json({
        message:
          "Apenas o responsável pela transmissão pode sincronizar o replay.",
      });
    }

    const resultado =
      await sincronizarReplayInterno(
        id
      );

    const {
      httpStatus,
      ...payload
    } = resultado;

    if (payload.item) {
      payload.item =
        sanitizeAulaForResponse(
          payload.item,
          true,
        );
    }

    if (
      process.env.ENABLE_REPLAY_PRIVADO ===
        "true"
    ) {
      delete payload.replay;
    }

    return res
      .status(httpStatus)
      .json(payload);
  } catch (error: any) {
    console.error(
      "[AULA AO VIVO] Erro ao sincronizar replay:",
      error
    );

    return res
      .status(500)
      .json({
        message:
          error?.message ||
          "Erro ao sincronizar replay.",
      });
  }
}