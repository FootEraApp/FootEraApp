// client/src/pages/treino/treinos-instrutores
import { toast } from "@/lib/toast";
import { useMemo, useEffect, useState, useRef, type SVGProps, useContext } from "react";
import { Link, useLocation } from "wouter";
import {
  Check,
  X,
  Pencil,
  Trash2,
  Star as StarIcon,
  Share2,
} from "lucide-react";
import { API, FLAGS } from "../../config.js";
import HealthBanner from "../../components/legal/HealthBanner.js";
import BottomNav from "@/components/layout/BottomNav.js";
import MeusExerciciosTab from "../../components/treinos/meusExerciciosTab.js";
import PublicShareModal from "../../components/share/PublicShareModal.js";
import {
  UserContext,
} from "../../context/UserContext.js";
import {
  PUBLIC_PATHS,
} from "../../utils/publicRoutes.js";
import DescansoConfiguravel from "../../components/treinos/DescansoConfiguravel.js";

const Storage = {
  get token() {
    return localStorage.getItem("token") || sessionStorage.getItem("token") || "";
  },
  get tipoSalvo() {
    return localStorage.getItem("tipoUsuario") || sessionStorage.getItem("tipoUsuario") || "";
  },
  get usuarioId() {
    return localStorage.getItem("usuarioId") || sessionStorage.getItem("usuarioId") || "";
  },
  get tipoUsuarioId() {
    return localStorage.getItem("tipoUsuarioId") || sessionStorage.getItem("tipoUsuarioId") || "";
  },
  get plano() {
    return localStorage.getItem("plano") || sessionStorage.getItem("plano") || "";
  },
  get assinaturaPlano() {
    return localStorage.getItem("assinaturaPlano") || sessionStorage.getItem("assinaturaPlano") || "";
  },
};

type ExercicioInfoMin = {
  id: string;
  nome: string;
  descricao?: string | null;
  videoDemonstrativoUrl?: string | null;
  videoPosterUrl?: string | null;
};

interface ExercicioSessaoDetalhe {
  id: string;
  nome?: string | null;
  detalhes?: string | null;
  repeticoes?: string | null;
  series?: number | null;
  duracao?: string | null;
  descanso?: string | null;
  videoDemonstrativoUrl?: string | null;
  exercicioId?: string | null;
  exercicioTemporarioId?: string | null;
  exercicioPersonalizadoId?: string | null;
  exercicio?: ExercicioInfoMin | null;
  exercicioTemporario?: ExercicioInfoMin | null;
  exercicioPersonalizado?: ExercicioInfoMin | null;
  concluido?: boolean;
}

interface Exercicio {
  id: string;
  nome: string;
  repeticoes?: string;
  series?: number | null;
  duracao?: string | null;
  descanso?: string | null;
}

interface TreinoProgramado {
  id: string;
  nome: string;
  descricao?: string;
  nivel: string;
  dataAgendada?: string;
  exercicios: Exercicio[];
  duracao?: number;
  objetivo?: string;
  dicas?: string[];
  professorId?: string;
  escolinhaId?: string;
  clubeId?: string;
  sessaoTreinoId?: string | null;
  sessaoTreino?: { id: string; nome: string } | null;
  sessaoTreinoNome?: string | null;
  pontuacao?: number | null;
  professoresIds?: string[];
  criadoresNomes?: string[];
  criadorTipo?: "professor" | "clube" | "escolinha" | "escola" | "admin" | "desconhecido";
}

interface UsuarioLogado {
  tipo:
    | "admin"
    | "atleta"
    | "escola"
    | "escolinha"
    | "clube"
    | "professor"
    | "olheiro"
    | "federacao"
    | "marca"
    | "learning";
  usuarioId: string;
  tipoUsuarioId: string;
}

interface AtletaVinculado {
  id: string;
  usuario: {
    id: string;
    nome: string;
    foto?: string | null;
  };
}

interface Turma {
  id: string;
  nome: string;
  atletaIds: string[];
  professorIds?: string[];
  professorNomes?: string[];
  professorNome?: string | null;
}

type MetodologiaPublico = "ATLETAS" | "PROFISSIONAIS" | "AMBOS" | string;

type MetodologiaCard = {
  id: string;
  titulo: string;
  descricao?: string | null;
  capaUrl?: string | null;
  criadorNome?: string | null;
  totalAssinantes?: number | null;
  videoCount?: number;
  treinoCount?: number;
  nivel?: "Base" | "Avancado" | "Performance" | string | null;
  jaAssinada?: boolean;
  tags?: string[];
  mediaAvaliacao: number;
  notaCount: number;
  pontos: number;
  publicoAlvo?: MetodologiaPublico | null;
  totalReviews?: number | null;
};

type SessaoDeHoje = {
  id: string;
  treinoAgendadoId?: string | null;
  data: string;
  treino: any;
  turma: any;
  statusRaw: string;
  status: "nao_iniciada" | "em_andamento" | "finalizada" | "cancelada" | "faltou";
  dataSessao: Date | null;
  win: StartWindowInfo | null;
  faltou: boolean;
  podeIniciar: boolean;
  exercicios?: any[];
  presencas?: any[];
  startedAt?: string | null;
  duracaoMinutosReal?: number | null;
  penalidadeAtraso?: boolean;
  presentes?: any[];
  presentesNomes?: string[];
};

type StartWindowInfo = {
  hasTime: boolean;
  canStart: boolean;
  isLate: boolean;
  startAt: Date;
  lateAt: Date;
};

function parseDateSafe(raw: any): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;

  const s = String(raw).trim();
  if (!s) return null;

  const mLocal = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (mLocal) {
    const [, Y, M, D, h, mi, sec] = mLocal;
    return new Date(
      Number(Y),
      Number(M) - 1,
      Number(D),
      Number(h),
      Number(mi),
      Number(sec || 0),
      0
    );
  }

  const mDate = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mDate) {
    const [, Y, M, D] = mDate;
    return new Date(Number(Y), Number(M) - 1, Number(D), 0, 0, 0, 0);
  }

  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function hasHoraMarcada(d: Date | null) {
  if (!d) return false;
  const hh = Number(
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      hour12: false,
    }).format(d)
  );
  const mm = Number(
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      minute: "2-digit",
    }).format(d)
  );
  return !(hh === 0 && mm === 0);
}

function getStartWindowInfo(d: Date | null): StartWindowInfo | null {
  if (!d) return null;

  const now = new Date();

  if (hasHoraMarcada(d)) {
    const startAt = d;
    const canStartFrom = new Date(startAt.getTime() - 60 * 60 * 1000);
    const lateAt = new Date(startAt.getTime() + 60 * 60 * 1000);

    const canStart = now >= canStartFrom && now <= lateAt;
    const isLate = now > lateAt;

    return { hasTime: true, canStart, isLate, startAt, lateAt };
  }

  const startDay = startOfDayBRT(d);
  const endDay = endOfDayBRT(d);
  const canStart = now >= startDay && now <= endDay;
  const isLate = now > endDay;

  return { hasTime: false, canStart, isLate, startAt: startDay, lateAt: endDay };
}

function normTxt(s: any) {
  return String(s || "").trim().toLowerCase();
}

function formatElapsed(startedAtISO?: string | null, nowMs?: number) {
  if (!startedAtISO) return "00:00";
  const startMs = new Date(startedAtISO).getTime();
  const diffSec = Math.max(0, Math.floor(((nowMs ?? Date.now()) - startMs) / 1000));
  const mm = String(Math.floor(diffSec / 60)).padStart(2, "0");
  const ss = String(diffSec % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function SoccerFieldIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="12" y1="4" x2="12" y2="20" />
      <circle cx="12" cy="12" r="2.25" />
      <rect x="3" y="8.5" width="4" height="7" rx="0.5" />
      <rect x="17" y="8.5" width="4" height="7" rx="0.5" />
    </svg>
  );
}
const ASSETS_CDN_BASE =
  import.meta.env.VITE_ASSETS_CDN_BASE_URL || "https://footera.app.br";

function isNativeApp() {
  if (typeof window === "undefined") return false;

  const protocol = window.location.protocol;
  const hostname = window.location.hostname;

  return (
    protocol === "capacitor:" ||
    protocol === "ionic:" ||
    hostname === "localhost" ||
    hostname === "10.0.2.2"
  );
}

function resolveUploadUrl(raw?: string | null) {
  if (!raw) return null;

  const p = String(raw).trim().replace(/\\/g, "/");
  if (!p || p === "null" || p === "undefined") return null;

  if (
    p.startsWith("blob:") ||
    p.startsWith("data:") ||
    p.startsWith("http://") ||
    p.startsWith("https://")
  ) {
    return p;
  }

  if (p.startsWith("/assets/")) {
    return isNativeApp()
      ? `${ASSETS_CDN_BASE}${p}`
      : p;
  }

  if (p.startsWith("assets/")) {
    return isNativeApp()
      ? `${ASSETS_CDN_BASE}/${p}`
      : `/${p}`;
  }

  if (p.startsWith("/videos/")) {
    return isNativeApp()
      ? `${ASSETS_CDN_BASE}${p}`
      : p;
  }

  if (p.startsWith("videos/")) {
    return isNativeApp()
      ? `${ASSETS_CDN_BASE}/${p}`
      : `/${p}`;
  }

  if (p.startsWith("/uploads/") || p.startsWith("/upload/")) {
    return `${API.BASE_URL}${p}`;
  }

  if (p.startsWith("uploads/") || p.startsWith("upload/")) {
    return `${API.BASE_URL}/${p}`;
  }

  if (p.startsWith("/exercicios/")) {
    return `${API.BASE_URL}${p}`;
  }

  if (p.startsWith("exercicios/")) {
    return `${API.BASE_URL}/${p}`;
  }

  if (p.startsWith("/")) {
    return `${API.BASE_URL}${p}`;
  }

  return `${API.BASE_URL}/${p}`;
}

function formatarDataBR(d: Date) {
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function getHoraHHMM(d: Date) {
  return d.toLocaleTimeString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getYMDInBRT(d: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  const [Y, M, D] = parts.split("-").map(Number);
  return { Y, M, D };
}

function startOfDayBRT(d: Date) {
  const { Y, M, D } = getYMDInBRT(d);
  return new Date(`${String(Y).padStart(4, "0")}-${String(M).padStart(2, "0")}-${String(D).padStart(2, "0")}T00:00:00-03:00`);
}

function endOfDayBRT(d: Date) {
  const { Y, M, D } = getYMDInBRT(d);
  return new Date(`${String(Y).padStart(4, "0")}-${String(M).padStart(2, "0")}-${String(D).padStart(2, "0")}T23:59:59.999-03:00`);
}

function isVideoUrl(url: string) {
  const clean = url.split("?")[0].toLowerCase();
  return /\.(mp4|webm|ogg|mov|m4v)$/i.test(clean);
}

function prepararUrlVideo(raw: string): string {
  try {
    const url = new URL(raw);

    if (
      url.hostname === "youtu.be" ||
      url.hostname === "www.youtu.be"
    ) {
      const id = url.pathname.split("/").filter(Boolean)[0];
      if (id) {
        return `https://www.youtube.com/embed/${encodeURIComponent(id)}`;
      }
    }

    if (
      url.hostname === "youtube.com" ||
      url.hostname === "www.youtube.com" ||
      url.hostname === "m.youtube.com"
    ) {
      const id =
        url.searchParams.get("v") ||
        url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];

      if (id) {
        return `https://www.youtube.com/embed/${encodeURIComponent(id)}`;
      }
    }
  } catch {
    // Mantém o endereço original se não for URL absoluta.
  }

  return raw;
}

function pickFirstId(obj: any, keys: string[]): string {
  for (const k of keys) {
    const val = obj?.[k];
    const id = pickId(val);
    if (id) return id;
  }
  return "";
}

function pickId(v: any): string {
  const s = String(v ?? "").trim();
  return s && s !== "null" && s !== "undefined" ? s : "";
}

function getOwnerIdsFromTreino(tr: any) {
  const clubeObj =
    tr?.clube ?? tr?.Clube ?? tr?.criador?.clube ?? tr?.criador?.Clube ?? null;

  const escolinhaObj =
    tr?.escolinha ?? tr?.Escolinha ?? tr?.criador?.escolinha ?? tr?.criador?.Escolinha ?? null;

  const professorObj =
    tr?.professor ?? tr?.Professor ?? tr?.criador?.professor ?? tr?.criador?.Professor ?? null;

  let clubeId =
    pickFirstId(tr, ["clubeId", "clube_id", "ClubeId"]) ||
    pickFirstId(clubeObj, ["id", "clubeId", "clube_id"]) ||
    pickFirstId(tr?.criador, ["clubeId", "clube_id"]);

  let escolinhaId =
    pickFirstId(tr, ["escolinhaId", "escolinha_id", "EscolinhaId"]) ||
    pickFirstId(escolinhaObj, ["id", "escolinhaId", "escolinha_id"]) ||
    pickFirstId(tr?.criador, ["escolinhaId", "escolinha_id"]);

  let professorId =
    pickFirstId(tr, ["professorId", "professor_id", "ProfessorId"]) ||
    pickFirstId(professorObj, ["id", "professorId", "professor_id", "usuarioId"]) ||
    pickFirstId(tr?.criador, ["professorId", "professor_id", "usuarioId"]);

  const autorTipo = String(tr?.autor?.tipo ?? "").trim().toLowerCase();
  const autorId = pickId(tr?.autor?.id);

  if (autorId && !clubeId && !escolinhaId && !professorId) {
    if (autorTipo === "clube") clubeId = autorId;
    else if (autorTipo === "escolinha" || autorTipo === "escola") escolinhaId = autorId;
    else if (autorTipo === "professor") professorId = autorId;
  }

  return { clubeId, escolinhaId, professorId };
}

const getToken = () =>
  (Storage as any).token ??
  localStorage.getItem("token") ??
  sessionStorage.getItem("token") ??
  "";

async function listarFavoritosTreinosApi(): Promise<string[]> {
  const token = getToken();

  const res = await fetch(`${API.BASE_URL}/api/treinos/favoritos`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(json?.message || "Erro ao carregar favoritos de treinos.");
  }

  if (Array.isArray(json?.ids)) return json.ids.map(String);

  if (Array.isArray(json?.items)) {
    return json.items
      .map((item: any) => item?.treinoProgramadoId || item?.id)
      .filter(Boolean)
      .map(String);
  }

  return [];
}

async function alternarFavoritoTreinoApi(treinoProgramadoId: string) {
  const token = getToken();

  const res = await fetch(`${API.BASE_URL}/api/treinos/favoritos/toggle`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ treinoProgramadoId }),
  });

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(json?.message || "Erro ao favoritar treino.");
  }

  return json as {
    favorito: boolean;
    id: string;
    treinoProgramadoId: string;
  };
}

