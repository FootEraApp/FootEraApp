import { PUBLIC_PATHS } from "./publicRoutes.js";

export type EventoPerfilItem = {
  id: string;
  eventoId: string | null;
  aulaAoVivoId: string | null;

  origem: "EVENTO" | "AULA_AO_VIVO";

  titulo: string;
  descricao: string | null;

  data: string;
  tipo: string;
  tipoLabel: string;
  status: string;

  cidade: string | null;
  estado: string | null;

  acessoPago?: boolean;
  precoAcesso: number | null;

  vagas: number | null;
  linkInscricao: string | null;

  totalParticipantes: number | null;
  totalInscritos: number | null;

  criadorLabel: string | null;
  convidadosLabel: string | null;

  thumbUrl: string | null;

  arquivadoEm: string | null;

  metodologiaId: string | null;
  metodologiaAvulsaId: string | null;

  href: string;
};

type Registro = Record<string, any>;

function texto(valor: unknown): string | null {
  if (valor === undefined || valor === null) {
    return null;
  }

  const resultado = String(valor).trim();

  return resultado || null;
}

function numero(valor: unknown): number | null {
  if (
    valor === undefined ||
    valor === null ||
    valor === ""
  ) {
    return null;
  }

  const resultado = Number(valor);

  return Number.isFinite(resultado)
    ? resultado
    : null;
}

export function extrairEventosPerfil(
  payload: any
): Registro[] {
  const itens = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : Array.isArray(payload?.eventos)
        ? payload.eventos
        : Array.isArray(payload?.data)
          ? payload.data
          : [];

  return itens.filter(
    (item: unknown) =>
      item !== null &&
      typeof item === "object"
  );
}

function obterConvidados(
  aula: Registro
): string | null {
  if (aula.convidadosLabel) {
    return texto(aula.convidadosLabel);
  }

  if (Array.isArray(aula.convidados)) {
    const nomes = aula.convidados
      .map(
        (convidado: any) =>
          texto(
            convidado?.usuario?.nome ??
            convidado?.nome ??
            convidado?.usuario?.nomeDeUsuario
          )
      )
      .filter(
        (nome): nome is string =>
          Boolean(nome)
      );

    if (nomes.length > 0) {
      return [...new Set(nomes)].join(", ");
    }
  }

  return texto(
    aula.convidadoUsuario?.nome ??
    aula.convidadoNome
  );
}

export function obterHrefEventoPerfil(
  item: {
    eventoId?: string | null;
    aulaAoVivoId?: string | null;
  }
): string {
  if (item.eventoId) {
    return `/eventos/${encodeURIComponent(
      item.eventoId
    )}`;
  }

  if (item.aulaAoVivoId) {
    return PUBLIC_PATHS.learningEvento(
      item.aulaAoVivoId
    );
  }

  return "/eventos";
}

function normalizarEvento(
  evento: Registro
): EventoPerfilItem {
  const id = String(evento.id);

  const aulaAoVivoId = texto(
    evento.aulaAoVivoId ??
    evento.aulaAoVivo?.id
  );

  const preco = numero(
    evento.valorInscricao
  );

  return {
    id,
    eventoId: id,
    aulaAoVivoId,

    origem: "EVENTO",

    titulo:
      texto(evento.titulo ?? evento.nome) ??
      "Evento",

    descricao: texto(evento.descricao),

    data:
      texto(
        evento.dataEvento ??
        evento.data ??
        evento.inicio
      ) ?? "",

    tipo:
        aulaAoVivoId
            ? "AULA_AO_VIVO"
            : String(
                evento.tipo ?? "EVENTO"
            ).trim().toUpperCase(),

    tipoLabel: aulaAoVivoId
      ? "Aula ao vivo"
      : texto(
          evento.tipoLabel ??
          evento.tipo
        ) ?? "Evento",

    status:
      texto(evento.status) ??
      "ABERTO",

    cidade: texto(evento.cidade),
    estado: texto(evento.estado),

    acessoPago:
      preco === null
        ? undefined
        : preco > 0,

    precoAcesso: preco,

    vagas: numero(evento.vagas),

    linkInscricao:
      texto(evento.linkInscricao),

    totalParticipantes: numero(
      evento.aulaAoVivo?.totalParticipantes ??
      evento.totalParticipantes
    ),

    totalInscritos:
      numero(evento.totalInscritos),

    criadorLabel: texto(
      evento.criadorLabel ??
      evento.organizador?.nome
    ),

    convidadosLabel: obterConvidados(
      evento.aulaAoVivo ?? evento
    ),

    thumbUrl: texto(
      evento.thumbUrl ??
      evento.capaUrl ??
      evento.imagemUrl
    ),

    arquivadoEm: texto(evento.arquivadoEm),

    metodologiaId: null,
    metodologiaAvulsaId: null,

    href: obterHrefEventoPerfil({
      eventoId: id,
      aulaAoVivoId,
    }),
  };
}

