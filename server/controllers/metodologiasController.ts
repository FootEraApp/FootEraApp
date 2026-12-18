import { Request, Response } from "express";
import { prisma } from "../prisma.js";
import { sendError } from "../utils/httpError.js";
import { startOfMonth, addMonths } from "date-fns";
import {
  MetodologiaAssinaturaStatus,
  MetodologiaAssinaturaOrigem,
  MetodologiaPublicoAlvo,
  MetodologiaConteudoTipo,
  MetodologiaTipo,
  MetodologiaEstruturaTipo,
  MetodologiaModoExecucao,
  MetodologiaItemTipo,
  MetodologiaProgressoStatus,
  SentimentoAvaliacao,
  LearningFavoritoTipo,
  Prisma,
  AulaAoVivo,
} from "@prisma/client";
import {
  ensureConquistaTemplateMetodologia,
  unlockConquistaMetodologia,
  syncTemplatesMetodologiasProfissionais,
  emitirCertificadoMetodologia,
} from "../services/conquistasMetodologia.js";
import { deleteFromS3 } from "../middlewares/s3Upload.js";
import {
  canPermission,
} from "../services/permissions.js";
import { getActiveContext, type ActiveContext } from "../services/activeContext.js";
import {
  normalizarConvidadosEvento,
  validarUsuariosConvidados,
} from "../services/liveConvidadosService.js";
import {
  registrarNotificacoesAlteracaoTx,
  distribuirNotificacoesAlteracao,
} from "../services/eventoNotificacaoAlteracaoService.js";

async function impedirExclusaoFisicaDeLive(
  tx: Prisma.TransactionClient,
  where: Prisma.AulaAoVivoWhereInput
) {
  const aula = await tx.aulaAoVivo.findFirst({
    where,
    select: {
      id: true,
      titulo: true,
    },
  });

  if (aula) {
    throw Object.assign(
      new Error(
        "Esta operação removeria uma live vinculada. Utilize o gerenciamento de lives."
      ),
      {
        status: 409,
        statusCode: 409,
        code: "METODOLOGIA_POSSUI_LIVE",
      }
    );
  }
}

function calcularDatasExecucao(estrutura: any, assinatura: any) {
  const modo = estrutura?.modoExecucao;

  if (estrutura?.tipo === "MODULO") {
    return {
      inicio: null,
      fim: estrutura?.prazoFinal ?? null,
    };
  }

  if (!modo) {
    return { inicio: null, fim: null };
  }

  if (modo === "DESAFIO_FECHADO") {
    if (assinatura?.iniciouEm && estrutura?.duracaoSemanas) {
      const inicio = new Date(assinatura.iniciouEm);
      const fim = new Date(inicio);
      fim.setDate(fim.getDate() + Number(estrutura.duracaoSemanas) * 7);

      return { inicio, fim };
    }

    return {
      inicio: estrutura?.prazoInicio ?? null,
      fim: estrutura?.prazoFinal ?? null,
    };
  }

  if (modo === "PRAZO_SUGERIDO") {
    if (assinatura?.iniciouEm && estrutura?.duracaoSemanas) {
      const inicio = new Date(assinatura.iniciouEm);
      const fim = new Date(inicio);
      fim.setDate(fim.getDate() + Number(estrutura.duracaoSemanas) * 7);

      return { inicio, fim };
    }

    return {
      inicio: null,
      fim: estrutura?.prazoFinal ?? null,
    };
  }

  return { inicio: null, fim: null };
}

async function resolverAutorContextoMetodologia(
  userId:
    string,
) {
  const contexto =
    await getActiveContext(
      userId
    );

  const autor = {
    professorId:
      null as string | null,

    clubeId:
      null as string | null,

    escolinhaId:
      null as string | null,

    federacaoId:
      null as string | null,

    marcaId:
      null as string | null,
  };

  if (!contexto) {
    return autor;
  }

  if (
    contexto.kind ===
    "PERSONAL"
  ) {
    if (
      String(
        contexto.tipoUsuario
      ) ===
      "Professor"
    ) {
      autor.professorId =
        contexto.tipoUsuarioId ??
        null;
    }

    return autor;
  }

  if (
    contexto.organizationRole ===
      "PROFESSOR" &&
    String(
      contexto.tipoUsuario
    ) ===
      "Professor"
  ) {
    autor.professorId =
      contexto.tipoUsuarioId ??
      null;
  }

  const legacyId =
    contexto
      .legacyOrganizationId ??
    null;

  switch (
    contexto.organizationType
  ) {
    case "CLUBE":
      autor.clubeId =
        legacyId;
      break;

    case "ESCOLA":
      autor.escolinhaId =
        legacyId;
      break;

    case "FEDERACAO":
      autor.federacaoId =
        legacyId;
      break;

    case "MARCA":
      autor.marcaId =
        legacyId;
      break;
  }

  return autor;
}

function getContextoAulaAoVivoData(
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

async function resolverContextoCriacaoAulaAoVivo(
  userId: string,
) {
  const podeCriar =
    await canPermission(
      userId,
      "CRIAR_AULA_AO_VIVO"
    );

  if (!podeCriar) {
    throw new Error(
      "Seu perfil ativo não possui permissão para criar aulas ao vivo."
    );
  }

  const contexto =
    await getActiveContext(
      userId
    );

  if (!contexto) {
    throw new Error(
      "Selecione um perfil ativo para criar a aula ao vivo."
    );
  }

  return contexto;
}

function getUserId(req: Request): string | null {
  const r: any = req;

  return (
    r.userId ||
    r.usuarioId ||
    r.user?.id ||
    r.user?.userId ||
    r.user?.usuarioId ||
    null
  );
}

async function getContextoAssinaturaAtivo(
  userId: string
): Promise<ActiveContext | null> {
  return getActiveContext(
    userId
  );
}

async function isAdminUser(
  userId:
    | string
    | null
    | undefined,
) {
  if (!userId) {
    return false;
  }

  return canPermission(
    userId,
    "VER_ADMIN",
  );
}

function asNullableString(v: any): string | null {
  const s = String(v ?? "").trim();
  return s ? s : null;
}

function asNullableNumber(v: any): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function asBool(v: any, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (["true", "1", "sim", "yes"].includes(s)) return true;
    if (["false", "0", "nao", "não", "no"].includes(s)) return false;
  }
  return fallback;
}

function isValidEnumValue<T extends Record<string, string>>(enumObj: T, value: any): value is T[keyof T] {
  return Object.values(enumObj).includes(value);
}

function calcularPontuacaoVideoOuAula(duracaoMin: number | null | undefined) {
  const minutos = Number(duracaoMin || 0);

  if (!Number.isFinite(minutos) || minutos <= 0) return 15;

  return 15 + Math.floor(Math.max(minutos - 0.000001, 0) / 5) * 3;
}

function calcularPontuacaoItemBackend(params: {
  tipo: MetodologiaItemTipo;
  duracaoMin?: number | null;
  treinoPontuacao?: number | null;
}) {
  const { tipo, duracaoMin, treinoPontuacao } = params;

  if (tipo === MetodologiaItemTipo.TREINO) {
    return treinoPontuacao ?? 0;
  }

  if (
    tipo === MetodologiaItemTipo.VIDEO ||
    tipo === MetodologiaItemTipo.AULA ||
    tipo === MetodologiaItemTipo.AULA_AO_VIVO
  ) {
    return calcularPontuacaoVideoOuAula(duracaoMin);
  }

  if (tipo === MetodologiaItemTipo.MATERIAL) {
    return 10;
  }

  if (tipo === MetodologiaItemTipo.DESAFIO) {
    return 10;
  }

  return 0;
}

function normalizarDataHoraRecebida(value: any) {
  if (value instanceof Date) return value;

  const raw = String(value ?? "").trim();
  if (!raw) return "";

  const temTimezone =
    /Z$/i.test(raw) || /[+-]\d{2}:?\d{2}$/.test(raw);

  const ehDatetimeLocal =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(raw);

  if (ehDatetimeLocal && !temTimezone) {
    const comSegundos = raw.length === 16 ? `${raw}:00` : raw;

    return `${comSegundos}-03:00`;
  }

  return raw;
}

function parseDataCliente(
  value: any,
  label: string,
  options?: {
    obrigatoria?: boolean;
    validarFuturo?: boolean;
  }
) {
  const obrigatoria = options?.obrigatoria ?? false;
  const validarFuturo = options?.validarFuturo ?? false;

  const raw = normalizarDataHoraRecebida(value);

  if (!raw) {
    if (obrigatoria) {
      throw new Error(`${label} é obrigatória para aula ao vivo.`);
    }

    return null;
  }

  const date = raw instanceof Date ? raw : new Date(raw);

  if (Number.isNaN(date.getTime())) {
    throw new Error(`${label} inválida para aula ao vivo.`);
  }

  if (validarFuturo && date.getTime() <= Date.now()) {
    throw new Error(`${label} não pode estar no passado.`);
  }

  if (date.getFullYear() > 2050) {
    throw new Error(`${label} não pode passar do ano 2050.`);
  }

  return date;
}

function parseDataAulaAoVivo(value: any, label: string) {
  return parseDataCliente(value, label, {
    obrigatoria: true,
    validarFuturo: true,
  }) as Date;
}

function parseDataAulaAoVivoOpcional(value: any, label: string) {
  return parseDataCliente(value, label, {
    obrigatoria: false,
    validarFuturo: false,
  });
}

async function criarAulaAoVivoParaItem(params: {
  tx: any;
  userId: string;
  itemPayload: any;
  itemCriadoId: string;
  tituloItem: string;
  descricaoItem: string | null;
  duracaoMin: number | null;
  thumbUrl: string | null;

  metodologiaId?: string | null;
  estruturaId?: string | null;

  metodologiaAvulsaId?: string | null;
  estruturaAvulsaId?: string | null;
}) {
  const {
    tx,
    userId,
    itemPayload,
    itemCriadoId,
    tituloItem,
    descricaoItem,
    duracaoMin,
    thumbUrl,
    metodologiaId,
    estruturaId,
    metodologiaAvulsaId,
    estruturaAvulsaId,
  } = params;

  const contexto =
    await resolverContextoCriacaoAulaAoVivo(
      userId
    );

  const contextoData =
    getContextoAulaAoVivoData(
      contexto
    );

  const aulaPayload = itemPayload?.aulaAoVivo || {};

  const dataInicio = parseDataAulaAoVivo(
    aulaPayload.dataInicio,
    `A aula ao vivo "${tituloItem}" precisa ter data de início`
  );

  const dataFim = parseDataAulaAoVivoOpcional(
    aulaPayload.dataFim,
    `A data final da aula ao vivo "${tituloItem}"`
  );

  const inscricaoInicio = parseDataAulaAoVivoOpcional(
    aulaPayload.inscricaoInicio,
    `O início das inscrições da aula ao vivo "${tituloItem}"`
  );

  const inscricaoFim = parseDataAulaAoVivoOpcional(
    aulaPayload.inscricaoFim,
    `O fim das inscrições da aula ao vivo "${tituloItem}"`
  );

  if (inscricaoInicio && Number.isNaN(inscricaoInicio.getTime())) {
    throw new Error(`O início das inscrições da aula ao vivo "${tituloItem}" é inválido.`);
  }

  if (inscricaoFim && Number.isNaN(inscricaoFim.getTime())) {
    throw new Error(`O fim das inscrições da aula ao vivo "${tituloItem}" é inválido.`);
  }

  if (inscricaoInicio && inscricaoFim && inscricaoFim <= inscricaoInicio) {
    throw new Error(`O fim das inscrições da aula ao vivo "${tituloItem}" precisa ser depois do início.`);
  }

  if (inscricaoFim && dataInicio <= inscricaoFim) {
    throw new Error(`A aula ao vivo "${tituloItem}" precisa começar depois do fim das inscrições.`);
  }

  if (dataFim && Number.isNaN(dataFim.getTime())) {
    throw new Error(`A data final da aula ao vivo "${tituloItem}" é inválida.`);
  }

  if (dataFim && dataFim <= dataInicio) {
    throw new Error(`A data final da aula ao vivo "${tituloItem}" precisa ser maior que a data de início.`);
  }

  const baseData: any = {
    titulo: asNullableString(aulaPayload.titulo) || tituloItem,
    descricao:
      asNullableString(aulaPayload.descricao) ||
      descricaoItem ||
      null,

    dataInicio,
    dataFim,
    inscricaoInicio,
    inscricaoFim,

    status: "AGENDADA",

    chatAtivo: aulaPayload.chatAtivo !== false,
    gravacaoAtiva: aulaPayload.gravacaoAtiva !== false,
    replayDisponivel: false,

    duracaoMin,
    thumbUrl,

    criadorUsuarioId:
      userId,

    ...contextoData,

    convidadoUsuarioId:
      asNullableString(
        aulaPayload.convidadoUsuarioId
      ),
    convidadoNome: asNullableString(aulaPayload.convidadoNome),
    convidadoDescricao: asNullableString(aulaPayload.convidadoDescricao),
  };

  if (metodologiaId && estruturaId) {
    baseData.metodologiaId = metodologiaId;
    baseData.estruturaId = estruturaId;
    baseData.itemId = itemCriadoId;
  }

  if (metodologiaAvulsaId && estruturaAvulsaId) {
    baseData.metodologiaAvulsaId = metodologiaAvulsaId;
    baseData.estruturaAvulsaId = estruturaAvulsaId;
    baseData.itemAvulsaId = itemCriadoId;
  }

  const aulaCriada = await tx.aulaAoVivo.create({
    data: baseData,
  });

  const convidadosPayload = Array.isArray(aulaPayload.convidados)
    ? aulaPayload.convidados
    : [];

  const convidadosNormalizados = convidadosPayload
    .map((c: any, index: number) => ({
      aulaAoVivoId: aulaCriada.id,
      usuarioId: asNullableString(c.usuarioId),
      nome: asNullableString(c.nome),
      descricao: asNullableString(c.descricao),
      ordem: Number.isFinite(Number(c.ordem)) ? Number(c.ordem) : index + 1,
    }))
    .filter((c: any) => c.usuarioId || c.nome);

  if (convidadosNormalizados.length) {
    await tx.aulaAoVivoConvidado.createMany({
      data: convidadosNormalizados,
    });
  }

  return aulaCriada;
}

