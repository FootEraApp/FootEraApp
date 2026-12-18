import { toast } from "@/lib/toast";
import { useEffect, useMemo, useState, useRef } from "react";
import { useRoute, useLocation } from "wouter";
import { ArrowLeft, Lock, CheckCircle2, Star, Share2 } from "lucide-react";
import Storage from "../../../../server/utils/storage.js";
import { API, APP } from "../../config.js";
import CoverImage from "../../components/shared/CoverImage";
import { useAuthGate } from "../../context/AuthGateContext.js";
import PublicShareModal, {
  type PapelDestinatario,
} from "../../components/share/PublicShareModal.js";
import {
  PUBLIC_PATHS,
} from "../../utils/publicRoutes.js";

const AVATAR_FALLBACK = "/assets/usuarios/footera-logo-fundo-verde.png";
type ItemTipo = "VIDEO" | "TREINO" | "AULA" | "MATERIAL" | "DESAFIO" | string;

type MetodologiaEstruturaItem = {
  id: string;
  ordem: number;
  titulo: string;
  descricao?: string | null;
  tipo: ItemTipo;
  pontos?: number | null;
  videoUrl?: string | null;
  thumbUrl?: string | null;
  duracaoMin?: number | null;
  arquivoUrl?: string | null;
  materialUrl?: string | null;
  treinoProgramadoId?: string | null;
  treinoProgramado?: {
    id: string;
    nome: string;
    imagemUrl?: string | null;
    codigo?: string | null;
    nivel?: string | null;
    categoria?: string | null;
    pontuacao?: number | null;
    duracao?: number | null;
    objetivo?: string | null;
    tipoTreino?: string | null;
  } | null;
  aulaAoVivo?: {
    id: string;
    titulo: string;
    descricao: string;
    status: string;
    dataInicio: string;
    dataFim: string;
    inscricaoInicio: string;
    inscricaoFim: string;
    thumbUrl: string;
    replayDisponivel: boolean;
    metodologiaId: string;
    metodologiaAvulsaId: string;
    itemId: string;
    itemAvulsaId: string;
  } | null;
  obrigatorio?: boolean;
  publicado?: boolean;
};

type MetodologiaEstrutura = {
  id: string;
  tipo: "TRILHA" | "MODULO" | string;
  titulo: string;
  descricao?: string | null;
  objetivo?: string | null;
  ordem: number;
  duracaoSemanas?: number | null;
  treinosPorSemana?: number | null;
  quantidadeMinConclusao?: number | null;
  modoExecucao?: string | null;
  pontosPorItem?: number | null;
  bonusConsistencia?: number | null;
  bonusFinal?: number | null;
  prazoInicio?: string | null;
  prazoFinal?: string | null;
  dataInicioCalculada?: string | null;
  dataFimCalculada?: string | null;
  ativo?: boolean;
  itens: MetodologiaEstruturaItem[];
};

type MetodologiaDetalhe = {
  id: string;
  titulo: string;
  descricao?: string | null;
  capaUrl?: string | null;
  precoAssinaturaMensal?: number | string | null;
  publicoAlvo?: "ATLETAS" | "PROFISSIONAIS" | "AMBOS" | string;
  totalSemanas?: number | null;
  totalAssinantes?: number;
  mediaAvaliacao?: number | null;
  totalReviews?: number;
  pontosTotal?: number;
  criadorNome?: string | null;
  tipo?: "TRILHAS_TREINO" | "CURSO_FORMACAO" | string;
  estruturaTipo?: "TRILHA" | "MODULO" | string;
  area?: string | null;
  geraCertificado?: boolean;
  geraBadge?: boolean;
  criadorUsuarioId?: string | null;
  isOwner?: boolean;
  estruturas: MetodologiaEstrutura[];
  viewer: {
    isOwner?: boolean;
    isAdmin?: boolean;
    isAssinante: boolean;
    temAcesso: boolean;
    assinaturaTipo?: "LEARNING" | "AVULSA" | null;
    expiraEm?: string | null;
    podeAssinarAgora: boolean;
    podeAvaliar?: boolean;
    minhaAvaliacao?: {
      nota: number;
      comentario: string | null;
      updatedAt: string
    } | null;
    motivoBloqueio?: string | null;
    progresso: {
      concluidos: string[];
    };
  };
};

function normalizeMediaUrl(raw?: string | null) {
  if (!raw) return null;
  const u = String(raw).trim();
  if (!u) return null;
  if (u.startsWith("http://") || u.startsWith("https://")) return u;
  if (u.startsWith("uploads/")) return `${API.BASE_URL}/${u}`;
  if (u.startsWith("/uploads/")) return `${API.BASE_URL}${u}`;
  if (u.startsWith("/assets/")) return u;
  if (u.startsWith("/")) return `${APP.FRONTEND_BASE_URL}${u}`;

  return u;
}

function formatDateBR(raw?: string | null) {
  if (!raw) return null;

  const s = String(raw).trim();
  if (!s) return null;

  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;

  return d.toLocaleDateString("pt-BR");
}

