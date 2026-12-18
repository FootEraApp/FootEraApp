import { toast } from "@/lib/toast";
import { useEffect, useMemo, useState } from "react";
import { useLocation} from "wouter";
import {
  Pencil,
  Trash2,
  Radio,
  CalendarClock,
  Users,
  PlayCircle,
  CheckCircle2,
  XCircle,
  Star,
  Share2,
} from "lucide-react";
import {
  listMetodologiasVisiveis,
  listMinhasMetodologiasAssinadas,
  listMinhasMetodologiasCriadas,
  type LearningPermissaoCriacao,
  deleteMetodologia,
  deleteMetodologiaAvulsa,
} from "../../services/metodologias.js";
import LearningHeader from "../../components/learning/LearningHeader.js";
import LearningCard from "../../components/learning/LearningCard.js";
import { API } from "@/config.js";
import CoverImage from "../../components/shared/CoverImage.js";
import { useAuthGate } from "../../context/AuthGateContext.js";
import PublicShareModal, {
  type PapelDestinatario,
} from "../../components/share/PublicShareModal.js";
import {
  PUBLIC_PATHS,
} from "../../utils/publicRoutes.js";
import { TreinosApi } from "../../utils/treinosApi.js";

type TabKey = "explorar" | "minhas" | "criar";
type FavoritoTipo = "METODOLOGIA" | "METODOLOGIA_AVULSA" | "AULA_AO_VIVO";
type FiltroFavoritos = "TODOS" | "FAVORITOS";

type FiltroPreco =
  | "TODOS"
  | "GRATUITO"
  | "1_15"
  | "15_30"
  | "30_45"
  | "45_MAIS";

type OrdemData = "RECENTES" | "ANTIGOS";
type LearningCriadasResponse = {
  items: any[];
  permissaoCriacao?: LearningPermissaoCriacao;
};

type AulaAoVivoResumo = {
  id: string;
  titulo: string;
  descricao?: string | null;
  status: "AGENDADA" | "AO_VIVO" | "FINALIZADA" | "CANCELADA";
  dataInicio: string;
  dataFim?: string | null;
  inscricaoInicio?: string | null;
  inscricaoFim?: string | null;
  thumbUrl?: string | null;
  chatAtivo?: boolean;
  gravacaoAtiva?: boolean;
  replayDisponivel?: boolean;
  totalParticipantes?: number | null;
  totalMensagens?: number | null;

  origemTipo?: "EVENTO_AVULSO" | "LEARNING" | "AVULSA";
  origemLabel?: string;
  preco?: number | null;
  precoLabel?: string | null;
  criadorNome?: string | null;

  criadorUsuario?: {
    id: string;
    nome?: string | null;
    foto?: string | null;
    tipo?: string | null;
    nomeDeUsuario?: string | null;
  } | null;

  metodologiaId?: string | null;
  metodologiaTitulo?: string | null;

  metodologia?: {
    id: string;
    titulo: string;
    capaUrl?: string | null;
    publicoAlvo?: string | null;
  } | null;

  metodologiaAvulsa?: {
    id: string;
    titulo: string;
    capaUrl?: string | null;
    publicoAlvo?: string | null;
    precoAssinaturaMensal?: number | null;
  } | null;

  convidados?: Array<{
    id?: string;
    nome?: string | null;
    descricao?: string | null;
    usuario?: {
      id: string;
      nome?: string | null;
      foto?: string | null;
      tipo?: string | null;
      nomeDeUsuario?: string | null;
    } | null;
  }>;
};

const FALLBACK_PERMISSAO_CRIACAO: LearningPermissaoCriacao = {
  podeCriar: false,
  ehProfessorParceiro: false,
  temPlanoElegivel: false,
  planoPrincipal: null,
  motivoBloqueio:
    "Apenas professor, clube, escolinha ou admin podem criar metodologias.",
  planosPermitidos: [],
};

const FALLBACK_CRIADAS_RESPONSE: LearningCriadasResponse = {
  items: [],
  permissaoCriacao: FALLBACK_PERMISSAO_CRIACAO,
};

function getToken() {
  return localStorage.getItem("token") || sessionStorage.getItem("token") || "";
}

function favoritoKey(tipo: FavoritoTipo, id: string) {
  return `${tipo}:${id}`;
}

async function listarFavoritosLearningApi(): Promise<string[]> {
  const token = getToken();

  const res = await fetch(`${API.BASE_URL}/api/metodologias/favoritos`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(json?.message || "Erro ao carregar favoritos.");
  }

  return Array.isArray(json?.keys) ? json.keys.map(String) : [];
}

async function alternarFavoritoLearningApi(tipo: FavoritoTipo, id: string) {
  const token = getToken();

  const res = await fetch(`${API.BASE_URL}/api/metodologias/favoritos/toggle`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ tipo, id }),
  });

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(json?.message || "Erro ao favoritar.");
  }

  return json as {
    favorito: boolean;
    tipo: FavoritoTipo;
    id: string;
    key: string;
  };
}

async function listMinhasAulasAoVivo(): Promise<{ items: AulaAoVivoResumo[] }> {
  const token = getToken();

  const res = await fetch(`${API.BASE_URL}/api/aulas-ao-vivo/minhas`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(json?.message || "Erro ao carregar aulas ao vivo.");
  }

  return {
    items: Array.isArray(json?.items) ? json.items : [],
  };
}

async function listEventosAoVivoVisiveis(): Promise<{ items: AulaAoVivoResumo[] }> {
  const token = getToken();

  const res = await fetch(`${API.BASE_URL}/api/metodologias/eventos-ao-vivo/visiveis`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(json?.message || "Erro ao carregar eventos ao vivo.");
  }

  return {
    items: Array.isArray(json?.items) ? json.items : [],
  };
}