async function upsertAulaAoVivoParaItem(params: {
  tx: any;
  notificacoesIds: string[];
  userId: string;
  itemPayload: any;
  itemCriadoId: string;
  tituloItem: string;
  descricaoItem: string | null;
  duracaoMin: number | null;
  thumbUrl: string | null;
  metodologiaId?: string | null;
  estruturaId?: string | null;
  metodologiaAvulsaId?: string | null;
  estruturaAvulsaId?: string | null;
}) {
  const {
    tx,
    notificacoesIds,
    userId,
    itemPayload,
    itemCriadoId,
    tituloItem,
    descricaoItem,
    duracaoMin,
    thumbUrl,
    metodologiaId,
    estruturaId,
    metodologiaAvulsaId,
    estruturaAvulsaId,
  } = params;

  const contexto =
    await resolverContextoCriacaoAulaAoVivo(
      userId
    );

  const contextoData =
    getContextoAulaAoVivoData(
      contexto
    );

  const aulaPayload = itemPayload?.aulaAoVivo || {};

  const aulaIdRecebido =
    asNullableString(
      aulaPayload.id
    );

  const aulaExistentePorId =
    aulaIdRecebido
      ? await tx.aulaAoVivo.findUnique({
          where: {
            id:
              aulaIdRecebido,
          },

          select: {
            id: true,

            criadorUsuarioId:
              true,

            metodologiaId:
              true,

            estruturaId:
              true,

            itemId:
              true,

            metodologiaAvulsaId:
              true,

            estruturaAvulsaId:
              true,

            itemAvulsaId:
              true,

            contextoKind:
              true,

            contextoTipo:
              true,

            contextoPerfilId:
              true,

            contextoOrganizacaoId:
              true,

            contextoLegacyOrganizationId:
              true,

            dataInicio:
              true,

            dataFim:
              true,

            inscricaoInicio:
              true,

            inscricaoFim:
              true,
          },
        })
      : null;

  if (
    aulaIdRecebido &&
    !aulaExistentePorId
  ) {
    throw new Error(
      "A aula ao vivo informada não foi encontrada."
    );
  }

  if (aulaExistentePorId) {
    const pertenceAoItem =
      metodologiaAvulsaId
        ? (
            aulaExistentePorId
              .metodologiaAvulsaId ===
              metodologiaAvulsaId &&
            aulaExistentePorId
              .estruturaAvulsaId ===
              estruturaAvulsaId &&
            aulaExistentePorId
              .itemAvulsaId ===
              itemCriadoId
          )
        : (
            aulaExistentePorId
              .metodologiaId ===
              metodologiaId &&
            aulaExistentePorId
              .estruturaId ===
              estruturaId &&
            aulaExistentePorId
              .itemId ===
              itemCriadoId
          );

    if (!pertenceAoItem) {
      throw new Error(
        "A aula ao vivo informada não pertence a este item da metodologia."
      );
    }
  }

  type AulaContextoExistente = {
    contextoKind:
      string | null;

    contextoTipo:
      unknown;

    contextoPerfilId:
      string | null;

    contextoOrganizacaoId:
      string | null;

    contextoLegacyOrganizationId:
      string | null;
  };

  const validarContextoDaAulaExistente = (
    aula:
      AulaContextoExistente |
      null |
      undefined
  ) => {
    if (!aula) {
      return;
    }

    const aulaTemContextoSalvo =
      Boolean(
        aula.contextoKind ||
        aula.contextoTipo ||
        aula.contextoPerfilId ||
        aula.contextoOrganizacaoId ||
        aula.contextoLegacyOrganizationId
      );

    if (!aulaTemContextoSalvo) {
      throw Object.assign(
        new Error(
          "Esta live possui dados de contexto antigos que precisam ser regularizados antes da edição."
        ),
        {
          status: 409,
          code: "LIVE_CONTEXTO_INCONSISTENTE",
        }
      );
    }

    let mesmoContexto =
      false;

    if (
      contextoData.contextoKind ===
      "PERSONAL"
    ) {
      mesmoContexto =
        aula.contextoKind ===
          "PERSONAL" &&
        String(
          aula.contextoTipo ??
          ""
        ) ===
          String(
            contextoData
              .contextoTipo ??
            ""
          ) &&
        String(
          aula.contextoPerfilId ??
          ""
        ) ===
          String(
            contextoData
              .contextoPerfilId ??
            ""
          );
    } else {
      const mesmoOrganizationId =
        Boolean(
          contextoData
            .contextoOrganizacaoId &&
          aula.contextoOrganizacaoId &&
          String(
            contextoData
              .contextoOrganizacaoId
          ) ===
            String(
              aula.contextoOrganizacaoId
            )
        );

      const mesmoLegacyId =
        Boolean(
          contextoData
            .contextoLegacyOrganizationId &&
          aula
            .contextoLegacyOrganizationId &&
          String(
            contextoData
              .contextoLegacyOrganizationId
          ) ===
            String(
              aula
                .contextoLegacyOrganizationId
            )
        );

      mesmoContexto =
        aula.contextoKind ===
          "ORGANIZATION" &&
        String(
          aula.contextoTipo ??
          ""
        ) ===
          String(
            contextoData
              .contextoTipo ??
            ""
          ) &&
        (
          mesmoOrganizationId &&
          mesmoLegacyId
        );
    }

    if (!mesmoContexto) {
      throw new Error(
        "Altere para o perfil ou organização que criou esta aula ao vivo antes de editá-la."
      );
    }
  };

  validarContextoDaAulaExistente(
    aulaExistentePorId
  );

  const dataInicioRaw =
    aulaPayload.dataInicio ||
    aulaExistentePorId?.dataInicio ||
    null;

  const dataInicio = parseDataAulaAoVivo(
    dataInicioRaw,
    `A aula ao vivo "${tituloItem}" precisa ter data de início`
  );

  const dataFimRaw =
    aulaPayload.dataFim !== undefined && aulaPayload.dataFim !== null && aulaPayload.dataFim !== ""
      ? aulaPayload.dataFim
      : aulaExistentePorId?.dataFim || null;

  const dataFim = parseDataAulaAoVivoOpcional(
    dataFimRaw,
    `A data final da aula ao vivo "${tituloItem}"`
  );

  if (dataFim && Number.isNaN(dataFim.getTime())) {
    throw new Error(`A data final da aula ao vivo "${tituloItem}" é inválida.`);
  }

  if (dataFim && dataFim <= dataInicio) {
    throw new Error(`A data final da aula ao vivo "${tituloItem}" precisa ser maior que a data de início.`);
  }

  const inscricaoInicioRaw =
    aulaPayload.inscricaoInicio !== undefined &&
    aulaPayload.inscricaoInicio !== null &&
    aulaPayload.inscricaoInicio !== ""
      ? aulaPayload.inscricaoInicio
      : aulaExistentePorId?.inscricaoInicio || null;

  const inscricaoFimRaw =
    aulaPayload.inscricaoFim !== undefined &&
    aulaPayload.inscricaoFim !== null &&
    aulaPayload.inscricaoFim !== ""
      ? aulaPayload.inscricaoFim
      : aulaExistentePorId?.inscricaoFim || null;

  const inscricaoInicio = parseDataAulaAoVivoOpcional(
    inscricaoInicioRaw,
    `O início das inscrições da aula ao vivo "${tituloItem}"`
  );

  const inscricaoFim = parseDataAulaAoVivoOpcional(
    inscricaoFimRaw,
    `O fim das inscrições da aula ao vivo "${tituloItem}"`
  );

  if (inscricaoInicio && Number.isNaN(inscricaoInicio.getTime())) {
    throw new Error(`O início das inscrições da aula ao vivo "${tituloItem}" é inválido.`);
  }

  if (inscricaoFim && Number.isNaN(inscricaoFim.getTime())) {
    throw new Error(`O fim das inscrições da aula ao vivo "${tituloItem}" é inválido.`);
  }

  if (inscricaoInicio && inscricaoFim && inscricaoFim <= inscricaoInicio) {
    throw new Error(`O fim das inscrições da aula ao vivo "${tituloItem}" precisa ser depois do início.`);
  }

  if (inscricaoFim && dataInicio <= inscricaoFim) {
    throw new Error(`A aula ao vivo "${tituloItem}" precisa começar depois do fim das inscrições.`);
  }

  if (inscricaoInicio && !inscricaoFim) {
    throw new Error(`Informe também o fim das inscrições da aula ao vivo "${tituloItem}".`);
  }

  if (!inscricaoInicio && inscricaoFim) {
    throw new Error(`Informe também o início das inscrições da aula ao vivo "${tituloItem}".`);
  }

  const data: any = {
    titulo: asNullableString(aulaPayload.titulo) || tituloItem,
    descricao: asNullableString(aulaPayload.descricao) || descricaoItem || null,
    dataInicio,
    dataFim,
    inscricaoInicio,
    inscricaoFim,
    chatAtivo: aulaPayload.chatAtivo !== false,
    gravacaoAtiva: aulaPayload.gravacaoAtiva !== false,
    duracaoMin,
    thumbUrl,
    convidadoUsuarioId: asNullableString(aulaPayload.convidadoUsuarioId),
    convidadoNome: asNullableString(aulaPayload.convidadoNome),
    convidadoDescricao: asNullableString(aulaPayload.convidadoDescricao),
  };

  if (metodologiaId && estruturaId) {
    data.metodologiaId = metodologiaId;
    data.estruturaId = estruturaId;
    data.itemId = itemCriadoId;
  }

  if (metodologiaAvulsaId && estruturaAvulsaId) {
    data.metodologiaAvulsaId = metodologiaAvulsaId;
    data.estruturaAvulsaId = estruturaAvulsaId;
    data.itemAvulsaId = itemCriadoId;
  }

  let aula: AulaAoVivo | null = null;
  let aulaAntes: AulaAoVivo | null = null;

  if (aulaPayload.id && aulaExistentePorId?.id) {
    await tx.$queryRaw`
      SELECT "id"
      FROM "AulaAoVivo"
      WHERE "id" = ${aulaExistentePorId.id}
      FOR UPDATE
    `;

    aulaAntes =
      await tx.aulaAoVivo.findUniqueOrThrow({
        where: {
          id: aulaExistentePorId.id,
        },
      });

    validarContextoDaAulaExistente(
      aulaAntes
    );

    aula = await tx.aulaAoVivo.update({
      where: {
        id: aulaExistentePorId.id,
        arquivadoEm: null,
        status: "AGENDADA",
        iniciouEm: null,
      },
      data,
    });
  }

  if (!aula) {
    const aulaExistentePorItem = await tx.aulaAoVivo.findFirst({
      where: metodologiaAvulsaId
        ? { itemAvulsaId: itemCriadoId }
        : { itemId: itemCriadoId },
      select: {
        id:
          true,

        contextoKind:
          true,

        contextoTipo:
          true,

        contextoPerfilId:
          true,

        contextoOrganizacaoId:
          true,

        contextoLegacyOrganizationId:
          true,
      },
    });

    if (aulaExistentePorItem?.id) {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${aulaExistentePorItem.id}
        FOR UPDATE
      `;

      aulaAntes =
        await tx.aulaAoVivo.findUniqueOrThrow({
          where: {
            id: aulaExistentePorItem.id,
          },
        });

      validarContextoDaAulaExistente(
        aulaAntes
      );

      aula = await tx.aulaAoVivo.update({
        where: {
          id: aulaExistentePorItem.id,
          arquivadoEm: null,
          status: "AGENDADA",
          iniciouEm: null,
        },
        data,
      });
    }
  }

  if (!aula) {
    aula =
      await tx.aulaAoVivo.create({
        data: {
          ...data,
          status: "AGENDADA",
          replayDisponivel: false,

          criadorUsuarioId:
            userId,

          ...contextoData,
        },
      });
  }

  if (!aula) {
    throw new Error(
      "Não foi possível criar ou atualizar a aula ao vivo."
    );
  }

  const aulaSalva = aula;

  const convidadosNormalizados =
    normalizarConvidadosEvento(
      aulaPayload.convidados
    );

  if (
    convidadosNormalizados !== undefined
  ) {
    const convidadosAnteriores =
      await tx.aulaAoVivoConvidado.findMany({
        where: {
          aulaAoVivoId: aulaSalva.id,
        },

        select: {
          usuarioId: true,
        },
      });

    const idsAnteriores = new Set<string>(
      convidadosAnteriores
        .map(
          (convidado: {
            usuarioId: string | null;
          }) => convidado.usuarioId
        )
        .filter(
          (id: string | null): id is string =>
            Boolean(id)
        )
    );

    await validarUsuariosConvidados(
      tx,
      convidadosNormalizados,
      idsAnteriores
    );

    await tx.aulaAoVivoConvidado.deleteMany({
      where: {
        aulaAoVivoId: aulaSalva.id,
      },
    });

    if (convidadosNormalizados.length > 0) {
      await tx.aulaAoVivoConvidado.createMany({
        data: convidadosNormalizados.map(
          convidado => ({
            aulaAoVivoId: aulaSalva.id,

            usuarioId: convidado.usuarioId,

            nome: convidado.nome,

            descricao: convidado.descricao,

            ordem: convidado.ordem,
          })
        ),
      });
    }
  }

  if (aulaAntes) {
    const organizador =
      await tx.usuario.findUnique({
        where: {
          id: userId,
        },

        select: {
          nome: true,
        },
      });

    const ids =
      await registrarNotificacoesAlteracaoTx(
        tx,
        {
          aulaId: aulaSalva.id,
          actorId: userId,
          titulo: aulaSalva.titulo,
          organizador:
            organizador?.nome ||
            "organizador da aula",
          anterior: aulaAntes,
          atual: aulaSalva,
        }
      );

    notificacoesIds.push(...ids);
  }

  return aulaSalva;
}

async function validarMetodologiaDoCriador(
  metodologiaId: string,
  userId: string
) {
  const metodologia =
    await prisma.metodologia.findUnique({
      where: {
        id: metodologiaId,
      },
      select: {
        id: true,
        criadorUsuarioId: true,
        tipo: true,
        estruturaTipo: true,
        ativo: true,
        geraBadge: true,
        geraCertificado: true,
        clubeId: true,
        escolinhaId: true,
        federacaoId: true,
        marcaId: true,
      },
    });

  if (!metodologia) {
    return {
      erro: {
        status: 404,
        message: "Metodologia não encontrada.",
      },
    };
  }

  const isAdmin = await isAdminUser(userId);

  if (isAdmin) {
    return { metodologia };
  }

  const pertenceAOrganizacao = Boolean(
    metodologia.clubeId ||
    metodologia.escolinhaId ||
    metodologia.federacaoId ||
    metodologia.marcaId
  );

  if (!pertenceAOrganizacao) {
    const contextoPessoal = await getActiveContext(userId);

    if (
      metodologia.criadorUsuarioId === userId &&
      contextoPessoal?.kind === "PERSONAL"
    ) {
      return { metodologia };
    }

    return {
      erro: {
        status: 403,
        message: "Sem permissão para gerenciar esta metodologia pessoal.",
      },
    };
  }

  const contexto =
    await getActiveContext(userId);

  if (
    contexto?.kind !== "ORGANIZATION" ||
    !contexto.organizationId ||
    !contexto.legacyOrganizationId
  ) {
    return {
      erro: {
        status: 403,
        message: "Sem permissão.",
      },
    };
  }

  const podeGerenciar =
    await canPermission(
      userId,
      "GERENCIAR_ORGANIZACAO"
    );

  if (!podeGerenciar) {
    return {
      erro: {
        status: 403,
        message: "Sem permissão.",
      },
    };
  }

  const legacyId = contexto.legacyOrganizationId;

  const pertenceOrganizacao =
    (
      contexto.organizationType === "CLUBE" &&
      metodologia.clubeId === legacyId
    ) ||
    (
      contexto.organizationType === "ESCOLA" &&
      metodologia.escolinhaId === legacyId
    ) ||
    (
      contexto.organizationType === "MARCA" &&
      metodologia.marcaId === legacyId
    ) ||
    (
      contexto.organizationType === "FEDERACAO" &&
      metodologia.federacaoId === legacyId
    );

  if (!pertenceOrganizacao) {
    return {
      erro: {
        status: 403,
        message:
          "Você não tem permissão para gerenciar esta metodologia.",
      },
    };
  }

  return { metodologia };
}

async function validarMetodologiaAvulsaDoCriador(
  metodologiaAvulsaId: string,
  userId: string
) {
  const metodologia =
    await prisma.metodologiaAvulsa.findUnique({
      where: {
        id: metodologiaAvulsaId,
      },
      select: {
        id: true,
        criadorUsuarioId: true,
        clubeId: true,
        escolinhaId: true,
        federacaoId: true,
        marcaId: true,
      },
    });

  if (!metodologia) {
    return {
      erro: {
        status: 404,
        message: "Metodologia avulsa não encontrada.",
      },
    };
  }

  const isAdmin = await isAdminUser(userId);

  if (isAdmin) {
    return { metodologia };
  }

  const contexto = await getActiveContext(userId);
  const pertenceAOrganizacao =
    Boolean(
      metodologia.clubeId ||
      metodologia.escolinhaId ||
      metodologia.federacaoId ||
      metodologia.marcaId
    );

  if (!pertenceAOrganizacao) {
    if (
      metodologia.criadorUsuarioId === userId &&
      contexto?.kind === "PERSONAL"
    ) {
      return { metodologia };
    }

    return {
      erro: {
        status: 403,
        message: "Sem permissão.",
      },
    };
  }

  if (
    contexto?.kind !== "ORGANIZATION" ||
    !contexto.organizationId ||
    !contexto.legacyOrganizationId
  ) {
    return {
      erro: {
        status: 403,
        message: "Selecione a organização proprietária.",
      },
    };
  }

  const legacyId = contexto.legacyOrganizationId;

  const mesmaOrganizacao =
    (
      contexto.organizationType === "CLUBE" &&
      metodologia.clubeId === legacyId
    ) ||
    (
      contexto.organizationType === "ESCOLA" &&
      metodologia.escolinhaId === legacyId
    ) ||
    (
      contexto.organizationType === "MARCA" &&
      metodologia.marcaId === legacyId
    ) ||
    (
      contexto.organizationType === "FEDERACAO" &&
      metodologia.federacaoId === legacyId
    );

  if (!mesmaOrganizacao) {
    return {
      erro: {
        status: 403,
        message:
          "Esta metodologia não pertence à organização ativa.",
      },
    };
  }

  const podeGerenciar = await canPermission(
    userId,
    "GERENCIAR_ORGANIZACAO"
  );

  if (!podeGerenciar) {
    return {
      erro: {
        status: 403,
        message:
          "Você não possui permissão para gerenciar esta metodologia.",
      },
    };
  }

  return { metodologia };
}

async function recalcularStatusMetodologiaAssinante(metodologiaId: string, usuarioId: string) {
  // Serializa o recálculo junto com as conclusões de itens da mesma assinatura.
  // O bloqueio precisa acontecer ANTES de ler o JSON a ser atualizado.
  const resultado = await prisma.$transaction(async (tx) => {
    const assinaturaId = await tx.metodologiaAssinante.findUnique({
      where: { metodologiaId_usuarioId: { metodologiaId, usuarioId } },
      select: { id: true },
    });
    if (!assinaturaId) return null;

    await tx.$queryRaw`
      SELECT "id" FROM "MetodologiaAssinante"
      WHERE "id" = ${assinaturaId.id} FOR UPDATE
    `;

    const assinatura = await tx.metodologiaAssinante.findUniqueOrThrow({
      where: { id: assinaturaId.id },
      select: { id: true, progresso: true, status: true, concluiuEm: true },
    });

    const [totalItens, totalConcluidos, todasEstruturas] = await Promise.all([
      tx.metodologiaEstruturaItem.count({
        where: { estrutura: { metodologiaId }, publicado: true },
      }),
      tx.metodologiaProgressoEstrutura.count({
        where: {
          metodologiaAssinanteId: assinatura.id,
          status: MetodologiaProgressoStatus.CONCLUIDA,
        },
      }),
      tx.metodologiaEstrutura.count({
        where: { metodologiaId, ativo: true },
      }),
    ]);

    const payload: any =
      assinatura.progresso &&
      typeof assinatura.progresso === "object" &&
      !Array.isArray(assinatura.progresso)
        ? { ...(assinatura.progresso as any) }
        : {};
    payload.totalItens = totalItens;
    payload.estruturasConcluidas = totalConcluidos;

    const concluiuTudo =
      todasEstruturas > 0 && totalConcluidos >= todasEstruturas;
    const primeiraConclusao = concluiuTudo && !assinatura.concluiuEm;
    const updated = await tx.metodologiaAssinante.update({
      where: { id: assinatura.id },
      data: {
        progresso: payload,
        pontosGanhos: Number(payload.pontosGanhos ?? 0),
        status: concluiuTudo
          ? MetodologiaAssinaturaStatus.CONCLUIDA
          : assinatura.status,
        concluiuEm: concluiuTudo
          ? (assinatura.concluiuEm ?? new Date())
          : assinatura.concluiuEm,
      },
    });
    return { updated, concluiuTudo, primeiraConclusao };
  });

  if (!resultado) return null;
  // Conquistas, certificado e atividade ficam fora do lock.
  if (resultado.concluiuTudo) {
    const metodologia = await prisma.metodologia.findUnique({
      where: { id: metodologiaId },
      select: {
        id: true, titulo: true, capaUrl: true,
        geraBadge: true, geraCertificado: true,
      },
    });
    if (metodologia?.geraBadge) {
      await unlockConquistaMetodologia(usuarioId, metodologiaId).catch(() => null);
    }
    if (metodologia?.geraCertificado) {
      await emitirCertificadoMetodologia({ usuarioId, metodologiaId }).catch(() => null);
    }
    if (resultado.primeiraConclusao) {
      await prisma.atividadeRecente.create({
        data: {
          usuarioId,
          tipo: "Metodologia",
          titulo: `Metodologia concluída: ${metodologia?.titulo || "Metodologia"}`,
          imagemUrl: metodologia?.capaUrl ?? null,
          link: `/learning/${metodologiaId}`,
        },
      }).catch(() => null);
    }
  }
  return resultado.updated;
}

function assinaturaDaAcesso(a: any) {
  if (!a) return false;

  const statusOk =
    a.status === MetodologiaAssinaturaStatus.ATIVA ||
    a.status === MetodologiaAssinaturaStatus.CONCLUIDA;

  if (!statusOk) return false;
  if (a.expiraEm && new Date(a.expiraEm) <= new Date()) return false;

  return true;
}

function isPlanoMetodologiaAvulsa(plano: string | null | undefined) {
  const p = String(plano || "").toUpperCase();
  return p.startsWith("METODOLOGIA_AVULSA:");
}

function isPlanoMetodologiaLearning(plano: string | null | undefined) {
  const p = String(plano || "").toUpperCase();
  return p.startsWith("METODOLOGIA:");
}

function metodologiaLimitFromPlano(plano: string | null | undefined): number {
  const p = String(plano || "").toUpperCase();

  if (isPlanoMetodologiaAvulsa(p)) return 0;

  if (p === "ATLETA_LEARNING_1") return 1;
  if (p === "PROFESSOR_LEARNING_1") return 1;

  if (p === "ATLETA_LEARNING_3") return 3;
  if (p === "PROFESSOR_LEARNING_3") return 3;
  if (p === "ORGANIZACOES_LEARNING_3") return 3;
  if (p === "LEARNING_3") return 3;
  return 0;
}

function assinaturaPrincipalTemAcesso(
  assinatura: any
) {
  if (
    !assinatura ||
    assinatura.ativo !== true
  ) {
    return false;
  }

  const status = String(
    assinatura.status || ""
  )
    .trim()
    .toUpperCase();

  if (
    status !== "ATIVA" &&
    status !== "TRIAL" &&
    status !== "CANCELADA"
  ) {
    return false;
  }

  const fimRaw =
    status === "TRIAL"
      ? (
          assinatura.trialEndsAt ??
          assinatura.renovaEm
        )
      : assinatura.renovaEm;

  if (fimRaw) {
    const fim =
      new Date(fimRaw);

    if (
      !Number.isNaN(
        fim.getTime()
      ) &&
      fim <= new Date()
    ) {
      return false;
    }
  }

  return true;
}

function pickPrincipalAssinatura(
  assinaturas: any[]
) {
  const isMetodo =
    (a: any) =>
      isPlanoMetodologiaLearning(
        a?.plano
      ) ||
      isPlanoMetodologiaAvulsa(
        a?.plano
      );

  return (
    assinaturas.find(
      (a) =>
        !isMetodo(a) &&
        assinaturaPrincipalTemAcesso(
          a
        )
    ) ?? null
  );
}

async function getPermissaoCriacaoMetodologia(
  userId: string,
) {
  const [
    usuario,
    podeCriar,
  ] =
    await Promise.all([
      prisma.usuario.findUnique({
        where: {
          id: userId,
        },

        select: {
          id: true,
          tipo: true,
          parceiro: true,

          creator: {
            select: {
              id: true,
              ativo: true,
            },
          },
        },
      }),

      canPermission(
        userId,
        "PUBLICAR_METODOLOGIA",
      ),
    ]);

  const tipo =
    String(
      usuario?.tipo || "",
    )
      .toLowerCase()
      .trim();

  return {
    podeCriar,

    ehProfessorParceiro:
      tipo === "professor"
        ? usuario?.parceiro ===
          true
        : false,

    temCreatorAtivo:
      usuario?.creator?.ativo ===
      true,

    temPlanoElegivel:
      false,

    planoPrincipal:
      null,

    motivoBloqueio:
      podeCriar
        ? null
        : "Seu perfil ativo não possui permissão para publicar metodologias.",

    planosPermitidos: [],
  };
}

async function anexarCountsEstruturaPorMetodologia(ids: string[]) {
  const out: Record<
    string,
    {
      treinoCount: number;
      videoCount: number;
      aulaCount: number;
      aulaAoVivoCount: number;
      materialCount: number;
      desafioCount: number;
      estruturaCount: number;
    }
  > = {};

  if (!ids.length) return out;

  const [estruturas, itens] = await Promise.all([
    prisma.metodologiaEstrutura.findMany({
      where: {
        metodologiaId: { in: ids },
        ativo: true,
      },
      select: { id: true, metodologiaId: true },
    }),
    prisma.metodologiaEstruturaItem.findMany({
      where: {
        publicado: true,
        estrutura: {
          metodologiaId: { in: ids },
          ativo: true,
        },
      },
      select: {
        tipo: true,
        estrutura: {
          select: {
            metodologiaId: true,
          },
        },
      },
    }),
  ]);

  for (const id of ids) {
    out[id] = {
      treinoCount: 0,
      videoCount: 0,
      aulaCount: 0,
      aulaAoVivoCount: 0,
      materialCount: 0,
      desafioCount: 0,
      estruturaCount: 0,
    };
  }

  for (const e of estruturas) {
    if (!out[e.metodologiaId]) continue;
    out[e.metodologiaId].estruturaCount++;
  }

  for (const it of itens) {
    const metodologiaId = it.estrutura.metodologiaId;
    if (!out[metodologiaId]) continue;

    if (it.tipo === MetodologiaItemTipo.TREINO) out[metodologiaId].treinoCount++;
    if (it.tipo === MetodologiaItemTipo.VIDEO) out[metodologiaId].videoCount++;
    if (it.tipo === MetodologiaItemTipo.AULA) out[metodologiaId].aulaCount++;
    if (it.tipo === MetodologiaItemTipo.AULA_AO_VIVO) out[metodologiaId].aulaAoVivoCount++;
    if (it.tipo === MetodologiaItemTipo.MATERIAL) out[metodologiaId].materialCount++;
    if (it.tipo === MetodologiaItemTipo.DESAFIO) out[metodologiaId].desafioCount++;
  }

  return out;
}

export async function listMetodologias(req: Request, res: Response) {
  try {
    const criadorUsuarioId = (req.query.criadorUsuarioId as string) || undefined;

    const items = await prisma.metodologia.findMany({
      where: criadorUsuarioId ? { criadorUsuarioId } : undefined,
      orderBy: { criadoEm: "desc" },
      include: {
        criadorUsuario: { select: { id: true, nome: true, foto: true, parceiro: true } },
        _count: { select: { assinantes: true, estruturas: true } },
      },
    });

    return res.json({ items });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar metodologias.");
  }
}

export async function getMetodologiaById(req: Request, res: Response) {
  try {
    const { id } = req.params;

    const userId = getUserId(req);

    const assinatura = userId
      ? await prisma.metodologiaAssinante.findUnique({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId: id,
              usuarioId: userId,
            },
          },
        })
      : null;

    const item = await prisma.metodologia.findUnique({
      where: { id },
      include: {
        criadorUsuario: { select: { id: true, nome: true, foto: true, parceiro: true } },
        estruturas: {
          orderBy: { ordem: "asc" },
          include: {
            itens: {
              orderBy: { ordem: "asc" },
              include: {
                treinoProgramado: {
                  select: {
                    id: true,
                    nome: true,
                    codigo: true,
                    imagemUrl: true,
                    nivel: true,
                    categoria: true,
                    pontuacao: true,
                    duracao: true,
                    objetivo: true,
                    tipoTreino: true,
                  },
                },

                aulaAoVivo: {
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
                      },
                    },
                  },
                },
              },
            },
          },
        },
        _count: { select: { assinantes: true, estruturas: true } },
      },
    });

    if (!item) return res.status(404).json({ message: "Metodologia não encontrada." });
        item.estruturas = item.estruturas.map((e: any) => {
      const { inicio, fim } = calcularDatasExecucao(e, assinatura);

      return {
        ...e,
        dataInicioCalculada: inicio,
        dataFimCalculada: fim,
      };
    });
    return res.json({ item });
  } catch (e: any) {
    return sendError(res, e, "Erro ao buscar metodologia.");
  }
}

export async function createMetodologia(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const permissaoCriacao = await getPermissaoCriacaoMetodologia(userId);

    if (!permissaoCriacao.podeCriar) {
      return res.status(403).json({
        code: "CRIACAO_METODOLOGIA_BLOQUEADA",
        message: "Apenas professor, clube, escolinha ou admin podem criar metodologias.",
        detalhes: permissaoCriacao,
      });
    }

    const {
      titulo,
      descricao,
      capaUrl,
      publicoAlvo,
      categorias,
      nivel,
      tipo,
      estruturaTipo,
      area,
      geraBadge,
      geraCertificado,
      totalSemanas,
    } = req.body || {};

    if (!titulo || typeof titulo !== "string") {
      return res.status(400).json({ message: "Título é obrigatório." });
    }

    const tituloTrim = titulo.trim();

    const metodologiaComMesmoNome = await prisma.metodologia.findFirst({
      where: {
        titulo: {
          equals: tituloTrim,
          mode: "insensitive",
        },
        criadorUsuarioId: userId,
      },
      select: { id: true, titulo: true },
    });

    if (metodologiaComMesmoNome) {
      return res.status(400).json({
        message: `Você já possui uma metodologia com o nome "${tituloTrim}". Escolha outro nome.`,
      });
    }

    if (!tipo || !Object.values(MetodologiaTipo).includes(tipo)) {
      return res.status(400).json({ message: "tipo inválido." });
    }

    if (!estruturaTipo || !Object.values(MetodologiaEstruturaTipo).includes(estruturaTipo)) {
      return res.status(400).json({ message: "estruturaTipo inválido." });
    }

    if (
      tipo === MetodologiaTipo.TRILHAS_TREINO &&
      estruturaTipo !== MetodologiaEstruturaTipo.TRILHA
    ) {
      return res.status(400).json({
        message: "Metodologia de trilhas de treino deve usar estruturaTipo=TRILHA.",
      });
    }

    if (
      tipo === MetodologiaTipo.CURSO_FORMACAO &&
      estruturaTipo !== MetodologiaEstruturaTipo.MODULO
    ) {
      return res.status(400).json({
        message: "Metodologia de curso/formação deve usar estruturaTipo=MODULO.",
      });
    }

    const autorContexto =
      await resolverAutorContextoMetodologia(
        userId
      );

    let publicoAlvoFinal: MetodologiaPublicoAlvo = MetodologiaPublicoAlvo.AMBOS;

    if (publicoAlvo !== undefined && publicoAlvo !== null && String(publicoAlvo).trim() !== "") {
      const raw = String(publicoAlvo).toUpperCase().trim();
      const ok = (Object.values(MetodologiaPublicoAlvo) as string[]).includes(raw);
      if (!ok) {
        return res.status(400).json({
          message: "publicoAlvo inválido",
          recebido: publicoAlvo,
          esperado: Object.values(MetodologiaPublicoAlvo),
        });
      }
      publicoAlvoFinal = raw as MetodologiaPublicoAlvo;
    }

    const created = await prisma.metodologia.create({
      data: {
        titulo: titulo.trim(),
        descricao: typeof descricao === "string" ? descricao.trim() : null,
        capaUrl: typeof capaUrl === "string" ? capaUrl.trim() : null,
        nivel: nivel ?? undefined,
        categorias: Array.isArray(categorias) ? categorias : undefined,
        publicoAlvo: publicoAlvoFinal,
        criadorUsuarioId: userId,
        professorId:
          autorContexto.professorId ??
          undefined,
        clubeId:
          autorContexto.clubeId ??
          undefined,
        escolinhaId:
          autorContexto.escolinhaId ??
          undefined,
        federacaoId:
          autorContexto.federacaoId ??
          undefined,
        marcaId:
          autorContexto.marcaId ??
          undefined,
        ativo: false,
        tipo,
        estruturaTipo,
        area: area ?? null,
        geraBadge: !!geraBadge,
        geraCertificado: !!geraCertificado,
        totalSemanas: totalSemanas ?? null,
      },
      include: { _count: { select: { assinantes: true, estruturas: true } } },
    });

    try {
      await ensureConquistaTemplateMetodologia(created.id);
      await syncTemplatesMetodologiasProfissionais();
    } catch (e) {
      console.error("Falha ao sync template de conquista da metodologia:", e);
    }

    try {
      await prisma.atividadeRecente.create({
        data: {
          usuarioId: userId,
          tipo: "Metodologia",
          titulo: `Nova metodologia: ${created.titulo}`,
          imagemUrl: created.capaUrl ?? null,
          link: `/metodologias/${created.id}`,
        },
      });
    } catch (e) {
      console.error("Falha ao criar AtividadeRecente da metodologia:", e);
    }

    return res.status(201).json({ item: created });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar metodologia.");
  }
}

export async function updateMetodologia(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const { id } = req.params;
    const {
      titulo,
      descricao,
      capaUrl,
      totalSemanas,
      ativo,
      nivel,
      categorias,
      publicoAlvo,
      tipo,
      estruturaTipo,
      area,
      geraBadge,
      geraCertificado,
      estruturas
    } = req.body || {};

    const current = await prisma.metodologia.findUnique({ where: { id } });
    if (!current) return res.status(404).json({ message: "Metodologia não encontrada." });

    const validacao = await validarMetodologiaDoCriador(id, userId);

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    let publicoAlvoUpdate: MetodologiaPublicoAlvo | undefined = undefined;

    if (publicoAlvo !== undefined) {
      const raw = String(publicoAlvo).toUpperCase().trim();
      const ok = (Object.values(MetodologiaPublicoAlvo) as string[]).includes(raw);
      if (!ok) {
        return res.status(400).json({
          message: "publicoAlvo inválido",
          recebido: publicoAlvo,
          esperado: Object.values(MetodologiaPublicoAlvo),
        });
      }
      publicoAlvoUpdate = raw as MetodologiaPublicoAlvo;
    }

    const capaUrlUpdate =
      capaUrl === null
        ? null
        : typeof capaUrl === "string"
          ? (capaUrl.trim() ? capaUrl.trim() : null)
          : undefined;

    const capaAntigaParaExcluir =
      capaUrlUpdate !== undefined &&
      current.capaUrl &&
      current.capaUrl !== capaUrlUpdate &&
      current.capaUrl.includes("amazonaws.com")
        ? current.capaUrl
        : null;

    if (typeof titulo === "string" && titulo.trim()) {
      const tituloTrim = titulo.trim();

      const metodologiaComMesmoNome = await prisma.metodologia.findFirst({
        where: {
          id: { not: id },
          titulo: {
            equals: tituloTrim,
            mode: "insensitive",
          },
          criadorUsuarioId: userId,
        },
        select: { id: true, titulo: true },
      });

      if (metodologiaComMesmoNome) {
        return res.status(400).json({
          message: `Você já possui uma metodologia com o nome "${tituloTrim}". Escolha outro nome.`,
        });
      }
    }

    const notificacoesIds: string[] = [];

    const updated = await prisma.$transaction(async (tx) => {
      const metodologiaAtualizada = await tx.metodologia.update({
        where: { id },
        data: {
          titulo: typeof titulo === "string" ? titulo.trim() : undefined,
          descricao: typeof descricao === "string" ? descricao.trim() : undefined,
          capaUrl: capaUrlUpdate,
          totalSemanas: typeof totalSemanas === "number" ? totalSemanas : undefined,
          nivel: nivel ?? undefined,
          categorias: Array.isArray(categorias) ? categorias : undefined,
          ...(publicoAlvoUpdate !== undefined ? { publicoAlvo: publicoAlvoUpdate } : {}),
          ...(tipo !== undefined ? { tipo } : {}),
          ...(estruturaTipo !== undefined ? { estruturaTipo } : {}),
          ...(area !== undefined ? { area } : {}),
          ...(geraBadge !== undefined ? { geraBadge: !!geraBadge } : {}),
          ...(geraCertificado !== undefined ? { geraCertificado: !!geraCertificado } : {}),
        },
      });

      if (Array.isArray(estruturas)) {
        const estruturasAtuais = await tx.metodologiaEstrutura.findMany({
          where: { metodologiaId: id },
          select: { id: true },
        });

        const idsEstruturasAtuais = estruturasAtuais.map((e) => e.id);
        const idsEstruturasPayload = estruturas
          .map((e: any) => e.id)
          .filter(Boolean);

        const estruturasRemover = idsEstruturasAtuais.filter(
          (oldId) => !idsEstruturasPayload.includes(oldId)
        );

          if (estruturasRemover.length) {
            await impedirExclusaoFisicaDeLive(tx, {
              OR: [
                {
                  estruturaId: {
                    in: estruturasRemover,
                  },
                },
                {
                  item: {
                    is: {
                      estruturaId: {
                        in: estruturasRemover,
                      },
                    },
                  },
                },
              ],
            });

            await tx.metodologiaEstrutura.deleteMany({
            where: {
              id: { in: estruturasRemover },
              metodologiaId: id,
            },
          });
        }

        for (let i = 0; i < estruturas.length; i++) {
          const estrutura = estruturas[i];

          let estruturaId = estrutura?.id;

          if (estruturaId) {
            await tx.metodologiaEstrutura.update({
              where: { id: estruturaId },
              data: {
                titulo: String(estrutura?.titulo ?? "").trim(),
                descricao: asNullableString(estrutura?.descricao),
                objetivo: asNullableString(estrutura?.objetivo),
                tipo: estruturaTipo ?? current.estruturaTipo,
                ordem: Number(estrutura?.ordem ?? i + 1),
                duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
                treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
                quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
                modoExecucao: estrutura?.modoExecucao ?? null,
                pontosPorItem: (estruturaTipo ?? current.estruturaTipo) === "TRILHA" ? 5 : null,
                bonusConsistencia: (estruturaTipo ?? current.estruturaTipo) === "TRILHA" ? 10 : null,
                bonusFinal: (estruturaTipo ?? current.estruturaTipo) === "TRILHA" ? 15 : null,
                prazoInicio: estrutura?.prazoInicio ? new Date(estrutura.prazoInicio) : null,
                prazoFinal: estrutura?.prazoFinal ? new Date(estrutura.prazoFinal) : null,
                percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
                permiteAtraso: asBool(estrutura?.permiteAtraso, true),
                ativo: asBool(estrutura?.ativo, true),
              },
            });
          } else {
            const novaEstrutura = await tx.metodologiaEstrutura.create({
              data: {
                metodologiaId: id,
                titulo: String(estrutura?.titulo ?? "").trim(),
                descricao: asNullableString(estrutura?.descricao),
                objetivo: asNullableString(estrutura?.objetivo),
                tipo: estruturaTipo ?? current.estruturaTipo,
                ordem: Number(estrutura?.ordem ?? i + 1),
                duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
                treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
                quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
                modoExecucao: estrutura?.modoExecucao ?? null,
                pontosPorItem: (estruturaTipo ?? current.estruturaTipo) === "TRILHA" ? 5 : null,
                bonusConsistencia: (estruturaTipo ?? current.estruturaTipo) === "TRILHA" ? 10 : null,
                bonusFinal: (estruturaTipo ?? current.estruturaTipo) === "TRILHA" ? 15 : null,
                prazoInicio: estrutura?.prazoInicio ? new Date(estrutura.prazoInicio) : null,
                prazoFinal: estrutura?.prazoFinal ? new Date(estrutura.prazoFinal) : null,
                percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
                permiteAtraso: asBool(estrutura?.permiteAtraso, true),
                ativo: asBool(estrutura?.ativo, true),
              },
            });

            estruturaId = novaEstrutura.id;
          }

          const itensExistentes = await tx.metodologiaEstruturaItem.findMany({
            where: { estruturaId },
            select: { id: true },
          });

          const idsItensExistentes = itensExistentes.map((it) => it.id);
          const itensPayload = Array.isArray(estrutura?.itens) ? estrutura.itens : [];
          const idsItensPayload = itensPayload.map((it: any) => it.id).filter(Boolean);

          const itensRemover = idsItensExistentes.filter(
            (oldId) => !idsItensPayload.includes(oldId)
          );

          if (itensRemover.length) {
            await impedirExclusaoFisicaDeLive(tx, {
              itemId: {
                in: itensRemover,
              },
            });

            await tx.metodologiaEstruturaItem.deleteMany({
              where: {
                id: { in: itensRemover },
                estruturaId,
              },
            });
          }

          for (let j = 0; j < itensPayload.length; j++) {
            const item = itensPayload[j];
            const tipoItem = item?.tipo as MetodologiaItemTipo;
            const treinoProgramadoId = asNullableString(item?.treinoProgramadoId);

            let treinoPontuacao: number | null = null;

            if (treinoProgramadoId) {
              const treino = await tx.treinoProgramado.findUnique({
                where: { id: treinoProgramadoId },
                select: { id: true, pontuacao: true },
              });

              if (!treino) {
                throw new Error(`Treino não encontrado para o item "${item?.titulo ?? ""}".`);
              }

              treinoPontuacao = treino.pontuacao ?? 0;
            }

            const duracaoMinFinal =
              tipoItem === MetodologiaItemTipo.VIDEO ||
              tipoItem === MetodologiaItemTipo.AULA ||
              tipoItem === MetodologiaItemTipo.AULA_AO_VIVO
                ? asNullableNumber(item?.duracaoMin)
                : null;

            const pontosFinais = calcularPontuacaoItemBackend({
              tipo: tipoItem,
              duracaoMin: duracaoMinFinal,
              treinoPontuacao,
            });

            let itemSalvo: any;

            if (item?.id) {
              itemSalvo = await tx.metodologiaEstruturaItem.update({
                where: { id: item.id },
                data: {
                  tipo: tipoItem,
                  titulo: String(item?.titulo ?? "").trim(),
                  descricao: asNullableString(item?.descricao),
                  ordem: Number(item?.ordem ?? j + 1),
                  videoUrl:
                    tipoItem === MetodologiaItemTipo.AULA_AO_VIVO
                      ? null
                      : asNullableString(item?.videoUrl),
                  thumbUrl: asNullableString(item?.thumbUrl),
                  arquivoUrl: asNullableString(item?.arquivoUrl),
                  materialUrl: asNullableString(item?.materialUrl),
                  treinoProgramadoId,
                  pontos: pontosFinais,
                  duracaoMin: duracaoMinFinal,
                  obrigatorio: asBool(item?.obrigatorio, true),
                  publicado: asBool(item?.publicado, true),
                },
              });
            } else {
              itemSalvo = await tx.metodologiaEstruturaItem.create({
                data: {
                  estruturaId,
                  tipo: tipoItem,
                  titulo: String(item?.titulo ?? "").trim(),
                  descricao: asNullableString(item?.descricao),
                  ordem: Number(item?.ordem ?? j + 1),
                  videoUrl:
                    tipoItem === MetodologiaItemTipo.AULA_AO_VIVO
                      ? null
                      : asNullableString(item?.videoUrl),
                  thumbUrl: asNullableString(item?.thumbUrl),
                  arquivoUrl: asNullableString(item?.arquivoUrl),
                  materialUrl: asNullableString(item?.materialUrl),
                  treinoProgramadoId,
                  pontos: pontosFinais,
                  duracaoMin: duracaoMinFinal,
                  obrigatorio: asBool(item?.obrigatorio, true),
                  publicado: asBool(item?.publicado, true),
                },
              });
            }

            if (tipoItem === MetodologiaItemTipo.AULA_AO_VIVO) {
              await upsertAulaAoVivoParaItem({
                tx,
                notificacoesIds,
                userId,
                itemPayload: item,
                itemCriadoId: itemSalvo.id,
                tituloItem: String(item?.titulo ?? "").trim(),
                descricaoItem: asNullableString(item?.descricao),
                duracaoMin: duracaoMinFinal,
                thumbUrl: asNullableString(item?.thumbUrl),
                metodologiaId: id,
                estruturaId,
              });
            }
          }
        }
      }

      return tx.metodologia.findUnique({
        where: { id },
        include: {
          _count: { select: { assinantes: true, estruturas: true } },
          estruturas: {
            orderBy: { ordem: "asc" },
            include: {
              itens: {
                orderBy: { ordem: "asc" },
                include: {
                  aulaAoVivo: true,
                },
              },
            },
          },
        },
      });
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    if (!updated) {
      return res.status(404).json({
        message: "Metodologia não encontrada após atualização.",
      });
    }

    if (capaAntigaParaExcluir) {
      try {
        const metodologiaAtual =
          await prisma.metodologia.findUnique({
            where: {
              id,
            },
            select: {
              capaUrl: true,
            },
          });

        if (
          metodologiaAtual &&
          metodologiaAtual.capaUrl !==
            capaAntigaParaExcluir
        ) {
          await deleteFromS3(
            capaAntigaParaExcluir
          );
        }
      } catch (error) {
        console.warn(
          "Não foi possível remover a capa antiga da metodologia:",
          error
        );
      }
    }

    try {
      await ensureConquistaTemplateMetodologia(updated.id);
      await syncTemplatesMetodologiasProfissionais();
    } catch (e) {
      console.error("Falha ao sync template de conquista da metodologia:", e);
    }

    return res.json({ item: updated });
  } catch (e: any) {
    return sendError(res, e, "Erro ao editar metodologia.");
  }
}

export const deleteMetodologia = async (req: Request, res: Response) => {
  const { id } = req.params;
  const userId = getUserId(req);

  try {
    const metodologia = await prisma.metodologia.findUnique({
      where: { id },
      select: {
        capaUrl: true,
        criadorUsuarioId: true,
        estruturas: {
          select: {
            itens: {
              select: { videoUrl: true },
            },
          },
        },
      }
    });

    if (!metodologia) {
      return res.status(404).json({ error: "Metodologia não encontrada." });
    }

    if (!userId) {
      return res.status(401).json({
        message: "Não autenticado.",
      });
    }

    const validacao = await validarMetodologiaDoCriador(id, userId);

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    await prisma.$transaction(async tx => {
      await impedirExclusaoFisicaDeLive(tx, {
        OR: [
          { metodologiaId: id },

          {
            estrutura: {
              is: {
                metodologiaId: id,
              },
            },
          },

          {
            item: {
              is: {
                estrutura: {
                  metodologiaId: id,
                },
              },
            },
          },
        ],
      });

      await tx.metodologia.delete({
        where: { id },
      });
    });

    if (metodologia.capaUrl && metodologia.capaUrl.includes("amazonaws.com")) {
      await deleteFromS3(metodologia.capaUrl);
    }

    if (metodologia) {
      for (const estrutura of metodologia.estruturas) {
        for (const item of estrutura.itens) {
          if (item.videoUrl && item.videoUrl.includes("amazonaws.com")) {
            await deleteFromS3(item.videoUrl);
          }
        }
      }
    }

    return res.json({ ok: true, message: "Metodologia e mídia removidas com sucesso." });
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "METODOLOGIA_POSSUI_LIVE"
    ) {
      return res.status(409).json({
        code: error.code,
        message: error.message,
      });
    }

    console.error("Erro ao deletar metodologia:", error);
    return res.status(500).json({ error: "Erro interno ao deletar." });
  }
};

export async function listMinhasMetodologiasAssinadas(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const contextoAtivo =
      await getContextoAssinaturaAtivo(
        userId
      );

    if (!contextoAtivo) {
      return res.status(403).json({
        code:
          "ACTIVE_CONTEXT_REQUIRED",

        message:
          "Selecione um perfil ativo para consultar suas metodologias.",
      });
    }

    const assinaturasPrincipais =
      await (prisma as any)
        .assinatura
        .findMany({
          where: {
            usuarioId:
              userId,

            contextoKey:
              contextoAtivo.key,
          },

          orderBy: {
            startsAt:
              "desc",
          },
        });

    const assinaturaPrincipal = pickPrincipalAssinatura(assinaturasPrincipais as any[]);
    const limite = metodologiaLimitFromPlano(assinaturaPrincipal?.plano);

    const inicioMes = startOfMonth(new Date());

    const usadasNoMes =
      limite > 0
        ? await prisma.metodologiaAssinante.count({
            where: {
              usuarioId: userId,
              origem: MetodologiaAssinaturaOrigem.LEARNING,
              iniciouEm: { gte: inicioMes },
            },
          })
        : 0;

    const rows = await prisma.metodologiaAssinante.findMany({
      where: {
        usuarioId: userId,
        status: {
          in: [
            MetodologiaAssinaturaStatus.ATIVA,
            MetodologiaAssinaturaStatus.CONCLUIDA,
          ],
        },
      },
      orderBy: { iniciouEm: "desc" },
      include: {
        metodologia: {
          include: {
            criadorUsuario: {
              select: {
                id: true,
                nome: true,
                foto: true,
                parceiro: true,
              },
            },

            _count: {
              select: {
                assinantes: true,
                estruturas: true,
              },
            },

            estruturas: {
              where: {
                ativo: true,
              },

              select: {
                id: true,

                itens: {
                  where: {
                    publicado: true,
                  },

                  select: {
                    id: true,
                  },
                },
              },
            },
          },
        },
        metodologiaAvulsa: {
          include: {
            criadorUsuario: {
              select: { id: true, nome: true, foto: true, parceiro: true },
            },
            _count: { select: { assinantes: true, estruturas: true } },
            estruturas: {
              where: {
                ativo: true,
              },

              include: {
                itens: {
                  where: {
                    publicado: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    const rowsComAcesso =
      rows.filter(
        (row) =>
          assinaturaDaAcesso(
            row
          )
      );

    const metodologiasLearning = rowsComAcesso
      .map((r) => r.metodologia)
      .filter(Boolean) as any[];

    const learningIds = metodologiasLearning.map((m) => m.id);
    const countsById = await anexarCountsEstruturaPorMetodologia(learningIds);

    const items = rowsComAcesso
      .map((r) => {
        if (r.metodologiaAvulsaId && r.metodologiaAvulsa) {
          const m = r.metodologiaAvulsa;
          const itens = (m.estruturas || []).flatMap((e: any) => e.itens || []);

          const idsItens =
            itens.map(
              (item: any) =>
                String(item.id)
            );

          const idsItensSet =
            new Set(idsItens);

          const progressoRaw: any =
            (r as any).progresso &&
            typeof (r as any)
              .progresso === "object"
              ? (r as any)
                  .progresso
              : {};

          const concluidosRaw:
            string[] =
            Array.isArray(
              progressoRaw.concluidos
            )
              ? progressoRaw
                  .concluidos
                  .map(String)
              : [];

          const concluidos =
            concluidosRaw.filter(
              (itemId) =>
                idsItensSet.has(
                  itemId
                )
            );

          const totalItens =
            idsItens.length;

          const totalConcluidos =
            concluidos.length;

          const percentualConclusao =
            totalItens > 0
              ? Math.round(
                  (
                    totalConcluidos /
                    totalItens
                  ) * 100
                )
              : 0;

          return {
            id: m.id,
            titulo: m.titulo,
            descricao: m.descricao,
            capaUrl: m.capaUrl ?? null,
            logoUrl: m.capaUrl ?? null,
            publicoAlvo: m.publicoAlvo,
            tipo: m.tipo,
            estruturaTipo: m.estruturaTipo,
            area: m.area ?? null,
            ativo: m.ativo,
            geraCertificado: !!m.geraCertificado,
            geraBadge: !!m.geraBadge,
            precoAssinaturaMensal: m.precoAssinaturaMensal ?? null,
            criadorUsuario: m.criadorUsuario,
            criadorNome: m.criadorUsuario?.nome ?? null,
            origemRegistro: "AVULSA" as const,
            assinada: true,
            iniciouEm: r.iniciouEm,
            status: r.status,
            concluiuEm: r.concluiuEm,
            progresso: {
              concluidos,
            },
            totalItens,
            totalConcluidos,
            percentualConclusao,
            mediaAvaliacao: Number(m.mediaAvaliacao ?? 0),
            totalReviews: Number(m.totalReviews ?? 0),
            videoCount: itens.filter((it: any) => it.tipo === "VIDEO").length,
            aulaCount: itens.filter((it: any) => it.tipo === "AULA").length,
            aulaAoVivoCount: itens.filter((it: any) => it.tipo === "AULA_AO_VIVO").length,
            aulasAoVivoCount: itens.filter((it: any) => it.tipo === "AULA_AO_VIVO").length,
            treinoCount: itens.filter((it: any) => it.tipo === "TREINO").length,
            materialCount: itens.filter((it: any) => it.tipo === "MATERIAL").length,
            desafioCount: itens.filter((it: any) => it.tipo === "DESAFIO").length,
            estruturaCount: m.estruturas.length,
            _count: {
              ...(m as any)._count,
              assinantes: (m as any)._count?.assinantes ?? 0,
              estruturas: (m as any)._count?.estruturas ?? m.estruturas.length,
            },
            totalAssinantes: (m as any)._count?.assinantes ?? 0,
          };
        }

        if (r.metodologia) {
          const m = r.metodologia;

          const idsItens =
            (
              m.estruturas || []
            )
              .flatMap(
                (estrutura: any) =>
                  estrutura.itens ||
                  []
              )
              .map(
                (item: any) =>
                  String(item.id)
              );

          const idsItensSet =
            new Set(idsItens);

          const progressoRaw: any =
            (r as any).progresso &&
            typeof (r as any)
              .progresso === "object"
              ? (r as any)
                  .progresso
              : {};

          const concluidosRaw:
            string[] =
            Array.isArray(
              progressoRaw.concluidos
            )
              ? progressoRaw
                  .concluidos
                  .map(String)
              : [];

          const concluidos =
            concluidosRaw.filter(
              (itemId) =>
                idsItensSet.has(
                  itemId
                )
            );

          const totalItens =
            idsItens.length;

          const totalConcluidos =
            concluidos.length;

          const percentualConclusao =
            totalItens > 0
              ? Math.round(
                  (
                    totalConcluidos /
                    totalItens
                  ) * 100
                )
              : 0;

          const aulaAoVivoCount = countsById[m.id]?.aulaAoVivoCount ?? 0;

          return {
            id: m.id,
            titulo: m.titulo,
            descricao: m.descricao,
            capaUrl: m.capaUrl ?? null,
            logoUrl: m.capaUrl ?? null,
            categorias: m.categorias ?? [],
            publicoAlvo: m.publicoAlvo,
            tipo: m.tipo,
            estruturaTipo: m.estruturaTipo,
            area: m.area ?? null,
            ativo: m.ativo,
            geraCertificado: !!m.geraCertificado,
            geraBadge: !!m.geraBadge,
            criadorUsuario: m.criadorUsuario,
            criadorNome: m.criadorUsuario?.nome ?? null,
            _count: m._count,
            totalAssinantes: m._count?.assinantes ?? 0,
            origemRegistro: "LEARNING" as const,
            mediaAvaliacao: Number(m.mediaAvaliacao ?? 0),
            totalReviews: Number(m.totalReviews ?? 0),
            videoCount: countsById[m.id]?.videoCount ?? 0,
            aulaCount: countsById[m.id]?.aulaCount ?? 0,
            aulaAoVivoCount,
            aulasAoVivoCount: aulaAoVivoCount,
            treinoCount: countsById[m.id]?.treinoCount ?? 0,
            materialCount: countsById[m.id]?.materialCount ?? 0,
            desafioCount: countsById[m.id]?.desafioCount ?? 0,
            estruturaCount: countsById[m.id]?.estruturaCount ?? 0,
            assinada: true,
            iniciouEm: r.iniciouEm,
            status: r.status,
            concluiuEm: r.concluiuEm,
            progresso: {
              concluidos,
            },
            totalItens,
            totalConcluidos,
            percentualConclusao,
          };
        }

        return null;
      })
      .filter(Boolean);

    return res.json({
      items,
      quota: {
        limite,
        usadasNoMes,
        restantes: Math.max(0, limite - usadasNoMes),
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar assinadas.");
  }
}

export async function listMinhasMetodologiasCriadas(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const permissaoCriacao = await getPermissaoCriacaoMetodologia(userId);

    const contexto = await getActiveContext(userId);

    let filtroConteudos:
      | { criadorUsuarioId: string }
      | { escolinhaId: string }
      | { clubeId: string }
      | { marcaId: string }
      | { federacaoId: string };

    if (contexto?.kind === "PERSONAL") {
      filtroConteudos = { criadorUsuarioId: userId };
    } else if (
      contexto?.kind === "ORGANIZATION" &&
      contexto.organizationId &&
      contexto.legacyOrganizationId
    ) {
      const membro = await prisma.membroOrganizacao.findUnique({
        where: {
          organizacaoId_usuarioId: {
            organizacaoId: contexto.organizationId,
            usuarioId: userId,
          },
        },
        select: {
          ativo: true,
          funcao: true,
          organizacao: {
            select: { ativo: true },
          },
        },
      });

      const podeGerenciar =
        membro?.ativo === true &&
        membro.organizacao.ativo === true &&
        ["PROPRIETARIO", "ADMINISTRADOR"].includes(
          String(membro.funcao)
        );

      if (!podeGerenciar) {
        return res.status(403).json({
          code: "ORGANIZATION_MANAGEMENT_DENIED",
          message:
            "Sem permissão para consultar os conteúdos administrativos desta organização.",
        });
      }

      const legacyId = contexto.legacyOrganizationId;

      switch (contexto.organizationType) {
        case "ESCOLA":
          filtroConteudos = { escolinhaId: legacyId };
          break;

        case "CLUBE":
          filtroConteudos = { clubeId: legacyId };
          break;

        case "MARCA":
          filtroConteudos = { marcaId: legacyId };
          break;

        case "FEDERACAO":
          filtroConteudos = { federacaoId: legacyId };
          break;

        default:
          return res.status(403).json({
            message: "Tipo de organização inválido.",
          });
      }
    } else {
      return res.status(403).json({
        message: "Selecione um perfil ativo.",
      });
    }

    const [learningItems, avulsasItems] = await Promise.all([
      prisma.metodologia.findMany({
        where: filtroConteudos,
        orderBy: { criadoEm: "desc" },
        include: {
          criadorUsuario: { select: { id: true, nome: true, foto: true, parceiro: true } },
          _count: { select: { assinantes: true, estruturas: true } },
        },
      }),

      prisma.metodologiaAvulsa.findMany({
        where: filtroConteudos,
        orderBy: { criadoEm: "desc" },
        include: {
          criadorUsuario: { select: { id: true, nome: true, foto: true, parceiro: true } },
          _count: { select: { assinantes: true, estruturas: true } },
          estruturas: {
            include: { itens: true },
          },
        },
      }),
    ]);

    const learningIds = learningItems.map((m) => m.id);
    const learningCountsById = await anexarCountsEstruturaPorMetodologia(learningIds);

    const avulsasMapeadas = avulsasItems.map((m) => {
      const itens = m.estruturas.flatMap((e) => e.itens || []);
      return {
        ...m,
        logoUrl: m.capaUrl ?? null,
        criadorNome: m.criadorUsuario?.nome ?? null,
        origemRegistro: "AVULSA" as const,
        videoCount: itens.filter((it) => it.tipo === "VIDEO").length,
        aulaCount: itens.filter((it) => it.tipo === "AULA").length,
        aulaAoVivoCount: itens.filter((it) => it.tipo === "AULA_AO_VIVO").length,
        aulasAoVivoCount: itens.filter((it) => it.tipo === "AULA_AO_VIVO").length,
        treinoCount: itens.filter((it) => it.tipo === "TREINO").length,
        materialCount: itens.filter((it) => it.tipo === "MATERIAL").length,
        desafioCount: itens.filter((it) => it.tipo === "DESAFIO").length,
        estruturaCount: m.estruturas.length,
        _count: {
          ...(m as any)._count,
          assinantes: (m as any)._count?.assinantes ?? 0,
          estruturas: (m as any)._count?.estruturas ?? m.estruturas.length,
        },
        totalAssinantes: (m as any)._count?.assinantes ?? 0,
      };
    });

    const learningMapeadas = learningItems.map((m) => ({
      ...m,
      logoUrl: m.capaUrl ?? null,
      criadorNome: m.criadorUsuario?.nome ?? null,
      origemRegistro: "LEARNING" as const,
      videoCount: learningCountsById[m.id]?.videoCount ?? 0,
      treinoCount: learningCountsById[m.id]?.treinoCount ?? 0,
      aulaCount: learningCountsById[m.id]?.aulaCount ?? 0,
      aulaAoVivoCount: learningCountsById[m.id]?.aulaAoVivoCount ?? 0,
      aulasAoVivoCount: learningCountsById[m.id]?.aulaAoVivoCount ?? 0,
      totalAssinantes: (m as any)._count?.assinantes ?? 0,
      materialCount: learningCountsById[m.id]?.materialCount ?? 0,
      desafioCount: learningCountsById[m.id]?.desafioCount ?? 0,
      estruturaCount: learningCountsById[m.id]?.estruturaCount ?? 0,
    }));

    const items = [...learningMapeadas, ...avulsasMapeadas].sort(
      (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
    );

    return res.json({
      items,
      permissaoCriacao,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar minhas metodologias.");
  }
}

export async function listMetodologiasVisiveis(req: Request, res: Response) {
  try {
    const publicoPermitido: MetodologiaPublicoAlvo[] = [
      MetodologiaPublicoAlvo.ATLETAS,
      MetodologiaPublicoAlvo.PROFISSIONAIS,
      MetodologiaPublicoAlvo.AMBOS,
    ];

    const [learningItems, avulsasItems] = await Promise.all([
      prisma.metodologia.findMany({
        where: {
          ativo: true,
          publicoAlvo: { in: publicoPermitido },
        },
        orderBy: { criadoEm: "desc" },
        include: {
          criadorUsuario: { select: { id: true, nome: true, foto: true, parceiro: true } },
          _count: { select: { assinantes: true, estruturas: true } },
        },
      }),

      prisma.metodologiaAvulsa.findMany({
        where: {
          ativo: true,
          publicoAlvo: { in: publicoPermitido },
        },
        orderBy: { criadoEm: "desc" },
        include: {
          criadorUsuario: { select: { id: true, nome: true, foto: true, parceiro: true } },
          _count: { select: { assinantes: true, estruturas: true } },
          estruturas: {
            select: {
              itens: {
                select: {
                  tipo: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const learningIds = learningItems.map((m) => m.id);
    const learningCountsById = await anexarCountsEstruturaPorMetodologia(learningIds);

    const learningOut = learningItems.map((m) => ({
      ...m,
      logoUrl: m.capaUrl ?? null,
      origemRegistro: "LEARNING" as const,
      videoCount: learningCountsById[m.id]?.videoCount ?? 0,
      treinoCount: learningCountsById[m.id]?.treinoCount ?? 0,
      aulaCount: learningCountsById[m.id]?.aulaCount ?? 0,
      aulaAoVivoCount: learningCountsById[m.id]?.aulaAoVivoCount ?? 0,
      aulasAoVivoCount: learningCountsById[m.id]?.aulaAoVivoCount ?? 0,
      totalAssinantes: (m as any)._count?.assinantes ?? 0,
      materialCount: learningCountsById[m.id]?.materialCount ?? 0,
      desafioCount: learningCountsById[m.id]?.desafioCount ?? 0,
      estruturaCount: learningCountsById[m.id]?.estruturaCount ?? 0,
    }));

    const avulsasOut =
      avulsasItems.map((m) => {
        const {
          estruturas,
          ...metodologiaPublica
        } = m;

        const itens =
          estruturas.flatMap(
            (e) =>
              e.itens || []
          );

        return {
          ...metodologiaPublica,

          logoUrl:
            m.capaUrl ?? null,

          origemRegistro:
            "AVULSA" as const,

          videoCount:
            itens.filter(
              (it) =>
                it.tipo === "VIDEO"
            ).length,

          aulaCount:
            itens.filter(
              (it) =>
                it.tipo === "AULA"
            ).length,

          aulaAoVivoCount:
            itens.filter(
              (it) =>
                it.tipo ===
                "AULA_AO_VIVO"
            ).length,

          aulasAoVivoCount:
            itens.filter(
              (it) =>
                it.tipo ===
                "AULA_AO_VIVO"
            ).length,

          treinoCount:
            itens.filter(
              (it) =>
                it.tipo === "TREINO"
            ).length,

          materialCount:
            itens.filter(
              (it) =>
                it.tipo === "MATERIAL"
            ).length,

          desafioCount:
            itens.filter(
              (it) =>
                it.tipo === "DESAFIO"
            ).length,

          estruturaCount:
            estruturas.length,

          _count: {
            ...(m as any)._count,

            assinantes:
              (m as any)
                ._count
                ?.assinantes ?? 0,

            estruturas:
              (m as any)
                ._count
                ?.estruturas ??
              estruturas.length,
          },

          totalAssinantes:
            (m as any)
              ._count
              ?.assinantes ?? 0,
        };
      });

    const items = [...learningOut, ...avulsasOut].sort(
      (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
    );

    return res.json({ items });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar visíveis.");
  }
}

export async function listEventosAoVivoVisiveis(req: Request, res: Response) {
  try {
    const aulas = await prisma.aulaAoVivo.findMany({
      where: {
        arquivadoEm: null,
        status: {
          not: "CANCELADA",
        },
        OR: [
          {
            metodologiaId: null,
            metodologiaAvulsaId: null,
          },
          {
            metodologia: {
              ativo: true,
            },
          },
          {
            metodologiaAvulsa: {
              ativo: true,
            },
          },
        ],
      },
      orderBy: {
        dataInicio: "asc",
      },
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
        metodologia: {
          select: {
            id: true,
            titulo: true,
            descricao: true,
            capaUrl: true,
            publicoAlvo: true,
            ativo: true,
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
            publicoAlvo: true,
            ativo: true,
            precoAssinaturaMensal: true,
            criadorUsuario: {
              select: {
                id: true,
                nome: true,
                foto: true,
              },
            },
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
      },
    });

    const items = aulas.map((aula: any) => {
      const isAvulsa = !!aula.metodologiaAvulsaId;
      const isLearning = !!aula.metodologiaId;
      const isEventoAvulso = !isAvulsa && !isLearning;

      const origemTipo = isAvulsa
        ? "AVULSA"
        : isLearning
          ? "LEARNING"
          : "EVENTO_AVULSO";

      const metodologiaTitulo =
        aula.metodologiaAvulsa?.titulo ||
        aula.metodologia?.titulo ||
        null;

      const metodologiaId =
        aula.metodologiaAvulsa?.id ||
        aula.metodologia?.id ||
        null;

      const capaUrl =
        aula.thumbUrl ||
        aula.metodologiaAvulsa?.capaUrl ||
        aula.metodologia?.capaUrl ||
        null;

      const criadorNome =
        aula.criadorUsuario?.nome ||
        aula.metodologiaAvulsa?.criadorUsuario?.nome ||
        aula.metodologia?.criadorUsuario?.nome ||
        "Creator FootEra";

      const precoNumero =
        origemTipo === "EVENTO_AVULSO"
          ? Number(aula.precoAcesso ?? 0)
          : origemTipo === "AVULSA"
            ? Number(aula.metodologiaAvulsa?.precoAssinaturaMensal ?? 0)
            : 0;

      const preco =
        origemTipo === "LEARNING"
          ? null
          : Number.isFinite(precoNumero)
            ? precoNumero
            : 0;

      const precoFormatado = `R$ ${precoNumero.toFixed(2).replace(".", ",")}`;

      const precoLabel =
        origemTipo === "EVENTO_AVULSO"
          ? precoNumero > 0
            ? `Acesso único: ${precoFormatado}`
            : "Evento gratuito"
          : origemTipo === "AVULSA"
            ? precoNumero > 0
              ? `Metodologia avulsa: ${precoFormatado}/mês`
              : "Metodologia avulsa"
            : "Disponível via plano Learning";

      const origemLabel =
        origemTipo === "EVENTO_AVULSO"
          ? "Evento avulso"
          : origemTipo === "AVULSA"
            ? "Premium / Avulsa"
            : "Metodologia Learning";

      return {
        id: aula.id,
        titulo: aula.titulo,
        descricao: aula.descricao,
        status: aula.status,
        dataInicio: aula.dataInicio,
        dataFim: aula.dataFim,
        inscricaoInicio: aula.inscricaoInicio,
        inscricaoFim: aula.inscricaoFim,
        thumbUrl: capaUrl,
        chatAtivo: aula.chatAtivo,
        gravacaoAtiva: aula.gravacaoAtiva,
        replayDisponivel: aula.replayDisponivel,

        origemTipo,
        origemLabel,
        preco,
        precoLabel,

        criadorUsuario: aula.criadorUsuario,
        criadorNome,

        metodologiaId,
        metodologiaTitulo,
        metodologia:
          aula.metodologiaId && aula.metodologia
            ? {
                id: aula.metodologia.id,
                titulo: aula.metodologia.titulo,
                capaUrl: aula.metodologia.capaUrl,
                publicoAlvo: aula.metodologia.publicoAlvo,
              }
            : null,
        metodologiaAvulsa:
          aula.metodologiaAvulsaId && aula.metodologiaAvulsa
            ? {
                id: aula.metodologiaAvulsa.id,
                titulo: aula.metodologiaAvulsa.titulo,
                capaUrl: aula.metodologiaAvulsa.capaUrl,
                publicoAlvo: aula.metodologiaAvulsa.publicoAlvo,
                precoAssinaturaMensal: aula.metodologiaAvulsa.precoAssinaturaMensal,
              }
            : null,

        convidados: aula.convidados || [],
        totalParticipantes: 0,
      };
    });

    return res.json({ items });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar eventos ao vivo visíveis.");
  }
}

type MetodologiaItemPreparado = {
  metodologiaId: string;
  semana: number;
  ordem: number | null;
  tipo: MetodologiaConteudoTipo;
  titulo: string;
  descricao: string | null;
  videoUrl: string | null;
  thumbUrl: string | null;
  treinoProgramadoId: string | null;
  pontos: number | null;
  duracaoMin: number | null;
};

export async function createMetodologiaItens(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const { metodologiaId } = req.params;
    const metodologia = await prisma.metodologia.findUnique({
      where: { id: metodologiaId },
      select: { id: true, criadorUsuarioId: true },
    });

    if (!metodologia) {
      return res.status(404).json({ message: "Metodologia não encontrada." });
    }

    const validacao = await validarMetodologiaDoCriador(
      metodologiaId,
      userId
    );

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    const body = req.body || {};
    const itensEntrada = Array.isArray(body.itens) ? body.itens : [body];

    if (!itensEntrada.length) {
      return res.status(400).json({ message: "Envie pelo menos 1 item." });
    }

    const itensPreparados: MetodologiaItemPreparado[] = [];

    for (let i = 0; i < itensEntrada.length; i++) {
      const raw = itensEntrada[i] || {};
      const semana = Number(raw.semana);
      if (!Number.isFinite(semana) || semana < 1) {
        return res.status(400).json({ message: `Item #${i + 1}: 'semana' inválida.` });
      }

      const tipoStr = String(raw.tipo || "").toUpperCase().trim();
      const tiposPermitidos = ["VIDEO", "TREINO"] as const;

      if (!tiposPermitidos.includes(tipoStr as any)) {
        return res.status(400).json({
          message: `Item #${i + 1}: 'tipo' inválido.`,
          recebido: raw.tipo,
          esperado: tiposPermitidos,
        });
      }

      const tipo = tipoStr as MetodologiaConteudoTipo;

      const ordem =
        raw.ordem === undefined || raw.ordem === null || raw.ordem === ""
          ? null
          : Number(raw.ordem);

      if (ordem !== null && (!Number.isFinite(ordem) || ordem < 1)) {
        return res.status(400).json({ message: `Item #${i + 1}: 'ordem' inválida.` });
      }

      const pontos =
        raw.pontos === undefined || raw.pontos === null || raw.pontos === ""
          ? null
          : Number(raw.pontos);

      if (pontos !== null && (!Number.isFinite(pontos) || pontos < 0)) {
        return res.status(400).json({ message: `Item #${i + 1}: 'pontos' inválido.` });
      }

      const treinoProgramadoId =
        typeof raw.treinoProgramadoId === "string" && raw.treinoProgramadoId.trim()
          ? raw.treinoProgramadoId.trim()
          : null;

      const videoUrl =
        typeof raw.videoUrl === "string" && raw.videoUrl.trim()
          ? raw.videoUrl.trim()
          : null;

      const thumbUrl =
        typeof raw.thumbUrl === "string" && raw.thumbUrl.trim()
          ? raw.thumbUrl.trim()
          : null;

      if (tipo === "VIDEO" && !videoUrl) {
        return res.status(400).json({ message: `Item #${i + 1}: tipo VIDEO exige 'videoUrl'.` });
      }
      if (tipo === "TREINO" && !treinoProgramadoId) {
        return res.status(400).json({ message: `Item #${i + 1}: tipo TREINO exige 'treinoProgramadoId'.` });
      }

      itensPreparados.push({
        metodologiaId,
        semana,
        ordem,
        tipo: tipo as MetodologiaConteudoTipo,
        titulo:
          typeof raw.titulo === "string" && raw.titulo.trim()
            ? raw.titulo.trim()
            : tipo === "VIDEO"
              ? "Vídeo da metodologia"
              : "Treino da metodologia",

        descricao: typeof raw.descricao === "string" ? raw.descricao.trim() : null,
        videoUrl,
        thumbUrl,
        treinoProgramadoId,
        pontos,
        duracaoMin:
          raw.duracaoMin === undefined || raw.duracaoMin === null || raw.duracaoMin === ""
            ? null
            : Number(raw.duracaoMin),
      });
    }

    const created = await prisma.$transaction(async (tx) => {
      const result = [];

      for (const item of itensPreparados) {
        let ordemFinal = item.ordem;

        if (!ordemFinal) {
          const last = await tx.metodologiaItem.findFirst({
            where: { metodologiaId, semana: item.semana },
            orderBy: { ordem: "desc" },
            select: { ordem: true },
          });
          ordemFinal = (last?.ordem ?? 0) + 1;
        }

        const novo = await tx.metodologiaItem.create({
          data: {
            metodologiaId: item.metodologiaId,
            semana: item.semana,
            ordem: ordemFinal,
            tipo: item.tipo,
            titulo: item.titulo,
            descricao: item.descricao,
            videoUrl: item.videoUrl,
            thumbUrl: item.thumbUrl,
            treinoProgramadoId: item.treinoProgramadoId,
            pontos: item.pontos,
            duracaoMin:
              item.duracaoMin !== null && Number.isFinite(item.duracaoMin)
                ? item.duracaoMin
                : null,
          },
        });

        if (item.tipo === MetodologiaConteudoTipo.TREINO && item.treinoProgramadoId) {
          await tx.metodologiaTreino.upsert({
            where: {
              metodologiaId_treinoProgramadoId: {
                metodologiaId,
                treinoProgramadoId: item.treinoProgramadoId,
              },
            },
            update: {},
            create: {
              metodologiaId,
              treinoProgramadoId: item.treinoProgramadoId,
            },
          });
        }

        result.push(novo);
      }

      return result;
    });

    return res.status(201).json({ itens: created });
  } catch (e: any) {
    return sendError(res, e, "Erro ao adicionar itens.");
  }
}