function normalizarAula(
  aula: Registro
): EventoPerfilItem {
  const id = String(aula.id);

  const eventoId = texto(
    aula.eventoId
  );

  const preco = numero(
    aula.precoAcesso ??
    aula.valorInscricao
  );

  return {
    id,

    eventoId,
    aulaAoVivoId: id,

    origem: "AULA_AO_VIVO",

    titulo:
      texto(aula.titulo) ??
      "Aula ao vivo",

    descricao: texto(aula.descricao),

    data:
      texto(
        aula.dataInicio ??
        aula.dataEvento ??
        aula.data
      ) ?? "",

    tipo: "AULA_AO_VIVO",
    tipoLabel: "Aula ao vivo",

    status:
      texto(aula.status) ??
      "AGENDADA",

    cidade: null,
    estado: null,

    acessoPago:
      typeof aula.acessoPago === "boolean"
        ? aula.acessoPago || Number(preco ?? 0) > 0
        : preco === null
          ? undefined
          : preco > 0,

    precoAcesso: preco,

    vagas: numero(aula.vagas),

    linkInscricao:
      texto(aula.linkInscricao),

    totalParticipantes:
      numero(aula.totalParticipantes),

    totalInscritos:
      numero(aula.totalInscritos),

    criadorLabel: texto(
      aula.criadorLabel ??
      aula.criadorUsuario?.nome ??
      aula.criador?.nome
    ),

    convidadosLabel:
      obterConvidados(aula),

    thumbUrl: texto(
      aula.thumbUrl ??
      aula.metodologiaAvulsa?.capaUrl ??
      aula.metodologia?.capaUrl
    ),

    arquivadoEm: texto(aula.arquivadoEm),

    metodologiaId: texto(
      aula.metodologiaId ??
      aula.metodologia?.id
    ),

    metodologiaAvulsaId: texto(
      aula.metodologiaAvulsaId ??
      aula.metodologiaAvulsa?.id
    ),

    href: obterHrefEventoPerfil({
      eventoId,
      aulaAoVivoId: id,
    }),
  };
}