export default function TreinosInstrutores({
  tipo,
}: {
  tipo: UsuarioLogado["tipo"] | "";
}) {
  const [, navigate] = useLocation();

  const authContext =
    useContext(
      UserContext
    );

  const activeContext =
    authContext
      ?.activeContext ??
    null;

  const activeOwnerTipo =
    useMemo(() => {
      if (
        activeContext?.kind ===
        "ORGANIZATION"
      ) {
        return String(
          activeContext
            .organizationType ??
          ""
        ).toUpperCase() ===
          "CLUBE"
          ? "clube"
          : "escolinha";
      }

      return String(
        authContext
          ?.activeTipoUsuario ??
        tipo ??
        ""
      )
        .trim()
        .toLowerCase();
    }, [
      activeContext?.key,
      activeContext?.kind,
      activeContext
        ?.organizationType,
      authContext
        ?.activeTipoUsuario,
      tipo,
    ]);

  const activeOwnerId =
    useMemo(() => {
      if (
        activeContext?.kind ===
        "ORGANIZATION"
      ) {
        return String(
          activeContext
            .legacyOrganizationId ??
          ""
        ).trim();
      }

      return String(
        authContext
          ?.activeTipoUsuarioId ??
        ""
      ).trim();
    }, [
      activeContext?.key,
      activeContext?.kind,
      activeContext
        ?.legacyOrganizationId,
      authContext
        ?.activeTipoUsuarioId,
    ]);

  const podeCriarTreino =
    authContext?.can(
      "CRIAR_TREINO"
    ) ?? false;

  const [usuario, setUsuario] = useState<UsuarioLogado | null>(null);
  const [abaProfessor, setAbaProfessor] = useState<
    "criar" | "sessoes" | "exercicios" | "learning"
  >("exercicios");
  const [meuNome, setMeuNome] = useState<string>("");
  const [treinos, setTreinos] = useState<TreinoProgramado[]>([]);
  const [treinosFavoritos, setTreinosFavoritos] = useState<string[]>([]);
  const [filtroTreinosFavoritos, setFiltroTreinosFavoritos] = useState<
    "TODOS" | "FAVORITOS"
  >("TODOS");
  const [profNomeById, setProfNomeById] = useState<Record<string, string>>({});
  const [metodologias, setMetodologias] = useState<MetodologiaCard[]>([]);
  const [loadingMetodologias, setLoadingMetodologias] = useState(false);
  const [erroMetodologias, setErroMetodologias] = useState<string | null>(null);
  const [
    treinoCompartilhar,
    setTreinoCompartilhar,
  ] = useState<TreinoProgramado | null>(
    null
  );
  const [sessaoSalvandoId, setSessaoSalvandoId] = useState<string | null>(null);

  function getExerciseVideoKey(ex: ExercicioSessaoDetalhe) {
    if (ex.exercicioId) return `catalogo:${ex.exercicioId}`;
    if (ex.exercicioTemporarioId) return `temporario:${ex.exercicioTemporarioId}`;
    if (ex.exercicioPersonalizadoId) return `personalizado:${ex.exercicioPersonalizadoId}`;
    return `row:${ex.id}`;
  }

  function getExerciseEntityInfo(ex: ExercicioSessaoDetalhe) {
    const catalogoId =
      ex.exercicioId ||
      ex.exercicio?.id ||
      null;

    if (catalogoId) {
      return { kind: "catalogo" as const, entityId: String(catalogoId) };
    }

    const temporarioId =
      ex.exercicioTemporarioId ||
      ex.exercicioTemporario?.id ||
      null;

    if (temporarioId) {
      return { kind: "temporario" as const, entityId: String(temporarioId) };
    }

    const personalizadoId =
      ex.exercicioPersonalizadoId ||
      ex.exercicioPersonalizado?.id ||
      null;

    if (personalizadoId) {
      return { kind: "personalizado" as const, entityId: String(personalizadoId) };
    }

    return null;
  }

  function getExistingExerciseVideoUrl(ex: ExercicioSessaoDetalhe | null) {
    if (!ex) return null;

    const raw =
      ex.videoDemonstrativoUrl ||
      ex.exercicio?.videoDemonstrativoUrl ||
      (ex.exercicio as any)?.videoUrl ||
      ex.exercicioTemporario?.videoDemonstrativoUrl ||
      ex.exercicioPersonalizado?.videoDemonstrativoUrl ||
      (ex.exercicioId ? videoByExId[String(ex.exercicioId)] : null) ||
      (ex.exercicioTemporarioId ? videoByExId[String(ex.exercicioTemporarioId)] : null) ||
      (ex.exercicioPersonalizadoId ? videoByExId[String(ex.exercicioPersonalizadoId)] : null) ||
      null;

    return raw ? resolveUploadUrl(raw) : null;
  }

  const [filtroPublico, setFiltroPublico] = useState<"TODOS" | "ATLETAS" | "PROFISSIONAIS" | "AMBOS">("TODOS");
  const [atletasVinculados, setAtletasVinculados] = useState<AtletaVinculado[]>([]);
  const [atletasSelecionadosByTreinoId, setAtletasSelecionadosByTreinoId] = useState<Record<string, string[]>>({});
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [turmaSelecionadaByTreinoId, setTurmaSelecionadaByTreinoId] = useState<Record<string, string>>({});
  const [sessoesDeHoje, setSessoesDeHoje] = useState<SessaoDeHoje[]>([]);
  const [sessaoAbertaExerciciosId, setSessaoAbertaExerciciosId] = useState<string | null>(null);
  const [sessaoEmRemarcacaoId, setSessaoEmRemarcacaoId] = useState<string | null>(null);
  const [remarcarDataBySessaoId, setRemarcarDataBySessaoId] = useState<Record<string, string>>({});
  const [remarcarHoraBySessaoId, setRemarcarHoraBySessaoId] = useState<Record<string, string>>({});
  const [videoModal, setVideoModal] = useState<{
    url: string;
    nome: string;
    repeticoes?: string;
  } | null>(null);
  const [exerciciosMarcadosBySessao, setExerciciosMarcadosBySessao] =
    useState<Record<string, string[]>>({});
  const [alunosDaSessao, setAlunosDaSessao] = useState<AtletaVinculado[]>([]);
  const [modalSessaoId, setModalSessaoId] = useState<string | null>(null);
  const [presentesSelecionados, setPresentesSelecionados] = useState<string[]>([]);
  const [clockNow, setClockNow] = useState<number>(Date.now());
  const [tempoSessao, setTempoSessao] = useState<
    Record<
      string,
      {
        tempoAtivoMs: number;
        pausado: boolean;
        consultadoEm: number;
      }
    >
  >({});

  const [editarTurmaBySessaoId, setEditarTurmaBySessaoId] =
    useState<Record<string, string>>({});

  const [editarTreinoBySessaoId, setEditarTreinoBySessaoId] =
    useState<Record<string, string>>({});

  const [alterandoPausaSessaoId, setAlterandoPausaSessaoId] = useState<string | null>(null);
  const [professoresVinculadosIds, setProfessoresVinculadosIds] = useState<string[]>([]);
  const [professoresVinculadosNomeById, setProfessoresVinculadosNomeById] = useState<Record<string, string>>({});
  const [realizadoCountByTreinoId, setRealizadoCountByTreinoId] = useState<Record<string, number>>({});
  const [exerciciosCountByTreinoId, setExerciciosCountByTreinoId] = useState<Record<string, number>>({});
  const [videoByExId, setVideoByExId] = useState<Record<string, string>>({});
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(null);
  const [recordingNow, setRecordingNow] = useState<number>(Date.now());
  const [cameraModal, setCameraModal] = useState<{
    open: boolean;
    sessaoId: string | null;
    exercicio: ExercicioSessaoDetalhe | null;
    facingMode: "user" | "environment";
    previewUrl: string | null;
    recordedBlob: Blob | null;
    mediaStream: MediaStream | null;
    isRecording: boolean;
  }>({
    open: false,
    sessaoId: null,
    exercicio: null,
    facingMode: "environment",
    previewUrl: null,
    recordedBlob: null,
    mediaStream: null,
    isRecording: false,
  });

  const [exerciseVideoDrafts, setExerciseVideoDrafts] = useState<Record<string, {
    sessaoId: string;
    exerciseRowId: string;
    kind: "catalogo" | "temporario" | "personalizado";
    entityId: string;
    existingUrl: string | null;
    uploadedUrl: string | null;
    selectedUrl: string | null;
    saveMode: "SESSION_ONLY" | "UPDATE_OFFICIAL" | null;
    officialChoice: "KEEP_OLD" | "USE_NEW" | null;
  }>>({});

  const startedAtRef = useRef<string | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);

  const turmaById = useMemo(() => {
    const map: Record<string, Turma> = {};
     for (const t of turmas) map[String(t.id)] = t;
      return map;
  }, [turmas]);

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    (async () => {
      const res = await fetch(`${API.BASE_URL}/api/exercicios`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;

      const data = await res.json();
      const list = Array.isArray(data) ? data : data.items ?? data.data ?? [];

      const map: Record<string, string> = {};
      for (const e of list) {
        const v = e.videoDemonstrativoUrl ?? e.videoUrl ?? e.video ?? null;
        if (e.id && v) map[String(e.id)] = String(v);
      }
      setVideoByExId(map);
    })();
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    (async () => {
      try {
        const res = await fetch(`${API.BASE_URL}/api/professores`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;

        const data = await res.json().catch(() => ({}));
        const list = Array.isArray(data) ? data : data.items ?? data.data ?? [];

        const map: Record<string, string> = {};

        for (const p of list) {
          const professorId = String(p?.id ?? "").trim();
          const usuarioId = String(p?.usuarioId ?? p?.usuario?.id ?? "").trim();

          const nome =
            p?.usuario?.nome ||
            p?.nome ||
            p?.usuario?.nomeCompleto ||
            "";

          const nomeLimpo = String(nome || "").trim();
          if (!nomeLimpo) continue;

          if (professorId) map[professorId] = nomeLimpo;
          if (usuarioId) map[usuarioId] = nomeLimpo;
        }

        setProfNomeById(map);
      } catch (e) {
        console.warn("[treinos] falha ao carregar /api/professores", e);
      }
    })();
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    const tipoUser = String(usuario?.tipo ?? "").toLowerCase();
    const tipoUsuarioId = String(usuario?.tipoUsuarioId ?? "").trim();

    if (!tipoUsuarioId) return;

    if (tipoUser !== "clube" && tipoUser !== "escolinha") {
      setProfessoresVinculadosIds([]);
      setProfessoresVinculadosNomeById({});
      return;
    }

    (async () => {
      try {
        const res = await fetch(
          `${API.BASE_URL}/api/professores/vinculados?tipo=${encodeURIComponent(tipoUser)}&tipoUsuarioId=${encodeURIComponent(tipoUsuarioId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );

        const txt = await res.text().catch(() => "");

        if (!res.ok) {
          setProfessoresVinculadosIds([]);
          setProfessoresVinculadosNomeById({});
          return;
        }

        const data = txt ? JSON.parse(txt) : [];
        const list = Array.isArray(data) ? data : data.items ?? data.data ?? [];
        const ids: string[] = [];
        const nomeById: Record<string, string> = {};

        for (const p of list) {
          const id =
            String(
              p?.professorId ??
              p?.professor?.id ??
              p?.id ??
              ""
            ).trim();

          if (!id) continue;

          const nome =
            String(
              p?.professor?.usuario?.nome ??
              p?.professor?.nome ??
              p?.usuario?.nome ??
              p?.nome ??
              ""
            ).trim();

          ids.push(id);
          if (nome) nomeById[id] = nome;
        }

        setProfessoresVinculadosIds(Array.from(new Set(ids)));
        setProfessoresVinculadosNomeById(nomeById);
      } catch (e) {
        console.warn("[treinos] erro ao carregar professores vinculados", e);
        setProfessoresVinculadosIds([]);
        setProfessoresVinculadosNomeById({});
      }
    })();
  }, [usuario?.tipo, usuario?.tipoUsuarioId]);

  useEffect(() => {
    if (abaProfessor !== "learning") return;
    carregarMetodologias();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abaProfessor, filtroPublico]);

  useEffect(() => {
    const id = setInterval(() => {
      setClockNow(Date.now());
    }, 1000);

    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!sessaoAbertaExerciciosId) return;

    const sessaoId = sessaoAbertaExerciciosId;

    void consultarTempoAtivoSessao(sessaoId).catch(console.error);

    const intervalo = window.setInterval(() => {
      void consultarTempoAtivoSessao(sessaoId).catch(console.error);
    }, 15000);

    return () => window.clearInterval(intervalo);
  }, [sessaoAbertaExerciciosId]);

  useEffect(() => {
    let alive = true;

    (async () => {
      const token = getToken();
      if (!token) return;

      try {
        const ids = await listarFavoritosTreinosApi();
        if (alive) setTreinosFavoritos(ids);
      } catch (e) {
        console.error("[treinos favoritos] erro ao carregar", e);
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  async function carregarMetodologias() {
    const token = getToken();
    if (!token) {
      setErroMetodologias("Sem token. Faça login novamente.");
      return;
    }

    setLoadingMetodologias(true);
    setErroMetodologias(null);

    try {
      const publicoParam = filtroPublico;

      const r = await fetch(
        `${API.BASE_URL}/api/metodologias/visiveis?publico=${encodeURIComponent(publicoParam)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      const js = await r.json().catch(() => null);
      if (!r.ok) {
        throw new Error(js?.message || js?.error || "Falha ao carregar metodologias.");
      }

      const arr: any[] = Array.isArray(js) ? js : js.items ?? [];

      const normalizadas: MetodologiaCard[] = arr.map((m: any) => ({
        id: String(m.id),
        titulo: m.titulo ?? m.nome ?? "Metodologia",
        descricao: m.descricao ?? null,
        capaUrl: m.capaUrl ?? m.logoUrl ?? m.imagemUrl ?? null,
        publicoAlvo: m.publicoAlvo ?? "AMBOS",
        nivel: m.nivel ?? null,
        tipo: m.tipo ?? null,
        totalSemanas: Number(m.totalSemanas ?? 0),
        videoCount: Number(m.videoCount ?? m._count?.itensVideo ?? 0),
        treinoCount: Number(m.treinoCount ?? m._count?.itensTreino ?? 0),
        totalAssinantes: Number(m.totalAssinantes ?? m._count?.assinantes ?? 0),
        mediaAvaliacao: Number(m.mediaAvaliacao ?? 0),
        notaCount: Number(m.totalReviews ?? m.notaCount ?? 0),
        totalReviews: Number(m.totalReviews ?? m.notaCount ?? 0),
        pontos: Number(m.pontosTotal ?? m.pontos ?? m.pontuacao ?? 0),
        criadorNome:
          m.criadorNome ??
          m.autor?.nome ??
          m.criador?.nome ??
          m.professor?.nome ??
          m.usuarioCriador?.nome ??
          null,
      }));

      const detalhadas = await Promise.all(
        normalizadas.map(async (card) => {
          try {
            const rr = await fetch(
              `${API.BASE_URL}/api/metodologias/${encodeURIComponent(card.id)}/detalhe`,
              { headers: { Authorization: `Bearer ${token}` } }
            );

            const jj = await rr.json().catch(() => null);
            if (!rr.ok || !jj) return card;

            let pontosTotal = Number(jj.pontosTotal ?? 0);

            if (!pontosTotal && Array.isArray(jj.itens)) {
              pontosTotal = jj.itens
                .filter((it: any) => it?.publicado !== false)
                .reduce((acc: number, it: any) => acc + Number(it?.pontos ?? 0), 0);
            }

            const itens = Array.isArray(jj.itens) ? jj.itens : [];
            const videoCount = itens.filter((it: any) => String(it?.tipo).toUpperCase() === "VIDEO" && it?.publicado !== false).length;
            const treinoCount = itens.filter((it: any) => String(it?.tipo).toUpperCase() === "TREINO" && it?.publicado !== false).length;
            const nomeCriador =
              jj?.criadorNome ??
              jj?.criadorUsuario?.nome ??
              jj?.criadorUsuario?.nomeDeUsuario ??
              jj?.autor?.nome ??
              jj?.autor?.nomeDeUsuario ??
              jj?.professor?.nome ??
              jj?.clube?.nome ??
              jj?.escolinha?.nome ??
              null;

            const mediaAvaliacao = Number(
              jj.mediaAvaliacao ?? jj.media ?? jj.notaMedia ?? card.mediaAvaliacao ?? 0
            );

            const totalReviews = Number(
              jj.totalReviews ?? jj.totalAvaliacoes ?? jj.notaCount ?? card.totalReviews ?? 0
            );

            return {
              ...card,
              criadorNome: card.criadorNome || (nomeCriador ? String(nomeCriador) : null),
              pontos: Number.isFinite(pontosTotal) ? pontosTotal : card.pontos,
              capaUrl: jj.capaUrl ?? card.capaUrl,
              videoCount: videoCount || card.videoCount,
              treinoCount: treinoCount || card.treinoCount,
              mediaAvaliacao: Number.isFinite(mediaAvaliacao) ? mediaAvaliacao : (card.mediaAvaliacao ?? 0),
              totalReviews: Number.isFinite(totalReviews) ? totalReviews : (card.totalReviews ?? 0),
            };
          } catch (e: any) {
            console.warn("Erro ao detalhar metodologia", card.id, e);
            return card;
          }
        })
      );

      setMetodologias(detalhadas);
    } catch (e: any) {
      setErroMetodologias(e?.message || "Erro ao carregar metodologias.");
      setMetodologias([]);
    } finally {
      setLoadingMetodologias(false);
    }
  }

  function manterVideoAntigo() {
    if (!cameraModal.exercicio) return;

    const key = getExerciseVideoKey(cameraModal.exercicio);
    const nomeExercicio =
      cameraModal.exercicio.nome ||
      cameraModal.exercicio.exercicio?.nome ||
      cameraModal.exercicio.exercicioTemporario?.nome ||
      cameraModal.exercicio.exercicioPersonalizado?.nome ||
      "este exercício";

    setExerciseVideoDrafts((prev) => {
      const current = prev[key];
      if (!current) return prev;

      return {
        ...prev,
        [key]: {
          ...current,
          selectedUrl: current.existingUrl,
          officialChoice: "KEEP_OLD",
        },
      };
    });

    toast.error(`Você escolheu manter o vídeo atual de ${nomeExercicio}. A decisão será aplicada ao finalizar o treino.`);
    fecharCameraModal();
  }

  function usarVideoNovoComoOficial() {
    if (!cameraModal.exercicio) return;

    const key = getExerciseVideoKey(cameraModal.exercicio);
    const nomeExercicio =
      cameraModal.exercicio.nome ||
      cameraModal.exercicio.exercicio?.nome ||
      cameraModal.exercicio.exercicioTemporario?.nome ||
      cameraModal.exercicio.exercicioPersonalizado?.nome ||
      "este exercício";

    setExerciseVideoDrafts((prev) => {
      const current = prev[key];
      if (!current) return prev;

      return {
        ...prev,
        [key]: {
          ...current,
          selectedUrl: current.uploadedUrl,
          officialChoice: "USE_NEW",
        },
      };
    });

    toast.error(`Você escolheu atualizar o vídeo oficial de ${nomeExercicio}. A atualização será aplicada ao finalizar o treino.`);
    fecharCameraModal();
  }

  async function uploadExerciseExecutionVideo(blob: Blob) {
    const token = getToken();
    const formData = new FormData();
    formData.append(
      "file",
      new File([blob], `execucao-${Date.now()}.webm`, { type: "video/webm" })
    );

    const res = await fetch(`${API.BASE_URL}/api/treinos/upload-execucao-video`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(data?.message || "Erro ao enviar vídeo.");
    }

    return data as { ok: true; url: string };
  }

  async function confirmarVideoGravado(saveMode: "SESSION_ONLY" | "UPDATE_OFFICIAL") {
    if (!cameraModal.exercicio || !cameraModal.recordedBlob || !cameraModal.sessaoId) return;

    const entity = getExerciseEntityInfo(cameraModal.exercicio);

    const entityFallback = entity ?? {
      kind: "catalogo" as const,
      entityId: "",
    };

    try {
      const uploaded = await uploadExerciseExecutionVideo(cameraModal.recordedBlob);
      const existingUrl = getExistingExerciseVideoUrl(cameraModal.exercicio);
      const key = getExerciseVideoKey(cameraModal.exercicio);
      const nomeExercicio =
        cameraModal.exercicio.nome ||
        cameraModal.exercicio.exercicio?.nome ||
        cameraModal.exercicio.exercicioTemporario?.nome ||
        cameraModal.exercicio.exercicioPersonalizado?.nome ||
        "este exercício";

      setExerciseVideoDrafts((prev) => ({
        ...prev,
        [key]: {
          sessaoId: cameraModal.sessaoId!,
          exerciseRowId: cameraModal.exercicio!.id,
          kind: entityFallback.kind,
          entityId: entityFallback.entityId,
          existingUrl,
          uploadedUrl: uploaded.url,
          selectedUrl:
            saveMode === "SESSION_ONLY"
              ? uploaded.url
              : existingUrl
              ? null
              : uploaded.url,
          saveMode,
          officialChoice:
            saveMode === "SESSION_ONLY"
              ? null
              : existingUrl
              ? null
              : "USE_NEW",
        },
      }));

      if (saveMode === "SESSION_ONLY") {
        toast.success("Vídeo selecionado para salvar só para este treino. Ele será salvo ao finalizar o treino.");
        fecharCameraModal();
        return;
      }

      if (!existingUrl) {
        toast.error(`Vídeo selecionado para virar o vídeo oficial de ${nomeExercicio}. A atualização será aplicada ao finalizar o treino.`);
        fecharCameraModal();
        return;
      }

    } catch (error: any) {
      console.error(error);
      toast.error(error?.message || "Erro ao enviar vídeo.");
    }
  }

  async function abrirCameraParaExercicio(
    sessaoId: string,
    exercicio: ExercicioSessaoDetalhe
  ) {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        toast.error("Seu navegador não suporta acesso à câmera.");
        return;
      }

      if (cameraModal.mediaStream) {
        cameraModal.mediaStream.getTracks().forEach((track) => track.stop());
      }

      if (cameraModal.previewUrl) {
        URL.revokeObjectURL(cameraModal.previewUrl);
      }

      let stream: MediaStream;

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: true,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
      }

      setCameraModal({
        open: true,
        sessaoId,
        exercicio,
        facingMode: "environment",
        previewUrl: null,
        recordedBlob: null,
        mediaStream: stream,
        isRecording: false,
      });

      setTimeout(() => {
        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = stream;
          liveVideoRef.current.play().catch(() => {});
        }
      }, 80);
    } catch (error) {
      console.error(error);
      toast.error("Não foi possível acessar a câmera.");
    }
  }

  function fecharCameraModal() {
    if (cameraModal.mediaStream) {
      cameraModal.mediaStream.getTracks().forEach((track) => track.stop());
    }

    if (cameraModal.previewUrl) {
      URL.revokeObjectURL(cameraModal.previewUrl);
    }

    setRecordingStartedAt(null);
    setRecordingNow(Date.now());

    setCameraModal({
      open: false,
      sessaoId: null,
      exercicio: null,
      facingMode: "environment",
      previewUrl: null,
      recordedBlob: null,
      mediaStream: null,
      isRecording: false,
    });
  }

  async function trocarCamera() {
    const nextFacingMode =
      cameraModal.facingMode === "environment" ? "user" : "environment";

    try {
      if (cameraModal.mediaStream) {
        cameraModal.mediaStream.getTracks().forEach((track) => track.stop());
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacingMode },
        audio: true,
      });

      setCameraModal((prev) => ({
        ...prev,
        facingMode: nextFacingMode,
        mediaStream: stream,
        previewUrl: null,
        recordedBlob: null,
        isRecording: false,
      }));

      setTimeout(() => {
        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = stream;
          liveVideoRef.current.play().catch(() => {});
        }
      }, 80);
    } catch (error) {
      console.error(error);
      toast.error("Não foi possível trocar a câmera.");
    }
  }

  function getSupportedMimeType() {
    const candidates = [
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ];

    for (const type of candidates) {
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }

    return "";
  }

  function iniciarGravacao() {
    if (!cameraModal.mediaStream) return;

    if (cameraModal.previewUrl) {
      URL.revokeObjectURL(cameraModal.previewUrl);
    }

    recordedChunksRef.current = [];

    const mimeType = getSupportedMimeType();

    let recorder: MediaRecorder;

    try {
      recorder = mimeType
        ? new MediaRecorder(cameraModal.mediaStream, { mimeType })
        : new MediaRecorder(cameraModal.mediaStream);
    } catch (e) {
      console.error(e);
      toast.error("Não foi possível iniciar a gravação.");
      return;
    }

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunksRef.current.push(event.data);
      }
    };

    recorder.onstop = () => {
      const finalMimeType = recorder.mimeType || mimeType || "video/webm";

      const blob = new Blob(recordedChunksRef.current, {
        type: finalMimeType,
      });

      if (!blob.size) {
        toast.error("O vídeo gravado ficou vazio. Tente gravar novamente.");
        return;
      }

      const previewUrl = URL.createObjectURL(blob);

      setCameraModal((prev) => ({
        ...prev,
        recordedBlob: blob,
        previewUrl,
        isRecording: false,
      }));

      setRecordingStartedAt(null);
      setRecordingNow(Date.now());

      setTimeout(() => {
        const v = document.querySelector<HTMLVideoElement>(
          `video[src="${previewUrl}"]`
        );

        if (v) {
          v.load();
          v.currentTime = 0;
        }
      }, 100);
    };

    mediaRecorderRef.current = recorder;

    recorder.start(1000);

    setRecordingStartedAt(Date.now());
    setRecordingNow(Date.now());

    setCameraModal((prev) => ({
      ...prev,
      isRecording: true,
      previewUrl: null,
      recordedBlob: null,
    }));
  }

  function pararGravacao() {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;

    if (recorder.state === "recording") {
      recorder.requestData();
      setTimeout(() => {
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
      }, 150);
    }
  }

  function regravarVideo() {
    if (cameraModal.previewUrl) {
      URL.revokeObjectURL(cameraModal.previewUrl);
    }

    setRecordingStartedAt(null);
    setRecordingNow(Date.now());

    setCameraModal((prev) => ({
      ...prev,
      previewUrl: null,
      recordedBlob: null,
      isRecording: false,
    }));

    setTimeout(() => {
      if (liveVideoRef.current && cameraModal.mediaStream) {
        liveVideoRef.current.srcObject = cameraModal.mediaStream;
        liveVideoRef.current.play().catch(() => {});
      }
    }, 80);
  }

  async function consultarTempoAtivoSessao(sessaoId: string) {
    const token = getToken();
    if (!token) return;

    const res = await fetch(
      `${API.BASE_URL}/api/sessoes-turma/${encodeURIComponent(sessaoId)}/tempo`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    if (!res.ok) return;

    const dados = await res.json();

    setTempoSessao((anterior) => ({
      ...anterior,
      [sessaoId]: {
        tempoAtivoMs: Number(dados.tempoAtivoMs ?? 0),
        pausado: Boolean(dados.pausado),
        consultadoEm: Date.now(),
      },
    }));
  }

  async function alternarPausaSessao(sessaoId: string) {
    const token = getToken();
    const estado = tempoSessao[sessaoId];

    if (!token || !estado || alterandoPausaSessaoId) return;

    const acao = estado.pausado ? "retomar" : "pausar";

    setAlterandoPausaSessaoId(sessaoId);

    try {
      const res = await fetch(
        `${API.BASE_URL}/api/sessoes-turma/${encodeURIComponent(sessaoId)}/${acao}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const dados = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(
          dados.message || "Não foi possível alterar a sessão."
        );
      }

      setTempoSessao((anterior) => ({
        ...anterior,
        [sessaoId]: {
          tempoAtivoMs: Number(dados.tempoAtivoMs ?? 0),
          pausado: Boolean(dados.pausado),
          consultadoEm: Date.now(),
        },
      }));

      toast.success(
        dados.pausado ? "Treino pausado." : "Treino retomado."
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Erro ao alterar a sessão."
      );
    } finally {
      setAlterandoPausaSessaoId(null);
    }
  }

  async function finalizarTreinoSessao(sessaoId: string) {
    const token = getToken();

    const res = await fetch(
      `${API.BASE_URL}/api/sessoes-turma/${encodeURIComponent(sessaoId)}/finalizar`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    const js = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(js?.erro || js?.message || "Erro ao finalizar treino.");
      return;
    }

    const pontos = encodeURIComponent(String(js?.pontosAplicadosPorAtleta ?? 0));
    const tempo = encodeURIComponent(
      String(js?.duracaoRealSegundos ?? 0)
    );

    sessionStorage.removeItem(getStartedAtStorageKey(sessaoId));
    startedAtRef.current = null;

    window.location.href =
      `/submissao?sessaoId=${encodeURIComponent(sessaoId)}` +
      `&pontos=${pontos}` +
      `&tempoSeg=${tempo}`;
  }

  async function abrirModalIniciar(sessaoId: string, turmaId?: string) {
    const token = getToken();
    if (!token) return;

    const turmaIdOk = String(turmaId || "").trim();
    if (!turmaIdOk) {
      console.warn("[treinos] turmaId ausente para buscar alunos", { sessaoId, turmaId });
      toast.error("Não consegui identificar a turma dessa sessão. Recarregue a página.");
      return;
    }

    let alunos: AtletaVinculado[] = [];

    try {
      const res = await fetch(`${API.BASE_URL}/api/turmas/${turmaIdOk}/alunos`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!res.ok) {
        console.warn("[treinos] falha ao buscar alunos da turma", turmaIdOk, res.status);
        setAlunosDaSessao([]);
        setPresentesSelecionados([]);
        setModalSessaoId(sessaoId);
        return;
      }

      const data = await res.json();
      const arr = Array.isArray(data?.alunos) ? data.alunos : data;
      const listaBruta = Array.isArray(arr) ? arr : [];
      const lista = listaBruta.filter((a: any) => {
        if (typeof a?.inTurma === "boolean") return a.inTurma === true;

        return Boolean(a?.usuarioId || a?.usuario?.id || a?.atletaId || a?.id);
      });

      alunos = lista
        .map((a: any) => {
          const atletaId = a.atletaId ?? a.id ?? "";
          if (!atletaId) return null;

          const usuarioId = a.usuario?.id ?? a.usuarioId ?? "";
          const nome = a.usuario?.nome ?? a.nome ?? "Atleta";
          const foto = a.usuario?.foto ?? a.foto ?? null;

          return {
            id: String(atletaId),
            usuario: {
              id: String(usuarioId || atletaId),
              nome: String(nome),
              foto,
            },
          } as AtletaVinculado;
        })
        .filter(Boolean) as AtletaVinculado[];

      const vistos = new Set<string>();
      alunos = alunos.filter((a) => {
        const key = String(a.id);
        if (vistos.has(key)) return false;
        vistos.add(key);
        return true;
      });

      setAlunosDaSessao(alunos);
      setPresentesSelecionados(alunos.map((a) => a.id));
      setModalSessaoId(sessaoId);
    } catch (e) {
      console.error("[treinos] erro ao abrir modal de presença:", e);
      setAlunosDaSessao([]);
      setPresentesSelecionados([]);
      setModalSessaoId(sessaoId);
    }
  }

  async function confirmarPresencas() {
    const token = getToken();
    if (!token || !modalSessaoId) return;

    const sessaoId = modalSessaoId;

    try {
      const res = await fetch(
        `${API.BASE_URL}/api/sessoes-turma/${sessaoId}/iniciar`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            presentes: presentesSelecionados,
          }),
        },
      );

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        console.error("[treinos] erro ao iniciar sessão:", res.status, txt);
        toast.error("Não foi possível iniciar esse treino.");
        return;
      }

      const js = await res.json().catch(() => ({}));

      const startedAtValue = js?.startedAt ?? new Date().toISOString();
      startedAtRef.current = startedAtValue;
      sessionStorage.setItem(getStartedAtStorageKey(sessaoId), startedAtValue);

      setModalSessaoId(null);

      setTempoSessao((anterior) => ({
        ...anterior,
        [sessaoId]: {
          tempoAtivoMs: 0,
          pausado: false,
          consultadoEm: Date.now(),
        },
      }));

      setSessaoAbertaExerciciosId(sessaoId);

      await carregarSessoesDeHoje();
      await consultarTempoAtivoSessao(sessaoId);
    } catch (e) {
      console.error("[treinos] erro ao confirmar presenças:", e);
      toast.error("Erro inesperado ao iniciar o treino.");
    }
  }

  async function carregarSessoesDeHoje() {
    const token = getToken();
    if (!token) return;

    try {
      const res = await fetch(
        `${API.BASE_URL}/api/sessoes-turma/minhas?onlyToday=1&onlyTurma=1`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (!res.ok) throw new Error("Falha ao buscar sessões");

      const data = await res.json();
      const items: any[] =
        Array.isArray(data) ? data :
        Array.isArray(data?.items) ? data.items :
        Array.isArray(data?.sessoes) ? data.sessoes :
        [];

      const norm: SessaoDeHoje[] = (items ?? []).map((s: any) => {
        const dataSessao = parseDateSafe(s.data);
        const win = getStartWindowInfo(dataSessao);
        const faltou = s.status === "AGENDADO" && Boolean(win?.isLate);
        const podeIniciar =
          s.status === "AGENDADO" && Boolean(win?.canStart) && !Boolean(win?.isLate);
        const statusVisual: SessaoDeHoje["status"] =
          s.status === "EM_ANDAMENTO"
            ? "em_andamento"
            : s.status === "FINALIZADO"
            ? "finalizada"
            : s.status === "CANCELADO"
            ? "cancelada"
            : faltou
            ? "faltou"
            : "nao_iniciada";

        const persistedStartedAt =
          s.startedAt ??
          s.iniciadoEm ??
          sessionStorage.getItem(getStartedAtStorageKey(String(s.id))) ??
          null;

        return {
          id: String(s.id),
          data: String(s.data),
          treino: s.treino,
          turma: s.turma,
          treinoAgendadoId: s.treinoAgendadoId ?? s.treino?.agendadoId ?? s.agendadoId ?? null,
          exercicios: s.exercicios,
          presencas: s.presencas,
          presentes: s.presentes ?? [],
          presentesNomes: Array.isArray(s.presentesNomes) ? s.presentesNomes : [],
          statusRaw: String(s.status),
          status: statusVisual,
          dataSessao,
          win,
          faltou,
          podeIniciar,
          startedAt: persistedStartedAt,
          duracaoMinutosReal:
            s.duracaoMinutosReal == null ? null : Number(s.duracaoMinutosReal),
          penalidadeAtraso: Boolean(s.penalidadeAtraso),
        };
      });

      setSessoesDeHoje(norm);
      setExerciciosMarcadosBySessao((prev) => {
        const next: Record<string, string[]> = { ...prev };
        norm.forEach((sessao) => {
          const marcados =
            sessao.exercicios
              ?.filter((e: ExercicioSessaoDetalhe) => e.concluido)
              .map((e: ExercicioSessaoDetalhe) => e.id) ?? [];
          if (marcados.length) {
            next[sessao.id] = marcados;
          }
        });
        return next;
      });
    } catch (e) {
      console.error("Erro ao carregar sessões:", e);
    }
  }

  function getStartedAtStorageKey(sessaoId: string) {
    return `treino_startedAt_${sessaoId}`;
  }

  async function excluirSessaoAgendada(sessaoId: string) {
    const confirmou = window.confirm(
      "Deseja realmente excluir esta sessão de treino? Esta ação não poderá ser desfeita."
    );

    if (!confirmou) return;

    const token = getToken();

    if (!token) {
      toast.error("Sessão expirada. Entre novamente.");
      return;
    }

    if (sessaoSalvandoId) return;

    setSessaoSalvandoId(sessaoId);

    try {
      const resposta = await fetch(
        `${API.BASE_URL}/api/sessoes-turma/${encodeURIComponent(sessaoId)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const dados = await resposta.json().catch(() => ({}));

      if (!resposta.ok) {
        throw new Error(
          dados.message ||
          dados.error ||
          "Não foi possível excluir a sessão."
        );
      }

      toast.success("Sessão excluída com sucesso.");

      await carregarSessoesDeHoje();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Erro ao excluir sessão."
      );
    } finally {
      setSessaoSalvandoId(null);
    }
  }

  async function remarcarSessao(
    sessaoId: string,
    dataISO: string,
    hora?: string,
  ) {
    const token = getToken();
    if (!token) return;

    if (!dataISO) {
      toast.error("Escolha uma data para remarcar o treino.");
      return;
    }

    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    const diaSelecionado = new Date(`${dataISO}T00:00:00`);
    if (diaSelecionado < hoje) {
      toast.error("Você não pode remarcar um treino para uma data que já passou.");
      return;
    }

    if (!hora || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
      toast.error("Selecione um horário válido.");
      return;
    }

    const novaDataISO = `${dataISO}T${hora}:00-03:00`;

    const novaData = new Date(novaDataISO);

    if (
      Number.isNaN(novaData.getTime()) ||
      novaData.getTime() < Date.now()
    ) {
      toast.error("Selecione uma data e horário futuros.");
      return;
    }

    const novaTurmaId = editarTurmaBySessaoId[sessaoId];

    const novoTreinoProgramadoId =
      editarTreinoBySessaoId[sessaoId];

    if (!novaTurmaId || !novoTreinoProgramadoId) {
      toast.error("Selecione uma turma e um treino.");
      return;
    }

    if (sessaoSalvandoId) return;

    setSessaoSalvandoId(sessaoId);

    try {
      const res = await fetch(
        `${API.BASE_URL}/api/sessoes-turma/${encodeURIComponent(
          sessaoId,
        )}/remarcar`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            novaDataISO,
            novaTurmaId,
            novoTreinoProgramadoId,
          }),
        },
      );

      const dados = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(
          dados.message ||
          dados.error ||
          "Não foi possível editar o treino."
        );
      }

      toast.success("Treino remarcado com sucesso!");

      setSessaoEmRemarcacaoId(null);
      await carregarSessoesDeHoje();
    } catch (e) {
      console.error("[treinos] erro ao remarcar sessão:", e);

      toast.error(
        e instanceof Error
          ? e.message
          : "Não foi possível editar o treino."
      );
    } finally {
      setSessaoSalvandoId(null);
    }
  }

  async function salvarVideosDaSessao(sessaoId: string) {
    const token = getToken();

    const updates = Object.values(exerciseVideoDrafts).filter(
      (item) =>
        item.sessaoId === sessaoId &&
        item.uploadedUrl &&
        item.saveMode &&
        (
          item.saveMode === "SESSION_ONLY" ||
          (
            item.saveMode === "UPDATE_OFFICIAL" &&
            item.officialChoice &&
            item.selectedUrl
          )
        )
    );

    if (!updates.length) return;

    const res = await fetch(
      `${API.BASE_URL}/api/sessoes-turma/${encodeURIComponent(sessaoId)}/videos-execucao`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ updates }),
      }
    );

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(data?.error || data?.message || "Erro ao salvar vídeos da sessão.");
    }

    setExerciseVideoDrafts((prev) => {
      const next = { ...prev };
      for (const [key, value] of Object.entries(next)) {
        if (value.sessaoId === sessaoId) {
          delete next[key];
        }
      }
      return next;
    });
  }

  async function salvarProgressoSessao(
    sessaoId: string,
    idsInformados?: string[]
  ) {
    const token = getToken();
    if (!token) return;

    const ids =
      idsInformados ??
      exerciciosMarcadosBySessao[sessaoId] ??
      [];

    try {
      await fetch(
        `${API.BASE_URL}/api/sessoes-turma/${encodeURIComponent(
          sessaoId,
        )}/progresso`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ exerciciosConcluidosIds: ids }),
        },
      );
    } catch (e) {
      console.error("Erro ao salvar progresso da sessão:", e);
    }
  }

  useEffect(() => {
    if (abaProfessor === "sessoes") carregarSessoesDeHoje();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abaProfessor, atletasVinculados.length]);

  useEffect(() => {
    if (abaProfessor !== "sessoes") return;

    const atualizar = async () => {
      const emAndamento = sessoesDeHoje.filter(
        (sessao) => sessao.status === "em_andamento"
      );

      await Promise.allSettled(
        emAndamento.map((sessao) =>
          consultarTempoAtivoSessao(sessao.id)
        )
      );
    };

    void atualizar();

    const intervalo = window.setInterval(() => {
      void atualizar();
    }, 15000);

    return () => window.clearInterval(intervalo);
  }, [abaProfessor, sessoesDeHoje]);

  useEffect(() => {
    if (!cameraModal.open) return;
    if (cameraModal.previewUrl) return;
    if (!cameraModal.mediaStream) return;

    const id = setTimeout(() => {
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = cameraModal.mediaStream;
        liveVideoRef.current.play().catch(() => {});
      }
    }, 50);

    return () => clearTimeout(id);
  }, [cameraModal.open, cameraModal.previewUrl, cameraModal.mediaStream]);

  useEffect(() => {
    const usuarioId =
      authContext
        ?.user?.id
        ? String(
            authContext
              .user.id
          )
        : "";

    if (
      !usuarioId ||
      !activeOwnerTipo ||
      !activeOwnerId
    ) {
      setUsuario(
        null
      );

      return;
    }

    setUsuario({
      tipo:
        activeOwnerTipo as
          UsuarioLogado["tipo"],

      usuarioId,

      tipoUsuarioId:
        activeOwnerId,
    });

    /*
    * /perfil/me continua sendo usado
    * somente para obter o nome.
    *
    * NÃO usamos mais a resposta para
    * descobrir o contexto/ID ativo.
    */
    (async () => {
      const token =
        getToken();

      if (!token) {
        return;
      }

      try {
        const r =
          await fetch(
            `${API.BASE_URL}/api/perfil/me`,
            {
              headers: {
                Authorization:
                  `Bearer ${token}`,
              },
            }
          );

        if (!r.ok) {
          return;
        }

        const me =
          await r
            .json()
            .catch(
              () => ({})
            );

        const nome =
          me?.usuario?.nome ||
          me?.nome ||
          me?.professor
            ?.usuario?.nome ||
          me?.professor?.nome ||
          me?.clube?.nome ||
          me?.escolinha?.nome ||
          "";

        setMeuNome(
          String(
            nome ||
            ""
          ).trim()
        );
      } catch {}
    })();
  }, [
    authContext?.user?.id,
    activeContext?.key,
    activeOwnerTipo,
    activeOwnerId,
  ]);

  const listaParaExibir =
    usuario?.tipo === "admin"
      ? treinos
      : treinos;

  const listaOrdenadaParaExibir = useMemo(() => {
    const meuId = String(usuario?.tipoUsuarioId ?? "").trim();

    const getNomeCriador = (t: TreinoProgramado) => {
      const n1 = (Array.isArray(t.criadoresNomes) && t.criadoresNomes[0]) ? t.criadoresNomes[0] : "";
      const n2 = (t as any).criadorNome ?? "";
      const n3 =
        (t.professorId && profNomeById[String(t.professorId)]) ||
        (t.professorId && professoresVinculadosNomeById[String(t.professorId)]) ||
        "";
      return String(n1 || n2 || n3 || "—").trim();
    };

    const isMeuTreino = (t: TreinoProgramado) => {
      if (!meuId) return false;

      const donoIds = [t.professorId, t.clubeId, t.escolinhaId].map((x) => String(x ?? "").trim());
      const souDono = donoIds.includes(meuId);

      const souColab =
        Array.isArray(t.professoresIds) &&
        t.professoresIds.map(String).includes(meuId);

      return souDono || souColab;
    };

    const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });

    return [...(listaParaExibir ?? [])].sort((a, b) => {
      const aMine = isMeuTreino(a);
      const bMine = isMeuTreino(b);

      if (aMine !== bMine) return aMine ? -1 : 1;

      const na = getNomeCriador(a);
      const nb = getNomeCriador(b);
      const byOwner = collator.compare(na, nb);
      if (byOwner !== 0) return byOwner;

      return collator.compare(String(a.nome ?? ""), String(b.nome ?? ""));
    });
  }, [listaParaExibir, usuario?.tipoUsuarioId, profNomeById, professoresVinculadosNomeById]);

  const totalTreinosExibidos = useMemo(() => listaOrdenadaParaExibir.length, [listaOrdenadaParaExibir]);

  const totalExerciciosExibidos = useMemo(() => {
    return (listaOrdenadaParaExibir || []).reduce((acc, t) => {
      const n = Number(exerciciosCountByTreinoId[t.id] ?? t.exercicios?.length ?? 0);
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0);
  }, [listaOrdenadaParaExibir, exerciciosCountByTreinoId]);

  const usuarioReady = useMemo(() => {
    const tipoOk = String(usuario?.tipo ?? tipo ?? "").trim().toLowerCase();
    const idOk = String(usuario?.tipoUsuarioId ?? "").trim();
    return { tipoOk, idOk, ready: !!tipoOk && !!idOk };
  }, [usuario?.tipo, usuario?.tipoUsuarioId, tipo]);

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    if (!usuarioReady.ready) return;

    const url =
      `${API.BASE_URL}/api/treinosprogramados` +
      `?onlyMine=true` +
      `&incluirColabs=1` +
      `&order=desc` +
      `&limit=200`;

    const headers = {
      Authorization:
        `Bearer ${token}`,
    };
     const run =
        async () => {
          try {

        const r = await fetch(url, { headers });

        if (!r.ok) {
          const txt = await r.text().catch(() => "");
          throw new Error(
            `/api/treinosprogramados: ${r.status} ${txt}`
          );
        }

        const jsonTreinos = await r.json().catch(() => ({}));
        const arr = Array.isArray(jsonTreinos)
          ? jsonTreinos
          : (jsonTreinos?.items ?? jsonTreinos?.data ?? []);

        const normTreinos: TreinoProgramado[] = (Array.isArray(arr) ? arr : []).map((tr: any) => {
          const criadoresArr = Array.isArray(tr?.criadores) ? tr.criadores : [];
          const ids = getOwnerIdsFromTreino(tr);

          const criadorNomePrincipal =
            tr?.autor?.nome ||
            tr?.professor?.usuario?.nome ||
            tr?.professor?.nome ||
            (tr?.professorId ? profNomeById[String(tr.professorId)] : undefined) ||
            tr?.criador?.nome ||
            tr?.criadorNome ||
            tr?.clube?.nome ||
            tr?.escolinha?.nome ||
            tr?.escola?.nome ||
            (criadoresArr[0]?.nome ? String(criadoresArr[0].nome) : undefined) ||
            undefined;

          const criadorTipoRaw = String(tr?.criadorTipo ?? tr?.creatorType ?? tr?.criador?.tipo ?? "").toLowerCase();
          const criadorTipo: TreinoProgramado["criadorTipo"] =
            ids.professorId ? "professor"
            : ids.clubeId ? "clube"
            : ids.escolinhaId ? "escolinha"
            : criadorTipoRaw === "professor" ? "professor"
            : criadorTipoRaw === "clube" ? "clube"
            : criadorTipoRaw === "escolinha" ? "escolinha"
            : criadorTipoRaw === "escola" ? "escola"
            : criadorTipoRaw === "admin" ? "admin"
            : "desconhecido";

          const colaboradoresRaw =
            tr?.professores ||
            tr?.colaboradores ||
            tr?.professoresTreino ||
            tr?.treinosParticipando ||
            tr?.treinosParticipandoProfessor ||
            tr?.professoresIds ||
            [];

          const professoresIdsFromRaw: string[] = Array.from(
            new Set(
              (Array.isArray(colaboradoresRaw) ? colaboradoresRaw : [])
                .map((p: any) =>
                  String(
                    p?.professorId ??
                    p?.professor?.id ??
                    p?.participanteId ??
                    p?.userId ??
                    p?.id ??
                    p ??
                    "",
                  ).trim(),
                )
                .filter(Boolean),
            ),
          );

          const professoresIdsFromCriadores: string[] = Array.from(
            new Set(
              criadoresArr
                .filter((c: any) => String(c?.tipo || "").toLowerCase() === "professor")
                .map((c: any) => String(c?.id || "").trim())
                .filter(Boolean),
            ),
          );

          const professoresIds: string[] = Array.from(
            new Set([...professoresIdsFromRaw, ...professoresIdsFromCriadores].filter(Boolean)),
          );

          const nomesFromIds = professoresIds
            .map((id) => profNomeById[String(id)])
            .map((x) => String(x || "").trim())
            .filter(Boolean);

          const nomesFromCriadores = criadoresArr
            .filter((c: any) => String(c?.tipo || "").toLowerCase() === "professor")
            .map((c: any) => String(c?.nome || "").trim())
            .filter(Boolean);

          const colaboradoresNomes: string[] = Array.from(
            new Set(
              [
                ...(Array.isArray(colaboradoresRaw) ? colaboradoresRaw : [])
                  .map((p: any) => p?.usuario?.nome ?? p?.nome ?? p?.professor?.usuario?.nome ?? p?.professor?.nome ?? "")
                  .map((x: any) => String(x || "").trim())
                  .filter(Boolean),
                ...nomesFromIds,
                ...nomesFromCriadores,
              ].filter(Boolean),
            ),
          );

          const meuTipoUsuarioId = usuarioReady.idOk;
          const souDono =
            String(ids.professorId ?? "") === meuTipoUsuarioId ||
            String(ids.escolinhaId ?? "") === meuTipoUsuarioId ||
            String(ids.clubeId ?? "") === meuTipoUsuarioId;

          const souColaborador = professoresIds.includes(meuTipoUsuarioId);
          const incluirMeuNome = Boolean(meuNome) && (souDono || souColaborador);
          const normalizarNome = (s: any) => String(s || "").trim().toLowerCase();

          const listaBruta = [
            criadorNomePrincipal,
            ...(incluirMeuNome ? [meuNome] : []),
            ...colaboradoresNomes,
          ]
            .map((x) => String(x || "").trim())
            .filter(Boolean);

          const criadoresNomes = Array.from(
            new Map(listaBruta.map((n) => [normalizarNome(n), n])).values(),
          );

          const professorIdFix =
            ids.professorId ||
            pickFirstId(tr, ["professorId", "professor_id", "ProfessorId", "criadorProfessorId"]) ||
            pickFirstId(tr?.professor, ["id", "professorId", "usuarioId"]) ||
            pickFirstId(tr?.criador, ["professorId", "usuarioId"]) ||
            undefined;

          const escolinhaIdFix =
            ids.escolinhaId ||
            pickFirstId(tr, ["escolinhaId", "escolinha_id", "EscolinhaId", "criadorEscolinhaId"]) ||
            pickFirstId(tr?.escolinha, ["id", "escolinhaId"]) ||
            pickFirstId(tr?.criador, ["escolinhaId"]) ||
            undefined;

          const clubeIdFix =
            ids.clubeId ||
            pickFirstId(tr, ["clubeId", "clube_id", "ClubeId", "criadorClubeId"]) ||
            pickFirstId(tr?.clube, ["id", "clubeId"]) ||
            pickFirstId(tr?.criador, ["clubeId"]) ||
            undefined;

          const toNum = (v: any) => {
            const n = Number(v);
            return Number.isFinite(n) ? n : 0;
          };

          return {
            id: String(tr.id),
            nome: String(tr.nome ?? ""),
            descricao: tr.descricao ?? undefined,
            nivel: String(tr.nivel ?? ""),
            dataAgendada: tr.dataAgendada ?? undefined,
            duracao: typeof tr.duracao === "number" ? tr.duracao : undefined,
            objetivo: tr.objetivo ?? undefined,
            dicas: Array.isArray(tr.dicas) ? tr.dicas : [],
            professorId: professorIdFix,
            escolinhaId: escolinhaIdFix,
            clubeId: clubeIdFix,
            pontuacao: toNum(tr.pontuacao ?? 0),
            professoresIds,
            criadoresNomes,
            criadorTipo,
            sessaoTreinoId: tr?.sessaoTreinoId ?? null,
            sessaoTreino: tr?.sessaoTreino ?? null,
            sessaoTreinoNome:
              tr?.sessaoTreinoNome ??
              tr?.sessaoTreino?.nome ??
              null,
            exercicios: (Array.isArray(tr.exercicios) ? tr.exercicios : []).map((ex: any) => ({
              id: String(
                ex?.exercicio?.id ??
                ex?.exercicioTemporario?.id ??
                ex?.exercicioPersonalizado?.id ??
                ex?.id ??
                ""
              ),
              nome: String(
                ex?.exercicio?.nome ??
                ex?.exercicioTemporario?.nome ??
                ex?.exercicioPersonalizado?.nome ??
                ex?.nome ??
                ""
              ),
              repeticoes: ex?.repeticoes ?? null,
              series: ex?.series ?? null,
              duracao: ex?.duracao ?? null,
              descanso: ex?.descanso ?? null,
            })),
          };
        });

        setTreinos(normTreinos);

        try {
          const ids = normTreinos.map((t) => t.id).filter(Boolean);
          if (ids.length) {
            const statsRes = await fetch(
              `${API.BASE_URL}/api/treinos/programados/stats?ids=${encodeURIComponent(ids.join(","))}`,
              { headers }
            );

            if (statsRes.ok) {
              const statsJson = await statsRes.json().catch(() => ({}));
              setRealizadoCountByTreinoId(statsJson?.realizadoCountByTreinoId ?? {});
              setExerciciosCountByTreinoId(statsJson?.exerciciosCountByTreinoId ?? {});
            } else {
              setRealizadoCountByTreinoId({});
              setExerciciosCountByTreinoId({});
            }
          } else {
            setRealizadoCountByTreinoId({});
            setExerciciosCountByTreinoId({});
          }
        } catch {
          setRealizadoCountByTreinoId({});
          setExerciciosCountByTreinoId({});
        }

        if (
          ["professor", "admin", "escola", "escolinha", "clube"].includes(String(usuarioReady.tipoOk || "").toLowerCase())
        ) {
          carregarAtletasVinculados();
          carregarTurmas();
        }
      } catch (e) {
        console.error(e);
        setTreinos([]);
      }
    };

    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    usuarioReady.ready,
    usuarioReady.idOk,
    usuarioReady.tipoOk,
    meuNome,
    profNomeById,
    professoresVinculadosIds,
    activeContext?.key,
    activeOwnerId,
    activeOwnerTipo,
  ]);

  useEffect(() => {
    if (abaProfessor === "sessoes") {
      carregarSessoesDeHoje();
    }
  }, [abaProfessor]);

  useEffect(() => {
    if (!recordingStartedAt) return;

    const id = setInterval(() => {
      setRecordingNow(Date.now());
    }, 500);

    return () => clearInterval(id);
  }, [recordingStartedAt]);

  async function carregarAtletasVinculados() {
    const token = getToken();
    if (!token) return;

    const tipoUsuarioIdRaw =
      activeOwnerId;

    if (!tipoUsuarioIdRaw) {
      console.warn("[treinos] sem tipoUsuarioId para carregar atletas vinculados");
      return;
    }

    try {
      const url = `${API.BASE_URL}/api/treinos/atletas-vinculados?tipoUsuarioId=${encodeURIComponent(
        tipoUsuarioIdRaw,
      )}`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!res.ok) {
        throw new Error(`/treinos/atletas-vinculados: ${res.status}`);
      }

      const data = await res.json();
      const items = Array.isArray(data) ? data : data.items ?? [];
      const norm: AtletaVinculado[] = items.map((a: any) => ({
        id: a.id,
        usuario: {
          id: a.usuario?.id ?? a.usuarioId ?? "",
          nome: a.usuario?.nome ?? a.nome ?? "Atleta",
          foto: a.usuario?.foto ?? a.foto ?? null,
        },
      }));

      setAtletasVinculados(norm);
    } catch (e) {
      console.error(e);
      setAtletasVinculados([]);
    }
  }

  async function carregarTurmas() {
    const token = getToken();
    if (!token) return;

    const tipoUsuarioIdRaw =
      activeOwnerId;

    if (!tipoUsuarioIdRaw) {
      console.warn("[treinos] sem tipoUsuarioId para carregar turmas");
      return;
    }

    const headers = { Authorization: `Bearer ${token}` };

    const urls = [
      `${API.BASE_URL}/api/turmas/minhas?tipoUsuarioId=${encodeURIComponent(
        tipoUsuarioIdRaw,
      )}`,
      `${API.BASE_URL}/api/treinos/elencos?tipoUsuarioId=${encodeURIComponent(
        tipoUsuarioIdRaw,
      )}`,
      `${API.BASE_URL}/api/elencos?tipoUsuarioId=${encodeURIComponent(
        tipoUsuarioIdRaw,
      )}`,
      `${API.BASE_URL}/api/turmas?tipoUsuarioId=${encodeURIComponent(
        tipoUsuarioIdRaw,
      )}`,
    ];

    for (const url of urls) {
      try {
        const res = await fetch(url, { headers });
        if (!res.ok) {
          console.warn("[treinos] falha ao buscar turmas em", url, res.status);
          if (res.status >= 500) throw new Error(String(res.status));
          continue;
        }

        const data = await res.json();
        const items = Array.isArray(data) ? data : data.items ?? [];

        const norm: Turma[] = items.map((t: any) => {
        const nome = t.nome || t.titulo || "Turma";

        const professorNomeSingular = String(t.professorNome ?? t.professor ?? "").trim();

        const idsRaw =
          t.professorIds ??
          t.professoresIds ??
          t.professoresIdsDaTurma ??
          (Array.isArray(t.professores) ? t.professores.map((p: any) => p?.id ?? p?.professorId) : null) ??
          (Array.isArray(t.professoresTurma)
            ? t.professoresTurma.map((p: any) =>
                p?.professorId ??
                p?.professor?.id ??
                p?.Professor?.id ??
                ""
              )
            : null) ??
          [];

        const professorIds = Array.from(
          new Set((Array.isArray(idsRaw) ? idsRaw : []).map((x: any) => String(x || "")).filter(Boolean))
        );

        const nomesRaw =
          t.professorNomes ??
          t.professoresNomes ??
          (Array.isArray(t.professores)
            ? t.professores.map((p: any) => p?.nome ?? p?.usuario?.nome)
            : null) ??
          (Array.isArray(t.professoresTurma)
            ? t.professoresTurma.map((p: any) =>
                p?.professor?.usuario?.nome ??
                p?.professor?.nome ??
                p?.usuario?.nome ??
                p?.nome ??
                ""
              )
            : null) ??
          [];

        const professorNomesDireto = (Array.isArray(nomesRaw) ? nomesRaw : [])
          .map((x: any) => String(x || "").trim())
          .filter(Boolean);

        const nomesFromIds = professorIds
          .map((id) => profNomeById[String(id)])
          .map((x) => String(x || "").trim())
          .filter(Boolean);

        const splitNomes = (v: any) =>
          String(v || "")
            .split(",")
            .map((x) => String(x || "").trim())
            .filter(Boolean);

        const professorNomes = Array.from(
          new Set(
            [
              ...splitNomes(professorNomeSingular),
              ...professorNomesDireto,
              ...nomesFromIds,
            ]
              .map((x) => String(x || "").trim())
              .filter(Boolean),
          ),
        );

        const atletaIds = Array.from(
          new Set(
            (Array.isArray(t.atletaIds) ? t.atletaIds : [])
              .map((x: any) => String(x || "").trim())
              .filter(Boolean)
          )
        );

        return {
          id: String(t.id),
          nome: String(nome),
          atletaIds,
          professorIds,
          professorNomes,
          professorNome: professorNomes[0] ?? null,
        };
      });

      setTurmas(norm);
      return;

      } catch (e) {
        console.error("[treinos] erro ao carregar turmas de", url, e);
      }
    }

    setTurmas([]);
  }

  function getNomeExercicioCamera(ex: ExercicioSessaoDetalhe | null) {
    if (!ex) return "Exercício";

    return (
      ex.nome ||
      ex.exercicio?.nome ||
      ex.exercicioTemporario?.nome ||
      ex.exercicioPersonalizado?.nome ||
      "Exercício"
    );
  }

  async function deletarTreinoProgramado(treinoId: string) {
    const token = getToken();
    if (!token) return;

    if (!window.confirm("Tem certeza que deseja excluir este treino?")) return;

    const res =
      await fetch(
        `${API.BASE_URL}/api/treinosprogramados/${encodeURIComponent(
          treinoId
        )}`,
        {
          method:
            "DELETE",

          headers: {
            Authorization:
              `Bearer ${token}`,
          },
        }
      );

    const js = await res.json().catch(() => ({}));

    if (!res.ok) {
      toast.error(js?.message || "Não foi possível excluir o treino.");
      return;
    }

    setTreinos((prev) => prev.filter((t) => t.id !== treinoId));
    toast.success("Treino excluído com sucesso!");
  }

  function isTreinoMeuDeVerdade(t: TreinoProgramado, user: UsuarioLogado | null) {
    const meuTipo = String(user?.tipo ?? "").toLowerCase();
    const meuTipoUsuarioId = String(user?.tipoUsuarioId ?? "").trim();
    const meuUsuarioId = String(user?.usuarioId ?? "").trim();

    if (!meuTipo) return false;

    const meusIds = Array.from(new Set([meuTipoUsuarioId, meuUsuarioId].filter(Boolean)));
    const tProfessorId = String(t.professorId ?? "").trim();
    const tClubeId = String(t.clubeId ?? "").trim();
    const tEscolinhaId = String(t.escolinhaId ?? "").trim();
    const souDono =
      (meuTipo === "professor" && meusIds.includes(tProfessorId)) ||
      (meuTipo === "clube" && meusIds.includes(tClubeId)) ||
      ((meuTipo === "escolinha" || meuTipo === "escola") && meusIds.includes(tEscolinhaId));

    const souColaborador =
      Array.isArray(t.professoresIds) &&
      t.professoresIds.map(String).some((id) => meusIds.includes(String(id).trim()));
    const adminPodeTudo = meuTipo === "admin";

    return adminPodeTudo || souDono || souColaborador;
  }

  function isTreinoFavorito(treinoId?: string | null) {
    if (!treinoId) return false;
    return treinosFavoritos.includes(String(treinoId));
  }

  async function toggleTreinoFavorito(treinoId?: string | null) {
    if (!treinoId) return;

    const id = String(treinoId);
    const estavaFavorito = isTreinoFavorito(id);

    setTreinosFavoritos((prev) =>
      estavaFavorito
        ? prev.filter((item) => item !== id)
        : Array.from(new Set([...prev, id]))
    );

    try {
      const result = await alternarFavoritoTreinoApi(id);
      const resultId = String(result.treinoProgramadoId || result.id || id);

      setTreinosFavoritos((prev) => {
        const semAtual = prev.filter((item) => item !== resultId);
        return result.favorito ? [...semAtual, resultId] : semAtual;
      });
    } catch (e: any) {
      setTreinosFavoritos((prev) =>
        estavaFavorito
          ? Array.from(new Set([...prev, id]))
          : prev.filter((item) => item !== id)
      );

      toast.error(e?.message || "Erro ao atualizar favorito.");
    }
  }

  function BotaoFavoritoTreino({ treinoId }: { treinoId: string }) {
    const favorito = isTreinoFavorito(treinoId);

    return (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleTreinoFavorito(treinoId);
        }}
        className={`p-2 rounded-lg border ${
          favorito
            ? "border-amber-300 bg-amber-50 text-amber-600 hover:bg-amber-50"
            : "border-slate-300 bg-white text-slate-500 hover:bg-gray-50"
        }`}
        title={favorito ? "Remover dos favoritos" : "Adicionar aos favoritos"}
      >
        <StarIcon
          className="w-4 h-4"
          fill={favorito ? "currentColor" : "none"}
        />
      </button>
    );
  }

  const meusTreinosLista = useMemo(() => {
    if (!usuario) return [];
    if (String(usuario.tipo).toLowerCase() === "admin") return listaOrdenadaParaExibir;
    return (listaOrdenadaParaExibir || []).filter((t) => isTreinoMeuDeVerdade(t, usuario));
  }, [listaOrdenadaParaExibir, usuario]);

  const treinosVinculadosLista = useMemo(() => {
    if (!usuario) return [];
    if (String(usuario.tipo).toLowerCase() === "admin") return [];
    return (listaOrdenadaParaExibir || []).filter((t) => !isTreinoMeuDeVerdade(t, usuario));
  }, [listaOrdenadaParaExibir, usuario]);

  const listaOrdenadaParaExibirFiltrada = useMemo(() => {
    if (filtroTreinosFavoritos !== "FAVORITOS") return listaOrdenadaParaExibir;

    return listaOrdenadaParaExibir.filter((t) => isTreinoFavorito(t.id));
  }, [listaOrdenadaParaExibir, filtroTreinosFavoritos, treinosFavoritos]);

  const meusTreinosListaFiltrada = useMemo(() => {
    if (filtroTreinosFavoritos !== "FAVORITOS") return meusTreinosLista;

    return meusTreinosLista.filter((t) => isTreinoFavorito(t.id));
  }, [meusTreinosLista, filtroTreinosFavoritos, treinosFavoritos]);

  const treinosVinculadosListaFiltrada = useMemo(() => {
    if (filtroTreinosFavoritos !== "FAVORITOS") return treinosVinculadosLista;

    return treinosVinculadosLista.filter((t) => isTreinoFavorito(t.id));
  }, [treinosVinculadosLista, filtroTreinosFavoritos, treinosFavoritos]);

  const totalTreinosExibidosFiltrado = useMemo(() => {
    if (String(usuario?.tipo || "").toLowerCase() === "admin") {
      return listaOrdenadaParaExibirFiltrada.length;
    }

    return meusTreinosListaFiltrada.length + treinosVinculadosListaFiltrada.length;
  }, [
    usuario?.tipo,
    listaOrdenadaParaExibirFiltrada,
    meusTreinosListaFiltrada,
    treinosVinculadosListaFiltrada,
  ]);

  const renderTreinoCard = (treino: TreinoProgramado) => {
    const podeEditar =
      podeCriarTreino &&
      isTreinoMeuDeVerdade(
        treino,
        usuario
      );
    const meuId = String(usuario?.tipoUsuarioId || usuario?.usuarioId || "").trim();
    const souDono =
      (String(usuario?.tipo || "").toLowerCase() === "professor" && String(treino.professorId || "").trim() === meuId) ||
      (String(usuario?.tipo || "").toLowerCase() === "clube" && String(treino.clubeId || "").trim() === meuId) ||
      ((String(usuario?.tipo || "").toLowerCase() === "escolinha" || String(usuario?.tipo || "").toLowerCase() === "escola") &&
        String(treino.escolinhaId || "").trim() === meuId);

    const souColaborador =
      Array.isArray(treino.professoresIds) &&
      treino.professoresIds.map(String).some((id) => String(id).trim() === meuId);

    const papelNoTreino =
      String(usuario?.tipo || "").toLowerCase() === "professor"
        ? (souColaborador && !souDono ? "Colaborador" : (souDono ? "Criador" : null))
        : (souDono ? "Criador" : null);

    return (
      <div key={treino.id} className="bg-white p-4 rounded-xl shadow-sm border">
        <div className="flex items-start justify-between gap-3">
          <h4
            className="font-bold text-lg text-green-800 cursor-pointer hover:underline"
            onClick={() => navigate(`/treinos/unico?programadoId=${treino.id}`)}
            title="Abrir detalhes do treino"
          >
            {treino.nome}
          </h4>

          <div className="flex flex-col items-end gap-1">
            {papelNoTreino && (
              <span className="px-2 py-0.5 rounded-full bg-gray-50 border border-gray-200 text-gray-700 text-xs">
                {papelNoTreino}
              </span>
            )}

            {typeof treino.pontuacao === "number" && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                +{treino.pontuacao} pts
              </span>
            )}
          </div>
        </div>

        <div className="mt-2 text-sm text-gray-700">
          <strong>Nível:</strong> {treino.nivel || "—"}
        </div>

        {(treino as any).sessaoTreinoNome || (treino as any).sessaoTreino?.nome ? (
          <div className="mt-1 text-xs text-gray-600">
            <strong>Sessão:</strong>{" "}
            {(treino as any).sessaoTreinoNome || (treino as any).sessaoTreino?.nome}
          </div>
        ) : null}

        <div className="mt-2 flex items-center justify-between gap-2">
        <div className="text-xs text-gray-500">
          Clique no nome do treino para ver os detalhes completos.
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          <BotaoFavoritoTreino treinoId={treino.id} />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();

              setTreinoCompartilhar(
                treino
              );
            }}
            className="
              p-2
              rounded-lg
              border
              hover:bg-green-50
            "
            title="Compartilhar treino"
          >
            <Share2
              className="
                w-4
                h-4
                text-green-800
              "
            />
          </button>

          {podeEditar && (
            <>
              <button
                className="p-2 rounded-lg border hover:bg-gray-50"
                title="Editar treino"
                onClick={() => {
                  sessionStorage.setItem("treino_returnTo", window.location.pathname + window.location.search);

                  navigate(
                    `/admin/treinos/create?id=${encodeURIComponent(treino.id)}&returnTo=${encodeURIComponent(
                      window.location.pathname + window.location.search
                    )}`
                  );
                }}
              >
                <Pencil className="w-4 h-4 text-green-800" />
              </button>

              <button
                className="p-2 rounded-lg border hover:bg-red-50"
                title="Excluir treino"
                onClick={() => deletarTreinoProgramado(treino.id)}
              >
                <Trash2 className="w-4 h-4 text-red-600" />
              </button>
            </>
          )}
        </div>
      </div>
      </div>
    );
  };

  const isGestor =
    podeCriarTreino;

  return (
    <div className="min-h-screen bg-neutral-50 pb-24">
      <div className="mx-auto w-full max-w-3xl lg:max-w-4xl px-3 sm:px-4">
        <div className="max-w-3xl mx-auto px-4 pt-3">
          <HealthBanner />
        </div>

        <div className="sticky top-0 z-20 -mx-3 sm:mx-0 bg-neutral-50/90 backdrop-blur px-3 sm:px-0 pt-3 pb-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              {isGestor ? (
                <div className="w-full min-w-0">
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 [-webkit-overflow-scrolling:touch] sm:overflow-visible sm:pb-0">
                    <button
                      type="button"
                      onClick={() => setAbaProfessor("exercicios")}
                      className={`shrink-0 px-3 py-2 rounded-lg border text-xs sm:text-sm min-w-[130px] sm:min-w-0 ${
                        abaProfessor === "exercicios"
                          ? "bg-green-800 text-white border-green-900"
                          : "bg-white text-gray-800 border-gray-200"
                      }`}
                    >
                      Meus Exercícios
                    </button>

                    <button
                      onClick={() => setAbaProfessor("criar")}
                      className={`shrink-0 px-3 py-2 rounded-lg border text-xs sm:text-sm min-w-[130px] sm:min-w-0 ${
                        abaProfessor === "criar"
                          ? "bg-green-800 text-white border-green-900"
                          : "bg-white text-gray-800 border-gray-200"
                      }`}
                    >
                      Meus Treinos
                    </button>

                    <button
                      onClick={() => setAbaProfessor("sessoes")}
                      className={`shrink-0 px-3 py-2 rounded-lg border text-xs sm:text-sm min-w-[130px] sm:min-w-0 ${
                        abaProfessor === "sessoes"
                          ? "bg-green-800 text-white border-green-900"
                          : "bg-white text-gray-800 border-gray-200"
                      }`}
                    >
                      Treinos de Hoje
                    </button>

                    {FLAGS.LEARNING_ENABLED && (
                      <button
                        onClick={() => navigate("/learning")}
                        className="shrink-0 px-3 py-2 rounded-lg border text-xs sm:text-sm min-w-[130px] sm:min-w-0 bg-white text-gray-800 border-gray-200"
                      >
                        Learning
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-lg font-semibold text-green-900">Treinos</div>
              )}

              <div className="shrink-0 pt-0.5">
                <Link
                  href="/treinos/elenco"
                  aria-label="Ir para o elenco (campo)"
                  title="Elenco (campo)"
                  className="inline-flex items-center justify-center p-2.5 rounded-full bg-white text-green-800 border border-green-200 shadow hover:bg-green-50 focus:outline-none focus:ring-2 focus:ring-green-600"
                >
                  <SoccerFieldIcon className="w-5 h-5" />
                </Link>
              </div>
            </div>

            <div className="w-full flex justify-end pt-1">
              <Link
                href="/perfil/GerenciarAtletas"
                className="inline-flex items-center justify-center px-4 py-2 rounded-full bg-white text-green-800 border border-green-200 shadow hover:bg-green-50 text-xs sm:text-sm whitespace-nowrap min-w-[240px] sm:min-w-[260px]"
                title="Gerenciador de Carreira"
              >
                Gerenciar Atletas
              </Link>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          {abaProfessor === "exercicios" && <MeusExerciciosTab />}

          {false && abaProfessor === "learning" && (
            <div />
          )}

          {abaProfessor === "criar" && (
            <div className="bg-white/90 backdrop-blur rounded-xl shadow-sm border p-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                <h3 className="text-lg font-semibold">
                  {usuario?.tipo === "admin"
                    ? "Todos os Treinos"
                    : "Treinos vinculados a mim"}
                </h3>

                <div className="text-xs text-gray-600">
                  <strong>Treinos:</strong> {totalTreinosExibidosFiltrado} •{" "}
                  <strong>Exercícios:</strong> {totalExerciciosExibidos}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setFiltroTreinosFavoritos((prev) =>
                        prev === "FAVORITOS" ? "TODOS" : "FAVORITOS"
                      )
                    }
                    className={`inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2 font-semibold ${
                      filtroTreinosFavoritos === "FAVORITOS"
                        ? "border-amber-300 bg-amber-50 text-amber-700"
                        : "border-slate-300 bg-white text-slate-700"
                    }`}
                  >
                    <StarIcon
                      className="w-4 h-4"
                      fill={filtroTreinosFavoritos === "FAVORITOS" ? "currentColor" : "none"}
                    />
                    {filtroTreinosFavoritos === "FAVORITOS"
                      ? "Mostrando favoritos"
                      : "Mostrar favoritos"}
                  </button>

                  {podeCriarTreino ? (
                    <button
                      className="bg-green-800 text-white px-4 py-2 rounded-lg"
                      onClick={() => {
                        sessionStorage.setItem(
                          "treino_returnTo",
                          window.location.pathname +
                            window.location.search
                        );

                        navigate(
                          "/treinos/novo"
                        );
                      }}
                    >
                      Criar novo treino
                    </button>
                  ) : null}
                </div>
              </div>

              {(String(usuario?.tipo || "").toLowerCase() === "admin" || meusTreinosListaFiltrada.length > 0) ? (
                <>
                  {String(usuario?.tipo || "").toLowerCase() !== "admin" && (
                    <h4 className="text-sm font-semibold text-green-900 mb-2">
                      Meus treinos
                    </h4>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(String(usuario?.tipo || "").toLowerCase() === "admin"
                      ? listaOrdenadaParaExibirFiltrada
                      : meusTreinosListaFiltrada
                    ).map(renderTreinoCard)}
                  </div>
                </>
              ) : (
                <p className="text-gray-500">
                  {filtroTreinosFavoritos === "FAVORITOS"
                    ? "Nenhum treino favorito encontrado nos seus treinos."
                    : "Você ainda não tem treinos (criador ou colaborador)."}
                </p>
              )}

              {String(usuario?.tipo || "").toLowerCase() !== "admin" && treinosVinculadosListaFiltrada.length > 0 && (
                <div className="mt-6">
                  <h4 className="text-sm font-semibold text-green-900 mb-2">
                    Treinos vinculados
                  </h4>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {treinosVinculadosListaFiltrada.map(renderTreinoCard)}
                  </div>
                </div>
              )}
            </div>
          )}
          {abaProfessor === "sessoes" && (
            <div className="bg-white/90 backdrop-blur rounded-xl shadow-sm border p-4">
              <h3 className="text-lg font-semibold mb-3">Treinos de hoje</h3>

              {!sessoesDeHoje.length ? (
                <p className="text-gray-500">Nenhuma sessão agendada por mim para as minhas turmas/atletas para hoje.</p>
              ) : (
                <ul className="space-y-3">
                  {sessoesDeHoje.map((s: any) => {
                    let labelTempo: string | null = null;

                    if (s.status === "em_andamento") {
                      const estado = tempoSessao[s.id];

                      if (estado) {
                        const tempoMs =
                          estado.tempoAtivoMs +
                          (estado.pausado
                            ? 0
                            : Math.max(0, clockNow - estado.consultadoEm));

                        const totalSec = Math.floor(tempoMs / 1000);

                        const mm = String(Math.floor(totalSec / 60)).padStart(2, "0");
                        const ss = String(totalSec % 60).padStart(2, "0");

                        labelTempo = estado.pausado
                          ? `⏸ Pausado — ${mm}:${ss}`
                          : `⏱ Em andamento — ${mm}:${ss}`;
                      } else {
                        labelTempo = "⏱ Consultando tempo...";
                      }
                    } else if (
                      s.status === "finalizada" &&
                      s.duracaoMinutosReal != null
                    ) {
                      labelTempo = `Duração realizada: ${s.duracaoMinutosReal} min`;
                    }

                    return (
                      <li key={s.id} className="p-3 border rounded-lg shadow-sm">
                        <div className="font-semibold text-green-900">
                          {s.treino?.nome ?? "Treino"}
                        </div>
                        {(() => {
                          const turmaId = String(s.turma?.id ?? "");
                          const turmaLocal = turmaId ? turmaById[turmaId] : null;
                          const nomeTurma = turmaLocal?.nome ?? s.turma?.nome ?? "Turma";
                          const profsFromSessao = Array.from(
                            new Set(
                              (Array.isArray(s.turma?.professores) ? s.turma.professores : [])
                                .map((tp: any) =>
                                  String(
                                    tp?.professor?.usuario?.nome ??
                                    tp?.professor?.nome ??
                                    tp?.usuario?.nome ??
                                    tp?.nome ??
                                    ""
                                  ).trim()
                                )
                                .filter(Boolean)
                            )
                          );

                          const profsFromTurmaLocal = Array.from(
                            new Set(
                              [
                                String(turmaLocal?.professorNome ?? "").trim(),
                                ...(turmaLocal?.professorNomes ?? []).map((x) => String(x || "").trim()),
                              ].filter(Boolean)
                            )
                          );

                          const splitNomes = (v: any) =>
                            String(v || "")
                              .split(",")
                              .map((x) => String(x || "").trim())
                              .filter(Boolean);

                          const uniqByNorm = (arr: string[]) =>
                            Array.from(new Map(arr.map((n) => [normTxt(n), n])).values());

                          const nomesSessao = (Array.isArray(s.turma?.professores) ? s.turma.professores : [])
                            .flatMap((tp: any) =>
                              splitNomes(
                                tp?.professor?.usuario?.nome ??
                                tp?.professor?.nome ??
                                tp?.usuario?.nome ??
                                tp?.nome ??
                                ""
                              )
                            )
                            .filter(Boolean);

                          const baseTurma = (turmaLocal?.professorNomes ?? []).length
                            ? (turmaLocal?.professorNomes ?? [])
                            : [turmaLocal?.professorNome ?? ""];

                          const nomesTurmaLocal = baseTurma
                            .flatMap(splitNomes)
                            .map((x) => String(x || "").trim())
                            .filter(Boolean);

                          const profs = uniqByNorm([...nomesSessao, ...nomesTurmaLocal]).join(", ");

                          return (
                            <div className="text-sm text-gray-600">
                              Turma: {nomeTurma}
                              {profs ? (
                                <span className="text-xs text-gray-500"> • Prof(s): {profs}</span>
                              ) : (
                                <span className="text-xs text-gray-400"> • Sem professor</span>
                              )}
                            </div>
                          );
                        })()}

                        {s.dataSessao && (
                          <div className="text-sm text-gray-500 mt-1 mb-1">
                            Agendado para: {formatarDataBR(s.dataSessao)}
                            {s.win?.hasTime ? ` às ${getHoraHHMM(s.dataSessao)}` : ""}
                          </div>
                        )}

                        {typeof s.treino?.duracao === "number" && (
                          <div className="text-xs text-gray-500 mt-1">
                            Duração programada: {s.treino.duracao} min
                          </div>
                        )}

                        {s.status === "em_andamento" && (
                          <div className="text-sm text-gray-500 mt-1">
                            Exercícios concluídos:{" "}
                            {(
                              exerciciosMarcadosBySessao[s.id] ??
                              (s.exercicios ?? [])
                                .filter((exercicio: any) => exercicio.concluido)
                                .map((exercicio: any) => exercicio.id)
                            ).length}
                            /{(s.exercicios ?? []).length}
                          </div>
                        )}

                        {labelTempo && (
                          <div className="text-xs text-gray-500 mt-1">{labelTempo}</div>
                        )}

                        {s.penalidadeAtraso && s.status === "finalizada" && (
                          <div className="text-xs text-amber-700 mt-1">
                            ⚠ Pontos reduzidos pela metade por atraso.
                          </div>
                        )}

                        {s.status === "finalizada" && Array.isArray((s as any).presentes) && (s as any).presentes.length > 0 && (
                          <div className="mt-2 text-xs text-gray-700">
                            <div className="font-semibold">Presentes:</div>
                            <div className="text-gray-600">
                              {Array.isArray((s as any).presentesNomes) && (s as any).presentesNomes.length
                                ? (s as any).presentesNomes.join(", ")
                                : (s as any).presentes.map((p: any) => p.nome).join(", ")
                              }
                            </div>
                          </div>
                        )}

                        {s.status === "nao_iniciada" && (
                          <button
                            onClick={() => abrirModalIniciar(String(s.id), String((s as any).turma?.id ?? (s as any).turmaId ?? ""))}
                            disabled={!s.podeIniciar}
                            title={
                              s.faltou
                                ? "Sessão expirou e virou falta."
                                : s.win?.hasTime
                                  ? "Liberado 1h antes e expira 1h depois do horário."
                                  : "Liberado apenas na hora do treino."
                            }
                            className={`px-4 py-2 rounded-xl text-sm font-semibold transition mr-2 ${
                              s.podeIniciar ? "bg-green-600 text-white" : "bg-gray-400 text-white cursor-not-allowed"
                            }`}
                          >
                            Iniciar
                          </button>
                        )}

                        <button
                          onClick={() => setSessaoAbertaExerciciosId(String(s.id))}
                          disabled={!(s.status === "em_andamento" || (s.status === "nao_iniciada" && s.podeIniciar))}
                          className={`px-4 py-2 rounded-xl mt-2 text-sm font-semibold transition ${
                            (s.status === "em_andamento" || (s.status === "nao_iniciada" && s.podeIniciar))
                              ? "bg-blue-600 text-white hover:bg-blue-700"
                              : "bg-gray-300 text-gray-600 cursor-not-allowed"
                          }`}
                        >
                          Visualizar Treino
                        </button>

                        {s.status === "nao_iniciada" && (
                          <button
                            type="button"
                            onClick={() => {
                              const sessaoId = String(s.id);

                              const dataSessao = new Date(s.data);

                              const dataLocal = dataSessao.toLocaleDateString("en-CA", {
                                timeZone: "America/Sao_Paulo",
                                year: "numeric",
                                month: "2-digit",
                                day: "2-digit",
                              });

                              const horaLocal = dataSessao.toLocaleTimeString("pt-BR", {
                                timeZone: "America/Sao_Paulo",
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                              });

                              setRemarcarDataBySessaoId((anterior) => ({
                                ...anterior,
                                [sessaoId]: dataLocal,
                              }));

                              setRemarcarHoraBySessaoId((anterior) => ({
                                ...anterior,
                                [sessaoId]: horaLocal,
                              }));

                              setEditarTurmaBySessaoId((anterior) => ({
                                ...anterior,
                                [sessaoId]: String(s.turma?.id ?? ""),
                              }));

                              setEditarTreinoBySessaoId((anterior) => ({
                                ...anterior,
                                [sessaoId]: String(s.treino?.id ?? ""),
                              }));

                              setSessaoAbertaExerciciosId(sessaoId);
                              setSessaoEmRemarcacaoId(sessaoId);
                            }}
                            disabled={sessaoSalvandoId !== null}
                            className="px-4 py-2 rounded-xl mt-2 ml-2 text-sm font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
                          >
                            Editar
                          </button>
                        )}

                        {s.status === "nao_iniciada" && (
                          <button
                            type="button"
                            disabled={sessaoSalvandoId !== null}
                            onClick={() => void excluirSessaoAgendada(String(s.id))}
                            className="px-4 py-2 rounded-xl mt-2 ml-2 text-sm font-semibold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
                          >
                            Excluir
                          </button>
                        )}

                        {s.status === "finalizada" && (
                          <span className="mt-2 inline-block text-emerald-700 font-medium">
                            Finalizado ✓
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {modalSessaoId && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-xl shadow-lg max-w-md w-full p-4 space-y-3">
            <h4 className="text-lg font-semibold">Selecione os presentes</h4>
            <p className="text-sm text-gray-600">
              Marque apenas os atletas que estão presentes para este treino.
            </p>

            <div className="max-h-64 overflow-y-auto border rounded-lg">
              {alunosDaSessao.length === 0 ? (
                <p className="p-3 text-sm text-gray-500">
                  Nenhum aluno encontrado para essa turma.
                </p>
              ) : (
                <ul className="divide-y">
                  {alunosDaSessao.map((aluno: any) => {
                    const id = aluno.id;
                    const nome =
                      aluno.nome ||
                      aluno.usuario?.nome ||
                      "Aluno";

                    const marcado = presentesSelecionados.includes(id);

                    return (
                      <li
                        key={id}
                        className="flex items-center gap-2 px-3 py-2"
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={marcado}
                          onChange={() => {
                            setPresentesSelecionados((prev) =>
                              marcado
                                ? prev.filter((x) => x !== id)
                                : [...prev, id],
                            );
                          }}
                        />
                        <span className="text-sm text-gray-800">
                          {nome}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                className="px-3 py-2 rounded-lg border text-sm"
                onClick={() => {
                  setModalSessaoId(null);
                  setPresentesSelecionados([]);
                }}
              >
                Cancelar
              </button>

              <button
                className="px-3 py-2 rounded-lg bg-emerald-700 text-white text-sm"
                onClick={confirmarPresencas}
                disabled={!presentesSelecionados.length}
              >
                Iniciar treino
              </button>
            </div>
          </div>
        </div>
      )}
      {sessaoAbertaExerciciosId && (() => {
        const sessao = sessoesDeHoje.find(
          (s: any) => s.id === sessaoAbertaExerciciosId,
        );
        if (!sessao) return null;

        const exerciciosSessao: ExercicioSessaoDetalhe[] = Array.isArray(sessao.exercicios)
          ? sessao.exercicios
          : [];

        const exerciciosDoTreino: any[] = Array.isArray(sessao.treino?.exercicios)
          ? (sessao.treino!.exercicios as any[])
          : [];

        const keyOf = (x: any) =>
          x?.exercicioId
            ? `E:${String(x.exercicioId)}`
            : x?.exercicioTemporarioId
              ? `T:${String(x.exercicioTemporarioId)}`
              : x?.exercicioPersonalizadoId
                ? `P:${String(x.exercicioPersonalizadoId)}`
                : `ID:${String(x?.id ?? "")}`;

        const sessaoByKey = new Map<string, ExercicioSessaoDetalhe>();
        for (const se of exerciciosSessao) sessaoByKey.set(keyOf(se), se);

        const exercicios: ExercicioSessaoDetalhe[] =
          exerciciosDoTreino.length > 0
            ? exerciciosDoTreino.map((te: any) => {
                const se = sessaoByKey.get(keyOf(te));
                return {
                  id: se?.id ?? String(te.id),
                  exercicioId: te.exercicioId ?? null,
                  exercicioTemporarioId: te.exercicioTemporarioId ?? null,
                  exercicioPersonalizadoId: te.exercicioPersonalizadoId ?? null,
                  exercicio: te.exercicio ?? null,
                  exercicioTemporario: te.exercicioTemporario ?? null,
                  exercicioPersonalizado: te.exercicioPersonalizado ?? null,
                  repeticoes:
                    te.repeticoes != null
                      ? String(te.repeticoes)
                      : (se?.repeticoes ?? null),

                  series:
                    te.series != null
                      ? Number(te.series)
                      : (se?.series ?? null),

                  duracao:
                    te.duracao != null
                      ? String(te.duracao)
                      : (se?.duracao ?? null),

                  descanso:
                    te.descanso != null
                      ? String(te.descanso)
                      : (se?.descanso ?? null),
                  concluido: Boolean(se?.concluido),
                  videoDemonstrativoUrl:
                    se?.videoDemonstrativoUrl ??
                    te?.exercicio?.videoDemonstrativoUrl ??
                    te?.exercicioTemporario?.videoDemonstrativoUrl ??
                    te?.exercicioPersonalizado?.videoDemonstrativoUrl ??
                    null,
                  nome: null,
                  detalhes: null,
                } as ExercicioSessaoDetalhe;
              })
            : exerciciosSessao;

        const marcados = new Set(exerciciosMarcadosBySessao[sessao.id] ?? []);
        const pontosTreino =
          typeof sessao.treino?.pontuacao === "number"
            ? sessao.treino.pontuacao
            : null;

        const emRemarcacao = sessaoEmRemarcacaoId === sessao.id;
        const dataRemarcar = remarcarDataBySessaoId[sessao.id] ?? "";
        const horaRemarcar = remarcarHoraBySessaoId[sessao.id] ?? "";
        const startedAtSessao =
          sessao.startedAt || startedAtRef.current || null;

        const sessaoEmAndamento =
          sessao.status === "em_andamento" ||
          (!!startedAtSessao && sessao.status !== "finalizada");

        return (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 px-4 py-4">
            <div className="bg-white rounded-2xl shadow-lg max-w-md sm:max-w-lg w-full max-h-[calc(100dvh-2rem)] p-4 sm:p-5 flex flex-col gap-3 overflow-hidden">
              <div className="flex items-center justify-between mb-1">
                <button
                  onClick={() => setSessaoAbertaExerciciosId(null)}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50"
                  aria-label="Fechar"
                >
                  <X className="w-4 h-4" />
                </button>
                <div className="text-sm font-semibold text-gray-800 text-center flex-1">
                  {(() => {
                    const startedAtISO = sessao.startedAt || startedAtRef.current || null;
                    const emAndamento =
                      sessao.status === "em_andamento" ||
                      (!!startedAtISO && sessao.status !== "finalizada");

                      if (!emAndamento) return null;

                    const tempoSalvo = tempoSessao[sessao.id];

                    const tempoMs = tempoSalvo
                      ? tempoSalvo.tempoAtivoMs +
                        (tempoSalvo.pausado
                          ? 0
                          : Math.max(0, clockNow - tempoSalvo.consultadoEm))
                      : 0;

                    const segundos = Math.floor(tempoMs / 1000);

                    const minutos = String(Math.floor(segundos / 60)).padStart(2, "0");
                    const segundosRestantes = String(segundos % 60).padStart(2, "0");

                    const tempoStr = tempoSalvo
                      ? `${minutos}:${segundosRestantes}`
                      : "Carregando...";

                    return (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-gray-500 font-medium">Tempo decorrido:</span>
                        <span className="tabular-nums">{tempoStr}</span>
                      </span>
                    );
                  })()}
                </div>

                <div className="w-8" />
              </div>

              <h3 className="text-base sm:text-lg font-bold text-green-900">
                {sessao.treino?.nome ?? "Treino"}
              </h3>

              <div className="flex justify-end">
                <DescansoConfiguravel
                  habilitado={sessaoEmAndamento}
                  posicaoMenu="abaixo"
                />
              </div>

              <p className="text-xs text-gray-500 mt-1">
                {(() => {
                  const d = parseDateSafe(sessao.data);
                  if (!d) return null;

                  const dataStr = d.toLocaleDateString("pt-BR");
                  const horaStr = hasHoraMarcada(d) ? ` • ${getHoraHHMM(d)}` : "";
                  return `Agendado para: ${dataStr}${horaStr}`;
                })()}
              </p>

              {pontosTreino !== null && (
                <div className="text-xs sm:text-sm text-amber-700 mt-1">
                  Vale <span className="font-semibold">+{pontosTreino} pts</span>{" "}
                  por atleta que concluir.
                </div>
              )}

              <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-3 pr-1">
                {exercicios.length === 0 ? (
                  <p className="text-sm text-gray-500">
                    Nenhum exercício cadastrado para este treino.
                  </p>
                ) : (
                  exercicios.map((ex) => {
                    const checked = marcados.has(ex.id);

                    const nome =
                      ex.exercicio?.nome ??
                      ex.exercicioTemporario?.nome ??
                      ex.exercicioPersonalizado?.nome ??
                      ex.nome ??
                      "Exercício";

                    const descricao =
                      ex.exercicio?.descricao ??
                      ex.exercicioTemporario?.descricao ??
                      ex.exercicioPersonalizado?.descricao ??
                      null;

                    const video =
                      ex.videoDemonstrativoUrl ??
                      ex.exercicio?.videoDemonstrativoUrl ??
                      ex.exercicioTemporario?.videoDemonstrativoUrl ??
                      ex.exercicioPersonalizado?.videoDemonstrativoUrl ??
                      null;

                    const repeticoes = ex.repeticoes ?? null;
                    const series = ex.series ?? null;
                    const duracao = ex.duracao ?? null;
                    const descanso = ex.descanso ?? null;
                    const videoUrl = video ? resolveUploadUrl(video) : null;

                    return (
                      <div
                        key={ex.id}
                        className="border rounded-xl px-3 py-2.5 sm:px-4 sm:py-3 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              const exercicioId = String(ex.id || "").trim();
                              if (!exercicioId) return;

                              setExerciciosMarcadosBySessao((prev) => {
                                const current = new Set((prev[sessao.id] ?? []).map(String));
                                if (current.has(exercicioId)) current.delete(exercicioId);
                                else current.add(exercicioId);
                                return { ...prev, [sessao.id]: Array.from(current) };
                              });
                            }}
                            className={`mt-0.5 flex items-center justify-center w-6 h-6 rounded-full border text-xs ${
                              checked
                                ? "border-green-700 bg-green-700 text-white"
                                : "border-gray-300 bg-white text-gray-500"
                            }`}
                            aria-pressed={checked}
                          >
                            {checked ? <Check className="w-3 h-3" /> : "✕"}
                          </button>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-semibold text-sm sm:text-base text-gray-900">
                                  {nome}
                                </div>

                                {descricao && (
                                  <div className="text-xs sm:text-sm text-gray-700 mt-1">
                                    {descricao}
                                  </div>
                                )}

                                <div className="mt-1 space-y-1">
                                  {series != null && series !== 0 ? (
                                    <div className="text-xs sm:text-sm text-gray-600">
                                      Séries: {series}
                                    </div>
                                  ) : null}

                                  {repeticoes ? (
                                    <div className="text-xs sm:text-sm text-gray-600">
                                      Repetições: {repeticoes}
                                    </div>
                                  ) : null}

                                  {duracao ? (
                                    <div className="text-xs sm:text-sm text-gray-600">
                                      Duração: {duracao}
                                    </div>
                                  ) : null}

                                  {descanso ? (
                                    <div className="text-xs sm:text-sm text-gray-600">
                                      Descanso: {descanso}
                                    </div>
                                  ) : null}
                                </div>
                              </div>

                              <div className="flex flex-col items-end gap-2 flex-shrink-0">
                                {videoUrl && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setVideoModal({
                                        url: videoUrl,
                                        nome,
                                        repeticoes: repeticoes ?? undefined,
                                      })
                                    }
                                    className="text-xs sm:text-sm font-medium text-green-700 hover:underline underline-offset-2"
                                  >
                                    Ver vídeo
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => abrirCameraParaExercicio(sessao.id, ex)}
                                  className="text-xs sm:text-sm font-medium text-blue-700 hover:underline underline-offset-2"
                                >
                                  Filmar execução
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {(() => {
                const emAndamento =
                  sessao.status === "em_andamento" ||
                  (!!(sessao.startedAt || startedAtRef.current) && sessao.status !== "finalizada");

                const podeFinalizar =
                  exercicios.length > 0 &&
                  exercicios.every((e) => {
                    const id = String(e.id || "").trim();
                    return id && marcados.has(id);
                  });

                return (
                  <div className="shrink-0 border-t border-gray-200 bg-white pt-3">
                    {emAndamento ? (
                    <>
                      {tempoSessao[sessao.id] && (
                        <button
                          type="button"
                          disabled={alterandoPausaSessaoId === sessao.id}
                          onClick={() => void alternarPausaSessao(sessao.id)}
                          className="w-full min-h-12 mb-3 rounded-xl border border-emerald-600 bg-white px-4 py-3 text-sm font-semibold text-emerald-800 disabled:opacity-50"
                        >
                          {alterandoPausaSessaoId === sessao.id
                            ? "Aguarde..."
                            : tempoSessao[sessao.id].pausado
                              ? "▶ Retomar treino"
                              : "⏸ Pausar treino"}
                        </button>
                      )}

                    <button
                                          type="button"
                                          disabled={!podeFinalizar}
                                          title={
                                            !podeFinalizar
                                              ? "Marque todos os exercícios para habilitar a finalização."
                                              : "Finalizar treino e abrir a página de submissão."
                                          }
                                          className={`w-full min-h-12 px-4 py-3 rounded-xl text-white text-sm font-semibold transition ${
                                            podeFinalizar
                                              ? "bg-emerald-700 hover:bg-emerald-800"
                                              : "bg-gray-400 cursor-not-allowed"
                                          }`}
                                          onClick={async () => {
                                            if (!podeFinalizar) return;

                                            await salvarProgressoSessao(sessao.id);
                                            await salvarVideosDaSessao(sessao.id);
                                            await finalizarTreinoSessao(sessao.id);
                                          }}
                                        >
                                          Finalizar e ir para submissão
                                        </button>
                    </>
                    ) : null}

                    {emAndamento && !podeFinalizar && (
                      <p className="mt-2 text-center text-xs text-gray-500">
                        Marque todos os exercícios para liberar a finalização.
                      </p>
                    )}
                  </div>
                );
              })()}

              {emRemarcacao && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="date"
                    className="px-3 py-2 border rounded-lg text-sm w-full sm:w-auto flex-1"
                    value={dataRemarcar}
                    onChange={(e) =>
                      setRemarcarDataBySessaoId((prev) => ({
                        ...prev,
                        [sessao.id]: e.target.value,
                      }))
                    }
                  />
                  <input
                    type="time"
                    className="px-3 py-2 border rounded-lg text-sm w-full sm:w-[120px]"
                    value={horaRemarcar}
                    onChange={(e) =>
                      setRemarcarHoraBySessaoId((prev) => ({
                        ...prev,
                        [sessao.id]: e.target.value,
                      }))
                    }
                  />
                  <select
                    value={
                      editarTurmaBySessaoId[sessao.id] ??
                      String(sessao.turma?.id ?? "")
                    }
                    onChange={(event) => {
                      setEditarTurmaBySessaoId((anterior) => ({
                        ...anterior,
                        [sessao.id]: event.target.value,
                      }));
                    }}
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Selecione uma turma</option>

                    {turmas.map((turma) => (
                      <option key={turma.id} value={turma.id}>
                        {turma.nome}
                      </option>
                    ))}
                  </select>

                  <select
                    value={
                      editarTreinoBySessaoId[sessao.id] ??
                      String(sessao.treino?.id ?? "")
                    }
                    onChange={(event) => {
                      setEditarTreinoBySessaoId((anterior) => ({
                        ...anterior,
                        [sessao.id]: event.target.value,
                      }));
                    }}
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Selecione um treino</option>

                    {treinos.map((treino) => (
                      <option key={treino.id} value={treino.id}>
                        {treino.nome}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={sessaoSalvandoId !== null}
                    className="px-3 py-2 rounded-full bg-emerald-700 text-white text-sm w-full sm:w-auto"
                    onClick={() =>
                      remarcarSessao(sessao.id, dataRemarcar, horaRemarcar)
                    }
                  >
                    {sessaoSalvandoId === sessao.id
                      ? "Salvando..."
                      : "Confirmar"}
                  </button>
                </div>
              )}

            </div>
          </div>
        );
      })()}

      {videoModal && (() => {
        const urlPreparada = prepararUrlVideo(videoModal.url);
        const isArquivo = isVideoUrl(urlPreparada);

        return (
          <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4">
            <div className="bg-white rounded-2xl shadow-lg max-w-lg w-full p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold">{videoModal.nome}</h4>
                <button onClick={() => setVideoModal(null)}>✕</button>
              </div>

              <div className="w-full flex justify-center">
                {isArquivo ? (
                <video
                  src={urlPreparada}
                  className="max-h-[70vh] w-auto rounded-xl"
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                />
                ) : (
                  <iframe
                    src={urlPreparada}
                    className="w-full h-[70vh] rounded-xl"
                    allow="autoplay; fullscreen"
                    allowFullScreen
                  />
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {cameraModal.open && (
        <div className="fixed inset-0 z-[120] bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl h-[92vh] bg-white rounded-[28px] shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b shrink-0">
              <div>
                <h3 className="text-lg sm:text-xl font-semibold text-[#14532d]">
                  Filmar execução
                </h3>
                <p className="text-sm text-gray-500">
                  {getNomeExercicioCamera(cameraModal.exercicio)}
                </p>
              </div>

              <button
                type="button"
                onClick={fecharCameraModal}
                className="w-10 h-10 rounded-full border border-gray-300 flex items-center justify-center text-gray-500 hover:bg-gray-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {!cameraModal.previewUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-black">
                  {cameraModal.isRecording && recordingStartedAt && (
                    <div className="absolute top-3 left-3 z-10 bg-red-600 text-white text-xs px-3 py-1 rounded-full flex items-center gap-2">
                      <span className="animate-pulse">●</span>
                      {formatElapsed(new Date(recordingStartedAt).toISOString(), recordingNow)}
                    </div>
                  )}

                  <video
                    ref={liveVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full max-h-[420px] object-cover bg-black"
                  />
                </div>
              ) : (
                  <div className="rounded-2xl overflow-hidden bg-black">
                    <video
                      key={cameraModal.previewUrl}
                      src={cameraModal.previewUrl}
                      controls
                      playsInline
                      preload="auto"
                      className="w-full max-h-[420px] object-contain bg-black"
                      onLoadedMetadata={(e) => {
                        e.currentTarget.currentTime = 0;
                      }}
                      onCanPlay={(e) => {
                        e.currentTarget.pause();
                      }}
                    />
                  </div>
                )}

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={trocarCamera}
                  className="px-4 py-2 rounded-full border border-gray-300 text-sm font-medium hover:bg-gray-50"
                >
                  Câmera {cameraModal.facingMode === "environment" ? "frontal" : "traseira"}
                </button>

                {!cameraModal.isRecording && !cameraModal.previewUrl && (
                  <button
                    type="button"
                    onClick={iniciarGravacao}
                    className="px-4 py-2 rounded-full bg-green-700 text-white text-sm font-medium hover:bg-green-800"
                  >
                    Iniciar gravação
                  </button>
                )}

                {cameraModal.isRecording && (
                  <button
                    type="button"
                    onClick={pararGravacao}
                    className="px-4 py-2 rounded-full bg-red-600 text-white text-sm font-medium hover:bg-red-700"
                  >
                    Parar
                  </button>
                )}

                {!!cameraModal.previewUrl && (
                  <button
                    type="button"
                    onClick={regravarVideo}
                    className="px-4 py-2 rounded-full border border-gray-300 text-sm font-medium hover:bg-gray-50"
                  >
                    Regravar
                  </button>
                )}
              </div>

              {!!cameraModal.previewUrl && (
                <div className="border rounded-2xl p-4 bg-gray-50 space-y-4">
                  <h4 className="text-sm font-semibold text-gray-800">
                    O que deseja fazer com este vídeo?
                  </h4>

                  <div className="flex flex-col sm:flex-row gap-3">
                    <button
                      type="button"
                      onClick={() => confirmarVideoGravado("SESSION_ONLY")}
                      className="flex-1 px-4 py-3 rounded-2xl bg-blue-700 text-white text-sm font-medium hover:bg-blue-800"
                    >
                      Salvar só para este treino
                    </button>

                    <button
                      type="button"
                      onClick={() => confirmarVideoGravado("UPDATE_OFFICIAL")}
                      className="flex-1 px-4 py-3 rounded-2xl bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800"
                    >
                      Atualizar vídeo oficial do exercício
                    </button>
                  </div>

                  {(() => {
                    const ex = cameraModal.exercicio;
                    if (!ex) return null;

                    const key = getExerciseVideoKey(ex);
                    const draft = exerciseVideoDrafts[key];

                    if (
                      !draft ||
                      draft.saveMode !== "UPDATE_OFFICIAL" ||
                      !draft.uploadedUrl ||
                      !draft.existingUrl
                    ) {
                      return null;
                    }

                    return (
                      <div className="mt-4 border-t pt-4 space-y-4">
                        <div className="text-sm font-semibold text-gray-800">
                          Este exercício já possui um vídeo oficial. Escolha qual deseja manter:
                        </div>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                          <div className="border rounded-2xl p-3 bg-white min-h-0">
                            <div className="text-sm font-medium text-gray-700 mb-2">
                              Vídeo atual
                            </div>
                            <video
                              src={draft.existingUrl ? resolveUploadUrl(draft.existingUrl) ?? draft.existingUrl : undefined}
                              controls
                              playsInline
                              className="w-full rounded-xl bg-black max-h-[320px]"
                            />
                            <button
                              type="button"
                              onClick={manterVideoAntigo}
                              className="mt-3 w-full px-4 py-2 rounded-full border border-gray-300 text-sm font-medium hover:bg-gray-50"
                            >
                              Manter vídeo atual
                            </button>
                          </div>

                          <div className="border rounded-2xl p-3 bg-white min-h-0">
                            <div className="text-sm font-medium text-gray-700 mb-2">
                              Novo vídeo gravado
                            </div>
                            <video
                              src={draft.uploadedUrl ? resolveUploadUrl(draft.uploadedUrl) ?? draft.uploadedUrl : undefined}
                              controls
                              playsInline
                              className="w-full rounded-xl bg-black max-h-[320px]"
                            />
                            <button
                              type="button"
                              onClick={usarVideoNovoComoOficial}
                              className="mt-3 w-full px-4 py-2 rounded-full bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800"
                            >
                              Trocar para o novo vídeo
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {treinoCompartilhar && (
        <PublicShareModal
          open={
            !!treinoCompartilhar
          }
          onClose={() =>
            setTreinoCompartilhar(
              null
            )
          }
          titulo={
            treinoCompartilhar.nome
          }
          path={PUBLIC_PATHS.treino(
            treinoCompartilhar.id
          )}
          destinatarioPapel="Atleta"
        />
      )}

      <BottomNav active="treinos" />

    </div>
  );
}