function aplicarPenalidadeAtraso(
  pontosBase: number,
  estrutura: {
    modoExecucao?: string | null;
    prazoFinal?: Date | null;
    percentualPerdaAtraso?: number | null;
  }
) {
  if (!estrutura?.modoExecucao) return pontosBase;
  if (estrutura.modoExecucao === "LIVRE") return pontosBase;
  if (!estrutura.prazoFinal) return pontosBase;

  const agora = new Date();
  if (agora <= new Date(estrutura.prazoFinal)) return pontosBase;

  const percentual = Number(estrutura.percentualPerdaAtraso ?? 20);
  const pontosComDesconto = Math.round(pontosBase * (1 - percentual / 100));

  return Math.max(0, pontosComDesconto);
}

export async function getMetodologiaDetalhe(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const userId = getUserId(req);

    if (!id) {
      return res.status(400).json({ message: "ID da metodologia é obrigatório." });
    }

    const isAdmin = await isAdminUser(userId);

    const metodologia = await prisma.metodologia.findUnique({
      where: { id },
      include: {
        criadorUsuario: {
          select: { id: true, nome: true, foto: true, parceiro: true },
        },
        estruturas: {
          where: { ativo: true },
          orderBy: { ordem: "asc" },
          include: {
            itens: {
              where: { publicado: true },
              orderBy: { ordem: "asc" },
              include: {
                treinoProgramado: {
                  select: {
                    id: true,
                    nome: true,
                    codigo: true,
                    imagemUrl: true,
                    nivel: true,
                    categoria: true,
                    pontuacao: true,
                    duracao: true,
                    objetivo: true,
                    tipoTreino: true,
                  },
                },
                aulaAoVivo: {
                  select: {
                    id: true,
                    titulo: true,
                    descricao: true,
                    status: true,
                    dataInicio: true,
                    dataFim: true,
                    inscricaoInicio: true,
                    inscricaoFim: true,
                    thumbUrl: true,
                    replayDisponivel: true,
                    metodologiaId: true,
                    metodologiaAvulsaId: true,
                    itemId: true,
                    itemAvulsaId: true,
                  },
                },
              },
            },
          },
        },
        _count: {
          select: {
            assinantes: true,
            estruturas: true,
          },
        },
      },
    });

    if (!metodologia) {
      return res.status(404).json({ message: "Metodologia não encontrada." });
    }

    const ownerPodeVerRascunho =
      !!userId &&
      String(
        metodologia
          .criadorUsuarioId ||
          ""
      ) === String(userId);

    if (
      !metodologia.ativo &&
      !isAdmin &&
      !ownerPodeVerRascunho
    ) {
      return res.status(404).json({
        message:
          "Metodologia não encontrada.",
      });
    }

    const assinatura = userId
      ? await prisma.metodologiaAssinante.findUnique({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId: id,
              usuarioId: userId,
            },
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            iniciouEm: true,
            concluiuEm: true,
            origem: true,
          },
        })
      : null;

    const progressoEstruturas = assinatura?.id
      ? await prisma.metodologiaProgressoEstrutura.findMany({
          where: {
            metodologiaAssinanteId: assinatura.id,
          },
          select: {
            progresso: true,
          },
        })
      : [];

    const concluidosAssinatura = Array.isArray((assinatura as any)?.progresso?.concluidos)
      ? (assinatura as any).progresso.concluidos.map((v: any) => String(v))
      : [];

    const concluidosEstruturas = progressoEstruturas.flatMap((p: any) =>
      Array.isArray(p?.progresso?.concluidos)
        ? p.progresso.concluidos.map((v: any) => String(v))
        : []
    );

    const concluidosSubmissoes = userId
      ? await (prisma as any).metodologiaItemSubmissao.findMany({
          where: {
            metodologiaId: id,
            usuarioId: userId,
          },
          select: { itemId: true },
        })
      : [];

    const concluidosIds = Array.from(
      new Set<string>([
        ...concluidosAssinatura,
        ...concluidosEstruturas,
        ...concluidosSubmissoes.map((c: any) => String(c.itemId)),
      ])
    );

    const minhaAvaliacao =
      userId
        ? await prisma.avaliacaoMetodologia.findUnique({
            where: {
              metodologiaId_usuarioId: {
                metodologiaId: id,
                usuarioId: userId,
              },
            },
            select: {
              id: true,
              nota: true,
              comentario: true,
              sentimento: true,
              updatedAt: true,
            },
          })
        : null;

    const hasAccess = assinaturaDaAcesso(assinatura);

    const isOwner =
      !!userId && String(metodologia.criadorUsuarioId || "") === String(userId);

    const assinaturaTipo = assinatura
      ? assinatura.origem === MetodologiaAssinaturaOrigem.AVULSA
        ? "AVULSA"
        : "LEARNING"
      : null;

    const contextoAtivo =
      userId
        ? await getContextoAssinaturaAtivo(
            userId
          )
        : null;

    const assinaturasPrincipais =
      userId &&
      contextoAtivo
        ? await (prisma as any)
            .assinatura
            .findMany({
              where: {
                usuarioId:
                  userId,

                contextoKey:
                  contextoAtivo.key,
              },

              orderBy: {
                startsAt:
                  "desc",
              },
            })
        : [];

    const assinaturaPrincipal = pickPrincipalAssinatura(assinaturasPrincipais as any[]);
    const limite = metodologiaLimitFromPlano(assinaturaPrincipal?.plano);

    const inicioMes =
      startOfMonth(
        new Date()
      );

    const usadasNoMes =
      userId && limite > 0
        ? await prisma
            .metodologiaAssinante
            .count({
              where: {
                usuarioId:
                  userId,

                origem:
                  MetodologiaAssinaturaOrigem.LEARNING,

                iniciouEm: {
                  gte:
                    inicioMes,
                },
              },
            })
        : 0;

    const iniciouEstaEscolha =
      assinatura?.iniciouEm
        ? new Date(
            assinatura.iniciouEm
          )
        : null;

    const jaEscolhidaNoMes =
      Boolean(
        assinatura &&
          assinatura.origem ===
            MetodologiaAssinaturaOrigem.LEARNING &&
          iniciouEstaEscolha &&
          !Number.isNaN(
            iniciouEstaEscolha.getTime()
          ) &&
          iniciouEstaEscolha >=
            inicioMes
      );

    const acessoFinal =
      hasAccess ||
      isAdmin ||
      isOwner;

    const podeAssinarAgora =
      !!userId &&
      !acessoFinal &&
      limite > 0 &&
      (
        jaEscolhidaNoMes ||
        usadasNoMes < limite
      );

    let motivoBloqueio: string | null = null;

    if (hasAccess) {
      motivoBloqueio = "JA_ASSINADA";
    } else if (isOwner || isAdmin) {
      motivoBloqueio = null;
    } else if (podeAssinarAgora) {
      motivoBloqueio = null;
    } else if (limite <= 0) {
      motivoBloqueio = "PRECISA_LEARNING";
    } else {
      motivoBloqueio = "LIMITE_METODOLOGIAS";
    }

    const podeVerVideo = acessoFinal;

    const estruturas = metodologia.estruturas.map((estrutura) => {
      const { inicio, fim } = calcularDatasExecucao(estrutura, assinatura);

      return {
        id: estrutura.id,
        tipo: estrutura.tipo,
        titulo: estrutura.titulo,
        descricao: estrutura.descricao,
        objetivo: estrutura.objetivo,
        ordem: estrutura.ordem,
        duracaoSemanas: estrutura.duracaoSemanas,
        treinosPorSemana: estrutura.treinosPorSemana,
        quantidadeMinConclusao: estrutura.quantidadeMinConclusao,
        modoExecucao: estrutura.modoExecucao,
        pontosPorItem: estrutura.pontosPorItem,
        bonusConsistencia: estrutura.bonusConsistencia,
        bonusFinal: estrutura.bonusFinal,
        prazoInicio: estrutura.prazoInicio,
        prazoFinal: estrutura.prazoFinal,
        dataInicioCalculada: inicio,
        dataFimCalculada: fim,
        ativo: estrutura.ativo,
        itens: estrutura.itens.map((item) => ({
          id: item.id,
          ordem: item.ordem,
          tipo: item.tipo,
          titulo: item.titulo,
          descricao: item.descricao,
          pontos: item.pontos,
          thumbUrl: item.thumbUrl,
          duracaoMin: item.duracaoMin,
          videoUrl: podeVerVideo ? item.videoUrl : null,
          arquivoUrl:
            podeVerVideo
              ? item.arquivoUrl ??
                null
              : null,
          materialUrl:
            podeVerVideo
              ? item.materialUrl ??
                null
              : null,
          treinoProgramadoId: item.treinoProgramadoId,
          treinoProgramado: item.treinoProgramado
            ? {
                id: item.treinoProgramado.id,
                nome: item.treinoProgramado.nome,
                imagemUrl: item.treinoProgramado.imagemUrl,
                codigo: item.treinoProgramado.codigo,
                nivel: item.treinoProgramado.nivel,
                categoria: item.treinoProgramado.categoria,
                pontuacao: item.treinoProgramado.pontuacao,
                duracao: item.treinoProgramado.duracao,
                objetivo: item.treinoProgramado.objetivo,
                tipoTreino: item.treinoProgramado.tipoTreino,
              }
            : null,
            aulaAoVivo: item.aulaAoVivo
              ? {
                  id: item.aulaAoVivo.id,
                  titulo: item.aulaAoVivo.titulo,
                  descricao: item.aulaAoVivo.descricao,
                  status: item.aulaAoVivo.status,
                  dataInicio: item.aulaAoVivo.dataInicio,
                  dataFim: item.aulaAoVivo.dataFim,
                  inscricaoInicio: item.aulaAoVivo.inscricaoInicio,
                  inscricaoFim: item.aulaAoVivo.inscricaoFim,
                  thumbUrl: item.aulaAoVivo.thumbUrl,
                  replayDisponivel: item.aulaAoVivo.replayDisponivel,
                  metodologiaId: item.aulaAoVivo.metodologiaId,
                  metodologiaAvulsaId: item.aulaAoVivo.metodologiaAvulsaId,
                  itemId: item.aulaAoVivo.itemId,
                  itemAvulsaId: item.aulaAoVivo.itemAvulsaId,
                }
              : null,
          publicado: item.publicado,
          obrigatorio: item.obrigatorio,
        })),
      };
    });

    const pontosTotal = estruturas.reduce((accEstrutura, estrutura) => {
      const somaEstrutura = (estrutura.itens || []).reduce((accItem, item) => {
        const pontosItem =
          item.pontos ??
          (String(item.tipo).toUpperCase() === "TREINO"
            ? Number(item.treinoProgramado?.pontuacao ?? 0)
            : 0);

        return accItem + Number(pontosItem ?? 0);
      }, 0);

      return accEstrutura + somaEstrutura;
    }, 0);

    return res.json({
      id: metodologia.id,
      titulo: metodologia.titulo,
      descricao: metodologia.descricao,
      capaUrl: metodologia.capaUrl ?? null,
      publicoAlvo: metodologia.publicoAlvo,
      nivel: metodologia.nivel ?? "Base",
      totalSemanas: metodologia.totalSemanas ?? null,
      totalAssinantes: metodologia._count?.assinantes ?? 0,
      mediaAvaliacao: (metodologia as any).mediaAvaliacao ?? 0,
      totalReviews: (metodologia as any).totalReviews ?? 0,
      pontosTotal,
      criadorNome: metodologia.criadorUsuario?.nome ?? null,
      tipo: metodologia.tipo,
      estruturaTipo: metodologia.estruturaTipo,
      area: metodologia.area ?? null,
      geraBadge: !!metodologia.geraBadge,
      geraCertificado: !!metodologia.geraCertificado,
      estruturas,
      viewer: {
        isOwner,
        isAdmin,
        isAssinante: acessoFinal,
        temAcesso: acessoFinal,
        assinaturaTipo: hasAccess
          ? assinaturaTipo
          : isAdmin
            ? "LEARNING"
            : assinaturaTipo,
        expiraEm: assinatura?.expiraEm
          ? new Date(assinatura.expiraEm).toISOString()
          : null,
        podeAssinarAgora: isAdmin || isOwner ? false : podeAssinarAgora,
        motivoBloqueio: isAdmin || isOwner ? null : motivoBloqueio,
        podeAvaliar: !!userId && acessoFinal && !minhaAvaliacao,
        minhaAvaliacao: minhaAvaliacao
          ? {
              id: minhaAvaliacao.id,
              nota: minhaAvaliacao.nota,
              comentario: minhaAvaliacao.comentario,
              sentimento: minhaAvaliacao.sentimento,
              updatedAt: minhaAvaliacao.updatedAt.toISOString(),
            }
          : null,
        progresso: {
          concluidos: concluidosIds,
        },
        status: assinatura?.status ?? null,
        concluiuEm: assinatura?.concluiuEm
          ? new Date(assinatura.concluiuEm).toISOString()
          : null,
        quota: {
          limite,
          usadasNoMes,
          restantes: Math.max(0, limite - usadasNoMes),
        },
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao buscar detalhe da metodologia.");
  }
}

export async function assinarMetodologia(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const { id } = req.params;

    const origemRaw = String(
      req.query.origem ?? req.body?.origem ?? MetodologiaAssinaturaOrigem.LEARNING
    )
      .toUpperCase()
      .trim();

    const origem =
      origemRaw === "AVULSA"
        ? MetodologiaAssinaturaOrigem.AVULSA
        : MetodologiaAssinaturaOrigem.LEARNING;

    const alvo =
      origem === MetodologiaAssinaturaOrigem.AVULSA
        ? await prisma.metodologiaAvulsa.findUnique({
            where: { id },
            select: { id: true, ativo: true },
          })
        : await prisma.metodologia.findUnique({
            where: { id },
            select: { id: true, ativo: true },
          });

    if (!alvo || alvo.ativo === false) {
      return res.status(404).json({
        message:
          origem === MetodologiaAssinaturaOrigem.AVULSA
            ? "Metodologia avulsa não encontrada."
            : "Metodologia não encontrada.",
      });
    }

    if (origem === MetodologiaAssinaturaOrigem.AVULSA) {
      const avulsa = await prisma.metodologiaAvulsa.findUnique({
        where: { id },
        select: {
          id: true,
          ativo: true,
          precoAssinaturaMensal: true,
        },
      });

      if (!avulsa || !avulsa.ativo) {
        return res.status(404).json({
          message: "Metodologia avulsa não disponível.",
        });
      }

      const preco = Number(avulsa.precoAssinaturaMensal);

      if (!Number.isFinite(preco) || preco < 0) {
        return res.status(400).json({
          code: "PRECO_METODOLOGIA_INVALIDO",
          message: "O preço desta metodologia é inválido.",
        });
      }

      if (preco === 0) {
        const assinatura =
          await prisma.metodologiaAssinante.upsert({
            where: {
              metodologiaAvulsaId_usuarioId: {
                metodologiaAvulsaId: id,
                usuarioId: userId,
              },
            },
            create: {
              usuarioId: userId,
              metodologiaAvulsaId: id,
              origem: MetodologiaAssinaturaOrigem.AVULSA,
              status: MetodologiaAssinaturaStatus.ATIVA,
              iniciouEm: new Date(),
              expiraEm: null,
              progresso: {
                concluidos: [],
                pontosGanhos: 0,
              },
            },
            update: {
              status: MetodologiaAssinaturaStatus.ATIVA,
              cancelouEm: null,
              expiraEm: null,
            },
          });

        return res.json({
          ok: true,
          gratuita: true,
          assinatura,
        });
      }

      return res.status(402).json({
        code: "PRECISA_PAGAR_AVULSA",
        message:
          "Finalize o pagamento para liberar esta metodologia.",
      });
    }

    const existing =
      await prisma.metodologiaAssinante.findFirst({
        where: {
          usuarioId: userId,
          metodologiaId: id,
        },
      });

    if (existing && assinaturaDaAcesso(existing)) {
      return res.json({ ok: true, already: true });
    }

    const agora = new Date();
    const expiraEm = addMonths(agora, 1);

    if (origem === MetodologiaAssinaturaOrigem.LEARNING) {
      const contextoAtivo =
        await getContextoAssinaturaAtivo(
          userId
        );

      if (!contextoAtivo) {
        return res.status(403).json({
          code:
            "ACTIVE_CONTEXT_REQUIRED",

          message:
            "Selecione um perfil ativo para utilizar o Learning.",
        });
      }

      const assinaturasPrincipais =
        await (prisma as any)
          .assinatura
          .findMany({
            where: {
              usuarioId:
                userId,

              contextoKey:
                contextoAtivo.key,
            },

            orderBy: {
              startsAt:
                "desc",
            },
          });

      const assinaturaPrincipal = pickPrincipalAssinatura(assinaturasPrincipais as any[]);
      const limite = metodologiaLimitFromPlano(assinaturaPrincipal?.plano);

      if (limite <= 0) {
        return res.status(403).json({
          code: "PRECISA_LEARNING",
          message: "Você precisa ter Learning ativo para selecionar metodologias.",
        });
      }

      const inicioMes =
        startOfMonth(
          new Date()
        );

      const usadasNoMes =
        await prisma
          .metodologiaAssinante
          .count({
            where: {
              usuarioId:
                userId,

              origem:
                MetodologiaAssinaturaOrigem.LEARNING,

              iniciouEm: {
                gte:
                  inicioMes,
              },
            },
          });

      const iniciouEscolhaExistente =
        existing?.iniciouEm
          ? new Date(
              existing.iniciouEm
            )
          : null;

      const jaEscolhidaNoMes =
        Boolean(
          existing &&
            existing.origem ===
              MetodologiaAssinaturaOrigem.LEARNING &&
            iniciouEscolhaExistente &&
            !Number.isNaN(
              iniciouEscolhaExistente.getTime()
            ) &&
            iniciouEscolhaExistente >=
              inicioMes
        );

      if (
        usadasNoMes >= limite &&
        !jaEscolhidaNoMes
      ) {
        return res
          .status(403)
          .json({
            code:
              "LIMITE_METODOLOGIAS",

            message:
              `Seu plano permite escolher até ${limite} metodologia(s) Learning diferentes por mês.`,
          });
      }
    }

    const assinatura = existing
      ? await prisma.metodologiaAssinante.update({
          where: { id: existing.id },
          data: {
            origem: MetodologiaAssinaturaOrigem.LEARNING,
            status: MetodologiaAssinaturaStatus.ATIVA,
            iniciouEm: agora,
            expiraEm,
            cancelouEm: null,
            concluiuEm: null,
            metodologiaId: id,
            metodologiaAvulsaId: null,
          },
        })
      : await prisma.metodologiaAssinante.create({
          data: {
            usuarioId: userId,
            origem: MetodologiaAssinaturaOrigem.LEARNING,
            status: MetodologiaAssinaturaStatus.ATIVA,
            iniciouEm: agora,
            expiraEm,
            metodologiaId: id,
            metodologiaAvulsaId: null,
          },
        });

    return res.json({ ok: true, assinatura });
  } catch (e: any) {
    return sendError(res, e, "Erro ao assinar metodologia.");
  }
}

