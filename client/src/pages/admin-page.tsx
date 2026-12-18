// client/src/pages/admin-page
import { toast as notify } from "@/lib/toast";
import React, { useEffect, useState, useMemo, useContext, useRef } from "react";
import { API, APP } from "../config.js";
import { formatarUrlFoto } from "../utils/formatarFoto.js";
import ValidacaoVideo from "./validacaovideo.js";
import { FLAGS } from "../config.js";
import ToggleSwitch from "../components/ToggleSwitch";
import CorrecoesNascimentoAdmin from "../components/admin/CorrecoesNascimentoAdmin.js";
import LearningCard from "../components/learning/LearningCard.js";
import { Pencil, Trash2, ChevronDown, ChevronUp, Play } from "lucide-react";
import {
  ativarPushNotifications,
  desativarPushNotifications,
} from "../services/pushNotifications.js";
import {
  UserContext,
} from "../context/UserContext.js";

type Tab =
  | "dashboard"
  | "usuarios"
  | "correcoes-nascimento"
  | "pendencias-financeiras"
  | "exercicios"
  | "treinos"
  | "professores"
  | "metodologias"
  | "desafios"
  | "validacao"
  | "moderacao"
  | "analises"
  | "configuracoes"
  | "assinaturas"
  | "feedback"
  | "diagnostico";

interface Treinos {
  id: string;
  nome: string;
  codigo: string;
  nivel: string;
  descricao: string;
  createdAt?: string | null;
  agendadosCount?: number;
  agendadoCount?: number;
  realizadoCount?: number;
  realizados?: number;
  submissoes?: number;
  submissoesaprovados?: number;
}

type UsuarioTipo =
  | ""
  | "atleta"
  | "learning"
  | "escola"
  | "clube"
  | "marca"
  | "federacao"
  | "professor"
  | "admin"
  | "creator"
  | "olheiro"
  | "responsavel"
  ;

type StatusConta =
  | "ATIVO"
  | "BLOQUEADO"
  | "ativo"
  | "banido"
  | "pendente";

type DestaqueFiltro = "" | "sim" | "nao";
type OrdenacaoUsuarios =
  | "nome_asc"
  | "nome_desc"
  | "criado_desc"
  | "criado_asc";
type OrdenacaoConteudoAdmin =
  | "uso_desc"
  | "nome_asc"
  | "nome_desc"
  | "criado_desc"
  | "criado_asc";

type OrdenacaoProfessoresAdmin =
  | "nome_asc"
  | "nome_desc"
  | "criado_desc"
  | "criado_asc";

type OrdenacaoMetodologiasAdmin =
  | "criado_desc"
  | "criado_asc"
  | "titulo_asc"
  | "titulo_desc";

type TipoCriadorMetodologia =
  | ""
  | "Professor"
  | "Clube"
  | "Escolinha"
  | "Olheiro"
  | "Marca"
  | "Federacao"
  | "Learning"
  | "Atleta"
  | "Creator"
  | "Admin";

type OrdenacaoAssinaturasAdmin =
  | "nome_asc"
  | "nome_desc"
  | "inicio_desc"
  | "inicio_asc";

type StatusPendenciaFinanceira =
  | "PENDENTE_ANALISE"
  | "EM_ANALISE"
  | "AGUARDANDO_ESTORNO"
  | "ESTORNO_CONFIRMADO"
  | "RESOLVIDA_MANUALMENTE";

const STATUS_INDIVIDUAIS = [
  ["SOLICITADO", "Solicitado"],
  ["EM_ANALISE", "Em análise"],
  ["AGUARDANDO_CONCILIACAO", "Aguardando conciliação"],
  ["AGUARDANDO_ESTORNO", "Aguardando estorno"],
  ["CONCLUIDO", "Concluído"],
  ["RECUSADO", "Recusado"],
  ["REVISAO_MANUAL", "Revisão manual"],
] as const;

const STATUS_PENDENCIAS = [
  ["PENDENTE_ANALISE", "Pendente de análise"],
  ["EM_ANALISE", "Em análise"],
  ["AGUARDANDO_ESTORNO", "Aguardando estorno"],
  ["ESTORNO_CONFIRMADO", "Estorno confirmado"],
  ["RESOLVIDA_MANUALMENTE", "Resolvida manualmente"],
] as const;

function tipoFinanceiroAdmin(plano: string) {
  const tipo = plano.split(":")[0];
  if (tipo === "AULA_AO_VIVO") return "Live";
  if (tipo === "EVENTO") return "Evento";
  return tipo.replaceAll("_", " ");
}

function badgeFinanceiroAdmin(status: string) {
  if (["CONCLUIDO", "ESTORNO_CONFIRMADO", "RESOLVIDA_MANUALMENTE"].includes(status))
    return "bg-green-100 text-green-900";
  if (status === "RECUSADO") return "bg-red-100 text-red-800";
  if (status === "REVISAO_MANUAL") return "bg-orange-100 text-orange-900";
  if (status === "EM_ANALISE") return "bg-blue-100 text-blue-900";
  return "bg-yellow-100 text-yellow-900";
}

function mensagemFinanceiraAdmin(mensagem: string): string {
  const codigo = mensagem.replace(/^Permissão financeira negada:\s*/, "");
  const textos: Record<string, string> = {
    BILLING_OPERADOR_FINANCEIRO_NAO_AUTORIZADO: "Sua conta não possui a função financeira necessária para esta ação.",
    BILLING_OPERADOR_ADMIN_INATIVO: "A conta administrativa não está ativa para operações financeiras.",
    BILLING_COMPENSACAO_NAO_ELEGIVEL_APROVACAO: "O pagamento não está elegível para uma nova aprovação. Consulte o estado financeiro antes de prosseguir.",
    BILLING_AUTORIZACAO_NAO_REVOGAVEL: "Não existe uma autorização pendente ou aprovada que possa ser revogada.",
    BILLING_AUTORIZACAO_NAO_APROVAVEL: "A autorização não está disponível para aprovação por esta conta.",
    BILLING_AUTORIZACAO_FINANCEIRA_AUSENTE: "Não existe autorização financeira disponível para esta operação.",
    BILLING_AUTORIZACAO_FINANCEIRA_NAO_APROVADA: "A autorização financeira ainda não está aprovada.",
    BILLING_CANCELAMENTO_BANCO_REAL_INVALIDO: "A pré-validação de execução real não permite este banco. Em QA, este bloqueio é esperado.",
    BILLING_AUTORIZACAO_JA_EXISTENTE: "Já existe uma autorização para este pagamento. Consulte o estado registrado.",
    PAGAMENTO_ID_INVALIDO: "O identificador deste pagamento não é aceito pela rota financeira. O registro precisa de revisão.",
    BILLING_PAGAMENTO_ID_INVALIDO: "O identificador deste pagamento não é aceito pela rota financeira. O registro precisa de revisão.",
    BILLING_OPERACIONAL_PAGAMENTO_ID_INVALIDO: "O identificador deste pagamento não é aceito pela rota financeira. O registro precisa de revisão.",
    CONSULTA_FINANCEIRA_INDISPONIVEL: "A consulta financeira está indisponível. Tente consultar novamente, sem repetir operações de estorno.",
  };
  const texto = textos[codigo];
  return texto ? `${texto} (${codigo})` : codigo;
}