function formatarDataHoraLive(value?: string | null) {
  if (!value) return "Sem data definida";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data inválida";

  return date.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getDiaBR(value?: string | null) {
  if (!value) return "";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function isEventoGratuito(aula: AulaAoVivoResumo) {
  const preco = Number(aula?.preco ?? 0);
  const precoLabel = normalizarTexto(aula?.precoLabel || "");

  return (
    preco <= 0 ||
    precoLabel.includes("gratis") ||
    precoLabel.includes("gratuito") ||
    precoLabel.includes("sem custo")
  );
}

function getLiveStatusInfo(status?: string) {
  const s = String(status || "").toUpperCase();

  if (s === "AO_VIVO") {
    return {
      label: "Ao vivo agora",
      className: "bg-red-50 text-red-700 border-red-200",
      icon: <Radio className="w-4 h-4" />,
      buttonLabel: "Voltar para live",
    };
  }

  if (s === "FINALIZADA") {
    return {
      label: "Finalizada",
      className: "bg-slate-100 text-slate-700 border-slate-200",
      icon: <CheckCircle2 className="w-4 h-4" />,
      buttonLabel: "Ver detalhes",
    };
  }

  if (s === "CANCELADA") {
    return {
      label: "Cancelada",
      className: "bg-red-50 text-red-700 border-red-200",
      icon: <XCircle className="w-4 h-4" />,
      buttonLabel: "Ver detalhes",
    };
  }

  return {
    label: "Agendada",
    className: "bg-amber-50 text-amber-700 border-amber-200",
    icon: <CalendarClock className="w-4 h-4" />,
    buttonLabel: "Preparar transmissão",
  };
}

function normalizarTexto(value: any) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function papeisDestinoPorPublicoAlvo(
  publicoAlvo?: unknown
): PapelDestinatario[] | undefined {
  const alvo =
    String(
      publicoAlvo || ""
    )
      .trim()
      .toUpperCase();

  if (
    alvo === "ATLETAS"
  ) {
    return [
      "Atleta",
    ];
  }

  if (
    alvo ===
    "PROFISSIONAIS"
  ) {
    return [
      "Professor",
    ];
  }

  if (
    alvo === "AMBOS"
  ) {
    return [
      "Atleta",
      "Professor",
    ];
  }

  return undefined;
}

function getEventoPublicoUrl(aula: AulaAoVivoResumo) {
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

  const deveUsarSalaCopa =
    texto.includes("sala copa") ||
    texto.includes("copa") ||
    texto.includes("copa do mundo") ||
    texto.includes("mundial");

  if (!deveUsarSalaCopa) {
    return `/learning/evento/${aula.id}`;
  }

  const origem = aula?.metodologiaAvulsa?.id ? "avulsa" : "learning";
  const metodologiaId =
    aula?.metodologiaAvulsa?.id ||
    aula?.metodologia?.id ||
    "";

  return `/learning/evento/sala-copa?aulaId=${aula.id}&origem=${origem}&metodologiaId=${metodologiaId}`;
}

function TabButton({
  active,
  children,
}: {
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`h-11 px-4 rounded-xl text-sm font-semibold flex items-center justify-center ${
        active
          ? "bg-[#216c43] text-white"
          : "bg-white border border-slate-200 text-slate-700"
      }`}
    >
      {children}
    </div>
  );
}

function EventoAoVivoExploreCard({
  aula,
  onVerEvento,
  onVerMetodologia,
  onShare,
  favorito,
  onToggleFavorito,
}: {
  aula: AulaAoVivoResumo;
  onVerEvento: () => void;
  onVerMetodologia?: () => void;
  favorito?: boolean;
  onToggleFavorito?: () => void;
  onShare: () => void;
}) {
  const statusInfo = getLiveStatusInfo(aula.status);
  const origemTipo = String(aula.origemTipo || "").toUpperCase();

  const origemBadge =
    origemTipo === "EVENTO_AVULSO"
      ? {
          label: "Evento avulso",
          className: "bg-emerald-50 text-emerald-700 border-emerald-200",
        }
      : origemTipo === "AVULSA"
        ? {
            label: "Premium / Avulsa",
            className: "bg-purple-50 text-purple-700 border-purple-200",
          }
        : {
            label: "Metodologia",
            className: "bg-blue-50 text-blue-700 border-blue-200",
          };

  const imagem =
    aula.thumbUrl ||
    aula.metodologiaAvulsa?.capaUrl ||
    aula.metodologia?.capaUrl ||
    "/assets/usuarios/footera-logo-fundo-verde.png";

  const nomeMetodologia =
    aula.metodologiaAvulsa?.titulo ||
    aula.metodologia?.titulo ||
    aula.metodologiaTitulo ||
    "";

  const gratuito = isEventoGratuito(aula);

  const precoTexto =
    gratuito
      ? "Gratuito"
      : aula.precoLabel ||
        (origemTipo === "LEARNING"
          ? "Disponível via plano Learning"
          : "Preço não definido");

  return (
    <div className="rounded-2xl border bg-white p-3 sm:p-4 shadow-sm">
      <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-3">
        <div className="h-36 md:h-full min-h-[140px] overflow-hidden rounded-xl bg-emerald-950">
          <CoverImage
            src={imagem}
            alt={aula.titulo}
            pasta="metodologias"
            className="h-full w-full"
          />
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
           <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-bold ${statusInfo.className}`}
            >
              {statusInfo.icon}
              {statusInfo.label}
            </span>

            <span
              className={`inline-flex rounded-full border px-2 py-1 text-[11px] font-bold ${origemBadge.className}`}
            >
              {origemBadge.label}
            </span>
           </div>

            {onToggleFavorito ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleFavorito();
                }}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border ${
                  favorito
                    ? "border-amber-300 bg-amber-50 text-amber-600"
                    : "border-slate-300 bg-white text-slate-500"
                }`}
                title={favorito ? "Remover dos favoritos" : "Adicionar aos favoritos"}
              >
                <Star className="w-4 h-4" fill={favorito ? "currentColor" : "none"} />
              </button>
            ) : null}
          </div>

          <h3 className="text-xl font-extrabold text-[#092f24] leading-tight">
            {aula.titulo}
          </h3>

          {aula.descricao ? (
            <p className="mt-1 text-sm text-slate-600 line-clamp-2">
              {aula.descricao}
            </p>
          ) : null}

          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-slate-700">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-emerald-700" />
              <span>{formatarDataHoraLive(aula.dataInicio)}</span>
            </div>

            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-700" />
              <span>
                Criador:{" "}
                <b>{aula.criadorNome || aula.criadorUsuario?.nome || "Creator FootEra"}</b>
              </span>
            </div>
          </div>

          <div className="mt-3 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-sm text-emerald-950">
            <div>
              <b>Acesso:</b> {precoTexto}
            </div>

            {nomeMetodologia ? (
              <div className="mt-1">
                <b>
                  {origemTipo === "AVULSA"
                    ? "Metodologia avulsa:"
                    : origemTipo === "LEARNING"
                      ? "Metodologia Learning:"
                      : "Conteúdo:"}
                </b>{" "}
                {nomeMetodologia}
              </div>
            ) : null}

            {origemTipo === "LEARNING" ? (
              <div className="mt-1 text-xs text-emerald-800">
                Para liberar, assine o plano Learning e escolha essa metodologia.
              </div>
            ) : null}

            {origemTipo === "AVULSA" ? (
              <div className="mt-1 text-xs text-emerald-800">
                Para liberar, compre essa metodologia avulsa.
              </div>
            ) : null}
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onVerEvento}
              className="rounded-xl bg-[#216c43] px-4 py-3 text-sm font-black text-white hover:bg-[#185333]"
            >
              Ver página do evento
            </button>

            {onVerMetodologia ? (
              <button
                type="button"
                onClick={onVerMetodologia}
                className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-black text-slate-800 hover:bg-slate-50"
              >
                Ver metodologia
              </button>
            ) : null}

            <button
              type="button"
              onClick={
                onShare
              }
              className="
                inline-flex
                items-center
                justify-center
                gap-2
                rounded-xl
                border
                border-green-200
                bg-green-50
                px-4
                py-3
                text-sm
                font-black
                text-green-800
                hover:bg-green-100
              "
            >
              <Share2 className="h-4 w-4" />
              Compartilhar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function correspondeFaixaPreco(
  preco: number | null | undefined,
  filtro: FiltroPreco
): boolean {
  if (filtro === "TODOS") return true;

  if (
    preco == null ||
    !Number.isFinite(preco) ||
    preco < 0
  ) {
    return false;
  }

  switch (filtro) {
    case "GRATUITO":
      return preco === 0;

    case "1_15":
      return preco > 0 && preco <= 15;

    case "15_30":
      return preco > 15 && preco <= 30;

    case "30_45":
      return preco > 30 && preco <= 45;

    case "45_MAIS":
      return preco > 45;

    default:
      return true;
  }
}

function ordenarPorData<T>(
  items: T[],
  ordem: OrdemData,
  obterData: (item: T) => string | null | undefined
): T[] {
  return [...items].sort((a, b) => {
    const dataA = Date.parse(obterData(a) ?? "");
    const dataB = Date.parse(obterData(b) ?? "");

    const aValida = Number.isFinite(dataA);
    const bValida = Number.isFinite(dataB);

    if (!aValida && !bValida) return 0;
    if (!aValida) return 1;
    if (!bValida) return -1;

    return ordem === "RECENTES"
      ? dataB - dataA
      : dataA - dataB;
  });
}

type ReplayEmAndamento = {
  aulaAoVivoId: string;
  posicaoSegundos: number;
  duracaoSegundos: number | null;
  atualizadoEm: string;
  titulo: string;
};