export async function deleteMetodologiaItens(
  req: Request,
  res: Response
) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return res.status(401).json({
        message: "Não autenticado.",
      });
    }

    const { metodologiaId } = req.params;

    const validacao =
      await validarMetodologiaDoCriador(
        metodologiaId,
        userId
      );

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    const del =
      await prisma.metodologiaItem.deleteMany({
        where: {
          metodologiaId,
        },
      });

    return res.json({
      ok: true,
      deleted: del.count,
    });
  } catch (e: any) {
    return sendError(
      res,
      e,
      "Erro ao limpar itens."
    );
  }
}

export async function criarAvaliacaoMetodologia(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { metodologiaId, nota, comentario, origem, sentimento } = req.body || {};

    const parseSentimento = (valor: any): SentimentoAvaliacao | null => {
      const raw = String(valor || "").trim();

      if (raw === SentimentoAvaliacao.ruim) return SentimentoAvaliacao.ruim;
      if (raw === SentimentoAvaliacao.medio) return SentimentoAvaliacao.medio;
      if (raw === SentimentoAvaliacao.otimo) return SentimentoAvaliacao.otimo;

      return null;
    };

    const sentimentoFinal = parseSentimento(sentimento);
    const origemFinal = String(origem || "LEARNING").toUpperCase().trim();
    const isAvulsa = origemFinal === "AVULSA";
    const isAdmin = await isAdminUser(userId);

    if (!metodologiaId || typeof metodologiaId !== "string") {
      return res.status(400).json({ message: "metodologiaId é obrigatório." });
    }

    const n = Number(nota);
    if (!Number.isFinite(n) || n < 0 || n > 5) {
      return res.status(400).json({ message: "nota inválida (0 a 5)." });
    }

    const existe = isAvulsa
      ? await prisma.metodologiaAvulsa.findUnique({
          where: { id: metodologiaId },
          select: { id: true },
        })
      : await prisma.metodologia.findUnique({
          where: { id: metodologiaId },
          select: { id: true },
        });

    if (!existe) {
      return res.status(404).json({ message: "Metodologia não encontrada." });
    }

    const assinatura = isAvulsa
      ? await prisma.metodologiaAssinante.findFirst({
          where: {
            usuarioId: userId,
            metodologiaAvulsaId: metodologiaId,
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            concluiuEm: true,
            progresso: true,
          },
        })
      : await prisma.metodologiaAssinante.findUnique({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId,
              usuarioId: userId,
            },
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            concluiuEm: true,
            progresso: true,
          },
        });

    const temAcesso = assinaturaDaAcesso(assinatura) || isAdmin;

    if (!temAcesso) {
      return res.status(403).json({
        message: "Você não possui acesso a esta metodologia.",
      });
    }

    if (!isAdmin && !assinatura?.concluiuEm) {
      const totalItens = isAvulsa
        ? await prisma.metodologiaAvulsaEstruturaItem.count({
            where: { estrutura: { metodologiaAvulsaId: metodologiaId }, publicado: true },
          })
        : await prisma.metodologiaEstruturaItem.count({
            where: { estrutura: { metodologiaId }, publicado: true },
          });

      const progresso: any = assinatura?.progresso || {};
      const concluidos: string[] = Array.isArray(progresso?.concluidos)
        ? progresso.concluidos.map(String)
        : [];
      const realmEnteConcluiu = totalItens > 0 && concluidos.length >= totalItens;

      if (!realmEnteConcluiu) {
        return res.status(400).json({
          message: "Conclua a metodologia antes de avaliá-la.",
        });
      }

      if (assinatura) {
        await prisma.metodologiaAssinante.update({
          where: { id: assinatura.id },
          data: {
            status: MetodologiaAssinaturaStatus.CONCLUIDA,
            concluiuEm: new Date(),
          },
        });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      let review: {
        id: string;
        nota: number;
        comentario: string | null;
        updatedAt: Date;
        sentimento: string | null;
      };

      if (isAvulsa) {
        const existente = await tx.avaliacaoMetodologia.findFirst({
          where: {
            usuarioId: userId,
            metodologiaAvulsaId: metodologiaId,
          },
          select: { id: true },
        });

        review = existente
          ? await tx.avaliacaoMetodologia.update({
              where: { id: existente.id },
              data: {
                nota: Math.round(n),
                comentario: asNullableString(comentario),
                sentimento: sentimentoFinal,
              },
              select: {
                id: true,
                nota: true,
                comentario: true,
                updatedAt: true,
                sentimento: true,
              },
            })
          : await tx.avaliacaoMetodologia.create({
              data: {
                usuarioId: userId,
                metodologiaId: null,
                metodologiaAvulsaId: metodologiaId,
                nota: Math.round(n),
                comentario: asNullableString(comentario),
                sentimento: sentimentoFinal,
              },
              select: {
                id: true,
                nota: true,
                comentario: true,
                updatedAt: true,
                sentimento: true,
              },
            });
      } else {
        review = await tx.avaliacaoMetodologia.upsert({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId,
              usuarioId: userId,
            },
          },
          create: {
            metodologiaId,
            metodologiaAvulsaId: null,
            usuarioId: userId,
            nota: Math.round(n),
            comentario: asNullableString(comentario),
            sentimento: sentimentoFinal,
          },
          update: {
            nota: Math.round(n),
            comentario: asNullableString(comentario),
            sentimento: sentimentoFinal,
          },
          select: {
            id: true,
            nota: true,
            comentario: true,
            updatedAt: true,
            sentimento: true,
          },
        });
      }

      const agg = await tx.avaliacaoMetodologia.aggregate({
        where: isAvulsa
          ? { metodologiaAvulsaId: metodologiaId }
          : { metodologiaId },
        _avg: { nota: true },
        _count: { _all: true },
      });

      const media = Number(agg._avg.nota ?? 0);
      const total = Number(agg._count._all ?? 0);

      if (isAvulsa) {
        await tx.metodologiaAvulsa.update({
          where: { id: metodologiaId },
          data: {
            mediaAvaliacao: media,
            totalReviews: total,
          },
        });
      } else {
        await tx.metodologia.update({
          where: { id: metodologiaId },
          data: {
            mediaAvaliacao: media,
            totalReviews: total,
          },
        });
      }

      return { review, media, total };
    });

    return res.status(201).json({
      ok: true,
      avaliacao: {
        id: result.review.id,
        nota: result.review.nota,
        comentario: result.review.comentario,
        updatedAt: result.review.updatedAt,
        sentimento: result.review.sentimento,
      },
      mediaAvaliacao: result.media,
      totalReviews: result.total,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao salvar avaliação da metodologia.");
  }
}

export async function concluirItemMetodologia(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const { id } = req.params;
    const { itemId } = req.body || {};

    const isAvulsa =
      req.originalUrl.includes("/metodologias-avulsas/") ||
      String(req.query.origemTipo || "").toUpperCase() === "AVULSA";

    if (!itemId || typeof itemId !== "string") {
      return res.status(400).json({ message: "itemId é obrigatório." });
    }

    const item = isAvulsa
    ? await prisma.metodologiaAvulsaEstruturaItem.findFirst({
        where: {
          id: itemId,
          estrutura: {
            metodologiaAvulsaId: id,
          },
        },
        select: {
          id: true,
          tipo: true,
          pontos: true,
          treinoProgramado: {
            select: {
              pontuacao: true,
            },
          },
          estrutura: {
            select: {
              id: true,
              pontosPorItem: true,
              modoExecucao: true,
              prazoFinal: true,
              percentualPerdaAtraso: true,
            },
          },
        },
      })
    : await prisma.metodologiaEstruturaItem.findFirst({
        where: {
          id: itemId,
          estrutura: {
            metodologiaId: id,
          },
        },
        select: {
          id: true,
          tipo: true,
          pontos: true,
          treinoProgramado: {
            select: {
              pontuacao: true,
            },
          },
          estrutura: {
            select: {
              id: true,
              pontosPorItem: true,
              modoExecucao: true,
              prazoFinal: true,
              percentualPerdaAtraso: true,
            },
          },
        },
      });

      if (!item) {
        return res.status(404).json({
          message: isAvulsa
            ? "Item não encontrado nessa metodologia avulsa."
            : "Item não encontrado nessa metodologia.",
        });
      }

    if (
      item.tipo === MetodologiaItemTipo.VIDEO ||
      item.tipo === MetodologiaItemTipo.AULA ||
      item.tipo === MetodologiaItemTipo.AULA_AO_VIVO
    ) {
      return res.status(409).json({
        code: "CONCLUSAO_REQUER_VALIDACAO",
        message:
          "A conclusão deste conteúdo precisa ser validada pelo servidor.",
      });
    }

    const assinatura = isAvulsa
      ? await prisma.metodologiaAssinante.findFirst({
          where: {
            usuarioId: userId,
            metodologiaAvulsaId: id,
          },
        })
      : await prisma.metodologiaAssinante.findUnique({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId: id,
              usuarioId: userId,
            },
          },
        });

    if (!assinatura || !assinaturaDaAcesso(assinatura)) {
      return res.status(403).json({ message: "Sem acesso à metodologia." });
    }

    const progresso: any = (assinatura as any).progresso || {};
    const concluidos: string[] = Array.isArray(progresso.concluidos) ? progresso.concluidos : [];
    const jaTinha = concluidos.includes(itemId);
    const novoConcluidos = jaTinha ? concluidos : [...concluidos, itemId];
    const pontosTotaisAntes = Number(progresso.pontosGanhos ?? 0);
    const pontosBase = Number(item.pontos ?? item.estrutura?.pontosPorItem ?? 0);
    const pontosGanhosAgora = jaTinha
      ? 0
      : aplicarPenalidadeAtraso(pontosBase, {
          modoExecucao: item.estrutura.modoExecucao ?? null,
          prazoFinal: item.estrutura.prazoFinal ?? null,
          percentualPerdaAtraso: item.estrutura.percentualPerdaAtraso ?? null,
        });

    const progressoNovo = {
      ...progresso,
      concluidos: novoConcluidos,
      pontosGanhos: pontosTotaisAntes + pontosGanhosAgora,
      atualizadoEm: new Date().toISOString(),
    };

    if (isAvulsa) {
      await prisma.metodologiaAssinante.update({
        where: { id: assinatura.id },
        data: { progresso: progressoNovo as any },
      });
    } else {
      await prisma.metodologiaAssinante.update({
        where: {
          metodologiaId_usuarioId: {
            metodologiaId: id,
            usuarioId: userId,
          },
        },
        data: { progresso: progressoNovo as any },
      });
    }

    const totalPublicados = isAvulsa
      ? await prisma.metodologiaAvulsaEstruturaItem.count({
          where: {
            publicado: true,
            estrutura: {
              metodologiaAvulsaId: id,
            },
          },
        })
      : await prisma.metodologiaEstruturaItem.count({
          where: {
            publicado: true,
            estrutura: {
              metodologiaId: id,
            },
          },
        });

    const metodologiaCompleta = totalPublicados > 0 && novoConcluidos.length >= totalPublicados;

    if (metodologiaCompleta) {
      if (isAvulsa) {
        await prisma.metodologiaAssinante.update({
          where: { id: assinatura.id },
          data: {
            status: MetodologiaAssinaturaStatus.CONCLUIDA as any,
            concluiuEm: new Date() as any,
          },
        });
      } else {
        await prisma.metodologiaAssinante.update({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId: id,
              usuarioId: userId,
            },
          },
          data: {
            status: MetodologiaAssinaturaStatus.CONCLUIDA as any,
            concluiuEm: new Date() as any,
          },
        });
      }

      try {
        if (!isAvulsa) {
          await unlockConquistaMetodologia(userId, id);
        }
      } catch (e) {
        console.error("Falha ao desbloquear conquista da metodologia:", e);
      }
    }

    return res.json({
      ok: true,
      jaTinha,
      pontosGanhosAgora,
      metodologiaCompleta,
      progresso: {
        concluidos: novoConcluidos,
        pontosGanhos: progressoNovo.pontosGanhos,
        totalPublicados,
        concluidosCount: novoConcluidos.length,
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao concluir item.");
  }
}

export async function createMetodologiaEstruturas(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { metodologiaId } = req.params;
    const validacao = await validarMetodologiaDoCriador(metodologiaId, userId);
    if (validacao && "erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({ message: validacao.erro.message });
    }

    const metodologia = validacao.metodologia;
    const body = req.body || {};
    const entrada = Array.isArray(body.estruturas) ? body.estruturas : [body];

    if (!entrada.length) {
      return res.status(400).json({ message: "Envie ao menos uma estrutura." });
    }

    const criadas = await prisma.$transaction(async (tx) => {
      const out: any[] = [];

      for (const item of entrada) {
        const titulo = String(item?.titulo ?? "").trim();
        const descricao = asNullableString(item?.descricao);
        const objetivo = asNullableString(item?.objetivo);
        const ordemInformada = asNullableNumber(item?.ordem);
        const tipoEstrutura = item?.tipo ?? metodologia.estruturaTipo;
        const duracaoSemanas = asNullableNumber(item?.duracaoSemanas);
        const treinosPorSemana = asNullableNumber(item?.treinosPorSemana);
        const quantidadeMinConclusao = asNullableNumber(item?.quantidadeMinConclusao);
        const pontosPorItem =
          metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA ? 5 : null;
        const bonusConsistencia =
          metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA ? 10 : null;
        const bonusFinal =
          metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA ? 15 : null;
        const prazoInicio = item?.prazoInicio ? new Date(item.prazoInicio) : null;
        const prazoFinal = item?.prazoFinal ? new Date(item.prazoFinal) : null;
        const percentualPerdaAtraso = asNullableNumber(item?.percentualPerdaAtraso);
        const permiteAtraso = asBool(item?.permiteAtraso, true);
        const modoExecucao = item?.modoExecucao ?? null;
        const ativo = asBool(item?.ativo, true);

        if (!titulo) {
          throw new Error("Cada estrutura precisa ter título.");
        }

        if (!isValidEnumValue(MetodologiaEstruturaTipo, tipoEstrutura)) {
          throw new Error(`Tipo de estrutura inválido para "${titulo}".`);
        }

        if (!metodologia.estruturaTipo) {
          throw new Error("A metodologia ainda não tem estruturaTipo definido. Atualize a metodologia antes de criar trilhas ou módulos.");
        }

        if (tipoEstrutura !== metodologia.estruturaTipo) {
          throw new Error(`A metodologia aceita apenas estruturas do tipo ${metodologia.estruturaTipo}.`);
        }

        if (!metodologia.estruturaTipo) {
          return res.status(400).json({
            message: "A metodologia precisa ter estruturaTipo definido antes de editar a estrutura.",
          });
        }

        if (metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA) {
          if (!duracaoSemanas || duracaoSemanas <= 0) {
            throw new Error(`A trilha "${titulo}" exige duracaoSemanas válida.`);
          }

          if (!treinosPorSemana || treinosPorSemana <= 0) {
            throw new Error(`A trilha "${titulo}" exige treinosPorSemana válido.`);
          }

          if (!modoExecucao || !isValidEnumValue(MetodologiaModoExecucao, modoExecucao)) {
            throw new Error(`modoExecucao inválido na trilha "${titulo}".`);
          }

          if (modoExecucao === MetodologiaModoExecucao.LIVRE) {
          }

          if (modoExecucao === MetodologiaModoExecucao.PRAZO_SUGERIDO) {
            if (!prazoFinal || Number.isNaN(prazoFinal.getTime())) {
              throw new Error(`A trilha "${titulo}" exige prazoFinal no modo PRAZO_SUGERIDO.`);
            }

            const hoje = new Date();
            hoje.setHours(0, 0, 0, 0);

            const minFinal = new Date(hoje);
            minFinal.setDate(minFinal.getDate() + 14);

            const maxFinal = new Date(hoje);
            maxFinal.setDate(maxFinal.getDate() + 56);

            if (prazoFinal < minFinal) {
              throw new Error(`A trilha "${titulo}" exige prazoFinal de no mínimo 2 semanas a partir de hoje.`);
            }

            if (prazoFinal > maxFinal) {
              throw new Error(`A trilha "${titulo}" exige prazoFinal de no máximo 8 semanas a partir de hoje.`);
            }

            const diffDias = Math.ceil(
              (prazoFinal.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24)
            );
            const esperadoDias = Number(duracaoSemanas || 0) * 7;

            if (Math.abs(diffDias - esperadoDias) > 7) {
              throw new Error(
                `O prazo final da trilha "${titulo}" deve ficar próximo da duração do ciclo (${duracaoSemanas} semanas).`
              );
            }
          }

          if (modoExecucao === MetodologiaModoExecucao.DESAFIO_FECHADO) {
            if (!prazoInicio || Number.isNaN(prazoInicio.getTime())) {
              throw new Error(`A trilha "${titulo}" exige prazoInicio no modo DESAFIO_FECHADO.`);
            }

            if (!prazoFinal || Number.isNaN(prazoFinal.getTime())) {
              throw new Error(`A trilha "${titulo}" exige prazoFinal no modo DESAFIO_FECHADO.`);
            }

            if (prazoFinal <= prazoInicio) {
              throw new Error(
                `Na trilha "${titulo}", prazoFinal deve ser maior que prazoInicio.`
              );
            }
          }
        }

        if (metodologia.estruturaTipo === MetodologiaEstruturaTipo.MODULO) {
        }

        let ordemFinal = ordemInformada;

        if (!ordemFinal || ordemFinal <= 0) {
          const last = await tx.metodologiaEstrutura.findFirst({
            where: { metodologiaId },
            orderBy: { ordem: "desc" },
            select: { ordem: true },
          });

          ordemFinal = (last?.ordem ?? 0) + 1;
        }

        const estruturaComMesmoNome = await tx.metodologiaEstrutura.findFirst({
          where: {
            titulo: {
              equals: titulo,
              mode: "insensitive",
            },
          },
          select: { id: true, titulo: true },
        });

        if (estruturaComMesmoNome) {
          throw new Error(`Já existe uma trilha/módulo com o nome "${titulo}". Escolha outro nome.`);
        }

        const nova = await tx.metodologiaEstrutura.create({
          data: {
            metodologiaId,
            tipo: tipoEstrutura,
            titulo,
            descricao,
            objetivo,
            ordem: ordemFinal,
            duracaoSemanas,
            treinosPorSemana,
            quantidadeMinConclusao,
            pontosPorItem,
            bonusConsistencia,
            bonusFinal,
            prazoInicio:
              metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA &&
              modoExecucao === MetodologiaModoExecucao.DESAFIO_FECHADO
                ? prazoInicio
                : null,

            prazoFinal:
              metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA
                ? (modoExecucao === MetodologiaModoExecucao.LIVRE ? null : prazoFinal)
                : prazoFinal,

            percentualPerdaAtraso:
              metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA
                ? (modoExecucao === MetodologiaModoExecucao.LIVRE ? null : (percentualPerdaAtraso ?? 20))
                : null,

            permiteAtraso:
              metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA
                ? (modoExecucao === MetodologiaModoExecucao.DESAFIO_FECHADO ? false : permiteAtraso)
                : true,

            modoExecucao:
              metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA
                ? modoExecucao
                : null,
            ativo,
          },
        });

        out.push(nova);
      }

      return out;
    });

    return res.status(201).json({ estruturas: criadas });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar estruturas da metodologia.");
  }
}