function idFinanceiroValido(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function valorFinanceiroAdmin(valor: string | null, moeda: string) {
  if (valor === null) return "Não confirmado";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(Number(valor));
}

interface CancelamentoIndividualAdmin {
  id: string;
  pagamentoId: string;
  eventoId: string | null;
  aulaAoVivoId: string | null;
  eventoTitulo?: string | null;
  aulaAoVivoTitulo?: string | null;
  plano: string;
  status: string;
  motivo: string | null;
  observacao: string | null;
  valorSolicitado: string | null;
  valorReembolsado: string | null;
  moeda: string;
  solicitadoEm: string;
  estornoConfirmadoEm: string | null;
  usuario: { nome: string };
  pagamento: { status: string; valor: string; moeda: string };
  tentativa: {
    id: string;
    status: string;
    ambiente: string;
    estornoProviderRef: string | null;
    evidenciaConfirmadaEm: string | null;
    confirmadoEm: string | null;
    observacao: string | null;
  } | null;
}

interface PendenciaFinanceiraAdmin {
  id: string;
  pagamentoId: string;
  eventoId: string | null;
  aulaAoVivoId: string | null;
  eventoTitulo?: string | null;
  aulaAoVivoTitulo?: string | null;
  motivo: string;
  status: StatusPendenciaFinanceira;
  providerRef: string;
  valor: string;
  moeda: string;
  observacao: string | null;
  criadoEm: string;
  atualizadoEm: string;
  resolvidoEm: string | null;
  pagamento: {
    usuarioId: string;
    plano: string;
    status: string;
    provider: string;
    criadoEm: string;
    pagoEm: string | null;
    usuario: {
      id: string;
      nome: string;
    };
  };
}

interface RespostaPendenciasFinanceiras {
  ok: boolean;
  pagina: number;
  limite: number;
  total: number;
  totalPaginas: number;
  items: PendenciaFinanceiraAdmin[];
}

const tipoToServer: Record<UsuarioTipo, string> = {
  "": "",
  atleta: "Atleta",
  learning: "Learning",
  escola: "Escolinha",
  clube: "Clube",
  marca: "Marca",
  federacao: "Federacao",
  professor: "Professor",
  admin: "Admin",
  olheiro: "Olheiro",
  creator: "Creator",
  responsavel: "Responsavel",
};

interface UsuarioAdmin {
  id: string;
  nome?: string;
  nomeDeUsuario?: string;
  email?: string;
  tipo?: UsuarioTipo | string;
  papeis?: string[];
  foto?: string | null;
  criadoEm?: string;
  verificado?: boolean;
  destaque?: boolean;
  ultimaAtividade?: string | null;
  ultimaAtividadeNome?: string | null;
  assinatura?: AssinaturaDTO | null;
  status?: StatusConta;
  deletedAt?: string | null;
  blockedReason?: string | null;
}

type PlanoAssinatura = "FREE" | "PRO" | "LEARNING" | string;

function normalizarTipoAssinatura(tipo?: string | null) {
  return String(tipo || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function papeisDoUsuarioFront(
  usuario?: {
    tipo?: string | null;
    papeis?: string[] | null;
  } | null
): string[] {
  if (
    Array.isArray(
      usuario?.papeis
    )
  ) {
    return Array.from(
      new Set(
        usuario.papeis
          .map(
            (papel) =>
              String(
                papel || ""
              ).trim()
          )
          .filter(Boolean)
      )
    );
  }

  const legado =
    String(
      usuario?.tipo || ""
    ).trim();

  return legado
    ? [legado]
    : [];
}

function usuarioTemPapel(
  usuario:
    | {
        tipo?: string | null;
        papeis?: string[] | null;
      }
    | null
    | undefined,
  papel: string
) {
  const esperado =
    normalizarTipoAssinatura(
      papel
    );

  return papeisDoUsuarioFront(
    usuario
  ).some(
    (item) =>
      normalizarTipoAssinatura(
        item
      ) === esperado
  );
}

function labelPapeisUsuario(
  usuario:
    | {
        tipo?: string | null;
        papeis?: string[] | null;
      }
    | null
    | undefined
) {
  const papeis =
    papeisDoUsuarioFront(
      usuario
    );

  return papeis.length > 0
    ? papeis.join(", ")
    : "—";
}

function usuarioSomenteLearning(
  usuario:
    | {
        tipo?: string | null;
        papeis?: string[] | null;
      }
    | null
    | undefined
) {
  const papeis =
    papeisDoUsuarioFront(
      usuario
    ).map(
      normalizarTipoAssinatura
    );

  if (
    papeis.length === 0
  ) {
    return false;
  }

  return papeis.every(
    (papel) =>
      papel === "learning" ||
      papel === "marca" ||
      papel === "federacao"
  );
}

function contextoSomenteLearning(
  tipoContexto?: string | null
) {
  const tipo =
    normalizarTipoAssinatura(
      tipoContexto
    );

  return (
    tipo === "learning" ||
    tipo === "marca" ||
    tipo === "federacao"
  );
}

interface AssinaturaDTO {
  id?: string;
  plano: PlanoAssinatura;
  startsAt: string;
  canceledAt?: string | null;
  ativo: boolean;
  renovaEm?: string | null;

  contextoKey?: string | null;
  contextoKind?: string | null;
  contextoTipo?: string | null;
  contextoPerfilId?: string | null;
  contextoOrganizacaoId?: string | null;
  contextoLegacyOrganizationId?: string | null;
}

interface UsuarioDetalhe extends UsuarioAdmin {
  documento?: string | null;
  telefone?: string | null;
  dataNascimento?: string | null;
  endereco?: string | null;
  ultimaAtividade?: string | null;
  ultimaAtividadeNome?: string | null;
  status?: StatusConta;
  contagens?: { posts?: number; comentarios?: number; seguidores?: number };
  camposCadastro?: Record<string, any>;
  posicaoCampo?: string | null;
  totalVinculados?: number | null;
  assinatura?: AssinaturaDTO | null;
  contextos?: Array<{
    key: string;
    kind: string;
    label: string;
    tipoUsuario?: string | null;
    tipoUsuarioId?: string | null;
    role?: string | null;
    profileId?: string | null;
    organizationId?: string | null;
    organizationType?: string | null;
    organizationRole?: string | null;
    legacyOrganizationId?: string | null;
  }>;
}

const USERS_ENDPOINT = `${API.BASE_URL}/api/admin/usuarios`;
const AVATAR_FALLBACK = `${APP.FRONTEND_BASE_URL}/assets/usuarios/footera-logo-fundo-verde.png`;

const EMPTY_DASH = {
  totalUsuarios: 0,
  totalTreinos: 0,
  totalDesafios: 0,
  totalPostsCriados: 0,
  totalAtletas: 0,
  totalResponsaveis: 0,
  totalEscolinhas: 0,
  totalClubes: 0,
  totalProfessores: 0,
  totalOlheiros: 0,
  totalAdministradores: 0,
  totalLearning: 0,
  totalMarcas: 0,
  totalFederacoes: 0,
  totalCreators: 0,
  totalOutros: 0,
  totalMidias: 0,
  totalVerificados: 0,
  totalNaoVerificados: 0,
};

function getToken() {
  return localStorage.getItem("token") || sessionStorage.getItem("token") || "";
}

function authHeaders(extra: Record<string, string> = {}) {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}`, ...extra } : { ...extra };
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

function toAbsoluteUrl(raw?: string | null) {
  if (!raw) return null;

  const v = String(raw)
    .trim()
    .replace(/\\/g, "/");

  if (
    !v ||
    v === "null" ||
    v === "undefined"
  ) {
    return null;
  }

  const apiBase = String(
    API.BASE_URL || ""
  ).replace(/\/+$/, "");

  const assetsBase = String(
    ASSETS_CDN_BASE ||
      "https://footera.app.br"
  ).replace(/\/+$/, "");

  const localStatic = v.match(
    /^https?:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2)(?::\d+)?(\/(?:assets|videos)\/.*)$/i
  );

  if (localStatic) {
    return `${assetsBase}${localStatic[1]}`;
  }

  const localBackend = v.match(
    /^https?:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2):3001(\/.*)?$/i
  );

  if (localBackend) {
    const path = localBackend[1] || "";

    return `${apiBase}${
      path.startsWith("/")
        ? path
        : `/${path}`
    }`;
  }

  if (
    v.startsWith("blob:") ||
    v.startsWith("data:") ||
    v.startsWith("http://") ||
    v.startsWith("https://")
  ) {
    return v;
  }

  if (
    v.startsWith("/assets/") ||
    v.startsWith("/videos/")
  ) {
    return `${assetsBase}${v}`;
  }

  if (
    v.startsWith("assets/") ||
    v.startsWith("videos/")
  ) {
    return `${assetsBase}/${v}`;
  }

  if (v.startsWith("/exercicios/")) {
    return `${apiBase}${v}`;
  }

  if (v.startsWith("exercicios/")) {
    return `${apiBase}/${v}`;
  }

  if (
    v.startsWith("/uploads/") ||
    v.startsWith("/upload/")
  ) {
    return `${apiBase}${v}`;
  }

  if (
    v.startsWith("uploads/") ||
    v.startsWith("upload/")
  ) {
    return `${apiBase}/${v}`;
  }

  if (/^[\w-]{11}$/.test(v)) {
    return `https://www.youtube.com/watch?v=${v}`;
  }

  if (v.startsWith("/")) {
    return `${apiBase}${v}`;
  }

  return `${apiBase}/${v}`;
}

function avatarSrc(raw?: string | null) {
  const v = formatarUrlFoto(raw, "usuarios");
  return v && String(v).trim() ? v : AVATAR_FALLBACK;
}

function irParaPerfilUsuario(usuarioId?: string | null) {
  if (!usuarioId) return;
  window.location.href = `/perfil/${usuarioId}`;
}

function onAvatarError(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (img.src.includes("footera-logo-fundo-verde.png")) return;
  img.src = AVATAR_FALLBACK;
}

function resolveVideoUrl(ex: any) {
  const raw =
    ex.videoDemonstrativoUrl ??
    ex.videoDemonstrativoURL ??
    ex.videoDemonstrativo ??
    ex.videoUrl ??
    ex.video ??
    ex.urlVideo ??
    ex.linkVideo ??
    ex.youtubeUrl ??
    ex.demoUrl ??
    null;

  return raw ? toAbsoluteUrl(String(raw)) : null;
}

type ModeracaoItem = {
  id: string;
  criadoEm: string;
  videoUrl?: string | null;
  observacao?: string | null;
  resultado?: string | number | null;
  resultadoDeclarado?: string | number | null;
  unidadeResultado?: string | null;
  tempoMs?: number | null;
  conteudoJson?: any;
  atleta: { id: string | null; nome: string; foto: string | null };
  desafio: { id: string | null; titulo: string; pontuacao: number };
};

function formatResultado(it: ModeracaoItem) {
  const r =
    it.resultado ??
    it.resultadoDeclarado ??
    (it as any).resultado_atleta ??
    (it as any).valor ??
    it.conteudoJson?.resultado ??
    null;

  const unidade =
    it.unidadeResultado ??
    (it as any).unidade ??
    it.conteudoJson?.unidade ??
    null;

  if (r === null || r === undefined || r === "") return "—";

  const msLike =
    typeof it.tempoMs === "number"
      ? it.tempoMs
      : unidade === "ms"
      ? Number(r)
      : null;

  if (typeof msLike === "number" && Number.isFinite(msLike)) {
    const min = Math.floor(msLike / 60000);
    const sec = Math.floor((msLike % 60000) / 1000);
    const cent = Math.floor((msLike % 1000) / 10);
    return min
      ? `${min}:${String(sec).padStart(2, "0")}.${String(cent).padStart(2, "0")}`
      : `${sec}.${String(cent).padStart(2, "0")}s`;
  }

  if (unidade === "s") return `${r}s`;
  return unidade ? `${r} ${unidade}` : String(r);
}

function getAdminMetodologiaHref(item: any) {
  const origemTipo = String(item?.origemTipo || item?.origemRegistro || "LEARNING").toUpperCase();
  const isAvulsa = origemTipo === "AVULSA";

  return isAvulsa
    ? `/learning/${item.id}?from=admin&origem=avulsa`
    : `/learning/${item.id}?from=admin`;
}

function compararNomeAdmin(a: any, b: any) {
  const nomeA = String(
    a?.nome ??
    a?.titulo ??
    a?.usuario?.nome ??
    ""
  ).trim();

  const nomeB = String(
    b?.nome ??
    b?.titulo ??
    b?.usuario?.nome ??
    ""
  ).trim();

  return nomeA.localeCompare(nomeB, "pt-BR", {
    sensitivity: "base",
    numeric: true,
  });
}

function compararDataCriacaoAdmin(
  a: any,
  b: any,
  ordem: "asc" | "desc"
) {
  const rawA =
    a?.createdAt ??
    a?.criadoEm ??
    a?.dataCriacao ??
    a?.usuario?.dataCriacao ??
    null;

  const rawB =
    b?.createdAt ??
    b?.criadoEm ??
    b?.dataCriacao ??
    b?.usuario?.dataCriacao ??
    null;

  const timeA = rawA ? new Date(rawA).getTime() : NaN;
  const timeB = rawB ? new Date(rawB).getTime() : NaN;

  const validoA = Number.isFinite(timeA);
  const validoB = Number.isFinite(timeB);

  if (!validoA && !validoB) {
    return compararNomeAdmin(a, b);
  }

  if (!validoA) return 1;
  if (!validoB) return -1;

  if (timeA === timeB) {
    return compararNomeAdmin(a, b);
  }

  return ordem === "asc"
    ? timeA - timeB
    : timeB - timeA;
}

export default function AdminDashboard() {
  const authContext =
    useContext(
      UserContext
    );

  const [aba, setAba] =
    useState<Tab>(
      "dashboard"
    );

  const [cancelamentosIndividuais, setCancelamentosIndividuais] =
    useState<CancelamentoIndividualAdmin[]>([]);
  const [individuaisLoading, setIndividuaisLoading] = useState(false);
  const [individuaisErro, setIndividuaisErro] = useState("");
  const [individuaisPagina, setIndividuaisPagina] = useState(1);
  const [individuaisTotalPaginas, setIndividuaisTotalPaginas] = useState(0);
  const [individuaisTotal, setIndividuaisTotal] = useState(0);
  const [individuaisStatus, setIndividuaisStatus] = useState("");
  const [individuaisTipo, setIndividuaisTipo] = useState("");
  const [individuaisBusca, setIndividuaisBusca] = useState("");
  const [individuaisBuscaAplicada, setIndividuaisBuscaAplicada] = useState("");
  const individuaisConsulta = useRef(0);
  const pendenciasConsulta = useRef(0);
  const [pendenciasTipo, setPendenciasTipo] = useState("");
  const [pendenciasBusca, setPendenciasBusca] = useState("");

  const [pendenciasFinanceiras, setPendenciasFinanceiras] =
    useState<PendenciaFinanceiraAdmin[]>([]);

  const [pendenciasLoading, setPendenciasLoading] =
    useState(false);

  const [pendenciasErro, setPendenciasErro] =
    useState("");

  const [pendenciasStatus, setPendenciasStatus] =
    useState("");

  const [pendenciasPagamentoId, setPendenciasPagamentoId] =
    useState("");

  const [pendenciasPagina, setPendenciasPagina] =
    useState(1);

  const [pendenciasTotal, setPendenciasTotal] =
    useState(0);

  const [pendenciasTotalPaginas, setPendenciasTotalPaginas] =
    useState(0);

  const [verificandoMpId, setVerificandoMpId] =
    useState<string | null>(null);

  const [resultadoConsultaMp, setResultadoConsultaMp] =
    useState<Record<string, {
      status: string;
      statusDetail: string | null;
      motivo: string;
      identidadeFinanceiraConfirmada: boolean;
    }>>({});

  const [erroConsultaMp, setErroConsultaMp] =
    useState<Record<string, string>>({});

  type AutorizacaoEstornoAdmin = {
    id: string;
    pagamentoId: string;
    status: string;
    motivo: string;
    valor: string;
    moeda: string;
    solicitanteId: string;
    aprovadorId: string | null;
    criadoEm: string;
    aprovadoEm: string | null;
    expiraEm: string | null;
    consumidoEm: string | null;
    revogadoEm: string | null;
  };

  type PreviaEstornoAdmin = {
    tipoFluxoFinanceiro?: string | null;
    pagamentoId: string;
    somenteConsulta: boolean;
    preflightAprovado: boolean;
    motivoBloqueio: string | null;
    execucaoRealHabilitada: boolean;
    pagamento: {
      id: string;
      valor: string;
      moeda: string;
      providerRef: string | null;
      status: string;
    };
    compensacao: {
      status: string;
      tentativas: number;
    } | null;
    autorizacao: {
      status: string;
      expiraEm: string | null;
    } | null;
  };

  type StatusOperacionalEstornoAdmin = {
    ok: boolean;
    pagamento: {
      id: string;
      plano: string;
      status: string;
      valor: string;
      moeda: string;
      providerRef: string | null;
      reembolsadoEm: string | null;
    };
    compensacao: {
      id: string;
      status: string;
      tentativas: number;
      confirmadoEm: string | null;
    };
    pendencia: {
      status: string;
      motivo: string;
      resolvidoEm: string | null;
    } | null;
    tentativas: Array<{
      id: string;
      numero: number;
      ambiente: string;
      status: string;
      requisicaoEnviadaEm: string | null;
      postAutorizacaoConsumidaEm: string | null;
      operacaoExternaExecutada: boolean;
      estornoProviderRef: string | null;
    }>;
    podeExecutarNovoEstorno: boolean;
    operacaoExecutada: boolean;
  };

  const [autorizacoesEstornoAdmin, setAutorizacoesEstornoAdmin] =
    useState<Record<string, AutorizacaoEstornoAdmin | null>>({});

  const [previasEstornoAdmin, setPreviasEstornoAdmin] =
    useState<Record<string, PreviaEstornoAdmin>>({});

  const [
    statusOperacionalEstornoAdmin,
    setStatusOperacionalEstornoAdmin,
  ] = useState<
    Record<string, StatusOperacionalEstornoAdmin>
  >({});

  const [carregandoOperacaoEstornoId, setCarregandoOperacaoEstornoId] =
    useState<string | null>(null);

  const [errosOperacaoEstorno, setErrosOperacaoEstorno] =
    useState<Record<string, string>>({});

  const [mensagensOperacaoEstorno, setMensagensOperacaoEstorno] =
    useState<Record<string, string>>({});

  const tabs: Tab[] = [
    "dashboard",
    "usuarios",
    "correcoes-nascimento",
    "exercicios",
    "treinos",
    "professores",
    "metodologias",
    ...(FLAGS.DESAFIOS_ENABLED ? (["desafios", "validacao", "moderacao"] as Tab[]) : []),
    "assinaturas",
    "pendencias-financeiras",
    "feedback",
    "analises",
    "diagnostico",
    "configuracoes",
  ];

  type DiagnosticoStatus = "ok" | "erro" | "carregando";

  async function carregarCancelamentosIndividuais(pagina: number) {
    const consulta = ++individuaisConsulta.current;
    setIndividuaisLoading(true);
    setIndividuaisErro("");
    try {
      const params = new URLSearchParams({ pagina: String(pagina), limite: "20" });
      if (individuaisStatus) params.set("status", individuaisStatus);
      if (individuaisTipo) params.set("tipo", individuaisTipo);
      if (individuaisBuscaAplicada) params.set("busca", individuaisBuscaAplicada);
      const resposta = await fetch(
        `${API.BASE_URL}/api/admin/billing/cancelamentos-inscricao?${params.toString()}`,
        { method: "GET", headers: authHeaders(), credentials: "same-origin" }
      );
      const dados = await resposta.json().catch(() => null);
      if (!resposta.ok || dados?.ok !== true || !Array.isArray(dados.items)) {
        throw new Error(resposta.status === 403
          ? "Permissão financeira específica necessária."
          : String(dados?.code ?? `HTTP_${resposta.status}`));
      }
      if (consulta !== individuaisConsulta.current) return;
      setCancelamentosIndividuais(dados.items);
      setIndividuaisPagina(dados.pagina);
      setIndividuaisTotalPaginas(dados.totalPaginas);
      setIndividuaisTotal(dados.total);
    } catch (erro) {
      if (consulta !== individuaisConsulta.current) return;
      setCancelamentosIndividuais([]);
      setIndividuaisTotal(0);
      setIndividuaisTotalPaginas(0);
      setIndividuaisErro(erro instanceof Error ? erro.message : "Falha ao consultar cancelamentos.");
    } finally {
      if (consulta === individuaisConsulta.current) setIndividuaisLoading(false);
    }
  }

  useEffect(() => {
    if (aba === "pendencias-financeiras") {
      void carregarCancelamentosIndividuais(1);
    }
    return () => { individuaisConsulta.current++; };
  }, [aba, individuaisStatus, individuaisTipo, individuaisBuscaAplicada]);

  async function carregarPendenciasFinanceiras(
    pagina: number,
    status: string,
    pagamentoId: string
  ) {
    const consulta = ++pendenciasConsulta.current;
    setPendenciasLoading(true);
    setPendenciasErro("");

    try {
      const params = new URLSearchParams({
        pagina: String(pagina),
        limite: "20",
      });

      if (status) {
        params.set("status", status);
      }

      if (pagamentoId.trim()) params.set("busca", pagamentoId.trim());
      if (pendenciasTipo) params.set("tipo", pendenciasTipo);

      const resposta = await fetch(
        `${API.BASE_URL}/api/admin/billing/pendencias-eventos?${params.toString()}`,
        {
          method: "GET",
          headers: authHeaders(),
        }
      );

      if (!resposta.ok) {
        if (resposta.status === 401) {
          throw new Error(
            "Sua sessão expirou. Entre novamente."
          );
        }

        if (resposta.status === 403) {
          throw new Error(
            "Seu usuário não possui permissão administrativa."
          );
        }

        throw new Error(
          `Falha ao consultar pendências (HTTP ${resposta.status}).`
        );
      }

      const dados =
        (await resposta.json()) as
          RespostaPendenciasFinanceiras;

      if (!dados.ok) {
        throw new Error(
          "Resposta inválida do servidor."
        );
      }

      if (consulta !== pendenciasConsulta.current) return;
      setPendenciasFinanceiras(dados.items);
      setPendenciasPagina(dados.pagina);
      setPendenciasTotal(dados.total);
      setPendenciasTotalPaginas(
        dados.totalPaginas
      );
    } catch (erro) {
      if (consulta !== pendenciasConsulta.current) return;
      setPendenciasFinanceiras([]);
      setPendenciasTotal(0);
      setPendenciasTotalPaginas(0);

      setPendenciasErro(
        erro instanceof Error
          ? erro.message
          : "Não foi possível consultar as pendências."
      );
    } finally {
      if (consulta === pendenciasConsulta.current) setPendenciasLoading(false);
    }
  }

  async function verificarPagamentoNoMp(
    pagamentoId: string
  ) {
    setVerificandoMpId(pagamentoId);

    setErroConsultaMp((prev) => ({
      ...prev,
      [pagamentoId]: "",
    }));

    try {
      const resposta = await fetch(
        `${API.BASE_URL}/api/admin/billing/pendencias-eventos/${encodeURIComponent(
          pagamentoId
        )}/verificar-provedor`,
        {
          method: "GET",
          headers: authHeaders(),
        }
      );

      const dados = await resposta.json();

      if (!resposta.ok) {
        throw new Error(
          dados?.code ||
          `Erro HTTP ${resposta.status}`
        );
      }

      setResultadoConsultaMp((prev) => ({
        ...prev,
        [pagamentoId]: {
          status: dados.mercadoPago.status,
          statusDetail:
            dados.mercadoPago.statusDetail,
          motivo: dados.classificacao.motivo,
          identidadeFinanceiraConfirmada:
            dados.classificacao
              .identidadeFinanceiraConfirmada,
        },
      }));
    } catch (erro) {
      setErroConsultaMp((prev) => ({
        ...prev,
        [pagamentoId]:
          erro instanceof Error
            ? erro.message
            : "Falha ao verificar pagamento.",
      }));
    } finally {
      setVerificandoMpId(null);
    }
  }

  async function requisicaoEstornoAdmin(
    pagamentoId: string,
    acao: "autorizacao" | "previa" | "solicitar" | "aprovar" | "revogar",
    body?: Record<string, unknown>
  ): Promise<any> {
    const somenteConsulta =
      acao === "autorizacao" || acao === "previa";

    const resposta = await fetch(
      `${API.BASE_URL}/api/admin/billing/estornos/${encodeURIComponent(
        pagamentoId
      )}/${acao}`,
      {
        method: somenteConsulta ? "GET" : "POST",
        headers: authHeaders(
          somenteConsulta
            ? {}
            : { "Content-Type": "application/json" }
        ),
        credentials: "same-origin",
        ...(somenteConsulta
          ? {}
          : { body: JSON.stringify(body ?? {}) }),
      }
    );

    const dados = await resposta.json().catch(() => null);

    if (!resposta.ok || dados?.ok !== true) {
      const codigo = String(
        dados?.code ??
        dados?.message ??
        `HTTP_${resposta.status}`
      );

      if (resposta.status === 401) {
        throw new Error(
          "Sessão expirada. Entre novamente no FootEra."
        );
      }

      if (resposta.status === 403) {
        throw new Error(
          `Permissão financeira negada: ${codigo}`
        );
      }

      throw new Error(codigo);
    }

    return dados;
  }

  async function carregarAutorizacaoEstornoAdmin(
    pagamentoId: string
  ): Promise<void> {
    setCarregandoOperacaoEstornoId(pagamentoId);
    setAutorizacoesEstornoAdmin((anterior) => {
      const novo = { ...anterior };
      delete novo[pagamentoId];
      return novo;
    });

    setErrosOperacaoEstorno((anterior) => ({
      ...anterior,
      [pagamentoId]: "",
    }));

    try {
      const dados = await requisicaoEstornoAdmin(
        pagamentoId,
        "autorizacao"
      );

      setAutorizacoesEstornoAdmin((anterior) => ({
        ...anterior,
        [pagamentoId]: dados.autorizacao,
      }));
    } catch (erro) {
      // Uma autorizacao ainda nao solicitada
      // retorna 404, sem representar falha financeira.
      const mensagem =
        erro instanceof Error ? erro.message : "";

      if (mensagem === "BILLING_AUTORIZACAO_NAO_ENCONTRADA") {
        setAutorizacoesEstornoAdmin((anterior) => ({
          ...anterior,
          [pagamentoId]: null,
        }));
      } else {
        setErrosOperacaoEstorno((anterior) => ({
          ...anterior,
          [pagamentoId]: mensagem || "Falha na consulta.",
        }));
      }
    } finally {
      setCarregandoOperacaoEstornoId(null);
    }
  }

  async function carregarPreviaEstornoAdmin(
    pagamentoId: string
  ): Promise<void> {
    setCarregandoOperacaoEstornoId(pagamentoId);
    setPreviasEstornoAdmin((anterior) => {
      const novo = { ...anterior };
      delete novo[pagamentoId];
      return novo;
    });

    setErrosOperacaoEstorno((anterior) => ({
      ...anterior,
      [pagamentoId]: "",
    }));

    try {
      const dados = await requisicaoEstornoAdmin(
        pagamentoId,
        "previa"
      );

      setPreviasEstornoAdmin((anterior) => ({
        ...anterior,
        [pagamentoId]: dados,
      }));
    } catch (erro) {
      setErrosOperacaoEstorno((anterior) => ({
        ...anterior,
        [pagamentoId]:
          erro instanceof Error
            ? erro.message
            : "Falha ao consultar a prévia.",
      }));
    } finally {
      setCarregandoOperacaoEstornoId(null);
    }
  }

async function carregarStatusOperacionalEstornoAdmin(
  pagamentoId: string
): Promise<void> {
  if (carregandoOperacaoEstornoId !== null) {
    return;
  }

  setCarregandoOperacaoEstornoId(pagamentoId);

  setErrosOperacaoEstorno((anterior) => ({
    ...anterior,
    [pagamentoId]: "",
  }));

  try {
    const resposta = await fetch(
      `${API.BASE_URL}/api/admin/billing/estornos/${encodeURIComponent(
        pagamentoId
      )}/status`,
      {
        method: "GET",
        headers: authHeaders(),
        credentials: "same-origin",
      }
    );

    const dados = await resposta.json().catch(() => null);

    if (!resposta.ok || dados?.ok !== true) {
      const codigo = String(
        dados?.code ?? `HTTP_${resposta.status}`
      );

      if (resposta.status === 401) {
        throw new Error(
          "Sessão expirada. Entre novamente no FootEra."
        );
      }

      if (resposta.status === 403) {
        throw new Error(
          `Permissão financeira negada: ${codigo}`
        );
      }

      throw new Error(codigo);
    }

    setStatusOperacionalEstornoAdmin((anterior) => ({
      ...anterior,
      [pagamentoId]:
        dados as StatusOperacionalEstornoAdmin,
    }));
  } catch (erro) {
    setErrosOperacaoEstorno((anterior) => ({
      ...anterior,
      [pagamentoId]:
        erro instanceof Error
          ? erro.message
          : "Não foi possível consultar o estado financeiro.",
    }));
  } finally {
    setCarregandoOperacaoEstornoId(null);
  }
}

  async function executarAcaoAutorizacaoEstornoAdmin(
    item: Pick<PendenciaFinanceiraAdmin, "pagamentoId" | "valor" | "moeda">,
    acao: "solicitar" | "aprovar" | "revogar"
  ): Promise<void> {
    const pagamentoId = item.pagamentoId;

    if (carregandoOperacaoEstornoId !== null) {
      return;
    }

    let corpo: Record<string, unknown> = {};

    if (acao === "solicitar") {
      const motivo = window.prompt(
        "Descreva por que este pagamento exige estorno. " +
        "Informe pelo menos 20 caracteres:"
      );

      if (motivo === null) {
        return;
      }

      const motivoNormalizado = motivo.trim();

      if (
        motivoNormalizado.length < 20 ||
        motivoNormalizado.length > 1000
      ) {
        setErrosOperacaoEstorno((anterior) => ({
          ...anterior,
          [pagamentoId]:
            "O motivo deve conter entre 20 e 1000 caracteres.",
        }));
        return;
      }

      corpo = { motivo: motivoNormalizado };
    } else {
      const mensagem =
        acao === "aprovar"
          ? `Aprovar a autorização administrativa para o pagamento ${pagamentoId}, no valor de ${item.moeda} ${item.valor}? Isso NÃO executa o estorno.`
          : `Revogar a autorização do pagamento ${pagamentoId}? Uma autorização consumida não pode ser revogada por esta operação.`;

      if (!window.confirm(mensagem)) {
        return;
      }
    }

    setCarregandoOperacaoEstornoId(pagamentoId);

    setErrosOperacaoEstorno((anterior) => ({
      ...anterior,
      [pagamentoId]: "",
    }));

    setMensagensOperacaoEstorno((anterior) => ({
      ...anterior,
      [pagamentoId]: "",
    }));

    try {
      await requisicaoEstornoAdmin(
        pagamentoId,
        acao,
        corpo
      );

      setMensagensOperacaoEstorno((anterior) => ({
        ...anterior,
        [pagamentoId]:
          acao === "solicitar"
            ? "Solicitação registrada. Outro administrador autorizado deverá aprovar."
            : acao === "aprovar"
              ? "Autorização aprovada. Nenhum estorno foi executado."
              : "Autorização revogada. Nenhum estorno foi executado.",
      }));

      // A consulta posterior usa a rota ja existente.
      // Atualiza a listagem sem realizar outro POST.
      await carregarPendenciasFinanceiras(
        pendenciasPagina,
        pendenciasStatus,
        pendenciasPagamentoId
      );

      // Invalida a previa antiga apos qualquer alteracao.
      setPreviasEstornoAdmin((anterior) => {
        const novo = { ...anterior };
        delete novo[pagamentoId];
        return novo;
      });

      // Consulta novamente o estado persistido.
      // Nao repete o POST administrativo.
      try {
        const atualizada = await requisicaoEstornoAdmin(
          pagamentoId,
          "autorizacao"
        );

        setAutorizacoesEstornoAdmin((anterior) => ({
          ...anterior,
          [pagamentoId]: atualizada.autorizacao,
        }));
      } catch {
        setAutorizacoesEstornoAdmin((anterior) => {
          const novo = { ...anterior };
          delete novo[pagamentoId];
          return novo;
        });
      }
    } catch (erro) {
      setErrosOperacaoEstorno((anterior) => ({
        ...anterior,
        [pagamentoId]:
          erro instanceof Error
            ? erro.message
            : "Operação administrativa não concluída.",
      }));
    } finally {
      setCarregandoOperacaoEstornoId(null);
    }
  }

  type DiagnosticoItem = {
    nome: string;
    url: string;
    status: DiagnosticoStatus;
    httpStatus?: number;
    tempoMs?: number;
    detalhes?: string;
  };

  type PushPermissaoStatus = "granted" | "denied" | "default" | "unsupported";

  const [diagLoading, setDiagLoading] = useState(false);
  const [diagUltimaExecucao, setDiagUltimaExecucao] = useState<string | null>(null);
  const [diagItems, setDiagItems] = useState<DiagnosticoItem[]>([]);
  const [diagPushLoading, setDiagPushLoading] = useState(false);
  const [diagPushResultado, setDiagPushResultado] = useState<{
    type: "success" | "error";
    msg: string;
  } | null>(null);

  const [adminPushBusy, setAdminPushBusy] = useState(false);
  const [adminPushAtivo, setAdminPushAtivo] = useState(false);
  const [adminPushPermissao, setAdminPushPermissao] =
    useState<PushPermissaoStatus>("default");
  const [adminPushResultado, setAdminPushResultado] = useState<{
    type: "success" | "error" | "info";
    msg: string;
  } | null>(null);

  const [dados, setDados] = useState<any>(EMPTY_DASH);
  const [dashLoading, setDashLoading] = useState(true);
  const [exercicios, setExercicios] = useState<any[]>([]);
  const [treinos, setTreinos] = useState<Treinos[]>([]);
  const [professores, setProfessores] = useState<any[]>([]);
  const [profLoading, setProfLoading] = useState(false);
  const [profErro, setProfErro] = useState<string>("");
  const [profQ, setProfQ] = useState("");
  const [profDebQ, setProfDebQ] = useState("");
  const [profPage, setProfPage] = useState(1);
  const [profParceiroFiltro, setProfParceiroFiltro] = useState<
    "todos" | "parceiros" | "naoParceiros"
  >("todos");
  const [ordenacaoProfessores, setOrdenacaoProfessores] = useState<OrdenacaoProfessoresAdmin>("nome_asc");
  const profPageSize = 20;
  const [profTotal, setProfTotal] = useState(0);
  const [desafios, setDesafios] = useState<any[]>([]);
  const [configuracoes, setConfiguracoes] = useState<any>(null);

  const [maintenanceCustomAt, setMaintenanceCustomAt] = useState("");
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [maintenanceTick, setMaintenanceTick] = useState(Date.now());

  const [usuarios, setUsuarios] = useState<UsuarioAdmin[]>([]);
  const [carregandoUsuarios, setCarregandoUsuarios] = useState(false);
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [tipoFiltro, setTipoFiltro] = useState<UsuarioTipo>("");
  const [destaqueFiltro, setDestaqueFiltro] = useState<DestaqueFiltro>("");
  const [ordenacaoUsuarios, setOrdenacaoUsuarios] =  useState<OrdenacaoUsuarios>("nome_asc");
  const [pagina, setPagina] = useState(1);
  const pageSize = 20;
  const [totalUsuarios, setTotalUsuarios] = useState(0);
  const [exQ, setExQ] = useState("");
  const [exDebQ, setExDebQ] = useState("");
  const [exCat, setExCat] = useState<string>("");
  const [exFiltroVideo, setExFiltroVideo] = useState<
    "todos" | "com_video" | "sem_video"
  >("todos");
  const [exFiltroOrigem, setExFiltroOrigem] = useState<
    "todos" | "catalogo" | "personalizado"
  >("todos");
  const [trQ, setTrQ] = useState("");
  const [trDebQ, setTrDebQ] = useState("");
  const [trCat, setTrCat] = useState<string>("");
  const [ordenacaoExercicios, setOrdenacaoExercicios] =
    useState<OrdenacaoConteudoAdmin>("uso_desc");
  const [ordenacaoTreinos, setOrdenacaoTreinos] = useState<OrdenacaoConteudoAdmin>("uso_desc");
  const [treinoAdminAbertoId, setTreinoAdminAbertoId] = useState<string | null>(null);
  const [treinoAdminDetalhes, setTreinoAdminDetalhes] = useState<Record<string, any>>({});
  const [treinoAdminLoadingId, setTreinoAdminLoadingId] = useState<string | null>(null);
  const [treinoAdminErros, setTreinoAdminErros] = useState<Record<string, string>>({});
  const [usuarioParaExcluir, setUsuarioParaExcluir] =
    useState<UsuarioAdmin | null>(null);

  const [modoExclusaoAdmin, setModoExclusaoAdmin] =
    useState<"papeis" | "conta">("papeis");

  const [papeisSelecionadosAdmin, setPapeisSelecionadosAdmin] =
    useState<string[]>([]);

  const [confirmacaoExclusaoAdmin, setConfirmacaoExclusaoAdmin] =
    useState("");

  const [motivoExclusaoAdmin, setMotivoExclusaoAdmin] =
    useState("");

  const [exclusaoAdminBusy, setExclusaoAdminBusy] =
    useState(false);
  const [detalheAberto, setDetalheAberto] = useState(false);
  const [userSelecionado, setUserSelecionado] = useState<UsuarioDetalhe | null>(null);
  const [loadingDetalhe, setLoadingDetalhe] = useState(false);
  const [acaoBusyId, setAcaoBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; msg: string } | null>(null);
  const [erroUsuarios, setErroUsuarios] = useState<string>("");
  const [usersBase] = useState<string>(USERS_ENDPOINT);
  const [modPendentes, setModPendentes] = useState<ModeracaoItem[]>([]);
  const [modTotal, setModTotal] = useState(0);
  const [modPage, setModPage] = useState(1);
  const modPageSize = 20;
  const [modLoading, setModLoading] = useState(false);
  const [player, setPlayer] = useState<{ src: string; kind: "video" | "iframe" | "image" } | null>(null);
  const [modStatus, setModStatus] = useState<"pendente" | "aprovado" | "invalido" | "todos">("pendente");
  const [meId, setMeId] = useState<string | null>(null);
  const [canManageAdmins, setCanManageAdmins] = useState(false);
  const [adminNivel, setAdminNivel] = useState<number>(0);
  const [profDeleteModalOpen, setProfDeleteModalOpen] = useState(false);
  const [profToDelete, setProfToDelete] = useState<{ id: string; nome?: string } | null>(null);
  const [profDeleteBusy, setProfDeleteBusy] = useState(false);
  const [profDeleteErr, setProfDeleteErr] = useState<string>("");
  const [metTab, setMetTab] = useState<"pendentes" | "minhas" | "todas">("pendentes");
  const [metMinhas, setMetMinhas] = useState<MetodologiaPendente[]>([]);
  const [metMinhasLoading, setMetMinhasLoading] = useState(false);
  const [metMinhasErro, setMetMinhasErro] = useState("");
  const [metMinhasTotal, setMetMinhasTotal] = useState(0);
  const [metMinhasPage, setMetMinhasPage] = useState(1);
  const [metTodas, setMetTodas] = useState<any[]>([]);
  const [metTodasLoading, setMetTodasLoading] = useState(false);
  const [metTodasErro, setMetTodasErro] = useState("");
  const [metTodasTotal, setMetTodasTotal] = useState(0);
  const [metTodasPage, setMetTodasPage] = useState(1);
  const [metTodasCriador, setMetTodasCriador] = useState("");
  const [metTodasCriadorDeb, setMetTodasCriadorDeb] = useState("");
  const [metTodasCriadorTipo, setMetTodasCriadorTipo] = useState<TipoCriadorMetodologia>("");
  const [metTodasOrdenacao, setMetTodasOrdenacao] = useState<OrdenacaoMetodologiasAdmin>("criado_desc");

  type MetodologiaItemPreview = {
    id: string;
    semana: number;
    ordem: number;
    tipo: string;
    titulo: string;
    videoUrl?: string | null;
    thumbUrl?: string | null;
    duracaoMin?: number | null;
    treinoProgramadoId?: string | null;
    treinoProgramado?: {
      id: string;
      nome: string;
      codigo: string;
      descricao?: string | null;
      exercicios?: Array<{
        id: string;
        ordem?: number | null;
        repeticoes?: string | null;
        exercicio?: {
          id: string;
          nome?: string | null;
          codigo?: string | null;
          nivel?: string | null;
          descricao?: string | null;
          videoDemonstrativoUrl?: string | null;
        } | null;
      }> | null;

      imagemUrl?: string | null;
      nivel?: string | null;
      categoria?: any;
      pontuacao?: number | null;
      duracao?: number | null;
    } | null;
  };


  type MetodologiaPendente = {
    id: string;
    titulo: string;
    descricao?: string | null;
    capaUrl?: string | null;
    nivel?: string | null;
    categorias?: any[];
    ativo: boolean;
    criadoEm?: string | null;
    origemTipo: "LEARNING" | "AVULSA";
    videoCount?: number;
    aulaCount?: number;
    aulaAoVivoCount?: number;
    aulasAoVivoCount?: number;
    treinoCount?: number;
    materialCount?: number;
    desafioCount?: number;
    estruturaCount?: number;
    totalAssinantes?: number;
    criadorUsuario?: {
      id: string;
      nome?: string | null;
      nomeDeUsuario?: string | null;
      email?: string | null;
      foto?: string | null;
      tipo?: string | null;
      parceiro?: boolean | null;
    } | null;
    _count?: { assinantes?: number; itens?: number; estruturas?: number };
    itens?: MetodologiaItemPreview[];
  };

  type MetodologiaDetail = MetodologiaPendente & {
    itens?: Array<{
      id: string;
      semana: number;
      ordem: number;
      titulo: string;
      descricao?: string | null;
      tipo: string;
      pontos?: number | null;
      publicado?: boolean | null;
      criadoEm?: string | null;
      atualizadoEm?: string | null;
      videoUrl?: string | null;
      thumbUrl?: string | null;
      duracaoMin?: number | null;
      treinoProgramadoId?: string | null;
      treinoProgramado?: {
        id: string;
        nome: string;
        codigo: string;
        descricao?: string | null;
        exercicios?: Array<{
          id: string;
          ordem?: number | null;
          repeticoes?: string | null;
          exercicio?: {
            id: string;
            nome?: string | null;
            codigo?: string | null;
            nivel?: string | null;
            descricao?: string | null;
            videoDemonstrativoUrl?: string | null;
          } | null;
        }> | null;

        imagemUrl?: string | null;
        nivel?: string | null;
        categoria?: any;
        pontuacao?: number | null;
        duracao?: number | null;
        parceiro?: boolean | null;
        metodologia?: boolean | null;
      } | null;
    }>;
  };

  const [metPendentes, setMetPendentes] = useState<MetodologiaPendente[]>([]);
  const [metLoading, setMetLoading] = useState(false);
  const [metErro, setMetErro] = useState<string>("");
  const [metQ, setMetQ] = useState("");
  const [metDebQ, setMetDebQ] = useState("");
  const [metPage, setMetPage] = useState(1);
  const [metTotal, setMetTotal] = useState(0);
  const metPageSize = 20;
  const [metDetailOpen, setMetDetailOpen] = useState(false);
  const [metDetailLoading, setMetDetailLoading] = useState(false);
  const [metDetail, setMetDetail] = useState<MetodologiaDetail | null>(null);
  const [metDetailErr, setMetDetailErr] = useState<string>("");

  function showToast(type: "success" | "error", msg: string) {
    setToast({ type, msg });
    window.clearTimeout((showToast as any)._t);
    (showToast as any)._t = window.setTimeout(() => setToast(null), 3500);
  }

  function nomeCriadorTreinoAdmin(t: any) {
    return String(
      t?.criador?.nome ??
        t?.criadorNome ??
        t?.criadoPorNome ??
        t?.ownerNome ??
        t?.donoNome ??
        t?.criadorProfessor?.usuario?.nome ??
        t?.criadorProfessor?.nome ??
        t?.Professor?.usuario?.nome ??
        t?.Professor?.nome ??
        t?.criadorUsuario?.nome ??
        t?.criadorUsuario?.nomeDeUsuario ??
        t?.criadoPor?.nome ??
        t?.usuarioCriador?.nome ??
        t?.professor?.usuario?.nome ??
        t?.professor?.nome ??
        t?.clube?.nome ??
        t?.clube?.usuario?.nome ??
        t?.escolinha?.nome ??
        t?.escolinha?.usuario?.nome ??
        "Não identificado"
    );
  }

  function tipoCriadorTreinoAdmin(t: any) {
    return String(
      t?.criador?.tipo ??
        t?.criadorTipo ??
        t?.criadorUsuario?.tipo ??
        t?.criadoPor?.tipo ??
        t?.usuarioCriador?.tipo ??
        t?.tipoUsuario ??
        t?.ownerTipo ??
        t?.donoTipo ??
        (t?.criadorProfessor || t?.Professor || t?.professorId || t?.criadorProfessorId
          ? "Professor"
          : t?.clubeId
          ? "Clube"
          : t?.escolinhaId
          ? "Escolinha"
          : "")
    );
  }

  function nomeExercicioTreinoAdmin(ex: any) {
    return String(
      ex?.nome ??
        ex?.titulo ??
        ex?.exercicio?.nome ??
        ex?.exercicioTemporario?.nome ??
        ex?.exercicioPersonalizado?.nome ??
        "Exercício"
    );
  }

  async function toggleDetalhesTreinoAdmin(t: any) {
    const id = String(t?.id || "").trim();
    if (!id) return;

    if (treinoAdminAbertoId === id) {
      setTreinoAdminAbertoId(null);
      return;
    }

    setTreinoAdminAbertoId(id);

    if (treinoAdminDetalhes[id]) return;

    setTreinoAdminLoadingId(id);
    setTreinoAdminErros((prev) => ({ ...prev, [id]: "" }));

    const urls = [
      `${API.BASE_URL}/api/treinos/programados/${encodeURIComponent(id)}`,
      `${API.BASE_URL}/api/treinosprogramados/${encodeURIComponent(id)}`,
      `${API.BASE_URL}/api/treinos/${encodeURIComponent(id)}`,
    ];

    let detalhe: any = null;
    let ultimoErro = "";

    try {
      for (const url of urls) {
        const r = await fetch(url, { headers: authHeaders() });
        if (!r.ok) {
          ultimoErro = `HTTP ${r.status}`;
          continue;
        }

        const j = await r.json().catch(() => null);
        detalhe = j?.data ?? j?.item ?? j;
        if (detalhe) break;
      }

      if (!detalhe) {
        setTreinoAdminErros((prev) => ({
          ...prev,
          [id]: `Não foi possível carregar os detalhes do treino${ultimoErro ? ` (${ultimoErro})` : ""}.`,
        }));
        return;
      }

      setTreinoAdminDetalhes((prev) => ({
        ...prev,
        [id]: { ...t, ...detalhe },
      }));
    } catch (e: any) {
      setTreinoAdminErros((prev) => ({
        ...prev,
        [id]: e?.message || "Falha de rede ao carregar detalhes do treino.",
      }));
    } finally {
      setTreinoAdminLoadingId((atual) => (atual === id ? null : atual));
    }
  }

    async function atualizarStatusPushAdmin() {
    try {
      if (typeof window === "undefined" || !("Notification" in window)) {
        setAdminPushPermissao("unsupported");
        setAdminPushAtivo(false);
        return;
      }

      setAdminPushPermissao(Notification.permission as PushPermissaoStatus);

      if (!("serviceWorker" in navigator)) {
        setAdminPushAtivo(false);
        return;
      }

      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = registration
        ? await registration.pushManager.getSubscription()
        : null;

      setAdminPushAtivo(!!subscription);
    } catch {
      setAdminPushAtivo(false);
    }
  }

  async function ativarNotificacoesAdmin() {
    setAdminPushBusy(true);
    setAdminPushResultado(null);

    try {
      await ativarPushNotifications();
      await atualizarStatusPushAdmin();

      setAdminPushResultado({
        type: "success",
        msg: "Notificações ativadas para este admin neste navegador. Agora o teste do Diagnóstico pode enviar push.",
      });

      showToast("success", "Notificações do admin ativadas.");
    } catch (e: any) {
      await atualizarStatusPushAdmin();

      setAdminPushResultado({
        type: "error",
        msg:
          e?.message ||
          "Não foi possível ativar notificações para este admin.",
      });
    } finally {
      setAdminPushBusy(false);
    }
  }

  async function desativarNotificacoesAdmin() {
    setAdminPushBusy(true);
    setAdminPushResultado(null);

    try {
      await desativarPushNotifications();
      await atualizarStatusPushAdmin();

      setAdminPushResultado({
        type: "success",
        msg: "Notificações desativadas para este admin neste navegador.",
      });

      showToast("success", "Notificações do admin desativadas.");
    } catch (e: any) {
      setAdminPushResultado({
        type: "error",
        msg:
          e?.message ||
          "Não foi possível desativar notificações para este admin.",
      });
    } finally {
      setAdminPushBusy(false);
    }
  }

  async function testarPushDiagnostico() {
    setDiagPushLoading(true);
    setDiagPushResultado(null);

    try {
      const r = await fetch(`${API.BASE_URL}/api/notificacoes/push/test`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
      });

      const txt = await r.text().catch(() => "");
      let json: any = null;

      try {
        json = txt ? JSON.parse(txt) : null;
      } catch {
        json = null;
      }

      if (!r.ok) {
        setDiagPushResultado({
          type: "error",
          msg:
            json?.message ||
            txt ||
            `Erro ao testar push. HTTP ${r.status}`,
        });
        return;
      }

      const qtdWeb = Number(json?.pushSubscriptions || 0);
      const qtdNative = Number(json?.nativePushTokens || 0);
      const qtdTotal = Number(json?.totalDispositivos ?? qtdWeb + qtdNative);

      setDiagPushResultado({
        type: "success",
        msg:
          qtdTotal > 0
            ? "Push de teste enviado. Confira a central de notificações do navegador e a página /notificacoes."
            : "Notificação interna criada, mas este admin não tem dispositivo push cadastrado. Vá em Admin > Configurações > Notificações do admin e clique em Ativar notificações.",
      });
    } catch (e: any) {
      setDiagPushResultado({
        type: "error",
        msg: e?.message || "Falha de rede ao testar push.",
      });
    } finally {
      setDiagPushLoading(false);
    }
  }

  async function checarEndpoint(nome: string, path: string): Promise<DiagnosticoItem> {
    const inicio = performance.now();
    const url = `${API.BASE_URL}${path}`;

    try {
      const res = await fetch(url, { headers: authHeaders() });
      const tempoMs = Math.round(performance.now() - inicio);
      const txt = await res.text().catch(() => "");

      return {
        nome,
        url,
        status: res.ok ? "ok" : "erro",
        httpStatus: res.status,
        tempoMs,
        detalhes: res.ok
          ? "Resposta OK"
          : txt.slice(0, 280) || res.statusText || "Erro sem corpo de resposta.",
      };
    } catch (e: any) {
      const tempoMs = Math.round(performance.now() - inicio);

      return {
        nome,
        url,
        status: "erro",
        tempoMs,
        detalhes: e?.message || "Falha de rede.",
      };
    }
  }

  async function rodarDiagnostico() {
    setDiagLoading(true);

    const endpoints = [
      { nome: "Health da API", path: "/api/health" },
      { nome: "Diagnóstico backend", path: "/api/admin/diagnostico" },
      { nome: "Dashboard admin", path: "/api/admin" },
      { nome: "Admin logado", path: "/api/admin/me" },
      { nome: "Push public key", path: "/api/notificacoes/push/public-key" },
      { nome: "Notificações do usuário", path: "/api/notificacoes/me" },
      { nome: "Badge de notificações", path: "/api/notificacoes/badge" },
      { nome: "Configurações", path: "/api/configuracoes" },
      { nome: "Professores", path: "/api/professores?page=1&pageSize=1" },
      { nome: "Exercícios", path: "/api/exercicios" },
      { nome: "Treinos programados", path: "/api/treinos/programados" },
      {
        nome: "Metodologias pendentes",
        path: "/api/admin/metodologias/pendentes?page=1&pageSize=1",
      },
      { nome: "Assinaturas overview", path: "/api/admin/assinantes/overview" },
    ];

    setDiagItems(
      endpoints.map((e) => ({
        nome: e.nome,
        url: `${API.BASE_URL}${e.path}`,
        status: "carregando" as DiagnosticoStatus,
      }))
    );

    try {
      const results: DiagnosticoItem[] = [];

      for (const e of endpoints) {
        const result = await checarEndpoint(e.nome, e.path);
        results.push(result);
        setDiagItems([...results]);
      }

      setDiagUltimaExecucao(new Date().toLocaleString("pt-BR"));
    } finally {
      setDiagLoading(false);
    }
  }

type AssinanteListItem = {
  id: string;
  plano: string;
  startsAt: string;
  canceledAt?: string | null;
  ativo: boolean;
  renovaEm?: string | null;
  contextoKey?: string | null;
  contextoKind?: string | null;
  contextoTipo?: string | null;
  contextoPerfilId?: string | null;
  contextoOrganizacaoId?: string | null;
  contextoLegacyOrganizationId?: string | null;
  usuario: {
    id: string;
    nome: string | null;
    nomeDeUsuario: string | null;
    email: string | null;
    tipo: string | null;
    foto: string | null;
    dataCriacao: string | null;
  };
};

interface FeedbackAdmin {
  id: string;
  tipo: string;
  mensagem: string;
  createdAt: string;
  lidoEm?: string | null;
  usuario?: {
    id: string;
    nome?: string | null;
    nomeDeUsuario?: string | null;
    email?: string | null;
    tipo?: string | null;
  } | null;
}

const [dashErro, setDashErro] = useState<string | null>(null);
const [assQ, setAssQ] = useState("");
const [assDebQ, setAssDebQ] = useState("");
const [assPlano, setAssPlano] = useState<string>("");
const [assAtivo, setAssAtivo] = useState<string>("");
const [assTipo, setAssTipo] = useState<string>("");
const [assPage, setAssPage] = useState(1);
const [assOrdenacao, setAssOrdenacao] = useState<OrdenacaoAssinaturasAdmin>("nome_asc");
const [assDeleteBusyId, setAssDeleteBusyId] = useState<string | null>(null);
const assPageSize = 20;
const [assLoading, setAssLoading] = useState(false);
const [assErro, setAssErro] = useState<string>("");
const [assinantes, setAssinantes] = useState<AssinanteListItem[]>([]);
const [assTotal, setAssTotal] = useState(0);
const [assOverview, setAssOverview] = useState<{ total: number; ativos: number; cancelados: number; porPlano: Record<string, {total:number; ativos:number}> } | null>(null);
const [fbItems, setFbItems] = useState<FeedbackAdmin[]>([]);
const [fbLoading, setFbLoading] = useState(false);
const [fbError, setFbError] = useState<string | null>(null);
const [fbTipo, setFbTipo] = useState<string>("");
const [fbFrom, setFbFrom] = useState<string>("");
const [fbOnlyUnread, setFbOnlyUnread] = useState(false);
const [profParceiroBusyId, setProfParceiroBusyId] = useState<string | null>(null);

const [expandedTreinoItemId, setExpandedTreinoItemId] = useState<string | null>(null);

 function safeJsonParse(txt: string) {
    try {
      return txt ? JSON.parse(txt) : null;
    } catch {
      return null;
    }
  }

type AcaoConta = "bloquear" | "desbloquear" | "reativar" | "restaurar";

async function carregarMinhasMetodologiasAdmin(page: number) {
  setMetMinhasLoading(true);
  setMetMinhasErro("");

  try {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("pageSize", String(metPageSize));
    if (metDebQ) params.set("q", metDebQ);

    const r = await fetch(`${API.BASE_URL}/api/admin/metodologias/minhas?${params}`, {
      headers: authHeaders(),
    });

    const txt = await r.text().catch(() => "");
    if (!r.ok) {
      setMetMinhas([]);
      setMetMinhasTotal(0);
      setMetMinhasErro(txt || `Erro HTTP ${r.status}`);
      return;
    }

    const json = txt ? JSON.parse(txt) : {};
    const items = Array.isArray(json.items) ? json.items : [];

    setMetMinhas(items);
    setMetMinhasTotal(Number(json.total || 0));
    setMetMinhasPage(Number(json.page || page));
  } catch (e: any) {
    setMetMinhas([]);
    setMetMinhasTotal(0);
    setMetMinhasErro(e?.message || "Falha de rede ao carregar minhas metodologias.");
  } finally {
    setMetMinhasLoading(false);
  }
}

async function apagarMinhaMetodologiaAdmin(id: string, titulo?: string, origemTipo: "LEARNING" | "AVULSA" = "LEARNING") {
  const ok = window.confirm(
    `Tem certeza que deseja apagar a metodologia "${titulo || "sem título"}"?`
  );
  if (!ok) return;

  setAcaoBusyId(id);

  try {
    const r = await fetch(
      `${API.BASE_URL}/api/admin/metodologias/${id}?origemTipo=${encodeURIComponent(origemTipo)}`,
      {
        method: "DELETE",
        headers: authHeaders(),
      }
    );

    const txt = await r.text().catch(() => "");
    if (!r.ok) {
      showToast("error", txt || `Erro HTTP ${r.status}`);
      return;
    }

    setMetMinhas((prev) => prev.filter((m) => m.id !== id));
    setMetMinhasTotal((prev) => Math.max(0, prev - 1));
    showToast("success", "Metodologia apagada com sucesso.");
  } catch (e: any) {
    showToast("error", e?.message || "Falha de rede ao apagar metodologia.");
  } finally {
    setAcaoBusyId(null);
  }
}

async function ativarMetodologiaAdmin(
  id: string,
  origemTipo: "LEARNING" | "AVULSA",
  titulo?: string
) {
  setAcaoBusyId(id);

  try {
    const r = await fetch(`${API.BASE_URL}/api/admin/metodologias/${id}/ativo`, {
      method: "PATCH",
      headers: {
        ...authHeaders({ "Content-Type": "application/json" }),
      },
      body: JSON.stringify({
        ativo: true,
        origemTipo,
      }),
    });

    const txt = await r.text().catch(() => "");
    let json: any = null;
    try {
      json = txt ? JSON.parse(txt) : null;
    } catch {
      json = null;
    }

    if (!r.ok) {
      showToast("error", json?.message || txt || `Erro HTTP ${r.status}`);
      return;
    }

    setMetPendentes((prev) => prev.filter((m) => m.id !== id));
    setMetTotal((prev) => Math.max(0, prev - 1));

    showToast(
      "success",
      `Metodologia "${titulo || "sem título"}" ativada com sucesso.`
    );

    carregarTodasMetodologiasAdmin(metTodasPage);
  } catch (e: any) {
    showToast("error", e?.message || "Erro ao ativar metodologia.");
  } finally {
    setAcaoBusyId(null);
  }
}

function renderMetodologiaAdminActions(
  item: any,
  tabOrigem: "pendentes" | "minhas" | "todas"
) {
  const origemTipo = String(
    item?.origemTipo || item?.origemRegistro || "LEARNING"
  ).toUpperCase() as "LEARNING" | "AVULSA";

  if (tabOrigem === "pendentes") {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            window.location.href = getAdminMetodologiaHref(item);
          }}
          className="inline-flex h-10 px-4 rounded-xl bg-[#216c43] text-white font-semibold items-center"
        >
          Ver metodologia
        </button>

        <button
          type="button"
          onClick={() => ativarMetodologiaAdmin(item.id, origemTipo, item.titulo)}
          className="inline-flex h-10 px-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold items-center"
          disabled={acaoBusyId === item.id}
        >
          {acaoBusyId === item.id ? "Ativando..." : "Ativar"}
        </button>
      </>
    );
  }

  if (tabOrigem === "minhas") {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            window.location.href = getAdminMetodologiaHref(item);
          }}
          className="inline-flex h-10 px-4 rounded-xl bg-[#216c43] text-white font-semibold items-center"
        >
          Gerenciar
        </button>

        <button
          type="button"
          onClick={() => {
            window.location.href =
              `/learning/create?id=${item.id}` +
              `&tipo=${encodeURIComponent(item.tipo || "")}` +
              `&origem=${origemTipo === "AVULSA" ? "avulsa" : "learning"}`;
          }}
          className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-3 h-10 text-slate-700"
          title="Editar metodologia"
        >
          <Pencil className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() =>
            apagarMinhaMetodologiaAdmin(item.id, item.titulo, origemTipo)
          }
          className="inline-flex items-center justify-center rounded-xl border border-red-200 bg-white px-3 h-10 text-red-600"
          title="Apagar metodologia"
          disabled={acaoBusyId === item.id}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          window.location.href = getAdminMetodologiaHref(item);
        }}
        className="inline-flex h-10 px-4 rounded-xl bg-[#216c43] text-white font-semibold items-center"
      >
        Ver metodologia
      </button>
    </>
  );
}