export default function LearningPage() {
  const [tab, setTab] = useState<TabKey>("explorar");
  const [loading, setLoading] = useState(true);
  const [explorar, setExplorar] = useState<any[]>([]);
  const [assinadas, setAssinadas] = useState<any[]>([]);
  type ExecucaoEmAndamento = {
    id: string;
    titulo: string;
    treinoProgramadoId: string;
    metodologiaOrigemId: string | null;
    metodologiaEstruturaId: string | null;
    metodologiaItemId: string | null;
    metodologiaOrigemTipo: string | null;
    execucaoStatus: string;
    tempoAtivoMs: number;
    pausado: boolean;
  };

  const [execucoesEmAndamento, setExecucoesEmAndamento] = useState<ExecucaoEmAndamento[]>([]);
  const [
    replaysEmAndamento,
    setReplaysEmAndamento,
  ] = useState<ReplayEmAndamento[]>([]);
  const [criadas, setCriadas] = useState<any[]>([]);
  const [livesCriadas, setLivesCriadas] = useState<AulaAoVivoResumo[]>([]);
  const [eventosAoVivo, setEventosAoVivo] = useState<AulaAoVivoResumo[]>([]);
  const livesAtivas = eventosAoVivo.filter(
    (aula) => aula.status === "AO_VIVO"
  );
  const [buscaEvento, setBuscaEvento] = useState("");
  const [filtroOrigemEvento, setFiltroOrigemEvento] = useState<
    "TODOS" | "EVENTO_AVULSO" | "LEARNING" | "AVULSA" | "GRATUITO"
  >("TODOS");
  const [filtroStatusEvento, setFiltroStatusEvento] = useState<
    "TODOS" | "AGENDADA" | "AO_VIVO" | "FINALIZADA"
  >("TODOS");

  const [filtroPublico, setFiltroPublico] = useState<
    "TODOS" | "AMBOS" | "PROFISSIONAIS" | "ATLETAS"
  >("TODOS");

  const [filtroEstrutura, setFiltroEstrutura] = useState<
    "TODOS" | "TRILHA" | "MODULO"
  >("TODOS");

  const [filtroCertificado, setFiltroCertificado] = useState<
    "TODOS" | "COM" | "SEM"
  >("TODOS");

  const [filtroBadge, setFiltroBadge] = useState<
    "TODOS" | "COM" | "SEM"
  >("TODOS");

  const [filtroMaterial, setFiltroMaterial] = useState<
    "TODOS" | "VIDEO" | "TREINO" | "MATERIAL"
  >("TODOS");

  const [filtroOrigem, setFiltroOrigem] = useState<
    "TODOS" | "LEARNING" | "AVULSA"
  >("TODOS");

  const [filtroPreco, setFiltroPreco] =
    useState<FiltroPreco>("TODOS");

  const [ordemMetodologias, setOrdemMetodologias] =
    useState<OrdemData>("RECENTES");

  const [filtroPrecoEvento, setFiltroPrecoEvento] =
    useState<FiltroPreco>("TODOS");

  const [ordemEventos, setOrdemEventos] =
    useState<OrdemData>("RECENTES");

  const [favoritos, setFavoritos] = useState<string[]>([]);
  const [filtroFavoritosMetodologias, setFiltroFavoritosMetodologias] = useState<FiltroFavoritos>("TODOS");
  const [filtroFavoritosEventos, setFiltroFavoritosEventos] = useState<FiltroFavoritos>("TODOS");
  const [busca, setBusca] = useState("");
  const [, navigate] = useLocation();
  const [
    shareAlvo,
    setShareAlvo,
  ] = useState<{
    titulo: string;
    path: string;
    destinatarioPapeis?:
      PapelDestinatario[];
  } | null>(null);
  const {
    requireAuth,
  } = useAuthGate();
  const [permissaoCriacao, setPermissaoCriacao] = useState<{
    podeCriar: boolean;
    ehProfessorParceiro?: boolean;
    temPlanoElegivel?: boolean;
    planoPrincipal?: string | null;
    motivoBloqueio?: string | null;
    planosPermitidos?: string[];
  }>({
    podeCriar: false,
    ehProfessorParceiro: false,
    temPlanoElegivel: false,
    planoPrincipal: null,
    motivoBloqueio: null,
    planosPermitidos: [],
  });

  useEffect(() => {
    const token = getToken();

    if (!token) {
      setReplaysEmAndamento([]);
      return;
    }

    let ativo = true;

    async function carregarReplays() {
      try {
        const resposta = await fetch(
          `${API.BASE_URL}/api/learning/eventos/replays/em-andamento`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        if (!resposta.ok) {
          throw new Error(
            "Falha ao carregar replays."
          );
        }

        const json = await resposta.json();

        if (!ativo) return;

        setReplaysEmAndamento(
          Array.isArray(json?.items)
            ? json.items
            : []
        );
      } catch (error) {
        console.error(
          "[LEARNING] Erro ao carregar replays:",
          error
        );
      }
    }

    void carregarReplays();

    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    let cancelado = false;

    async function carregarExecucoes() {
      try {
        const resposta =
          await TreinosApi.listarExecucoesEmAndamento();

        if (cancelado) return;

        const lista = Array.isArray(resposta.data)
          ? resposta.data
          : resposta.data?.items ?? [];

        setExecucoesEmAndamento(lista);
      } catch (error) {
        console.error(
          "Erro ao carregar execuções em andamento:",
          error
        );
      }
    }

    void carregarExecucoes();

    return () => {
      cancelado = true;
    };
  }, []);

  const tipoUsuario =
    (localStorage.getItem("tipoUsuario") ||
        sessionStorage.getItem("tipoUsuario") ||
        "")
        .toLowerCase()
        .trim();

  const isAtleta = tipoUsuario === "atleta";
  const podeCriarMetodologia = !isAtleta && !!permissaoCriacao?.podeCriar;

  function botaoCompartilharMetodologia(
    item: any,
    avulsa = false
  ) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();

          const pathBase =
            PUBLIC_PATHS.metodologia(
              item.id
            );

          setShareAlvo({
            titulo:
              item.titulo ||
              "Metodologia FootEra",

            path:
              avulsa
                ? `${pathBase}?origem=avulsa`
                : pathBase,

            destinatarioPapeis:
              papeisDestinoPorPublicoAlvo(
                item.publicoAlvo ||
                  "AMBOS"
              ),
          });
        }}
        className="
          inline-flex
          h-10
          w-10
          items-center
          justify-center
          rounded-xl
          border
          border-green-200
          bg-white
          text-green-800
          hover:bg-green-50
        "
        title="Compartilhar metodologia"
      >
        <Share2 className="h-4 w-4" />
      </button>
    );
  }

  async function handleDeleteMetodologia(
    id: string,
    titulo?: string,
    origemRegistro?: "LEARNING" | "AVULSA"
  ) {
    const ok = window.confirm(
      `Tem certeza que deseja apagar a metodologia "${titulo || "sem título"}"?`
    );
    if (!ok) return;

    try {
      if (origemRegistro === "AVULSA") {
        await deleteMetodologiaAvulsa(id);
      } else {
        await deleteMetodologia(id);
      }

      setCriadas((prev) => prev.filter((item) => String(item.id) !== String(id)));
    } catch (e: any) {
      toast.error(e?.message || "Falha ao apagar metodologia.");
    }
  }

  const token = getToken();
  const isAuthenticated = Boolean(token);

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        setLoading(true);

        if (!isAuthenticated) {
          const [visiveisRes, eventosRes] =
            await Promise.allSettled([
              listMetodologiasVisiveis(),
              listEventosAoVivoVisiveis(),
            ]);

          if (!mounted) return;

          setExplorar(
            visiveisRes.status === "fulfilled"
              ? visiveisRes.value?.items || []
              : []
          );

          setEventosAoVivo(
            eventosRes.status === "fulfilled"
              ? eventosRes.value?.items || []
              : []
          );

          setAssinadas([]);
          setCriadas([]);
          setLivesCriadas([]);
          setFavoritos([]);
          setPermissaoCriacao(
            FALLBACK_PERMISSAO_CRIACAO
          );

          return;
        }

        const promises = [
          listMetodologiasVisiveis(),

          listMinhasMetodologiasAssinadas(),

          isAtleta
            ? Promise.resolve(
                FALLBACK_CRIADAS_RESPONSE
              )
            : listMinhasMetodologiasCriadas(),

          isAtleta
            ? Promise.resolve({
                items: [] as AulaAoVivoResumo[],
              })
            : listMinhasAulasAoVivo(),

          listEventosAoVivoVisiveis(),

          listarFavoritosLearningApi(),
        ] as const;

        const [
          visiveisRes,
          assinadasRes,
          criadasRes,
          livesRes,
          eventosRes,
          favoritosRes,
        ] = await Promise.allSettled(
          promises
        );

        if (!mounted) return;

        setExplorar(
          visiveisRes.status === "fulfilled"
            ? visiveisRes.value?.items || []
            : []
        );

        setAssinadas(
          assinadasRes.status === "fulfilled"
            ? assinadasRes.value?.items || []
            : []
        );

        setCriadas(
          criadasRes.status === "fulfilled"
            ? criadasRes.value?.items || []
            : []
        );

        setLivesCriadas(
          livesRes.status === "fulfilled"
            ? livesRes.value?.items || []
            : []
        );

        setEventosAoVivo(
          eventosRes.status === "fulfilled"
            ? eventosRes.value?.items || []
            : []
        );

        setFavoritos(
          favoritosRes.status === "fulfilled"
            ? favoritosRes.value
            : []
        );

        if (!isAtleta) {
          setPermissaoCriacao(
            criadasRes.status === "fulfilled"
              ? criadasRes.value
                  ?.permissaoCriacao ||
                  FALLBACK_PERMISSAO_CRIACAO
              : {
                  ...FALLBACK_PERMISSAO_CRIACAO,

                  motivoBloqueio:
                    "Não foi possível validar sua permissão de criação agora. Tente novamente.",
                }
          );
        } else {
          setPermissaoCriacao(
            FALLBACK_PERMISSAO_CRIACAO
          );
        }
      } catch (e) {
        console.error(
          "Erro ao carregar Learning:",
          e
        );
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, [isAuthenticated, isAtleta]);

  function isFavorito(tipo: FavoritoTipo, id?: string | null) {
    if (!id) return false;
    return favoritos.includes(favoritoKey(tipo, String(id)));
  }

  async function toggleFavorito(
    tipo: FavoritoTipo,
    id?: string | null
  ) {
    if (!id) return;

    if (
      !requireAuth({
        title:
          "Entre para continuar",

        message:
          "Crie sua conta ou entre para adicionar este conteúdo aos favoritos.",

        returnTo:
          `${window.location.pathname}` +
          `${window.location.search}`,
      })
    ) {
      return;
    }

    const alvoId = String(id);
    const key = favoritoKey(tipo, alvoId);
    const estavaFavorito = favoritos.includes(key);

    setFavoritos((prev) =>
      estavaFavorito
        ? prev.filter((item) => item !== key)
        : [...prev, key]
    );

    try {
      const result = await alternarFavoritoLearningApi(tipo, alvoId);

      setFavoritos((prev) => {
        const semAtual = prev.filter((item) => item !== result.key);
        return result.favorito ? [...semAtual, result.key] : semAtual;
      });
    } catch (e: any) {
      setFavoritos((prev) =>
        estavaFavorito
          ? Array.from(new Set([...prev, key]))
          : prev.filter((item) => item !== key)
      );

      toast.error(e?.message || "Erro ao atualizar favorito.");
    }
  }

  const minhasCount = useMemo(
    () => (isAtleta ? assinadas.length : assinadas.length + criadas.length),
    [isAtleta, assinadas, criadas]
  );

  const criadasLearning = useMemo(
    () => criadas.filter((item) => item?.origemRegistro === "LEARNING"),
    [criadas]
  );

  const criadasAvulsas = useMemo(
    () => criadas.filter((item) => item?.origemRegistro === "AVULSA"),
    [criadas]
  );

  const assinadasLearning = useMemo(
    () => assinadas.filter((item) => item?.origemRegistro === "LEARNING"),
    [assinadas]
  );

  const assinadasAvulsas = useMemo(
    () => assinadas.filter((item) => item?.origemRegistro === "AVULSA"),
    [assinadas]
  );

  // ETAPA 22 — Metodologias em andamento
  const metodologiasEmAndamento = useMemo(() => {
    return assinadas
      .filter((item) => {
        const total = Number(item.totalItens ?? 0);
        const concluidos = Number(item.totalConcluidos ?? 0);

        const status = String(
          item.status ?? ""
        ).toUpperCase();

        return (
          total > 0 &&
          concluidos > 0 &&
          concluidos < total &&
          status !== "CONCLUIDA" &&
          !item.concluiuEm
        );
      })
      .sort((a, b) => {
        const dataA = Date.parse(
          a.ultimoAcessoEm ?? a.iniciouEm ?? ""
        );

        const dataB = Date.parse(
          b.ultimoAcessoEm ?? b.iniciouEm ?? ""
        );

        return (
          (Number.isFinite(dataB) ? dataB : 0) -
          (Number.isFinite(dataA) ? dataA : 0)
        );
      })
      .slice(0, 3);
  }, [assinadas]);

  const assinadasLearningFiltradas = useMemo(
    () =>
      filtroFavoritosMetodologias === "FAVORITOS"
        ? assinadasLearning.filter((item) => isFavorito("METODOLOGIA", item.id))
        : assinadasLearning,
    [assinadasLearning, filtroFavoritosMetodologias, favoritos]
  );

  const assinadasAvulsasFiltradas = useMemo(
    () =>
      filtroFavoritosMetodologias === "FAVORITOS"
        ? assinadasAvulsas.filter((item) =>
            isFavorito("METODOLOGIA_AVULSA", item.id)
          )
        : assinadasAvulsas,
    [assinadasAvulsas, filtroFavoritosMetodologias, favoritos]
  );

  const criadasLearningFiltradas = useMemo(
    () =>
      filtroFavoritosMetodologias === "FAVORITOS"
        ? criadasLearning.filter((item) => isFavorito("METODOLOGIA", item.id))
        : criadasLearning,
    [criadasLearning, filtroFavoritosMetodologias, favoritos]
  );

  const criadasAvulsasFiltradas = useMemo(
    () =>
      filtroFavoritosMetodologias === "FAVORITOS"
        ? criadasAvulsas.filter((item) =>
            isFavorito("METODOLOGIA_AVULSA", item.id)
          )
        : criadasAvulsas,
    [criadasAvulsas, filtroFavoritosMetodologias, favoritos]
  );

  const livesCriadasFiltradas = useMemo(
    () =>
      filtroFavoritosEventos === "FAVORITOS"
        ? livesCriadas.filter((aula) => isFavorito("AULA_AO_VIVO", aula.id))
        : livesCriadas,
    [livesCriadas, filtroFavoritosEventos, favoritos]
  );

  const explorarFiltrado = useMemo(() => {
    let items = [...explorar];

    if (filtroFavoritosMetodologias === "FAVORITOS") {
      items = items.filter((item) => {
        const origem = String(item?.origemRegistro || "").toUpperCase();
        const tipoFavorito =
          origem === "AVULSA" ? "METODOLOGIA_AVULSA" : "METODOLOGIA";

        return isFavorito(tipoFavorito, String(item?.id || ""));
      });
    }

    if (filtroOrigem !== "TODOS") {
      items = items.filter(
        (item) => String(item?.origemRegistro || "").toUpperCase() === filtroOrigem
      );
    }

    if (filtroPublico !== "TODOS") {
        items = items.filter((item) => String(item?.publicoAlvo || "").toUpperCase() === filtroPublico);
    }

    if (filtroEstrutura !== "TODOS") {
        items = items.filter((item) => String(item?.estruturaTipo || "").toUpperCase() === filtroEstrutura);
    }

    if (filtroCertificado === "COM") {
        items = items.filter((item) => !!item?.geraCertificado);
    }

    if (filtroCertificado === "SEM") {
        items = items.filter((item) => !item?.geraCertificado);
    }

    if (filtroBadge === "COM") {
        items = items.filter((item) => !!item?.geraBadge);
    }

    if (filtroBadge === "SEM") {
        items = items.filter((item) => !item?.geraBadge);
    }

    if (filtroMaterial === "VIDEO") {
        items = items.filter((item) => Number(item?.videoCount || 0) > 0);
    }

    if (filtroMaterial === "TREINO") {
        items = items.filter((item) => Number(item?.treinoCount || 0) > 0);
    }

    if (filtroMaterial === "MATERIAL") {
        items = items.filter((item) => Number(item?.materialCount || 0) > 0);
    }

    if (busca.trim()) {
        const q = busca.trim().toLowerCase();
        items = items.filter((item) => {
        const titulo = String(item?.titulo || "").toLowerCase();
        const descricao = String(item?.descricao || "").toLowerCase();
        const area = String(item?.area || "").toLowerCase();
        return titulo.includes(q) || descricao.includes(q) || area.includes(q);
        });
    }

    if (filtroPreco !== "TODOS") {
      items = items.filter((item) => {
        const origem = String(
          item?.origemRegistro ?? ""
        ).toUpperCase();

        // Metodologias Learning não possuem necessariamente
        // um preço individual comparável ao de uma avulsa.
        if (origem !== "AVULSA") {
          return false;
        }

        const valor = item?.precoAssinaturaMensal;

        if (valor == null || valor === "") {
          return false;
        }

        return correspondeFaixaPreco(
          Number(valor),
          filtroPreco
        );
      });
    }

    items = ordenarPorData(
      items,
      ordemMetodologias,
      (item) =>
        item?.createdAt ??
        item?.criadoEm ??
        item?.dataCriacao ??
        null
    );

    return items;
    }, [
    explorar,
    filtroPublico,
    filtroEstrutura,
    filtroCertificado,
    filtroBadge,
    filtroMaterial,
    filtroOrigem,
    busca,
    filtroFavoritosMetodologias,
    favoritos,
    filtroPreco,
    ordemMetodologias,
  ]);

  const explorarLearning = useMemo(
    () => explorarFiltrado.filter((item) => item?.origemRegistro === "LEARNING"),
    [explorarFiltrado]
  );

  const explorarAvulsas = useMemo(
    () => explorarFiltrado.filter((item) => item?.origemRegistro === "AVULSA"),
    [explorarFiltrado]
  );

  const eventosAoVivoFiltrados = useMemo(() => {
    const hojeBR = getDiaBR(new Date().toISOString());

    let items = [...eventosAoVivo];
  
    if (filtroFavoritosEventos === "FAVORITOS") {
      items = items.filter((item) =>
        isFavorito("AULA_AO_VIVO", String(item?.id || ""))
      );
    }

    if (filtroStatusEvento === "FINALIZADA") {
      items = items.filter((item) => {
        const status = String(item?.status || "").toUpperCase();

        return (
          status === "FINALIZADA" &&
          !!item?.replayDisponivel
        );
      });
    } else {
      items = items.filter((item) => {
        const diaEventoBR = getDiaBR(item?.dataInicio);
        return !!diaEventoBR && diaEventoBR >= hojeBR;
      });
    }

    if (filtroOrigemEvento === "GRATUITO") {
      items = items.filter((item) => isEventoGratuito(item));
    } else if (filtroOrigemEvento !== "TODOS") {
      items = items.filter(
        (item) =>
          String(item?.origemTipo || "").toUpperCase() === filtroOrigemEvento
      );
    }

    if (filtroStatusEvento !== "TODOS" && filtroStatusEvento !== "FINALIZADA") {
      items = items.filter(
        (item) => String(item?.status || "").toUpperCase() === filtroStatusEvento
      );
    }

    if (buscaEvento.trim()) {
      const q = normalizarTexto(buscaEvento.trim());

      items = items.filter((item) => {
        const texto = normalizarTexto(
          [
            item.titulo,
            item.descricao,
            item.criadorNome,
            item.criadorUsuario?.nome,
            item.metodologia?.titulo,
            item.metodologiaAvulsa?.titulo,
            item.metodologiaTitulo,
          ]
            .filter(Boolean)
            .join(" ")
        );

        return texto.includes(q);
      });
    }
    if (filtroPrecoEvento !== "TODOS") {
      items = items.filter((item) => {
        const valor =
          item.preco ??
          item.metodologiaAvulsa?.precoAssinaturaMensal;

        if (valor != null && Number.isFinite(Number(valor))) {
          return correspondeFaixaPreco(
            Number(valor),
            filtroPrecoEvento
          );
        }

        return (
          filtroPrecoEvento === "GRATUITO" &&
          isEventoGratuito(item)
        );
      });
    }

    return ordenarPorData(
      items,
      ordemEventos,
      (item) => item.dataInicio
    );
  }, [eventosAoVivo, buscaEvento, filtroOrigemEvento, filtroStatusEvento, filtroFavoritosEventos, favoritos, filtroPrecoEvento, ordemEventos,]);

  function getMetodologiaEventoHref(aula: AulaAoVivoResumo) {
    if (aula.metodologiaAvulsa?.id) {
      return `/learning/${aula.metodologiaAvulsa.id}?origem=avulsa`;
    }

    if (aula.metodologia?.id) {
      return `/learning/${aula.metodologia.id}`;
    }

    return "";
  }

  const totalLearningFiltrado = explorarLearning.length;
  const totalAvulsasFiltrado = explorarAvulsas.length;
  const totalEventosFiltrado = eventosAoVivoFiltrados.length;

  function pluralMetodologia(qtd: number) {
    return qtd === 1 ? "metodologia" : "metodologias";
  }

  function pluralEvento(qtd: number) {
    return qtd === 1 ? "evento" : "eventos";
  }

  return (
    <div className="min-h-screen bg-[#f7f7f4] pb-20">
      <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-3">
        <LearningHeader
            title="Learning"
            subtitle={
                isAtleta
                ? "Explore e acompanhe metodologias disponíveis para assinatura."
                : "Explore, acompanhe e crie metodologias com trilhas ou módulos."
            }
            backHref="/treinos"
        />

        <div
          className={`grid ${
            !isAuthenticated
              ? "grid-cols-1"
              : isAtleta
                ? "grid-cols-2"
                : "grid-cols-3"
          } gap-3 mb-5`}
        >
          <button
            type="button"
            onClick={() =>
              setTab("explorar")
            }
          >
            <TabButton
              active={
                tab === "explorar"
              }
            >
              Explorar
            </TabButton>
          </button>

          {isAuthenticated && (
            <button
              type="button"
              onClick={() =>
                setTab("minhas")
              }
            >
              <TabButton
                active={
                  tab === "minhas"
                }
              >
                Minhas
              </TabButton>
            </button>
          )}

          {isAuthenticated &&
            !isAtleta && (
              <button
                type="button"
                onClick={() => {
                  if (
                    podeCriarMetodologia
                  ) {
                    navigate(
                      "/learning/create"
                    );
                  } else {
                    setTab("criar");
                  }
                }}
              >
                <TabButton
                  active={
                    tab === "criar"
                  }
                >
                  Criar
                </TabButton>
              </button>
            )}
        </div>

        {loading ? (
          <div className="rounded-2xl border bg-white p-6 text-slate-600">
            Carregando Learning...
          </div>
        ) : null}

        {!loading && tab === "explorar" ? (
          <div className="space-y-3">
            <div className="rounded-2xl border bg-white p-3 sm:p-4 shadow-sm space-y-3">
              <div>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-[#193b2e]">
                      Metodologias
                    </h2>
                    <p className="text-sm text-slate-500">
                      Filtre cursos, trilhas e metodologias avulsas disponíveis.
                    </p>
                  </div>

                  <div className="hidden sm:flex items-center gap-2">
                    <span className="rounded-full border bg-white px-3 py-1 text-xs font-bold text-slate-600">
                      {totalLearningFiltrado} Learning
                    </span>

                    <span className="rounded-full border bg-white px-3 py-1 text-xs font-bold text-slate-600">
                      {totalAvulsasFiltrado} Avulsas
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar metodologia por nome, descrição ou área"
                    className="col-span-3 min-w-0 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none"
                  />

                  <select
                    value={filtroPublico}
                    onChange={(e) =>
                      setFiltroPublico(
                        e.target.value as "TODOS" | "AMBOS" | "PROFISSIONAIS" | "ATLETAS"
                      )
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Públicos</option>
                    <option value="AMBOS">Ambos</option>
                    <option value="PROFISSIONAIS">Profissionais</option>
                    <option value="ATLETAS">Atletas</option>
                  </select>

                  <select
                    value={filtroEstrutura}
                    onChange={(e) =>
                      setFiltroEstrutura(e.target.value as "TODOS" | "TRILHA" | "MODULO")
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Formatos</option>
                    <option value="TRILHA">Com trilhas</option>
                    <option value="MODULO">Com módulos</option>
                  </select>

                  <select
                    value={filtroCertificado}
                    onChange={(e) =>
                      setFiltroCertificado(e.target.value as "TODOS" | "COM" | "SEM")
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Certificados</option>
                    <option value="COM">Com certificado</option>
                    <option value="SEM">Sem certificado</option>
                  </select>

                  <select
                    value={filtroBadge}
                    onChange={(e) =>
                      setFiltroBadge(e.target.value as "TODOS" | "COM" | "SEM")
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Badges</option>
                    <option value="COM">Com badge</option>
                    <option value="SEM">Sem badge</option>
                  </select>

                  <select
                    value={filtroMaterial}
                    onChange={(e) =>
                      setFiltroMaterial(
                        e.target.value as "TODOS" | "VIDEO" | "TREINO" | "MATERIAL"
                      )
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Materiais</option>
                    <option value="VIDEO">Com vídeos/aulas</option>
                    <option value="TREINO">Com treinos</option>
                    <option value="MATERIAL">Com materiais</option>
                  </select>

                  <select
                    value={filtroOrigem}
                    onChange={(e) =>
                      setFiltroOrigem(e.target.value as "TODOS" | "LEARNING" | "AVULSA")
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Origem</option>
                    <option value="LEARNING">Só Learning</option>
                    <option value="AVULSA">Só Avulsas</option>
                  </select>

                  <select
                    value={filtroPreco}
                    onChange={(e) =>
                      setFiltroPreco(e.target.value as FiltroPreco)
                    }
                    aria-label="Filtrar metodologias por preço"
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Todos os preços</option>
                    <option value="GRATUITO">Gratuitas</option>
                    <option value="1_15">Até R$ 15</option>
                    <option value="15_30">R$ 15 a R$ 30</option>
                    <option value="30_45">R$ 30 a R$ 45</option>
                    <option value="45_MAIS">Acima de R$ 45</option>
                  </select>

                  <select
                    value={ordemMetodologias}
                    onChange={(e) =>
                      setOrdemMetodologias(e.target.value as OrdemData)
                    }
                    aria-label="Ordenar metodologias"
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs sm:text-sm"
                  >
                    <option value="RECENTES">Mais recentes</option>
                    <option value="ANTIGOS">Mais antigas</option>
                  </select>

                  <div className="col-span-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setFiltroFavoritosMetodologias("TODOS")}
                      className={`rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-bold ${
                        filtroFavoritosMetodologias === "TODOS"
                          ? "bg-[#216c43] text-white border-[#216c43]"
                          : "bg-white text-slate-700 border-slate-300"
                      }`}
                    >
                      Todas
                    </button>

                    <button
                      type="button"
                      onClick={() => setFiltroFavoritosMetodologias("FAVORITOS")}
                     className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-bold ${
                        filtroFavoritosMetodologias === "FAVORITOS"
                          ? "bg-amber-50 text-amber-700 border-amber-300"
                          : "bg-white text-slate-700 border-slate-300"
                      }`}
                    >
                      <Star className="w-4 h-4" fill="currentColor" />
                      Favoritas
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex sm:hidden flex-wrap items-center gap-2">
                  <span className="rounded-full border bg-white px-3 py-1 text-xs font-bold text-slate-600">
                    {totalLearningFiltrado} Learning
                  </span>

                  <span className="rounded-full border bg-white px-3 py-1 text-xs font-bold text-slate-600">
                    {totalAvulsasFiltrado} Avulsas
                  </span>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-3">                      
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-base font-extrabold text-[#193b2e]">
                      Eventos
                    </h2>

                    <p className="text-sm text-slate-500">
                      Filtre aulas ao vivo únicas, eventos de metodologia e eventos premium.
                    </p>
                  </div>

                  <span className="inline-flex shrink-0 whitespace-nowrap items-center justify-center rounded-full border bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600">
                    {totalEventosFiltrado} {pluralEvento(totalEventosFiltrado)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={buscaEvento}
                    onChange={(e) => setBuscaEvento(e.target.value)}
                    placeholder="Buscar evento, criador ou metodologia"
                    className="col-span-2 min-w-0 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none"
                  />

                  <select
                    value={filtroOrigemEvento}
                    onChange={(e) =>
                      setFiltroOrigemEvento(
                        e.target.value as
                          | "TODOS"
                          | "EVENTO_AVULSO"
                          | "LEARNING"
                          | "AVULSA"
                          | "GRATUITO"
                      )
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Tipo de Evento</option>
                    <option value="GRATUITO">Eventos gratuitos</option>
                    <option value="EVENTO_AVULSO">Só evento único</option>
                    <option value="LEARNING">Só eventos de metodologia Learning</option>
                    <option value="AVULSA">Só eventos premium/avulsa</option>
                  </select>

                  <select
                    value={filtroStatusEvento}
                    onChange={(e) =>
                      setFiltroStatusEvento(
                        e.target.value as "TODOS" | "AGENDADA" | "AO_VIVO" | "FINALIZADA"
                      )
                    }
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Status</option>
                    <option value="AGENDADA">Agendados</option>
                    <option value="AO_VIVO">Ao vivo agora</option>
                    <option value="FINALIZADA">Finalizados / replay</option>
                  </select>

                  <select
                    value={filtroPrecoEvento}
                    onChange={(e) =>
                      setFiltroPrecoEvento(e.target.value as FiltroPreco)
                    }
                    aria-label="Filtrar eventos por preço"
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs sm:text-sm"
                  >
                    <option value="TODOS">Todos os preços</option>
                    <option value="GRATUITO">Gratuitos</option>
                    <option value="1_15">Até R$ 15</option>
                    <option value="15_30">R$ 15 a R$ 30</option>
                    <option value="30_45">R$ 30 a R$ 45</option>
                    <option value="45_MAIS">Acima de R$ 45</option>
                  </select>

                  <select
                    value={ordemEventos}
                    onChange={(e) =>
                      setOrdemEventos(e.target.value as OrdemData)
                    }
                    aria-label="Ordenar eventos por data"
                    className="min-w-0 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs sm:text-sm"
                  >
                    <option value="RECENTES">Eventos mais recentes</option>
                    <option value="ANTIGOS">Eventos mais antigos</option>
                  </select>

                  <div className="col-span-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setFiltroFavoritosEventos("TODOS")}
                      className={`rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-bold ${
                        filtroFavoritosEventos === "TODOS"
                          ? "bg-[#216c43] text-white border-[#216c43]"
                          : "bg-white text-slate-700 border-slate-300"
                      }`}
                    >
                      Todos
                    </button>

                    <button
                      type="button"
                      onClick={() => setFiltroFavoritosEventos("FAVORITOS")}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm font-bold ${
                        filtroFavoritosEventos === "FAVORITOS"
                          ? "bg-amber-50 text-amber-700 border-amber-300"
                          : "bg-white text-slate-700 border-slate-300"
                      }`}
                    >
                      <Star className="w-4 h-4" fill="currentColor" />
                      Favoritos
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {explorarFiltrado.length || eventosAoVivoFiltrados.length ? (
              <div className="space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-base font-bold text-[#193b2e]">
                        Eventos ao vivo
                      </div>
                      <p className="text-sm text-slate-500">
                        Aulas ao vivo únicas, eventos de metodologias e eventos premium/avulsos.
                      </p>
                    </div>

                    <span className="inline-flex shrink-0 whitespace-nowrap items-center justify-center rounded-full border bg-white px-3 py-1 text-xs font-bold text-slate-600">
                      {totalEventosFiltrado} {pluralEvento(totalEventosFiltrado)}
                    </span>
                  </div>

                  {eventosAoVivoFiltrados.length ? (
                    eventosAoVivoFiltrados.map((aula) => {
                      const metodologiaHref = getMetodologiaEventoHref(aula);

                      return (
                        <EventoAoVivoExploreCard
                          key={`evento_live_${aula.id}`}
                          aula={aula}
                          onVerEvento={() => navigate(getEventoPublicoUrl(aula))}
                          onVerMetodologia={
                            metodologiaHref
                              ? () => navigate(metodologiaHref)
                              : undefined
                          }
                          onShare={() =>
                            setShareAlvo({
                              titulo:
                                aula.titulo,

                              path:
                                getEventoPublicoUrl(
                                  aula
                                ),
                              destinatarioPapeis:
                                papeisDestinoPorPublicoAlvo(
                                  aula.metodologiaAvulsa
                                    ?.publicoAlvo ??
                                    aula.metodologia
                                      ?.publicoAlvo
                                ),
                            })
                          }
                          favorito={isFavorito("AULA_AO_VIVO", aula.id)}
                          onToggleFavorito={() => toggleFavorito("AULA_AO_VIVO", aula.id)}
                        />
                      );
                    })
                  ) : (
                    <div className="rounded-2xl border bg-white p-6 text-slate-600">
                      Nenhum evento ao vivo encontrado com esses filtros.
                    </div>
                  )}
                </div>
                {(filtroOrigem === "TODOS" || filtroOrigem === "LEARNING") && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-base font-bold text-[#193b2e]">Learning</div>

                      <span className="inline-flex shrink-0 whitespace-nowrap items-center justify-center rounded-full border bg-white px-3 py-1 text-xs font-bold text-slate-600">
                        {totalLearningFiltrado} {pluralMetodologia(totalLearningFiltrado)}
                      </span>
                    </div>

                    {explorarLearning.length ? (
                      explorarLearning.map((item) => (
                        <LearningCard
                          key={`learning_${item.id}`}
                          item={item}
                          href={`/learning/${item.id}`}
                          actionLabel="Ver metodologia"
                          extraActions={
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();

                                  toggleFavorito(
                                    "METODOLOGIA",
                                    item.id
                                  );
                                }}
                                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                                  isFavorito(
                                    "METODOLOGIA",
                                    item.id
                                  )
                                    ? "border-amber-300 bg-amber-50 text-amber-600"
                                    : "border-slate-300 bg-white text-slate-500"
                                }`}
                                title={
                                  isFavorito(
                                    "METODOLOGIA",
                                    item.id
                                  )
                                    ? "Remover dos favoritos"
                                    : "Adicionar aos favoritos"
                                }
                              >
                                <Star
                                  className="w-4 h-4"
                                  fill={
                                    isFavorito(
                                      "METODOLOGIA",
                                      item.id
                                    )
                                      ? "currentColor"
                                      : "none"
                                  }
                                />
                              </button>

                              {botaoCompartilharMetodologia(
                                item,
                                false
                              )}
                            </>
                          }
                        />
                      ))
                    ) : (
                      <div className="rounded-2xl border bg-white p-6 text-slate-600">
                        Nenhuma metodologia Learning encontrada.
                      </div>
                    )}
                  </div>
                )}

                {(filtroOrigem === "TODOS" || filtroOrigem === "AVULSA") && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-base font-bold text-[#193b2e]">Avulsas</div>

                      <span className="inline-flex shrink-0 whitespace-nowrap items-center justify-center rounded-full border bg-white px-3 py-1 text-xs font-bold text-slate-600">
                        {totalAvulsasFiltrado} {pluralMetodologia(totalAvulsasFiltrado)}
                      </span>
                    </div>
                    {explorarAvulsas.length ? (
                      explorarAvulsas.map((item) => (
                        <LearningCard
                          key={`avulsa_${item.id}`}
                          item={item}
                          href={`/learning/${item.id}?origem=avulsa`}
                          actionLabel="Ver metodologia"
                          extraActions={
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();

                                  toggleFavorito(
                                    "METODOLOGIA_AVULSA",
                                    item.id
                                  );
                                }}
                                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                                  isFavorito(
                                    "METODOLOGIA_AVULSA",
                                    item.id
                                  )
                                    ? "border-amber-300 bg-amber-50 text-amber-600"
                                    : "border-slate-300 bg-white text-slate-500"
                                }`}
                                title={
                                  isFavorito(
                                    "METODOLOGIA_AVULSA",
                                    item.id
                                  )
                                    ? "Remover dos favoritos"
                                    : "Adicionar aos favoritos"
                                }
                              >
                                <Star
                                  className="w-4 h-4"
                                  fill={
                                    isFavorito(
                                      "METODOLOGIA_AVULSA",
                                      item.id
                                    )
                                      ? "currentColor"
                                      : "none"
                                  }
                                />
                              </button>

                              {botaoCompartilharMetodologia(
                                item,
                                true
                              )}
                            </>
                          }
                        />
                      ))
                    ) : (
                      <div className="rounded-2xl border bg-white p-6 text-slate-600">
                        Nenhuma metodologia avulsa encontrada.
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border bg-white p-6 text-slate-600">
                Nenhuma metodologia ou evento ao vivo encontrado com os filtros selecionados.
              </div>
            )}
          </div>
        ) : null}

        {!loading && tab === "minhas" ? (
          <div className="space-y-5">
            {/* ETAPA 22 — Continue sua evolução */}
            {metodologiasEmAndamento.length > 0 && (
              <section className="rounded-2xl border border-green-200 bg-green-50 p-4 sm:p-5">
                <h2 className="text-lg font-extrabold text-green-900">
                  Continue sua evolução
                </h2>

                <p className="mt-1 text-sm text-green-800">
                  Retome suas metodologias de onde parou.
                </p>

                <div className="mt-4 space-y-3">
                  {metodologiasEmAndamento.map((item: any) => {
                    const total = Number(item.totalItens ?? 0);
                    const concluidos = Number(
                      item.totalConcluidos ?? 0
                    );

                    const percentual = total > 0
                      ? Math.round((concluidos / total) * 100)
                      : 0;

                    const avulsa =
                      item.origemRegistro === "AVULSA";

                    const treinoEmAndamento =
                      execucoesEmAndamento.find((execucao) => {
                        const origemExecucao = String(
                          execucao.metodologiaOrigemTipo ?? ""
                        ).toUpperCase();

                        const origemMetodologia =
                          item.origemRegistro === "AVULSA"
                            ? "AVULSA"
                            : "LEARNING";

                        return (
                          execucao.metodologiaOrigemId === item.id &&
                          execucao.execucaoStatus === "IN_PROGRESS" &&
                          Boolean(execucao.treinoProgramadoId) &&
                          Boolean(execucao.metodologiaEstruturaId) &&
                          Boolean(execucao.metodologiaItemId) &&
                          (
                            origemExecucao === origemMetodologia ||
                            origemExecucao === ""
                          )
                        );
                      });

                    return (
                      <div
                        key={`${item.origemRegistro}:${item.id}`}
                        className="rounded-xl border border-green-100 bg-white p-4"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <h3 className="font-bold text-green-950">
                            {item.titulo}
                          </h3>

                          <span className="text-sm font-semibold text-green-800">
                            {percentual}%
                          </span>
                        </div>

                        <p className="mt-2 text-sm text-slate-600">
                          {concluidos} de {total} itens concluídos
                        </p>

                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200">
                          <div
                            className="h-full rounded-full bg-green-700"
                            style={{
                              width: `${Math.min(100, Math.max(0, percentual))}%`,
                            }}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            navigate(
                              avulsa
                                ? `/learning/${item.id}?origem=avulsa`
                                : `/learning/${item.id}`
                            )
                          }
                          className="mt-4 w-full rounded-xl bg-green-800 px-4 py-3 text-sm font-bold text-white hover:bg-green-900"
                        >
                          Continuar metodologia
                        </button>
                        {treinoEmAndamento && (
                            <button
                              type="button"
                              onClick={() => {
                                navigate(
                                  `/treinos?openAgendadoId=${encodeURIComponent(
                                    treinoEmAndamento.id
                                  )}`
                                );
                              }}
                              className="mt-2 w-full rounded-xl border border-green-700 bg-green-50 px-4 py-3 text-sm font-bold text-green-800 hover:bg-green-100"
                            >
                              Continuar treino
                            </button>
                          )}
                          {livesAtivas.length > 0 && (
                            <section className="space-y-3">
                              <h2 className="text-lg font-extrabold text-green-950">
                                Aulas ao vivo acontecendo agora
                              </h2>

                              <div className="grid gap-3 sm:grid-cols-2">
                                {livesAtivas.map((aula) => (
                                  <div
                                    key={aula.id}
                                    className="rounded-xl border border-green-100 bg-white p-4"
                                  >
                                    <h3 className="font-bold text-green-950">
                                      {aula.titulo}
                                    </h3>

                                    <p className="mt-1 text-sm text-red-600">
                                      ● Ao vivo agora
                                    </p>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        navigate(getEventoPublicoUrl(aula))
                                      }
                                      className="mt-3 w-full rounded-xl bg-green-800 px-4 py-3 font-bold text-white"
                                    >
                                      Acessar transmissão
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </section>
                          )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
              <div className="rounded-2xl border bg-white p-5 shadow-sm">
              {replaysEmAndamento.length > 0 && (
                <section className="space-y-3">
                  <h2 className="text-lg font-extrabold text-green-950">
                    Continue assistindo
                  </h2>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {replaysEmAndamento.map((replay) => (
                      <div
                        key={replay.aulaAoVivoId}
                        className="rounded-xl border border-green-100 bg-white p-4"
                      >
                        <h3 className="mb-2 text-base font-extrabold text-green-950">
                          {replay.titulo || "Aula ao vivo"}
                        </h3>

                        <p className="text-sm text-slate-600">
                          Você parou em{" "}
                            {String(
                              Math.floor(replay.posicaoSegundos / 60)
                            ).padStart(2, "0")}
                            :
                            {String(
                              Math.floor(replay.posicaoSegundos % 60)
                            ).padStart(2, "0")}
                        </p>

                        <button
                          type="button"
                          onClick={() => {
                            navigate(
                              `/learning/live?aulaId=${encodeURIComponent(
                                replay.aulaAoVivoId
                              )}`
                            );
                          }}
                          className="mt-3 w-full rounded-xl bg-green-800 px-4 py-3 font-bold text-white"
                        >
                          Continuar assistindo replay
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <div className="text-lg font-extrabold text-[#193b2e]">Minhas metodologias</div>
              <div className="text-sm text-slate-500 mt-1">
                  {minhasCount} metodologias relacionadas à sua conta.
              </div>

              <div className="mt-4 flex flex-wrap gap-3">   
                  {!isAtleta && (
                    <button
                      type="button"
                      onClick={() => {
                        if (podeCriarMetodologia) {
                          navigate("/learning/create");
                        } else {
                          setTab("criar");
                        }
                      }}
                      className={`inline-flex h-10 px-4 rounded-xl font-semibold items-center ${
                        podeCriarMetodologia
                          ? "bg-[#216c43] text-white"
                          : "bg-slate-200 text-slate-500"
                      }`}
                    >
                      Criar nova metodologia
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setFiltroFavoritosMetodologias((prev) =>
                        prev === "FAVORITOS" ? "TODOS" : "FAVORITOS"
                      )
                    }
                    className={`inline-flex h-10 px-4 rounded-xl font-semibold items-center gap-2 border ${
                      filtroFavoritosMetodologias === "FAVORITOS"
                        ? "bg-amber-50 text-amber-700 border-amber-300"
                        : "bg-white text-slate-700 border-slate-300"
                    }`}
                  >
                    <Star className="w-4 h-4" fill="currentColor" />
                    {filtroFavoritosMetodologias === "FAVORITOS"
                      ? "Mostrando favoritas"
                      : "Mostrar favoritas"}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setFiltroFavoritosEventos((prev) =>
                        prev === "FAVORITOS" ? "TODOS" : "FAVORITOS"
                      )
                    }
                    className={`inline-flex h-10 px-4 rounded-xl font-semibold items-center gap-2 border ${
                      filtroFavoritosEventos === "FAVORITOS"
                        ? "bg-amber-50 text-amber-700 border-amber-300"
                        : "bg-white text-slate-700 border-slate-300"
                    }`}
                  >
                    <Star className="w-4 h-4" fill="currentColor" />
                    {filtroFavoritosEventos === "FAVORITOS"
                      ? "Eventos favoritos"
                      : "Mostrar eventos favoritos"}
                  </button>
              </div>
              </div>
              <div>
                {!isAtleta && (
                  <div className="mb-6">
                    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 mb-3">
                      <div>
                        <div className="text-base font-bold text-[#193b2e]">
                          Próximas aulas ao vivo
                        </div>
                        <div className="text-sm text-slate-500">
                          Acompanhe e inicie as transmissões programadas nas suas metodologias.
                        </div>
                      </div>

                      <div className="text-sm text-slate-500">
                        {livesCriadasFiltradas.length} {livesCriadasFiltradas.length === 1 ? "live encontrada" : "lives encontradas"}
                      </div>
                    </div>

                    {livesCriadasFiltradas.length ? (
                      <div className="space-y-3">
                        {livesCriadasFiltradas.map((aula) => {
                          const statusInfo = getLiveStatusInfo(aula.status);
                          const metodologiaTitulo =
                            aula.metodologia?.titulo ||
                            aula.metodologiaAvulsa?.titulo ||
                            "Metodologia";

                          const capa =
                            aula.thumbUrl ||
                            aula.metodologia?.capaUrl ||
                            aula.metodologiaAvulsa?.capaUrl ||
                            "/assets/usuarios/footera-logo-fundo-verde.png";

                          const eventoUrl = getEventoPublicoUrl(aula);
                            
                          return (
                            <div
                              key={`live_${aula.id}`}
                              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                            >
                              <div className="flex flex-col md:flex-row gap-4 md:items-center md:justify-between">
                                <div className="flex gap-4 min-w-0">
                                  <div className="h-20 w-20 rounded-2xl overflow-hidden bg-[#073b25] border border-slate-200 shrink-0">
                                    <CoverImage
                                      src={capa}
                                      alt={metodologiaTitulo}
                                      pasta="usuarios"
                                      fit="cover"
                                      className="h-full w-full bg-[#073b25]"
                                    />
                                  </div>

                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2 mb-1">
                                      <span
                                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${statusInfo.className}`}
                                      >
                                        {statusInfo.icon}
                                        {statusInfo.label}
                                      </span>

                                      {aula.gravacaoAtiva ? (
                                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                                          <PlayCircle className="w-4 h-4" />
                                          Gravação ativa
                                        </span>
                                      ) : null}
                                    </div>

                                    <div className="text-lg font-extrabold text-slate-900 truncate">
                                      {aula.titulo}
                                    </div>

                                    <div className="text-sm text-slate-500 truncate">
                                      {metodologiaTitulo}
                                    </div>

                                    <div className="mt-2 flex flex-wrap gap-3 text-sm text-slate-600">
                                      <span className="inline-flex items-center gap-1.5">
                                        <CalendarClock className="w-4 h-4 text-[#216c43]" />
                                        {formatarDataHoraLive(aula.dataInicio)}
                                      </span>

                                      <span className="inline-flex items-center gap-1.5">
                                        <Users className="w-4 h-4 text-[#216c43]" />
                                        {aula.totalParticipantes || 0} participantes
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex flex-col sm:flex-row md:flex-col lg:flex-row gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => toggleFavorito("AULA_AO_VIVO", aula.id)}
                                    className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border ${
                                      isFavorito("AULA_AO_VIVO", aula.id)
                                        ? "border-amber-300 bg-amber-50 text-amber-600"
                                        : "border-slate-300 bg-white text-slate-500"
                                    }`}
                                    title={
                                      isFavorito("AULA_AO_VIVO", aula.id)
                                        ? "Remover dos favoritos"
                                        : "Adicionar aos favoritos"
                                    }
                                  >
                                    <Star
                                      className="w-4 h-4"
                                      fill={isFavorito("AULA_AO_VIVO", aula.id) ? "currentColor" : "none"}
                                    />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShareAlvo({
                                        titulo:
                                          aula.titulo,

                                        path:
                                          eventoUrl,
                                        destinatarioPapeis:
                                          papeisDestinoPorPublicoAlvo(
                                            aula.metodologiaAvulsa
                                              ?.publicoAlvo ??
                                              aula.metodologia
                                                ?.publicoAlvo
                                          ),
                                      })
                                    }
                                    className="
                                      inline-flex
                                      h-11
                                      w-11
                                      items-center
                                      justify-center
                                      rounded-xl
                                      border
                                      border-green-200
                                      bg-white
                                      text-green-800
                                      hover:bg-green-50
                                    "
                                    title="Compartilhar evento"
                                  >
                                    <Share2 className="h-4 w-4" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => navigate(`/learning/live-studio?aulaId=${aula.id}`)}
                                    className={`inline-flex h-11 px-4 rounded-xl font-semibold items-center justify-center ${
                                      aula.status === "AO_VIVO"
                                        ? "bg-red-600 text-white"
                                        : "bg-[#216c43] text-white"
                                    }`}
                                  >
                                    {statusInfo.buttonLabel}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => navigate(eventoUrl)}
                                    className="inline-flex h-11 px-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold items-center justify-center"
                                  >
                                    Ver página do evento
                                  </button>

                                  {(aula.metodologia?.id || aula.metodologiaAvulsa?.id) ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (aula.metodologiaAvulsa?.id) {
                                          navigate(`/learning/${aula.metodologiaAvulsa.id}?origem=avulsa`);
                                          return;
                                        }

                                        if (aula.metodologia?.id) {
                                          navigate(`/learning/${aula.metodologia.id}`);
                                        }
                                      }}
                                      className="inline-flex h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold items-center justify-center"
                                    >
                                      Ver metodologia
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-2xl border bg-white p-6 text-slate-600">
                        Você ainda não possui aulas ao vivo programadas.
                      </div>
                    )}
                  </div>
                )}

                {!isAtleta && (
                  <div>
                    <div className="text-base font-bold text-[#193b2e] mb-3">Criadas • Learning</div>
                      <div className="space-y-4">
                        {criadasLearningFiltradas.length ? (
                          criadasLearningFiltradas.map((item: any) => (
                            <LearningCard
                              key={`cr_learning_${item.id}`}
                              item={item}
                              href={`/learning/${item.id}`}
                              extraActions={
                                <>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/learning/${item.id}`)}
                                    className="inline-flex h-10 px-4 rounded-xl bg-[#216c43] text-white font-semibold items-center"
                                  >
                                    Gerenciar
                                  </button>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      toggleFavorito("METODOLOGIA", item.id);
                                    }}
                                    className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                                      isFavorito("METODOLOGIA", item.id)
                                        ? "border-amber-300 bg-amber-50 text-amber-600"
                                        : "border-slate-300 bg-white text-slate-500"
                                    }`}
                                    title={
                                      isFavorito("METODOLOGIA", item.id)
                                        ? "Remover dos favoritos"
                                        : "Adicionar aos favoritos"
                                    }
                                  >
                                    <Star
                                      className="w-4 h-4"
                                      fill={isFavorito("METODOLOGIA", item.id) ? "currentColor" : "none"}
                                    />
                                  </button>

                                  {botaoCompartilharMetodologia(
                                    item,
                                    false
                                  )}

                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigate(`/learning/create?id=${item.id}&tipo=${item.tipo}&origem=learning`)
                                    }
                                    className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-3 h-10 text-slate-700"
                                    title="Editar metodologia"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMetodologia(item.id, item.titulo, item.origemRegistro)}
                                    className="inline-flex items-center justify-center rounded-xl border border-red-200 bg-white px-3 h-10 text-red-600"
                                    title="Apagar metodologia"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              }
                            />
                          ))
                        ) : (
                          <div className="rounded-2xl border bg-white p-6 text-slate-600">
                            Você ainda não criou nenhuma metodologia Learning.
                          </div>
                        )}
                      </div>

                      <div className="text-base font-bold text-[#193b2e] mb-3 mt-6">Criadas • Avulsas</div>
                      <div className="space-y-4">
                        {criadasAvulsasFiltradas.length ? (
                          criadasAvulsasFiltradas.map((item: any) => (
                            <LearningCard
                              key={`cr_avulsa_${item.id}`}
                              item={item}
                              href={`/learning/${item.id}?origem=avulsa`}
                              extraActions={
                                <>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/learning/${item.id}?origem=avulsa`)}
                                    className="inline-flex h-10 px-4 rounded-xl bg-[#216c43] text-white font-semibold items-center"
                                  >
                                    Gerenciar
                                  </button>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      toggleFavorito("METODOLOGIA_AVULSA", item.id);
                                    }}
                                    className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                                      isFavorito("METODOLOGIA_AVULSA", item.id)
                                        ? "border-amber-300 bg-amber-50 text-amber-600"
                                        : "border-slate-300 bg-white text-slate-500"
                                    }`}
                                    title={
                                      isFavorito("METODOLOGIA_AVULSA", item.id)
                                        ? "Remover dos favoritos"
                                        : "Adicionar aos favoritos"
                                    }
                                  >
                                    <Star
                                      className="w-4 h-4"
                                      fill={isFavorito("METODOLOGIA_AVULSA", item.id) ? "currentColor" : "none"}
                                    />
                                  </button>

                                  {botaoCompartilharMetodologia(
                                    item,
                                    true
                                  )}

                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigate(`/learning/create?id=${item.id}&tipo=${item.tipo}&origem=avulsa`)
                                    }
                                    className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-3 h-10 text-slate-700"
                                    title="Editar metodologia avulsa"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMetodologia(item.id, item.titulo, item.origemRegistro)}
                                    className="inline-flex items-center justify-center rounded-xl border border-red-200 bg-white px-3 h-10 text-red-600"
                                    title="Apagar metodologia avulsa"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              }
                            />
                          ))
                        ) : (
                          <div className="rounded-2xl border bg-white p-6 text-slate-600">
                            Você ainda não criou nenhuma metodologia avulsa.
                          </div>
                        )}
                      </div>
                  </div>
                )}
              </div>
            <div className="text-base font-bold text-[#193b2e] mb-3">Assinadas • Learning</div>
              <div className="space-y-4">
                {assinadasLearningFiltradas.length ? (
                  assinadasLearningFiltradas.map((item: any) => (
                    <LearningCard
                      key={`ass_learning_${item.id}`}
                      item={item}
                      href={`/learning/${item.id}`}
                      actionLabel={
                        String(item?.status || "").toUpperCase() === "CONCLUIDA" || !!item?.concluiuEm
                          ? "Ver conclusão"
                          : "Continuar"
                      }
                      extraActions={
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();

                              toggleFavorito(
                                "METODOLOGIA",
                                item.id
                              );
                            }}
                            className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                              isFavorito(
                                "METODOLOGIA",
                                item.id
                              )
                                ? "border-amber-300 bg-amber-50 text-amber-600"
                                : "border-slate-300 bg-white text-slate-500"
                            }`}
                            title={
                              isFavorito(
                                "METODOLOGIA",
                                item.id
                              )
                                ? "Remover dos favoritos"
                                : "Adicionar aos favoritos"
                            }
                          >
                            <Star
                              className="w-4 h-4"
                              fill={
                                isFavorito(
                                  "METODOLOGIA",
                                  item.id
                                )
                                  ? "currentColor"
                                  : "none"
                              }
                            />
                          </button>

                          {botaoCompartilharMetodologia(
                            item,
                            false
                          )}
                        </>
                      }
                    />
                  ))
                ) : (
                  <div className="rounded-2xl border bg-white p-6 text-slate-600">
                    Você ainda não assinou nenhuma metodologia Learning.
                  </div>
                )}
              </div>

              <div className="text-base font-bold text-[#193b2e] mb-3 mt-6">Assinadas • Avulsas</div>
              <div className="space-y-4">
                {assinadasAvulsasFiltradas.length ? (
                  assinadasAvulsasFiltradas.map((item: any) => (
                    <LearningCard
                      key={`ass_avulsa_${item.id}`}
                      item={item}
                      href={`/learning/${item.id}?origem=avulsa`}
                      actionLabel={
                        String(item?.status || "").toUpperCase() === "CONCLUIDA" || !!item?.concluiuEm
                          ? "Ver conclusão"
                          : "Continuar"
                      }
                      extraActions={
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();

                              toggleFavorito(
                                "METODOLOGIA_AVULSA",
                                item.id
                              );
                            }}
                            className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                              isFavorito(
                                "METODOLOGIA_AVULSA",
                                item.id
                              )
                                ? "border-amber-300 bg-amber-50 text-amber-600"
                                : "border-slate-300 bg-white text-slate-500"
                            }`}
                            title={
                              isFavorito(
                                "METODOLOGIA_AVULSA",
                                item.id
                              )
                                ? "Remover dos favoritos"
                                : "Adicionar aos favoritos"
                            }
                          >
                            <Star
                              className="w-4 h-4"
                              fill={
                                isFavorito(
                                  "METODOLOGIA_AVULSA",
                                  item.id
                                )
                                  ? "currentColor"
                                  : "none"
                              }
                            />
                          </button>

                          {botaoCompartilharMetodologia(
                            item,
                            true
                          )}
                        </>
                      }
                    />
                  ))
                ) : (
                  <div className="rounded-2xl border bg-white p-6 text-slate-600">
                    Você ainda não assinou nenhuma metodologia avulsa.
                  </div>
                )}
              </div>
          </div>
        ) : null}
        {!loading && tab === "criar" ? (
          podeCriarMetodologia ? (
            (() => {
              navigate("/learning/create");
              return null;
            })()
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl border bg-white p-5 shadow-sm">
                <div className="text-lg font-extrabold text-[#193b2e]">
                  Criação de metodologia bloqueada
                </div>
                <div className="text-sm text-slate-600 mt-2">
                  {permissaoCriacao?.motivoBloqueio ||
                    "Apenas professor, clube, escolinha ou admin podem criar metodologias."}
                </div>
              </div>
            </div>
          )
        ) : null}

        {shareAlvo && (
          <PublicShareModal
            open={!!shareAlvo}
            onClose={() =>
              setShareAlvo(
                null
              )
            }
            titulo={
              shareAlvo.titulo
            }
            path={
              shareAlvo.path
            }
            destinatarioPapeis={
              shareAlvo.destinatarioPapeis
            }
          />
        )}
      </div>
    </div>
  );
}