export async function updateMetodologiaEstrutura(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { metodologiaId, estruturaId } = req.params;

    const validacao = await validarMetodologiaDoCriador(metodologiaId, userId);
    if (validacao && "erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({ message: validacao.erro.message });
    }

    const metodologia = validacao.metodologia;

    const estrutura = await prisma.metodologiaEstrutura.findFirst({
      where: {
        id: estruturaId,
        metodologiaId,
      },
    });

    if (!estrutura) {
      return res.status(404).json({ message: "Estrutura não encontrada." });
    }

    const body = req.body || {};

    const titulo = body.titulo !== undefined ? String(body.titulo ?? "").trim() : undefined;
    const descricao = body.descricao !== undefined ? asNullableString(body.descricao) : undefined;
    const objetivo = body.objetivo !== undefined ? asNullableString(body.objetivo) : undefined;
    const ordem = body.ordem !== undefined ? asNullableNumber(body.ordem) : undefined;
    const ativo = body.ativo !== undefined ? asBool(body.ativo, true) : undefined;

    const duracaoSemanas =
      body.duracaoSemanas !== undefined ? asNullableNumber(body.duracaoSemanas) : undefined;
    const treinosPorSemana =
      body.treinosPorSemana !== undefined ? asNullableNumber(body.treinosPorSemana) : undefined;
    const quantidadeMinConclusao =
      body.quantidadeMinConclusao !== undefined
        ? asNullableNumber(body.quantidadeMinConclusao)
        : undefined;
    const pontosPorItem =
      body.pontosPorItem !== undefined ? asNullableNumber(body.pontosPorItem) : undefined;
    const bonusConsistencia =
      body.bonusConsistencia !== undefined
        ? asNullableNumber(body.bonusConsistencia)
        : undefined;
    const bonusFinal =
      body.bonusFinal !== undefined ? asNullableNumber(body.bonusFinal) : undefined;

    const prazoInicio =
      body.prazoInicio !== undefined
        ? (body.prazoInicio ? new Date(body.prazoInicio) : null)
        : undefined;

    const prazoFinal =
      body.prazoFinal !== undefined
        ? (body.prazoFinal ? new Date(body.prazoFinal) : null)
        : undefined;

    const percentualPerdaAtraso =
      body.percentualPerdaAtraso !== undefined
        ? asNullableNumber(body.percentualPerdaAtraso)
        : undefined;

    const permiteAtraso =
      body.permiteAtraso !== undefined ? asBool(body.permiteAtraso, true) : undefined;

    const modoExecucao =
      body.modoExecucao !== undefined ? (body.modoExecucao || null) : undefined;

    if (titulo !== undefined && !titulo) {
      return res.status(400).json({ message: "Título não pode ser vazio." });
    }

    if (
      modoExecucao !== undefined &&
      modoExecucao !== null &&
      !isValidEnumValue(MetodologiaModoExecucao, modoExecucao)
    ) {
      return res.status(400).json({ message: "modoExecucao inválido." });
    }

    const futuraDuracao =
      duracaoSemanas !== undefined ? duracaoSemanas : estrutura.duracaoSemanas;
    const futuroTreinos =
      treinosPorSemana !== undefined ? treinosPorSemana : estrutura.treinosPorSemana;
    const futuroModoExecucao =
      modoExecucao !== undefined ? modoExecucao : estrutura.modoExecucao;
    const futuroPrazoInicio =
      prazoInicio !== undefined ? prazoInicio : estrutura.prazoInicio;
    const futuroPrazoFinal =
      prazoFinal !== undefined ? prazoFinal : estrutura.prazoFinal;

    if (metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA) {
      if (!futuraDuracao || futuraDuracao <= 0) {
        return res.status(400).json({ message: "Trilhas exigem duracaoSemanas válida." });
      }

      if (!futuroTreinos || futuroTreinos <= 0) {
        return res.status(400).json({ message: "Trilhas exigem treinosPorSemana válido." });
      }

      if (!futuroModoExecucao || !isValidEnumValue(MetodologiaModoExecucao, futuroModoExecucao)) {
        return res.status(400).json({ message: "Trilhas exigem modoExecucao válido." });
      }

      if (futuroModoExecucao === MetodologiaModoExecucao.PRAZO_SUGERIDO) {
        if (!futuroPrazoFinal || Number.isNaN(new Date(futuroPrazoFinal).getTime())) {
          return res.status(400).json({
            message: 'Trilhas no modo "Com prazo sugerido" exigem prazoFinal.',
          });
        }
      }

      if (futuroModoExecucao === MetodologiaModoExecucao.DESAFIO_FECHADO) {
        if (!futuroPrazoInicio || Number.isNaN(new Date(futuroPrazoInicio).getTime())) {
          return res.status(400).json({
            message: 'Trilhas no modo "Desafio fechado" exigem prazoInicio.',
          });
        }

        if (!futuroPrazoFinal || Number.isNaN(new Date(futuroPrazoFinal).getTime())) {
          return res.status(400).json({
            message: 'Trilhas no modo "Desafio fechado" exigem prazoFinal.',
          });
        }

        if (new Date(futuroPrazoFinal) <= new Date(futuroPrazoInicio)) {
          return res.status(400).json({
            message: "prazoFinal deve ser maior que prazoInicio.",
          });
        }
      }
    }

    if (titulo !== undefined && titulo) {
      const estruturaComMesmoNome = await prisma.metodologiaEstrutura.findFirst({
        where: {
          id: { not: estruturaId },
          metodologiaId,
          titulo: {
            equals: titulo,
            mode: "insensitive",
          },
        },
        select: { id: true, titulo: true },
      });

      if (estruturaComMesmoNome) {
        throw new Error(`Já existe uma trilha/módulo com o nome "${titulo}". Escolha outro nome.`);
      }
    }

    const updated = await prisma.metodologiaEstrutura.update({
      where: { id: estruturaId },
      data: {
        ...(titulo !== undefined ? { titulo } : {}),
        ...(descricao !== undefined ? { descricao } : {}),
        ...(objetivo !== undefined ? { objetivo } : {}),
        ...(ordem !== undefined && ordem !== null ? { ordem } : {}),
        ...(ativo !== undefined ? { ativo } : {}),
        ...(duracaoSemanas !== undefined ? { duracaoSemanas } : {}),
        ...(treinosPorSemana !== undefined ? { treinosPorSemana } : {}),
        ...(quantidadeMinConclusao !== undefined ? { quantidadeMinConclusao } : {}),
        ...(metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA
          ? {
              pontosPorItem: 5,
              bonusConsistencia: 10,
              bonusFinal: 15,
            }
          : {
              pontosPorItem: null,
              bonusConsistencia: null,
              bonusFinal: null,
            }),
        ...(metodologia.estruturaTipo === MetodologiaEstruturaTipo.TRILHA
          ? {
              ...(prazoInicio !== undefined ? { prazoInicio } : {}),
              ...(prazoFinal !== undefined ? { prazoFinal } : {}),
              ...(percentualPerdaAtraso !== undefined ? { percentualPerdaAtraso } : {}),
              ...(permiteAtraso !== undefined ? { permiteAtraso } : {}),
              ...(modoExecucao !== undefined ? { modoExecucao } : {}),
            }
          : {
              prazoInicio: null,
              ...(prazoFinal !== undefined ? { prazoFinal } : {}),
              percentualPerdaAtraso: null,
              permiteAtraso: true,
              modoExecucao: null,
            }),
      },
      include: {
        itens: {
          orderBy: { ordem: "asc" },
        },
      },
    });

    return res.json({ estrutura: updated });
  } catch (e: any) {
    return sendError(res, e, "Erro ao atualizar estrutura da metodologia.");
  }
}

export async function deleteMetodologiaEstrutura(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { metodologiaId, estruturaId } = req.params;

    const validacao = await validarMetodologiaDoCriador(metodologiaId, userId);
    if (validacao && "erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({ message: validacao.erro.message });
    }

    const estrutura = await prisma.metodologiaEstrutura.findFirst({
      where: {
        id: estruturaId,
        metodologiaId,
      },
      select: {
        id: true,
        metodologiaId: true,
      },
    });

    if (!estrutura) {
      return res.status(404).json({ message: "Estrutura não encontrada." });
    }

    await prisma.$transaction(async (tx) => {
      await impedirExclusaoFisicaDeLive(tx, {
        OR: [
          { estruturaId },

          {
            item: {
              is: {
                estruturaId,
              },
            },
          },
        ],
      });

      await tx.metodologiaProgressoEstrutura.deleteMany({
        where: { estruturaId },
      });

      await tx.metodologiaEstruturaItem.deleteMany({
        where: { estruturaId },
      });

      await tx.metodologiaEstrutura.delete({
        where: { id: estruturaId },
      });
    });

    return res.json({ ok: true, deletedId: estruturaId });
  } catch (e: any) {
    return sendError(res, e, "Erro ao excluir estrutura da metodologia.");
  }
}