async function bloquearOuReativarConta(
  usuarioId: string,
  acao: AcaoConta
) {
  setAcaoBusyId(usuarioId);

  try {
    let body: any = undefined;

    if (acao === "bloquear") {
      const motivo = prompt("Motivo do bloqueio? (opcional)") ?? "";
      body = { motivo: String(motivo) };
    }

    const acaoToPath: Record<AcaoConta, string> = {
      bloquear: "bloquear",
      desbloquear: "reativar",
      reativar: "reativar",
      restaurar: "restaurar",
    };

    const url = `${API.BASE_URL}/api/admin/usuarios/${usuarioId}/${acaoToPath[acao]}`;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 30000);
    const resp = await fetch(url, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    }).finally(() => window.clearTimeout(timeout));

    const txt = await resp.text().catch(() => "");
    const data = safeJsonParse(txt);

    if (!resp.ok) {
      const msg = (data as any)?.message || txt || `Erro HTTP ${resp.status}`;
      showToast("error", msg);
      return;
    }

    const current =
      usuarios.find((u) => u.id === usuarioId) ||
      (userSelecionado?.id === usuarioId ? userSelecionado : null);

    const nome = current?.nome ?? current?.nomeDeUsuario ?? "(sem nome)";
    const email = current?.email ?? "";

    const updated = (data as any)?.usuario?.id ? (data as any).usuario : ((data as any)?.id ? data : null);

    if (updated?.id) {
      setUsuarios((prev) =>
        prev.map((u) => (u.id === updated.id ? { ...u, ...updated } : u))
      );

      setUserSelecionado((prev) =>
        prev?.id === updated.id ? { ...prev, ...updated } : prev
      );
    } else {
      setUsuarios((prev) =>
        prev.map((u) =>
          u.id === usuarioId
            ? {
                ...u,
                status:
                  acao === "bloquear" ? "BLOQUEADO" : "ATIVO",
                blockedReason:
                  acao === "bloquear"
                    ? (body?.motivo?.trim() || "Bloqueado pelo administrador.")
                    : null,
                deletedAt: (acao === "restaurar" || acao === "reativar") ? null : u.deletedAt,
              }
            : u
        )
      );

      setUserSelecionado((prev) =>
        prev?.id === usuarioId
          ? {
              ...prev,
              status: acao === "bloquear" ? "BLOQUEADO" : "ATIVO",
              blockedReason:
                acao === "bloquear"
                  ? (body?.motivo?.trim() || "Bloqueado pelo administrador.")
                  : null,
              deletedAt: (acao === "restaurar" || acao === "reativar") ? null : prev.deletedAt,
            }
          : prev
      );
    }

    showToast(
      "success",
      acao === "bloquear"
        ? `Você bloqueou a conta de ${nome}${email ? ` (${email})` : ""}.`
        : acao === "desbloquear"
        ? `Você desbloqueou a conta de ${nome}${email ? ` (${email})` : ""}.`
        : acao === "restaurar"
        ? `Você restaurou a conta de ${nome}${email ? ` (${email})` : ""}.`
        : `Você reativou a conta de ${nome}${email ? ` (${email})` : ""}.`
    );
  } catch (e: any) {
    const msg =
      e?.name === "AbortError"
        ? "A requisição demorou demais e foi cancelada (timeout)."
        : e?.message || "Falha ao executar ação.";
    showToast("error", msg);
  } finally {
    setAcaoBusyId(null);
  }
}

function abrirGerenciamentoExclusao(u: UsuarioAdmin) {
  setUsuarioParaExcluir(u);
  setModoExclusaoAdmin("papeis");
  setPapeisSelecionadosAdmin([]);
  setConfirmacaoExclusaoAdmin("");
  setMotivoExclusaoAdmin("");
}

function fecharGerenciamentoExclusao() {
  if (exclusaoAdminBusy) return;

  setUsuarioParaExcluir(null);
  setPapeisSelecionadosAdmin([]);
  setConfirmacaoExclusaoAdmin("");
  setMotivoExclusaoAdmin("");
}

async function excluirContaPermanente(u: UsuarioAdmin) {
  if (!canManageAdmins) {
    notify.error(
      "Esta operação exige permissão de superadministrador."
    );
    return;
  }

  if (u.id === meId) {
    notify.error(
      "Você não pode excluir sua própria conta pelo Admin."
    );
    return;
  }

  const nome =
    u.nome ||
    u.nomeDeUsuario ||
    u.email ||
    "este usuário";

  const confirmacao = window.prompt(
    `Você deseja colocar a conta de ${nome} na lixeira por 30 dias?\n\n` +
    `Digite exatamente: Excluir Conta Footera`
  );

  if (confirmacao === null) return;

  if (confirmacao.trim() !== "Excluir Conta Footera") {
    notify.error("Frase de confirmação incorreta.");
    return;
  }

  const motivo = window.prompt(
    "Informe o motivo da exclusão administrativa (mínimo de 10 caracteres):"
  );

  if (motivo === null) return;

  if (motivo.trim().length < 10) {
    notify.error(
      "O motivo deve ter pelo menos 10 caracteres."
    );
    return;
  }

  try {
    const resposta = await fetch(
      `${API.BASE_URL}/api/admin/usuarios/${encodeURIComponent(u.id)}`,
      {
        method: "DELETE",
        headers: authHeaders({
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({
          confirm: confirmacao.trim(),
          motivo: motivo.trim(),
        }),
      }
    );

    const data = await resposta.json().catch(() => ({}));

    if (!resposta.ok) {
      notify.error(
        data?.message ||
        "Não foi possível solicitar a exclusão."
      );
      return;
    }

    notify.success(
      data?.message ||
      "Conta enviada para a lixeira."
    );

    await carregarUsuarios(pagina);
  } catch (error: any) {
    notify.error(
      error?.message ||
      "Erro de conexão ao solicitar exclusão."
    );
  }
}

async function toggleParceiroProfessor(professorId: string, next: boolean) {
  setProfParceiroBusyId(professorId);
  setProfessores((prev) =>
    prev.map((p) =>
      p.id === professorId
        ? { ...p, usuario: { ...(p.usuario || {}), parceiro: next } }
        : p
    )
  );

  try {
    const r = await fetch(`${API.BASE_URL}/api/professores/${professorId}/parceiro`, {
      method: "PATCH",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ parceiro: next }),
    });

    const txt = await r.text().catch(() => "");
    if (!r.ok) {
      setProfessores((prev) =>
        prev.map((p) =>
          p.id === professorId
            ? { ...p, usuario: { ...(p.usuario || {}), parceiro: !next } }
            : p
        )
      );
      notify.error(txt || `Erro ao atualizar parceiro (HTTP ${r.status}).`);
      return;
    }
  } catch (e: any) {
    setProfessores((prev) =>
      prev.map((p) =>
        p.id === professorId
          ? { ...p, usuario: { ...(p.usuario || {}), parceiro: !next } }
          : p
      )
    );
    notify.error(e?.message || "Falha de rede ao atualizar parceiro.");
  } finally {
    setProfParceiroBusyId(null);
  }
}

useEffect(() => {
  const h = setTimeout(() => setAssDebQ(assQ.trim()), 400);
  return () => clearTimeout(h);
}, [assQ]);

useEffect(() => {
  const h = setTimeout(() => setExDebQ(exQ.trim()), 300);
  return () => clearTimeout(h);
}, [exQ]);

useEffect(() => {
  const h = setTimeout(() => setTrDebQ(trQ.trim()), 300);
  return () => clearTimeout(h);
}, [trQ]);

useEffect(() => {
  if (aba !== "configuracoes" && aba !== "diagnostico") return;
  void atualizarStatusPushAdmin();
}, [aba]);

useEffect(() => {
  if (aba !== "pendencias-financeiras") {
    return;
  }

  void carregarPendenciasFinanceiras(
    pendenciasPagina,
    pendenciasStatus,
    pendenciasPagamentoId
  );
}, [
  aba,
  pendenciasPagina,
  pendenciasStatus,
  pendenciasPagamentoId,
  pendenciasTipo,
]);

useEffect(() => {
  if (aba !== "assinaturas") return;

  void carregarAssinantes(1);
  void carregarAssOverview();
}, [
  aba,
  assPlano,
  assAtivo,
  assDebQ,
  assTipo,
  assOrdenacao,
]);

useEffect(() => {
  if (aba !== "feedback") return;
  void carregarFeedback();
}, [aba, fbTipo, fbFrom, fbOnlyUnread]);