function formatDateTimeBR(raw?: string | null) {
  if (!raw) return null;

  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;

  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isSalaCopaText(value?: string | null) {
  const texto = String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  return (
    texto.includes("sala copa") ||
    texto.includes("copa") ||
    texto.includes("copa do mundo") ||
    texto.includes("mundial")
  );
}

function Stars({ value }: { value: number }) {
  const v = Math.max(0, Math.min(5, Number(value || 0)));
  const half = Math.round(v * 2) / 2;
  const full = Math.floor(half);
  const hasHalf = half - full === 0.5;

  return (
    <div className="flex items-center gap-[2px]">
      {Array.from({ length: 5 }).map((_, i) => {
        const idx = i + 1;

        if (idx <= full) {
          return <Star key={i} className="w-4 h-4 text-amber-500 fill-amber-500" />;
        }

        if (idx === full + 1 && hasHalf) {
          return (
            <span key={i} className="relative inline-block w-4 h-4">
              <Star className="absolute inset-0 w-4 h-4 text-gray-300 fill-gray-300" />
              <span className="absolute inset-0 overflow-hidden" style={{ width: "50%" }}>
                <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
              </span>
            </span>
          );
        }

        return <Star key={i} className="w-4 h-4 text-gray-300" />;
      })}
    </div>
  );
}

function papeisDestinoMetodologia(
  publicoAlvo?: string | null
): PapelDestinatario[] {
  const alvo =
    String(
      publicoAlvo ||
        "AMBOS"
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

  return [
    "Atleta",
    "Professor",
  ];
}

export default function MetodologiaUnicaPage() {
  const [, navigate] = useLocation();
  const [
    matchPublico,
    paramsPublico,
  ] =
    useRoute(
      "/metodologia/:id"
    );

  const [
    matchLearning,
    paramsLearning,
  ] =
    useRoute(
      "/learning/:id"
    );

  const [
    matchOld,
    paramsOld,
  ] =
    useRoute(
      "/metodologias/:id"
    );

  const params =
    matchPublico
      ? paramsPublico
      : matchLearning
      ? paramsLearning
      : paramsOld;

  const id = params?.id;
  const searchParams = new URLSearchParams(window.location.search);
  const isAvulsa =
    searchParams.get("origemTipo") === "AVULSA" ||
    searchParams.get("origem") === "avulsa" ||
    window.location.search.includes("origemTipo=AVULSA") ||
    window.location.search.includes("origem=avulsa");
  const veioDoAdmin = searchParams.get("from") === "admin";
  const adminPreview = veioDoAdmin;
  const token =
    (Storage as any).token ??
    localStorage.getItem("token") ??
    sessionStorage.getItem("token") ??
    "";

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<MetodologiaDetalhe | null>(null);
  const [busy, setBusy] = useState(false);
  const [thumbFromVideo, setThumbFromVideo] = useState<Record<string, string>>({});
  const [playerOpen, setPlayerOpen] = useState(false);
  const [playerItem, setPlayerItem] = useState<MetodologiaEstruturaItem | null>(null);
  const [maxTime, setMaxTime] = useState(0);
  const [playerEstruturaId, setPlayerEstruturaId] = useState<string | null>(null);
  const [videoConcluindo, setVideoConcluindo] = useState(false);
  const [videoPercentual, setVideoPercentual] = useState<number | null>(null);
  const [videoMensagem, setVideoMensagem] = useState<string | null>(null);
  const [
    shareOpen,
    setShareOpen,
  ] =
    useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoConcluindoRef = useRef(false);
  const maxTimeRef = useRef(0);
  const playerEstruturaIdRef = useRef<string | null>(null);
  const playerItemIdRef = useRef<string | null>(null);
  const restaurandoVideoRef = useRef(false);
  const videoFinalizadoRef = useRef(false);

  const {
    requireAuth,
  } = useAuthGate();

  async function concluirItem(estruturaId: string, itemId: string) {
    if (!id) return false;
    if (!data?.viewer?.temAcesso) return false;

    try {
      const params = new URLSearchParams(window.location.search);
      const isAvulsaAtual =
        params.get("origemTipo") === "AVULSA" ||
        params.get("origem") === "avulsa" ||
        window.location.search.includes("origemTipo=AVULSA") ||
        window.location.search.includes("origem=avulsa");
      const base = isAvulsaAtual
        ? `${API.BASE_URL}/api/metodologias/metodologias-avulsas/${id}`
        : `${API.BASE_URL}/api/metodologias/${id}`;

      const r = await fetch(
        `${base}/estruturas/${estruturaId}/concluir-item`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ itemId }),
        }
      );

      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.message || "Falha ao concluir item");

      setData((prev) => {
        if (!prev) return prev;

        const backendConcluidos: string[] = Array.isArray(j?.progresso?.concluidos)
          ? j.progresso.concluidos.map((v: any) => String(v))
          : [];

        const prevIds: string[] = Array.isArray(prev.viewer?.progresso?.concluidos)
          ? prev.viewer.progresso.concluidos.map((v) => String(v))
          : [];

        const concluidos: string[] = Array.from(
          new Set<string>([
            ...prevIds,
            ...backendConcluidos,
            String(itemId),
          ])
        );

        return {
          ...prev,
          viewer: {
            ...prev.viewer,
            progresso: {
              ...prev.viewer.progresso,
              concluidos,
            },
          },
        };
      });
      return true;
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || "Erro ao marcar como concluído");
      return false;
    }
  }

  async function zerarProgressoVideo(itemId: string) {
    if (!id) return false;

    const tokenAtual =
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      "";

    if (!tokenAtual) return false;

    const duracao = Number(videoRef.current?.duration);

    try {
      const response = await fetch(
        urlProgressoVideo(itemId),
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${tokenAtual}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            origemTipo: isAvulsa ? "AVULSA" : "LEARNING",
            posicaoSegundos: 0,
            duracaoSegundos:
              Number.isFinite(duracao) && duracao > 0
                ? duracao
                : null,
            capturadoEm: new Date().toISOString(),
          }),
        }
      );

      if (!response.ok) {
        throw new Error(
          `Falha ao zerar progresso: ${response.status}`
        );
      }

      return true;
    } catch (error) {
      console.error(
        "[LEARNING] Erro ao zerar vídeo concluído:",
        error
      );

      return false;
    }
  }

  async function concluirVideoAtual() {
    const estruturaIdAtual =
      playerEstruturaIdRef.current;

    const itemIdAtual =
      playerItemIdRef.current;

    if (!estruturaIdAtual || !itemIdAtual) return;

    if (
      videoConcluindoRef.current ||
      videoFinalizadoRef.current
    ) {
      return;
    }

    videoConcluindoRef.current = true;
    setVideoConcluindo(true);

    try {
      // Conclusão do item: mantém as regras existentes
      // de progresso, pontos e idempotência.
      const sucesso = await concluirItem(
        estruturaIdAtual,
        itemIdAtual
      );

      if (!sucesso) {
        return;
      }

      // Evitar que pause, ended ou limpeza do efeito
      // salvem novamente a posição final.
      videoFinalizadoRef.current = true;

      const zerou = await zerarProgressoVideo(
        itemIdAtual
      );

      if (!zerou) {
        videoFinalizadoRef.current = false;

        toast.error(
          "O item foi concluído, mas não conseguimos zerar a posição do vídeo. Feche e abra novamente para tentar."
        );

        return;
      }

      // Reinicia a posição visual do player.
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
      }

      maxTimeRef.current = 0;
      setMaxTime(0);

      setPlayerOpen(false);
      setPlayerItem(null);
      setPlayerEstruturaId(null);

      playerEstruturaIdRef.current = null;
      playerItemIdRef.current = null;
    } finally {
      setVideoConcluindo(false);
      videoConcluindoRef.current = false;
    }
  }

  async function gerarThumbDoVideo(itemId: string, videoUrl: string) {
    try {
        setThumbFromVideo((prev) => {
            if (prev[itemId]) return prev;
            return prev;
        });

        const video = document.createElement("video");
        video.crossOrigin = "anonymous";
        video.src = normalizeMediaUrl(videoUrl) || videoUrl;
        video.muted = true;
        video.playsInline = true;

        await new Promise<void>((resolve, reject) => {
        video.addEventListener("loadeddata", () => resolve(), { once: true });
        video.addEventListener("error", () => reject(new Error("video error")), { once: true });
        });

        video.currentTime = 0.1;

        await new Promise<void>((resolve) => {
        video.addEventListener("seeked", () => resolve(), { once: true });
        });

        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 320;
        canvas.height = video.videoHeight || 180;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.75);

        setThumbFromVideo((prev) => ({ ...prev, [itemId]: dataUrl }));
    } catch {
    }
    }

  const headers = useMemo(
    () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" }),
    [token]
  );

  function handleVoltar() {
    if (veioDoAdmin) {
      navigate("/admin");
      return;
    }

    navigate("/learning");
  }

  async function loadMetodologia() {
    if (!id || id === "minhas") {
      navigate(adminPreview ? "/admin" : "/learning");
      return;
    }

    setLoading(true);
    try {
      const search = new URLSearchParams(window.location.search);
      const fromAdmin = search.get("from") === "admin";
      const isAvulsa =
        search.get("origemTipo") === "AVULSA" ||
        search.get("origem") === "avulsa" ||
        window.location.search.includes("origemTipo=AVULSA") ||
        window.location.search.includes("origem=avulsa");

      const token =
        localStorage.getItem("token") || sessionStorage.getItem("token") || "";

      const baseUrl = fromAdmin
        ? `${API.BASE_URL}/api/admin/metodologias/${id}?origemTipo=${isAvulsa ? "AVULSA" : "LEARNING"}`
        : isAvulsa
          ? `${API.BASE_URL}/api/metodologias/metodologias-avulsas/${id}`
          : `${API.BASE_URL}/api/metodologias/${id}/detalhe`;

      const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}_t=${Date.now()}`;


      const r = await fetch(url, {
        cache: "no-store",
        headers: token
          ? {
              Authorization: `Bearer ${token}`,
            }
          : {},
      });
      const j = await r.json().catch(() => ({}));

      if (!r.ok) {
        toast.error(j?.message || "Erro ao carregar metodologia");
        navigate(adminPreview ? "/admin" : "/learning");
        return;
      }

      const raw = j?.item ?? j;

      const normalizado = {
        ...raw,
        totalAssinantes: raw?._count?.assinantes ?? raw?.totalAssinantes ?? 0,
        totalReviews: raw?.totalReviews ?? 0,
        mediaAvaliacao: raw?.mediaAvaliacao ?? 0,
        precoAssinaturaMensal: raw?.precoAssinaturaMensal ?? null,
        pontosTotal:
          raw?.pontosTotal ??
          (raw?.estruturas || []).flatMap((e: any) => e.itens || []).reduce(
            (acc: number, it: any) =>
              acc +
              Number(
                it?.pontos ??
                  (String(it?.tipo || "").toUpperCase() === "TREINO"
                    ? it?.treinoProgramado?.pontuacao
                    : 0) ?? 0
              ),
            0
          ),
        criadorNome: raw?.criadorNome ?? raw?.criadorUsuario?.nome ?? null,
        viewer: {
          isOwner: raw?.viewer?.isOwner ?? raw?.isOwner ?? false,
          isAdmin: raw?.viewer?.isAdmin ?? raw?.isAdmin ?? adminPreview,
          isAssinante: raw?.viewer?.isAssinante ?? adminPreview,
          temAcesso: raw?.viewer?.temAcesso ?? adminPreview,
          assinaturaTipo: raw?.viewer?.assinaturaTipo ?? (isAvulsa ? "AVULSA" : "LEARNING"),
          expiraEm: raw?.viewer?.expiraEm ?? null,
          podeAssinarAgora: raw?.viewer?.podeAssinarAgora ?? false,
          podeAvaliar: raw?.viewer?.podeAvaliar ?? false,
          minhaAvaliacao:
            raw?.viewer?.minhaAvaliacao ??
            (raw?.minhaAvaliacao ?? null),
          motivoBloqueio: raw?.viewer?.motivoBloqueio ?? null,
          progresso: {
            concluidos: Array.isArray(
              raw?.viewer?.progresso?.concluidos
            )
              ? raw.viewer.progresso.concluidos.map(
                  (v: any) => String(v)
                )
              : [],
          },
        },
      };

      setData(normalizado);
    } catch (e) {
      console.error(e);
      toast.error("Erro ao carregar metodologia");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMetodologia();
  }, [id, headers, navigate, isAvulsa, adminPreview]);

  function urlProgressoVideo(itemId: string) {
    return (
      `${API.BASE_URL}/api/metodologias/${id}` +
      `/videos/${itemId}/progresso`
    );
  }

  useEffect(() => {
    if (!playerOpen || !id || !playerItem?.id) return;

    const video = videoRef.current;
    if (!video) return;

    const itemId = playerItem.id;
    const itemJaConcluido = data?.viewer?.progresso?.concluidos?.includes(itemId) === true;
    const metodologiaId = id;
    const origemTipo = isAvulsa ? "AVULSA" : "LEARNING";
    const tokenAtual =
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      "";

    const url =
      `${API.BASE_URL}/api/metodologias/` +
      `${encodeURIComponent(metodologiaId)}/videos/` +
      `${encodeURIComponent(itemId)}/progresso`;

    let cancelado = false;
    let restaurado = false;
    let ultimoEnvioEm = 0;
    let ultimaPosicaoEnviada = -1;

    restaurandoVideoRef.current = true;

    // O vídeo só deve reproduzir depois da tentativa
    // de recuperação da posição.
    video.pause();

    // ID novo por abertura: amostras de outra aba ou sessão não se misturam.
    const sessaoId = crypto.randomUUID();
    let filaAmostras = Promise.resolve(0);
    let ultimoPercentual = 0;
    let encerramentoEmAndamento = false;

    function registrarAmostra(reproduzindo: boolean): Promise<number> {
      const posicao = Number(video!.currentTime);
      const duracao = Number(video!.duration);
      if (!tokenAtual || restaurandoVideoRef.current || cancelado ||
          !Number.isFinite(posicao) || posicao < 0 ||
          !Number.isFinite(duracao) || duracao <= 0) {
        return filaAmostras;
      }
      filaAmostras = filaAmostras.catch(() => ultimoPercentual).then(async () => {
        const r = await fetch(url.replace(/\/progresso$/, "/reproducao"), {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenAtual}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            origemTipo, sessaoId,
            posicaoSegundos: posicao,
            duracaoSegundos: duracao,
            reproduzindo,
          }),
        });
        if (!r.ok) {
          console.warn("[LEARNING] Amostra não registrada:", r.status);
          return ultimoPercentual;
        }
        const resposta = await r.json();

        const percentual = Number(resposta?.percentualAssistido);

        if (Number.isFinite(percentual)) {
          ultimoPercentual = Math.min(100, Math.max(0, percentual));

          if (!cancelado) {
            setVideoPercentual(ultimoPercentual);
          }
        }

        return ultimoPercentual;
      });
      return filaAmostras;
    }

    // Durante reprodução normal: acumular trechos exclusivos a cada ~1 s.
    const intervaloReproducao = window.setInterval(() => {
      if (!video!.paused && !video!.seeking && !video!.ended &&
          !restaurandoVideoRef.current) {
        void registrarAmostra(true);
      }
    }, 1000);

    async function salvar(
      forcar = false,
      manterRequisicao = false
    ) {
      if (
        !tokenAtual ||
        restaurandoVideoRef.current ||
        !restaurado ||
        videoFinalizadoRef.current ||
        videoConcluindoRef.current ||
        video!.ended
      ) {
        return;
      }

      const posicao = Number(video!.currentTime);
      const duracao = Number(video!.duration);

      if (
        !Number.isFinite(posicao) ||
        posicao < 0 ||
        !Number.isFinite(duracao) ||
        duracao <= 0
      ) {
        return;
      }

      const agora = Date.now();

      if (!forcar && agora - ultimoEnvioEm < 5000) {
        return;
      }

      if (
        !forcar &&
        Math.abs(posicao - ultimaPosicaoEnviada) < 1
      ) {
        return;
      }

      ultimoEnvioEm = agora;
      ultimaPosicaoEnviada = posicao;

      const body = JSON.stringify({
        origemTipo,
        posicaoSegundos: posicao,
        duracaoSegundos: duracao,
        capturadoEm: new Date().toISOString(),
      });

      try {
        const response = await fetch(url, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${tokenAtual}`,
            "Content-Type": "application/json",
          },
          body,
          keepalive: manterRequisicao,
        });

        if (!response.ok && !manterRequisicao) {
          console.warn(
            "Falha ao salvar progresso:",
            response.status
          );
        }
      } catch (error) {
        if (!manterRequisicao) {
          console.error(
            "Erro ao salvar progresso de vídeo:",
            error
          );
        }
      }
    }

    async function restaurar() {
      if (restaurado || cancelado) return;

      restaurado = true;
      restaurandoVideoRef.current = true;

      video!.pause();

      maxTimeRef.current = 0;
      setMaxTime(0);
      videoConcluindoRef.current = false;
      setVideoConcluindo(false);

      try {
        if (!tokenAtual) return;

        const response = await fetch(
          `${url}?origemTipo=${origemTipo}`,
          {
            headers: {
              Authorization: `Bearer ${tokenAtual}`,
            },
            cache: "no-store",
          }
        );

        if (!response.ok) {
          throw new Error(
            `Falha ao recuperar posição: ${response.status}`
          );
        }

        const json = await response.json();

        if (cancelado) return;

        const percentualSalvo = Number(
          json?.percentualAssistido ??
          json?.progresso?.percentualAssistido ??
          NaN
        );

        if (Number.isFinite(percentualSalvo)) {
          setVideoPercentual(
            Math.min(100, Math.max(0, percentualSalvo))
          );
        }

        const posicaoSalva = Number(
          json?.progresso?.posicaoSegundos ?? 0
        );

        const duracao = Number(video!.duration);

        if (
          !Number.isFinite(posicaoSalva) ||
          posicaoSalva <= 0 ||
          !Number.isFinite(duracao) ||
          duracao <= 0
        ) {
          return;
        }

        const limite = Math.max(0, duracao - 0.5);

        const posicao = Math.min(
          posicaoSalva,
          limite
        );

        if (posicao <= 0) return;

        maxTimeRef.current = posicao;
        setMaxTime(posicao);

        // Aguardar o navegador finalizar o seek.
        // Enquanto isso, o handleSeeking não deve
        // aplicar o bloqueio de avanço.
        await new Promise<void>((resolve) => {
          let finalizado = false;

          const finalizar = () => {
            if (finalizado) return;
            finalizado = true;

            video!.removeEventListener(
              "seeked",
              finalizar
            );

            video!.removeEventListener(
              "error",
              finalizar
            );

            clearTimeout(limiteEspera);
            resolve();
          };

          video!.addEventListener(
            "seeked",
            finalizar,
            { once: true }
          );

          video!.addEventListener(
            "error",
            finalizar,
            { once: true }
          );

          const limiteEspera = window.setTimeout(
            finalizar,
            3000
          );

          try {
            video!.currentTime = posicao;
          } catch {
            finalizar();
          }
        });

        if (!cancelado) {
          console.info(
            "[LEARNING] Vídeo restaurado:",
            {
              itemId,
              posicaoSalva,
              posicaoAtual: video!.currentTime,
              duracao,
            }
          );
        }
      } catch (error) {
        console.error(
          "[LEARNING] Erro ao restaurar vídeo:",
          error
        );
      } finally {
        if (!cancelado) {
          restaurandoVideoRef.current = false;
        }
      }
    }

    function handleTimeUpdate() {
      if (restaurandoVideoRef.current) return;

      const current = Number(video!.currentTime);

      if (Number.isFinite(current) && current >= 0) {
        maxTimeRef.current = current;
        setMaxTime(current);
      }

      void salvar();
    }

    function handleSeeking() {
      if (restaurandoVideoRef.current) return;
      // Pular é permitido, mas não conta os segundos atravessados pelo salto.
      void registrarAmostra(false);
      const posicao = Number(video!.currentTime);
      if (Number.isFinite(posicao) && posicao >= 0) {
        maxTimeRef.current = posicao;
        setMaxTime(posicao);
      }
    }

    function handlePlay() {
      void registrarAmostra(true); // nova linha de base, sem contar o salto
    }

    function handlePause() {
      void registrarAmostra(false);
      void salvar(true);
    }

    async function handleEnded() {
      if (encerramentoEmAndamento || restaurandoVideoRef.current ||
          videoConcluindoRef.current || videoFinalizadoRef.current) return;
      encerramentoEmAndamento = true;
      try {
        // O último trecho visto é contabilizado antes do POST de conclusão.
        const percentual = await registrarAmostra(true);
        if (cancelado) return;
        setVideoPercentual(percentual);

        if (percentual < 90 && !itemJaConcluido) {
          setVideoMensagem(
            `Você assistiu ${percentual.toFixed(1)}% do vídeo. ` +
            "Assista pelo menos 90% para concluir."
          );
        } else {
          setVideoMensagem(
            `Você assistiu ${percentual.toFixed(1)}% do vídeo. ` +
            "A reprodução atingiu o mínimo necessário."
          );
        }
        if (percentual < 90 && !itemJaConcluido) {
          videoFinalizadoRef.current = true;
          const zerado = await zerarProgressoVideo(itemId);
          if (!cancelado) {
            video!.currentTime = 0;
            videoFinalizadoRef.current = false;
            if (!zerado) toast.error("Falha ao reiniciar o vídeo. Tente novamente.");
            toast.error(`Você assistiu ${percentual.toFixed(1)}%. Assista pelo menos 90% para ganhar pontos.`);
          }
          return;
        }
        await concluirVideoAtual();
      } finally {
        encerramentoEmAndamento = false;
      }
    }

    function handlePageHide() {
      void salvar(true, true);
    }

    video.addEventListener(
      "loadedmetadata",
      restaurar
    );
    video.addEventListener(
      "timeupdate",
      handleTimeUpdate
    );
    video.addEventListener(
      "seeking",
      handleSeeking
    );
    video.addEventListener("play", handlePlay);
    video.addEventListener(
      "pause",
      handlePause
    );
    video.addEventListener(
      "ended",
      handleEnded
    );

    window.addEventListener(
      "pagehide",
      handlePageHide
    );

    // Caso os metadados já tenham carregado.
    if (video.readyState >= 1) {
      void restaurar();
    }

    return () => {
      window.clearInterval(intervaloReproducao);
      if (
        !videoFinalizadoRef.current &&
        !videoConcluindoRef.current &&
        !video.ended
      ) {
        void salvar(true, true);
      }

      cancelado = true;

      video.removeEventListener(
        "loadedmetadata",
        restaurar
      );
      video.removeEventListener(
        "timeupdate",
        handleTimeUpdate
      );
      video.removeEventListener(
        "seeking",
        handleSeeking
      );
      video.removeEventListener("play", handlePlay);
      video.removeEventListener(
        "pause",
        handlePause
      );
      video.removeEventListener(
        "ended",
        handleEnded
      );

      window.removeEventListener(
        "pagehide",
        handlePageHide
      );

      restaurandoVideoRef.current = false;
    };
  }, [playerOpen, playerItem?.id, id, isAvulsa]);

  const estruturasOrdenadas = useMemo(() => {
  const estruturas = data?.estruturas || [];

  return estruturas
    .filter((estrutura) => adminPreview || estrutura.ativo !== false)
    .map((estrutura) => ({
      ...estrutura,
      itens: (estrutura.itens || [])
        .filter((it) => adminPreview || it.publicado !== false)
        .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0)),
    }))
    .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
}, [data, adminPreview]);

  const allItens = useMemo(
    () => estruturasOrdenadas.flatMap((estrutura) => estrutura.itens || []),
    [estruturasOrdenadas]
  );

  useEffect(() => {
    const videosSemThumb = allItens.filter((it) => {
      const isVideo = ["VIDEO", "AULA"].includes(String(it.tipo).toUpperCase());
      return isVideo && it.publicado !== false && !it.thumbUrl && !!it.videoUrl;
    });

    videosSemThumb.forEach((it) => {
      if (thumbFromVideo[it.id]) return;
      gerarThumbDoVideo(it.id, it.videoUrl!);
    });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allItens, thumbFromVideo]);

  const concluIds = useMemo(() => new Set(data?.viewer?.progresso?.concluidos || []), [data]);

  // ETAPA 22 — Próximo item pendente da metodologia
  const proximoItemPendente = useMemo(() => {
    for (const estrutura of estruturasOrdenadas) {
      for (const item of estrutura.itens ?? []) {
        if (!concluIds.has(String(item.id))) {
          return {
            estruturaId: estrutura.id,
            itemId: item.id,
            titulo: item.titulo,
          };
        }
      }
    }

    return null;
  }, [estruturasOrdenadas, concluIds]);

  function continuarMetodologia() {
    if (!data?.viewer?.temAcesso && !adminPreview) {
      toast.error("Você não possui acesso a esta metodologia.");
      return;
    }

    if (!proximoItemPendente) {
      toast.success("Todos os itens da metodologia foram concluídos!");
      return;
    }

    const elemento = document.getElementById(
      `metodologia-item-${proximoItemPendente.itemId}`
    );

    if (!elemento) {
      toast.error("Não foi possível localizar o próximo item.");
      return;
    }

    elemento.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }

  const totalItens = allItens.length;
  const totalConcluidos = useMemo(() => {
    if (!data) return 0;

    const idsItensDaTela = new Set(allItens.map((it) => String(it.id)));
    const concluidos = data.viewer?.progresso?.concluidos || [];

    return concluidos.filter((id) => idsItensDaTela.has(String(id))).length;
  }, [data, allItens]);

  const pct = totalItens > 0
    ? Math.round((totalConcluidos / totalItens) * 100)
    : 0;
  const metodologiaCompleta = pct >= 100;
  const metodologiaAvulsaGratuita =
    isAvulsa &&
    data?.precoAssinaturaMensal != null &&
    Number(data.precoAssinaturaMensal) === 0;
  const jaAvaliou = !!data?.viewer?.minhaAvaliacao;

  async function assinarMetodologia() {
    const returnTo =
      `${window.location.pathname}` +
      `${window.location.search}`;

    if (
      !requireAuth({
        title:
          "Entre para continuar",
        message:
          "Crie sua conta ou entre para assinar esta metodologia.",
        returnTo,
      })
    ) {
      return;
    }

    if (!data || !id) return;

    const motivo = String(data.viewer?.motivoBloqueio || "");
    if (motivo === "JA_ASSINADA") {
      navigate(adminPreview ? "/admin" : "/learning")
      return;
    }

    if (
      isAvulsa &&
      !data.viewer.temAcesso &&
      Number(data.precoAssinaturaMensal) > 0
    ) {
      navigate(
        `/pagamentos?planoId=${encodeURIComponent(
          `METODOLOGIA_AVULSA:${id}`
        )}&redirect=${encodeURIComponent(
          `/learning/${id}?origem=avulsa`
        )}`
      );

      return;
    }

    if (
      !data.viewer.podeAssinarAgora &&
      !(
        isAvulsa &&
        data.precoAssinaturaMensal != null &&
        Number(data.precoAssinaturaMensal) === 0
      )
    ) {
        const motivo = String(data.viewer?.motivoBloqueio || "");
        const label =
        data.viewer?.isAssinante
            ? "✅ Assinada"
            : (motivo === "LIMITE_METODOLOGIAS" || motivo === "JA_ESCOLHIDA_NO_MES")
            ? "Ver minhas metodologias"
            : (motivo === "PRECISA_LEARNING" || motivo === "PRECISA_PAGAR")
                ? "Ativar Learning"
                : "Assinar metodologia";

        if (
          motivo ===
            "PRECISA_LEARNING" ||
          motivo ===
            "PRECISA_PAGAR"
        ) {
          navigate(
            `/pagamentos?produto=learning&redirect=${encodeURIComponent(
              `/learning/${id}`
            )}`
          );

          return;
        }

        if (motivo === "PRECISA_PAGAR_AVULSA") {
          navigate(
            `/pagamentos?planoId=${encodeURIComponent(
              `METODOLOGIA_AVULSA:${id}`
            )}&redirect=${encodeURIComponent(
              `/learning/${id}?origem=avulsa`
            )}`
          );
          return;
        }

        if (motivo === "LIMITE_METODOLOGIAS" || motivo === "JA_ESCOLHIDA_NO_MES") {
        toast.error("Você já atingiu o limite de metodologias do seu plano neste ciclo.");
        navigate(adminPreview ? "/admin" : "/learning")
        return;
        }

        navigate("/pagamentos");
        return;
    }

    try {
        setBusy(true);

        const r = await fetch(
          `${API.BASE_URL}/api/metodologias/${id}/assinar${isAvulsa ? "?origem=avulsa" : ""}`,
          {
            method: "POST",
            headers,
          }
        );

        const j = await r.json().catch(() => ({}));

        if (!r.ok) {
        if (
          j?.code ===
            "PRECISA_PAGAR" ||
          j?.code ===
            "PRECISA_LEARNING"
        ) {
          navigate(
            `/pagamentos?produto=learning&redirect=${encodeURIComponent(
              `/learning/${id}`
            )}`
          );

          return;
        }

        if (
          j?.code ===
            "LIMITE_METODOLOGIAS" ||
          j?.code ===
            "LIMITE_LEARNING_ATINGIDO"
        ) {
            toast.error(j?.message || "Você já atingiu o limite do seu plano.");
            navigate(adminPreview ? "/admin" : "/learning")
            return;
        }

        toast.error(j?.message || "Não foi possível assinar");
        return;
        }

        toast.success("✅ Metodologia adicionada em 'Minhas Metodologias'!");
        navigate(adminPreview ? "/admin" : "/learning")
    } catch (e) {
        console.error(e);
        toast.error("Erro ao assinar");
    } finally {
        setBusy(false);
    }
    }

    function getItemImage(
      it: MetodologiaEstruturaItem,
      thumbFromVideo: Record<string, string>
    ) {
      const tipoUpper = String(it.tipo || "").toUpperCase();

      if (tipoUpper === "VIDEO" || tipoUpper === "AULA") {
        return normalizeMediaUrl(it.thumbUrl || thumbFromVideo[it.id] || null) || AVATAR_FALLBACK;
      }

      if (tipoUpper === "MATERIAL") {
        return normalizeMediaUrl(it.thumbUrl || null) || AVATAR_FALLBACK;
      }

      if (tipoUpper === "TREINO") {
        return normalizeMediaUrl(it.treinoProgramado?.imagemUrl || null) || AVATAR_FALLBACK;
      }

      if (tipoUpper === "DESAFIO") {
        return normalizeMediaUrl(it.thumbUrl || null) || AVATAR_FALLBACK;
      }

      return AVATAR_FALLBACK;
    }

  function bloquearAcao(): boolean {
    return !data?.viewer?.temAcesso;
  }

  function getAulaEventoHref(it: MetodologiaEstruturaItem) {
    const aulaId = it.aulaAoVivo?.id;
    if (!aulaId) return "";

    const texto = [
      it.titulo,
      it.descricao,
      it.aulaAoVivo?.titulo,
      it.aulaAoVivo?.descricao,
      data?.titulo,
    ]
      .filter(Boolean)
      .join(" ");

    const origem = isAvulsa ? "avulsa" : "learning";

    if (isSalaCopaText(texto)) {
      return (
        `/learning/evento/sala-copa` +
        `?aulaId=${encodeURIComponent(aulaId)}` +
        `&origem=${encodeURIComponent(origem)}` +
        `&metodologiaId=${encodeURIComponent(data?.id || "")}`
      );
    }

    return `/learning/evento/${encodeURIComponent(aulaId)}`;
  }

  if (loading) return <div className="p-6">Carregando metodologia...</div>;
  if (!data) return <div className="p-6">Metodologia não encontrada.</div>;

  const rating = Number(data.mediaAvaliacao ?? 0);
  const reviews = Number(data.totalReviews ?? 0);
  const pontosTotal = Number(data.pontosTotal ?? 0);
  const assinaturas = Number(data.totalAssinantes ?? 0);
  const capaHeader = normalizeMediaUrl(data.capaUrl) || AVATAR_FALLBACK;
  const podeEditarMetodologia = !!data?.viewer?.isOwner;

  return (
    <div className="max-w-6xl mx-auto p-3 sm:p-4 xl:p-8">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={
            handleVoltar
          }
          className="inline-flex items-center justify-center w-12 h-12 rounded-full border border-[#216c43] text-[#216c43] bg-white"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() =>
            setShareOpen(
              true
            )
          }
          className="
            inline-flex
            h-11
            items-center
            justify-center
            gap-2
            rounded-xl
            border
            border-green-700
            bg-white
            px-4
            font-semibold
            text-green-800
            hover:bg-green-50
          "
        >
          <Share2 className="h-4 w-4" />
          Compartilhar
        </button>
      </div>

      <div className="mt-4 rounded-2xl border bg-white p-4 sm:p-5 xl:p-6 shadow-sm overflow-hidden">
        <div className="flex flex-col xl:flex-row xl:items-start gap-5">
          <div className="w-full xl:w-[360px] shrink-0">
            <CoverImage
              src={capaHeader}
              alt={data.titulo}
              pasta="metodologias"
              className="
                w-full
                aspect-[16/9]
                max-h-[280px]
                rounded-2xl
                border
                object-cover
                bg-white
              "
            />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start gap-2">
                  <span className="px-2 py-1 rounded-full text-[11px] font-semibold border bg-white shrink-0">
                    {String(data.publicoAlvo ?? "AMBOS")}
                  </span>

                  <h1
                    className="
                      min-w-0
                      flex-1
                      text-xl
                      sm:text-2xl
                      font-bold
                      leading-snug
                      break-words
                      [overflow-wrap:anywhere]
                    "
                  >
                    {data.titulo}
                  </h1>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600">
                  <Stars value={rating} />
                  <span className="font-semibold text-gray-800">
                    {rating.toFixed(1)}
                  </span>
                  <span>
                    ({reviews})
                  </span>
                  <span className="hidden sm:inline text-gray-400">•</span>
                  <span className="w-full xl:w-auto text-gray-700">
                    <b>{assinaturas}</b> assinaturas
                  </span>
                </div>

                <div className="mt-2 text-sm text-gray-700 space-y-1">
                <div>
                  {data.estruturaTipo === "MODULO"
                    ? `${estruturasOrdenadas.length} módulos`
                    : `${estruturasOrdenadas.length} trilhas`}
                </div>

                <div>
                    + <b>{pontosTotal}</b> pts no total
                </div>

                {data.criadorNome ? (
                    <div>
                    Criado por: <b>{data.criadorNome}</b>
                    </div>
                ) : null}
                </div>
                {data.descricao ? (
                  <p className="mt-3 text-sm text-gray-600">{data.descricao}</p>
                ) : null}
              </div>

              {podeEditarMetodologia ? (
                <div className="flex flex-col items-stretch xl:items-end gap-2 w-full xl:w-auto xl:max-w-[280px]">
                  <button
                    type="button"
                    onClick={() => {
                      navigate(
                        `/learning/create?id=${encodeURIComponent(data.id)}` +
                          `${isAvulsa ? "&origem=avulsa" : ""}`
                      );
                    }}
                    className="w-full xl:w-auto px-4 py-2 rounded-full bg-green-800 text-white font-semibold hover:bg-green-900"
                  >
                    Editar metodologia
                  </button>

                  <div className="text-xs text-gray-500 text-left sm:text-right">
                    Você é o criador desta metodologia e pode editar aulas, desafios e conteúdos.
                  </div>
                </div>
              ) : !adminPreview ? (
                <div className="flex flex-col items-stretch xl:items-end gap-2 w-full xl:w-auto xl:max-w-[280px]">
                  <button
                    disabled={busy || !!data?.viewer?.temAcesso}
                    onClick={assinarMetodologia}
                    className="w-full xl:w-auto px-4 py-2 rounded-full bg-green-800 text-white font-semibold hover:bg-green-900 disabled:opacity-60"
                  >
                    {(() => {
                      const motivo = String(data.viewer?.motivoBloqueio || "");

                      if (data.viewer?.temAcesso) {
                        return data.viewer?.assinaturaTipo === "AVULSA"
                          ? "✅ Metodologia avulsa ativa"
                          : "✅ Metodologia no Learning";
                      }

                      if (metodologiaAvulsaGratuita)
                        return "Adquirir metodologia";

                      if (motivo === "PRECISA_PAGAR_AVULSA")
                        return "Comprar metodologia";
                      if (motivo === "PRECISA_LEARNING" || motivo === "PRECISA_PAGAR") return "Ativar Learning";
                      if (motivo === "LIMITE_METODOLOGIAS" || motivo === "JA_ESCOLHIDA_NO_MES") {
                        return "Ver minhas metodologias";
                      }

                      return isAvulsa
                        ? metodologiaAvulsaGratuita
                          ? "Adquirir metodologia"
                          : "Comprar metodologia"
                        : "Ativar Learning";
                    })()}
                  </button>

                  {(!data.viewer?.isAssinante || !data.viewer?.temAcesso) && (
                    <div className="text-xs text-gray-500 text-left sm:text-right">
                      {(() => {
                        const motivo = String(data.viewer?.motivoBloqueio || "");

                        if (motivo === "PRECISA_LEARNING" || motivo === "PRECISA_PAGAR") {
                          return "Para acessar esta metodologia, você precisa ter um plano Learning ativo e selecionar esta metodologia dentro do limite mensal do seu plano.";
                        }

                        if (motivo === "LIMITE_METODOLOGIAS" || motivo === "JA_ESCOLHIDA_NO_MES") {
                          return "Você já atingiu o limite de metodologias Learning do seu plano neste ciclo. Vá para 'Minhas metodologias' para revisar suas escolhas.";
                        }

                        if (motivo === "PRECISA_PAGAR_AVULSA") {
                          return "Para acessar esta metodologia, você precisa comprar esta metodologia avulsa especificamente. Ela não entra no plano Learning.";
                        }

                        return isAvulsa
                          ? metodologiaAvulsaGratuita
                            ? "Esta metodologia é gratuita. Clique em Adquirir metodologia para adicioná-la à sua conta."
                            : "Esta metodologia avulsa requer uma compra para liberar o acesso."
                          : "Esta metodologia Learning requer um plano Learning compatível.";
                      })()}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {adminPreview && (
              <div className="mt-3 flex flex-col items-stretch sm:items-end gap-2 w-full sm:w-auto">
                <span className="px-4 py-2 rounded-full bg-slate-100 text-slate-700 font-semibold">
                  Visualização administrativa
                </span>
                <div className="text-xs text-gray-500 text-left sm:text-right max-w-full sm:max-w-[240px]">
                  Como administrador, você pode visualizar todos os conteúdos desta metodologia.
                </div>
              </div>
            )}

            <div className="mt-4">
              <div className="flex items-center justify-between text-xs text-gray-600">
                <span>
                  {totalConcluidos}/{totalItens} concluídos
                </span>
                <span>{pct}%</span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-gray-100 overflow-hidden">
                <div className="h-full bg-green-700" style={{ width: `${pct}%` }} />
              </div>
              {data.viewer.temAcesso &&
                proximoItemPendente &&
                totalConcluidos > 0 && (
                  <button
                    type="button"
                    onClick={continuarMetodologia}
                    className="mt-4 flex w-full items-center justify-between gap-3 rounded-xl bg-green-800 px-4 py-3 text-left text-white transition hover:bg-green-900"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-bold">
                        Continuar metodologia
                      </span>

                      <span className="mt-1 block truncate text-xs text-green-100">
                        Próximo: {proximoItemPendente.titulo}
                      </span>
                    </span>

                    <span className="shrink-0 text-xl">
                      →
                    </span>
                  </button>
                )}
            </div>

            <div className="mt-4">
              <button
                disabled={!data.viewer.temAcesso || !metodologiaCompleta || jaAvaliou}
                onClick={() => {
                    if (!data.viewer.temAcesso) return;

                    if (!metodologiaCompleta) {
                      toast.error("Conclua todos os itens obrigatórios para finalizar a metodologia.");
                      return;
                    }

                    const pontos = Number(data.pontosTotal || 0);

                    const partes: string[] = [
                      `Você concluiu a metodologia e ganhou ${pontos} pontos!`,
                    ];

                    if (data.geraBadge && data.geraCertificado) {
                      partes.push("Você também ganhou uma badge e um certificado.");
                    } else if (data.geraBadge) {
                      partes.push("Você também ganhou uma badge.");
                    } else if (data.geraCertificado) {
                      partes.push("Você também ganhou um certificado.");
                    }

                    toast.error(partes.join(" "));

                    const temRecompensa = data.geraBadge || data.geraCertificado;

                    navigate(
                      `/learning/avaliar?metodologiaId=${encodeURIComponent(data.id)}` +
                        `${isAvulsa ? "&origem=avulsa" : ""}` +
                        `${adminPreview ? "&from=admin" : ""}` +
                        `${temRecompensa ? "&reward=1" : ""}`
                    );
                  }}
                className={`w-full h-12 rounded-xl font-semibold text-white ${
                  !data.viewer.temAcesso || !metodologiaCompleta || jaAvaliou
                    ? "bg-gray-300 cursor-not-allowed"
                    : "bg-green-800 hover:bg-green-900"
                }`}
              >
                {jaAvaliou
                  ? "Metodologia já avaliada"
                  : metodologiaCompleta
                    ? "Finalizar metodologia"
                    : "Conclua todos os itens"}
              </button>

              {!metodologiaCompleta && (
                <div className="mt-2 text-xs text-gray-500">
                  Conclua todos os itens da metodologia para liberar o botão.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-6 space-y-4">
        {estruturasOrdenadas.map((estrutura, estruturaIndex) => (
          <div key={estrutura.id} className="rounded-2xl border bg-white p-4 shadow-sm">
           <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <div className="font-semibold text-gray-900">
                  {estrutura.tipo === "MODULO"
                    ? `Módulo ${estruturaIndex + 1}`
                    : `Trilha ${estruturaIndex + 1}`}
                </div>
              </div>

              <div className="text-sm text-gray-600 break-words">{estrutura.titulo}</div>

                {estrutura.objetivo ? (
                  <div className="mt-1 text-sm text-gray-500">{estrutura.objetivo}</div>
                ) : null}

                {(estrutura.dataInicioCalculada || estrutura.dataFimCalculada) && (
                  <div className="mt-2 flex flex-col gap-1 text-xs text-gray-600">
                    {estrutura.dataInicioCalculada ? (
                      <div>
                        <span className="font-medium">Início:</span>{" "}
                        {formatDateBR(estrutura.dataInicioCalculada)}
                      </div>
                    ) : null}

                    {estrutura.dataFimCalculada ? (
                      <div>
                        <span className="font-medium">Prazo final:</span>{" "}
                        {formatDateBR(estrutura.dataFimCalculada)}
                      </div>
                    ) : null}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-gray-600">
                  {estrutura.duracaoSemanas ? (
                    <span className="px-2 py-1 rounded-full border bg-gray-50">
                      {estrutura.duracaoSemanas} semanas
                    </span>
                  ) : null}

                  {estrutura.treinosPorSemana ? (
                    <span className="px-2 py-1 rounded-full border bg-gray-50">
                      {estrutura.treinosPorSemana} por semana
                    </span>
                  ) : null}

                  {estrutura.modoExecucao ? (
                    <span className="px-2 py-1 rounded-full border bg-gray-50">
                      {String(estrutura.modoExecucao).replaceAll("_", " ")}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="text-xs text-gray-600 sm:whitespace-nowrap pt-1">
                {estrutura.itens.filter((i) => concluIds.has(i.id)).length}/{estrutura.itens.length} concluídos
              </div>
            </div>

            <div className="mt-3 space-y-3">
              {estrutura.itens.map((it) => {
                const tipoUpper = String(it.tipo || "").toUpperCase();
                const isAulaAoVivo = tipoUpper === "AULA_AO_VIVO";
                const isVideo = tipoUpper === "VIDEO" || tipoUpper === "AULA";
                const isMaterial = tipoUpper === "MATERIAL";
                const isTreino = tipoUpper === "TREINO";
                const isDesafio = tipoUpper === "DESAFIO";
                const aulaHref = isAulaAoVivo ? getAulaEventoHref(it) : "";
                const concluido = concluIds.has(it.id);
                const locked = !adminPreview && !data.viewer.temAcesso;
                const thumbRaw = isVideo
                  ? (it.thumbUrl || thumbFromVideo[it.id] || null)
                  : isMaterial
                  ? (it.thumbUrl || null)
                  : isTreino
                  ? (it.treinoProgramado?.imagemUrl || null)
                  : isDesafio
                  ? (it.thumbUrl || null)
                  : null;

                const imgSrc = getItemImage(it, thumbFromVideo);
                const pontosItem = Number(
                  it?.pontos ??
                    (String(it?.tipo || "").toUpperCase() === "TREINO"
                      ? it?.treinoProgramado?.pontuacao
                      : 0) ??
                    0
                );

                return (
                  <div
                    key={it.id}
                    id={`metodologia-item-${it.id}`}
                    className="rounded-xl border p-3 flex gap-3 items-start scroll-mt-24"
                  >
                    <CoverImage
                      src={imgSrc}
                      alt={it.titulo}
                      pasta="metodologias"
                      className="h-14 w-20 sm:h-16 sm:w-28 rounded-lg border flex-shrink-0"
                    />

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-gray-900 text-sm sm:text-base leading-snug break-words">
                            {it.titulo}
                          </div>

                          {it.descricao ? (
                            <div className="mt-1 text-xs sm:text-sm text-gray-600 leading-snug break-words line-clamp-3 sm:line-clamp-2">
                              {it.descricao}
                            </div>
                          ) : null}

                          {isAulaAoVivo && it.aulaAoVivo?.dataInicio ? (
                            <div className="mt-1 text-xs text-green-900/70">
                              <span className="font-semibold">Ao vivo:</span>{" "}
                              {formatDateTimeBR(it.aulaAoVivo.dataInicio)}
                              {it.aulaAoVivo.dataFim ? (
                                <>
                                  {" "}
                                  até {formatDateTimeBR(it.aulaAoVivo.dataFim)}
                                </>
                              ) : null}
                            </div>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-[#d8c9a7] bg-[#f6f1e4] text-[#a76500] text-xs sm:text-sm px-2 sm:px-3 py-1 whitespace-nowrap">
                            + {pontosItem} pts
                          </span>

                          {concluido ? (
                            <span className="px-2 py-1 rounded-full text-xs border bg-emerald-50 text-emerald-800 inline-flex items-center gap-1 whitespace-nowrap">
                              <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              Concluído
                            </span>
                          ) : locked ? (
                            <span className="px-2 py-1 rounded-full text-xs border bg-gray-50 text-gray-700 inline-flex items-center gap-1 whitespace-nowrap">
                              <Lock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              Bloqueado
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div className="text-xs text-gray-500 min-h-[16px]">
                          {isVideo && it.duracaoMin ? `${it.duracaoMin} min` : ""}
                        </div>

                        <div className="flex flex-wrap justify-end gap-2">
                          {isAulaAoVivo && (
                            <button
                              disabled={locked || !aulaHref}
                              className="px-3 py-2 rounded-lg bg-green-800 text-white text-xs sm:text-sm font-semibold hover:bg-green-900 disabled:opacity-60"
                              onClick={() => {
                                if (locked || !aulaHref) return;
                                navigate(aulaHref);
                              }}
                            >
                              Ver aula
                            </button>
                          )}

                          {isVideo && (
                            <button
                              disabled={locked}
                              className="px-3 py-2 rounded-lg bg-green-800 text-white text-xs sm:text-sm font-semibold hover:bg-green-900 disabled:opacity-60"
                              onClick={() => {
                                if (locked) return;
                                videoConcluindoRef.current = false;
                                maxTimeRef.current = 0;
                                playerEstruturaIdRef.current = estrutura.id;
                                playerItemIdRef.current = it.id;
                                videoFinalizadoRef.current = false;
                                setVideoConcluindo(false);
                                setMaxTime(0);
                                setPlayerItem(it as any);
                                setPlayerEstruturaId(estrutura.id);
                                setPlayerOpen(true);
                                setVideoPercentual(null);
                                setVideoMensagem(null);
                              }}
                            >
                              {concluido ? "Ver novamente" : "Assistir"}
                            </button>
                          )}

                          {isTreino && (
                            <button
                              disabled={locked}
                              className="px-3 py-2 rounded-lg bg-green-800 text-white text-xs sm:text-sm font-semibold hover:bg-green-900 disabled:opacity-60"
                              onClick={() => {
                                if (locked) return;
                                if (!it.treinoProgramadoId) {
                                  toast.error("Este item não possui treino vinculado.");
                                  return;
                                }

                                navigate(
                                  `/treinos/metodologia` +
                                    `?treinoProgramadoId=${encodeURIComponent(it.treinoProgramadoId)}` +
                                    `&metodologiaId=${encodeURIComponent(data.id)}` +
                                    `&estruturaId=${encodeURIComponent(estrutura.id)}` +
                                    `&metodologiaItemId=${encodeURIComponent(it.id)}` +
                                    `${isAvulsa ? `&origem=avulsa` : ""}` +
                                    `${adminPreview ? `&from=admin` : ""}`
                                );
                              }}
                            >
                              {concluido ? "Treino enviado" : "Iniciar"}
                            </button>
                          )}

                          {isMaterial && (
                            <button
                              disabled={locked}
                              className="px-3 py-2 rounded-lg bg-green-800 text-white text-xs sm:text-sm font-semibold hover:bg-green-900 disabled:opacity-60"
                              onClick={async () => {
                                if (locked) return;

                                const url = normalizeMediaUrl(it.arquivoUrl || it.materialUrl) || "#";
                                window.open(url, "_blank", "noopener,noreferrer");

                                await concluirItem(estrutura.id, it.id);
                              }}
                            >
                              {concluido ? "Concluído" : "Abrir material"}
                            </button>
                          )}

                          {isDesafio && (
                            <button
                              disabled={locked}
                              className="px-3 py-2 rounded-lg bg-green-800 text-white text-xs sm:text-sm font-semibold hover:bg-green-900 disabled:opacity-60"
                              onClick={() => {
                                if (locked) return;

                                navigate(
                                  `/submissao?desafioId=${it.id}` +
                                  `&metodologiaId=${data.id}` +
                                  `&estruturaId=${estrutura.id}` +
                                  `&metodologiaItemId=${it.id}` +
                                  `&tipo=desafio` +
                                  `${isAvulsa ? `&origemTipo=AVULSA` : ``}` +
                                  `${adminPreview ? `&from=admin` : ``}`
                                );
                              }}
                            >
                              {concluido ? "Ver submissão" : "Enviar submissão"}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {!data.viewer.temAcesso && !adminPreview && (
              <div className="mt-3 text-xs text-gray-500">
                * Assine para desbloquear os conteúdos desta metodologia.
              </div>
            )}
          </div>
        ))}
      </div>

      <PublicShareModal
        open={shareOpen}
        onClose={() =>
          setShareOpen(false)
        }
        titulo={data.titulo}
        path={PUBLIC_PATHS.metodologia(
          data.id
        )}
        destinatarioPapeis={
          papeisDestinoMetodologia(
            data.publicoAlvo
          )
        }
      />

      {playerOpen && playerItem && (
        <div className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-white rounded-2xl overflow-hidden shadow-lg">
            <div className="flex items-center justify-between p-3 border-b">
              <div className="font-semibold truncate">{playerItem.titulo}</div>
              <button
                className="px-3 py-1 rounded-lg border text-sm"
                onClick={() => {
                  videoRef.current?.pause();

                  setPlayerOpen(false);
                  setPlayerItem(null);
                  setPlayerEstruturaId(null);

                  playerEstruturaIdRef.current = null;
                  playerItemIdRef.current = null;

                  maxTimeRef.current = 0;
                  setMaxTime(0);
                }}
              >
                Fechar
              </button>
            </div>

            <div className="bg-black">
              <video
                ref={videoRef}
                src={normalizeMediaUrl(playerItem.videoUrl) || playerItem.videoUrl || ""}
                preload="metadata"
                controls
                playsInline
                className="w-full max-h-[70vh] cursor-pointer"
              />
            </div>

            <div className="p-3 space-y-2 text-xs text-gray-600">
              <div className="flex justify-between gap-2">
                <span className="font-semibold">
                  Progresso assistido
                </span>

                <span className="font-bold text-green-800">
                  {videoPercentual === null
                    ? "Calculando..."
                    : `${videoPercentual.toFixed(1)}%`}
                </span>
              </div>

              <div className="h-2 overflow-hidden rounded-full bg-gray-200">
                <div
                  className="h-full bg-green-700 transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(0, videoPercentual ?? 0))}%`,
                  }}
                />
              </div>

              {videoMensagem ? (
                <p
                  role="status"
                  className="rounded-lg bg-green-50 px-3 py-2 text-green-900"
                >
                  {videoMensagem}
                </p>
              ) : (
                <p>
                  Você pode pausar e avançar livremente.
                  Para receber pontos, assista pelo menos 90%
                  dos trechos distintos do vídeo.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}