export async function createMetodologiaEstruturaItens(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { metodologiaId, estruturaId } = req.params;

    const validacao = await validarMetodologiaDoCriador(metodologiaId, userId);
    if (validacao && "erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({ message: validacao.erro.message });
    }

    const estrutura = await prisma.metodologiaEstrutura.findFirst({
      where: {
        id: estruturaId,
        metodologiaId,
      },
      select: {
        id: true,
        metodologiaId: true,
        tipo: true,
      },
    });

    if (!estrutura) {
      return res.status(404).json({ message: "Estrutura não encontrada." });
    }

    const body = req.body || {};
    const entrada = Array.isArray(body.itens) ? body.itens : [body];

    if (!entrada.length) {
      return res.status(400).json({ message: "Envie ao menos um item." });
    }

    const notificacoesIds: string[] = [];

    const created = await prisma.$transaction(async (tx) => {
      const out: any[] = [];

      for (const item of entrada) {
        const titulo = String(item?.titulo ?? "").trim();
        const descricao = asNullableString(item?.descricao);
        const tipo = item?.tipo;
        const ordemInformada = asNullableNumber(item?.ordem);
        const videoUrl = asNullableString(item?.videoUrl);
        const thumbUrl = asNullableString(item?.thumbUrl);
        const arquivoUrl = asNullableString(item?.arquivoUrl);
        const materialUrl = asNullableString(item?.materialUrl);
        const treinoProgramadoId = asNullableString(item?.treinoProgramadoId);
        const duracaoMinInformada = asNullableNumber(item?.duracaoMin);
        const duracaoMin =
          tipo === MetodologiaItemTipo.VIDEO ||
          tipo === MetodologiaItemTipo.AULA ||
          tipo === MetodologiaItemTipo.AULA_AO_VIVO
            ? duracaoMinInformada
            : null;

        let treinoPontuacao: number | null = null;

        if (treinoProgramadoId) {
          const treino = await tx.treinoProgramado.findUnique({
            where: { id: treinoProgramadoId },
            select: { id: true, pontuacao: true },
          });

          if (!treino) {
            throw new Error(`Treino não encontrado para o item "${titulo}".`);
          }

          treinoPontuacao = treino.pontuacao ?? 0;
        }

        const duracaoMinFinal =
          tipo === MetodologiaItemTipo.VIDEO || tipo === MetodologiaItemTipo.AULA
            ? asNullableNumber(item?.duracaoMin)
            : null;

        const pontosFinais = calcularPontuacaoItemBackend({
          tipo,
          duracaoMin: duracaoMinFinal,
          treinoPontuacao,
        });

        const obrigatorio = item?.obrigatorio !== undefined ? asBool(item?.obrigatorio, true) : true;
        const publicado = item?.publicado !== undefined ? asBool(item?.publicado, true) : true;

        if (!titulo) {
          throw new Error("Cada item precisa ter título.");
        }

        if (!isValidEnumValue(MetodologiaItemTipo, tipo)) {
          throw new Error(`Tipo de item inválido para "${titulo}".`);
        }

        if ((tipo === MetodologiaItemTipo.VIDEO || tipo === MetodologiaItemTipo.AULA) && !videoUrl) {
          throw new Error(`O item "${titulo}" exige videoUrl.`);
        }

        if (tipo === MetodologiaItemTipo.TREINO && !treinoProgramadoId) {
          throw new Error(`O item "${titulo}" exige treinoProgramadoId.`);
        }

        if (tipo === MetodologiaItemTipo.MATERIAL && !arquivoUrl && !materialUrl) {
          throw new Error(`O item "${titulo}" exige arquivoUrl ou materialUrl.`);
        }

        if (treinoProgramadoId) {
          const treino = await tx.treinoProgramado.findUnique({
            where: { id: treinoProgramadoId },
            select: { id: true, pontuacao: true },
          });

          if (!treino) {
            throw new Error(`Treino não encontrado para o item "${titulo}".`);
          }

          treinoPontuacao = treino.pontuacao ?? 0;
        }

        let ordemFinal = ordemInformada;

        if (!ordemFinal || ordemFinal <= 0) {
          const last = await tx.metodologiaEstruturaItem.findFirst({
            where: { estruturaId },
            orderBy: { ordem: "desc" },
            select: { ordem: true },
          });

          ordemFinal = (last?.ordem ?? 0) + 1;
        }

        const pontos = calcularPontuacaoItemBackend({
          tipo,
          duracaoMin,
          treinoPontuacao,
        });

        const novo = await tx.metodologiaEstruturaItem.create({
          data: {
            estruturaId,
            ordem: ordemFinal,
            titulo,
            descricao,
            tipo,
            videoUrl: tipo === MetodologiaItemTipo.AULA_AO_VIVO ? null : videoUrl,
            thumbUrl,
            arquivoUrl,
            materialUrl,
            treinoProgramadoId,
            pontos,
            duracaoMin,
            obrigatorio,
            publicado,
          },
          include: {
            treinoProgramado: {
              select: {
                id: true,
                nome: true,
                codigo: true,
                imagemUrl: true,
                nivel: true,
                categoria: true,
                pontuacao: true,
                duracao: true,
                objetivo: true,
                tipoTreino: true,
              },
            },
            aulaAoVivo: true,
          },
        });

        if (tipo === MetodologiaItemTipo.AULA_AO_VIVO) {
          await upsertAulaAoVivoParaItem({
            tx,
            notificacoesIds,
            userId,
            itemPayload: item,
            itemCriadoId: novo.id,
            tituloItem: titulo,
            descricaoItem: descricao,
            duracaoMin,
            thumbUrl,
            metodologiaId,
            estruturaId,
          });
        }

        if (tipo === MetodologiaItemTipo.TREINO && treinoProgramadoId) {
          await tx.metodologiaTreino.upsert({
            where: {
              metodologiaId_treinoProgramadoId: {
                metodologiaId,
                treinoProgramadoId,
              },
            },
            update: {},
            create: {
              metodologiaId,
              treinoProgramadoId,
            },
          });
        }

        out.push(novo);
      }

      return out;
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    return res.status(201).json({ itens: created });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar itens da estrutura.");
  }
}

export async function deleteMetodologiaEstruturaItens(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { metodologiaId, estruturaId } = req.params;

    const validacao = await validarMetodologiaDoCriador(metodologiaId, userId);
    if (validacao && "erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({ message: validacao.erro.message });
    }

    const estrutura = await prisma.metodologiaEstrutura.findFirst({
      where: {
        id: estruturaId,
        metodologiaId,
      },
      select: { id: true },
    });

    if (!estrutura) {
      return res.status(404).json({ message: "Estrutura não encontrada." });
    }

    const itemIds = Array.isArray(req.body?.itemIds) ? req.body.itemIds.filter(Boolean) : [];

    const deleted = await prisma.$transaction(
      async tx => {
        await impedirExclusaoFisicaDeLive(tx, {
          item: {
            is: {
              estruturaId,

              ...(itemIds.length
                ? {
                    id: {
                      in: itemIds,
                    },
                  }
                : {}),
            },
          },
        });

        return tx.metodologiaEstruturaItem.deleteMany({
          where: {
            estruturaId,

            ...(itemIds.length
              ? {
                  id: {
                    in: itemIds,
                  },
                }
              : {}),
          },
        });
      }
    );

    return res.json({
      ok: true,
      deleted: deleted.count,
      mode: itemIds.length ? "selected" : "all",
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao excluir itens da estrutura.");
  }
}

export async function concluirEstruturaItemMetodologia(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { id: metodologiaId, estruturaId } = req.params;
    const itemId = String(req.body?.itemId ?? "").trim();

    if (!itemId) {
      return res.status(400).json({ message: "itemId é obrigatório." });
    }

    const isAvulsa =
      req.originalUrl.includes("/metodologias-avulsas/") ||
      String(req.query.origemTipo || "").toUpperCase() === "AVULSA";

    const isAdmin = await isAdminUser(userId);

    const metodologiaBase = isAvulsa
      ? await prisma.metodologiaAvulsa.findUnique({
          where: { id: metodologiaId },
          select: { id: true, ativo: true },
        })
      : await prisma.metodologia.findUnique({
          where: { id: metodologiaId },
          select: { id: true, ativo: true },
        });

    if (!metodologiaBase) {
      return res.status(404).json({
        message: isAvulsa
          ? "Metodologia avulsa não encontrada."
          : "Metodologia não encontrada.",
      });
    }

    if (!isAdmin && metodologiaBase.ativo === false) {
      return res.status(404).json({
        message: isAvulsa
          ? "Metodologia avulsa não encontrada."
          : "Metodologia não encontrada.",
      });
    }

    let assinatura = isAvulsa
      ? await prisma.metodologiaAssinante.findFirst({
          where: {
            usuarioId: userId,
            metodologiaAvulsaId: metodologiaId,
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        })
      : await prisma.metodologiaAssinante.findUnique({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId,
              usuarioId: userId,
            },
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        });

    if (!assinatura && isAdmin) {
      if (isAvulsa) {
        const existeAvulsa = await prisma.metodologiaAvulsa.findUnique({
          where: { id: metodologiaId },
          select: { id: true },
        });

        if (!existeAvulsa) {
          return res.status(404).json({
            message: "Metodologia avulsa não encontrada para criar assinatura do admin.",
          });
        }

        assinatura = await prisma.metodologiaAssinante.create({
          data: {
            usuarioId: userId,
            metodologiaAvulsaId: metodologiaId,
            origem: MetodologiaAssinaturaOrigem.AVULSA,
            status: MetodologiaAssinaturaStatus.ATIVA,
            iniciouEm: new Date(),
            progresso: {
              concluidos: [],
              pontosGanhos: 0,
              atualizadoEm: new Date().toISOString(),
            } as any,
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        });
      } else {
        const existeLearning = await prisma.metodologia.findUnique({
          where: { id: metodologiaId },
          select: { id: true },
        });

        if (!existeLearning) {
          return res.status(404).json({
            message: "Metodologia não encontrada para criar assinatura do admin.",
          });
        }

        assinatura = await prisma.metodologiaAssinante.create({
          data: {
            usuarioId: userId,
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
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        });
      }
    }

    const temAcesso = assinaturaDaAcesso(assinatura) || isAdmin;

    if (!temAcesso) {
      return res.status(403).json({ message: "Você não possui acesso a esta metodologia." });
    }

    if (!isAdmin && assinatura?.status === MetodologiaAssinaturaStatus.CANCELADA) {
      return res.status(403).json({ message: "Você não possui acesso a esta metodologia." });
    }

    if (
      !isAdmin &&
      assinatura?.expiraEm &&
      new Date(assinatura.expiraEm) <= new Date()
    ) {
      return res.status(403).json({ message: "Sua assinatura desta metodologia expirou." });
    }

    const item = isAvulsa
      ? await prisma.metodologiaAvulsaEstruturaItem.findFirst({
          where: {
            id: itemId,
            estruturaId,
            publicado: true,
            estrutura: {
              metodologiaAvulsaId: metodologiaId,
              ativo: true,
            },
          },
          include: {
            estrutura: {
              select: {
                id: true,
                metodologiaAvulsaId: true,
                titulo: true,
                pontosPorItem: true,
                modoExecucao: true,
                prazoFinal: true,
                percentualPerdaAtraso: true,
              },
            },
            treinoProgramado: {
              select: {
                pontuacao: true,
              },
            },
          },
        })
      : await prisma.metodologiaEstruturaItem.findFirst({
          where: {
            id: itemId,
            estruturaId,
            publicado: true,
            estrutura: {
              metodologiaId,
              ativo: true,
            },
          },
          include: {
            estrutura: {
              select: {
                id: true,
                metodologiaId: true,
                titulo: true,
                pontosPorItem: true,
                modoExecucao: true,
                prazoFinal: true,
                percentualPerdaAtraso: true,
              },
            },
            treinoProgramado: {
              select: {
                pontuacao: true,
              },
            },
          },
        });

    if (!item) {
      return res.status(404).json({ message: "Item da estrutura não encontrado." });
    }

    const tipo = String(item.tipo || "").toUpperCase();

    const exigeVideoAssistido = tipo === "VIDEO" || tipo === "AULA";

    if (exigeVideoAssistido) {
      const concluidosAnteriores: string[] = Array.isArray(
        (assinatura?.progresso as any)?.concluidos
      ) ? (assinatura?.progresso as any).concluidos.map(String) : [];

      // Conclusões históricas são idempotentes: não removemos pontos já concedidos.
      if (!concluidosAnteriores.includes(itemId)) {
        const percentualAssistido = await consultarPercentualVideoMetodologia({
          usuarioId: userId,
          origemTipo: isAvulsa ? "AVULSA" : "LEARNING",
          metodologiaId,
          itemId,
        });

        if (percentualAssistido < 90) {
          return res.status(409).json({
            code: "VIDEO_PERCENTUAL_INSUFICIENTE",
            message: "Assista pelo menos 90% do vídeo para concluir este item.",
            percentualAssistido,
            percentualNecessario: 90,
          });
        }
      }
    }

    if (tipo === "AULA_AO_VIVO") {
      const concluidosAnteriores: string[] =
        Array.isArray(
          (assinatura?.progresso as any)?.concluidos
        )
          ? (assinatura?.progresso as any).concluidos.map(
              String
            )
          : [];

      // Preserva idempotência de conteúdos já concluídos.
      if (!concluidosAnteriores.includes(itemId)) {
        const aula = await prisma.aulaAoVivo.findFirst({
          where: isAvulsa
            ? {
                metodologiaAvulsaId: metodologiaId,
                estruturaAvulsaId: estruturaId,
                itemAvulsaId: itemId,
              }
            : {
                metodologiaId,
                estruturaId,
                itemId,
              },
          select: {
            id: true,
            status: true,
          },
        });

        if (!aula) {
          return res.status(409).json({
            code: "AULA_AO_VIVO_NAO_VINCULADA",
            message:
              "Nenhuma aula ao vivo está vinculada a este item.",
          });
        }

        const [presenca, progressoReplay] =
          await Promise.all([
            prisma.aulaAoVivoPresenca.findUnique({
              where: {
                aulaAoVivoId_usuarioId: {
                  aulaAoVivoId: aula.id,
                  usuarioId: userId,
                },
              },
              select: {
                segundosAoVivoAcumulados: true,
              },
            }),

            prisma.aulaAoVivoProgressoVideo.findUnique({
              where: {
                aulaAoVivoId_usuarioId: {
                  aulaAoVivoId: aula.id,
                  usuarioId: userId,
                },
              },
              select: {
                concluido: true,
              },
            }),
          ]);

        const segundosAoVivo =
          presenca?.segundosAoVivoAcumulados ?? 0;

        const presencaValida =
          segundosAoVivo >= 300;

        const replayValido =
          aula.status === "FINALIZADA" &&
          progressoReplay?.concluido === true;

        if (!presencaValida && !replayValido) {
          return res.status(409).json({
            code: "AULA_AO_VIVO_PARTICIPACAO_INSUFICIENTE",
            message:
              "Participe de pelo menos 5 minutos da live ou assista a 90% do replay para concluir este item.",
            segundosAoVivoAcumulados: segundosAoVivo,
            segundosNecessarios: 300,
            replayConcluido: false,
          });
        }
      }
    }

    if (!assinatura) {
      return res.status(403).json({ message: "Você não possui acesso a esta metodologia." });
    }

    const [totalItensEstrutura, totalItensConcluidosEstrutura, concluidosAtualizados] =

    await prisma.$transaction(async (tx) => {
      // Impede duas conclusões simultâneas de atualizar
      // a mesma assinatura com versões diferentes do JSON.
      await tx.$queryRaw`
        SELECT "id"
        FROM "MetodologiaAssinante"
        WHERE "id" = ${assinatura.id}
        FOR UPDATE
      `;

      const assinaturaBloqueada =
        await tx.metodologiaAssinante.findUniqueOrThrow({
          where: {
            id: assinatura.id,
          },
          select: {
            progresso: true,
          },
        });

      const progressoAssinaturaAtual: any =
        assinaturaBloqueada.progresso &&
        typeof assinaturaBloqueada.progresso === "object" &&
        !Array.isArray(assinaturaBloqueada.progresso)
          ? { ...(assinaturaBloqueada.progresso as any) }
          : {};

      const concluidosLegado: string[] =
        Array.isArray(progressoAssinaturaAtual.concluidos)
          ? progressoAssinaturaAtual.concluidos.map(
              (v: any) => String(v)
            )
          : [];

      const jaEstavaConcluido =
        concluidosLegado.includes(itemId);

      if (!jaEstavaConcluido) {
        concluidosLegado.push(itemId);
      }

      const pontosBase = Number(
        item.pontos ??
        item.estrutura?.pontosPorItem ??
        (String(item.tipo || "").toUpperCase() === "TREINO"
          ? item.treinoProgramado?.pontuacao
          : 0) ??
        0
      );

      const pontosItem = jaEstavaConcluido
        ? 0
        : aplicarPenalidadeAtraso(pontosBase, {
            modoExecucao: item.estrutura?.modoExecucao ?? null,
            prazoFinal: item.estrutura?.prazoFinal ?? null,
            percentualPerdaAtraso: item.estrutura?.percentualPerdaAtraso ?? null,
          });

      const itensDaEstrutura = isAvulsa
        ? await tx.metodologiaAvulsaEstruturaItem.findMany({
            where: { estruturaId, publicado: true },
            select: { id: true },
          })
        : await tx.metodologiaEstruturaItem.findMany({
            where: { estruturaId, publicado: true },
            select: { id: true },
          });

      const idsDaEstrutura = new Set(
        itensDaEstrutura.map((item) => item.id)
      );

      const itensPublicados = idsDaEstrutura.size;

      const concluidosDaEstrutura = Array.from(
        new Set(
          concluidosLegado.filter((id) =>
            idsDaEstrutura.has(id)
          )
        )
      );

      const totalConcluidosEstrutura =
        concluidosDaEstrutura.length;

      const statusEstrutura =
        itensPublicados > 0 &&
        totalConcluidosEstrutura >= itensPublicados
          ? MetodologiaProgressoStatus.CONCLUIDA
          : totalConcluidosEstrutura > 0
            ? MetodologiaProgressoStatus.EM_ANDAMENTO
            : MetodologiaProgressoStatus.NAO_INICIADA;

      progressoAssinaturaAtual.concluidos = concluidosLegado;
      progressoAssinaturaAtual.pontosGanhos = Number(progressoAssinaturaAtual.pontosGanhos ?? 0) + pontosItem;
      progressoAssinaturaAtual.ultimoItemConcluidoId = itemId;
      progressoAssinaturaAtual.atualizadoEm = new Date().toISOString();

      if (isAvulsa) {
        const estruturasMap =
          progressoAssinaturaAtual.estruturas &&
          typeof progressoAssinaturaAtual.estruturas === "object"
            ? { ...progressoAssinaturaAtual.estruturas }
            : {};

        const estruturaAtual =
          estruturasMap[estruturaId] && typeof estruturasMap[estruturaId] === "object"
            ? { ...estruturasMap[estruturaId] }
            : {};

        estruturaAtual.status = statusEstrutura;
        estruturaAtual.concluidos = concluidosDaEstrutura;
        estruturaAtual.itensConcluidos = totalConcluidosEstrutura;
        estruturaAtual.ultimoItemConcluidoId = itemId;
        estruturaAtual.ultimoAcessoEm = new Date().toISOString();
        if (!estruturaAtual.iniciadoEm) estruturaAtual.iniciadoEm = new Date().toISOString();
        if (statusEstrutura === MetodologiaProgressoStatus.CONCLUIDA) {
          estruturaAtual.concluidoEm = new Date().toISOString();
        }

        estruturasMap[estruturaId] = estruturaAtual;
        progressoAssinaturaAtual.estruturas = estruturasMap;

        await tx.metodologiaAssinante.update({
          where: { id: assinatura.id },
          data: {
            progresso: progressoAssinaturaAtual,
          },
        });
      } else {
        const progressoExistente = await tx.metodologiaProgressoEstrutura.findUnique({
          where: {
            metodologiaAssinanteId_estruturaId: {
              metodologiaAssinanteId: assinatura.id,
              estruturaId,
            },
          },
        });

        const payloadAtual: any =
          progressoExistente?.progresso && typeof progressoExistente.progresso === "object"
            ? { ...(progressoExistente.progresso as any) }
            : {};

        payloadAtual.concluidos = concluidosDaEstrutura;
        payloadAtual.ultimoItemConcluidoId = itemId;
        payloadAtual.pontosGanhos = Number(payloadAtual.pontosGanhos ?? 0) + pontosItem;

        await tx.metodologiaProgressoEstrutura.upsert({
          where: {
            metodologiaAssinanteId_estruturaId: {
              metodologiaAssinanteId: assinatura.id,
              estruturaId,
            },
          },
          create: {
            metodologiaAssinanteId: assinatura.id,
            estruturaId,
            status: statusEstrutura,
            iniciadoEm: new Date(),
            concluidoEm:
              statusEstrutura === MetodologiaProgressoStatus.CONCLUIDA ? new Date() : null,
            cicloInicioEm: new Date(),
            itensConcluidos: totalConcluidosEstrutura,
            pontosGanhos: Number(payloadAtual.pontosGanhos ?? 0),
            ultimoAcessoEm: new Date(),
            progresso: payloadAtual,
          },
          update: {
            status: statusEstrutura,
            concluidoEm:
              statusEstrutura === MetodologiaProgressoStatus.CONCLUIDA ? new Date() : null,
            itensConcluidos: totalConcluidosEstrutura,
            pontosGanhos: Number(payloadAtual.pontosGanhos ?? 0),
            ultimoAcessoEm: new Date(),
            progresso: payloadAtual,
          },
        });

        await tx.metodologiaAssinante.update({
          where: { id: assinatura.id },
          data: {
            progresso: progressoAssinaturaAtual,
          },
        });
      }

      return [
        itensPublicados,
        totalConcluidosEstrutura,
        concluidosLegado,
      ] as const;
    });

    if (!isAvulsa) {
      await recalcularStatusMetodologiaAssinante(metodologiaId, userId);
    } else {
      const primeiraConclusao = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "MetodologiaAssinante"
          WHERE "id" = ${assinatura.id} FOR UPDATE
        `;
        const totalItensPublicadosMetodologia =
        await tx.metodologiaAvulsaEstruturaItem.count({
          where: {
            estrutura: {
              metodologiaAvulsaId: metodologiaId,
            },
            publicado: true,
          },
        });

      const assinaturaAtualizada = await tx.metodologiaAssinante.findUnique({
        where: { id: assinatura.id },
        select: { progresso: true, concluiuEm: true, status: true },
      });

      const payload: any =
        assinaturaAtualizada?.progresso && typeof assinaturaAtualizada.progresso === "object"
          ? { ...(assinaturaAtualizada.progresso as any) }
          : {};

      const estruturasProgresso =
        payload.estruturas &&
        typeof payload.estruturas === "object" &&
        !Array.isArray(payload.estruturas)
          ? payload.estruturas
          : {};

      const estruturasAtivas =
        await tx.metodologiaAvulsaEstrutura.findMany({
          where: {
            metodologiaAvulsaId: metodologiaId,
            ativo: true,
          },
          select: { id: true },
        });

      const totalEstruturasConcluidas =
        estruturasAtivas.filter(
          (estrutura) =>
            (estruturasProgresso as Record<string, any>)[
              estrutura.id
            ]?.status === MetodologiaProgressoStatus.CONCLUIDA
        ).length;

      const totalEstruturasAtivas = estruturasAtivas.length;

      payload.totalItens = totalItensPublicadosMetodologia;
      payload.estruturasConcluidas = totalEstruturasConcluidas;

      const concluiuTudo =
        totalEstruturasAtivas > 0 && totalEstruturasConcluidas >= totalEstruturasAtivas;

      const primeiraConclusaoLocal =
        concluiuTudo &&
        !assinaturaAtualizada?.concluiuEm;

      await tx.metodologiaAssinante.update({
        where: { id: assinatura.id },
        data: {
          progresso: payload,
          pontosGanhos: Number(payload.pontosGanhos ?? 0),
          status: concluiuTudo
            ? (MetodologiaAssinaturaStatus.CONCLUIDA as any)
            : assinaturaAtualizada?.status,
          concluiuEm: concluiuTudo
            ? (assinaturaAtualizada?.concluiuEm ?? new Date())
            : assinaturaAtualizada?.concluiuEm,
        },
      });

      return primeiraConclusaoLocal;
      });

      if (primeiraConclusao) {
        const avulsa = await prisma.metodologiaAvulsa.findUnique({
          where: { id: metodologiaId },
          select: {
            titulo: true,
            capaUrl: true,
          },
        });

        await prisma.atividadeRecente.create({
          data: {
            usuarioId: userId,
            tipo: "Metodologia",
            titulo: `Metodologia concluída: ${avulsa?.titulo || "Metodologia"}`,
            imagemUrl: avulsa?.capaUrl ?? null,
            link: `/learning/${metodologiaId}?origem=avulsa`,
          },
        }).catch(() => null);
      }
    }

    return res.json({
      ok: true,
      estruturaId,
      itemId,
      totalItensEstrutura,
      totalItensConcluidosEstrutura,
      estruturaConcluida:
        totalItensEstrutura > 0 && totalItensConcluidosEstrutura >= totalItensEstrutura,
      progresso: {
        concluidos: concluidosAtualizados,
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao concluir item da estrutura da metodologia.");
  }
}

export async function createMetodologiaCompleta(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const permissaoCriacao = await getPermissaoCriacaoMetodologia(userId);
    if (!permissaoCriacao.podeCriar) {
      return res.status(403).json({
        code: "CRIACAO_METODOLOGIA_BLOQUEADA",
        message: "Apenas professor, clube, escolinha ou admin podem criar metodologias.",
        detalhes: permissaoCriacao,
      });
    }

    const {
      titulo,
      descricao,
      capaUrl,
      publicoAlvo,
      tipo,
      estruturaTipo,
      area,
      geraBadge,
      geraCertificado,
      estruturas,
    } = req.body || {};

    if (!titulo || typeof titulo !== "string") {
      return res.status(400).json({ message: "Título é obrigatório." });
    }

    if (!Array.isArray(estruturas) || estruturas.length === 0) {
      return res.status(400).json({ message: "Adicione pelo menos uma trilha/módulo." });
    }

    const tituloTrim = titulo.trim();

    const metodologiaComMesmoNome = await prisma.metodologia.findFirst({
      where: {
        titulo: {
          equals: tituloTrim,
          mode: "insensitive",
        },
        criadorUsuarioId: userId,
      },
      select: { id: true },
    });

    if (metodologiaComMesmoNome) {
      return res.status(400).json({
        message: `Você já possui uma metodologia com o nome "${tituloTrim}". Escolha outro nome.`,
      });
    }

    if (!tipo || !Object.values(MetodologiaTipo).includes(tipo)) {
      return res.status(400).json({ message: "tipo inválido." });
    }

    if (!estruturaTipo || !Object.values(MetodologiaEstruturaTipo).includes(estruturaTipo)) {
      return res.status(400).json({ message: "estruturaTipo inválido." });
    }

    if (
      tipo === MetodologiaTipo.TRILHAS_TREINO &&
      estruturaTipo !== MetodologiaEstruturaTipo.TRILHA
    ) {
      return res.status(400).json({
        message: "Metodologia de trilhas de treino deve usar estruturaTipo=TRILHA.",
      });
    }

    if (
      tipo === MetodologiaTipo.CURSO_FORMACAO &&
      estruturaTipo !== MetodologiaEstruturaTipo.MODULO
    ) {
      return res.status(400).json({
        message: "Metodologia de curso/formação deve usar estruturaTipo=MODULO.",
      });
    }

    const usuario = await prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        tipo: true,
        professor: { select: { id: true } },
        clube: { select: { id: true } },
        escolinha: { select: { id: true } },
      },
    });

    const professorId =
      usuario?.tipo === "Professor" ? usuario?.professor?.id ?? null : null;

    const clubeId =
      usuario?.tipo === "Clube" ? usuario?.clube?.id ?? null : null;

    const escolinhaId =
      usuario?.tipo === "Escolinha" ? usuario?.escolinha?.id ?? null : null;

    const criada = await prisma.$transaction(async (tx) => {
      const metodologia = await tx.metodologia.create({
        data: {
          titulo: tituloTrim,
          descricao: asNullableString(descricao),
          capaUrl: asNullableString(capaUrl),
          publicoAlvo,
          tipo,
          estruturaTipo,
          area,
          geraBadge: asBool(geraBadge),
          geraCertificado: asBool(geraCertificado),
          criadorUsuarioId: userId,
          professorId,
          clubeId,
          escolinhaId,
          ativo: false,
        },
      });

      for (let i = 0; i < estruturas.length; i++) {
        const estrutura = estruturas[i];
        const tituloEstrutura = String(estrutura?.titulo || "").trim();

        if (!tituloEstrutura) {
          throw new Error(`A estrutura ${i + 1} precisa ter título.`);
        }

        const estruturaComMesmoNome = await tx.metodologiaEstrutura.findFirst({
          where: {
            metodologiaId: metodologia.id,
            titulo: {
              equals: tituloEstrutura,
              mode: "insensitive",
            },
          },
          select: { id: true },
        });

        if (estruturaComMesmoNome) {
          throw new Error(`Já existe uma trilha/módulo com o nome "${tituloEstrutura}". Escolha outro nome.`);
        }

        if (
          estruturaTipo === MetodologiaEstruturaTipo.TRILHA &&
          estrutura.modoExecucao === MetodologiaModoExecucao.DESAFIO_FECHADO
        ) {
          if (!estrutura.prazoInicio) {
            throw new Error(`A trilha "${tituloEstrutura}" exige prazoInicio.`);
          }
          if (!estrutura.prazoFinal) {
            throw new Error(`A trilha "${tituloEstrutura}" exige prazoFinal.`);
          }
          if (new Date(estrutura.prazoFinal) <= new Date(estrutura.prazoInicio)) {
            throw new Error(`Na trilha "${tituloEstrutura}", prazoFinal deve ser maior que prazoInicio.`);
          }
        }

        const novaEstrutura = await tx.metodologiaEstrutura.create({
          data: {
            metodologiaId: metodologia.id,
            tipo: estruturaTipo,
            titulo: tituloEstrutura,
            descricao: asNullableString(estrutura?.descricao),
            objetivo: asNullableString(estrutura?.objetivo),
            ordem: i + 1,
            duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
            treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
            quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
            pontosPorItem:
              estruturaTipo === MetodologiaEstruturaTipo.TRILHA ? 5 : null,
            bonusConsistencia:
              estruturaTipo === MetodologiaEstruturaTipo.TRILHA ? 10 : null,
            bonusFinal:
              estruturaTipo === MetodologiaEstruturaTipo.TRILHA ? 15 : null,
            prazoInicio: asNullableString(estrutura?.prazoInicio) ? new Date(estrutura.prazoInicio) : null,
            prazoFinal: asNullableString(estrutura?.prazoFinal) ? new Date(estrutura.prazoFinal) : null,
            percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
            permiteAtraso: asBool(estrutura?.permiteAtraso, true),
            modoExecucao: estruturaTipo === MetodologiaEstruturaTipo.TRILHA ? estrutura?.modoExecucao : null,
            ativo: estrutura?.ativo ?? true,
          },
        });


        const itens = Array.isArray(estrutura?.itens) ? estrutura.itens : [];

        for (let j = 0; j < itens.length; j++) {
          const item = itens[j];
          const tituloItem = String(item?.titulo || "").trim();
          const tipo = item?.tipo;
          const treinoProgramadoId = asNullableString(item?.treinoProgramadoId);

          if (!tituloItem) {
            throw new Error(`O item ${j + 1} da estrutura "${tituloEstrutura}" precisa ter título.`);
          }

          if ((item.tipo === "VIDEO" || item.tipo === "AULA") && !String(item.videoUrl || "").trim()) {
            throw new Error(`O item "${tituloItem}" precisa ter vídeo.`);
          }

          if (item.tipo === "MATERIAL" && !String(item.arquivoUrl || item.materialUrl || "").trim()) {
            throw new Error(`O item "${tituloItem}" precisa ter arquivo ou link do material.`);
          }

          const duracaoMinFinal =
            tipo === MetodologiaItemTipo.VIDEO ||
            tipo === MetodologiaItemTipo.AULA ||
            tipo === MetodologiaItemTipo.AULA_AO_VIVO
              ? asNullableNumber(item?.duracaoMin)
              : null;

          let treinoPontuacao: number | null = null;

          if (treinoProgramadoId) {
            const treino = await tx.treinoProgramado.findUnique({
              where: { id: treinoProgramadoId },
              select: { id: true, pontuacao: true },
            });

            if (!treino) {
              throw new Error(`Treino não encontrado para o item "${tituloItem}".`);
            }

            treinoPontuacao = treino.pontuacao ?? 0;
          }

          const pontosFinais = calcularPontuacaoItemBackend({
            tipo,
            duracaoMin: duracaoMinFinal,
            treinoPontuacao,
          });

          const novoItem = await tx.metodologiaEstruturaItem.create({
            data: {
              estruturaId: novaEstrutura.id,
              tipo,
              titulo: tituloItem,
              descricao: asNullableString(item?.descricao),
              ordem: j + 1,
              videoUrl:
                tipo === MetodologiaItemTipo.AULA_AO_VIVO
                  ? null
                  : asNullableString(item?.videoUrl),
              thumbUrl: asNullableString(item?.thumbUrl),
              arquivoUrl: asNullableString(item?.arquivoUrl),
              materialUrl: asNullableString(item?.materialUrl),
              treinoProgramadoId,
              pontos: pontosFinais,
              duracaoMin: duracaoMinFinal,
              obrigatorio: asBool(item?.obrigatorio, true),
              publicado: asBool(item?.publicado, true),
            },
          });

          if (tipo === MetodologiaItemTipo.AULA_AO_VIVO) {
            await criarAulaAoVivoParaItem({
              tx,
              userId,
              itemPayload: item,
              itemCriadoId: novoItem.id,
              tituloItem,
              descricaoItem: asNullableString(item?.descricao),
              duracaoMin: duracaoMinFinal,
              thumbUrl: asNullableString(item?.thumbUrl),

              metodologiaId: metodologia.id,
              estruturaId: novaEstrutura.id,
            });
          }
        }
      }

      return metodologia;
    });

    return res.status(201).json({ item: criada });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar metodologia completa.");
  }
}

export async function createMetodologiaAvulsaCompleta(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const permissaoCriacao = await getPermissaoCriacaoMetodologia(userId);
    if (!permissaoCriacao.podeCriar) {
      return res.status(403).json({
        code: "CRIACAO_METODOLOGIA_BLOQUEADA",
        message: "Apenas professor, clube, escolinha ou admin podem criar metodologias.",
        detalhes: permissaoCriacao,
      });
    }

    const {
      titulo,
      descricao,
      capaUrl,
      publicoAlvo,
      tipo,
      estruturaTipo,
      area,
      geraBadge,
      geraCertificado,
      precoAssinaturaMensal,
      estruturas,
    } = req.body || {};

    if (!titulo || typeof titulo !== "string") {
      return res.status(400).json({ message: "Título é obrigatório." });
    }

    const preco = Number(precoAssinaturaMensal);

    if (
      precoAssinaturaMensal === undefined ||
      precoAssinaturaMensal === null ||
      String(precoAssinaturaMensal).trim() === "" ||
      !Number.isFinite(preco) ||
      preco < 0 ||
      preco > 99999999.99 ||
      Math.abs(preco * 100 - Math.round(preco * 100)) > 0.000001
    ) {
      return res.status(400).json({
        code: "PRECO_METODOLOGIA_INVALIDO",
        message:
          "O preço deve ser R$ 0,00 (gratuita) ou um valor positivo com até duas casas decimais.",
      });
    }

    const tituloTrim = titulo.trim();

    const metodologiaComMesmoNome = await prisma.metodologiaAvulsa.findFirst({
      where: {
        titulo: {
          equals: tituloTrim,
          mode: "insensitive",
        },
        criadorUsuarioId: userId,
      },
      select: { id: true, titulo: true },
    });

    if (metodologiaComMesmoNome) {
      return res.status(400).json({
        code: "METODOLOGIA_NOME_DUPLICADO_DO_MESMO_CRIADOR",
        message: `Você já possui uma metodologia com o nome "${tituloTrim}". Se quiser criá-la, mude o título.`,
      });
    }

    const notificacoesIds: string[] = [];

    const item = await prisma.$transaction(async (tx) => {
      const criada = await tx.metodologiaAvulsa.create({
        data: {
          titulo: tituloTrim,
          descricao: asNullableString(descricao),
          capaUrl: asNullableString(capaUrl),
          publicoAlvo,
          tipo,
          estruturaTipo,
          area,
          geraBadge: asBool(geraBadge, false),
          geraCertificado: asBool(geraCertificado, false),
          precoAssinaturaMensal: preco,
          criadorUsuarioId: userId,
          ativo: false,
        },
      });

      const estruturasPayload = Array.isArray(estruturas) ? estruturas : [];

      for (let i = 0; i < estruturasPayload.length; i++) {
        const estrutura = estruturasPayload[i];
        const tituloEstrutura = String(estrutura?.titulo ?? "").trim();

        if (!tituloEstrutura) {
          throw new Error(`A estrutura ${i + 1} precisa ter título.`);
        }

        const novaEstrutura = await tx.metodologiaAvulsaEstrutura.create({
          data: {
            metodologiaAvulsaId: criada.id,
            titulo: tituloEstrutura,
            descricao: asNullableString(estrutura?.descricao),
            objetivo: asNullableString(estrutura?.objetivo),
            tipo: estruturaTipo,
            ordem: i + 1,
            duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
            treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
            quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
            modoExecucao: estrutura?.modoExecucao ?? null,
            pontosPorItem: estruturaTipo === "TRILHA" ? 5 : null,
            bonusConsistencia: estruturaTipo === "TRILHA" ? 10 : null,
            bonusFinal: estruturaTipo === "TRILHA" ? 15 : null,
            prazoInicio: estrutura?.prazoInicio ? new Date(estrutura.prazoInicio) : null,
            prazoFinal: estrutura?.prazoFinal ? new Date(estrutura.prazoFinal) : null,
            percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
            permiteAtraso: asBool(estrutura?.permiteAtraso, true),
            ativo: asBool(estrutura?.ativo, true),
          },
        });

        const itensPayload = Array.isArray(estrutura?.itens) ? estrutura.itens : [];

        for (let j = 0; j < itensPayload.length; j++) {
          const itemPayload = itensPayload[j];
          const tipoItem = itemPayload?.tipo as MetodologiaItemTipo;
          const tituloItem = String(itemPayload?.titulo ?? "").trim();
          const treinoProgramadoId = asNullableString(itemPayload?.treinoProgramadoId);

          if (!tituloItem) {
            throw new Error(`O item ${j + 1} da estrutura "${tituloEstrutura}" precisa ter título.`);
          }

          if (!isValidEnumValue(MetodologiaItemTipo, tipoItem)) {
            throw new Error(`Tipo de item inválido para "${tituloItem}".`);
          }

          if (
            (tipoItem === MetodologiaItemTipo.VIDEO || tipoItem === MetodologiaItemTipo.AULA) &&
            !String(itemPayload?.videoUrl || "").trim()
          ) {
            throw new Error(`O item "${tituloItem}" precisa ter vídeo.`);
          }

          if (
            tipoItem === MetodologiaItemTipo.MATERIAL &&
            !String(itemPayload?.arquivoUrl || itemPayload?.materialUrl || "").trim()
          ) {
            throw new Error(`O item "${tituloItem}" precisa ter arquivo ou link do material.`);
          }

          if (tipoItem === MetodologiaItemTipo.TREINO && !treinoProgramadoId) {
            throw new Error(`O item "${tituloItem}" precisa ter treino selecionado.`);
          }

          let treinoPontuacao: number | null = null;

          if (treinoProgramadoId) {
            const treino = await tx.treinoProgramado.findUnique({
              where: { id: treinoProgramadoId },
              select: { id: true, pontuacao: true },
            });

            if (!treino) {
              throw new Error(`Treino não encontrado para o item "${tituloItem}".`);
            }

            treinoPontuacao = treino.pontuacao ?? 0;
          }

          const duracaoMinFinal =
            tipoItem === MetodologiaItemTipo.VIDEO ||
            tipoItem === MetodologiaItemTipo.AULA ||
            tipoItem === MetodologiaItemTipo.AULA_AO_VIVO
              ? asNullableNumber(itemPayload?.duracaoMin)
              : null;

          const pontosFinais = calcularPontuacaoItemBackend({
            tipo: tipoItem,
            duracaoMin: duracaoMinFinal,
            treinoPontuacao,
          });

          const novoItem = await tx.metodologiaAvulsaEstruturaItem.create({
            data: {
              estruturaId: novaEstrutura.id,
              tipo: tipoItem,
              titulo: tituloItem,
              descricao: asNullableString(itemPayload?.descricao),
              ordem: j + 1,
              videoUrl:
                tipoItem === MetodologiaItemTipo.AULA_AO_VIVO
                  ? null
                  : asNullableString(itemPayload?.videoUrl),
              thumbUrl: asNullableString(itemPayload?.thumbUrl),
              arquivoUrl: asNullableString(itemPayload?.arquivoUrl),
              materialUrl: asNullableString(itemPayload?.materialUrl),
              treinoProgramadoId,
              pontos: pontosFinais,
              duracaoMin: duracaoMinFinal,
              obrigatorio: asBool(itemPayload?.obrigatorio, true),
              publicado: asBool(itemPayload?.publicado, true),
            },
          });

          if (tipoItem === MetodologiaItemTipo.AULA_AO_VIVO) {
            await upsertAulaAoVivoParaItem({
              tx,
              notificacoesIds,
              userId,
              itemPayload,
              itemCriadoId: novoItem.id,
              tituloItem,
              descricaoItem: asNullableString(itemPayload?.descricao),
              duracaoMin: duracaoMinFinal,
              thumbUrl: asNullableString(itemPayload?.thumbUrl),
              metodologiaAvulsaId: criada.id,
              estruturaAvulsaId: novaEstrutura.id,
            });
          }
        }
      }

      const completa = await tx.metodologiaAvulsa.findUnique({
        where: { id: criada.id },
        include: {
          estruturas: {
            orderBy: { ordem: "asc" },
            include: {
              itens: {
                orderBy: { ordem: "asc" },
                include: {
                  aulaAoVivo: true,
                },
              },
            },
          },
        },
      });

      return completa;
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    return res.status(201).json({ item });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar metodologia avulsa.");
  }
}

export async function createMetodologiaAvulsa(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const permissaoCriacao = await getPermissaoCriacaoMetodologia(userId);
    if (!permissaoCriacao.podeCriar) {
      return res.status(403).json({
        code: "CRIACAO_METODOLOGIA_BLOQUEADA",
        message: "Apenas professor, clube, escolinha ou admin podem criar metodologias.",
        detalhes: permissaoCriacao,
      });
    }

    const {
      titulo,
      descricao,
      capaUrl,
      publicoAlvo,
      tipo,
      estruturaTipo,
      area,
      geraBadge,
      geraCertificado,
      precoAssinaturaMensal,
    } = req.body || {};

    if (!titulo || typeof titulo !== "string") {
      return res.status(400).json({ message: "Título é obrigatório." });
    }

    const preco = Number(precoAssinaturaMensal);

    if (
      precoAssinaturaMensal === undefined ||
      precoAssinaturaMensal === null ||
      String(precoAssinaturaMensal).trim() === "" ||
      !Number.isFinite(preco) ||
      preco < 0 ||
      preco > 99999999.99 ||
      Math.abs(preco * 100 - Math.round(preco * 100)) > 0.000001
    ) {
      return res.status(400).json({
        code: "PRECO_METODOLOGIA_INVALIDO",
        message:
          "O preço deve ser R$ 0,00 (gratuita) ou um valor positivo com até duas casas decimais.",
      });
    }

    const tituloTrim = titulo.trim();

    const metodologiaComMesmoNome = await prisma.metodologiaAvulsa.findFirst({
      where: {
        titulo: {
          equals: tituloTrim,
          mode: "insensitive",
        },
        criadorUsuarioId: userId,
      },
      select: { id: true, titulo: true },
    });

    if (metodologiaComMesmoNome) {
      return res.status(400).json({
        code: "METODOLOGIA_NOME_DUPLICADO_DO_MESMO_CRIADOR",
        message: `Você já possui uma metodologia com o nome "${tituloTrim}". Se quiser criá-la, mude o título.`,
      });
    }

    if (!tipo || !Object.values(MetodologiaTipo).includes(tipo)) {
      return res.status(400).json({ message: "tipo inválido." });
    }

    if (!estruturaTipo || !Object.values(MetodologiaEstruturaTipo).includes(estruturaTipo)) {
      return res.status(400).json({ message: "estruturaTipo inválido." });
    }

    let publicoAlvoFinal: MetodologiaPublicoAlvo = MetodologiaPublicoAlvo.AMBOS;

    if (publicoAlvo !== undefined && publicoAlvo !== null && String(publicoAlvo).trim() !== "") {
      const raw = String(publicoAlvo).toUpperCase().trim();
      const ok = (Object.values(MetodologiaPublicoAlvo) as string[]).includes(raw);
      if (!ok) {
        return res.status(400).json({
          message: "publicoAlvo inválido",
          recebido: publicoAlvo,
          esperado: Object.values(MetodologiaPublicoAlvo),
        });
      }
      publicoAlvoFinal = raw as MetodologiaPublicoAlvo;
    }

    const autorContexto =
      await resolverAutorContextoMetodologia(
        userId
      );

    const created = await prisma.metodologiaAvulsa.create({
      data: {
        titulo: tituloTrim,
        descricao: asNullableString(descricao),
        capaUrl: asNullableString(capaUrl),
        publicoAlvo: publicoAlvoFinal,
        criadorUsuarioId: userId,
        professorId:
          autorContexto.professorId ??
          undefined,
        clubeId:
          autorContexto.clubeId ??
          undefined,
        escolinhaId:
          autorContexto.escolinhaId ??
          undefined,
        federacaoId:
          autorContexto.federacaoId ??
          undefined,
        marcaId:
          autorContexto.marcaId ??
          undefined,
        ativo: false,
        tipo,
        estruturaTipo,
        area: area ?? null,
        geraBadge: asBool(geraBadge, false),
        geraCertificado: asBool(geraCertificado, false),
        precoAssinaturaMensal: preco,
      },
      include: {
        estruturas: {
          include: {
            itens: true,
          },
        },
      },
    });

    return res.status(201).json({ item: created });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar metodologia avulsa.");
  }
}

export async function getMetodologiaAvulsaById(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const userId = getUserId(req);

    const assinatura = userId
      ? await prisma.metodologiaAssinante.findFirst({
          where: {
            usuarioId: userId,
            metodologiaAvulsaId: id,
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            iniciouEm: true,
            progresso: true,
            concluiuEm: true,
            origem: true,
          },
        })
      : null;

    const item = await prisma.metodologiaAvulsa.findUnique({
      where: { id },
      include: {
        criadorUsuario: {
          select: { id: true, nome: true, foto: true, parceiro: true },
        },
        estruturas: {
          where: { ativo: true },
          orderBy: { ordem: "asc" },
          include: {
            itens: {
              where: { publicado: true },
              orderBy: { ordem: "asc" },
              include: {
                treinoProgramado: {
                  select: {
                    id: true,
                    nome: true,
                    codigo: true,
                    imagemUrl: true,
                    nivel: true,
                    categoria: true,
                    pontuacao: true,
                    duracao: true,
                    objetivo: true,
                    tipoTreino: true,
                  },
                },
                aulaAoVivo: {
                  select: {
                    id: true,
                    titulo: true,
                    descricao: true,
                    status: true,
                    dataInicio: true,
                    dataFim: true,
                    inscricaoInicio: true,
                    inscricaoFim: true,
                    thumbUrl: true,
                    replayDisponivel: true,
                    metodologiaId: true,
                    metodologiaAvulsaId: true,
                    itemId: true,
                    itemAvulsaId: true,
                  },
                },
              },
            },
          },
        },
        _count: {
          select: {
            assinantes: true,
            estruturas: true,
          },
        },
      },
    });

    if (!item) {
      return res.status(404).json({
        message: "Metodologia avulsa não encontrada.",
      });
    }

    const isAdmin = await isAdminUser(userId);

    let isOwner = false;

    if (userId) {
      const validacao =
        await validarMetodologiaAvulsaDoCriador(
          id,
          userId
        );

      isOwner =
        "metodologia" in validacao &&
        Boolean(validacao.metodologia);
    }

    if (
      !item.ativo &&
      !isAdmin &&
      !isOwner
    ) {
      return res.status(404).json({
        message:
          "Metodologia avulsa não encontrada.",
      });
    }

    const hasAccess = assinaturaDaAcesso(assinatura);
    const acessoFinal = hasAccess || isAdmin || isOwner;

    const concluidosSubmissoes = userId
      ? await (prisma as any).metodologiaItemSubmissao.findMany({
          where: {
            metodologiaAvulsaId: id,
            usuarioId: userId,
          },
          select: {
            itemAvulsaId: true,
          },
        })
      : [];

    const concluidosSubmissoesIds = concluidosSubmissoes
      .map((c: any) => c?.itemAvulsaId)
      .filter(Boolean)
      .map((v: any) => String(v));

    const progressoAssinatura: any =
      assinatura?.progresso && typeof assinatura.progresso === "object"
        ? assinatura.progresso
        : {};

    const concluidosAssinaturaIds: string[] = Array.isArray(progressoAssinatura.concluidos)
      ? progressoAssinatura.concluidos.map((v: any) => String(v))
      : [];

    const concluidosIds = Array.from(
      new Set<string>([...concluidosAssinaturaIds, ...concluidosSubmissoesIds])
    );

    const minhaAvaliacao =
      userId
        ? await prisma.avaliacaoMetodologia.findUnique({
            where: {
              metodologiaAvulsaId_usuarioId: {
                metodologiaAvulsaId: id,
                usuarioId: userId,
              },
            },
            select: {
              id: true,
              nota: true,
              comentario: true,
              sentimento: true,
              updatedAt: true,
            },
          })
        : null;

    const estruturas = (item.estruturas || []).map((estrutura: any) => {
      const { inicio, fim } = calcularDatasExecucao(estrutura, assinatura);

      return {
        id: estrutura.id,
        tipo: estrutura.tipo,
        titulo: estrutura.titulo,
        descricao: estrutura.descricao,
        objetivo: estrutura.objetivo,
        ordem: estrutura.ordem,
        duracaoSemanas: estrutura.duracaoSemanas,
        treinosPorSemana: estrutura.treinosPorSemana,
        quantidadeMinConclusao: estrutura.quantidadeMinConclusao,
        modoExecucao: estrutura.modoExecucao,
        pontosPorItem: estrutura.pontosPorItem,
        bonusConsistencia: estrutura.bonusConsistencia,
        bonusFinal: estrutura.bonusFinal,
        prazoInicio: estrutura.prazoInicio,
        prazoFinal: estrutura.prazoFinal,
        dataInicioCalculada: inicio,
        dataFimCalculada: fim,
        ativo: estrutura.ativo,
        itens: (estrutura.itens || []).map((it: any) => ({
          id: it.id,
          ordem: it.ordem,
          tipo: it.tipo,
          titulo: it.titulo,
          descricao: it.descricao,
          pontos: it.pontos,
          thumbUrl: it.thumbUrl,
          duracaoMin: it.duracaoMin,
          videoUrl:
            acessoFinal
              ? it.videoUrl
              : null,

          arquivoUrl:
            acessoFinal
              ? it.arquivoUrl ?? null
              : null,

          materialUrl:
            acessoFinal
              ? it.materialUrl ?? null
              : null,
          treinoProgramadoId: it.treinoProgramadoId,
          treinoProgramado: it.treinoProgramado
            ? {
                id: it.treinoProgramado.id,
                nome: it.treinoProgramado.nome,
                imagemUrl: it.treinoProgramado.imagemUrl,
                codigo: it.treinoProgramado.codigo,
                nivel: it.treinoProgramado.nivel,
                categoria: it.treinoProgramado.categoria,
                pontuacao: it.treinoProgramado.pontuacao,
                duracao: it.treinoProgramado.duracao,
                objetivo: it.treinoProgramado.objetivo,
                tipoTreino: it.treinoProgramado.tipoTreino,
              }
            : null,
          aulaAoVivo: it.aulaAoVivo
            ? {
                id: it.aulaAoVivo.id,
                titulo: it.aulaAoVivo.titulo,
                descricao: it.aulaAoVivo.descricao,
                status: it.aulaAoVivo.status,
                dataInicio: it.aulaAoVivo.dataInicio,
                dataFim: it.aulaAoVivo.dataFim,
                inscricaoInicio: it.aulaAoVivo.inscricaoInicio,
                inscricaoFim: it.aulaAoVivo.inscricaoFim,
                thumbUrl: it.aulaAoVivo.thumbUrl,
                replayDisponivel: it.aulaAoVivo.replayDisponivel,
                metodologiaId: it.aulaAoVivo.metodologiaId,
                metodologiaAvulsaId: it.aulaAoVivo.metodologiaAvulsaId,
                itemId: it.aulaAoVivo.itemId,
                itemAvulsaId: it.aulaAoVivo.itemAvulsaId,
              }
            : null,
          publicado: it.publicado,
          obrigatorio: it.obrigatorio,
        })),
      };
    });

    const pontosTotal = estruturas.reduce((accEstrutura: number, estrutura: any) => {
      const somaEstrutura = (estrutura.itens || []).reduce((accItem: number, it: any) => {
        const pontosItem =
          it?.pontos ??
          (String(it?.tipo || "").toUpperCase() === "TREINO"
            ? Number(it?.treinoProgramado?.pontuacao ?? 0)
            : 0);

        return accItem + Number(pontosItem ?? 0);
      }, 0);

      return accEstrutura + somaEstrutura;
    }, 0);

    return res.json({
      id: item.id,
      ativo: item.ativo,
      isAdmin,
      isOwner,
      criadorUsuarioId: item.criadorUsuarioId,
      titulo: item.titulo,
      descricao: item.descricao,
      capaUrl: item.capaUrl ?? null,
      publicoAlvo: item.publicoAlvo,
      totalAssinantes: item._count?.assinantes ?? 0,
      mediaAvaliacao: (item as any).mediaAvaliacao ?? 0,
      totalReviews: (item as any).totalReviews ?? 0,
      pontosTotal,
      criadorNome: item.criadorUsuario?.nome ?? null,
      tipo: item.tipo,
      estruturaTipo: item.estruturaTipo,
      area: item.area ?? null,
      geraBadge: !!item.geraBadge,
      geraCertificado: !!item.geraCertificado,
      precoAssinaturaMensal: item.precoAssinaturaMensal ?? null,
      estruturas,
      viewer: {
        isOwner,
        isAdmin,
        isAssinante: acessoFinal,
        temAcesso: acessoFinal,
        assinaturaTipo: hasAccess || isAdmin || isOwner
          ? "AVULSA"
          : isAdmin
            ? "AVULSA"
            : null,
        expiraEm: assinatura?.expiraEm
          ? new Date(assinatura.expiraEm).toISOString()
          : null,
        podeAssinarAgora:
          false,

        motivoBloqueio:
          isAdmin || isOwner
            ? null
            : hasAccess
              ? null
              : "PRECISA_PAGAR_AVULSA",
        podeAvaliar:
          !!userId &&
          acessoFinal &&
          !isAdmin &&
          !isOwner &&
          !minhaAvaliacao &&
          !!assinatura?.concluiuEm,
        minhaAvaliacao: minhaAvaliacao
          ? {
              nota: minhaAvaliacao.nota,
              comentario: minhaAvaliacao.comentario,
              updatedAt: minhaAvaliacao.updatedAt.toISOString(),
              sentimento: minhaAvaliacao.sentimento,
            }
          : null,
        progresso: {
          concluidos: concluidosIds,
        },
        status: assinatura?.status ?? null,
        concluiuEm: assinatura?.concluiuEm
          ? new Date(assinatura.concluiuEm).toISOString()
          : null,
      },
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao buscar metodologia avulsa.");
  }
}

export async function updateMetodologiaAvulsa(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const { id } = req.params;
    const {
      titulo,
      descricao,
      capaUrl,
      publicoAlvo,
      tipo,
      estruturaTipo,
      area,
      geraBadge,
      geraCertificado,
      precoAssinaturaMensal,
      estruturas,
    } = req.body || {};

    const atual = await prisma.metodologiaAvulsa.findUnique({
      where: { id },
      include: {
        estruturas: {
          include: {
            itens: true,
          },
        },
      },
    });

    if (!atual) {
      return res.status(404).json({ message: "Metodologia avulsa não encontrada." });
    }

    const validacao =
      await validarMetodologiaAvulsaDoCriador(
        id,
        userId
      );

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    const contextoEdicao = await getActiveContext(userId);

    const filtroDonoDuplicata =
      contextoEdicao?.kind === "ORGANIZATION"
        ? {
            clubeId: atual.clubeId,
            escolinhaId: atual.escolinhaId,
            marcaId: atual.marcaId,
            federacaoId: atual.federacaoId,
          }
        : {
            criadorUsuarioId: userId,
          };

    if (titulo && typeof titulo === "string") {
      const tituloTrim = titulo.trim();

      const duplicada = await prisma.metodologiaAvulsa.findFirst({
        where: {
          id: { not: id },
          titulo: {
            equals: tituloTrim,
            mode: "insensitive",
          },
          ...filtroDonoDuplicata,
        },
        select: { id: true },
      });

      if (duplicada) {
        return res.status(400).json({
          message: `Você já possui uma metodologia avulsa com o nome "${tituloTrim}". Escolha outro nome.`,
        });
      }
    }

    const preco =
      precoAssinaturaMensal !== undefined
        ? Number(precoAssinaturaMensal)
        : atual.precoAssinaturaMensal;

    if (!Number.isFinite(Number(preco)) || Number(preco) <= 0) {
      return res.status(400).json({ message: "Preço mensal inválido." });
    }

    const notificacoesIds: string[] = [];

    await prisma.$transaction(async (tx) => {
      await tx.metodologiaAvulsa.update({
        where: { id },
        data: {
          titulo: typeof titulo === "string" ? titulo.trim() : atual.titulo,
          descricao: descricao !== undefined ? asNullableString(descricao) : atual.descricao,
          capaUrl: capaUrl !== undefined ? asNullableString(capaUrl) : atual.capaUrl,
          publicoAlvo: publicoAlvo ?? atual.publicoAlvo,
          tipo: tipo ?? atual.tipo,
          estruturaTipo: estruturaTipo ?? atual.estruturaTipo,
          area: area !== undefined ? area : atual.area,
          geraBadge: geraBadge !== undefined ? asBool(geraBadge, false) : atual.geraBadge,
          geraCertificado:
            geraCertificado !== undefined ? asBool(geraCertificado, false) : atual.geraCertificado,
          precoAssinaturaMensal: Number(preco),
        },
      });

      if (Array.isArray(estruturas)) {
        const idsEstruturasExistentes = atual.estruturas.map((e) => e.id);
        const idsEstruturasPayload = estruturas.map((e: any) => e.id).filter(Boolean);

        const estruturasRemover = idsEstruturasExistentes.filter(
          (oldId) => !idsEstruturasPayload.includes(oldId)
        );

        if (estruturasRemover.length) {
          await impedirExclusaoFisicaDeLive(tx, {
            OR: [
              {
                estruturaAvulsaId: {
                  in: estruturasRemover,
                },
              },
              {
                itemAvulsa: {
                  is: {
                    estruturaId: {
                      in: estruturasRemover,
                    },
                  },
                },
              },
            ],
          });

          await tx.metodologiaAvulsaEstrutura.deleteMany({
            where: {
              id: { in: estruturasRemover },
              metodologiaAvulsaId: id,
            },
          });
        }

        for (let i = 0; i < estruturas.length; i++) {
          const estrutura = estruturas[i];

          let estruturaId = estrutura?.id;

          if (estruturaId) {
            await tx.metodologiaAvulsaEstrutura.update({
              where: { id: estruturaId },
              data: {
                titulo: String(estrutura?.titulo ?? "").trim(),
                descricao: asNullableString(estrutura?.descricao),
                objetivo: asNullableString(estrutura?.objetivo),
                tipo: estruturaTipo ?? atual.estruturaTipo,
                ordem: Number(estrutura?.ordem ?? i + 1),
                duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
                treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
                quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
                modoExecucao: estrutura?.modoExecucao ?? null,
                pontosPorItem: (estruturaTipo ?? atual.estruturaTipo) === "TRILHA" ? 5 : null,
                bonusConsistencia: (estruturaTipo ?? atual.estruturaTipo) === "TRILHA" ? 10 : null,
                bonusFinal: (estruturaTipo ?? atual.estruturaTipo) === "TRILHA" ? 15 : null,
                prazoInicio: estrutura?.prazoInicio ? new Date(estrutura.prazoInicio) : null,
                prazoFinal: estrutura?.prazoFinal ? new Date(estrutura.prazoFinal) : null,
                percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
                permiteAtraso: asBool(estrutura?.permiteAtraso, true),
                ativo: asBool(estrutura?.ativo, true),
              },
            });
          } else {
            const novaEstrutura = await tx.metodologiaAvulsaEstrutura.create({
              data: {
                metodologiaAvulsaId: id,
                titulo: String(estrutura?.titulo ?? "").trim(),
                descricao: asNullableString(estrutura?.descricao),
                objetivo: asNullableString(estrutura?.objetivo),
                tipo: estruturaTipo ?? atual.estruturaTipo,
                ordem: Number(estrutura?.ordem ?? i + 1),
                duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
                treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
                quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
                modoExecucao: estrutura?.modoExecucao ?? null,
                pontosPorItem: (estruturaTipo ?? atual.estruturaTipo) === "TRILHA" ? 5 : null,
                bonusConsistencia: (estruturaTipo ?? atual.estruturaTipo) === "TRILHA" ? 10 : null,
                bonusFinal: (estruturaTipo ?? atual.estruturaTipo) === "TRILHA" ? 15 : null,
                prazoInicio: estrutura?.prazoInicio ? new Date(estrutura.prazoInicio) : null,
                prazoFinal: estrutura?.prazoFinal ? new Date(estrutura.prazoFinal) : null,
                percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
                permiteAtraso: asBool(estrutura?.permiteAtraso, true),
                ativo: asBool(estrutura?.ativo, true),
              },
            });

            estruturaId = novaEstrutura.id;
          }

          const itensExistentes = await tx.metodologiaAvulsaEstruturaItem.findMany({
            where: { estruturaId },
            select: { id: true },
          });

          const idsItensExistentes = itensExistentes.map((it) => it.id);
          const idsItensPayload = (Array.isArray(estrutura?.itens) ? estrutura.itens : [])
            .map((it: any) => it.id)
            .filter(Boolean);

          const itensRemover = idsItensExistentes.filter(
            (oldId) => !idsItensPayload.includes(oldId)
          );

          if (itensRemover.length) {
            await impedirExclusaoFisicaDeLive(tx, {
              itemAvulsaId: {
                in: itensRemover,
              },
            });

            await tx.metodologiaAvulsaEstruturaItem.deleteMany({
              where: {
                id: { in: itensRemover },
                estruturaId,
              },
            });
          }

          const itensPayload = Array.isArray(estrutura?.itens) ? estrutura.itens : [];

          for (let j = 0; j < itensPayload.length; j++) {
            const item = itensPayload[j];
            const tipoItem = item?.tipo as MetodologiaItemTipo;
            const treinoProgramadoId = asNullableString(item?.treinoProgramadoId);

            let treinoPontuacao: number | null = null;

            if (treinoProgramadoId) {
              const treino = await tx.treinoProgramado.findUnique({
                where: { id: treinoProgramadoId },
                select: { id: true, pontuacao: true },
              });

              if (!treino) {
                throw new Error(`Treino não encontrado para o item "${item?.titulo ?? ""}".`);
              }

              treinoPontuacao = treino.pontuacao ?? 0;
            }

            const duracaoMinFinal =
              tipoItem === MetodologiaItemTipo.VIDEO || tipoItem === MetodologiaItemTipo.AULA
                ? asNullableNumber(item?.duracaoMin)
                : null;

            const pontosFinais = calcularPontuacaoItemBackend({
              tipo: tipoItem,
              duracaoMin: duracaoMinFinal,
              treinoPontuacao,
            });

            let itemSalvo: any;

            if (item?.id) {
              itemSalvo = await tx.metodologiaAvulsaEstruturaItem.update({
                where: { id: item.id },
                data: {
                  tipo: tipoItem,
                  titulo: String(item?.titulo ?? "").trim(),
                  descricao: asNullableString(item?.descricao),
                  ordem: Number(item?.ordem ?? j + 1),
                  videoUrl:
                    tipoItem === MetodologiaItemTipo.AULA_AO_VIVO
                      ? null
                      : asNullableString(item?.videoUrl),
                  thumbUrl: asNullableString(item?.thumbUrl),
                  arquivoUrl: asNullableString(item?.arquivoUrl),
                  materialUrl: asNullableString(item?.materialUrl),
                  treinoProgramadoId,
                  pontos: pontosFinais,
                  duracaoMin: duracaoMinFinal,
                  obrigatorio: asBool(item?.obrigatorio, true),
                  publicado: asBool(item?.publicado, true),
                },
              });
            } else {
              itemSalvo = await tx.metodologiaAvulsaEstruturaItem.create({
                data: {
                  estruturaId,
                  tipo: tipoItem,
                  titulo: String(item?.titulo ?? "").trim(),
                  descricao: asNullableString(item?.descricao),
                  ordem: Number(item?.ordem ?? j + 1),
                  videoUrl:
                    tipoItem === MetodologiaItemTipo.AULA_AO_VIVO
                      ? null
                      : asNullableString(item?.videoUrl),
                  thumbUrl: asNullableString(item?.thumbUrl),
                  arquivoUrl: asNullableString(item?.arquivoUrl),
                  materialUrl: asNullableString(item?.materialUrl),
                  treinoProgramadoId,
                  pontos: pontosFinais,
                  duracaoMin: duracaoMinFinal,
                  obrigatorio: asBool(item?.obrigatorio, true),
                  publicado: asBool(item?.publicado, true),
                },
              });
            }

            if (tipoItem === MetodologiaItemTipo.AULA_AO_VIVO) {
              await upsertAulaAoVivoParaItem({
                tx,
                notificacoesIds,
                userId,
                itemPayload: item,
                itemCriadoId: itemSalvo.id,
                tituloItem: String(item?.titulo ?? "").trim(),
                descricaoItem: asNullableString(item?.descricao),
                duracaoMin: duracaoMinFinal,
                thumbUrl: asNullableString(item?.thumbUrl),
                metodologiaAvulsaId: id,
                estruturaAvulsaId: estruturaId,
              });
            }
          }
        }
      }
    });

    await distribuirNotificacoesAlteracao(
      notificacoesIds
    );

    const atualizado = await prisma.metodologiaAvulsa.findUnique({
      where: { id },
      include: {
        criadorUsuario: {
          select: { id: true, nome: true, foto: true, parceiro: true },
        },
        estruturas: {
          orderBy: { ordem: "asc" },
          include: {
            itens: {
              orderBy: { ordem: "asc" },
              include: {
                treinoProgramado: {
                  select: {
                    id: true,
                    nome: true,
                    codigo: true,
                    imagemUrl: true,
                    nivel: true,
                    categoria: true,
                    pontuacao: true,
                    duracao: true,
                    objetivo: true,
                    tipoTreino: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    return res.json({ item: atualizado });
  } catch (e: any) {
    return sendError(res, e, "Erro ao atualizar metodologia avulsa.");
  }
}

export async function deleteMetodologiaAvulsa(
  req: Request,
  res: Response
) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return res.status(401).json({
        message: "Não autenticado.",
      });
    }

    const { id } = req.params;

    const validacao =
      await validarMetodologiaAvulsaDoCriador(
        id,
        userId
      );

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    await prisma.$transaction(async tx => {
      await impedirExclusaoFisicaDeLive(tx, {
        OR: [
          { metodologiaAvulsaId: id },

          {
            estruturaAvulsa: {
              is: {
                metodologiaAvulsaId: id,
              },
            },
          },

          {
            itemAvulsa: {
              is: {
                estrutura: {
                  metodologiaAvulsaId: id,
                },
              },
            },
          },
        ],
      });

      await tx.metodologiaAvulsa.delete({
        where: { id },
      });
    });

    return res.json({
      ok: true,
      message: "Metodologia avulsa removida com sucesso.",
    });
  } catch (e: any) {
    return sendError(
      res,
      e,
      "Erro ao deletar metodologia avulsa."
    );
  }
}

export async function migrarMetodologiaParaAvulsa(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { id } = req.params;

    const atual = await prisma.metodologia.findUnique({
      where: { id },
      include: {
        estruturas: {
          orderBy: { ordem: "asc" },
          include: {
            itens: {
              orderBy: { ordem: "asc" },
            },
          },
        },
      },
    });

    if (!atual) {
      return res.status(404).json({ message: "Metodologia não encontrada." });
    }

    const validacao = await validarMetodologiaDoCriador(
      id,
      userId
    );

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    const preco = Number(req.body?.precoAssinaturaMensal);
    if (!Number.isFinite(preco) || preco <= 0) {
      return res.status(400).json({
        message: "Preço mensal inválido para metodologia avulsa.",
      });
    }

    const estruturasFonte =
      Array.isArray(req.body?.estruturas) && req.body.estruturas.length
        ? req.body.estruturas
        : atual.estruturas;

    const item = await prisma.$transaction(async (tx) => {
      const estruturasProcessadas = await Promise.all(
        estruturasFonte.map(async (estrutura: any, i: number) => {
          const itensFonte = Array.isArray(estrutura?.itens) ? estrutura.itens : [];

          const itensProcessados = await Promise.all(
            itensFonte.map(async (it: any, j: number) => {
              const tipoItem = it?.tipo as MetodologiaItemTipo;
              const treinoProgramadoId = asNullableString(it?.treinoProgramadoId);
              const duracaoMinFinal =
                tipoItem === MetodologiaItemTipo.VIDEO || tipoItem === MetodologiaItemTipo.AULA
                  ? asNullableNumber(it?.duracaoMin)
                  : null;

              let treinoPontuacao: number | null = null;

              if (treinoProgramadoId) {
                const treino = await tx.treinoProgramado.findUnique({
                  where: { id: treinoProgramadoId },
                  select: { pontuacao: true },
                });

                if (!treino) {
                  throw new Error(`Treino não encontrado para o item "${it?.titulo ?? ""}".`);
                }

                treinoPontuacao = treino.pontuacao ?? 0;
              }

              const pontosFinais = calcularPontuacaoItemBackend({
                tipo: tipoItem,
                duracaoMin: duracaoMinFinal,
                treinoPontuacao,
              });

              return {
                ordem: Number(it?.ordem ?? j + 1),
                titulo: String(it?.titulo ?? "").trim(),
                descricao: asNullableString(it?.descricao),
                tipo: tipoItem,
                videoUrl: asNullableString(it?.videoUrl),
                thumbUrl: asNullableString(it?.thumbUrl),
                arquivoUrl: asNullableString(it?.arquivoUrl),
                materialUrl: asNullableString(it?.materialUrl),
                duracaoMin: duracaoMinFinal,
                treinoProgramadoId,
                pontos: pontosFinais,
                obrigatorio: asBool(it?.obrigatorio, true),
                publicado: asBool(it?.publicado, true),
              };
            })
          );

          return {
            tipo: (estrutura?.tipo ?? req.body?.estruturaTipo ?? atual.estruturaTipo) as MetodologiaEstruturaTipo,
            titulo: String(estrutura?.titulo ?? "").trim(),
            descricao: asNullableString(estrutura?.descricao),
            objetivo: asNullableString(estrutura?.objetivo),
            ordem: Number(estrutura?.ordem ?? i + 1),
            duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
            treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
            quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
            modoExecucao: estrutura?.modoExecucao ?? null,
            pontosPorItem: asNullableNumber(estrutura?.pontosPorItem),
            bonusConsistencia: asNullableNumber(estrutura?.bonusConsistencia),
            bonusFinal: asNullableNumber(estrutura?.bonusFinal),
            permiteAtraso: asBool(estrutura?.permiteAtraso, true),
            prazoInicio: estrutura?.prazoInicio ? new Date(estrutura.prazoInicio) : null,
            prazoFinal: estrutura?.prazoFinal ? new Date(estrutura.prazoFinal) : null,
            percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
            ativo: asBool(estrutura?.ativo, true),
            itens: {
              create: itensProcessados,
            },
          };
        })
      );

      const criada = await tx.metodologiaAvulsa.create({
        data: {
          titulo: req.body?.titulo?.trim?.() || atual.titulo,
          descricao: asNullableString(req.body?.descricao ?? atual.descricao),
          capaUrl: asNullableString(req.body?.capaUrl ?? atual.capaUrl),
          publicoAlvo: req.body?.publicoAlvo ?? atual.publicoAlvo,
          tipo: req.body?.tipo ?? atual.tipo,
          estruturaTipo: req.body?.estruturaTipo ?? atual.estruturaTipo,
          area: req.body?.area ?? atual.area,
          geraBadge: req.body?.geraBadge ?? atual.geraBadge,
          geraCertificado: req.body?.geraCertificado ?? atual.geraCertificado,
          precoAssinaturaMensal: preco,
          criadorUsuarioId: atual.criadorUsuarioId,
          professorId: atual.professorId,
          clubeId: atual.clubeId,
          escolinhaId: atual.escolinhaId,
          marcaId: atual.marcaId,
          federacaoId: atual.federacaoId,
          ativo: false,
          estruturas: {
            create: estruturasProcessadas,
          },
        },
        include: {
          criadorUsuario: {
            select: { id: true, nome: true, foto: true, parceiro: true },
          },
          estruturas: {
            orderBy: { ordem: "asc" },
            include: {
              itens: {
                orderBy: { ordem: "asc" },
                include: {
                  treinoProgramado: {
                    select: {
                      id: true,
                      nome: true,
                      codigo: true,
                      imagemUrl: true,
                      nivel: true,
                      categoria: true,
                      pontuacao: true,
                      duracao: true,
                      objetivo: true,
                      tipoTreino: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      await impedirExclusaoFisicaDeLive(tx, {
        OR: [
          { metodologiaId: id },
          {
            estrutura: {
              is: { metodologiaId: id },
            },
          },
          {
            item: {
              is: {
                estrutura: {
                  metodologiaId: id,
                },
              },
            },
          },
        ],
      });

      await tx.metodologia.delete({
        where: { id },
      });

      return criada;
    });

    return res.json({ item });
  } catch (e: any) {
    return sendError(res, e, "Erro ao migrar metodologia para avulsa.");
  }
}

export async function migrarMetodologiaAvulsaParaLearning(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { id } = req.params;

    const atual = await prisma.metodologiaAvulsa.findUnique({
      where: { id },
      include: {
        estruturas: {
          orderBy: { ordem: "asc" },
          include: {
            itens: {
              orderBy: { ordem: "asc" },
            },
          },
        },
      },
    });

    if (!atual) {
      return res.status(404).json({ message: "Metodologia avulsa não encontrada." });
    }

    const validacao =
      await validarMetodologiaAvulsaDoCriador(
        id,
        userId
      );

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    const estruturasFonte =
      Array.isArray(req.body?.estruturas) && req.body.estruturas.length
        ? req.body.estruturas
        : atual.estruturas;

    const item = await prisma.$transaction(async (tx) => {
      const estruturasProcessadas = await Promise.all(
        estruturasFonte.map(async (estrutura: any, i: number) => {
          const itensFonte = Array.isArray(estrutura?.itens) ? estrutura.itens : [];

          const itensProcessados = await Promise.all(
            itensFonte.map(async (it: any, j: number) => {
              const tipoItem = it?.tipo as MetodologiaItemTipo;
              const treinoProgramadoId = asNullableString(it?.treinoProgramadoId);
              const duracaoMinFinal =
                tipoItem === MetodologiaItemTipo.VIDEO || tipoItem === MetodologiaItemTipo.AULA
                  ? asNullableNumber(it?.duracaoMin)
                  : null;

              let treinoPontuacao: number | null = null;

              if (treinoProgramadoId) {
                const treino = await tx.treinoProgramado.findUnique({
                  where: { id: treinoProgramadoId },
                  select: { pontuacao: true },
                });

                if (!treino) {
                  throw new Error(`Treino não encontrado para o item "${it?.titulo ?? ""}".`);
                }

                treinoPontuacao = treino.pontuacao ?? 0;
              }

              const pontosFinais = calcularPontuacaoItemBackend({
                tipo: tipoItem,
                duracaoMin: duracaoMinFinal,
                treinoPontuacao,
              });

              return {
                ordem: Number(it?.ordem ?? j + 1),
                titulo: String(it?.titulo ?? "").trim(),
                descricao: asNullableString(it?.descricao),
                tipo: tipoItem,
                videoUrl: asNullableString(it?.videoUrl),
                thumbUrl: asNullableString(it?.thumbUrl),
                arquivoUrl: asNullableString(it?.arquivoUrl),
                materialUrl: asNullableString(it?.materialUrl),
                duracaoMin: duracaoMinFinal,
                treinoProgramadoId,
                pontos: pontosFinais,
                obrigatorio: asBool(it?.obrigatorio, true),
                publicado: asBool(it?.publicado, true),
              };
            })
          );

          return {
            tipo: (estrutura?.tipo ?? req.body?.estruturaTipo ?? atual.estruturaTipo) as MetodologiaEstruturaTipo,
            titulo: String(estrutura?.titulo ?? "").trim(),
            descricao: asNullableString(estrutura?.descricao),
            objetivo: asNullableString(estrutura?.objetivo),
            ordem: Number(estrutura?.ordem ?? i + 1),
            duracaoSemanas: asNullableNumber(estrutura?.duracaoSemanas),
            treinosPorSemana: asNullableNumber(estrutura?.treinosPorSemana),
            quantidadeMinConclusao: asNullableNumber(estrutura?.quantidadeMinConclusao),
            modoExecucao: estrutura?.modoExecucao ?? null,
            pontosPorItem: asNullableNumber(estrutura?.pontosPorItem),
            bonusConsistencia: asNullableNumber(estrutura?.bonusConsistencia),
            bonusFinal: asNullableNumber(estrutura?.bonusFinal),
            permiteAtraso: asBool(estrutura?.permiteAtraso, true),
            prazoInicio: estrutura?.prazoInicio ? new Date(estrutura.prazoInicio) : null,
            prazoFinal: estrutura?.prazoFinal ? new Date(estrutura.prazoFinal) : null,
            percentualPerdaAtraso: asNullableNumber(estrutura?.percentualPerdaAtraso),
            ativo: asBool(estrutura?.ativo, true),
            itens: {
              create: itensProcessados,
            },
          };
        })
      );

      const criada = await tx.metodologia.create({
        data: {
          titulo: req.body?.titulo?.trim?.() || atual.titulo,
          descricao: asNullableString(req.body?.descricao ?? atual.descricao),
          capaUrl: asNullableString(req.body?.capaUrl ?? atual.capaUrl),
          publicoAlvo: req.body?.publicoAlvo ?? atual.publicoAlvo,
          tipo: req.body?.tipo ?? atual.tipo,
          estruturaTipo: req.body?.estruturaTipo ?? atual.estruturaTipo,
          area: req.body?.area ?? atual.area,
          geraBadge: req.body?.geraBadge ?? atual.geraBadge,
          geraCertificado: req.body?.geraCertificado ?? atual.geraCertificado,
          criadorUsuarioId: atual.criadorUsuarioId,
          professorId: atual.professorId,
          clubeId: atual.clubeId,
          escolinhaId: atual.escolinhaId,
          marcaId: atual.marcaId,
          federacaoId: atual.federacaoId,
          ativo: false,
          estruturas: {
            create: estruturasProcessadas,
          },
        },
        include: {
          criadorUsuario: {
            select: { id: true, nome: true, foto: true, parceiro: true },
          },
          estruturas: {
            orderBy: { ordem: "asc" },
            include: {
              itens: {
                orderBy: { ordem: "asc" },
                include: {
                  treinoProgramado: {
                    select: {
                      id: true,
                      nome: true,
                      codigo: true,
                      imagemUrl: true,
                      nivel: true,
                      categoria: true,
                      pontuacao: true,
                      duracao: true,
                      objetivo: true,
                      tipoTreino: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      await impedirExclusaoFisicaDeLive(tx, {
        OR: [
          { metodologiaAvulsaId: id },
          {
            estruturaAvulsa: {
              is: {
                metodologiaAvulsaId: id,
              },
            },
          },
          {
            itemAvulsa: {
              is: {
                estrutura: {
                  metodologiaAvulsaId: id,
                },
              },
            },
          },
        ],
      });

      await tx.metodologiaAvulsa.delete({
        where: { id },
      });

      return criada;
    });

    return res.json({ item });
  } catch (e: any) {
    return sendError(res, e, "Erro ao migrar metodologia avulsa para Learning.");
  }
}

export async function listTodasMetodologiasAdmin(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Não autenticado." });

    const isAdmin = await isAdminUser(userId);
    if (!isAdmin) return res.status(403).json({ message: "Apenas admin pode acessar esta listagem." });

    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.max(1, Math.min(50, Number(req.query.pageSize || 10)));
    const q = String(req.query.q || "").trim();
    const criador = String(req.query.criador || "").trim();
    const criadorUsuarioId = String(
      req.query.criadorUsuarioId || ""
    ).trim();

    const criadorTipoRaw = String(
      req.query.criadorTipo || ""
    )
      .trim()
      .toLowerCase();

    const tipoCriadorMap: Record<string, string> = {
      professor: "Professor",
      clube: "Clube",
      escolinha: "Escolinha",
      escola: "Escolinha",
      olheiro: "Olheiro",
      marca: "Marca",
      federacao: "Federacao",
      "federação": "Federacao",
      learning: "Learning",
      atleta: "Atleta",
      admin: "Admin",
      administrador: "Admin",
      profissional: "Profissional",
    };

    const criadorTipo =
      tipoCriadorMap[criadorTipoRaw] || "";

    const ordenarPor = String(
      req.query.ordenarPor || "criadoEm"
    )
      .trim()
      .toLowerCase();

    const ordem: "asc" | "desc" =
      String(req.query.ordem || "desc")
        .trim()
        .toLowerCase() === "asc"
        ? "asc"
        : "desc";

    function montarWhereMetodologia() {
      const where: any = {};

      if (q) {
        where.OR = [
          {
            titulo: {
              contains: q,
              mode: "insensitive",
            },
          },
          {
            descricao: {
              contains: q,
              mode: "insensitive",
            },
          },
          {
            criadorUsuario: {
              is: {
                nome: {
                  contains: q,
                  mode: "insensitive",
                },
              },
            },
          },
          {
            criadorUsuario: {
              is: {
                nomeDeUsuario: {
                  contains: q,
                  mode: "insensitive",
                },
              },
            },
          },
          {
            criadorUsuario: {
              is: {
                email: {
                  contains: q,
                  mode: "insensitive",
                },
              },
            },
          },
        ];
      }

      const filtroCriador: any = {};

      if (criadorUsuarioId) {
        filtroCriador.id = criadorUsuarioId;
      }

      if (criadorTipo) {
        filtroCriador.tipo = criadorTipo;
      }

      if (criador) {
        filtroCriador.OR = [
          {
            nome: {
              contains: criador,
              mode: "insensitive",
            },
          },
          {
            nomeDeUsuario: {
              contains: criador,
              mode: "insensitive",
            },
          },
          {
            email: {
              contains: criador,
              mode: "insensitive",
            },
          },
        ];
      }

      if (Object.keys(filtroCriador).length) {
        where.criadorUsuario = {
          is: filtroCriador,
        };
      }

      return where;
    }

    const whereLearning = montarWhereMetodologia();
    const whereAvulsa = montarWhereMetodologia();

    const [learning, avulsas] = await Promise.all([
      prisma.metodologia.findMany({
        where: whereLearning as any,
        include: {
          criadorUsuario: {
            select: {
              id: true,
              nome: true,
              nomeDeUsuario: true,
              email: true,
              foto: true,
              tipo: true,
              parceiro: true,
            },
          },
          _count: { select: { assinantes: true, estruturas: true } },
        },
        orderBy: { criadoEm: "desc" },
      }),
      prisma.metodologiaAvulsa.findMany({
        where: whereAvulsa as any,
        include: {
          criadorUsuario: {
            select: {
              id: true,
              nome: true,
              nomeDeUsuario: true,
              email: true,
              foto: true,
              tipo: true,
              parceiro: true,
            },
          },
          _count: { select: { assinantes: true, estruturas: true } },
          estruturas: {
            include: {
              itens: true,
            },
          },
        },
        orderBy: { criadoEm: "desc" },
      }),
    ]);

    const learningIds = learning.map((m) => m.id);
    const learningCountsById = await anexarCountsEstruturaPorMetodologia(learningIds);

    const items = [
      ...learning.map((m) => ({
        ...m,
        origemTipo: "LEARNING",
        videoCount: learningCountsById[m.id]?.videoCount ?? 0,
        aulaCount: learningCountsById[m.id]?.aulaCount ?? 0,
        aulaAoVivoCount: learningCountsById[m.id]?.aulaAoVivoCount ?? 0,
        aulasAoVivoCount: learningCountsById[m.id]?.aulaAoVivoCount ?? 0,
        totalAssinantes: (m as any)._count?.assinantes ?? 0,
        treinoCount: learningCountsById[m.id]?.treinoCount ?? 0,
        materialCount: learningCountsById[m.id]?.materialCount ?? 0,
        desafioCount: learningCountsById[m.id]?.desafioCount ?? 0,
        estruturaCount: learningCountsById[m.id]?.estruturaCount ?? 0,
      })),
      ...avulsas.map((m) => {
        const itens = (m.estruturas || []).flatMap((e: any) => e.itens || []);
        const aulaAoVivoCount = itens.filter(
          (it: any) => String(it.tipo).toUpperCase() === "AULA_AO_VIVO"
        ).length;

        return {
          ...m,
          origemTipo: "AVULSA",
          origemRegistro: "AVULSA",
          videoCount: itens.filter((it: any) => String(it.tipo).toUpperCase() === "VIDEO").length,
          aulaCount: itens.filter((it: any) => String(it.tipo).toUpperCase() === "AULA").length,
          aulaAoVivoCount,
          aulasAoVivoCount: aulaAoVivoCount,
          treinoCount: itens.filter((it: any) => String(it.tipo).toUpperCase() === "TREINO").length,
          materialCount: itens.filter((it: any) => String(it.tipo).toUpperCase() === "MATERIAL").length,
          desafioCount: itens.filter((it: any) => String(it.tipo).toUpperCase() === "DESAFIO").length,
          estruturaCount: (m.estruturas || []).length,
          totalAssinantes: (m as any)._count?.assinantes ?? 0,
          _count: {
            ...(m as any)._count,
            estruturas: (m.estruturas || []).length,
            assinantes: (m as any)._count?.assinantes ?? 0,
          },
        };
      })
    ]
      items.sort((a: any, b: any) => {
        if (ordenarPor === "titulo") {
          const tituloA = String(a.titulo || "");
          const tituloB = String(b.titulo || "");

          const resultado = tituloA.localeCompare(
            tituloB,
            "pt-BR",
            {
              sensitivity: "base",
              numeric: true,
            }
          );

          return ordem === "asc"
            ? resultado
            : -resultado;
        }

        const dataA = a.criadoEm
          ? new Date(a.criadoEm).getTime()
          : 0;

        const dataB = b.criadoEm
          ? new Date(b.criadoEm).getTime()
          : 0;

        if (dataA === dataB) {
          return String(a.titulo || "").localeCompare(
            String(b.titulo || ""),
            "pt-BR",
            {
              sensitivity: "base",
              numeric: true,
            }
          );
        }

        return ordem === "asc"
          ? dataA - dataB
          : dataB - dataA;
      });

    const total = items.length;
    const start = (page - 1) * pageSize;
    const paged = items.slice(start, start + pageSize);

    return res.json({
      items: paged,
      total,
      page,
      pageSize,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar todas as metodologias do admin.");
  }
}

export async function criarSubmissaoMetodologiaItem(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const isAdmin = await isAdminUser(userId);

    const { id: metodologiaId, estruturaId } = req.params;
    const itemId = String(req.body?.itemId ?? "").trim();
    const observacao = asNullableString(req.body?.observacao);
    const file = (req as any).file as Express.Multer.File | undefined;

    if (!itemId) {
      return res.status(400).json({ message: "itemId é obrigatório." });
    }

    const itemAvulsa = await prisma.metodologiaAvulsaEstruturaItem.findFirst({
      where: {
        id: itemId,
        estruturaId,
        estrutura: {
          metodologiaAvulsaId: metodologiaId,
        },
      },
      include: {
        estrutura: {
          select: {
            id: true,
            metodologiaAvulsaId: true,
            titulo: true,
            pontosPorItem: true,
            modoExecucao: true,
            prazoFinal: true,
            percentualPerdaAtraso: true,
          },
        },
        treinoProgramado: {
          select: {
            pontuacao: true,
          },
        },
      },
    });

    const itemLearning = !itemAvulsa
      ? await prisma.metodologiaEstruturaItem.findFirst({
          where: {
            id: itemId,
            estruturaId,
            estrutura: {
              metodologiaId,
            },
          },
          include: {
            estrutura: {
              select: {
                id: true,
                metodologiaId: true,
                titulo: true,
                pontosPorItem: true,
                modoExecucao: true,
                prazoFinal: true,
                percentualPerdaAtraso: true,
              },
            },
            treinoProgramado: {
              select: {
                pontuacao: true,
              },
            },
          },
        })
      : null;

    const isAvulsa = !!itemAvulsa;
    const item = itemAvulsa ?? itemLearning;

    if (!item) {
      return res.status(404).json({
        message: "Item da estrutura não encontrado nesta metodologia.",
      });
    }

    let assinatura = isAvulsa
      ? await prisma.metodologiaAssinante.findFirst({
          where: {
            usuarioId: userId,
            metodologiaAvulsaId: metodologiaId,
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        })
      : await prisma.metodologiaAssinante.findUnique({
          where: {
            metodologiaId_usuarioId: {
              metodologiaId,
              usuarioId: userId,
            },
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        });

    if (!assinatura && isAdmin) {
      if (isAvulsa) {
        const existeAvulsa = await prisma.metodologiaAvulsa.findUnique({
          where: { id: metodologiaId },
          select: { id: true },
        });

        if (!existeAvulsa) {
          return res.status(404).json({
            message: "Metodologia avulsa não encontrada para criar assinatura do admin.",
          });
        }

        assinatura = await prisma.metodologiaAssinante.create({
          data: {
            usuarioId: userId,
            metodologiaAvulsaId: metodologiaId,
            origem: MetodologiaAssinaturaOrigem.AVULSA,
            status: MetodologiaAssinaturaStatus.ATIVA,
            iniciouEm: new Date(),
            progresso: {
              concluidos: [],
              pontosGanhos: 0,
              atualizadoEm: new Date().toISOString(),
            } as any,
          },
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        });
      } else {
        const existeLearning = await prisma.metodologia.findUnique({
          where: { id: metodologiaId },
          select: { id: true },
        });

        if (!existeLearning) {
          return res.status(404).json({
            message: "Metodologia não encontrada para criar assinatura do admin.",
          });
        }

        assinatura = await prisma.metodologiaAssinante.create({
          data: {
            usuarioId: userId,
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
          select: {
            id: true,
            status: true,
            expiraEm: true,
            progresso: true,
            concluiuEm: true,
            iniciouEm: true,
          },
        });
      }
    }

    const temAcesso = assinaturaDaAcesso(assinatura) || isAdmin;

    if (!temAcesso) {
      return res.status(403).json({
        message: "Você não possui acesso a esta metodologia.",
      });
    }

    if (!isAdmin && assinatura?.status === MetodologiaAssinaturaStatus.CANCELADA) {
      return res.status(403).json({
        message: "Você não possui acesso a esta metodologia.",
      });
    }

    if (!isAdmin && assinatura?.expiraEm && new Date(assinatura.expiraEm) <= new Date()) {
      return res.status(403).json({
        message: "Sua assinatura desta metodologia expirou.",
      });
    }

    const tipo = String(item.tipo || "").toUpperCase();
    if (tipo !== "TREINO" && tipo !== "DESAFIO") {
      return res.status(400).json({
        message: "Somente itens de treino ou desafio aceitam submissão.",
      });
    }

    const arquivoUrl =
      (file as any)?.location ||
      (file as any)?.key ||
      (file as any)?.url ||
      (file?.filename ? `/uploads/${file.filename}` : null);

    if (!arquivoUrl) {
      return res.status(400).json({ message: "Envie um arquivo." });
    }

    await (prisma as any).metodologiaItemSubmissao.create({
      data: isAvulsa
        ? {
            metodologiaId: null,
            metodologiaAvulsaId: metodologiaId,
            estruturaId: null,
            estruturaAvulsaId: estruturaId,
            itemId: null,
            itemAvulsaId: itemId,
            usuarioId: userId,
            tipoItem: tipo,
            observacao,
            arquivoUrl,
            mimeType: file?.mimetype || null,
            status: "ENVIADA",
          }
        : {
            metodologiaId,
            metodologiaAvulsaId: null,
            estruturaId,
            estruturaAvulsaId: null,
            itemId,
            itemAvulsaId: null,
            usuarioId: userId,
            tipoItem: tipo,
            observacao,
            arquivoUrl,
            mimeType: file?.mimetype || null,
            status: "ENVIADA",
          },
    });

    const assinaturaCompleta = await prisma.metodologiaAssinante.findUnique({
      where: { id: assinatura!.id },
      select: {
        id: true,
        progresso: true,
        status: true,
        concluiuEm: true,
      },
    });

    if (!assinaturaCompleta) {
      return res.status(404).json({
        message: "Assinatura da metodologia não encontrada.",
      });
    }

    const pontosItem = calcularPontuacaoItemBackend({
      tipo: item.tipo as MetodologiaItemTipo,
      duracaoMin: (item as any).duracaoMin ?? null,
      treinoPontuacao: item.treinoProgramado?.pontuacao ?? null,
    });

    const itensPublicados = isAvulsa
      ? await prisma.metodologiaAvulsaEstruturaItem.count({
          where: {
            estruturaId,
            publicado: true,
          },
        })
      : await prisma.metodologiaEstruturaItem.count({
          where: {
            estruturaId,
            publicado: true,
          },
        });

    const progressoAssinaturaAtual: any =
      assinaturaCompleta.progresso && typeof assinaturaCompleta.progresso === "object"
        ? { ...(assinaturaCompleta.progresso as any) }
        : {};

    const concluidosAssinatura: string[] = Array.isArray(progressoAssinaturaAtual.concluidos)
      ? progressoAssinaturaAtual.concluidos.map((v: any) => String(v))
      : [];

    const jaTinhaNaAssinatura = concluidosAssinatura.includes(itemId);

    if (!jaTinhaNaAssinatura) {
      concluidosAssinatura.push(itemId);
    }

    progressoAssinaturaAtual.concluidos = concluidosAssinatura;
    progressoAssinaturaAtual.ultimoItemConcluidoId = itemId;
    progressoAssinaturaAtual.atualizadoEm = new Date().toISOString();

    if (!isAvulsa) {
      const progressoEstruturaAtual = await prisma.metodologiaProgressoEstrutura.findUnique({
        where: {
          metodologiaAssinanteId_estruturaId: {
            metodologiaAssinanteId: assinaturaCompleta.id,
            estruturaId,
          },
        },
        select: {
          progresso: true,
          pontosGanhos: true,
        },
      });

      const concluidosEstrutura: string[] = Array.isArray(
        (progressoEstruturaAtual as any)?.progresso?.concluidos
      )
        ? (progressoEstruturaAtual as any).progresso.concluidos.map((v: any) => String(v))
        : [];

      const jaTinhaNoProgressoEstrutura = concluidosEstrutura.includes(itemId);

      if (!jaTinhaNoProgressoEstrutura) {
        concluidosEstrutura.push(itemId);
      }

      const totalItensConcluidosEstrutura = concluidosEstrutura.length;
      const estruturaConcluida =
        itensPublicados > 0 && totalItensConcluidosEstrutura >= itensPublicados;

      const pontosGanhosAnteriores = Number(progressoEstruturaAtual?.pontosGanhos ?? 0);
      const pontosGanhos = jaTinhaNoProgressoEstrutura
        ? pontosGanhosAnteriores
        : pontosGanhosAnteriores + Number(pontosItem || 0);

      await prisma.metodologiaProgressoEstrutura.upsert({
        where: {
          metodologiaAssinanteId_estruturaId: {
            metodologiaAssinanteId: assinaturaCompleta.id,
            estruturaId,
          },
        },
        create: {
          metodologiaAssinanteId: assinaturaCompleta.id,
          estruturaId,
          status: estruturaConcluida
            ? MetodologiaProgressoStatus.CONCLUIDA
            : MetodologiaProgressoStatus.EM_ANDAMENTO,
          iniciadoEm: new Date(),
          concluidoEm: estruturaConcluida ? new Date() : null,
          cicloInicioEm: new Date(),
          itensConcluidos: totalItensConcluidosEstrutura,
          pontosGanhos,
          ultimoAcessoEm: new Date(),
          progresso: {
            concluidos: concluidosEstrutura,
            ultimoItemConcluidoId: itemId,
            pontosGanhos,
          } as any,
        },
        update: {
          status: estruturaConcluida
            ? MetodologiaProgressoStatus.CONCLUIDA
            : MetodologiaProgressoStatus.EM_ANDAMENTO,
          concluidoEm: estruturaConcluida ? new Date() : null,
          itensConcluidos: totalItensConcluidosEstrutura,
          pontosGanhos,
          ultimoAcessoEm: new Date(),
          progresso: {
            concluidos: concluidosEstrutura,
            ultimoItemConcluidoId: itemId,
            pontosGanhos,
          } as any,
        },
      });

      progressoAssinaturaAtual.pontosGanhos =
        Number(progressoAssinaturaAtual.pontosGanhos ?? 0) +
        (!jaTinhaNaAssinatura ? Number(pontosItem || 0) : 0);

      await prisma.metodologiaAssinante.update({
        where: { id: assinaturaCompleta.id },
        data: {
          progresso: progressoAssinaturaAtual,
          pontosGanhos: Number(progressoAssinaturaAtual.pontosGanhos ?? 0),
        },
      });

      await recalcularStatusMetodologiaAssinante(metodologiaId, userId);
    } else {
      const estruturasMap =
        progressoAssinaturaAtual.estruturas &&
        typeof progressoAssinaturaAtual.estruturas === "object"
          ? { ...progressoAssinaturaAtual.estruturas }
          : {};

      const estruturaAtual =
        estruturasMap[estruturaId] && typeof estruturasMap[estruturaId] === "object"
          ? { ...estruturasMap[estruturaId] }
          : {};

      const concluidosEstrutura: string[] = Array.isArray(estruturaAtual.concluidos)
        ? estruturaAtual.concluidos.map((v: any) => String(v))
        : [];

      const jaTinhaNaEstrutura = concluidosEstrutura.includes(itemId);

      if (!jaTinhaNaEstrutura) {
        concluidosEstrutura.push(itemId);
      }

      const totalItensConcluidosEstrutura = concluidosEstrutura.length;
      const estruturaConcluida =
        itensPublicados > 0 && totalItensConcluidosEstrutura >= itensPublicados;

      estruturaAtual.concluidos = concluidosEstrutura;
      estruturaAtual.status = estruturaConcluida
        ? MetodologiaProgressoStatus.CONCLUIDA
        : MetodologiaProgressoStatus.EM_ANDAMENTO;
      estruturaAtual.itensConcluidos = totalItensConcluidosEstrutura;
      estruturaAtual.ultimoItemConcluidoId = itemId;
      estruturaAtual.ultimoAcessoEm = new Date().toISOString();

      if (!estruturaAtual.iniciadoEm) {
        estruturaAtual.iniciadoEm = new Date().toISOString();
      }

      if (estruturaConcluida && !estruturaAtual.concluidoEm) {
        estruturaAtual.concluidoEm = new Date().toISOString();
      }

      estruturasMap[estruturaId] = estruturaAtual;
      progressoAssinaturaAtual.estruturas = estruturasMap;
      progressoAssinaturaAtual.pontosGanhos =
        Number(progressoAssinaturaAtual.pontosGanhos ?? 0) +
        (!jaTinhaNaAssinatura ? Number(pontosItem || 0) : 0);

      const totalEstruturasConcluidas = Object.values(estruturasMap).filter(
        (e: any) => e?.status === MetodologiaProgressoStatus.CONCLUIDA
      ).length;

      progressoAssinaturaAtual.estruturasConcluidas = totalEstruturasConcluidas;

      const totalEstruturasAtivas = await prisma.metodologiaAvulsaEstrutura.count({
        where: {
          metodologiaAvulsaId: metodologiaId,
          ativo: true,
        },
      });

      const concluiuTudo =
        totalEstruturasAtivas > 0 && totalEstruturasConcluidas >= totalEstruturasAtivas;

      await prisma.metodologiaAssinante.update({
        where: { id: assinaturaCompleta.id },
        data: {
          progresso: progressoAssinaturaAtual,
          status: concluiuTudo
            ? MetodologiaAssinaturaStatus.CONCLUIDA
            : assinaturaCompleta.status,
          concluiuEm: concluiuTudo
            ? (assinaturaCompleta.concluiuEm ?? new Date())
            : assinaturaCompleta.concluiuEm,
        },
      });
    }

    return res.status(201).json({
      ok: true,
      message: "Submissão da metodologia criada com sucesso.",
      itemId,
      metodologiaId,
      estruturaId,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao criar submissão da metodologia.");
  }
}

export async function deleteMetodologiaAvulsaEstruturaItens(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const { metodologiaAvulsaId, estruturaId } = req.params;

    const metodologia = await prisma.metodologiaAvulsa.findUnique({
      where: { id: metodologiaAvulsaId },
      select: { id: true, criadorUsuarioId: true },
    });

    if (!metodologia) {
      return res.status(404).json({ message: "Metodologia avulsa não encontrada." });
    }

    const validacao =
      await validarMetodologiaAvulsaDoCriador(
        metodologiaAvulsaId,
        userId
      );

    if ("erro" in validacao && validacao.erro) {
      return res.status(validacao.erro.status).json({
        message: validacao.erro.message,
      });
    }

    const estrutura = await prisma.metodologiaAvulsaEstrutura.findFirst({
      where: {
        id: estruturaId,
        metodologiaAvulsaId,
      },
      select: { id: true },
    });

    if (!estrutura) {
      return res.status(404).json({ message: "Estrutura avulsa não encontrada." });
    }

    const itemIds = Array.isArray(req.body?.itemIds)
      ? req.body.itemIds.filter(Boolean)
      : [];

    const deleted = await prisma.$transaction(
      async tx => {
        await impedirExclusaoFisicaDeLive(tx, {
          itemAvulsa: {
            is: {
              estruturaId,

              ...(itemIds.length
                ? {
                    id: {
                      in: itemIds,
                    },
                  }
                : {}),
            },
          },
        });

        return tx.metodologiaAvulsaEstruturaItem.deleteMany({
          where: {
            estruturaId,

            ...(itemIds.length
              ? {
                  id: {
                    in: itemIds,
                  },
                }
              : {}),
          },
        });
      }
    );

    return res.json({
      ok: true,
      deleted: deleted.count,
      mode: itemIds.length ? "selected" : "all",
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao excluir itens da estrutura avulsa.");
  }
}

function normalizarTipoFavorito(value: any): LearningFavoritoTipo | null {
  const tipo = String(value || "").trim().toUpperCase();

  if (tipo === "METODOLOGIA") return LearningFavoritoTipo.METODOLOGIA;
  if (tipo === "METODOLOGIA_AVULSA") return LearningFavoritoTipo.METODOLOGIA_AVULSA;
  if (tipo === "AULA_AO_VIVO") return LearningFavoritoTipo.AULA_AO_VIVO;

  return null;
}

async function validarAlvoFavorito(tipo: LearningFavoritoTipo, alvoId: string) {
  if (tipo === LearningFavoritoTipo.METODOLOGIA) {
    const item = await prisma.metodologia.findUnique({
      where: { id: alvoId },
      select: { id: true },
    });

    return !!item;
  }

  if (tipo === LearningFavoritoTipo.METODOLOGIA_AVULSA) {
    const item = await prisma.metodologiaAvulsa.findUnique({
      where: { id: alvoId },
      select: { id: true },
    });

    return !!item;
  }

  if (tipo === LearningFavoritoTipo.AULA_AO_VIVO) {
    const item = await prisma.aulaAoVivo.findUnique({
      where: { id: alvoId },
      select: { id: true },
    });

    return !!item;
  }

  return false;
}

export async function listarFavoritosLearning(req: Request, res: Response) {
  try {
    const usuarioId = getUserId(req);

    if (!usuarioId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const favoritos = await prisma.learningFavorito.findMany({
      where: { usuarioId },
      orderBy: { criadoEm: "desc" },
    });

    const items = favoritos.map((f) => ({
      id: f.alvoId,
      tipo: f.tipo,
      key: `${f.tipo}:${f.alvoId}`,
      criadoEm: f.criadoEm,
    }));

    return res.json({
      items,
      keys: items.map((item) => item.key),
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao listar favoritos do Learning.");
  }
}

export async function alternarFavoritoLearning(req: Request, res: Response) {
  try {
    const usuarioId = getUserId(req);

    if (!usuarioId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const tipo = normalizarTipoFavorito(req.body?.tipo);
    const alvoId = String(req.body?.id || req.body?.alvoId || "").trim();

    if (!tipo || !alvoId) {
      return res.status(400).json({
        message: "Informe tipo e id do favorito.",
      });
    }

    const existeAlvo = await validarAlvoFavorito(tipo, alvoId);

    if (!existeAlvo) {
      return res.status(404).json({
        message: "Item para favoritar não encontrado.",
      });
    }

    const existente = await prisma.learningFavorito.findUnique({
      where: {
        usuarioId_tipo_alvoId: {
          usuarioId,
          tipo,
          alvoId,
        },
      },
    });

    if (existente) {
      await prisma.learningFavorito.delete({
        where: { id: existente.id },
      });

      return res.json({
        favorito: false,
        tipo,
        id: alvoId,
        key: `${tipo}:${alvoId}`,
      });
    }

    await prisma.learningFavorito.create({
      data: {
        usuarioId,
        tipo,
        alvoId,
      },
    });

    return res.json({
      favorito: true,
      tipo,
      id: alvoId,
      key: `${tipo}:${alvoId}`,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao alternar favorito.");
  }
}

export async function removerFavoritoLearning(req: Request, res: Response) {
  try {
    const usuarioId = getUserId(req);

    if (!usuarioId) {
      return res.status(401).json({ message: "Não autenticado." });
    }

    const tipo = normalizarTipoFavorito(req.params.tipo);
    const alvoId = String(req.params.id || "").trim();

    if (!tipo || !alvoId) {
      return res.status(400).json({
        message: "Favorito inválido.",
      });
    }

    await prisma.learningFavorito.deleteMany({
      where: {
        usuarioId,
        tipo,
        alvoId,
      },
    });

    return res.json({
      ok: true,
      favorito: false,
      tipo,
      id: alvoId,
      key: `${tipo}:${alvoId}`,
    });
  } catch (e: any) {
    return sendError(res, e, "Erro ao remover favorito.");
  }
}


type OrigemVideoMetodologia = "LEARNING" | "AVULSA";

function lerOrigemVideoMetodologia(
  value: unknown
): OrigemVideoMetodologia | null {
  return value === "LEARNING" || value === "AVULSA"
    ? value
    : null;
}

async function validarAcessoVideoMetodologia(params: {
  usuarioId: string;
  metodologiaId: string;
  itemId: string;
  origemTipo: OrigemVideoMetodologia;
}): Promise<
  | { ok: true }
  | { ok: false; status: number; message: string }
> {
  const {
    usuarioId,
    metodologiaId,
    itemId,
    origemTipo,
  } = params;

  const isAdmin = await isAdminUser(usuarioId);

  if (origemTipo === "AVULSA") {
    const metodologia =
      await prisma.metodologiaAvulsa.findUnique({
        where: { id: metodologiaId },
        select: {
          id: true,
          ativo: true,
          criadorUsuarioId: true,
          clubeId: true,
          escolinhaId: true,
          federacaoId: true,
          marcaId: true,
        },
      });

    if (!metodologia) {
      return {
        ok: false,
        status: 404,
        message: "Metodologia avulsa não encontrada.",
      };
    }

    const pertenceAOrganizacao = Boolean(
      metodologia.clubeId ||
      metodologia.escolinhaId ||
      metodologia.federacaoId ||
      metodologia.marcaId
    );

    const criadorPessoal =
      !pertenceAOrganizacao &&
      metodologia.criadorUsuarioId === usuarioId;

    let criadorOrganizacional = false;

    if (pertenceAOrganizacao) {
      const validacaoCriador =
        await validarMetodologiaAvulsaDoCriador(
          metodologiaId,
          usuarioId
        );

      criadorOrganizacional =
        "metodologia" in validacaoCriador &&
        Boolean(validacaoCriador.metodologia);
    }

    const isOwner =
      criadorPessoal || criadorOrganizacional;

    if (!metodologia.ativo && !isAdmin && !isOwner) {
      return {
        ok: false,
        status: 404,
        message: "Metodologia indisponível.",
      };
    }

    const item =
      await prisma.metodologiaAvulsaEstruturaItem.findFirst({
        where: {
          id: itemId,
          publicado: true,
          tipo: {
            in: [
              MetodologiaItemTipo.VIDEO,
              MetodologiaItemTipo.AULA,
            ],
          },
          videoUrl: { not: null },
          estrutura: {
            metodologiaAvulsaId: metodologiaId,
            ativo: true,
          },
        },
        select: { id: true },
      });

    if (!item) {
      return {
        ok: false,
        status: 404,
        message: "Vídeo não encontrado nesta metodologia.",
      };
    }

    const assinatura =
      await prisma.metodologiaAssinante.findFirst({
        where: {
          usuarioId,
          metodologiaAvulsaId: metodologiaId,
        },
        select: {
          status: true,
          expiraEm: true,
        },
      });

    if (
      !assinaturaDaAcesso(assinatura) &&
      !isAdmin &&
      !isOwner
    ) {
      return {
        ok: false,
        status: 403,
        message: "Você não possui acesso a esta metodologia.",
      };
    }

    return { ok: true };
  }

  const metodologia = await prisma.metodologia.findUnique({
    where: { id: metodologiaId },
    select: {
      id: true,
      ativo: true,
      criadorUsuarioId: true,
    },
  });

  if (!metodologia) {
    return {
      ok: false,
      status: 404,
      message: "Metodologia não encontrada.",
    };
  }

  const isOwner =
    metodologia.criadorUsuarioId === usuarioId;

  if (!metodologia.ativo && !isAdmin && !isOwner) {
    return {
      ok: false,
      status: 404,
      message: "Metodologia indisponível.",
    };
  }

  const item =
    await prisma.metodologiaEstruturaItem.findFirst({
      where: {
        id: itemId,
        publicado: true,
        tipo: {
          in: [
            MetodologiaItemTipo.VIDEO,
            MetodologiaItemTipo.AULA,
          ],
        },
        videoUrl: { not: null },
        estrutura: {
          metodologiaId,
          ativo: true,
        },
      },
      select: { id: true },
    });

  if (!item) {
    return {
      ok: false,
      status: 404,
      message: "Vídeo não encontrado nesta metodologia.",
    };
  }

  const assinatura =
    await prisma.metodologiaAssinante.findUnique({
      where: {
        metodologiaId_usuarioId: {
          metodologiaId,
          usuarioId,
        },
      },
      select: {
        status: true,
        expiraEm: true,
      },
    });

  if (
    !assinaturaDaAcesso(assinatura) &&
    !isAdmin &&
    !isOwner
  ) {
    return {
      ok: false,
      status: 403,
      message: "Você não possui acesso a esta metodologia.",
    };
  }

  return { ok: true };
}


// ETAPA 133: cobertura assistida é independente da posição de retomada.
type IntervaloVideo = [number, number];

type ChaveVideo = {
  usuarioId: string;
  origemTipo: "LEARNING" | "AVULSA";
  metodologiaId: string;
  itemId: string;
};

function normalizarIntervalosVideo(valor: unknown, duracao: number): IntervaloVideo[] {
  if (!Array.isArray(valor)) return [];
  const intervalos: IntervaloVideo[] = [];
  for (const raw of valor.slice(0, 10000)) {
    if (!Array.isArray(raw) || raw.length !== 2) continue;
    const a = Number(raw[0]);
    const b = Number(raw[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a) continue;
    intervalos.push([Math.max(0, Math.min(a, duracao)), Math.max(0, Math.min(b, duracao))]);
  }
  intervalos.sort((a, b) => a[0] - b[0]);
  const unidos: IntervaloVideo[] = [];
  for (const [inicio, fim] of intervalos) {
    if (fim <= inicio) continue;
    const ultimo = unidos[unidos.length - 1];
    if (ultimo && inicio <= ultimo[1] + 0.03) {
      ultimo[1] = Math.max(ultimo[1], fim);
    } else {
      unidos.push([inicio, fim]);
    }
  }
  return unidos;
}

function percentualCoberturaVideo(trechos: unknown, duracao: number | null): number {
  if (duracao === null || !Number.isFinite(duracao) || duracao <= 0) return 0;

  const intervalos = normalizarIntervalosVideo(trechos, duracao);
  if (intervalos.length === 0) return 0;

  const segundos = intervalos.reduce((total, [a, b]) => total + (b - a), 0);
  const percentualReal = Math.min(100, Math.max(0, (segundos / duracao) * 100));

  // Tolerância somente nas bordas de uma cobertura praticamente completa.
  // Não soma trechos inexistentes nem transforma saltos em reprodução assistida.
  const toleranciaBordaSegundos = 0.5;
  const primeiro = intervalos[0];
  const ultimo = intervalos[intervalos.length - 1];
  const faltaNoInicio = primeiro[0];
  const faltaNoFinal = Math.max(0, duracao - ultimo[1]);

  if (
    intervalos.length === 1 &&
    percentualReal >= 97 &&
    faltaNoInicio <= toleranciaBordaSegundos &&
    faltaNoFinal <= toleranciaBordaSegundos
  ) {
    // Cobertura estimada como completa, com tolerância de amostragem.
    return 100;
  }

  return Math.round(percentualReal * 100) / 100;
}

async function consultarPercentualVideoMetodologia(chave: ChaveVideo): Promise<number> {
  const row = await prisma.metodologiaProgressoVideo.findUnique({
    where: { usuarioId_origemTipo_metodologiaId_itemId: chave },
    select: { trechosAssistidos: true, duracaoSegundos: true },
  });
  return percentualCoberturaVideo(row?.trechosAssistidos, row?.duracaoSegundos ?? null);
}

/**
 * Amostra de reprodução: NÃO confia em percentual declarado pelo cliente.
 * Usa distância percorrida + tempo real do servidor + mesma sessão.
 * Saltos e pausas nunca entram na cobertura; segmentos repetidos são unidos.
 * Não é DRM: clientes modificados ainda podem simular reprodução em tempo real.
 */
export async function registrarReproducaoVideoMetodologia(req: Request, res: Response) {
  try {
    const usuarioId = getUserId(req);
    const metodologiaId = String(req.params.id ?? "").trim();
    const itemId = String(req.params.itemId ?? "").trim();
    const origemTipo = lerOrigemVideoMetodologia(req.body?.origemTipo);
    const sessaoId = String(req.body?.sessaoId ?? "").trim();
    const posicao = Number(req.body?.posicaoSegundos);
    const duracao = Number(req.body?.duracaoSegundos);
    const reproduzindo = req.body?.reproduzindo;

    if (!usuarioId) return res.status(401).json({ message: "Não autenticado." });
    if (!metodologiaId || !itemId || !origemTipo ||
        !/^[0-9a-f-]{36}$/i.test(sessaoId) ||
        !Number.isFinite(posicao) || posicao < 0 ||
        !Number.isFinite(duracao) || duracao <= 0 || duracao > 86400 ||
        posicao > duracao + 0.5 || typeof reproduzindo !== "boolean") {
      return res.status(400).json({ message: "Amostra de reprodução inválida." });
    }
    const acesso = await validarAcessoVideoMetodologia({
      usuarioId, metodologiaId, itemId, origemTipo,
    });
    if (!acesso.ok) return res.status(acesso.status).json({ message: acesso.message });

    const chave: ChaveVideo = { usuarioId, origemTipo, metodologiaId, itemId };
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      let atual = await prisma.metodologiaProgressoVideo.findUnique({
        where: { usuarioId_origemTipo_metodologiaId_itemId: chave },
      });
      if (!atual) {
        try {
          atual = await prisma.metodologiaProgressoVideo.create({
            data: {
              ...chave,
              posicaoSegundos: 0,
              duracaoSegundos: duracao,
              trechosAssistidos: [],
              versao: 0,
            },
          });
        } catch (e: any) {
          if (e?.code === "P2002") continue;
          throw e;
        }
      }
      const agora = new Date();
      const tempo = atual.ultimaAmostraEm
        ? (agora.getTime() - atual.ultimaAmostraEm.getTime()) / 1000
        : 0;
      const deslocamento = atual.ultimaAmostraPosicao == null
        ? 0 : posicao - atual.ultimaAmostraPosicao;
      const duracaoValida = atual.duracaoSegundos != null &&
        Math.abs(atual.duracaoSegundos - duracao) <= Math.max(2, duracao * 0.03);
      // Quando há uma duração de QA antiga/incompatível e nenhuma cobertura,
      // corrigir metadados sem gerar qualquer crédito assistido.
      const novaDuracao = duracaoValida ||
        !atual.trechosAssistidos ||
        (Array.isArray(atual.trechosAssistidos) && atual.trechosAssistidos.length === 0)
        ? duracao : (atual.duracaoSegundos ?? duracao);
      if (Math.abs(novaDuracao - duracao) > Math.max(2, novaDuracao * 0.03)) {
        return res.status(409).json({ code: "VIDEO_DURACAO_DIVERGENTE", message: "Duração do vídeo mudou. Atualize o player." });
      }

      const continuidade =
        reproduzindo && atual.ultimaAmostraReproduzindo &&
        atual.ultimaSessaoId === sessaoId &&
        tempo >= 0.25 && tempo <= 4 &&
        deslocamento > 0 && deslocamento <= 6 &&
        deslocamento <= tempo * 2.1 + 0.35;
      const trechos = normalizarIntervalosVideo(atual.trechosAssistidos, novaDuracao);
      if (continuidade && atual.ultimaAmostraPosicao !== null) {
        trechos.push([atual.ultimaAmostraPosicao, posicao]);
      }
      const unidos = normalizarIntervalosVideo(trechos, novaDuracao);
      const gravado = await prisma.metodologiaProgressoVideo.updateMany({
        where: { id: atual.id, versao: atual.versao },
        data: {
          duracaoSegundos: novaDuracao,
          trechosAssistidos: unidos as any,
          ultimaSessaoId: sessaoId,
          ultimaAmostraPosicao: posicao,
          ultimaAmostraEm: agora,
          ultimaAmostraReproduzindo: reproduzindo,
          versao: { increment: 1 },
        },
      });
      if (gravado.count === 1) {
        return res.json({
          ok: true,
          percentualAssistido: percentualCoberturaVideo(unidos, novaDuracao),
          percentualNecessario: 90,
        });
      }
    }
    return res.status(409).json({ code: "VIDEO_AMOSTRAS_CONCORRENTES", message: "Tente novamente." });
  } catch (e) {
    console.error("[metodologias] registrar reprodução:", e);
    return res.status(500).json({ message: "Falha ao registrar reprodução." });
  }
}

export async function consultarProgressoVideoMetodologia(
  req: Request,
  res: Response
) {
  try {
    const usuarioId = getUserId(req);
    const metodologiaId = String(req.params.id || "").trim();
    const itemId = String(req.params.itemId || "").trim();

    const origemTipo = lerOrigemVideoMetodologia(
      req.query.origemTipo
    );

    if (!usuarioId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    if (!metodologiaId || !itemId || !origemTipo) {
      return res.status(400).json({
        message: "Parâmetros de progresso inválidos.",
      });
    }

    const acesso = await validarAcessoVideoMetodologia({
      usuarioId,
      metodologiaId,
      itemId,
      origemTipo,
    });

    if (!acesso.ok) {
      return res.status(acesso.status).json({
        message: acesso.message,
      });
    }

    const progresso =
      await prisma.metodologiaProgressoVideo.findUnique({
        where: {
          usuarioId_origemTipo_metodologiaId_itemId: {
            usuarioId,
            origemTipo,
            metodologiaId,
            itemId,
          },
        },
        select: {
          posicaoSegundos: true,
          duracaoSegundos: true,
          capturadoEm: true,
          trechosAssistidos: true,
        },
      });

    const percentualAssistido = percentualCoberturaVideo(
      progresso?.trechosAssistidos,
      progresso?.duracaoSegundos ?? null
    );

    return res.json({
      ok: true,
      // Compatibilidade com clientes que leem a porcentagem no nível principal.
      percentualAssistido,
      progresso: {
        posicaoSegundos:
          progresso?.posicaoSegundos ?? 0,
        duracaoSegundos:
          progresso?.duracaoSegundos ?? null,
        capturadoEm:
          progresso?.capturadoEm ?? null,
        percentualAssistido,
      },
    });
  } catch (error) {
    console.error(
      "[metodologias] consultar progresso de vídeo:",
      error
    );

    return res.status(500).json({
      message: "Não foi possível consultar o progresso.",
    });
  }
}

export async function salvarProgressoVideoMetodologia(
  req: Request,
  res: Response
) {
  try {
    const usuarioId = getUserId(req);
    const metodologiaId = String(req.params.id || "").trim();
    const itemId = String(req.params.itemId || "").trim();

    const origemTipo = lerOrigemVideoMetodologia(
      req.body?.origemTipo
    );

    if (!usuarioId) {
      return res.status(401).json({
        message: "Usuário não autenticado.",
      });
    }

    if (!metodologiaId || !itemId || !origemTipo) {
      return res.status(400).json({
        message: "Parâmetros de progresso inválidos.",
      });
    }

    const posicaoSegundos = Number(
      req.body?.posicaoSegundos
    );

    const duracaoSegundos =
      req.body?.duracaoSegundos == null
        ? null
        : Number(req.body.duracaoSegundos);

    const capturadoEm = new Date(
      req.body?.capturadoEm
    );

    if (
      !Number.isFinite(posicaoSegundos) ||
      posicaoSegundos < 0 ||
      posicaoSegundos > 86400 ||
      (
        duracaoSegundos !== null &&
        (
          !Number.isFinite(duracaoSegundos) ||
          duracaoSegundos <= 0 ||
          duracaoSegundos > 86400 ||
          posicaoSegundos > duracaoSegundos + 2
        )
      )
    ) {
      return res.status(400).json({
        message: "Posição ou duração inválida.",
      });
    }

    const agora = Date.now();
    const instante = capturadoEm.getTime();

    if (
      !Number.isFinite(instante) ||
      Math.abs(agora - instante) > 5 * 60 * 1000
    ) {
      return res.status(400).json({
        message: "Horário de captura inválido.",
      });
    }

    const acesso = await validarAcessoVideoMetodologia({
      usuarioId,
      metodologiaId,
      itemId,
      origemTipo,
    });

    if (!acesso.ok) {
      return res.status(acesso.status).json({
        message: acesso.message,
      });
    }

    const chave = {
      usuarioId,
      origemTipo,
      metodologiaId,
      itemId,
    };

    // Duração só é estabelecida na criação ou pelo monitoramento de reprodução.
    // PATCH de retomada NÃO pode reduzir a duração e inflar artificialmente os 90%.
    const dados = {
      posicaoSegundos,
      capturadoEm,
    };

    // Uma gravação antiga não substitui outra mais recente.
    const atualizado =
      await prisma.metodologiaProgressoVideo.updateMany({
        where: {
          ...chave,
          capturadoEm: {
            lt: capturadoEm,
          },
        },
        data: dados,
      });

    if (atualizado.count === 0) {
      const existente =
        await prisma.metodologiaProgressoVideo.findUnique({
          where: {
            usuarioId_origemTipo_metodologiaId_itemId: chave,
          },
          select: { id: true },
        });

      if (!existente) {
        try {
          await prisma.metodologiaProgressoVideo.create({
            data: {
              ...chave,
              ...dados,
              duracaoSegundos,
            },
          });
        } catch (error: any) {
          // Outra requisição pode ter criado o registro
          // entre a consulta e a tentativa de criação.
          if (error?.code !== "P2002") {
            throw error;
          }

          await prisma.metodologiaProgressoVideo.updateMany({
            where: {
              ...chave,
              capturadoEm: {
                lt: capturadoEm,
              },
            },
            data: dados,
          });
        }
      }
    }

    const progresso =
      await prisma.metodologiaProgressoVideo.findUnique({
        where: {
          usuarioId_origemTipo_metodologiaId_itemId: chave,
        },
        select: {
          posicaoSegundos: true,
          duracaoSegundos: true,
          capturadoEm: true,
        },
      });

    return res.json({
      ok: true,
      progresso,
    });
  } catch (error) {
    console.error(
      "[metodologias] salvar progresso de vídeo:",
      error
    );

    return res.status(500).json({
      message: "Não foi possível salvar o progresso.",
    });
  }
}