useEffect(() => {
  if (aba !== "exercicios") return;

  const id = window.setInterval(() => {
    void carregarExercicios();
  }, 8000);

  return () => window.clearInterval(id);
}, [aba]);

  useEffect(() => {
    const h = setTimeout(() => setProfDebQ(profQ.trim()), 350);
    return () => clearTimeout(h);
  }, [profQ]);

  useEffect(() => {
    if (aba !== "professores") return;

    void carregarProfessores(1);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    aba,
    profDebQ,
    profParceiroFiltro,
    ordenacaoProfessores,
  ]);

  async function carregarProfessores(page: number) {
    setProfLoading(true);
    setProfErro("");

    try {
      const params = new URLSearchParams();

      params.set("page", String(page));
      params.set("pageSize", String(profPageSize));

      if (profDebQ) params.set("q", profDebQ);

      if (profParceiroFiltro === "parceiros") {
        params.set("parceiro", "true");
      }

      if (profParceiroFiltro === "naoParceiros") {
        params.set("parceiro", "false");
      }

      if (ordenacaoProfessores === "nome_asc") {
        params.set("ordenarPor", "nome");
        params.set("ordem", "asc");
      }

      if (ordenacaoProfessores === "nome_desc") {
        params.set("ordenarPor", "nome");
        params.set("ordem", "desc");
      }

      if (ordenacaoProfessores === "criado_desc") {
        params.set("ordenarPor", "criadoEm");
        params.set("ordem", "desc");
      }

      if (ordenacaoProfessores === "criado_asc") {
        params.set("ordenarPor", "criadoEm");
        params.set("ordem", "asc");
      }

      const r = await fetch(`${API.BASE_URL}/api/professores?${params.toString()}`, {
        headers: authHeaders(),
      });

      const txt = await r.text().catch(() => "");
      if (!r.ok) {
        setProfessores([]);
        setProfTotal(0);
        setProfPage(page);
        setProfErro(txt || `Falha ao carregar professores (HTTP ${r.status}).`);
        return;
      }

      const json = txt ? JSON.parse(txt) : [];
      const arr =
        Array.isArray(json)
          ? json
          : json.items ?? json.data ?? json.professores ?? json.rows ?? json.result ?? [];

      const items = Array.isArray(arr) ? arr : [];
      const total =
        (Array.isArray(json) ? json.length : (json.total ?? json.count ?? items.length)) ?? items.length;

      setProfessores(items);
      setProfTotal(Number(total || 0));
      setProfPage(Number((json as any)?.page || page));
    } catch (e: any) {
      setProfessores([]);
      setProfTotal(0);
      setProfErro(e?.message || "Falha de rede ao carregar professores.");
    } finally {
      setProfLoading(false);
    }
  }

  useEffect(() => {
    const h = setTimeout(() => setMetDebQ(metQ.trim()), 350);
    return () => clearTimeout(h);
  }, [metQ]);

  useEffect(() => {
    const h = setTimeout(
      () => setMetTodasCriadorDeb(metTodasCriador.trim()),
      350
    );

    return () => clearTimeout(h);
  }, [metTodasCriador]);

  async function carregarTodasMetodologiasAdmin(page = 1) {
    setMetTodasLoading(true);
    setMetTodasErro("");

    try {
      const params = new URLSearchParams();

      params.set("page", String(page));
      params.set("pageSize", String(metPageSize));

      if (metDebQ) {
        params.set("q", metDebQ);
      }

      if (metTodasCriadorDeb) {
        params.set("criador", metTodasCriadorDeb);
      }

      if (metTodasCriadorTipo) {
        params.set("criadorTipo", metTodasCriadorTipo);
      }

      if (metTodasOrdenacao === "criado_desc") {
        params.set("ordenarPor", "criadoEm");
        params.set("ordem", "desc");
      }

      if (metTodasOrdenacao === "criado_asc") {
        params.set("ordenarPor", "criadoEm");
        params.set("ordem", "asc");
      }

      if (metTodasOrdenacao === "titulo_asc") {
        params.set("ordenarPor", "titulo");
        params.set("ordem", "asc");
      }

      if (metTodasOrdenacao === "titulo_desc") {
        params.set("ordenarPor", "titulo");
        params.set("ordem", "desc");
      }

      const r = await fetch(
        `${API.BASE_URL}/api/admin/metodologias/todas?${params.toString()}`,
        { headers: authHeaders() }
      );

      const j = await r.json().catch(() => ({}));

      if (!r.ok) {
        throw new Error(j?.message || "Erro ao carregar metodologias.");
      }

      setMetTodas(Array.isArray(j.items) ? j.items : []);
      setMetTodasTotal(Number(j.total || 0));
      setMetTodasPage(Number(j.page || page));
    } catch (e: any) {
      setMetTodas([]);
      setMetTodasTotal(0);
      setMetTodasErro(e?.message || "Erro ao carregar metodologias.");
    } finally {
      setMetTodasLoading(false);
    }
  }

  async function carregarMetodologiasPendentes(page: number) {
    setMetLoading(true);
    setMetErro("");

    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", String(metPageSize));
      if (metDebQ) params.set("q", metDebQ);

      const r = await fetch(`${API.BASE_URL}/api/admin/metodologias/pendentes?${params.toString()}`, {
        headers: authHeaders(),
      });

      const txt = await r.text().catch(() => "");
      if (!r.ok) {
        setMetPendentes([]);
        setMetTotal(0);
        setMetPage(page);
        setMetErro(txt || `Falha ao carregar metodologias pendentes (HTTP ${r.status}).`);
        return;
      }

      const json = txt ? JSON.parse(txt) : {};
      const items = Array.isArray(json.items) ? json.items : [];
      setMetPendentes(items);
      setMetTotal(Number(json.total || 0));
      setMetPage(Number(json.page || page));
    } catch (e: any) {
      setMetPendentes([]);
      setMetTotal(0);
      setMetErro(e?.message || "Falha de rede ao carregar metodologias pendentes.");
    } finally {
      setMetLoading(false);
    }
  }

  async function setMetodologiaAtiva(id: string, ativo: boolean, origemTipo: "LEARNING" | "AVULSA" = "LEARNING") {
    setAcaoBusyId(id);
    try {
      const r = await fetch(`${API.BASE_URL}/api/admin/metodologias/${id}/ativo`, {
        method: "PATCH",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ ativo, origemTipo }),
      });
      const txt = await r.text().catch(() => "");
      if (!r.ok) {
        showToast("error", txt || `Erro HTTP ${r.status}`);
        return;
      }

      showToast("success", ativo ? "Metodologia ativada ✅" : "Metodologia desativada ✅");

      if (ativo) {
        setMetPendentes((prev) => prev.filter((m) => m.id !== id));
        setMetTotal((prev) => Math.max(0, prev - 1));
      } else {
        await carregarMetodologiasPendentes(metPage);
      }
    } catch (e: any) {
      showToast("error", e?.message || "Falha de rede.");
    } finally {
      setAcaoBusyId(null);
    }
  }

  useEffect(() => {
    if (aba !== "metodologias") return;

    if (metTab === "pendentes") {
      void carregarMetodologiasPendentes(1);
    } else if (metTab === "minhas") {
      void carregarMinhasMetodologiasAdmin(1);
    } else {
      void carregarTodasMetodologiasAdmin(1);
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    aba,
    metTab,
    metDebQ,
    metTodasCriadorDeb,
    metTodasCriadorTipo,
    metTodasOrdenacao,
  ]);

  async function carregarAssinantes(page: number) {
    setAssLoading(true);
    setAssErro("");
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", String(assPageSize));
      if (assDebQ) params.set("q", assDebQ);
      if (assPlano) params.set("plano", assPlano);
      if (assTipo) params.set("tipo", assTipo);
      if (assAtivo) params.set("ativo", assAtivo);

      if (assOrdenacao === "nome_asc") {
        params.set("ordenarPor", "nome");
        params.set("ordem", "asc");
      }

      if (assOrdenacao === "nome_desc") {
        params.set("ordenarPor", "nome");
        params.set("ordem", "desc");
      }

      if (assOrdenacao === "inicio_desc") {
        params.set("ordenarPor", "startsAt");
        params.set("ordem", "desc");
      }

      if (assOrdenacao === "inicio_asc") {
        params.set("ordenarPor", "startsAt");
        params.set("ordem", "asc");
      }

      const r = await fetch(`${API.BASE_URL}/api/admin/assinantes?${params}`, { headers: authHeaders() });
      if (!r.ok) {
        setAssErro(await r.text());
        setAssinantes([]);
        setAssTotal(0);
        return;
      }
      const j = await r.json();
      setAssinantes(Array.isArray(j.items) ? j.items : []);
      setAssTotal(Number(j.total || 0));
      setAssPage(Number(j.page || page));
    } catch {
      setAssErro("Falha ao carregar assinantes.");
      setAssinantes([]);
      setAssTotal(0);
    } finally {
      setAssLoading(false);
    }
  }

  async function carregarAssOverview() {
    try {
      const r = await fetch(`${API.BASE_URL}/api/admin/assinantes/overview`, { headers: authHeaders() });
      if (r.ok) setAssOverview(await r.json());
      else setAssOverview(null);
    } catch {
      setAssOverview(null);
    }
  }

  async function carregarExercicios() {
    try {
      const r = await fetch(
        `${API.BASE_URL}/api/exercicios/admin/todos`,
        {
          headers: authHeaders(),
        }
      );

      if (!r.ok) {
        throw new Error(
          `Erro ao carregar exercícios: HTTP ${r.status}`
        );
      }

      const j = await r.json();

      const arr = Array.isArray(j)
        ? j
        : j.items ??
          j.data ??
          j.exercicios ??
          j.rows ??
          j.result ??
          [];

      setExercicios(
        Array.isArray(arr)
          ? arr
          : []
      );
    } catch (error) {
      console.error(
        "[admin-page] erro ao carregar exercícios:",
        error
      );

      setExercicios([]);
    }
  }

  async function carregarFeedback() {
    setFbLoading(true);
    setFbError(null);
    try {
      const params = new URLSearchParams();
      if (fbTipo) params.set("tipo", fbTipo);
      if (fbFrom) params.set("from", fbFrom);

      const url = `${API.BASE_URL}/api/feedback?${params.toString()}`;
      const r = await fetch(url, { headers: authHeaders() });
      const txt = await r.text();

      if (!r.ok) {
        throw new Error(txt || `Erro HTTP ${r.status}`);
      }

      const data = txt ? JSON.parse(txt) : [];
      let arr: FeedbackAdmin[] = Array.isArray(data) ? data : data.items ?? [];

      if (fbOnlyUnread) {
        arr = arr.filter((f) => !f.lidoEm);
      }

      arr = [...arr].sort((a, b) => {
        const da = new Date(a.createdAt).getTime();
        const db = new Date(b.createdAt).getTime();
        return da - db;
      });

      setFbItems(arr);
    } catch (err: any) {
      console.error("Erro ao carregar feedbacks:", err);
      setFbError(err?.message || "Erro ao carregar feedbacks.");
      setFbItems([]);
    } finally {
      setFbLoading(false);
    }
  }

  async function marcarFeedbackComoLido(id: string) {
    try {
      const r = await fetch(`${API.BASE_URL}/api/feedback/${id}/lido`, {
        method: "PATCH",
        headers: authHeaders({ "Content-Type": "application/json" }),
      });

      if (!r.ok) {
        const txt = await r.text();
        notify.error(`Erro ao marcar como lido: ${txt || r.status}`);
        return;
      }

      setFbItems((prev) =>
        prev.map((f) =>
          f.id === id ? { ...f, lidoEm: new Date().toISOString() } : f
        )
      );
    } catch (e) {
      console.error(e);
      notify.error("Falha ao marcar feedback como lido.");
    }
  }

  function fmtDate(d?: string | null) {
    return d ? new Date(d).toLocaleString("pt-BR") : "—";
  }

  const isAdminBase =
    authContext?.can(
      "VER_ADMIN"
    ) ?? false;

  const isImage = (u: string) => /\.(png|jpe?g|webp|gif|bmp|svg)(\?.*)?$/i.test(u);

  function toPlayer(raw?: string | null) {
    if (!raw) return null;
    const url = toAbsoluteUrl(raw) || raw;

    if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url)) return { kind: "video" as const, src: url };
    if (isImage(url)) return { kind: "image" as const, src: url };

    const yt1 = url.match(/youtube\.com\/watch\?v=([^&]+)/i);
    const yt2 = url.match(/youtu\.be\/([^?]+)/i);
    if (yt1?.[1]) return { kind: "iframe" as const, src: `https://www.youtube.com/embed/${yt1[1]}` };
    if (yt2?.[1]) return { kind: "iframe" as const, src: `https://www.youtube.com/embed/${yt2[1]}` };
    return { kind: "iframe" as const, src: url };
  }

  function openVideo(raw?: string | null) {
    const p = toPlayer(raw);
    if (p) setPlayer(p);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPlayer(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const h = setTimeout(() => setDebouncedQ(q.trim()), 400);
    return () => clearTimeout(h);
  }, [q]);

  useEffect(() => {
    if (aba !== "exercicios") return;
    void carregarExercicios();
  }, [aba]);

  useEffect(() => {
    fetch(`${API.BASE_URL}/api/configuracoes`, { headers: authHeaders() })
      .then((r) => r.json())
      .then(setConfiguracoes)
      .catch(() => setConfiguracoes({}));
  }, []);

  useEffect(() => {
    if (aba !== "usuarios") return;
    carregarUsuarios(1).catch(() => {});
  }, [
    aba,
    tipoFiltro,
    destaqueFiltro,
    debouncedQ,
    ordenacaoUsuarios,
  ]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API.BASE_URL}/api/admin`, { headers: authHeaders() });
        const txt = await res.text();

        if (!res.ok) {
          setDashErro(`Erro ao carregar dashboard: [${res.status}] ${txt || res.statusText}`);
          setDados(EMPTY_DASH);
          return;
        }

        const json = txt ? JSON.parse(txt) : {};
        setDados(json);
        setDashErro(null);
      } catch (e) {
        console.error("erro /api/admin", e);
        setDashErro("Erro de rede ao carregar dashboard.");
        setDados(EMPTY_DASH);
      } finally {
        setDashLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!FLAGS.DESAFIOS_ENABLED) return;
    fetch(`${API.BASE_URL}/api/desafios`, { headers: authHeaders() })
      .then((res) => res.json())
      .then(setDesafios)
      .catch(console.error);
  }, []);

  useEffect(() => {
    if (aba !== "treinos") return;

    (async () => {
      try {
        const resTreinos = await fetch(`${API.BASE_URL}/api/treinos/programados`, {
          headers: authHeaders(),
        });

        if (!resTreinos.ok) throw new Error(`/treinos/programados: ${resTreinos.status}`);

        const jsonTreinos = await resTreinos.json();
        const arr = Array.isArray(jsonTreinos)
          ? jsonTreinos
          : (jsonTreinos?.items ?? jsonTreinos?.data ?? []);

        function pickNum(...vals: any[]) {
          for (const v of vals) {
            if (v === 0) return 0;
            if (v === null || v === undefined) continue;
            const n = Number(v);
            if (Number.isFinite(n)) return n;
          }
          return 0;
        }

        const normTreinos = (Array.isArray(arr) ? arr : []).map((tr: any) => {
          const realizadoCount = pickNum(
            tr.realizadoCount,
            tr.realizados,
            tr.realizacoes,
            tr.realizacoesCount,
            tr.totalRealizacoes,
            tr.estatistica?.realizacoes,
            tr.stats?.realizacoes,
            tr.counts?.realizacoes,
            tr._count?.realizacoes
          );

          const agendadoCount = pickNum(
            tr.agendadoCount,
            tr.agendados,
            tr.agendamentos,
            tr.agendamentosCount,
            tr.totalAgendamentos,
            tr.estatistica?.agendamentos,
            tr.stats?.agendamentos,
            tr.counts?.agendamentos,
            tr._count?.agendamentos
          );

          return {
            id: String(tr.id),
            nome: String(tr.nome ?? ""),
            codigo: String(tr.codigo ?? ""),
            nivel: String(tr.nivel ?? ""),
            descricao: tr.descricao ?? "",
            createdAt: tr.createdAt ?? null,
            duracao: tr.duracao ?? tr.duracaoMinutos ?? null,
            pontuacao: tr.pontuacao ?? tr.pontos ?? null,
            exercicios: Array.isArray(tr.exercicios) ? tr.exercicios : [],
            criador: tr.criador ?? null,
            criadorNome: tr.criadorNome ?? tr.criadoPorNome ?? tr.ownerNome ?? tr.donoNome ?? null,
            criadorTipo: tr.criadorTipo ?? tr.tipoUsuario ?? tr.ownerTipo ?? tr.donoTipo ?? tr.criadorUsuario?.tipo ?? null,
            criadorProfessorId: tr.criadorProfessorId ?? null,
            criadorUsuarioId: tr.criadorUsuarioId ?? null,
            professorId: tr.professorId ?? null,
            clubeId: tr.clubeId ?? null,
            escolinhaId: tr.escolinhaId ?? null,
            criadorProfessor: tr.criadorProfessor ?? null,
            Professor: tr.Professor ?? null,
            criadorUsuario: tr.criadorUsuario ?? null,
            professor: tr.professor ?? tr.Professor ?? null,
            clube: tr.clube ?? null,
            escolinha: tr.escolinha ?? null,
            realizadoCount,
            agendadoCount,
          };
        });

        setTreinos(normTreinos);

      } catch (e) {
        console.error("[admin-page] erro ao carregar treinos:", e);
        setTreinos([]);
      }
    })();
  }, [aba]);

  useEffect(() => {
    if (!FLAGS.DESAFIOS_ENABLED) return;
    if (aba !== "moderacao") return;
    carregarPendentes(1).catch(() => {});
  }, [aba, modStatus]);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API.BASE_URL}/api/admin/me`, { headers: authHeaders() });
        if (!r.ok) return;
        const me = await r.json();
        setMeId(me.id ?? null);
        setAdminNivel(me.adminNivel ?? 0);
        setCanManageAdmins(!!me.canManageAdmins);
      } catch {}
    })();
  }, []);

  async function carregarPendentes(page: number) {
    setModLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", String(modPageSize));
      params.set("status", modStatus);
      const res = await fetch(`${API.BASE_URL}/api/admin/moderacao/desafios?${params}`, {
        headers: authHeaders(),
      });
      const json = await res.json();
      setModPendentes(Array.isArray(json.items) ? json.items : []);
      setModTotal(json.total ?? 0);
      setModPage(page);
    } finally {
      setModLoading(false);
    }
  }

  async function aprovarDesafio(id: string) {
    const txt = prompt("Ajuste de pontuação (opcional). Deixe vazio para usar a pontuação do desafio:");
    const ajuste = txt ? Number(txt) : undefined;
    await fetch(`${API.BASE_URL}/api/admin/moderacao/desafios/${id}/aprovar`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ajustePontuacao: ajuste }),
    });
    await carregarPendentes(modPage);
  }

  async function invalidarDesafio(id: string) {
    const motivo = prompt("Motivo da invalidação (obrigatório):");
    if (!motivo) return;
    await fetch(`${API.BASE_URL}/api/admin/moderacao/desafios/${id}/invalidar`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ motivo }),
    });
    await carregarPendentes(modPage);
  }

  async function criarAdminViaPrompt() {
    if (!canManageAdmins) return notify.error("Ação restrita ao super admin.");

    const email = prompt("Email do novo admin:");
    if (!email) return;
    const senha = prompt("Senha inicial do novo admin:");
    if (!senha) return;
    const nome = prompt("Nome (opcional):") ?? "";

    const resp = await fetch(`${API.BASE_URL}/api/admin/admins`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ email, senha, nome }),
    });

    if (!resp.ok) {
      const t = await resp.text();
      notify.error(`Erro ao criar admin: ${t}`);
      return;
    }
    notify.success("Administrador criado com sucesso! Ele já pode acessar /admin/login com o email/senha definidos.");
    await carregarUsuarios(1);
  }

  async function deletarAdmin(id: string) {
    if (!canManageAdmins) return notify.error("Ação restrita ao super admin.");
    if (meId && id === meId) return notify.error("Você não pode deletar sua própria conta.");
    if (!confirm("Tem certeza que deseja deletar este administrador?")) return;

    const resp = await fetch(`${API.BASE_URL}/api/admin/admins/${id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });

    if (!resp.ok) {
      const t = await resp.text();
      notify.error(`Falha ao deletar: ${t}`);
      return;
    }
    notify.success("Administrador removido.");
    setUsuarios((prev) => prev.filter((u) => u.id !== id));
  }

  async function carregarUsuarios(targetPage: number) {
    setCarregandoUsuarios(true);
    setErroUsuarios("");
    try {
      const params = new URLSearchParams();
      params.set("page", String(targetPage));
      params.set("pageSize", String(pageSize));
      if (debouncedQ) params.set("q", debouncedQ);
      if (tipoFiltro && tipoToServer[tipoFiltro]) {
        params.set("tipo", tipoToServer[tipoFiltro]);
      }

      if (destaqueFiltro === "sim") {
        params.set("destaque", "true");
      }

      if (destaqueFiltro === "nao") {
        params.set("destaque", "false");
      }

      if (ordenacaoUsuarios === "nome_asc") {
        params.set("ordenarPor", "nome");
        params.set("ordem", "asc");
      }

      if (ordenacaoUsuarios === "nome_desc") {
        params.set("ordenarPor", "nome");
        params.set("ordem", "desc");
      }

      if (ordenacaoUsuarios === "criado_desc") {
        params.set("ordenarPor", "criadoEm");
        params.set("ordem", "desc");
      }

      if (ordenacaoUsuarios === "criado_asc") {
        params.set("ordenarPor", "criadoEm");
        params.set("ordem", "asc");
      }

      const url = `${USERS_ENDPOINT}?${params.toString()}`;
      const res = await fetch(url, { headers: authHeaders() });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        setUsuarios([]);
        setTotalUsuarios(0);
        setErroUsuarios(
          `Falha ao buscar usuários (status ${res.status}). ${body || "Verifique se o token de admin é válido."}`
        );
        return;
      }

      const json: any = await res.json();
      const arr =
        Array.isArray(json)
          ? json
          : json.items ??
            json.data ??
            json.usuarios ??
            json.users ??
            json.rows ??
            json.result ??
            [];

      const items = Array.isArray(arr) ? arr : [];
      const total =
        json.total ??
        json.count ??
        (Array.isArray(json) ? json.length : items.length);

      setUsuarios(items);
      setTotalUsuarios(total);
      setPagina(targetPage);
    } catch (e) {
      setErroUsuarios("Erro inesperado ao carregar usuários.");
      setUsuarios([]);
      setTotalUsuarios(0);
    } finally {
      setCarregandoUsuarios(false);
    }
  }

function abrirModalExcluirProfessor(p: any) {
  setProfDeleteErr("");
  setProfToDelete({ id: p.id, nome: p.nome });
  setProfDeleteModalOpen(true);
}

function fecharModalExcluirProfessor() {
  if (profDeleteBusy) return;
  setProfDeleteModalOpen(false);
  setProfToDelete(null);
  setProfDeleteErr("");
}

async function confirmarExcluirProfessor() {
  if (!profToDelete?.id) return;

  setProfDeleteBusy(true);
  setProfDeleteErr("");

  try {
    const response = await fetch(`${API.BASE_URL}/api/professores/${profToDelete.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });

    if (!response.ok) {
      const txt = await response.text().catch(() => "");
      setProfDeleteErr(txt || `Erro ao excluir (HTTP ${response.status}).`);
      return;
    }

    fecharModalExcluirProfessor();
    notify.success("Professor e conta vinculada foram excluídos!");
    const nextPage = professores.length <= 1 && profPage > 1 ? profPage - 1 : profPage;
    await carregarProfessores(nextPage);

  } catch (e: any) {
    setProfDeleteErr(e?.message || "Falha de rede ao excluir.");
  } finally {
    setProfDeleteBusy(false);
  }
}


  async function abrirDetalhes(
    id: string,
    contextoKey?: string | null
  ) {
    setLoadingDetalhe(true);
    setDetalheAberto(true);
    try {
      const res = await fetch(`${usersBase}/${id}`, { headers: authHeaders() });
      const data = (await res.json()) as UsuarioDetalhe;
      try {
        if (
          !data.assinatura ||
          (
            contextoKey &&
            data.assinatura
              .contextoKey !==
              contextoKey
          )
        ) {
          const r2 = await fetch(
            `${API.BASE_URL}/api/assinaturas/${id}`,
            {
              headers: authHeaders(),
            }
          );

          if (r2.ok) {
            const resposta = await r2.json();

            const lista = Array.isArray(resposta?.items)
              ? resposta.items
              : [];

            const contextos = Array.isArray(
              resposta?.contextos
            )
              ? resposta.contextos
              : [];

            data.contextos =
              contextos;

            data.assinatura =
              (
                contextoKey
                  ? lista.find(
                      (a: any) =>
                        a.contextoKey ===
                        contextoKey
                    )
                  : null
              ) ??
              lista.find(
                (a: any) => a.ativo
              ) ??
              lista[0] ??
              null;
          }
        }
      } catch {}
      setUserSelecionado(data);
    } catch {
      setUserSelecionado(null);
    } finally {
      setLoadingDetalhe(false);
    }
  }

  async function toggleCampo(id: string, campo: "verificado" | "destaque", valor: boolean) {
    setAcaoBusyId(id);
    try {
      const r = await fetch(`${usersBase}/${id}`, {
        method: "PATCH",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ [campo]: valor }),
      });

      const txt = await r.text().catch(() => "");
      if (!r.ok) {
        showToast("error", txt || `Falha ao atualizar (HTTP ${r.status}).`);
        return;
      }

      setUserSelecionado((prev) => (prev ? { ...prev, [campo]: valor } : prev));
      setUsuarios((prev) => prev.map((u) => (u.id === id ? ({ ...u, [campo]: valor } as UsuarioAdmin) : u)));
    } finally {
      setAcaoBusyId(null);
    }
  }

  async function banirOuDesbanir(id: string, banir: boolean) {
    const motivo = banir ? prompt("Motivo do banimento? (obrigatório)") : "";
    if (banir && !motivo) return;

    setAcaoBusyId(id);
    try {
      const url = `${usersBase}/${id}/banir`;
      const opts = banir
        ? { method: "POST", headers: authHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ motivo }) }
        : { method: "DELETE", headers: authHeaders() };

      const r = await fetch(url, opts as RequestInit);
      const txt = await r.text().catch(() => "");
      if (!r.ok) {
        showToast("error", txt || `Erro ao ${banir ? "banir" : "desbanir"} (HTTP ${r.status}).`);
        return;
      }

      setUserSelecionado((prev) => (prev ? { ...prev, status: banir ? "banido" : "ATIVO" } : prev));
      setUsuarios((prev) =>
        prev.map((u) => (u.id === id ? ({ ...u, status: banir ? "banido" : "ATIVO" } as any) : u))
      );
    } finally {
      setAcaoBusyId(null);
    }
  }

  async function removerConteudo(id: string, escopo: "posts" | "comentarios" | "todos") {
    if (!confirm(`Remover ${escopo} deste usuário? Essa ação é irreversível.`)) return;

    setAcaoBusyId(id);
    try {
      const r = await fetch(`${usersBase}/${id}/remover-conteudo`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ escopo }),
      });

      const txt = await r.text().catch(() => "");
      if (!r.ok) {
        showToast("error", txt || `Erro ao remover conteúdo (HTTP ${r.status}).`);
        return;
      }

      showToast("success", "Conteúdo removido.");
    } finally {
      setAcaoBusyId(null);
    }
  }

  async function escolherEAlterarPlanoAssinatura(
    usuarioId: string,
    tipoContexto: string | null | undefined,
    contextoKey: string | null | undefined,
    planoAtual?: string | null
  ) {
    const somenteLearning =
      contextoSomenteLearning(
        tipoContexto
      );

    const novoInformado = prompt(
      somenteLearning
        ? "Este tipo de perfil aceita somente o plano LEARNING:"
        : "Novo plano (FREE | PRO | LEARNING):",
      somenteLearning
        ? "LEARNING"
        : String(planoAtual ?? "FREE")
    )
      ?.toUpperCase()
      .trim();

    if (!novoInformado) return;

    if (
      somenteLearning &&
      !["LEARNING", "LEARNING_3"].includes(
        novoInformado
      )
    ) {
      notify.error(
        "Perfis Learning, Marca e Federação podem receber somente o plano LEARNING."
      );
      return;
    }

    if (
      !somenteLearning &&
      !["FREE", "PRO", "LEARNING"].includes(
        novoInformado
      )
    ) {
      notify.error(
        "Plano inválido. Use FREE, PRO ou LEARNING."
      );
      return;
    }

    const novoPlano =
      somenteLearning
        ? "LEARNING"
        : novoInformado;

    if (!contextoKey) {
      notify.error(
        "Contexto da assinatura não encontrado."
      );
      return;
    }

    await alterarPlanoAssinatura(
      usuarioId,
      novoPlano,
      contextoKey
    );
  }

  async function alterarPlanoAssinatura(
    usuarioId: string,
    novoPlano: PlanoAssinatura,
    contextoKey: string
  ) {
    if (
      !novoPlano ||
      !contextoKey
    ) {
      return;
    }

    const resp =
      await fetch(
        `${API.BASE_URL}/api/assinaturas/${usuarioId}`,
        {
          method:
            "PATCH",

          headers:
            authHeaders({
              "Content-Type":
                "application/json",
            }),

          body:
            JSON.stringify({
              plano:
                novoPlano,

              contextoKey,
            }),
        }
      );

    if (!resp.ok) {
      return notify.error(
        await resp.text()
      );
    }

    const upd =
      await resp.json();

    setUserSelecionado(
      (prev) =>
        prev
          ? {
              ...prev,
              assinatura:
                upd,
            }
          : prev
    );

    notify.success(
      "Plano atualizado."
    );
  }

  async function cancelarAssinatura(
    usuarioId: string,
    contextoKey: string | null | undefined
  ) {
    if (!contextoKey) {
      notify.error(
        "Contexto da assinatura não encontrado."
      );
      return;
    }

    if (
      !confirm(
        "Cancelar assinatura deste usuário?"
      )
    ) {
      return;
    }

    const resp =
      await fetch(
        `${API.BASE_URL}/api/assinaturas/${usuarioId}/cancelar`,
        {
          method:
            "POST",

          headers:
            authHeaders({
              "Content-Type":
                "application/json",
            }),

          body:
            JSON.stringify({
              contextoKey,
            }),
        }
      );

    if (!resp.ok) {
      return notify.error(
        await resp.text()
      );
    }

    const upd =
      await resp.json();

    setUserSelecionado(
      (prev) =>
        prev
          ? {
              ...prev,
              assinatura:
                upd,
            }
          : prev
    );

    notify.success(
      "Assinatura cancelada."
    );
  }

  async function excluirAssinatura(
    assinatura: AssinanteListItem
  ) {
    if (assinatura.ativo) {
      notify.error(
        "Cancele a assinatura antes de excluí-la."
      );
      return;
    }

    const nome =
      assinatura.usuario?.nome ??
      assinatura.usuario?.nomeDeUsuario ??
      assinatura.usuario?.email ??
      "este usuário";

    const confirmou = window.confirm(
      `Excluir permanentemente a assinatura "${assinatura.plano}" de ${nome}?\n\n` +
      `Ela será removida do histórico exibido no admin.`
    );

    if (!confirmou) return;

    setAssDeleteBusyId(assinatura.id);

    try {
      const resp = await fetch(
        `${API.BASE_URL}/api/admin/assinantes/${assinatura.id}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        }
      );

      const txt = await resp.text().catch(() => "");

      if (!resp.ok) {
        let msg = txt;

        try {
          const json = txt ? JSON.parse(txt) : null;
          msg = json?.message || txt;
        } catch {}

        notify.error(
          msg || "Não foi possível excluir a assinatura."
        );

        return;
      }

      notify.success(
        "Assinatura excluída com sucesso."
      );

      const proximaPagina =
        assinantes.length <= 1 && assPage > 1
          ? assPage - 1
          : assPage;

      await Promise.all([
        carregarAssinantes(proximaPagina),
        carregarAssOverview(),
      ]);
    } catch (e: any) {
      notify.error(
        e?.message ||
        "Falha de rede ao excluir assinatura."
      );
    } finally {
      setAssDeleteBusyId(null);
    }
  }

  function daysBetween(a: Date, b: Date) {
    const ms = Math.abs(a.getTime() - b.getTime());
    return ms / (1000 * 60 * 60 * 24);
  }

  function getAccountAction(u: UsuarioAdmin) {
    const status = String((u as any).status ?? "").toUpperCase();
    const deletedAtRaw = (u as any).deletedAt as string | null | undefined;

    if (deletedAtRaw) {
      const deletedAt = new Date(deletedAtRaw);
      const days = daysBetween(new Date(), deletedAt);
      if (days <= 30) return "RESTORE" as const;
      return "DELETED_EXPIRED" as const;
    }

    if (status === "BLOQUEADO") return "UNBLOCK" as const;
    return "BLOCK" as const;
  }

  function formatDate(d?: string | null) {
    const v = d ?? (d as any)?.createdAt ?? (d as any)?.criado_em;
    if (!v) return "-";
    try {
      return new Date(v).toLocaleString("pt-BR");
    } catch {
      return String(v);
    }
  }

    function handleLogout() {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.clear();
      }
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.clear();
      }

      if ((window as any)?.Storage) {
        (window as any).Storage = {};
      }
    } catch (e) {
      console.error("Erro ao limpar storages no logout:", e);
    } finally {
      window.location.href = "/admin/login";
    }
  }

  const rotulo = { pendente: "pendentes", aprovado: "aprovados", invalido: "inválidos", todos: "registros" }[modStatus];
  const ver = Number(dados.totalVerificados || 0);
  const nver = Number(dados.totalNaoVerificados || 0);
  const normStr = (v: any) => String(v ?? "").toLowerCase().trim();
  const itemHasCategoria = (item: any, cat: string) => {
    if (!cat) return true;
    const alvo = normStr(cat);
    const raw = item?.categoria ?? item?.categorias ?? item?.Categoria ?? null;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    if (list.length === 0) return false;

    return list.some((c: any) => normStr(c).includes(alvo));
  };

  const matchesText = (item: any, qtxt: string) => {
    if (!qtxt) return true;
    const q = normStr(qtxt);
    const nome = normStr(item?.nome ?? item?.titulo);
    const codigo = normStr(item?.codigo);
    const nivel = normStr(item?.nivel ?? item?.dificuldade);
    const desc = normStr(item?.descricao ?? item?.resumo);

    return (
      nome.includes(q) ||
      codigo.includes(q) ||
      nivel.includes(q) ||
      desc.includes(q)
    );
  };

  const treinosFiltrados = useMemo(() => {
    return (Array.isArray(treinos) ? treinos : []).filter((t: any) => {
      if (!matchesText(t, trDebQ)) return false;
      if (!itemHasCategoria(t, trCat)) return false;
      return true;
    });
  }, [treinos, trDebQ, trCat]);

  const exerciciosFiltrados = useMemo(() => {
    return (Array.isArray(exercicios) ? exercicios : []).filter(
      (ex: any) => {
        if (!matchesText(ex, exDebQ)) {
          return false;
        }

        if (!itemHasCategoria(ex, exCat)) {
          return false;
        }

        const videoUrl = resolveVideoUrl(ex);
        const possuiVideo = Boolean(videoUrl);

        if (
          exFiltroVideo === "com_video" &&
          !possuiVideo
        ) {
          return false;
        }

        if (
          exFiltroVideo === "sem_video" &&
          possuiVideo
        ) {
          return false;
        }

        const origem = String(
          ex?.origem || "catalogo"
        )
          .trim()
          .toLowerCase();

        if (
          exFiltroOrigem === "catalogo" &&
          origem !== "catalogo"
        ) {
          return false;
        }

        if (
          exFiltroOrigem === "personalizado" &&
          origem !== "personalizado"
        ) {
          return false;
        }

        return true;
      }
    );
  }, [
    exercicios,
    exDebQ,
    exCat,
    exFiltroVideo,
    exFiltroOrigem,
  ]);

  const treinosOrdenados = useMemo(() => {
    return [...treinosFiltrados].sort((a: any, b: any) => {
      if (ordenacaoTreinos === "nome_asc") {
        return compararNomeAdmin(a, b);
      }

      if (ordenacaoTreinos === "nome_desc") {
        return compararNomeAdmin(b, a);
      }

      if (ordenacaoTreinos === "criado_desc") {
        return compararDataCriacaoAdmin(a, b, "desc");
      }

      if (ordenacaoTreinos === "criado_asc") {
        return compararDataCriacaoAdmin(a, b, "asc");
      }

      const realizadosA = Number(
        a.realizadoCount ??
        a.realizados ??
        0
      );

      const realizadosB = Number(
        b.realizadoCount ??
        b.realizados ??
        0
      );

      if (realizadosB !== realizadosA) {
        return realizadosB - realizadosA;
      }

      return compararNomeAdmin(a, b);
    });
  }, [treinosFiltrados, ordenacaoTreinos]);

  const exerciciosOrdenados = useMemo(() => {
    return [...exerciciosFiltrados].sort((a: any, b: any) => {
      if (ordenacaoExercicios === "nome_asc") {
        return compararNomeAdmin(a, b);
      }

      if (ordenacaoExercicios === "nome_desc") {
        return compararNomeAdmin(b, a);
      }

      if (ordenacaoExercicios === "criado_desc") {
        return compararDataCriacaoAdmin(a, b, "desc");
      }

      if (ordenacaoExercicios === "criado_asc") {
        return compararDataCriacaoAdmin(a, b, "asc");
      }

      const usoA = Number(a.usadoEmTreinos ?? 0);
      const usoB = Number(b.usadoEmTreinos ?? 0);

      if (usoB !== usoA) {
        return usoB - usoA;
      }

      return compararNomeAdmin(a, b);
    });
  }, [exerciciosFiltrados, ordenacaoExercicios]);

  const isProfessorParceiro = (p: any) => {
    return !!(
      p?.usuario?.parceiro ??
      p?.parceiro ??
      p?.isParceiro ??
      p?.usuario?.isParceiro
    );
  };

  const professoresFiltrados = useMemo(() => {
    return Array.isArray(professores)
      ? professores
      : [];
  }, [professores]);

  const usuariosOrdenados = usuarios;
  const assinantesOrdenados = assinantes;

useEffect(() => {
  if (!configuracoes?.maintenanceScheduledAt) return;

  const interval = window.setInterval(() => {
    setMaintenanceTick(Date.now());
  }, 1000);

  return () => window.clearInterval(interval);
}, [configuracoes?.maintenanceScheduledAt]);

const maintenanceScheduledMs = configuracoes?.maintenanceScheduledAt
  ? Date.parse(configuracoes.maintenanceScheduledAt)
  : null;

const maintenanceRemainingMs =
  maintenanceScheduledMs !== null &&
  Number.isFinite(maintenanceScheduledMs)
    ? Math.max(0, maintenanceScheduledMs - maintenanceTick)
    : null;

function formatarTempoManutencao(ms: number) {
  const totalSegundos = Math.max(0, Math.ceil(ms / 1000));

  const dias = Math.floor(totalSegundos / 86_400);
  const horas = Math.floor((totalSegundos % 86_400) / 3600);
  const minutos = Math.floor((totalSegundos % 3600) / 60);
  const segundos = totalSegundos % 60;

  if (dias > 0) {
    return `${dias}d ${horas}h ${minutos}min ${segundos}s`;
  }

  if (horas > 0) {
    return `${horas}h ${minutos}min ${segundos}s`;
  }

  return `${minutos}min ${segundos}s`;
}

function minimoDateTimeLocal() {
  const agora = new Date();

  const dataLocal = new Date(
    agora.getTime() - agora.getTimezoneOffset() * 60_000
  );

  return dataLocal.toISOString().slice(0, 16);
}

async function salvarManutencao(
  body: Record<string, unknown>,
  mensagemSucesso: string
) {
  setMaintenanceBusy(true);

  try {
    const response = await fetch(
      `${API.BASE_URL}/api/configuracoes`,
      {
        method: "PATCH",
        headers: authHeaders({
          "Content-Type": "application/json",
        }),
        body: JSON.stringify(body),
      }
    );

    const texto = await response.text();

    let resultado: any = {};

    if (texto) {
      try {
        resultado = JSON.parse(texto);
      } catch {
        resultado = {};
      }
    }

    if (!response.ok) {
      throw new Error(
        resultado?.message ||
          texto ||
          "Erro ao salvar manutenção."
      );
    }

    setConfiguracoes((atual: any) => ({
      ...(atual || {}),
      ...resultado,
    }));

    setMaintenanceTick(Date.now());
    notify.success(mensagemSucesso);

    return true;
  } catch (error: any) {
    notify.error(
      error?.message || "Falha ao salvar manutenção."
    );

    return false;
  } finally {
    setMaintenanceBusy(false);
  }
}

async function agendarManutencaoEm(minutos: number) {
  await salvarManutencao(
    {
      maintenanceDelayMinutes: minutos,
    },
    `Manutenção agendada para daqui a ${minutos} minutos.`
  );
}

async function agendarManutencaoPersonalizada() {
  if (!maintenanceCustomAt) {
    notify.error("Escolha a data e o horário da manutenção.");
    return;
  }

  const dataEscolhida = new Date(maintenanceCustomAt);

  if (
    Number.isNaN(dataEscolhida.getTime()) ||
    dataEscolhida.getTime() <= Date.now()
  ) {
    notify.error("Escolha uma data futura válida.");
    return;
  }

  const salvou = await salvarManutencao(
    {
      maintenanceScheduledAt: dataEscolhida.toISOString(),
    },
    "Manutenção agendada com sucesso."
  );

  if (salvou) {
    setMaintenanceCustomAt("");
  }
}

  return (
    <div className="min-h-screen bg-gray-50 p-4">
      {toast && (
        <div className="fixed top-4 right-4 z-[9999]">
          <div
            className={`px-4 py-3 rounded shadow text-white ${
              toast.type === "success" ? "bg-green-700" : "bg-red-600"
            }`}
          >
            {toast.msg}
          </div>
        </div>
      )}

      <header className="flex justify-between items-center bg-green-900 text-white px-6 py-4 rounded">
        <h1 className="text-2xl font-bold">FOOTERA</h1>
        <button className="bg-red-600 px-4 py-2 rounded" onClick={handleLogout}>
          Sair
        </button>
      </header>

      <h2 className="text-xl font-semibold text-green-900 my-4">Painel Administrativo</h2>

      <nav className="flex flex-wrap gap-3 mb-6">
        {tabs.map((t) => (
          <button
            key={t}
            className={`px-4 py-2 rounded ${aba === t ? "bg-green-800 text-white" : "bg-gray-200"}`}
            onClick={() => setAba(t)}
          >
            {t === "correcoes-nascimento"
              ? "Correções de nascimento"
              : t === "pendencias-financeiras"
              ? "Pendências financeiras"
              : t === "moderacao"
              ? "Moderação"
              : t === "validacao"
              ? "Validar desafios"
              : t === "metodologias"
              ? "Metodologias"
              : t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>

      {dashErro && (
        <div className="mb-4 rounded bg-red-50 text-red-700 px-4 py-2 text-sm">
          {dashErro}
        </div>
      )}

      {dashLoading && (
        <div className="mb-4 rounded bg-gray-100 text-gray-700 px-4 py-2 text-sm">
          Carregando…
        </div>
      )}

      <div className="p-4">
        {aba === "dashboard" && (
          <div>
            <h3 className="text-xl font-bold mb-4">Dashboard Administrativo</h3>

            <div className="grid md:grid-cols-4 gap-4 mb-6">
              <Card title="Total de Usuários" icon="👥" value={dados?.totalUsuarios ?? 0} />
              <Card title="Treinos Cadastrados" icon="🏋️" value={dados?.totalTreinos ?? 0} />
              <Card title="Posts Criados" icon="✍️" value={dados?.totalPostsCriados ?? 0} />
            </div>

            <div className="grid lg:grid-cols-2 gap-6 mb-6">
              <div>
                <h4 className="font-semibold mb-2 text-green-900">
                  Status de verificação
                </h4>

                <div className="bg-white rounded shadow p-4 overflow-hidden">
                  <div className="flex flex-col items-center gap-4">
                    <DonutTwoSegments
                      a={ver}
                      b={nver}
                      labelA=""
                      labelB=""
                      size={116}
                      stroke={12}
                    />

                    <div className="w-full text-sm grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex items-center gap-2 min-w-0 text-green-700">
                        <span className="inline-block w-3 h-3 rounded bg-green-600 shrink-0" />
                        <span className="font-medium">Verificados:</span>
                        <strong className="ml-auto text-green-900">{ver}</strong>
                      </div>

                      <div className="flex items-center gap-2 min-w-0 text-gray-600">
                        <span className="inline-block w-3 h-3 rounded bg-gray-300 shrink-0" />
                        <span className="font-medium">Não verificados:</span>
                        <strong className="ml-auto text-green-900">{nver}</strong>
                      </div>

                      <div className="sm:col-span-2 text-gray-600">
                        Taxa:{" "}
                        <strong className="text-green-900">
                          {ver + nver > 0 ? Math.round((ver * 100) / (ver + nver)) : 0}%
                        </strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <h4 className="font-semibold mb-2 text-green-900">
              Distribuição de Papéis
            </h4>

            <p className="mb-3 text-xs text-gray-500">
              Uma conta pode possuir vários papéis.
              Cada papel é contabilizado separadamente,
              mas cada conta conta apenas uma vez
              no Total de Usuários.
            </p>
              <div className="bg-white p-3 sm:p-4 rounded shadow overflow-hidden">
              {(() => {
                const distData = [
                    {
                      label: "Atletas",
                      value: Number(
                        dados.totalAtletas || 0
                      ),
                    },

                    {
                      label: "Responsáveis",
                      value: Number(
                        dados.totalResponsaveis || 0
                      ),
                    },

                    {
                      label: "Escolas de Futebol",
                      value: Number(
                        dados.totalEscolinhas || 0
                      ),
                    },

                    {
                      label: "Clubes Profissionais",
                      value: Number(
                        dados.totalClubes || 0
                      ),
                    },

                    {
                      label: "Professores",
                      value: Number(
                        dados.totalProfessores || 0
                      ),
                    },

                    {
                      label: "Olheiros",
                      value: Number(
                        dados.totalOlheiros || 0
                      ),
                    },

                    {
                      label: "Learning",
                      value: Number(
                        dados.totalLearning || 0
                      ),
                    },

                    {
                      label: "Creators",
                      value: Number(
                        dados.totalCreators || 0
                      ),
                    },

                    {
                      label: "Marcas",
                      value: Number(
                        dados.totalMarcas || 0
                      ),
                    },

                    {
                      label: "Federações",
                      value: Number(
                        dados.totalFederacoes || 0
                      ),
                    },

                    {
                      label: "Administradores",
                      value: Number(
                        dados.totalAdministradores || 0
                      ),
                    },

                    {
                      label: "Outros",
                      value: Number(
                        dados.totalOutros || 0
                      ),
                    },
                  ];
                return <PieChart data={distData} size={150} />;
              })()}
            </div>
          </div>
        )}

        {aba === "usuarios" && (
          <div>
            <h3 className="text-xl font-bold mb-3">Usuários</h3>
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:items-center mb-4">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar por nome ou email…"
                className="border rounded px-3 py-2 w-full sm:w-64"
              />
              <select
                value={tipoFiltro}
                onChange={(e) => setTipoFiltro(e.target.value as UsuarioTipo)}
                className="border rounded px-3 py-2 w-full sm:w-auto"
              >
                <option value="">Todos os tipos</option>
                <option value="atleta">Atletas</option>
                <option value="professor">Professores</option>
                <option value="responsavel">Responsáveis</option>
                <option value="creator">Creators</option>
                <option value="olheiro">Olheiros</option>
                <option value="learning">Learning</option>
                <option value="clube">Clubes</option>
                <option value="escola">Escolas/Escolinhas</option>
                <option value="marca">Marcas</option>
                <option value="federacao">Federações</option>
                <option value="admin">Administradores</option>
              </select>

              <select
                value={destaqueFiltro}
                onChange={(e) => setDestaqueFiltro(e.target.value as DestaqueFiltro)}
                className="border rounded px-3 py-2 w-full sm:w-auto"
              >
                <option value="">Todos os destaques</option>
                <option value="sim">Somente destaque</option>
                <option value="nao">Sem destaque</option>
              </select>

              <select
                value={ordenacaoUsuarios}
                onChange={(e) => {
                  setOrdenacaoUsuarios(e.target.value as OrdenacaoUsuarios);
                  setPagina(1);
                }}
                className="border rounded px-3 py-2 w-full sm:w-auto md:hidden"
              >
                <option value="nome_asc">Nome: A → Z</option>
                <option value="nome_desc">Nome: Z → A</option>
                <option value="criado_desc">Mais recentes</option>
                <option value="criado_asc">Mais antigos</option>
              </select>

              <button className="w-full sm:w-auto px-3 py-2 rounded bg-gray-200" onClick={() => carregarUsuarios(1)}>
                Atualizar
              </button>
              <div className="w-full sm:w-auto sm:ml-auto text-sm text-gray-600">{carregandoUsuarios ? "Carregando…" : `${totalUsuarios} resultados`}</div>
            </div>

            {erroUsuarios && <div className="mb-3 text-sm text-red-600">{erroUsuarios}</div>}
            {canManageAdmins && (
              <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-amber-800">Gerenciar administradores</div>
                    <div className="text-sm text-amber-700">Somente você (super admin) pode criar e remover contas de admin.</div>
                  </div>
                  <button
                    onClick={() => (window.location.href = "/admin/admins/create")}
                    className="px-3 py-2 rounded bg-green-700 text-white hover:bg-green-800"
                  >
                    + Criar novo admin
                  </button>
                </div>
              </div>
            )}


            <div className="md:hidden space-y-3">
              {usuariosOrdenados.map((u) => {
                const nome = u.nome ?? u.nomeDeUsuario ?? "(sem nome)";
                const foto = avatarSrc(u.foto);
                const act = getAccountAction(u);

                return (
                  <div
                    key={u.id}
                    className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm"
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => irParaPerfilUsuario(u.id)}
                        className="shrink-0 w-11 h-11 rounded-full border bg-white overflow-hidden inline-flex items-center justify-center"
                        title="Abrir perfil do usuário"
                      >
                        <img
                          src={foto}
                          onError={onAvatarError}
                          alt={nome}
                          className="w-full h-full rounded-full object-contain p-[2px]"
                        />
                      </button>

                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => irParaPerfilUsuario(u.id)}
                          className="block max-w-full truncate text-left font-bold text-green-900"
                          title={nome}
                        >
                          {nome}
                        </button>

                        <div className="mt-0.5 truncate text-xs text-gray-600">
                          {u.email ?? "Sem e-mail"}
                        </div>

                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <span className="rounded-full bg-green-50 px-2 py-1 text-[11px] font-semibold capitalize text-green-800">
                            {labelPapeisUsuario(u)}
                          </span>

                          <span className="rounded-full bg-gray-100 px-2 py-1 text-[11px] text-gray-700">
                            Criado: {formatDate(u.criadoEm)}
                          </span>

                          {u.assinatura?.renovaEm && (
                            <span className="rounded-full bg-blue-50 px-2 py-1 text-[11px] text-blue-700">
                              Renova: {fmtDate(u.assinatura.renovaEm)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <label className="flex items-center gap-2 rounded-xl bg-gray-50 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={!!u.verificado}
                          disabled={!isAdminBase || acaoBusyId === u.id}
                          onChange={(e) => toggleCampo(u.id, "verificado", e.target.checked)}
                        />
                        Verificado
                      </label>

                      <label className="flex items-center gap-2 rounded-xl bg-gray-50 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={!!u.destaque}
                          disabled={!isAdminBase || acaoBusyId === u.id}
                          onChange={(e) => toggleCampo(u.id, "destaque", e.target.checked)}
                        />
                        Destaque
                      </label>
                    </div>

                    {u.ultimaAtividade && (
                      <div className="mt-3 rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600">
                        <div className="font-semibold text-gray-700">Última atividade</div>
                        <div className="truncate">{u.ultimaAtividadeNome ?? "—"}</div>
                        <div>{formatDate(u.ultimaAtividade)}</div>
                      </div>
                    )}

                    <div className="mt-3 grid grid-cols-3 gap-2">
                      <button
                        onClick={() =>
                          abrirDetalhes(
                            u.id
                          )
                        }
                        className="min-h-10 w-full text-center rounded-xl bg-green-700 px-3 py-2 text-xs font-semibold text-white"
                      >
                        Detalhes
                      </button>

                      {act === "DELETED_EXPIRED" ? (
                        <span className="min-h-10 w-full text-center rounded-xl bg-gray-100 px-3 py-2 text-xs text-gray-500">
                          Conta apagada
                        </span>
                      ) : act === "RESTORE" ? (
                        <button
                          onClick={() => bloquearOuReativarConta(u.id, "restaurar")}
                          className="min-h-10 w-full text-center rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs font-semibold text-green-700"
                          disabled={acaoBusyId === u.id}
                        >
                          {acaoBusyId === u.id ? "Processando..." : "Restaurar"}
                        </button>
                      ) : act === "UNBLOCK" ? (
                        <button
                          onClick={() => bloquearOuReativarConta(u.id, "desbloquear")}
                          className="min-h-10 w-full text-center rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs font-semibold text-green-700"
                          disabled={acaoBusyId === u.id}
                        >
                          {acaoBusyId === u.id ? "Processando..." : "Desbloquear"}
                        </button>
                      ) : (
                        <button
                          onClick={() => bloquearOuReativarConta(u.id, "bloquear")}
                          className="min-h-10 w-full text-center rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
                          disabled={acaoBusyId === u.id}
                        >
                          {acaoBusyId === u.id ? "Processando..." : "Bloquear"}
                        </button>
                      )}

                      <button
                        className="min-h-10 w-full text-center rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-800"
                        onClick={() => abrirGerenciamentoExclusao(u)}
                      >
                        Gerenciar exclusão
                      </button>

                      {canManageAdmins &&
                        usuarioTemPapel(u, "Admin") &&
                        u.id !== meId && (
                        <button
                          onClick={() => deletarAdmin(u.id)}
                          className="min-h-10 w-full text-center rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-600"
                        >
                          Remover admin
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {!carregandoUsuarios && usuarios.length === 0 && (
                <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
                  Nenhum usuário encontrado.
                </div>
              )}
            </div>

            <div className="hidden md:block bg-white rounded shadow overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-3 py-2 text-left">
                      <button
                        type="button"
                        onClick={() =>
                          setOrdenacaoUsuarios((atual) =>
                            atual === "nome_asc" ? "nome_desc" : "nome_asc"
                          )
                        }
                        className="inline-flex items-center gap-1 font-semibold hover:text-green-700"
                        title="Ordenar por nome"
                      >
                        Usuário
                        <span>
                          {ordenacaoUsuarios === "nome_desc" ? "↓" : "↑"}
                        </span>
                      </button>
                    </th>
                    <th className="px-3 py-2 text-left">Email</th>
                    <th className="px-3 py-2 text-left">Tipo</th>
                    <th className="px-3 py-2 text-left">
                      <button
                        type="button"
                        onClick={() =>
                          setOrdenacaoUsuarios((atual) =>
                            atual === "criado_desc" ? "criado_asc" : "criado_desc"
                          )
                        }
                        className="inline-flex items-center gap-1 font-semibold hover:text-green-700"
                        title="Ordenar por data de criação"
                      >
                        Criado em
                        <span>
                          {ordenacaoUsuarios === "criado_asc" ? "↑" : "↓"}
                        </span>
                      </button>
                    </th>

                    <th className="px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {usuariosOrdenados.map((u) => {
                    const nome = u.nome ?? u.nomeDeUsuario ?? "(sem nome)";
                    const foto = avatarSrc(u.foto);
                    return (
                      <tr key={u.id} className="border-t">
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                           <button
                            type="button"
                            onClick={() => irParaPerfilUsuario(u.id)}
                            className="shrink-0 w-9 h-9 rounded-full border bg-white overflow-hidden
                                      inline-flex items-center justify-center
                                      focus:outline-none focus:ring-2 focus:ring-green-700"
                            title="Abrir perfil do usuário"
                          >
                            <img
                              src={foto}
                              onError={onAvatarError}
                              className="w-full h-full rounded-full object-contain p-[2px]"
                              alt={nome}
                            />
                          </button>

                            <div className="font-medium flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => irParaPerfilUsuario(u.id)}
                                className="hover:underline text-left"
                                title="Abrir perfil do usuário"
                              >
                                {nome}
                              </button>
                              <label className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={!!u.verificado}
                                  disabled={!isAdminBase || acaoBusyId === u.id}
                                  onChange={(e) => toggleCampo(u.id, "verificado", e.target.checked)}
                                  title={!isAdminBase ? "Requer permissão de admin" : ""}
                                />
                                Verificado
                              </label>

                              <label className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={!!u.destaque}
                                  disabled={!isAdminBase || acaoBusyId === u.id}
                                  onChange={(e) => toggleCampo(u.id, "destaque", e.target.checked)}
                                  title={!isAdminBase ? "Requer permissão de admin" : ""}
                                />
                                Destaque
                              </label>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2">{u.email ?? "-"}</td>
                        <td className="px-3 py-2">
                          {labelPapeisUsuario(u)}
                        </td>
                       <td className="px-3 py-2">{formatDate(u.criadoEm)}</td>
                          <td className="px-3 py-2 text-right">
                          <div className="flex items-center gap-3 justify-end">
                            <button onClick={() => abrirDetalhes(u.id)} className="text-green-700 hover:underline">
                              Detalhes
                            </button>

                            {(() => {
                              const act = getAccountAction(u);

                              if (act === "DELETED_EXPIRED") {
                                return (
                                  <span className="text-gray-400 text-xs" title="Conta apagada há mais de 30 dias">
                                    Conta apagada
                                  </span>
                                );
                              }

                              if (act === "RESTORE") {
                                return (
                                  <button
                                    onClick={() => bloquearOuReativarConta(u.id, "restaurar")}
                                    className="text-green-700 hover:underline"
                                    disabled={acaoBusyId === u.id}
                                  >
                                    {acaoBusyId === u.id ? "Processando..." : "Restaurar conta"}
                                  </button>
                                );
                              }

                              if (act === "UNBLOCK") {
                                return (
                                  <button
                                    onClick={() => bloquearOuReativarConta(u.id, "desbloquear")}
                                    className="text-green-700 hover:underline"
                                    disabled={acaoBusyId === u.id}
                                  >
                                    {acaoBusyId === u.id ? "Processando..." : "Desbloquear conta"}
                                  </button>
                                );
                              }

                              return (
                                <button
                                  onClick={() => bloquearOuReativarConta(u.id, "bloquear")}
                                  className="text-red-600 hover:underline"
                                  title="Bloquear conta (impede login)"
                                  disabled={acaoBusyId === u.id}
                                >
                                  {acaoBusyId === u.id ? "Processando..." : "Bloquear conta"}
                                </button>
                              );
                            })()}
                            <button
                                className="text-red-800 hover:underline ml-3"
                                onClick={() => abrirGerenciamentoExclusao(u)}
                              >
                                Enviar conta para lixeira
                            </button>

                            {canManageAdmins &&
                              usuarioTemPapel(u, "Admin") &&
                              u.id !== meId && (
                              <button onClick={() => deletarAdmin(u.id)} className="text-red-600 hover:underline" title="Deletar este administrador">
                                Remover admin
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!carregandoUsuarios && usuarios.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-gray-500">
                        Nenhum usuário encontrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between mt-3">
              <button
                disabled={pagina <= 1}
                onClick={() => carregarUsuarios(pagina - 1)}
                className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
              >
                Anterior
              </button>
              <div className="text-sm text-gray-600">Página {pagina}</div>
              <button
                disabled={pagina * pageSize >= totalUsuarios || usuarios.length < pageSize}
                onClick={() => carregarUsuarios(pagina + 1)}
                className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
              >
                Próxima
              </button>
            </div>
          </div>
        )}

        {aba === "exercicios" && (
          <div>
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-lg">Gerenciar Exercícios</h3>
              <button
                className="bg-green-700 text-white px-4 py-1 rounded hover:bg-green-800"
                onClick={() => (window.location.href = "/treinos/exercicios/novo?returnTo=/admin")}
              >
                + Novo Exercicio
              </button>
            </div>

            <div className="flex flex-wrap gap-2 items-center mb-4">
              <input
                value={exQ}
                onChange={(e) => setExQ(e.target.value)}
                placeholder="Pesquisar por nome, código, nível (Base/Avançado), descrição…"
                className="border rounded px-3 py-2 w-full sm:w-[min(520px,100%)]"
              />

              <select
                value={exFiltroVideo}
                onChange={(e) =>
                  setExFiltroVideo(
                    e.target.value as
                      | "todos"
                      | "com_video"
                      | "sem_video"
                  )
                }
                className="border rounded px-3 py-2 bg-white w-full sm:w-auto"
                title="Filtrar por vídeo"
              >
                <option value="todos">
                  Todos os vídeos
                </option>

                <option value="com_video">
                  Com vídeo
                </option>

                <option value="sem_video">
                  Sem vídeo
                </option>
              </select>

              <select
                value={exFiltroOrigem}
                onChange={(e) =>
                  setExFiltroOrigem(
                    e.target.value as
                      | "todos"
                      | "catalogo"
                      | "personalizado"
                  )
                }
                className="border rounded px-3 py-2 bg-white w-full sm:w-auto"
                title="Filtrar por origem"
              >
                <option value="todos">
                  Todos os tipos
                </option>

                <option value="catalogo">
                  Tabela Exercicio
                </option>

                <option value="personalizado">
                  Personalizados
                </option>
              </select>

              <select
                value={ordenacaoExercicios}
                onChange={(e) =>
                  setOrdenacaoExercicios(
                    e.target.value as OrdenacaoConteudoAdmin
                  )
                }
                className="border rounded px-3 py-2 bg-white w-full sm:w-auto"
              >
                <option value="uso_desc">Mais usados</option>
                <option value="nome_asc">Nome: A → Z</option>
                <option value="nome_desc">Nome: Z → A</option>
                <option value="criado_desc">Mais novos</option>
                <option value="criado_asc">Mais antigos</option>
              </select>

              <div className="w-full sm:w-auto sm:ml-auto text-sm text-gray-600">
                {exerciciosOrdenados.length} resultado(s)
              </div>
            </div>

            <ul className="space-y-2">
              {exerciciosOrdenados.map((ex: any) => {
                const isPersonalizado =
                  String(ex?.origem || "").toLowerCase() ===
                  "personalizado";

                const videoUrl = resolveVideoUrl(ex);

                return (
                  <li
                    key={`${ex.origem ?? "catalogo"}:${ex.id}`} className="bg-white p-4 rounded shadow flex justify-between items-center">
                    <div>
                      <div className="flex flex-wrap items-center gap-1">
                        <strong>{ex.nome}</strong>

                        {ex.codigo ? (
                          <span>— {ex.codigo}</span>
                        ) : null}

                        <span>
                          [{ex.nivel || "—"}]
                        </span>

                        {isPersonalizado ? (
                          <span className="ml-1 rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                            Personalizado
                          </span>
                        ) : null}
                      </div>

                      <p className="text-sm text-gray-500">
                        {ex.descricao ??
                          ex.objetivo ??
                          ""}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        Esse exercício foi utilizado{" "}
                        <strong>{Number(ex.usadoEmTreinos || 0)}</strong> treinos diferentes
                      </p>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => (window.location.href = `/treinos/exercicios/editar/${ex.id}?returnTo=/admin`)}
                        className="text-blue-600"
                        title="Editar exercício"
                      >
                        ✏️
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (!videoUrl) {
                            notify.error(
                              "Este exercício não possui vídeo demonstrativo."
                            );
                            return;
                          }

                          openVideo(videoUrl);
                        }}
                        className={
                          videoUrl
                            ? "inline-flex h-8 w-8 items-center justify-center text-blue-600 hover:text-blue-700"
                            : "inline-flex h-8 w-8 items-center justify-center text-gray-400 cursor-default"
                        }
                        title={
                          videoUrl
                            ? "Ver vídeo demonstrativo"
                            : "Este exercício não possui vídeo"
                        }
                        aria-disabled={!videoUrl}
                      >
                        <Play
                          className="h-4 w-4"
                          fill="currentColor"
                        />
                      </button>

                      <button
                        onClick={async () => {
                          const confirmar = confirm("Deseja excluir este exercício?");
                          if (!confirmar) return;
                          const response = await fetch(`${API.BASE_URL}/api/exercicios/${ex.id}`, {
                            method: "DELETE",
                            headers: authHeaders(),
                          });
                          if (response.ok) {
                            notify.success("Exercício excluído!");
                            await carregarExercicios();
                          } else {
                            notify.error("Erro ao excluir.");
                          }
                        }}
                        className="text-red-600"
                        title="Excluir exercício"
                      >
                        🗑️
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {aba === "treinos" && (
          <div>
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-lg">Gerenciar Treinos</h3>
              <button
                className="bg-green-700 text-white px-4 py-1 rounded hover:bg-green-800"
                onClick={() => (window.location.href = "/admin/treinos/create")}
              >
                + Novo Treino
              </button>
            </div>

            <div className="flex flex-wrap gap-2 items-center mb-4">
              <input
                value={trQ}
                onChange={(e) => setTrQ(e.target.value)}
                placeholder="Pesquisar por nome, código, nível (Base/Avançado), descrição…"
                className="border rounded px-3 py-2 w-full sm:w-[min(520px,100%)]"
              />

              <select
                value={ordenacaoTreinos}
                onChange={(e) =>
                  setOrdenacaoTreinos(
                    e.target.value as OrdenacaoConteudoAdmin
                  )
                }
                className="border rounded px-3 py-2 bg-white w-full sm:w-auto"
              >
                <option value="uso_desc">Mais realizados</option>
                <option value="nome_asc">Nome: A → Z</option>
                <option value="nome_desc">Nome: Z → A</option>
                <option value="criado_desc">Mais novos</option>
                <option value="criado_asc">Mais antigos</option>
              </select>

              <div className="w-full sm:w-auto sm:ml-auto text-sm text-gray-600">
                {treinosOrdenados.length} resultado(s)
              </div>
            </div>

            {treinosOrdenados.length === 0 ? (
              <p className="text-gray-500">Nenhum treino encontrado.</p>
            ) : (
              <ul className="space-y-2">
                {treinosOrdenados.map((t: any) => {
                  const id = String(t.id);
                  const nome = t.nome ?? t.titulo ?? "(sem nome)";
                  const codigo = t.codigo ?? "-";
                  const realizado = Number(t.realizadoCount ?? 0);
                  const nivel = t.nivel ?? t.dificuldade ?? "-";
                  const descricao = t.descricao ?? t.resumo ?? "";
                  const isOpen = treinoAdminAbertoId === id;
                  const detalhe = treinoAdminDetalhes[id] ?? t;
                  const loadingDetalheTreino = treinoAdminLoadingId === id;
                  const erroDetalheTreino = treinoAdminErros[id] || "";
                  const exerciciosTreino = Array.isArray(detalhe?.exercicios)
                    ? detalhe.exercicios
                    : Array.isArray(detalhe?.exs)
                    ? detalhe.exs
                    : Array.isArray(detalhe?.conteudo?.exercicios)
                    ? detalhe.conteudo.exercicios
                    : [];
                  const duracaoTreino = detalhe?.duracao ?? detalhe?.duracaoMinutos ?? null;
                  const pontuacaoTreino = detalhe?.pontuacao ?? detalhe?.pontos ?? null;
                  const criadorNome = nomeCriadorTreinoAdmin(detalhe);
                  const criadorTipo = tipoCriadorTreinoAdmin(detalhe);

                  return (
                    <li key={t.id} className="bg-white rounded shadow overflow-hidden">
                      <div className="p-4 flex justify-between items-center gap-3">
                        <div className="min-w-0">
                          <strong>{nome}</strong> — {codigo} [{nivel}]
                          <p className="text-sm text-gray-500">{descricao}</p>
                          <p className="text-xs text-gray-500 mt-1">
                            Esse treino foi realizado{" "}
                            <strong>{realizado}</strong> vezes
                          </p>
                        </div>

                        <div className="flex gap-2 items-center shrink-0">
                          <button
                            type="button"
                            onClick={() => void toggleDetalhesTreinoAdmin(t)}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-gray-700 hover:bg-gray-50"
                            title={isOpen ? "Recolher detalhes" : "Ver detalhes do treino"}
                            aria-expanded={isOpen}
                          >
                            {isOpen ? (
                              <ChevronUp className="w-5 h-5" />
                            ) : (
                              <ChevronDown className="w-5 h-5" />
                            )}
                          </button>

                          <button
                            onClick={() => (window.location.href = `/admin/treinos/create?id=${t.id}`)}
                            className="text-blue-600"
                            title="Editar treino"
                          >
                            ✏️
                          </button>

                          <button
                            title="Excluir treino"
                            onClick={async () => {
                              if (!confirm("Deseja mesmo excluir este treino?")) return;

                              let resp = await fetch(`${API.BASE_URL}/api/treinos/${t.id}`, {
                                method: "DELETE",
                                headers: authHeaders(),
                              });
                              if (!resp.ok) {
                                resp = await fetch(`${API.BASE_URL}/api/treinosprogramados/${t.id}`, {
                                  method: "DELETE",
                                  headers: authHeaders(),
                                });
                              }
                              if (resp.ok) {
                                notify.success("Treino excluído com sucesso!");
                                setTreinos((prev) => prev.filter((x) => x.id !== t.id));
                                setTreinoAdminAbertoId((atual) => (atual === id ? null : atual));
                                setTreinoAdminDetalhes((prev) => {
                                  const next = { ...prev };
                                  delete next[id];
                                  return next;
                                });
                                void carregarExercicios();
                              } else {
                                notify.error("Erro ao excluir treino.");
                              }
                            }}
                          >
                            🗑
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="border-t bg-gray-50 px-4 py-4">
                          {loadingDetalheTreino ? (
                            <p className="text-sm text-gray-500">Carregando detalhes do treino...</p>
                          ) : erroDetalheTreino ? (
                            <p className="text-sm text-red-600">{erroDetalheTreino}</p>
                          ) : (
                            <div className="space-y-4">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div className="rounded-lg border bg-white p-3">
                                  <div className="text-xs text-gray-500">Tempo programado</div>
                                  <div className="font-semibold text-gray-900">
                                    {duracaoTreino != null && String(duracaoTreino).trim() !== ""
                                      ? `${duracaoTreino} min`
                                      : "Não informado"}
                                  </div>
                                </div>

                                <div className="rounded-lg border bg-white p-3">
                                  <div className="text-xs text-gray-500">Criado por</div>
                                  <div className="font-semibold text-gray-900">{criadorNome}</div>
                                  {criadorTipo ? (
                                    <div className="text-xs text-gray-500 mt-0.5">{criadorTipo}</div>
                                  ) : null}
                                </div>

                                <div className="rounded-lg border bg-white p-3">
                                  <div className="text-xs text-gray-500">Pontuação do treino</div>
                                  <div className="font-semibold text-gray-900">
                                    {pontuacaoTreino != null && String(pontuacaoTreino).trim() !== ""
                                      ? `${pontuacaoTreino} pontos`
                                      : "Não informada"}
                                  </div>
                                  <div className="text-xs text-gray-500 mt-0.5">
                                    Pontos previstos ao atleta ao concluir.
                                  </div>
                                </div>
                              </div>

                              <div>
                                <div className="font-semibold text-sm text-gray-900 mb-2">
                                  Exercícios ({exerciciosTreino.length})
                                </div>

                                {exerciciosTreino.length === 0 ? (
                                  <p className="text-sm text-gray-500">Esse treino não possui exercícios cadastrados.</p>
                                ) : (
                                  <div className="space-y-2">
                                    {exerciciosTreino
                                      .slice()
                                      .sort((a: any, b: any) => Number(a?.ordem ?? 0) - Number(b?.ordem ?? 0))
                                      .map((ex: any, idx: number) => {
                                        const exNome = nomeExercicioTreinoAdmin(ex);
                                        const series = ex?.series ?? null;
                                        const repeticoes = ex?.repeticoes ?? ex?.reps ?? null;
                                        const duracaoEx = ex?.duracao ?? null;
                                        const descanso = ex?.descanso ?? null;

                                        return (
                                          <div
                                            key={ex?.id ?? ex?.exercicioId ?? ex?.exercicioTemporarioId ?? ex?.exercicioPersonalizadoId ?? idx}
                                            className="rounded-lg border bg-white px-3 py-2"
                                          >
                                            <div className="font-medium text-sm text-gray-900">
                                              {Number(ex?.ordem ?? idx + 1)}. {exNome}
                                            </div>
                                            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                                              {series != null && String(series).trim() !== "" ? (
                                                <span>Séries: <strong>{series}</strong></span>
                                              ) : null}
                                              {repeticoes != null && String(repeticoes).trim() !== "" ? (
                                                <span>Repetições: <strong>{repeticoes}</strong></span>
                                              ) : null}
                                              {duracaoEx != null && String(duracaoEx).trim() !== "" ? (
                                                <span>Duração: <strong>{duracaoEx}</strong></span>
                                              ) : null}
                                              {descanso != null && String(descanso).trim() !== "" ? (
                                                <span>Descanso: <strong>{descanso}</strong></span>
                                              ) : null}
                                            </div>
                                          </div>
                                        );
                                      })}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {aba === "professores" && (
          <div>
            <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4">
              <h3 className="font-bold text-lg">Gerenciar Professores</h3>

              <button
                className="w-full sm:w-auto bg-green-700 text-white px-4 py-2 rounded hover:bg-green-800"
                onClick={() => (window.location.href = "/admin/professores/create")}
              >
                + Novo Professor
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:items-center mb-4">
              <input
                value={profQ}
                onChange={(e) => setProfQ(e.target.value)}
                placeholder="Buscar por nome, código, CREF…"
                className="border rounded px-3 py-2 w-full sm:w-72"
              />

              <select
                value={profParceiroFiltro}
                onChange={(e) =>
                  setProfParceiroFiltro(
                    e.target.value as "todos" | "parceiros" | "naoParceiros"
                  )
                }
                className="border rounded px-3 py-2 w-full sm:w-auto bg-white"
              >
                <option value="todos">Todos</option>
                <option value="parceiros">Parceiros FootEra</option>
                <option value="naoParceiros">Não parceiros</option>
              </select>

              <select
                value={ordenacaoProfessores}
                onChange={(e) =>
                  setOrdenacaoProfessores(
                    e.target.value as OrdenacaoProfessoresAdmin
                  )
                }
                className="border rounded px-3 py-2 w-full sm:w-auto bg-white"
              >
                <option value="nome_asc">Nome: A → Z</option>
                <option value="nome_desc">Nome: Z → A</option>
                <option value="criado_desc">Mais novos</option>
                <option value="criado_asc">Mais antigos</option>
              </select>

              <button
                className="px-3 py-2 rounded bg-gray-200 w-full sm:w-auto"
                onClick={() => carregarProfessores(1)}
                disabled={profLoading}
              >
                {profLoading ? "Carregando…" : "Atualizar"}
              </button>

              <div className="sm:ml-auto text-sm text-gray-600">
                {profLoading
                  ? "Carregando…"
                  : `${professoresFiltrados.length} de ${profTotal} resultado(s)`}
              </div>
            </div>

            {profErro && <div className="mb-3 text-sm text-red-600">{profErro}</div>}

            <ul className="space-y-2">
              {professoresFiltrados.map((p: any) => {
                const nome = p.nome ?? p.usuario?.nome ?? "(sem nome)";
                const cref = p.cref ?? p.usuario?.cref ?? "—";
                const area = p.areaFormacao ?? p.formacao ?? "—";
                const foto = avatarSrc(p.fotoUrl ?? p.foto ?? p.usuario?.foto ?? null);
                const professorUsuarioId = p.usuarioId ?? p.usuario?.id ?? null;

                const qualificacoes = Array.isArray(p.qualificacoes) ? p.qualificacoes : [];
                const certificacoes = Array.isArray(p.certificacoes) ? p.certificacoes : [];

                const parceiro = !!p.usuario?.parceiro;
                const parceiroBusy = profParceiroBusyId === p.id;

                return (
                  <li
                    key={p.id}
                    className="bg-white p-4 rounded shadow flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4"
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => irParaPerfilUsuario(professorUsuarioId)}
                        disabled={!professorUsuarioId}
                        className="shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-green-700 disabled:cursor-not-allowed"
                        title={professorUsuarioId ? "Abrir perfil do professor" : "Usuário do professor não encontrado"}
                      >
                        <img
                          src={foto}
                          onError={onAvatarError}
                          className="w-12 h-12 rounded-full object-cover border"
                          alt={nome}
                        />
                      </button>
                      <div>
                        <button
                          type="button"
                          onClick={() => irParaPerfilUsuario(professorUsuarioId)}
                          disabled={!professorUsuarioId}
                          className="font-semibold hover:underline text-left disabled:hover:no-underline disabled:cursor-not-allowed"
                          title={professorUsuarioId ? "Abrir perfil do professor" : "Usuário do professor não encontrado"}
                        >
                          {nome}
                        </button>

                        <div className="text-sm text-gray-700 mt-1 flex flex-col sm:block">
                          <span>
                            <span className="font-medium">CREF:</span> {cref}
                          </span>

                          <span className="hidden sm:inline"> • </span>

                          <span>
                            <span className="font-medium">Formação:</span> {area}
                          </span>

                          {p.codigo ? (
                            <>
                              <span className="hidden sm:inline"> • </span>
                              <span>
                                <span className="font-medium">Código:</span> {p.codigo}
                              </span>
                            </>
                          ) : null}
                        </div>

                        <p className="text-sm text-gray-600 mt-1">
                          Qualificações: {qualificacoes.join(", ") || "—"}
                        </p>
                        <p className="text-sm text-gray-500">
                          Certificações: {certificacoes.join(", ") || "—"}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 w-full sm:w-auto sm:flex-shrink-0">
                      <label
                        className="inline-flex items-center gap-2 text-sm select-none rounded-md border border-green-200 px-2 py-1 bg-white"
                        title={parceiro ? "Parceiro FootEra" : "Não parceiro FootEra"}
                      >
                        <input
                          type="checkbox"
                          checked={parceiro}
                          disabled={parceiroBusy}
                          onChange={(e) => {
                            const next = e.target.checked;
                            const ok = confirm(
                              next
                                ? `Marcar "${nome}" como Parceiro FootEra?`
                                : `Remover "${nome}" de Parceiro FootEra?`
                            );
                            if (!ok) return;

                            void toggleParceiroProfessor(p.id, next);
                          }}
                        />

                        <span className="hidden xs:inline sm:inline whitespace-nowrap">
                          Parceiro FootEra
                        </span>
                      </label>

                      {parceiro ? (
                        <span className="text-xs px-2 py-1 rounded bg-green-100 text-green-800 border border-green-200">
                          Parceiro
                        </span>
                      ) : (
                        <span className="text-xs px-2 py-1 rounded bg-gray-100 text-gray-600 border border-gray-200">
                          Não parceiro
                        </span>
                      )}

                      <button
                        onClick={() => (window.location.href = `/admin/professores/create?id=${p.id}`)}
                        className="h-9 w-9 inline-flex items-center justify-center rounded-md text-blue-600 hover:bg-blue-50"
                        title="Editar professor"
                      >
                        ✏️
                      </button>

                      <button
                        onClick={() => abrirModalExcluirProfessor(p)}
                        className="h-9 w-9 inline-flex items-center justify-center rounded-md text-red-600 hover:bg-red-50"
                        title="Excluir professor"
                      >
                        🗑️
                      </button>
                    </div>
                  </li>
                );
              })}

              {!profLoading && professoresFiltrados.length === 0 && (
                <li className="bg-white p-6 rounded shadow text-center text-gray-500">
                  Nenhum professor encontrado.
                </li>
              )}
            </ul>

            <div className="flex items-center justify-between mt-3">
              <button
                disabled={profPage <= 1 || profLoading}
                onClick={() => carregarProfessores(profPage - 1)}
                className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
              >
                Anterior
              </button>

              <div className="text-sm text-gray-600">Página {profPage}</div>

              <button
                disabled={profLoading || profPage * profPageSize >= profTotal || professores.length < profPageSize}
                onClick={() => carregarProfessores(profPage + 1)}
                className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
              >
                Próxima
              </button>
            </div>
          </div>
        )}

        {aba === "metodologias" && (
          <div>
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <h3 className="text-xl font-bold">Metodologias</h3>

              <div className="flex gap-2">
                <button
                  className={`px-4 py-2 rounded ${metTab === "pendentes" ? "bg-green-700 text-white" : "bg-gray-200"}`}
                  onClick={() => setMetTab("pendentes")}
                >
                  Pendentes
                </button>

                <button
                  className={`px-4 py-2 rounded ${metTab === "minhas" ? "bg-green-700 text-white" : "bg-gray-200"}`}
                  onClick={() => setMetTab("minhas")}
                >
                  Minhas metodologias
                </button>

                <button
                  className={`px-4 py-2 rounded ${metTab === "todas" ? "bg-green-700 text-white" : "bg-gray-200"}`}
                  onClick={() => setMetTab("todas")}
                >
                  Metodologias totais
                </button>
              </div>

              <button
                className="ml-auto px-4 py-2 rounded bg-green-700 text-white font-semibold"
                onClick={() => {
                  window.location.href = "/learning/create";
                }}
              >
                + Criar metodologia
              </button>
            </div>

            <div className="flex flex-wrap gap-2 items-center mb-4">
              <input
                value={metQ}
                onChange={(e) => setMetQ(e.target.value)}
                placeholder={
                  metTab === "todas"
                    ? "Buscar por título ou descrição…"
                    : "Buscar por título, descrição ou criador…"
                }
                className="border rounded px-3 py-2 w-full sm:w-[min(420px,100%)]"
              />

              {metTab === "todas" && (
                <>
                  <input
                    value={metTodasCriador}
                    onChange={(e) => setMetTodasCriador(e.target.value)}
                    placeholder="Criador: nome, usuário ou e-mail…"
                    className="border rounded px-3 py-2 w-full sm:w-[260px]"
                  />

                  <select
                    value={metTodasCriadorTipo}
                    onChange={(e) =>
                      setMetTodasCriadorTipo(
                        e.target.value as TipoCriadorMetodologia
                      )
                    }
                    className="border rounded px-3 py-2 bg-white w-full sm:w-auto"
                  >
                    <option value="">Todos os criadores</option>
                    <option value="Professor">Professores</option>
                    <option value="Clube">Clubes</option>
                    <option value="Escolinha">Escolinhas</option>
                    <option value="Olheiro">Olheiros</option>
                    <option value="Marca">Marcas</option>
                    <option value="Federacao">Federações</option>
                    <option value="Learning">Learning</option>
                    <option value="Atleta">Atletas</option>
                    <option value="Admin">Administradores</option>
                  </select>

                  <select
                    value={metTodasOrdenacao}
                    onChange={(e) =>
                      setMetTodasOrdenacao(
                        e.target.value as OrdenacaoMetodologiasAdmin
                      )
                    }
                    className="border rounded px-3 py-2 bg-white w-full sm:w-auto"
                  >
                    <option value="criado_desc">Mais recentes</option>
                    <option value="criado_asc">Mais antigos</option>
                    <option value="titulo_asc">Título: A → Z</option>
                    <option value="titulo_desc">Título: Z → A</option>
                  </select>
                </>
              )}

              <button
                className="px-3 py-2 rounded bg-gray-200"
                onClick={() => {
                  if (metTab === "pendentes") {
                    carregarMetodologiasPendentes(1);
                  } else if (metTab === "minhas") {
                    carregarMinhasMetodologiasAdmin(1);
                  } else {
                    carregarTodasMetodologiasAdmin(1);
                  }
                }}
                disabled={
                  metTab === "pendentes"
                    ? metLoading
                    : metTab === "minhas"
                    ? metMinhasLoading
                    : metTodasLoading
                }
              >
                {(metTab === "pendentes"
                  ? metLoading
                  : metTab === "minhas"
                  ? metMinhasLoading
                  : metTodasLoading)
                  ? "Carregando…"
                  : "Atualizar"}
              </button>

              <div className="ml-auto text-sm text-gray-600">
                {metTab === "pendentes"
                  ? (metLoading ? "Carregando…" : `${metTotal} pendente(s)`)
                  : metTab === "minhas"
                  ? (metMinhasLoading ? "Carregando…" : `${metMinhasTotal} metodologia(s)`)
                  : (metTodasLoading ? "Carregando…" : `${metTodasTotal} metodologia(s)`)}
              </div>
            </div>

            {metTab === "pendentes" && (
              <div>
                {metErro ? (
                  <div className="mb-3 text-sm text-red-600">{metErro}</div>
                ) : null}

                {metLoading && metPendentes.length === 0 ? (
                  <div className="bg-white p-6 rounded shadow text-center text-gray-500">
                    Carregando metodologias pendentes...
                  </div>
                ) : metPendentes.length === 0 ? (
                  <div className="bg-white p-6 rounded shadow text-center text-gray-500">
                    Nenhuma metodologia pendente no momento.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {metPendentes.map((item: MetodologiaPendente) => (
                      <LearningCard
                        key={`met_pendente_${item.id}`}
                        item={{
                          ...item,
                          origemRegistro: item.origemTipo,
                        }}
                        href={getAdminMetodologiaHref(item)}
                        extraActions={
                          <div className="flex items-center gap-2">
                            {renderMetodologiaAdminActions(item, "pendentes")}
                          </div>
                        }
                      />
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between mt-3">
                  <button
                    disabled={metPage <= 1 || metLoading}
                    onClick={() => carregarMetodologiasPendentes(metPage - 1)}
                    className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                  >
                    Anterior
                  </button>

                  <div className="text-sm text-gray-600">Página {metPage}</div>

                  <button
                    disabled={metLoading || metPage * metPageSize >= metTotal || metPendentes.length < metPageSize}
                    onClick={() => carregarMetodologiasPendentes(metPage + 1)}
                    className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                  >
                    Próxima
                  </button>
                </div>
              </div>
            )}

            {metTab === "minhas" && (
              <div className="space-y-4">
                {metMinhasErro ? <div className="mb-3 text-sm text-red-600">{metMinhasErro}</div> : null}

                {metMinhasLoading && metMinhas.length === 0 ? (
                  <div className="bg-white p-6 rounded shadow text-center text-gray-500">
                    Carregando suas metodologias...
                  </div>
                ) : metMinhas.length === 0 ? (
                  <div className="bg-white p-6 rounded shadow text-center text-gray-500">
                    Você ainda não criou nenhuma metodologia.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {metMinhas.map((item: MetodologiaPendente) => (
                      <LearningCard
                        key={`met_minha_${item.id}`}
                        item={{
                          ...item,
                          origemRegistro: item.origemTipo,
                        }}
                        href={getAdminMetodologiaHref(item)}
                        extraActions={
                          <div className="flex items-center gap-2">
                            {renderMetodologiaAdminActions(item, "minhas")}
                          </div>
                        }
                      />
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between mt-3">
                  <button
                    disabled={metMinhasPage <= 1 || metMinhasLoading}
                    onClick={() => carregarMinhasMetodologiasAdmin(metMinhasPage - 1)}
                    className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                  >
                    Anterior
                  </button>

                  <div className="text-sm text-gray-600">Página {metMinhasPage}</div>

                  <button
                    disabled={
                      metMinhasLoading ||
                      metMinhasPage * metPageSize >= metMinhasTotal ||
                      metMinhas.length < metPageSize
                    }
                    onClick={() => carregarMinhasMetodologiasAdmin(metMinhasPage + 1)}
                    className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                  >
                    Próxima
                  </button>
                </div>
              </div>
            )}

            {metTab === "todas" && (
              <div className="space-y-4">
                {metTodasErro ? <div className="mb-3 text-sm text-red-600">{metTodasErro}</div> : null}

                {metTodasLoading && metTodas.length === 0 ? (
                  <div className="bg-white p-6 rounded shadow text-center text-gray-500">
                    Carregando metodologias...
                  </div>
                ) : metTodas.length === 0 ? (
                  <div className="bg-white p-6 rounded shadow text-center text-gray-500">
                    Nenhuma metodologia encontrada.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {metTodas.map((item: any) => (
                      <LearningCard
                        key={`met_todas_${item.id}`}
                        item={{
                          ...item,
                          origemRegistro: item.origemTipo,
                        }}
                        href={getAdminMetodologiaHref(item)}
                        extraActions={
                          <div className="flex items-center gap-2">
                            {renderMetodologiaAdminActions(item, "todas")}
                          </div>
                        }
                      />
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between mt-3">
                  <button
                    disabled={metTodasPage <= 1 || metTodasLoading}
                    onClick={() => carregarTodasMetodologiasAdmin(metTodasPage - 1)}
                    className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                  >
                    Anterior
                  </button>

                  <div className="text-sm text-gray-600">Página {metTodasPage}</div>

                  <button
                    disabled={
                      metTodasLoading ||
                      metTodasPage * metPageSize >= metTodasTotal ||
                      metTodas.length < metPageSize
                    }
                    onClick={() => carregarTodasMetodologiasAdmin(metTodasPage + 1)}
                    className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                  >
                    Próxima
                  </button>
                </div>
              </div>
            )}

          </div>
        )}

        {aba === "desafios" &&
          (FLAGS.DESAFIOS_ENABLED ? (
            <div>
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-lg">Gerenciar Desafios</h3>
                <button
                  className="bg-green-700 text-white px-4 py-1 rounded hover:bg-green-800"
                  onClick={() => (window.location.href = "/admin/desafios/create")}
                >
                  + Novo Desafio
                </button>
              </div>
              <ul className="space-y-2">
                {desafios.map((d: any) => (
                  <li key={d.id} className="bg-white p-4 rounded shadow flex justify-between items-center">
                    <div>
                      <strong>{d.titulo}</strong>
                      <p>• {(Array.isArray(d.categoria) ? d.categoria : [d.categoria]).filter(Boolean).join(", ")} - {d.descricao}</p>
                      <p className="text-sm text-gray-500">Pontos: {d.pontuacao}</p>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => (window.location.href = `/admin/desafios/create?id=${d.id}`)} className="text-blue-600">
                        ✏️
                      </button>
                      <button
                        onClick={async () => {
                          const confirmar = confirm("Deseja mesmo excluir este desafio?");
                          if (!confirmar) return;
                          const response = await fetch(`${API.BASE_URL}/api/desafios/${d.id}`, { method: "DELETE" });
                          if (response.ok) {
                            notify.success("Desafio excluído com sucesso!");
                            window.location.reload();
                          } else {
                            notify.error("Erro ao excluir desafio.");
                          }
                        }}
                        className="text-red-600"
                      >
                        🗑️
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="text-gray-600">Desafios desativados por enquanto.</div>
          ))}

        {aba === "validacao" && (FLAGS.DESAFIOS_ENABLED ? <ValidacaoVideo /> : null)}

        {aba === "moderacao" &&
          (FLAGS.DESAFIOS_ENABLED ? (
            <div>
              <h3 className="text-xl font-bold mb-3">Moderação</h3>
              <div className="flex items-center gap-2 mb-2">
                <div className="font-semibold text-green-900">Desafios</div>
                <select className="border rounded px-2 py-1" value={modStatus} onChange={(e) => setModStatus(e.target.value as any)}>
                  <option value="todos">Todos</option>
                  <option value="pendente">Pendentes</option>
                  <option value="aprovado">Aprovados</option>
                  <option value="invalido">Inválidos</option>
                </select>
              </div>
              <div className="bg-white rounded shadow overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2 text-left">Atleta</th>
                      <th className="px-3 py-2 text-left">Desafio</th>
                      <th className="px-3 py-2 text-left">Resultado</th>
                      <th className="px-3 py-2 text-left">Enviado</th>
                      <th className="px-3 py-2 text-left">Vídeo</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>

                  <tbody>
                    {modPendentes.map((it) => {
                      const fotoAtleta = avatarSrc(it.atleta.foto);
                      return (
                        <tr key={it.id} className="border-t">
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <img
                                src={fotoAtleta}
                                onError={onAvatarError}
                                className="w-8 h-8 rounded-full object-cover border"
                              />
                              <div className="font-medium">{it.atleta.nome}</div>
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            {it.desafio.titulo} <span className="text-xs text-gray-600">({it.desafio.pontuacao} pts)</span>
                          </td>
                          <td className="px-3 py-2">
                            <div>{formatResultado(it)}</div>
                            {it.observacao && <div className="text-xs text-gray-500">{it.observacao}</div>}
                          </td>

                          <td className="px-3 py-2">{new Date(it.criadoEm).toLocaleString("pt-BR")}</td>

                          <td className="px-3 py-2">
                            {it.videoUrl ? (
                              <button className="text-blue-600 underline" onClick={() => openVideo(it.videoUrl)}>
                                ver vídeo
                              </button>
                            ) : (
                              "—"
                            )}
                          </td>

                          <td className="px-3 py-2 text-right">
                            <div className="flex gap-2 justify-end">
                              <button onClick={() => aprovarDesafio(it.id)} className="px-3 py-1 rounded bg-green-600 text-white">
                                Aprovar
                              </button>
                              <button onClick={() => invalidarDesafio(it.id)} className="px-3 py-1 rounded bg-red-600 text-white">
                                Invalidar
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {!modLoading && modPendentes.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-8 text-center text-gray-500">
                          Nada pendente no momento.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between mt-3">
                <button
                  disabled={modPage <= 1}
                  onClick={() => carregarPendentes(modPage - 1)}
                  className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                >
                  Anterior
                </button>
                <div className="text-sm text-gray-600">{modLoading ? "Carregando…" : `Página ${modPage} • ${modTotal} ${rotulo}`}</div>
                <button
                  disabled={modPage * modPageSize >= modTotal || modPendentes.length < modPageSize}
                  onClick={() => carregarPendentes(modPage + 1)}
                  className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
                >
                  Próxima
                </button>
              </div>
            </div>
          ) : null)}

          {aba === "pendencias-financeiras" && (
            <section className="space-y-4">
              <section className="space-y-3 rounded-lg border bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xl font-bold text-green-900">Cancelamentos de inscrição</h3>
                    <p className="text-sm text-gray-600">
                      Solicitações individuais de eventos e lives pagos. A autorização não executa o estorno.
                    </p>
                  </div>
                  <button type="button" disabled={individuaisLoading}
                    onClick={() => void carregarCancelamentosIndividuais(individuaisPagina)}
                    className="rounded bg-green-800 px-3 py-2 text-white disabled:opacity-50">
                    Atualizar solicitações
                  </button>
                </div>
                <form className="grid gap-2 sm:grid-cols-2" onSubmit={e => {
                  e.preventDefault();
                  setIndividuaisBuscaAplicada(individuaisBusca.trim());
                }}>
                  <select aria-label="Status do cancelamento" value={individuaisStatus}
                    onChange={e => setIndividuaisStatus(e.target.value)}
                    className="min-w-0 rounded border px-3 py-2 text-sm">
                    <option value="">Todos os status</option>
                    {STATUS_INDIVIDUAIS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <select aria-label="Tipo do cancelamento" value={individuaisTipo}
                    onChange={e => setIndividuaisTipo(e.target.value)}
                    className="min-w-0 rounded border px-3 py-2 text-sm">
                    <option value="">Todos os tipos</option>
                    <option value="EVENTO">Evento</option>
                    <option value="AULA_AO_VIVO">Live</option>
                  </select>
                  <input aria-label="Buscar cancelamentos" value={individuaisBusca} maxLength={120}
                    onChange={e => setIndividuaisBusca(e.target.value)}
                    placeholder="Nome, título ou ID" className="min-w-0 rounded border px-3 py-2 text-sm sm:col-span-2" />
                  <button type="submit" className="rounded bg-green-800 px-3 py-2 text-white text-sm">Buscar</button>
                  <button type="button" onClick={() => {
                    setIndividuaisStatus(""); setIndividuaisTipo("");
                    setIndividuaisBusca(""); setIndividuaisBuscaAplicada("");
                  }} className="rounded border px-3 py-2 text-sm">Limpar filtros</button>
                </form>
                {individuaisErro ? (
                  <p role="alert" className="text-sm text-red-700">{individuaisErro}</p>
                ) : individuaisLoading ? (
                  <p className="text-sm text-gray-500">Carregando solicitações...</p>
                ) : cancelamentosIndividuais.length === 0 ? (
                  <p className="text-sm text-gray-500">Nenhuma solicitação encontrada.</p>
                ) : cancelamentosIndividuais.map((item) => {
                  const p = item.pagamentoId;
                  const autorizacao = autorizacoesEstornoAdmin[p];
                  const previa = previasEstornoAdmin[p];
                  const consultada = Object.prototype.hasOwnProperty.call(autorizacoesEstornoAdmin, p);
                  const ocupada = carregandoOperacaoEstornoId !== null || individuaisLoading;
                  const podeAutorizar = item.status === "SOLICITADO" && !item.tentativa &&
                    item.valorSolicitado !== null && item.pagamento.status === "APROVADO";
                  const valor = item.valorSolicitado ?? item.pagamento.valor;
                  const alvo = { pagamentoId: p, moeda: item.moeda, valor };
                  return (
                    <article key={item.id} className="rounded-lg border p-3 space-y-2 text-sm">
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{item.usuario.nome}</strong>
                        <span className={`rounded px-2 py-1 ${badgeFinanceiroAdmin(item.status)}`}>
                          {STATUS_INDIVIDUAIS.find(([v]) => v === item.status)?.[1] ?? item.status}
                        </span>
                      </div>
                      <p className="break-words">{tipoFinanceiroAdmin(item.plano)}{(item.plano.startsWith("AULA_AO_VIVO:") ? item.aulaAoVivoTitulo : item.eventoTitulo) ? " — " + (item.plano.startsWith("AULA_AO_VIVO:") ? item.aulaAoVivoTitulo : item.eventoTitulo) : ""}</p>
                      <p>Pagamento: {item.pagamento.status} · <strong>{item.valorSolicitado === null ? "Valor não registrado" : valorFinanceiroAdmin(item.valorSolicitado, item.moeda)}</strong></p>
                      {item.valorReembolsado !== null && <p>Reembolsado: {valorFinanceiroAdmin(item.valorReembolsado, item.moeda)}</p>}
                      <p>Data: {new Date(item.solicitadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
                      {item.tentativa && <p className="text-xs font-medium text-amber-800">Tentativa registrada. Não reenviar o estorno.</p>}
                      <details className="group border-t pt-2">
                        <summary className="cursor-pointer font-medium text-green-800"><span className="group-open:hidden">Ver mais informações</span><span className="hidden group-open:inline">Ver menos informações</span></summary>
                        <div className="mt-3 space-y-2">
                      <p className="break-all">Solicitação: {item.id}</p>
                      <p className="break-all">Plano: {item.plano}</p>
                      {item.valorReembolsado === null && <p>Reembolso não confirmado.</p>}
                      <p className="break-all">Pagamento: {p}</p>
                      {item.eventoId && <p className="break-all">Evento: {item.eventoId}</p>}
                      {item.aulaAoVivoId && <p className="break-all">Live: {item.aulaAoVivoId}</p>}
                      {item.motivo && <p className="break-words">Motivo: {item.motivo}</p>}
                      {item.observacao && <p className="break-words">Observação: {item.observacao}</p>}
                      {item.tentativa && (
                        <div className="rounded border bg-gray-50 p-2 space-y-1">
                          <p>Tentativa: {item.tentativa.status} ({item.tentativa.ambiente})</p>
                          <p className="break-all">Referência de estorno: {item.tentativa.estornoProviderRef ?? "Não registrada"}</p>
                          <p>Confirmação: {item.tentativa.confirmadoEm ? new Date(item.tentativa.confirmadoEm).toLocaleString("pt-BR") : "Pendente"}</p>
                          {item.tentativa.observacao && <p className="break-words">{item.tentativa.observacao}</p>}
                          <p className="font-semibold text-amber-800">Tentativa registrada. Não reenviar o estorno.</p>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={ocupada}
                          onClick={() => void carregarAutorizacaoEstornoAdmin(p)}
                          className="rounded border px-3 py-2 disabled:opacity-50">Consultar autorização</button>
                        <button type="button" disabled={ocupada}
                          onClick={() => void carregarPreviaEstornoAdmin(p)}
                          className="rounded border px-3 py-2 disabled:opacity-50">Consultar prévia financeira</button>
                        {podeAutorizar && consultada && (!autorizacao || autorizacao.status === "REVOGADA" ||
                          (autorizacao.status === "APROVADA" && autorizacao.expiraEm !== null &&
                            new Date(autorizacao.expiraEm).getTime() <= Date.now())) && (
                          <button type="button" disabled={ocupada}
                            onClick={() => void executarAcaoAutorizacaoEstornoAdmin(alvo, "solicitar")}
                            className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50">Solicitar autorização</button>
                        )}
                        {podeAutorizar && autorizacao?.status === "PENDENTE" && (
                          <button type="button" disabled={ocupada}
                            onClick={() => void executarAcaoAutorizacaoEstornoAdmin(alvo, "aprovar")}
                            className="rounded bg-green-800 px-3 py-2 text-white disabled:opacity-50">Aprovar autorização</button>
                        )}
                        {!item.tentativa && autorizacao && ["PENDENTE", "APROVADA"].includes(autorizacao.status) && (
                          <button type="button" disabled={ocupada}
                            onClick={() => void executarAcaoAutorizacaoEstornoAdmin(alvo, "revogar")}
                            className="rounded border border-red-300 px-3 py-2 text-red-700 disabled:opacity-50">Revogar autorização</button>
                        )}
                      </div>
                      {consultada && <div className="rounded border p-2">
                        <p>Autorização: {autorizacao?.status ?? "Não solicitada"}</p>
                        {autorizacao && <>
                          <p className="break-all">Solicitante: {autorizacao.solicitanteId}</p>
                          <p className="break-all">Aprovador: {autorizacao.aprovadorId ?? "Pendente"}</p>
                          <p>Expira: {autorizacao.expiraEm ? new Date(autorizacao.expiraEm).toLocaleString("pt-BR") : "—"}</p>
                        </>}
                      </div>}
                      {previa && <div className="rounded border p-2">
                        <p>Fluxo: {previa.tipoFluxoFinanceiro ?? "Não identificado"}</p>
                        <p>Pré-validação: {previa.preflightAprovado ? "Aprovada" : "Bloqueada"}</p>
                        {previa.motivoBloqueio && <p className="break-words text-amber-800">{mensagemFinanceiraAdmin(previa.motivoBloqueio)}</p>}
                        <p>Execução real habilitada no servidor: {previa.execucaoRealHabilitada ? "Sim" : "Não"}</p>
                        <p>Esta consulta não executa estorno.</p>
                      </div>}
                      {mensagensOperacaoEstorno[p] && <p role="status" className="text-green-800">{mensagensOperacaoEstorno[p]}</p>}
                      {errosOperacaoEstorno[p] && <p role="alert" className="break-words text-red-700">{mensagemFinanceiraAdmin(errosOperacaoEstorno[p])}</p>}
                        </div>
                      </details>
                    </article>
                  );
                })}
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <button type="button" disabled={individuaisLoading || individuaisPagina <= 1}
                    onClick={() => void carregarCancelamentosIndividuais(individuaisPagina - 1)}
                    className="rounded border px-3 py-1 disabled:opacity-50">Anterior</button>
                  <span>{individuaisTotal} solicitações • Página {individuaisPagina} / {Math.max(1, individuaisTotalPaginas)}</span>
                  <button type="button" disabled={individuaisLoading || individuaisPagina >= individuaisTotalPaginas}
                    onClick={() => void carregarCancelamentosIndividuais(individuaisPagina + 1)}
                    className="rounded border px-3 py-1 disabled:opacity-50">Próxima</button>
                </div>
              </section>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="text-xl font-bold text-green-900">
                    Pendências financeiras
                  </h3>
                  <p className="text-sm text-gray-600 mt-1">
                    Pagamentos de eventos e lives que precisam de análise
                    ou compensação financeira.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={pendenciasLoading}
                  onClick={() =>
                    void carregarPendenciasFinanceiras(
                      pendenciasPagina,
                      pendenciasStatus,
                      pendenciasPagamentoId
                    )
                  }
                  className="rounded bg-green-800 px-4 py-2 text-white disabled:opacity-50"
                >
                  Atualizar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-sm text-gray-500">
                    Pendências encontradas
                  </p>
                  <strong className="text-2xl">
                    {pendenciasTotal}
                  </strong>
                </div>

                <div className="bg-white rounded-lg border p-4">
                  <p className="text-sm text-gray-500">
                    Página atual
                  </p>
                  <strong className="text-2xl">
                    {pendenciasPagina} /{" "}
                    {Math.max(1, pendenciasTotalPaginas)}
                  </strong>
                </div>
              </div>

              <form className="bg-white border rounded-lg p-4 grid gap-2 sm:grid-cols-2" onSubmit={e => {
                e.preventDefault();
                setPendenciasPagina(1);
                setPendenciasPagamentoId(pendenciasBusca.trim());
              }}>
                <select aria-label="Status da pendência" value={pendenciasStatus}
                  onChange={e => { setPendenciasPagina(1); setPendenciasStatus(e.target.value); }}
                  className="min-w-0 rounded border px-3 py-2 text-sm">
                  <option value="">Todos os status</option>
                  {STATUS_PENDENCIAS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <select aria-label="Tipo da pendência" value={pendenciasTipo}
                  onChange={e => { setPendenciasPagina(1); setPendenciasTipo(e.target.value); }}
                  className="min-w-0 rounded border px-3 py-2 text-sm">
                  <option value="">Todos os tipos</option>
                  <option value="EVENTO">Evento</option>
                  <option value="AULA_AO_VIVO">Live</option>
                </select>
                <input aria-label="Buscar pendências" value={pendenciasBusca} maxLength={120}
                  onChange={e => setPendenciasBusca(e.target.value)}
                  placeholder="Nome, título ou ID" className="min-w-0 rounded border px-3 py-2 text-sm sm:col-span-2" />
                <button type="submit" className="rounded bg-green-800 px-3 py-2 text-white text-sm">Buscar</button>
                <button type="button" onClick={() => {
                  setPendenciasPagina(1); setPendenciasStatus(""); setPendenciasTipo("");
                  setPendenciasBusca(""); setPendenciasPagamentoId("");
                }} className="rounded border px-3 py-2 text-sm">Limpar filtros</button>
              </form>

              {pendenciasErro && (
                <div className="border border-red-200 bg-red-50 rounded-lg p-4 text-red-700">
                  {pendenciasErro}
                </div>
              )}

              {pendenciasLoading ? (
                <div className="p-6 text-center text-gray-500">
                  Carregando pendências...
                </div>
              ) : pendenciasFinanceiras.length === 0 ? (
                <div className="bg-white border rounded-lg p-6 text-center text-gray-500">
                  Nenhuma pendência encontrada.
                </div>
              ) : (
                <div className="space-y-3">
                  {pendenciasFinanceiras.map((item) => {
                    const idValido = idFinanceiroValido(item.pagamentoId);
                    const consultada = Object.prototype.hasOwnProperty.call(
                      autorizacoesEstornoAdmin, item.pagamentoId
                    );
                    const autorizacao = autorizacoesEstornoAdmin[item.pagamentoId];
                    const encerrada = item.resolvidoEm !== null ||
                      ["ESTORNO_CONFIRMADO", "RESOLVIDA_MANUALMENTE"].includes(item.status) ||
                      !["PENDENTE", "APROVADO"].includes(item.pagamento.status);
                    const ocupada = carregandoOperacaoEstornoId !== null;
                    const podeSolicitar = idValido && !encerrada && consultada &&
                      (!autorizacao || (!autorizacao.consumidoEm &&
                        (autorizacao.status === "REVOGADA" ||
                          (autorizacao.status === "APROVADA" && autorizacao.expiraEm !== null &&
                            new Date(autorizacao.expiraEm).getTime() <= Date.now()))));
                    const podeAprovar = idValido && !encerrada && consultada &&
                      autorizacao?.status === "PENDENTE" && !autorizacao.consumidoEm;
                    // Revogação continua disponível se houver uma autorização válida
                    // para revogar, inclusive em uma pendência já encerrada.
                    const podeRevogar = idValido && consultada && !!autorizacao &&
                      !autorizacao.consumidoEm && ["PENDENTE", "APROVADA"].includes(autorizacao.status);
                    return (
                    <article
                      key={item.id}
                      className="bg-white border rounded-lg p-4 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <p className="font-semibold text-gray-900">
                            {item.pagamento.usuario.nome}
                          </p>
                          <p className="text-sm text-gray-500">
                            {tipoFinanceiroAdmin(item.pagamento.plano)}
                            {(item.pagamento.plano.startsWith("AULA_AO_VIVO:") ? item.aulaAoVivoTitulo : item.eventoTitulo) && (
                              <> — {item.pagamento.plano.startsWith("AULA_AO_VIVO:") ? item.aulaAoVivoTitulo : item.eventoTitulo}</>
                            )}
                          </p>
                        </div>

                        <span className={`text-sm font-medium rounded px-3 py-1 self-start ${badgeFinanceiroAdmin(item.status)}`}>
                          {STATUS_PENDENCIAS.find(([v]) => v === item.status)?.[1] ?? item.status}
                        </span>
                      </div>

                      <p className="text-sm"><strong>{valorFinanceiroAdmin(item.valor, item.moeda)}</strong> · {item.pagamento.status}</p>
                      <p className="text-xs text-gray-600">{new Date(item.criadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
                      <details className="group border-t pt-2">
                        <summary className="cursor-pointer text-sm font-medium text-green-800"><span className="group-open:hidden">Ver mais informações</span><span className="hidden group-open:inline">Ver menos informações</span></summary>
                        <div className="mt-3 space-y-3">
                          <p className="break-all text-sm">Pendência: {item.id}</p>
                          {item.eventoId && <p className="break-all text-sm">Evento: {item.eventoId}</p>}
                          {item.aulaAoVivoId && <p className="break-all text-sm">Live: {item.aulaAoVivoId}</p>}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                        <div>
                          <p className="text-gray-500">
                            Valor da cobrança
                          </p>
                          <p className="font-semibold">
                            {new Intl.NumberFormat("pt-BR", {
                              style: "currency",
                              currency: item.moeda,
                            }).format(Number(item.valor))}
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500">
                            Status do pagamento local
                          </p>
                          <p className="font-medium">
                            {item.pagamento.status}
                          </p>
                        </div>

                        <div className="min-w-0">
                          <p className="text-gray-500">
                            ID do pagamento
                          </p>
                          <p className="break-all font-mono text-xs">
                            {item.pagamentoId}
                          </p>
                        </div>

                        <div className="min-w-0">
                          <p className="text-gray-500">
                            Referência Mercado Pago
                          </p>
                          <p className="break-all font-mono text-xs">
                            {item.providerRef}
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500">
                            Data da pendência
                          </p>
                          <p>
                            {new Date(item.criadoEm).toLocaleString(
                              "pt-BR",
                              { timeZone: "America/Sao_Paulo" }
                            )}
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500">
                            Motivo
                          </p>
                          <p className="break-words">
                            {item.motivo}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2 border-t pt-3">
                        <button
                          type="button"
                          disabled={verificandoMpId === item.pagamentoId}
                          onClick={() => {
                            void verificarPagamentoNoMp(
                              item.pagamentoId
                            );
                          }}
                          className="rounded-lg bg-green-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          {verificandoMpId === item.pagamentoId
                            ? "Consultando..."
                            : "Verificar no Mercado Pago"}
                        </button>

                        {resultadoConsultaMp[item.pagamentoId] && (
                          <div className="rounded-lg border bg-gray-50 p-3 text-sm space-y-1">
                            <p>
                              <strong>Status externo:</strong>{" "}
                              {resultadoConsultaMp[item.pagamentoId].status}
                            </p>

                            <p>
                              <strong>Detalhe:</strong>{" "}
                              {resultadoConsultaMp[item.pagamentoId].statusDetail ?? "—"}
                            </p>

                            <p>
                              <strong>Classificação:</strong>{" "}
                              {resultadoConsultaMp[item.pagamentoId].motivo}
                            </p>

                            <p>
                              <strong>Identidade e valor:</strong>{" "}
                              {resultadoConsultaMp[item.pagamentoId]
                                .identidadeFinanceiraConfirmada
                                ? "Sem divergências identificadas"
                                : "Requer verificação manual"}
                            </p>

                            <p className="font-semibold text-amber-800">
                              Este pagamento continua exigindo análise
                              financeira. Nenhum estorno foi executado.
                            </p>
                          </div>
                        )}

                        {erroConsultaMp[item.pagamentoId] && (
                          <p className="text-sm text-red-700">
                            {erroConsultaMp[item.pagamentoId]}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 border-t pt-4 space-y-3">
                        <div>
                          <h4 className="font-semibold text-gray-900">
                            Autorização administrativa de estorno
                          </h4>

                          <p className="mt-1 text-xs text-gray-500">
                            Solicitação, aprovação e revogação exigem
                            permissões financeiras específicas. Aprovar
                            não significa executar o reembolso.
                          </p>
                          {!idValido ? (
                            <p className="mt-2 text-xs text-amber-800">Identificador incompatível com as rotas administrativas. Registro disponível para revisão manual.</p>
                          ) : encerrada ? (
                            <p className="mt-2 text-xs text-amber-800">Pagamento ou pendência encerrados. Não solicite nem aprove outro estorno. As consultas continuam disponíveis.</p>
                          ) : !consultada ? (
                            <p className="mt-2 text-xs text-gray-600">Consulte a autorização antes de solicitar, aprovar ou revogar.</p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={ocupada || !idValido}
                            onClick={() =>
                              void carregarAutorizacaoEstornoAdmin(
                                item.pagamentoId
                              )
                            }
                            className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
                          >
                            Consultar autorização
                          </button>

                          <button
                            type="button"
                            disabled={ocupada || !idValido}
                            onClick={() =>
                              void carregarPreviaEstornoAdmin(
                                item.pagamentoId
                              )
                            }
                            className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
                          >
                            Consultar prévia
                          </button>

                          <button
                            type="button"
                            disabled={ocupada || !idValido}
                            onClick={() => {
                              void carregarStatusOperacionalEstornoAdmin(
                                item.pagamentoId
                              );
                            }}
                            className="rounded-lg border border-blue-300 px-3 py-2 text-sm text-blue-800 disabled:opacity-50"
                          >
                            Consultar estado financeiro
                          </button>

                          <button
                            type="button"
                            disabled={ocupada || !podeSolicitar}
                            onClick={() =>
                              void executarAcaoAutorizacaoEstornoAdmin(
                                item,
                                "solicitar"
                              )
                            }
                            className="rounded-lg bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-50"
                          >
                            Solicitar
                          </button>

                          <button
                            type="button"
                            disabled={ocupada || !podeAprovar}
                            onClick={() =>
                              void executarAcaoAutorizacaoEstornoAdmin(
                                item,
                                "aprovar"
                              )
                            }
                            className="rounded-lg bg-green-800 px-3 py-2 text-sm text-white disabled:opacity-50"
                          >
                            Aprovar
                          </button>

                          <button
                            type="button"
                            disabled={ocupada || !podeRevogar}
                            onClick={() =>
                              void executarAcaoAutorizacaoEstornoAdmin(
                                item,
                                "revogar"
                              )
                            }
                            className="rounded-lg border border-red-300 px-3 py-2 text-sm text-red-700 disabled:opacity-50"
                          >
                            Revogar
                          </button>
                        </div>

                        {carregandoOperacaoEstornoId === item.pagamentoId && (
                          <p className="text-xs text-gray-500">
                            Processando operação administrativa...
                          </p>
                        )}

                        {mensagensOperacaoEstorno[item.pagamentoId] && (
                          <p
                            role="status"
                            className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800"
                          >
                            {mensagensOperacaoEstorno[item.pagamentoId]}
                          </p>
                        )}

                        {errosOperacaoEstorno[item.pagamentoId] && (
                          <div
                            role="alert"
                            className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
                          >
                            {mensagemFinanceiraAdmin(errosOperacaoEstorno[item.pagamentoId])}

                            <p className="mt-1 text-xs">
                              Antes de repetir uma operação, consulte a
                              autorização para verificar se ela foi registrada.
                            </p>
                          </div>
                        )}

                        {Object.prototype.hasOwnProperty.call(
                          autorizacoesEstornoAdmin,
                          item.pagamentoId
                        ) && (
                          <div className="rounded-lg border bg-gray-50 p-3 text-sm space-y-1">
                            <p className="font-semibold">
                              Autorização registrada
                            </p>

                            {autorizacoesEstornoAdmin[item.pagamentoId] ? (
                              <>
                                <p>
                                  Status:{" "}
                                  <strong>
                                    {autorizacoesEstornoAdmin[
                                      item.pagamentoId
                                    ]!.status}
                                  </strong>
                                </p>

                                <p>
                                  Valor:{" "}
                                  {
                                    autorizacoesEstornoAdmin[
                                      item.pagamentoId
                                    ]!.moeda
                                  }{" "}
                                  {
                                    autorizacoesEstornoAdmin[
                                      item.pagamentoId
                                    ]!.valor
                                  }
                                </p>

                                <p>
                                  Solicitante:{" "}
                                  {
                                    autorizacoesEstornoAdmin[
                                      item.pagamentoId
                                    ]!.solicitanteId
                                  }
                                </p>

                                <p>
                                  Aprovador:{" "}
                                  {autorizacoesEstornoAdmin[
                                    item.pagamentoId
                                  ]!.aprovadorId ?? "Ainda não aprovado"}
                                </p>

                                <p>
                                  Expiração:{" "}
                                  {autorizacoesEstornoAdmin[
                                    item.pagamentoId
                                  ]!.expiraEm
                                    ? new Date(
                                        autorizacoesEstornoAdmin[
                                          item.pagamentoId
                                        ]!.expiraEm!
                                      ).toLocaleString("pt-BR", {
                                        timeZone: "America/Sao_Paulo",
                                      })
                                    : "—"}
                                </p>
                              </>
                            ) : (
                              <p>Nenhuma autorização encontrada.</p>
                            )}
                          </div>
                        )}

                        {statusOperacionalEstornoAdmin[item.pagamentoId] && (() => {
                          const estado =
                            statusOperacionalEstornoAdmin[item.pagamentoId];

                          const tentativaComPostConsumido =
                            estado.tentativas.some(
                              (tentativa) =>
                                tentativa.postAutorizacaoConsumidaEm !== null
                            );

                          const precisaRevisao =
                            estado.compensacao.status ===
                              "AGUARDANDO_CONFIRMACAO" ||
                            tentativaComPostConsumido &&
                              estado.compensacao.confirmadoEm === null;

                          return (
                            <div className="rounded-lg border p-3 text-sm space-y-2">
                              <h5 className="font-semibold">
                                Estado financeiro persistido
                              </h5>

                              <p>
                                Pagamento:{" "}
                                <strong>{estado.pagamento.status}</strong>
                              </p>

                              <p>
                                Compensação:{" "}
                                <strong>{estado.compensacao.status}</strong>
                              </p>

                              <p>
                                Tentativas registradas:{" "}
                                <strong>{estado.compensacao.tentativas}</strong>
                              </p>

                              <p>
                                Pendência:{" "}
                                <strong>
                                  {estado.pendencia?.status ?? "Não encontrada"}
                                </strong>
                              </p>

                              <p>
                                Confirmado em:{" "}
                                {estado.compensacao.confirmadoEm
                                  ? new Date(
                                      estado.compensacao.confirmadoEm
                                    ).toLocaleString("pt-BR", {
                                      timeZone: "America/Sao_Paulo",
                                    })
                                  : "Sem confirmação persistida"}
                              </p>

                              {estado.tentativas.map((tentativa) => (
                                <div
                                  key={tentativa.id}
                                  className="rounded-lg border p-2 space-y-1"
                                >
                                  <p>
                                    Tentativa #{tentativa.numero}:{" "}
                                    <strong>{tentativa.status}</strong>
                                  </p>

                                  <p>
                                    Ambiente: {tentativa.ambiente}
                                  </p>

                                  <p>
                                    POST autorizado e consumido:{" "}
                                    {tentativa.postAutorizacaoConsumidaEm
                                      ? "Sim"
                                      : "Não"}
                                  </p>

                                  <p>
                                    Referência externa do estorno:{" "}
                                    {tentativa.estornoProviderRef ?? "Não registrada"}
                                  </p>
                                </div>
                              ))}

                              {precisaRevisao && (
                                <p
                                  role="alert"
                                  className="font-semibold text-amber-800"
                                >
                                  Resultado financeiro pendente de confirmação.
                                  Consultar a conciliação autorizada. Não repetir
                                  o envio do estorno.
                                </p>
                              )}

                              <p className="font-medium text-gray-700">
                                Nova execução automática: não permitida por
                                esta consulta.
                              </p>
                            </div>
                          );
                        })()}

                        {previasEstornoAdmin[item.pagamentoId] && (
                          <div className="rounded-lg border bg-gray-50 p-3 text-sm space-y-1">
                            <p className="font-semibold">
                              Prévia operacional
                            </p>

                            <p>
                              Status da compensação:{" "}
                              {previasEstornoAdmin[
                                item.pagamentoId
                              ].compensacao?.status ?? "Não encontrada"}
                            </p>

                            <p>
                              Tentativas:{" "}
                              {previasEstornoAdmin[
                                item.pagamentoId
                              ].compensacao?.tentativas ?? 0}
                            </p>

                            <p>
                              Pré-validação:{" "}
                              <strong>
                                {previasEstornoAdmin[
                                  item.pagamentoId
                                ].preflightAprovado
                                  ? "Aprovada"
                                  : "Bloqueada"}
                              </strong>
                            </p>

                            {previasEstornoAdmin[
                              item.pagamentoId
                            ].motivoBloqueio && (
                              <p className="text-amber-800">
                                Motivo:{" "}
                                {mensagemFinanceiraAdmin(previasEstornoAdmin[
                                  item.pagamentoId
                                ].motivoBloqueio ?? "")}
                              </p>
                            )}

                            <p className="font-medium text-amber-800">
                              Prévia somente leitura. Nenhum estorno foi executado.
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="border-t pt-3 text-xs text-gray-500">
                        Consulta somente leitura. Nenhum estorno
                        será executado por esta tela.
                      </div>
                        </div>
                      </details>
                    </article>
                    );
                  })}
                </div>
              )}

              <div className="flex justify-end items-center gap-3">
                <button
                  type="button"
                  disabled={
                    pendenciasLoading || pendenciasPagina <= 1
                  }
                  onClick={() =>
                    setPendenciasPagina((p) =>
                      Math.max(1, p - 1)
                    )
                  }
                  className="border rounded px-3 py-2 disabled:opacity-50"
                >
                  Anterior
                </button>

                <span className="text-sm">
                  Página {pendenciasPagina}
                </span>

                <button
                  type="button"
                  disabled={
                    pendenciasLoading ||
                    pendenciasPagina >= pendenciasTotalPaginas
                  }
                  onClick={() =>
                    setPendenciasPagina((p) => p + 1)
                  }
                  className="border rounded px-3 py-2 disabled:opacity-50"
                >
                  Próxima
                </button>
              </div>
            </section>
          )}

        {aba === "assinaturas" && (
          <div>
            <h3 className="text-xl font-bold mb-3">Gerenciar Assinaturas</h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:gap-4 mb-4">
              <Card title="Total de Assinaturas" icon="🧾" value={Number(assOverview?.total || 0)} />
              <Card title="Ativas" icon="✅" value={Number(assOverview?.ativos || 0)} />
              <Card title="Canceladas" icon="🛑" value={Number(assOverview?.cancelados || 0)} />
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:items-center mb-4">
              <input
                value={assQ}
                onChange={(e) => setAssQ(e.target.value)}
                placeholder="Buscar por nome, @usuario ou e-mail…"
                className="border rounded px-3 py-2 w-full sm:w-64"
              />
              <select value={assPlano} onChange={(e) => setAssPlano(e.target.value)} className="border rounded px-3 py-2 w-full sm:w-auto">
                <option value="">Todos os planos</option>
                <option value="FREE">FREE</option>
                <option value="PRO">PRO</option>
                <option value="LEARNING">LEARNING</option>
              </select>
              <select
                value={assTipo}
                onChange={(e) => setAssTipo(e.target.value)}
                className="border rounded px-3 py-2 w-full sm:w-auto"
              >
                <option value="">Todos os tipos</option>
                <option value="Atleta">Atleta</option>
                <option value="Professor">Professor</option>
                <option value="Responsavel">Responsável</option>
                <option value="Creator">Creator</option>
                <option value="Olheiro">Olheiro</option>
                <option value="Learning">Learning</option>
                <option value="Clube">Clube</option>
                <option value="Escolinha">Escola/Escolinha</option>
                <option value="Marca">Marca</option>
                <option value="Federacao">Federação</option>
                <option value="Admin">Administrador</option>
              </select>
              <select value={assAtivo} onChange={(e) => setAssAtivo(e.target.value)} className="border rounded px-3 py-2 w-full sm:w-auto">
                <option value="">Status (todos)</option>
                <option value="true">Ativas</option>
                <option value="false">Inativas</option>
              </select>

              <select
                value={assOrdenacao}
                onChange={(e) =>
                  setAssOrdenacao(
                    e.target.value as OrdenacaoAssinaturasAdmin
                  )
                }
                className="border rounded px-3 py-2 w-full sm:w-auto bg-white"
              >
                <option value="nome_asc">
                  Nome: A → Z
                </option>

                <option value="nome_desc">
                  Nome: Z → A
                </option>

                <option value="inicio_desc">
                  Mais recentes
                </option>

                <option value="inicio_asc">
                  Mais antigas
                </option>
              </select>

              <button className="w-full sm:w-auto px-3 py-2 rounded bg-gray-200" onClick={() => carregarAssinantes(1)}>
                Atualizar
              </button>
              <div className="w-full sm:w-auto sm:ml-auto text-sm text-gray-600">
                {assLoading ? "Carregando…" : `${assTotal} resultados`}
              </div>
            </div>

            {assErro && <div className="mb-3 text-sm text-red-600">{assErro}</div>}


            <div className="md:hidden space-y-3">
              {assinantesOrdenados.map((a) => {
                const u = a.usuario;
                const nome = u.nome ?? u.nomeDeUsuario ?? "(sem nome)";
                const foto = avatarSrc(u.foto);

                return (
                  <div
                    key={a.id}
                    className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm"
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => irParaPerfilUsuario(u.id)}
                        className="shrink-0 w-11 h-11 rounded-full border bg-white overflow-hidden inline-flex items-center justify-center"
                        title="Abrir perfil do usuário"
                      >
                        <img
                          src={foto}
                          onError={onAvatarError}
                          alt={nome}
                          className="w-full h-full rounded-full object-contain p-[2px]"
                        />
                      </button>

                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => irParaPerfilUsuario(u.id)}
                          className="block max-w-full truncate text-left font-bold text-green-900"
                          title={nome}
                        >
                          {nome}
                        </button>

                        <div className="mt-0.5 truncate text-xs text-gray-600">
                          {u.email ?? "Sem e-mail"}
                        </div>

                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <span className="rounded-full bg-green-50 px-2 py-1 text-[11px] font-semibold text-green-800">
                            {a.plano}
                          </span>

                          <span
                            className={`rounded-full px-2 py-1 text-[11px] font-semibold ${
                              a.ativo
                                ? "bg-green-100 text-green-700"
                                : "bg-gray-100 text-gray-600"
                            }`}
                          >
                            {a.ativo ? "Ativa" : "Inativa"}
                          </span>

                          {(
                            a.contextoTipo ||
                            u.tipo
                          ) && (
                            <span className="rounded-full bg-gray-100 px-2 py-1 text-[11px] text-gray-700">
                              {a.contextoTipo ||
                                u.tipo}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-gray-600">
                      <div className="rounded-xl bg-gray-50 px-3 py-2">
                        <span className="font-semibold text-gray-700">Início: </span>
                        {fmtDate(a.startsAt)}
                      </div>

                      <div className="rounded-xl bg-gray-50 px-3 py-2">
                        <span className="font-semibold text-gray-700">Cancelada em: </span>
                        {fmtDate(a.canceledAt)}
                      </div>

                      {a.renovaEm && (
                        <div className="rounded-xl bg-blue-50 px-3 py-2 text-blue-700">
                          <span className="font-semibold">Renova em: </span>
                          {fmtDate(a.renovaEm)}
                        </div>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        className="rounded-xl bg-green-700 px-3 py-2 text-xs font-semibold text-white"
                        onClick={() =>
                          abrirDetalhes(
                            u.id,
                            a.contextoKey
                          )
                        }
                      >
                        Ver conta
                      </button>

                      <button
                        className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700"
                        onClick={async () => {
                          await escolherEAlterarPlanoAssinatura(
                            u.id,
                            a.contextoTipo ??
                              u.tipo,
                            a.contextoKey,
                            a.plano
                          );
                          await carregarAssinantes(assPage);
                          await carregarAssOverview();
                        }}
                      >
                        Trocar plano
                      </button>

                      {a.ativo && (
                        <button
                          className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
                          onClick={async () => {
                            await cancelarAssinatura(u.id, a.contextoKey);
                            await carregarAssinantes(assPage);
                            await carregarAssOverview();
                          }}
                        >
                          Cancelar
                        </button>
                      )}

                      {!a.ativo && (
                        <button
                          type="button"
                          onClick={() => excluirAssinatura(a)}
                          disabled={assDeleteBusyId === a.id}
                          className="
                            inline-flex items-center justify-center
                            rounded-xl border border-red-200
                            bg-red-50 px-3 py-2
                            text-xs font-semibold text-red-700
                            disabled:opacity-50
                          "
                          title="Excluir assinatura"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {!assLoading && assinantes.length === 0 && (
                <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
                  Nenhuma assinatura encontrada.
                </div>
              )}
            </div>

            <div className="hidden md:block bg-white rounded shadow overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-3 py-2 text-left">Usuário</th>
                    <th className="px-3 py-2 text-left">Plano</th>
                    <th className="px-3 py-2 text-left">Início</th>
                    <th className="px-3 py-2 text-left">Cancelada em</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {assinantesOrdenados.map((a) => {
                    const u = a.usuario;
                    const nome = u.nome ?? u.nomeDeUsuario ?? "(sem nome)";
                    const foto = avatarSrc(u.foto);
                    return (
                      <tr key={a.id} className="border-t">
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2 min-w-[190px]">
                            <button
                                type="button"
                                onClick={() => irParaPerfilUsuario(a.usuario.id)}
                                className="shrink-0 w-9 h-9 rounded-full border bg-white overflow-hidden
                                          inline-flex items-center justify-center
                                          focus:outline-none focus:ring-2 focus:ring-green-700"
                                title="Abrir perfil do usuário"
                              >
                                <img
                                  src={avatarSrc(a.usuario.foto)}
                                  onError={onAvatarError}
                                  className="w-full h-full rounded-full object-contain p-[2px]"
                                  alt={a.usuario.nome ?? "Usuário"}
                                />
                              </button>
                            <div className="min-w-0">
                              <div className="font-medium leading-tight whitespace-normal break-words">
                                {nome}
                              </div>
                              <div className="text-xs text-gray-600 whitespace-nowrap">
                                {u.email ?? "—"}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2">{a.plano}</td>
                        <td className="px-3 py-2">{fmtDate(a.startsAt)}</td>
                        <td className="px-3 py-2">{fmtDate(a.canceledAt)}</td>
                        <td className="px-3 py-2">
                          {a.ativo ? (
                            <span className="text-xs px-2 py-1 bg-green-100 text-green-700 rounded">Ativa</span>
                          ) : (
                            <span className="text-xs px-2 py-1 bg-gray-100 text-gray-600 rounded">Inativa</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="flex items-center gap-3 justify-end">
                            <button
                              className="text-green-700 hover:underline"
                              onClick={() =>
                                abrirDetalhes(
                                  u.id,
                                  a.contextoKey
                                )
                              }
                            >
                              Ver conta
                            </button>

                            <button
                              className="text-blue-600"
                              onClick={async () => {
                                await escolherEAlterarPlanoAssinatura(
                                  u.id,
                                  a.contextoTipo ??
                                    u.tipo,
                                  a.contextoKey,
                                  a.plano
                                );
                                await carregarAssinantes(assPage);
                                await carregarAssOverview();
                              }}
                            >
                              Trocar plano
                            </button>

                            {a.ativo && (
                              <button
                                className="text-red-600"
                                onClick={async () => {
                                  await cancelarAssinatura(u.id, a.contextoKey);
                                  await carregarAssinantes(assPage);
                                  await carregarAssOverview();
                                }}
                              >
                                Cancelar
                              </button>
                            )}

                            {!a.ativo && (
                              <button
                                type="button"
                                onClick={() => excluirAssinatura(a)}
                                disabled={assDeleteBusyId === a.id}
                                className="inline-flex items-center justify-center text-red-600 hover:text-red-800 disabled:opacity-50"
                                title="Excluir assinatura"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {!assLoading && assinantes.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-gray-500">
                        Nenhuma assinatura encontrada.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between mt-3">
              <button
                disabled={assPage <= 1}
                onClick={() => carregarAssinantes(assPage - 1)}
                className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
              >
                Anterior
              </button>
              <div className="text-sm text-gray-600">Página {assPage}</div>
              <button
                disabled={assPage * assPageSize >= assTotal || assinantes.length < assPageSize}
                onClick={() => carregarAssinantes(assPage + 1)}
                className="px-3 py-1 rounded bg-gray-200 disabled:opacity-50"
              >
                Próxima
              </button>
            </div>

            {assOverview && (
              <div className="mt-6 bg-white rounded shadow p-4">
                <div className="font-semibold mb-2">Distribuição por plano (ativos)</div>
                <div className="flex flex-wrap gap-3 text-sm">
                  {Object.entries(assOverview.porPlano).map(([plan, v]) => (
                    <div key={plan} className="px-3 py-2 bg-gray-50 rounded border">
                      <div className="font-medium">{plan}</div>
                      <div>Total: {v.total}</div>
                      <div>Ativos: {v.ativos}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {aba === "feedback" && (
          <div>
            <h3 className="text-xl font-bold mb-3">Feedback dos usuários</h3>

            <div className="flex flex-wrap gap-3 items-end mb-4">
              <div>
                <div className="text-sm text-gray-700">Tipo</div>
                <select
                  value={fbTipo}
                  onChange={(e) => setFbTipo(e.target.value)}
                  className="border rounded px-3 py-2"
                >
                  <option value="">Todos</option>
                  <option value="sugestao">Sugestão</option>
                  <option value="bug">Erro / Bug</option>
                  <option value="outro">Outro</option>
                </select>
              </div>

              <div>
                <div className="text-sm text-gray-700">A partir de</div>
                <input
                  type="date"
                  value={fbFrom}
                  onChange={(e) => setFbFrom(e.target.value)}
                  className="border rounded px-3 py-2"
                />
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={fbOnlyUnread}
                  onChange={(e) => setFbOnlyUnread(e.target.checked)}
                />
                Mostrar apenas não lidos
              </label>

              <button
                onClick={() => carregarFeedback()}
                className="px-3 py-2 rounded bg-gray-200 text-sm"
              >
                Recarregar
              </button>

              <div className="ml-auto text-sm text-gray-600">
                {fbLoading ? "Carregando…" : `${fbItems.length} registros`}
              </div>
            </div>

            {fbError && (
              <div className="mb-3 text-sm text-red-600">{fbError}</div>
            )}

            <div className="bg-white rounded shadow overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-3 py-2 text-left">Tipo</th>
                    <th className="px-3 py-2 text-left">Mensagem</th>
                    <th className="px-3 py-2 text-left">Usuário</th>
                    <th className="px-3 py-2 text-left">Data</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {fbItems.map((f) => {
                    const u = f.usuario;
                    const nome =
                      u?.nome ||
                      u?.nomeDeUsuario ||
                      "(sem nome)";
                    const tipoBadge =
                      f.tipo === "bug"
                        ? "bg-red-100 text-red-700 border-red-200"
                        : f.tipo === "sugestao"
                        ? "bg-green-100 text-green-700 border-green-200"
                        : "bg-gray-100 text-gray-700 border-gray-200";

                    return (
                      <tr key={f.id} className="border-t align-top">
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex px-2 py-1 rounded-full border text-xs font-medium capitalize ${tipoBadge}`}
                          >
                            {f.tipo || "outro"}
                          </span>
                        </td>
                        <td className="px-3 py-2 max-w-xl">
                          <div className="whitespace-pre-wrap">
                            {f.mensagem}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          {u ? (
                            <>
                              <button
                                type="button"
                                onClick={() => irParaPerfilUsuario(u.id)}
                                className="font-medium hover:underline text-left"
                                title="Abrir perfil do usuário"
                              >
                                {nome}
                              </button>
                              <div className="text-xs text-gray-600">
                                {u.email ?? "—"}{" "}
                                {u.tipo ? `(${u.tipo})` : ""}
                              </div>
                            </>
                          ) : (
                            <span className="text-gray-500 text-xs">
                              usuário não encontrado
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {formatDate(f.createdAt)}
                        </td>
                        <td className="px-3 py-2">
                          {f.lidoEm ? (
                            <span className="text-xs px-2 py-1 rounded bg-gray-100 text-gray-700">
                              Lido
                            </span>
                          ) : (
                            <span className="text-xs px-2 py-1 rounded bg-blue-100 text-blue-700">
                              Novo
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {!f.lidoEm && (
                            <button
                              onClick={() => marcarFeedbackComoLido(f.id)}
                              className="text-xs px-3 py-1 rounded bg-green-700 text-white hover:bg-green-800"
                            >
                              Marcar como lido
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {!fbLoading && fbItems.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-3 py-8 text-center text-gray-500"
                      >
                        Nenhum feedback encontrado com os filtros atuais.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {aba === "correcoes-nascimento" && (
          <CorrecoesNascimentoAdmin />
        )}

        {aba === "analises" && (
          <div className="space-y-6">
            <h3 className="text-xl font-bold">Análises</h3>
            <AnalyticsPane />
          </div>
        )}

        {aba === "diagnostico" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-green-100 bg-white p-5 shadow-sm">
              <h3 className="text-xl font-bold text-green-900">
                Diagnóstico FootEra
              </h3>
              <p className="text-sm text-gray-600 mt-1">
                Verifica rapidamente as principais rotas do backend, admin,
                notificações e configurações.
              </p>

              {diagUltimaExecucao && (
                <p className="text-xs text-gray-500 mt-2">
                  Última execução: {diagUltimaExecucao}
                </p>
              )}

              <button
                type="button"
                onClick={rodarDiagnostico}
                disabled={diagLoading}
                className="mt-4 w-full rounded-xl bg-green-700 px-4 py-3 text-white font-semibold disabled:opacity-60"
              >
                {diagLoading ? "Rodando diagnóstico..." : "Rodar diagnóstico novamente"}
              </button>
            </div>

            <div className="rounded-xl border border-yellow-200 bg-yellow-50 p-5 shadow-sm">
              <h4 className="font-bold text-yellow-900">
                Teste de notificações push
              </h4>
              <p className="text-sm text-yellow-800 mt-1">
                Envia uma notificação de teste para o admin logado. Use para
                confirmar VAPID, rota de push, dispositivo cadastrado e service worker.
              </p>

              {diagPushResultado && (
                <p
                  className={`mt-3 text-sm font-semibold ${
                    diagPushResultado.type === "success"
                      ? "text-green-700"
                      : "text-red-700"
                  }`}
                >
                  {diagPushResultado.msg}
                </p>
              )}

              <button
                type="button"
                onClick={testarPushDiagnostico}
                disabled={diagPushLoading}
                className="mt-4 w-full rounded-xl bg-yellow-700 px-4 py-3 text-white font-semibold disabled:opacity-60"
              >
                {diagPushLoading ? "Enviando..." : "Enviar push de teste"}
              </button>
            </div>

            <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b font-semibold text-green-900">
                Checks principais
              </div>

              {diagItems.length === 0 ? (
                <div className="p-4 text-sm text-gray-500">
                  Clique em “Rodar diagnóstico novamente” para iniciar.
                </div>
              ) : (
                <div className="divide-y">
                  {diagItems.map((item) => (
                    <div key={item.nome} className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-gray-900">
                            {item.status === "ok"
                              ? "🟢"
                              : item.status === "erro"
                              ? "🔴"
                              : "🟡"}{" "}
                            {item.nome}
                          </div>
                          <div className="text-xs text-gray-500 break-all mt-1">
                            {item.url}
                          </div>
                          {item.detalhes && (
                            <div className="text-xs text-gray-600 mt-2">
                              {item.detalhes}
                            </div>
                          )}
                        </div>

                        <div className="text-right text-xs">
                          {item.httpStatus && (
                            <div className="rounded-full bg-gray-100 px-2 py-1">
                              HTTP {item.httpStatus}
                            </div>
                          )}
                          {typeof item.tempoMs === "number" && (
                            <div className="mt-1 text-gray-500">
                              {item.tempoMs}ms
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {aba === "configuracoes" && configuracoes && (
          <div className="bg-white p-6 rounded shadow">
            <h3 className="text-xl font-bold mb-4">Configurações do Sistema</h3>

            <div className="mb-6">
              <h4 className="font-semibold text-green-800 mb-2">🔍 Funcionalidades</h4>
              {[
                { key: "registrationEnabled", label: "registration_enabled", desc: "Habilita o registro de novos usuários na plataforma" },
                { key: "allowAthleteChallenges", label: "allow_athete_challenges", desc: "Permite que atletas participem de desafios" },
                { key: "allowProfileEditing", label: "allow_profile_editing", desc: "Permite edição de perfis pelos usuários" },
              ].map((item) => (
                <div key={item.key} className="flex items-center justify-between border-b py-2">
                  <div>
                    <p className="font-medium">{item.label} </p>
                    <p className="text-sm text-gray-600">{item.desc}</p>
                  </div>

                <ToggleSwitch
                  checked={!!configuracoes?.[item.key]}
                  disabled={false}
                  onChange={async (next) => {
                    setConfiguracoes((prev: any) => ({ ...(prev || {}), [item.key]: next }));

                    try {
                      const res = await fetch(`${API.BASE_URL}/api/configuracoes`, {
                        method: "PATCH",
                        headers: authHeaders({ "Content-Type": "application/json" }),
                        body: JSON.stringify({ [item.key]: next }),
                      });

                      if (!res.ok) {
                        const txt = await res.text().catch(() => "");
                        setConfiguracoes((prev: any) => ({ ...(prev || {}), [item.key]: !next }));
                        notify.error(txt || "Erro ao salvar configuração.");
                        return;
                      }

                      const txt = await res.text().catch(() => "");
                      if (txt) setConfiguracoes(JSON.parse(txt));
                    } catch (err: any) {
                      setConfiguracoes((prev: any) => ({ ...(prev || {}), [item.key]: !next }));
                      notify.error(err?.message || "Falha de rede ao salvar configuração.");
                    }
                  }}
                />

                </div>
              ))}
            </div>

            <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h4 className="font-semibold text-amber-950">
                    🔧 Modo de manutenção
                  </h4>

                  <p className="mt-1 text-sm text-amber-900/80">
                    Ative imediatamente ou programe quando o FootEra ficará
                    indisponível para os usuários.
                  </p>
                </div>

                <span
                  className={`w-fit shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
                    configuracoes.maintenanceMode
                      ? "bg-red-100 text-red-700"
                      : configuracoes.maintenanceScheduledAt
                        ? "bg-yellow-100 text-yellow-800"
                        : "bg-green-100 text-green-700"
                  }`}
                >
                  {configuracoes.maintenanceMode
                    ? "Em manutenção"
                    : configuracoes.maintenanceScheduledAt
                      ? "Agendada"
                      : "Funcionando"}
                </span>
              </div>

              <div className="mt-4 flex items-center justify-between gap-4 rounded-lg border border-amber-200 bg-white p-3">
                <div>
                  <p className="font-semibold text-gray-900">
                    Ativar manutenção agora
                  </p>

                  <p className="text-xs text-gray-600">
                    Desloga os usuários e bloqueia novos acessos imediatamente.
                  </p>
                </div>

                <ToggleSwitch
                  checked={!!configuracoes.maintenanceMode}
                  disabled={maintenanceBusy}
                  onChange={(next) => {
                    void salvarManutencao(
                      {
                        maintenanceMode: next,
                      },
                      next
                        ? "Modo de manutenção ativado."
                        : "Modo de manutenção desativado."
                    );
                  }}
                />
              </div>

              {configuracoes.maintenanceScheduledAt &&
                maintenanceRemainingMs !== null && (
                  <div className="mt-4 rounded-lg border border-yellow-300 bg-yellow-100 p-3 text-yellow-900">
                    <p className="font-semibold">
                      Manutenção programada
                    </p>

                    <p className="mt-1 text-sm">
                      Início em{" "}
                      <strong>
                        {new Date(
                          configuracoes.maintenanceScheduledAt
                        ).toLocaleString("pt-BR", {
                          timeZone: "America/Sao_Paulo",
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </strong>
                    </p>

                    <p className="mt-1 text-sm">
                      Tempo restante:{" "}
                      <strong>
                        {formatarTempoManutencao(
                          maintenanceRemainingMs
                        )}
                      </strong>
                    </p>

                    <button
                      type="button"
                      disabled={maintenanceBusy}
                      onClick={() => {
                        void salvarManutencao(
                          {
                            maintenanceScheduledAt: null,
                          },
                          "Agendamento de manutenção cancelado."
                        );
                      }}
                      className="mt-3 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-semibold text-red-600 disabled:opacity-50"
                    >
                      Cancelar agendamento
                    </button>
                  </div>
                )}

              <div className="mt-4">
                <p className="mb-2 text-sm font-semibold text-gray-800">
                  Agendamento rápido
                </p>

                <div className="flex flex-wrap gap-2">
                  {[30, 60, 120].map((minutos) => (
                    <button
                      key={minutos}
                      type="button"
                      disabled={
                        maintenanceBusy ||
                        configuracoes.maintenanceMode
                      }
                      onClick={() => {
                        void agendarManutencaoEm(minutos);
                      }}
                      className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {minutos === 30
                        ? "30 minutos"
                        : minutos === 60
                          ? "1 hora"
                          : "2 horas"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4">
                <label
                  htmlFor="maintenance-custom-at"
                  className="mb-2 block text-sm font-semibold text-gray-800"
                >
                  Data e horário personalizados
                </label>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="maintenance-custom-at"
                    type="datetime-local"
                    min={minimoDateTimeLocal()}
                    value={maintenanceCustomAt}
                    disabled={
                      maintenanceBusy ||
                      configuracoes.maintenanceMode
                    }
                    onChange={(event) => {
                      setMaintenanceCustomAt(event.target.value);
                    }}
                    className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 sm:w-auto"
                  />

                  <button
                    type="button"
                    disabled={
                      maintenanceBusy ||
                      configuracoes.maintenanceMode ||
                      !maintenanceCustomAt
                    }
                    onClick={() => {
                      void agendarManutencaoPersonalizada();
                    }}
                    className="rounded-lg bg-green-700 px-4 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {maintenanceBusy ? "Salvando..." : "Agendar"}
                  </button>
                </div>

                {configuracoes.maintenanceMode && (
                  <p className="mt-2 text-xs font-medium text-red-600">
                    Desative a manutenção atual antes de criar um novo
                    agendamento.
                  </p>
                )}
              </div>
            </div>

            <div className="mb-6">
              <h4 className="font-semibold text-green-800 mb-2">⚙️ Outras Configurações</h4>
              <label className="font-semibold flex items-center justify-between py-2">max_daily_posts </label>
              <p className="text-sm -mt-2">Número máximo de postagens diárias por usuário</p>
              <input
                type="number"
                className="border px-2 py-1 rounded w-24"
                value={configuracoes.maxDailyPosts}
                onChange={async (e) => {
                  const novoValor = parseInt(e.target.value);
                  setConfiguracoes({ ...configuracoes, maxDailyPosts: novoValor });

                  await fetch(`${API.BASE_URL}/api/configuracoes`, {
                    method: "PATCH",
                    headers: authHeaders({ "Content-Type": "application/json" }),
                    body: JSON.stringify({ maxDailyPosts: novoValor }),
                  });
                }}
              />
            </div>

                        <div className="mb-6 rounded-xl border border-green-100 bg-green-50 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="font-semibold text-green-900">
                    🔔 Notificações do admin
                  </h4>
                  <p className="text-sm text-green-900/80 mt-1">
                    Ative as notificações neste navegador para conseguir testar
                    push usando a aba Diagnóstico.
                  </p>
                </div>

                <span
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
                    adminPushAtivo
                      ? "bg-green-100 text-green-700"
                      : "bg-red-100 text-red-700"
                  }`}
                >
                  {adminPushAtivo ? "Ativas" : "Desativadas"}
                </span>
              </div>

              <div className="mt-3 text-xs text-gray-700">
                Permissão do navegador:{" "}
                <span className="font-semibold">
                  {adminPushPermissao || "verificando"}
                </span>
                {" · "}
                Status no dispositivo:{" "}
                <span className="font-semibold">
                  {adminPushAtivo ? "ativo" : "inativo"}
                </span>
              </div>

              {adminPushPermissao === "unsupported" && (
                <p className="mt-3 text-sm text-red-600 font-medium">
                  Este navegador não suporta notificações push.
                </p>
              )}

              {adminPushPermissao === "denied" && (
                <p className="mt-3 text-sm text-red-600 font-medium">
                  A permissão foi bloqueada no navegador. Clique no cadeado ao
                  lado da URL, vá em permissões do site e libere notificações.
                </p>
              )}

              {adminPushPermissao === "default" && (
                <p className="mt-3 text-sm text-yellow-700 font-medium">
                  O navegador ainda não perguntou a permissão. Clique em Ativar notificações.
                </p>
              )}

              {adminPushPermissao === "granted" && !adminPushAtivo && (
                <p className="mt-3 text-sm text-yellow-700 font-medium">
                  Permissão concedida, mas este navegador ainda não está cadastrado no backend.
                </p>
              )}

              {adminPushPermissao === "granted" && adminPushAtivo && (
                <p className="mt-3 text-sm text-green-700 font-medium">
                  Este navegador está cadastrado para receber push.
                </p>
              )}

              {adminPushResultado && (
                <p
                  className={`mt-3 text-sm font-semibold ${
                    adminPushResultado.type === "success"
                      ? "text-green-700"
                      : adminPushResultado.type === "info"
                      ? "text-blue-700"
                      : "text-red-700"
                  }`}
                >
                  {adminPushResultado.msg}
                </p>
              )}

              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={ativarNotificacoesAdmin}
                  disabled={
                    adminPushBusy ||
                    adminPushPermissao === "unsupported" ||
                    adminPushPermissao === "denied"
                  }
                  className="rounded-xl bg-green-700 px-4 py-2 text-white font-semibold disabled:opacity-50"
                >
                  {adminPushBusy ? "Processando..." : "Ativar notificações"}
                </button>

                <button
                  type="button"
                  onClick={desativarNotificacoesAdmin}
                  disabled={adminPushBusy || adminPushPermissao === "unsupported"}
                  className="rounded-xl border border-red-200 bg-white px-4 py-2 text-red-600 font-semibold disabled:opacity-50"
                >
                  Desativar notificações
                </button>
              </div>
            </div>

            <div className="mt-4">
              <h4 className="font-semibold text-green-800 mb-2">🔧 Ações Administrativas</h4>
              <div className="flex gap-4">
                <button className="bg-gray-200 px-4 py-2 rounded" onClick={() => notify.success("Cache atualizado!")}>
                  Atualizar Cache
                </button>
                <button className="bg-gray-200 px-4 py-2 rounded" onClick={() => notify.error("Verificação de integridade feita!")}>
                  Verificar Integridade
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {player && (
        <div className="fixed inset-0 z-[9999] grid place-items-center">
          <div className="absolute inset-0 bg-black/60" onClick={() => setPlayer(null)} />
          <div className="relative z-10">
            {player.kind === "video" && (
              <video src={player.src} controls autoPlay className="block max-w-[92vw] max-h-[90vh] rounded-lg shadow-xl" />
            )}
            {player.kind === "image" && (
              <img src={player.src} alt="Prévia" className="block max-w-[85vw] max-h-[85vh] w-auto h-auto object-contain rounded-lg shadow-xl" />
            )}
            {player.kind === "iframe" && (
              <div className="rounded-lg shadow-xl overflow-hidden">
                <iframe
                  src={player.src}
                  className="block w-[min(92vw,calc(90vh*16/9))] h-[min(90vh,calc(92vw*9/16))]"
                  allow="autoplay; encrypted-media; picture-in-picture"
                  referrerPolicy="no-referrer"
                  allowFullScreen
                />
              </div>
            )}
            <button onClick={() => setPlayer(null)} className="absolute -top-3 -right-3 bg-white text-gray-700 rounded-full shadow p-2">
              ✕
            </button>
          </div>
        </div>
      )}

      {metDetailOpen && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMetDetailOpen(false)} />
          <div className="relative bg-white w-full max-w-3xl rounded shadow-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-lg font-semibold">Detalhes da Metodologia</h4>
              <button
                onClick={() => {
                  setMetDetailOpen(false);
                  setExpandedTreinoItemId(null);
                }}
                className="text-gray-600"
              >
                ✕
              </button>
            </div>

            {metDetailLoading && <div className="text-sm text-gray-600">Carregando…</div>}
            {!!metDetailErr && <div className="text-sm text-red-600">{metDetailErr}</div>}

            {!metDetailLoading && metDetail && (
              <div className="space-y-4">
                <div className="flex items-start gap-4">
                  <div className="w-28 h-28 rounded bg-gray-100 overflow-hidden border flex items-center justify-center">
                    {toAbsoluteUrl(metDetail.capaUrl) ? (
                      <img
                        src={toAbsoluteUrl(metDetail.capaUrl)!}
                        className="w-full h-full object-cover"
                        onError={(e) => ((e.currentTarget.style.display = "none"), void 0)}
                      />
                    ) : (
                      <span className="text-gray-400 text-xs">sem capa</span>
                    )}
                  </div>

                  <div className="flex-1">
                    <div className="font-semibold text-gray-900 text-lg">{metDetail.titulo}</div>
                    <div className="text-sm text-gray-600 mt-1 whitespace-pre-wrap">
                      {metDetail.descricao || "—"}
                    </div>

                    <div className="text-xs text-gray-500 mt-2 flex flex-wrap gap-2">
                      <span className="px-2 py-1 rounded bg-gray-50 border">
                        Nível: <strong>{metDetail.nivel ?? "—"}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-gray-50 border">
                        Itens: <strong>{Number(metDetail._count?.itens || metDetail.itens?.length || 0)}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-gray-50 border">
                        Assinantes: <strong>{Number(metDetail._count?.assinantes || 0)}</strong>
                      </span>
                      <span className="px-2 py-1 rounded bg-gray-50 border">
                        Criado em: <strong>{formatDate(metDetail.criadoEm ?? null)}</strong>
                      </span>
                    </div>

                    <div className="text-xs text-gray-600 mt-2">
                      Criador:{" "}
                      <strong>
                        {metDetail.criadorUsuario?.nome ||
                          metDetail.criadorUsuario?.nomeDeUsuario ||
                          metDetail.criadorUsuario?.email ||
                          "—"}
                      </strong>
                      {metDetail.criadorUsuario?.parceiro ? (
                        <span className="ml-2 text-[11px] px-2 py-0.5 rounded bg-green-100 text-green-800 border border-green-200">
                          Parceiro
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="border-t pt-3">
                  <div className="flex items-center justify-between mb-2">
                    <div className="font-semibold">Itens da metodologia</div>

                    <button
                      className="px-3 py-2 rounded bg-green-700 hover:bg-green-800 text-white text-sm disabled:opacity-60"
                      disabled={acaoBusyId === metDetail.id}
                      onClick={() => {
                        const ok = confirm(`Ativar esta metodologia?\n\n"${metDetail.titulo}"`);
                        if (!ok) return;
                        void setMetodologiaAtiva(
                          metDetail.id,
                          true,
                          (metDetail.origemTipo || "LEARNING") as "LEARNING" | "AVULSA"
                        ).then(() => {
                          setMetDetailOpen(false);
                        });
                      }}
                    >
                      {acaoBusyId === metDetail.id ? "Ativando..." : "Ativar ✅"}
                    </button>
                  </div>

                  {Array.isArray(metDetail.itens) && metDetail.itens.length > 0 ? (
                    <div className="max-h-[45vh] overflow-auto rounded border">
                      <table className="min-w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-3 py-2 text-left">Semana</th>
                            <th className="px-3 py-2 text-left">Ordem</th>
                            <th className="px-3 py-2 text-left">Tipo</th>
                            <th className="px-3 py-2 text-left">Título</th>
                            <th className="px-3 py-2 text-left">Mídia</th>
                          </tr>
                        </thead>
                        <tbody>
                          {metDetail.itens.map((it) => {
                            const isTreino = String(it.tipo).toUpperCase() === "TREINO";
                            const isOpen = expandedTreinoItemId === it.id;
                            const tp = it.treinoProgramado;
                            const exercs = Array.isArray(tp?.exercicios) ? tp!.exercicios : [];

                            return (
                              <React.Fragment key={it.id}>
                                <tr className="border-t">
                                  <td className="px-3 py-2">{it.semana}</td>
                                  <td className="px-3 py-2">{it.ordem}</td>
                                  <td className="px-3 py-2">
                                    <span className="px-2 py-0.5 rounded bg-gray-100 border">
                                      {it.tipo}
                                    </span>
                                  </td>

                                  <td className="px-3 py-2">
                                    <div className="font-medium flex items-center gap-2">
                                      {it.titulo}

                                      {isTreino && tp && (
                                        <button
                                          className="text-xs px-2 py-1 rounded border bg-white hover:bg-gray-50"
                                          onClick={() => setExpandedTreinoItemId(isOpen ? null : it.id)}
                                          title="Ver detalhes do treino"
                                        >
                                          {isOpen ? "Recolher ▲" : "Detalhes ▼"}
                                        </button>
                                      )}
                                    </div>

                                    {tp ? (
                                      <div className="text-xs text-gray-500">
                                        Treino: {tp.nome} ({tp.codigo})
                                      </div>
                                    ) : null}
                                  </td>

                                  <td className="px-3 py-2">
                                    {it.videoUrl ? (
                                      <button className="text-blue-700 underline" onClick={() => openVideo(it.videoUrl!)}>
                                        ver vídeo
                                      </button>
                                    ) : it.thumbUrl ? (
                                      <button
                                        className="text-blue-700 underline"
                                        onClick={() => setPlayer({ kind: "image", src: toAbsoluteUrl(it.thumbUrl)! })}
                                      >
                                        ver thumb
                                      </button>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                </tr>

                                {isTreino && tp && isOpen && (
                                  <tr className="border-t bg-gray-50">
                                    <td colSpan={5} className="px-3 py-3">
                                      <div className="rounded border bg-white p-3">
                                        <div className="flex flex-wrap items-center gap-2 justify-between">
                                          <div>
                                            <div className="font-semibold text-gray-900">
                                              {tp.nome} <span className="text-xs text-gray-500">({tp.codigo})</span>
                                            </div>
                                            {tp.descricao ? (
                                              <div className="text-sm text-gray-600 mt-1 whitespace-pre-wrap">
                                                {tp.descricao}
                                              </div>
                                            ) : null}
                                          </div>

                                          <div className="text-xs text-gray-600 flex flex-wrap gap-2">
                                            <span className="px-2 py-1 rounded bg-gray-50 border">
                                              Nível: <strong>{tp.nivel ?? "—"}</strong>
                                            </span>
                                            <span className="px-2 py-1 rounded bg-gray-50 border">
                                              Duração: <strong>{tp.duracao ?? "—"} min</strong>
                                            </span>
                                            <span className="px-2 py-1 rounded bg-gray-50 border">
                                              Pontos: <strong>{tp.pontuacao ?? "—"}</strong>
                                            </span>
                                            <span className="px-2 py-1 rounded bg-gray-50 border">
                                              Exercícios: <strong>{exercs.length}</strong>
                                            </span>
                                          </div>
                                        </div>

                                        <div className="mt-3">
                                          {exercs.length === 0 ? (
                                            <div className="text-sm text-gray-500">Sem exercícios nesse treino.</div>
                                          ) : (
                                            <div className="overflow-auto rounded border">
                                              <table className="min-w-full text-sm">
                                                <thead className="bg-gray-50">
                                                  <tr>
                                                    <th className="px-3 py-2 text-left w-16">#</th>
                                                    <th className="px-3 py-2 text-left">Exercício</th>
                                                    <th className="px-3 py-2 text-left w-32">Reps</th>
                                                    <th className="px-3 py-2 text-left w-28">Vídeo</th>
                                                  </tr>
                                                </thead>
                                                <tbody>
                                                  {exercs
                                                    .slice()
                                                    .sort((a: any, b: any) => Number(a.ordem ?? 0) - Number(b.ordem ?? 0))
                                                    .map((ex: any) => {
                                                      const exInfo = ex.exercicio;
                                                      const video = exInfo?.videoDemonstrativoUrl ?? null;
                                                      return (
                                                        <tr key={ex.id} className="border-t">
                                                          <td className="px-3 py-2">{ex.ordem ?? "—"}</td>
                                                          <td className="px-3 py-2">
                                                            <div className="font-medium">{exInfo?.nome ?? "—"}</div>
                                                            <div className="text-xs text-gray-500">
                                                              {exInfo?.codigo ?? "—"} • {exInfo?.nivel ?? "—"}
                                                            </div>
                                                            {exInfo?.descricao ? (
                                                              <div className="text-xs text-gray-600 mt-1">
                                                                {exInfo.descricao}
                                                              </div>
                                                            ) : null}
                                                          </td>
                                                          <td className="px-3 py-2">{ex.repeticoes ?? "—"}</td>
                                                          <td className="px-3 py-2">
                                                            {video ? (
                                                              <button
                                                                className="text-blue-700 underline"
                                                                onClick={() => openVideo(video)}
                                                              >
                                                                ver vídeo
                                                              </button>
                                                            ) : (
                                                              <span className="text-gray-400">—</span>
                                                            )}
                                                          </td>
                                                        </tr>
                                                      );
                                                    })}
                                                </tbody>
                                              </table>
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}

                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="text-sm text-gray-500">Sem itens.</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {usuarioParaExcluir && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-gray-900">
                Gerenciar exclusão
              </h3>
              <button
                type="button"
                onClick={fecharGerenciamentoExclusao}
                disabled={exclusaoAdminBusy}
                className="rounded-lg px-3 py-2 text-gray-500 hover:bg-gray-100"
              >
                Fechar
              </button>
            </div>

            <p className="mt-2 text-sm text-gray-600">
              Usuário:{" "}
              <strong>
                {usuarioParaExcluir.nome ||
                  usuarioParaExcluir.nomeDeUsuario ||
                  usuarioParaExcluir.email}
              </strong>
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setModoExclusaoAdmin("papeis")}
                className={`rounded-lg border px-3 py-3 text-sm font-semibold ${
                  modoExclusaoAdmin === "papeis"
                    ? "border-green-700 bg-green-50 text-green-800"
                    : "border-gray-200 text-gray-600"
                }`}
              >
                Excluir papéis
              </button>

              <button
                type="button"
                onClick={() => setModoExclusaoAdmin("conta")}
                className={`rounded-lg border px-3 py-3 text-sm font-semibold ${
                  modoExclusaoAdmin === "conta"
                    ? "border-red-600 bg-red-50 text-red-700"
                    : "border-gray-200 text-gray-600"
                }`}
              >
                Conta inteira
              </button>
            </div>

            {modoExclusaoAdmin === "papeis" ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-gray-600">
                  Papéis ativos identificados nesta conta:
                </p>

                {papeisDoUsuarioFront(usuarioParaExcluir).length === 0 ? (
                  <p className="text-sm text-gray-500">
                    Nenhum papel ativo disponível.
                  </p>
                ) : (
                  papeisDoUsuarioFront(usuarioParaExcluir).map(
                    (papel) => (
                      <label
                        key={papel}
                        className="flex items-center gap-3 rounded-lg border border-gray-200 p-3 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={papeisSelecionadosAdmin.includes(papel)}
                          onChange={(e) => {
                            setPapeisSelecionadosAdmin((anterior) =>
                              e.target.checked
                                ? [...anterior, papel]
                                : anterior.filter((p) => p !== papel)
                            );
                          }}
                        />
                        <span>{papel}</span>
                      </label>
                    )
                  )
                )}

                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                  É possível desativar Atleta, Professor, Olheiro, Responsavel,
                  Learning e Creator, desde que não existam responsabilidades pendentes.
                  A operação será bloqueada quando houver responsabilidades
                  ou vínculos ativos que precisem ser encerrados.
                  Os históricos serão preservados.
                </p>

                <button
                  type="button"
                  disabled={
                    exclusaoAdminBusy ||
                    !canManageAdmins ||
                    papeisSelecionadosAdmin.length === 0 ||
                    papeisSelecionadosAdmin.some(
                      (papel) =>
                        !["Atleta", "Responsavel", "Professor", "Olheiro", "Learning", "Creator"].includes(papel)
                    )
                  }
                  onClick={async () => {
                    if (!usuarioParaExcluir) return;

                    const frase = "Desativar Papéis FootEra";

                    const confirmacao = window.prompt(
                      `Você vai desativar os papéis:\n\n` +
                      papeisSelecionadosAdmin.join(", ") +
                      `\n\nDa conta: ${
                        usuarioParaExcluir.nome ||
                        usuarioParaExcluir.nomeDeUsuario ||
                        usuarioParaExcluir.email
                      }` +
                      `\n\nDigite exatamente: ${frase}`
                    );

                    if (confirmacao !== frase) {
                      return;
                    }

                    try {
                      setExclusaoAdminBusy(true);

                      const resposta = await fetch(
                        `${API.BASE_URL}/api/admin/usuarios/${encodeURIComponent(
                          usuarioParaExcluir.id
                        )}/desativar-papeis`,
                        {
                          method: "POST",
                          headers: authHeaders({
                            "Content-Type": "application/json",
                          }),
                          body: JSON.stringify({
                            papeis: papeisSelecionadosAdmin,
                            confirm: confirmacao,
                          }),
                        }
                      );

                      const data = await resposta.json().catch(() => ({}));

                      if (!resposta.ok) {
                        notify.error(
                          data?.message ||
                          "Não foi possível desativar os papéis."
                        );
                        return;
                      }

                      notify.success(
                        data?.message ||
                        "Papéis desativados com sucesso."
                      );

                      setUsuarioParaExcluir(null);
                      setPapeisSelecionadosAdmin([]);

                      await carregarUsuarios(pagina);
                    } catch (error: any) {
                      notify.error(
                        error?.message ||
                        "Erro ao desativar os papéis."
                      );
                    } finally {
                      setExclusaoAdminBusy(false);
                    }
                  }}
                  className="w-full rounded-lg bg-red-600 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {exclusaoAdminBusy
                    ? "Processando..."
                    : "Desativar papéis selecionados"}
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-gray-600">
                  A conta será colocada na lixeira por 30 dias.
                  Nenhum registro será apagado imediatamente.
                </p>

                <label className="block text-sm font-medium">
                  Digite Excluir Conta Footera
                </label>
                <input
                  value={confirmacaoExclusaoAdmin}
                  onChange={(e) =>
                    setConfirmacaoExclusaoAdmin(e.target.value)
                  }
                  placeholder="Excluir Conta Footera"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2"
                />

                <label className="block text-sm font-medium">
                  Motivo administrativo
                </label>
                <textarea
                  value={motivoExclusaoAdmin}
                  onChange={(e) =>
                    setMotivoExclusaoAdmin(e.target.value)
                  }
                  rows={3}
                  placeholder="Informe por que a conta será excluída"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2"
                />

                <button
                  type="button"
                  disabled={
                    exclusaoAdminBusy ||
                    !canManageAdmins ||
                    usuarioParaExcluir.id === meId ||
                    confirmacaoExclusaoAdmin.trim() !==
                      "Excluir Conta Footera" ||
                    motivoExclusaoAdmin.trim().length < 10
                  }
                  onClick={async () => {
                    try {
                      setExclusaoAdminBusy(true);

                      const resposta = await fetch(
                        `${API.BASE_URL}/api/admin/usuarios/${encodeURIComponent(
                          usuarioParaExcluir.id
                        )}`,
                        {
                          method: "DELETE",
                          headers: authHeaders({
                            "Content-Type": "application/json",
                          }),
                          body: JSON.stringify({
                            confirm: confirmacaoExclusaoAdmin.trim(),
                            motivo: motivoExclusaoAdmin.trim(),
                          }),
                        }
                      );

                      const data = await resposta
                        .json()
                        .catch(() => ({}));

                      if (!resposta.ok) {
                        notify.error(
                          data?.message ||
                            "Não foi possível solicitar a exclusão."
                        );
                        return;
                      }

                      notify.success(
                        data?.message || "Conta enviada para a lixeira."
                      );

                      setUsuarioParaExcluir(null);
                      await carregarUsuarios(pagina);
                    } catch (error: any) {
                      notify.error(
                        error?.message || "Erro de conexão."
                      );
                    } finally {
                      setExclusaoAdminBusy(false);
                    }
                  }}
                  className="w-full rounded-lg bg-red-600 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {exclusaoAdminBusy
                    ? "Processando..."
                    : "Enviar conta para lixeira"}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={fecharGerenciamentoExclusao}
              className="mt-3 w-full rounded-lg border border-gray-300 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {detalheAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDetalheAberto(false)} />
          <div className="relative w-[calc(100%-2rem)] max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-lg font-semibold">Detalhes da Conta</h4>
              <button onClick={() => setDetalheAberto(false)} className="text-gray-600">
                ✕
              </button>
            </div>

            {loadingDetalhe && <p>Carregando…</p>}

            {!loadingDetalhe && userSelecionado
              ? (() => {
                  const u = userSelecionado!;
                  return (
                    <div className="space-y-4">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => irParaPerfilUsuario(userSelecionado.id)}
                          className="rounded-full focus:outline-none focus:ring-2 focus:ring-green-700"
                          title="Abrir perfil do usuário"
                        >
                          <img
                            src={avatarSrc(userSelecionado.foto)}
                            onError={onAvatarError}
                            className="w-12 h-12 rounded-full object-cover border"
                            alt={userSelecionado.nome ?? "Usuário"}
                          />
                        </button>
                        <div>
                          <button
                            type="button"
                            onClick={() => irParaPerfilUsuario(userSelecionado.id)}
                            className="font-semibold hover:underline text-left"
                          >
                            {userSelecionado.nome ?? userSelecionado.nomeDeUsuario ?? "Usuário"}
                          </button>
                          <div className="text-sm text-gray-600">{u.email ?? "-"}</div>
                          <div className="text-xs text-gray-500">
                            Papéis: {labelPapeisUsuario(u)} • Criado: {formatDate(u.criadoEm)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <Info label="Telefone" value={u.telefone || "-"} />
                        <Info label="Data de Nascimento" value={formatDate(u.dataNascimento)} />
                        <Info label="Endereço" value={u.endereco || "-"} />
                        {usuarioTemPapel(
                          u,
                          "Atleta"
                        ) && (
                          <Info
                            label="Posição"
                            value={
                              u.posicaoCampo ||
                              "-"
                            }
                          />
                        )}

                        {(
                          usuarioTemPapel(
                            u,
                            "Professor"
                          ) ||
                          usuarioTemPapel(
                            u,
                            "Clube"
                          ) ||
                          usuarioTemPapel(
                            u,
                            "Escolinha"
                          )
                        ) && (
                          <Info
                            label="Alunos vinculados"
                            value={
                              typeof u.totalVinculados ===
                              "number"
                                ? String(
                                    u.totalVinculados
                                  )
                                : "-"
                            }
                          />
                        )}
                        <Info label="Posts" value={String(u.contagens?.posts ?? "-")} />
                        <Info label="Comentários" value={String(u.contagens?.comentarios ?? "-")} />
                      </div>

                      <div className="border-t pt-3">
                        <div className="flex items-center justify-between mb-2">
                          <div className="font-semibold">Assinatura</div>
                          {u.assinatura?.ativo ? (
                            <span className="text-xs px-2 py-1 bg-green-100 text-green-700 rounded">Ativa</span>
                          ) : (
                            <span className="text-xs px-2 py-1 bg-gray-100 text-gray-600 rounded">Inativa</span>
                          )}
                        </div>

                        {(() => {
                          const a = u.assinatura;
                          const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString("pt-BR") : "—");
                          return (
                            <div className="grid grid-cols-2 gap-3 text-sm">
                              <Info label="Plano" value={a?.plano ?? "FREE"} />
                              <Info label="Início" value={fmt(a?.startsAt)} />
                              <Info label="Cancelada em" value={fmt(a?.canceledAt)} />
                              <Info label="Status" value={a?.ativo ? "Ativa" : "Inativa"} />
                            </div>
                          );
                        })()}

                        <div className="flex flex-wrap gap-2 mt-3">
                          {!u.assinatura &&
                            Array.isArray(
                              u.contextos
                            ) &&
                            u.contextos.length > 0 && (
                              <div className="mb-3">
                                <div className="text-sm font-medium mb-1">
                                  Contexto da assinatura
                                </div>

                                <select
                                  className="border rounded px-3 py-2 w-full"
                                  value={
                                    (u as any)
                                      .contextoAssinaturaSelecionado ??
                                    u.contextos[0]?.key ??
                                    ""
                                  }
                                  onChange={(e) => {
                                    const key =
                                      e.target.value;

                                    setUserSelecionado(
                                      (prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              contextoAssinaturaSelecionado:
                                                key,
                                            } as any
                                          : prev
                                    );
                                  }}
                                >
                                  {u.contextos.map(
                                    (contexto) => (
                                      <option
                                        key={
                                          contexto.key
                                        }
                                        value={
                                          contexto.key
                                        }
                                      >
                                        {contexto.label ||
                                          contexto.tipoUsuario ||
                                          contexto.organizationType ||
                                          contexto.key}
                                      </option>
                                    )
                                  )}
                                </select>
                              </div>
                          )}

                          <button
                            className="px-3 py-2 bg-blue-600 text-white rounded"
                            onClick={async () => {
                              const contextoKey =
                                u.assinatura
                                  ?.contextoKey ??
                                (u as any)
                                  .contextoAssinaturaSelecionado ??
                                u.contextos?.[0]
                                  ?.key ??
                                null;

                              const contextoSelecionado =
                                u.contextos?.find(
                                  (c) =>
                                    c.key ===
                                    contextoKey
                                );

                              await escolherEAlterarPlanoAssinatura(
                                u.id,

                                u.assinatura
                                  ?.contextoTipo ??
                                  contextoSelecionado
                                    ?.organizationType ??
                                  contextoSelecionado
                                    ?.role ??
                                  contextoSelecionado
                                    ?.tipoUsuario ??
                                  u.tipo,

                                contextoKey,

                                u.assinatura
                                  ?.plano ??
                                  "FREE"
                              );
                            }}
                          >
                            Trocar plano
                          </button>

                          {u.assinatura?.ativo && (
                            <button
                              className="px-3 py-2 bg-red-600 text-white rounded"
                              onClick={() =>
                                cancelarAssinatura(
                                  u.id,
                                  u.assinatura
                                    ?.contextoKey
                                )
                              }
                            >
                              Cancelar assinatura
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex gap-4 items-center">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={!!u.verificado}
                            disabled={acaoBusyId === u.id}

                            onChange={(e) => toggleCampo(u.id, "verificado", e.target.checked)}
                          />
                          Verificado
                        </label>
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={!!u.destaque}
                            disabled={acaoBusyId === u.id}

                            onChange={(e) => toggleCampo(u.id, "destaque", e.target.checked)}
                          />
                          Destaque
                        </label>
                      </div>

                      <div className="border-t pt-3 flex flex-wrap gap-2">
                        {u.status === "banido" ? (
                          <button
                            disabled={!isAdminBase || acaoBusyId === u.id}
                            onClick={() => banirOuDesbanir(u.id, false)}
                            className="px-3 py-2 rounded bg-yellow-500 text-white disabled:opacity-50"
                            title={!isAdminBase ? "Requer permissão de admin" : ""}
                          >
                            Desbanir usuário
                          </button>
                        ) : (
                          <button
                            disabled={!isAdminBase || acaoBusyId === u.id}
                            onClick={() => banirOuDesbanir(u.id, true)}
                            className="px-3 py-2 rounded bg-red-600 text-white disabled:opacity-50"
                            title={!isAdminBase ? "Requer permissão de admin" : ""}
                          >
                            Banir usuário
                          </button>
                        )}

                        <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
                          <button
                            disabled={!isAdminBase || acaoBusyId === u.id}
                            onClick={() => removerConteudo(u.id, "posts")}
                            className="min-h-10 w-full rounded-lg bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-200 disabled:opacity-50"
                            title={!isAdminBase ? "Requer permissão de admin" : ""}
                          >
                            Remover posts
                          </button>
                          <button
                            disabled={!isAdminBase || acaoBusyId === u.id}
                            onClick={() => removerConteudo(u.id, "comentarios")}
                            className="min-h-10 w-full rounded-lg bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-200 disabled:opacity-50"
                            title={!isAdminBase ? "Requer permissão de admin" : ""}
                          >
                            Remover comentários
                          </button>
                          <button
                            disabled={!isAdminBase || acaoBusyId === u.id}
                            onClick={() => removerConteudo(u.id, "todos")}
                            className="min-h-10 w-full rounded-lg bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-200 disabled:opacity-50"
                            title={!isAdminBase ? "Requer permissão de admin" : ""}
                          >
                            Remover tudo
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()
              : null}
          </div>
        </div>
      )}

      {profDeleteModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center">
          <div className="absolute inset-0 bg-black/50" onClick={fecharModalExcluirProfessor} />

          <div className="relative bg-white w-full max-w-lg rounded-lg shadow-xl p-5">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-lg font-semibold text-gray-900">Confirmar exclusão</h4>
              <button
                onClick={fecharModalExcluirProfessor}
                className="text-gray-600 hover:text-gray-800"
                disabled={profDeleteBusy}
                title="Fechar"
              >
                ✕
              </button>
            </div>

            <div className="text-sm text-gray-700 space-y-2">
              <p>
                Você tem certeza que deseja excluir o professor{" "}
                <strong>{profToDelete?.nome || "selecionado"}</strong>?
              </p>

              <div className="rounded bg-red-50 border border-red-200 p-3 text-red-800">
                <div className="font-semibold">Atenção</div>
                <div>
                  Esta ação é <strong>irreversível</strong> e também irá excluir a{" "}
                  <strong>conta (usuário) vinculada</strong> a esse professor.
                </div>
              </div>

              {profDeleteErr && (
                <div className="rounded bg-amber-50 border border-amber-200 p-3 text-amber-900">
                  {profDeleteErr}
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                onClick={fecharModalExcluirProfessor}
                disabled={profDeleteBusy}
                className="px-4 py-2 rounded bg-gray-200 hover:bg-gray-300 disabled:opacity-60"
              >
                Cancelar
              </button>

              <button
                onClick={confirmarExcluirProfessor}
                disabled={profDeleteBusy}
                className="px-4 py-2 rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"
              >
                {profDeleteBusy ? "Excluindo..." : "Excluir professor e conta"}
              </button>
            </div>
          </div>
        </div>
      )}


    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-gray-500">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}

function Card({ title, icon, value }: { title: string; icon: string; value: number }) {
  return (
    <div className="bg-white p-4 rounded shadow flex flex-col items-center">
      <span className="text-2xl">{icon}</span>
      <h4 className="text-sm mt-2">{title}</h4>
      <strong className="text-xl">{value}</strong>
    </div>
  );
}

function InfoI({ text, className = "" }: { text: string; className?: string }) {
  return (
    <span className={`relative inline-flex items-center group ${className}`}>
      <span
        aria-label="informação"
        className="inline-flex items-center justify-center w-4 h-4 text-[10px] font-bold rounded-full border border-gray-400 text-gray-600 select-none bg-white"
      >
        i
      </span>
      <span
        className="
          pointer-events-none
          invisible group-hover:visible
          opacity-0 group-hover:opacity-100
          transition-opacity
          absolute top-full left-0 mt-1
          bg-black text-white text-xs rounded px-2 py-1
          max-w-xs text-left
          z-50 shadow
        "
      >
        {text}
      </span>
    </span>
  );
}

function num(n: any) {
  return Number(n ?? 0);
}
function fmt(n: number) {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n);
}

function LineChart({
  data,
  w = 560,
  h = 140,
}: {
  data: Array<{ bucket: string | Date; value: number }>;
  w?: number;
  h?: number;
}) {
  const vals = data.map((d) => num(d.value));
  const max = Math.max(1, ...vals);
  const stepX = (w - 20) / Math.max(1, data.length - 1);
  const path = data
    .map((_, i) => {
      const x = 10 + i * stepX;
      const y = h - 12 - (vals[i] / max) * (h - 24);
      return `${i === 0 ? "M" : "L"}${x},${y}`;
    })
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[160px]">
      <rect x="0" y="0" width={w} height={h} rx="8" className="fill-white" />
      <path d={path} className="stroke-green-700 fill-none" strokeWidth={2} />

      {data.map((d, i) => {
        const x = 10 + i * stepX;
        const y = h - 12 - (vals[i] / max) * (h - 24);

        const label =
          typeof d.bucket === "string"
            ? d.bucket
            : new Date(d.bucket).toISOString().slice(0, 10);

        return (
          <g key={i}>
            <circle cx={x} cy={y} r={4} className="fill-green-700">
              <title>{`${label}: ${vals[i]}`}</title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}

function ColumnChart({ series, w = 520, h = 180 }: { series: Array<{ label: string; value: number }>; w?: number; h?: number }) {
  const vals = series.map(s => s.value);
  const max = Math.max(1, ...vals);
  const bw = Math.max(24, Math.floor((w - 40) / Math.max(1, series.length)));
  const gap = 12;
  const totalWidth = 40 + series.length * (bw + gap);
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${Math.max(totalWidth, w)} ${h}`} className="min-w-full">
        <rect x="0" y="0" width={Math.max(totalWidth, w)} height={h} rx="8" className="fill-white" />
        {series.map((s, i) => {
          const x = 20 + i * (bw + gap);
          const bh = Math.round(((s.value || 0) / max) * (h - 50));
          const y = h - 30 - bh;
          return (
            <g key={i}>
              <rect x={x} y={y} width={bw} height={bh} className="fill-green-600" rx="6" />
              <text x={x + bw / 2} y={h - 12} textAnchor="middle" className="fill-gray-600 text-[10px]">{s.label}</text>
              <text x={x + bw / 2} y={y - 6} textAnchor="middle" className="fill-gray-800 text-[10px]">{s.value}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function DonutTwoSegments({
  a,
  b,
  labelA = "A",
  labelB = "B",
  size = 120,
  stroke = 14,
}: {
  a: number; b: number; labelA?: string; labelB?: string; size?: number; stroke?: number;
}) {
  const total = Math.max(0, a) + Math.max(0, b);
  const pctA = total ? a / total : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const aLen = c * pctA;
  return (
    <div className="flex flex-col sm:flex-row items-center sm:items-start gap-3 sm:gap-4 min-w-0 w-full">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="shrink-0 max-w-[110px] sm:max-w-none"
      >
        <g transform={`rotate(-90 ${size/2} ${size/2})`}>
          <circle cx={size/2} cy={size/2} r={r} stroke="#E5E7EB" strokeWidth={stroke} fill="none" />
          <circle
            cx={size/2} cy={size/2} r={r}
            stroke="#16A34A"
            strokeWidth={stroke}
            fill="none"
            strokeDasharray={`${aLen} ${c - aLen}`}
            strokeLinecap="round"
          />
        </g>
        <text x="50%" y="50%" dominantBaseline="middle" textAnchor="middle" className="fill-gray-800 text-sm font-semibold">
          {total ? `${Math.round(pctA * 100)}%` : "0%"}
        </text>
      </svg>
      {(labelA || labelB) && (
        <div className="text-sm w-full sm:w-auto grid grid-cols-2 sm:grid-cols-1 gap-2">
          {labelA ? (
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-block w-3 h-3 rounded bg-green-600 shrink-0" />
              <span className="break-words">{labelA}</span>
            </div>
          ) : null}

          {labelB ? (
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-block w-3 h-3 rounded bg-gray-300 shrink-0" />
              <span className="break-words">{labelB}</span>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function PieChart({
  data,
  size = 180,
}: {
  data: Array<{ label: string; value: number }>;
  size?: number;
}) {
  const total = data.reduce((acc, d) => acc + (d.value || 0), 0);
  if (!total) {
    return <div className="text-sm text-gray-500">Sem dados para exibir.</div>;
  }

  const radius = size / 2;
  const cx = radius;
  const cy = radius;

  const colors = [
    "#14532D",
    "#166534",
    "#15803D",
    "#16A34A",
    "#22C55E",
    "#4ADE80",
    "#86EFAC",
    "#BBF7D0",
    "#0F766E",
    "#5EEAD4",
  ];

  let currentAngle = 0;

  const segments = data
    .map((d, idx) => ({ ...d, colorIndex: idx }))
    .filter((d) => d.value > 0)
    .map((d) => {
    const value = d.value || 0;
    const angle = (value / total) * Math.PI * 2;
    const startAngle = currentAngle;
    const endAngle = currentAngle + angle;
    currentAngle = endAngle;

    const x1 = cx + radius * Math.cos(startAngle);
    const y1 = cy + radius * Math.sin(startAngle);
    const x2 = cx + radius * Math.cos(endAngle);
    const y2 = cy + radius * Math.sin(endAngle);
    const largeArc = angle > Math.PI ? 1 : 0;

    const pathData = [
      `M ${cx} ${cy}`,
      `L ${x1} ${y1}`,
      `A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2}`,
      "Z",
    ].join(" ");

    return {
      d: pathData,
      fill: colors[d.colorIndex % colors.length],
      label: d.label,
      value,
    };
  });

  return (
    <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 w-full min-w-0">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="shrink-0 max-w-[150px] sm:max-w-none"
      >
        <circle cx={cx} cy={cy} r={radius} fill="#F3F4F6" />
        {segments.map((s, idx) => (
          <path key={idx} d={s.d} fill={s.fill} />
        ))}
      </svg>
      <div className="text-sm w-full min-w-0 grid grid-cols-1 gap-1">
        {data.map((item, i) => (
          <div key={i} className="grid grid-cols-[14px_1fr_auto] items-start gap-2">
            <span
              className="inline-block w-3 h-3 rounded mt-1 shrink-0"
              style={{ backgroundColor: colors[i % colors.length] }}
            />
            <span className="font-medium leading-snug break-words">
              {item.label}
            </span>
            <span className="text-gray-600 whitespace-nowrap">
              {item.value} ({Math.round((item.value * 100) / total)}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Kpi({ title, value, sub }: { title: React.ReactNode; value: any; sub?: string }) {
  return (
    <div className="bg-white rounded shadow p-4">
      <div className="text-sm text-gray-500 flex items-center gap-2">{title}</div>
      <div className="text-2xl font-bold">{value}</div>
      {sub ? <div className="text-xs text-gray-500 mt-1">{sub}</div> : null}
    </div>
  );
}

function AnalyticsPane() {
  const [from, setFrom] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [overview, setOverview] = useState<any>(null);
  const [activeSeries, setActiveSeries] = useState<Array<{ bucket: string; active: number }>>([]);
  const [engSummary, setEngSummary] = useState<any>(null);
  const [convE, setConvE] = useState<any[]>([]);
  const [convC, setConvC] = useState<any[]>([]);
  const [churn, setChurn] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [loginSummary, setLoginSummary] = useState<any>(null);
  const [activeByType, setActiveByType] = useState<any[]>([]);

  async function safeJson(url: string) {
    const r = await fetch(url, { headers: authHeaders() });
    const txt = await r.text();
    if (!r.ok) {
      throw new Error(txt || `Erro HTTP ${r.status}`);
    }
    return txt ? JSON.parse(txt) : {};
  }

  async function loadAll() {
    setLoading(true);
    const dTo = new Date(to);
    const dFrom30 = new Date(dTo);
    dFrom30.setDate(dTo.getDate() - 30);

    const from30 = dFrom30.toISOString().slice(0,10);

    try {
      const q = (o: Record<string, string>) => new URLSearchParams(o).toString();

      const [ov, au, es, cl, en, ls, abt] = await Promise.all([
        safeJson(`${API.BASE_URL}/api/analises/overview?${q({ to })}`),
        safeJson(`${API.BASE_URL}/api/analises/users/active?${q({ from, to, granularity: "daily" })}`),
        safeJson(`${API.BASE_URL}/api/analises/conversion/escolinha?${q({ from, to })}`),
        safeJson(`${API.BASE_URL}/api/analises/conversion/clube?${q({ from, to })}`),
        safeJson(`${API.BASE_URL}/api/analises/engagement/summary?${q({ from, to })}`),
        safeJson(`${API.BASE_URL}/api/analises/logins/summary?${q({ from, to })}`),
        safeJson(`${API.BASE_URL}/api/analises/users/active-by-type?${q({ from, to })}`),
      ]);

      setOverview(ov);
      setActiveSeries(
        (Array.isArray(au) ? au : []).map((r: any) => ({ bucket: r.bucket, active: r.active }))
      );
      setConvE(Array.isArray(es) ? es : []);
      setConvC(Array.isArray(cl) ? cl : []);
      setEngSummary(en);
      setLoginSummary(ls);
      setActiveByType(Array.isArray(abt) ? abt : []);

      const fromMonth = from.slice(0, 7);
      const toMonth = to.slice(0, 7);
      try {
        const r = await fetch(
          `${API.BASE_URL}/api/analises/subscriptions/churn?from=${fromMonth}&to=${toMonth}`,
          { headers: authHeaders() }
        );
        const txt = await r.text();
        if (!r.ok) {
          console.warn("Erro no churn:", txt);
          setChurn([]);
        } else if (txt) {
          const parsed = JSON.parse(txt);
          setChurn(Array.isArray(parsed) ? parsed : []);
        } else {
          setChurn([]);
        }
      } catch (err) {
        console.error("Erro ao carregar churn:", err);
        setChurn([]);
      }
    } catch (err) {
      console.error("Erro ao carregar análises:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [from, to]);

  function avgLast(series: Array<{ active: number }>, take: number, offset: number) {
    const end = Math.max(0, series.length - offset);
    const start = Math.max(0, end - take);
    const slice = series.slice(start, end);
    if (!slice.length) return 0;
    const sum = slice.reduce((acc, s) => acc + num(s.active), 0);
    return sum / slice.length;
  }

  const avg7 = avgLast(activeSeries as any, 7, 0);
  const prev7 = avgLast(activeSeries as any, 7, 7);
  const delta7 = prev7 ? ((avg7 - prev7) / prev7) * 100 : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <div className="text-sm font-semibold text-gray-600">De</div>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="border px-2 py-1 rounded"
          />
        </div>
        <div>
          <div className="text-sm font-semibold text-gray-600">Até</div>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="border px-2 py-1 rounded"
          />
        </div>
        <button onClick={loadAll} className="px-3 py-2 bg-green-700 text-white rounded">
          {loading ? "Atualizando…" : "Atualizar"}
        </button>
      </div>

      <div className="grid md:grid-cols-3 gap-4">
        <Kpi
          title={
            <span className="inline-flex items-center gap-2">
              Usuários logados (24h) <InfoI text="DAU (Daily Active Users) — usuários logados nas últimas 24h." />
            </span>
          }
          value={fmt(num(overview?.DAU))}
        />
        <Kpi
          title={
            <span className="inline-flex items-center gap-2">
              Usuários logados (7 dias) <InfoI text="WAU (Weekly Active Users) — usuários logados na janela de 7 dias." />
            </span>
          }
          value={fmt(num(overview?.WAU))}
        />
        <Kpi
          title={
            <span className="inline-flex items-center gap-2">
              Usuários logados (30 dias) <InfoI text="MAU (Monthly Active Users) — usuários logados na janela de 30 dias." />
            </span>
          }
          value={fmt(num(overview?.MAU))}
        />

        <Kpi
          title={
            <span className="inline-flex items-center gap-2">
              Novos (30d) <InfoI text="Novos cadastros nos últimos 30 dias." />
            </span>
          }
          value={fmt(num(overview?.novos30d))}
        />
        <Kpi
          title={
            <span className="inline-flex items-center gap-2">
              Média usuários 7d{" "}
              <InfoI text="Média de usuários logados dos últimos 7 dias." />
            </span>
          }
          value={Math.round(avg7)}
          sub={
            prev7
              ? `${delta7 > 0 ? "▲" : delta7 < 0 ? "▼" : "•"} ${Math.abs(delta7).toFixed(
                  1
                )}% vs 7d anterior`
              : undefined
          }
        />
      </div>

      <div className="bg-white rounded shadow p-3">
       <div className="font-semibold mb-3">Engajamento no período selecionado acima</div>
        <div className="grid md:grid-cols-4 gap-3">
          <Kpi title="Posts" value={fmt(num(engSummary?.posts))} />
          <Kpi title="Comentários" value={fmt(num(engSummary?.comments))} />
          <Kpi title="Curtidas" value={fmt(num(engSummary?.likes))} />
          <Kpi title="Mensagens" value={fmt(num(engSummary?.messages))} />
          <Kpi title="Sub. Treino" value={fmt(num(engSummary?.subTreino))} />
          <Kpi
            title="Treinos agendados"
            value={fmt(num(engSummary?.treinosAgendados))}
          />
        </div>
      </div>

      <div className="bg-white rounded shadow p-3">
        <div className="font-semibold mb-2 flex items-center gap-2">
          Logins únicos por tipo de usuário
          <InfoI text="Quantidade de usuários diferentes que fizeram login no período, agrupados por tipo." />
        </div>

        {activeByType.length === 0 ? (
          <div className="text-sm text-gray-500">Sem dados no período.</div>
        ) : (
          <div className="grid md:grid-cols-3 gap-3">
            {activeByType.map((r: any) => (
              <div key={r.tipo} className="border rounded-lg p-3">
                <div className="text-xs text-gray-500">{r.tipo}</div>
                <div className="text-xl font-bold">{fmt(num(r.usuarios))}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white rounded shadow p-3">
        <div className="font-semibold mb-2 flex items-center gap-2">
          Churn de Assinaturas (mensal)
          <InfoI text="Taxa de cancelamento mensal: cancelados / base." />
        </div>
        {churn.length === 0 ? (
          <div className="text-sm text-gray-500">
            Sem dados (adicione o model Assinatura e gere alguns registros).
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[560px] text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-2 py-1 text-left">Mês</th>
                  <th className="px-2 py-1 text-left">Base</th>
                  <th className="px-2 py-1 text-left">Cancelados</th>
                  <th className="px-2 py-1 text-left">Novos</th>
                  <th className="px-2 py-1 text-left">Churn</th>
                </tr>
              </thead>
              <tbody>
                {churn.map((r: any) => (
                  <tr key={r.month} className="border-t">
                    <td className="px-2 py-1">{r.month}</td>
                    <td className="px-2 py-1">{r.base}</td>
                    <td className="px-2 py-1">{r.cancelados}</td>
                    <td className="px-2 py-1">{r.novos}</td>
                    <td className="px-2 py-1">
                      {(r.churnRate * 100).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}