export function unificarEventosPerfil(
  eventosRaw: Registro[],
  aulasRaw: Registro[]
): EventoPerfilItem[] {
  const eventos = eventosRaw
    .filter(evento => Boolean(evento?.id))
    .map(normalizarEvento);

  const aulas = aulasRaw
    .filter(aula => Boolean(aula?.id))
    .map(normalizarAula);

  const eventosPorId = new Map(
    eventos.map(evento => [
      evento.id,
      evento,
    ])
  );

  const eventosPorAula = new Map<
    string,
    EventoPerfilItem
  >();

  for (const evento of eventos) {
    if (evento.aulaAoVivoId) {
      eventosPorAula.set(
        evento.aulaAoVivoId,
        evento
      );
    }
  }

  const resultado = new Map<
    string,
    EventoPerfilItem
  >();

  for (const evento of eventos) {
    resultado.set(
      `evento:${evento.id}`,
      evento
    );
  }

  for (const aula of aulas) {
    const evento =
      (
        aula.eventoId
          ? eventosPorId.get(aula.eventoId)
          : undefined
      ) ??
      eventosPorAula.get(aula.id);

    const eventoId =
      evento?.id ??
      aula.eventoId ??
      null;

    const item: EventoPerfilItem = {
      ...aula,

      eventoId,

      aulaAoVivoId: aula.id,

      descricao:
        aula.descricao ??
        evento?.descricao ??
        null,

      data:
        aula.data ||
        evento?.data ||
        "",

      precoAcesso:
        evento
            ? evento.precoAcesso ??
            aula.precoAcesso
            : aula.precoAcesso,

      acessoPago:
        evento?.precoAcesso != null
            ? evento.precoAcesso > 0
            : aula.acessoPago ??
            evento?.acessoPago,

      vagas: evento
        ? evento.vagas
        : aula.vagas,

      linkInscricao: evento
        ? evento.linkInscricao
        : aula.linkInscricao,

      totalInscritos:
        aula.totalInscritos ??
        evento?.totalInscritos ??
        null,

      criadorLabel:
        aula.criadorLabel ??
        evento?.criadorLabel ??
        null,

      convidadosLabel:
        aula.convidadosLabel ??
        evento?.convidadosLabel ??
        null,

      arquivadoEm:
        aula.arquivadoEm ??
        evento?.arquivadoEm ??
        null,

      href: obterHrefEventoPerfil({
        eventoId,
        aulaAoVivoId: aula.id,
      }),
    };

    if (
      evento &&
      ["CANCELADO", "CANCELADA"].includes(
        evento.status.toUpperCase()
      )
    ) {
      item.status = "CANCELADA";
    }

    const chave = eventoId
      ? `evento:${eventoId}`
      : `aula:${aula.id}`;

    resultado.set(chave, item);
  }

  return Array.from(
    resultado.values()
  );
}

export function filtrarProximosEventosPerfil(
  eventos: EventoPerfilItem[]
): EventoPerfilItem[] {
  const agora = Date.now();

  return eventos
    .filter(evento => {
      if (evento.arquivadoEm) {
        return false;
      }

      const status = evento.status
        .trim()
        .toUpperCase();

      if (status === "AO_VIVO") {
        return true;
      }

      if (
        !["AGENDADA", "ABERTO"].includes(
          status
        )
      ) {
        return false;
      }

      const data = new Date(
        evento.data
      ).getTime();

      return (
        Number.isFinite(data) &&
        data >= agora
      );
    })
    .sort((a, b) => {
      if (
        a.status === "AO_VIVO" &&
        b.status !== "AO_VIVO"
      ) {
        return -1;
      }

      if (
        b.status === "AO_VIVO" &&
        a.status !== "AO_VIVO"
      ) {
        return 1;
      }

      return (
        new Date(a.data).getTime() -
        new Date(b.data).getTime()
      );
    });
}

export function formatarStatusEventoPerfil(
  status?: string | null
): string {
  const labels: Record<string, string> = {
    ABERTO: "Aberto",
    AGENDADA: "Agendada",
    AO_VIVO: "Ao vivo",
    ENCERRADO: "Encerrado",
    FINALIZADA: "Finalizada",
    CANCELADO: "Cancelado",
    CANCELADA: "Cancelada",
  };

  const chave = String(
    status ?? ""
  ).toUpperCase();

  return (
    labels[chave] ??
    status ??
    "Evento"
  );
}

export function formatarDataEventoPerfil(
  data?: string | null
): string {
  if (!data) {
    return "Data não informada";
  }

  const valor = new Date(data);

  if (
    !Number.isFinite(valor.getTime())
  ) {
    return "Data não informada";
  }

  return valor.toLocaleString(
    "pt-BR",
    {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }
  );
}

export function formatarPrecoEventoPerfil(
  evento: EventoPerfilItem
): string | null {
  if (
    evento.precoAcesso !== null &&
    evento.precoAcesso > 0
  ) {
    return evento.precoAcesso.toLocaleString(
      "pt-BR",
      {
        style: "currency",
        currency: "BRL",
      }
    );
  }

  if (evento.acessoPago === true) {
    return "Pago";
  }

  if (
    evento.acessoPago === false ||
    evento.precoAcesso === 0
  ) {
    return "Gratuito";
  }

  return null;
}