// client/src/pages/learning/live-studio.tsx
import { toast } from "@/lib/toast";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  Camera,
  CameraOff,
  Mic,
  MicOff,
  MonitorUp,
  Radio,
  Send,
  Square,
  Video,
  Trash2,
  MoreHorizontal,
  Users,
  MessageCircle,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Copy,
} from "lucide-react";
import { API } from "@/config.js";
import Avatar from "../../components/shared/Avatar";

type AulaAoVivoStatus = "AGENDADA" | "AO_VIVO" | "FINALIZADA" | "CANCELADA";
type AulaAoVivoDetalhe = {
  id: string;
  titulo: string;
  descricao?: string | null;
  status: AulaAoVivoStatus;
  dataInicio: string;
  dataFim?: string | null;
  iniciouEm?: string | null;
  finalizouEm?: string | null;
  urlStream?: string | null;
  provedorStream?: string | null;
  videoGravadoUrl?: string | null;
  thumbUrl?: string | null;
  chatAtivo: boolean;
  gravacaoAtiva: boolean;
  replayDisponivel: boolean;
  totalMensagens?: number;
  totalParticipantes?: number;
  totalOnline?: number;
  contextoTipo?: string | null;
  metodologia?: {
    id: string;
    titulo: string;
    capaUrl?: string | null;
  } | null;
  metodologiaAvulsa?: {
    id: string;
    titulo: string;
    capaUrl?: string | null;
  } | null;
};

type ChatMessage = {
  id: string;
  usuarioId: string;
  usuario?: {
    nome?: string | null;
    foto?: string | null;
    tipo?: string | null;
  };
  mensagem: string;
  tipo?: "TEXTO" | "SISTEMA" | "ALERTA";
  criadoEm: string;
};

type BroadcastConfig = {
  ingestEndpoint: string;
  streamKey: string;
  playbackUrl?: string | null;
  sessaoId?: string;
  tokenSessao?: string;
  expiraEm?: string;
};

type SessaoTransmissaoEstudio = {
  aulaId: string;
  sessaoId: string;
  tokenSessao: string;
  expiraEm: number;
  geracao: number;
  tokenAutenticacao: string;
};

function getToken() {
  return localStorage.getItem("token") || sessionStorage.getItem("token") || "";
}

function getUsuarioIdAtual() {
  return String(
    localStorage.getItem("usuarioId") ||
      sessionStorage.getItem("usuarioId") ||
      ""
  ).trim();
}

function formatarDataHora(value?: string | null) {
  if (!value) return "Sem data";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data inválida";

  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatarHora(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getAulaIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get("aulaId") || params.get("id") || "";
}

function normalizarIvsIngestEndpoint(value?: string | null) {
  return String(value || "")
    .trim()
    .replace(/^rtmps?:\/\//i, "")
    .replace(/:443\/app\/?$/i, "")
    .replace(/\/app\/?$/i, "")
    .replace(/\/$/i, "")
    .trim();
}

const VIDEO_FULL_HD = {
  index: 0,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
};

export default function LearningLiveStudioPage() {
  const [, navigate] = useLocation();

  const previewRef = useRef<HTMLVideoElement | null>(null);
  const screenPreviewRef = useRef<HTMLVideoElement | null>(null);

  const cameraStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const consultandoEstudioRef = useRef(false);

  const conectarPreviewCamera =
    useCallback(
      (
        elemento:
          HTMLVideoElement | null
      ) => {
        previewRef.current =
          elemento;

        if (!elemento) {
          return;
        }

        const streamAtual =
          cameraStreamRef.current;

        if (!streamAtual) {
          elemento.srcObject =
            null;

          return;
        }

        if (
          elemento.srcObject !==
          streamAtual
        ) {
          elemento.srcObject =
            streamAtual;
        }

        void elemento
          .play()
          .catch((erro) => {
            console.warn(
              "[LIVE] Não foi possível iniciar o preview da câmera:",
              erro
            );
          });
      },
      []
    );

  const placeholderStreamRef = useRef<MediaStream | null>(null);
  const screenCanvasStreamRef = useRef<MediaStream | null>(null);

  const programCanvasStreamRef = useRef<MediaStream | null>(null);
  const programAnimationFrameRef = useRef<number | null>(null);

  const micTestStreamRef = useRef<MediaStream | null>(null);
  const micTestAudioContextRef = useRef<AudioContext | null>(null);
  const micTestAnimationFrameRef = useRef<number | null>(null);

  const micTestSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micTestGainRef = useRef<GainNode | null>(null);

  const liveMicAudioContextRef = useRef<AudioContext | null>(null);
  const liveMicSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const liveMicGainRef = useRef<GainNode | null>(null);
  const liveMicDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const liveMicProcessedStreamRef = useRef<MediaStream | null>(null);

  const [aulaId] = useState(() => getAulaIdFromUrl());
  const [aula, setAula] = useState<AulaAoVivoDetalhe | null>(null);
  const [loadingAula, setLoadingAula] = useState(true);
  const [estudioAutorizado, setEstudioAutorizado] =
    useState(false);

  const estudioAutorizadoRef = useRef(false);
  const estudioGeracaoRef = useRef(0);
  const estudioMontadoRef = useRef(true);

  const estudioAutorizadoAteRef = useRef(0);
  const inicioEmAndamentoRef = useRef(false);
  const finalizacaoEmAndamentoRef = useRef(false);
  const estudioSessaoInvalidadaRef = useRef(false);
  const broadcastClientRef = useRef<any>(null);

  const broadcastConectadoRef =
    useRef(false);

  const broadcastDesconectadoDesdeRef =
    useRef<number | null>(null);

  const sessaoTransmissaoRef =
    useRef<SessaoTransmissaoEstudio | null>(
      null
    );

  function obterSessaoTransmissaoAtual():
    SessaoTransmissaoEstudio | null {

    return sessaoTransmissaoRef.current;
  }

  const dispositivoTransmissaoRef =
    useRef("");

  const renovandoSessaoTransmissaoRef =
    useRef<string | null>(null);

  function obterDispositivoTransmissao() {
    if (!dispositivoTransmissaoRef.current) {
      dispositivoTransmissaoRef.current =
        crypto.randomUUID();
    }

    return dispositivoTransmissaoRef.current;
  }

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [
  apagandoMensagemId,
    setApagandoMensagemId,
  ] = useState<string | null>(null);

  const usuarioIdAtual = useMemo(
    () => getUsuarioIdAtual(),
    []
  );
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [selectedMicId, setSelectedMicId] = useState("");

  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [screenEnabled, setScreenEnabled] = useState(false);

  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);

  const [micStream, setMicStream] = useState<MediaStream | null>(null);

  const [usandoPlaceholderCamera, setUsandoPlaceholderCamera] = useState(false);

  const [broadcastClient, setBroadcastClient] = useState<any>(null);
  const [broadcastConfig, setBroadcastConfig] = useState<BroadcastConfig>({
    ingestEndpoint: "",
    streamKey: "",
    playbackUrl: "",
  });

  const [manualConfigOpen, setManualConfigOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);

  const [switchingDevice, setSwitchingDevice] = useState(false);

  const [micTestOpen, setMicTestOpen] = useState(false);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [micTestSelectedId, setMicTestSelectedId] = useState("");
  const [micTestError, setMicTestError] = useState<string | null>(null);
  const [micTestStarting, setMicTestStarting] = useState(false);

  const [micTestListening, setMicTestListening] = useState(false);

  const [micInputVolume, setMicInputVolume] = useState(70);
  const [micMonitorVolume, setMicMonitorVolume] = useState(45);

  const isLive =
    aula?.status === "AO_VIVO";

  const isFinished =
    aula?.status === "FINALIZADA";

  const transmitindoNesteEstudio =
    Boolean(broadcastClient) &&
    isLive &&
    !starting &&
    !stopping;

  const podeIniciarOuRetomar =
    aula?.status === "AGENDADA" ||
    aula?.status === "AO_VIVO";

  const isNativeApp =
    window.location.protocol === "capacitor:" ||
    window.location.protocol === "ionic:" ||
    (window.location.hostname === "localhost" && navigator.userAgent.includes("wv"));

  const userAgent = navigator.userAgent.toLowerCase();

  const isOpera =
    userAgent.includes("opr") ||
    userAgent.includes("opera");

  const isChrome =
    userAgent.includes("chrome") &&
    !userAgent.includes("opr") &&
    !userAgent.includes("opera");

  const isEdge = userAgent.includes("edg");

  const navegadorPossivelmenteIncompativel = isOpera || (!isChrome && !isEdge);

  const metodologiaTitulo =
    aula?.metodologia?.titulo ||
    aula?.metodologiaAvulsa?.titulo ||
    (
      aula?.contextoTipo === "CLUBE"
        ? "FootEra Clube"
        : aula?.contextoTipo === "ESCOLA"
          ? "FootEra Escolinha"
          : "FootEra Learning"
    );

  const viewerCount = aula?.totalOnline ?? 0;

  const liveBadge = useMemo(() => {
    if (!aula) return null;

    if (aula.status === "AO_VIVO") {
      return {
        label: "Ao vivo agora",
        className: "bg-red-50 text-red-700 border-red-200",
      };
    }

    if (aula.status === "AGENDADA") {
      return {
        label: `Agendada para ${formatarDataHora(aula.dataInicio)}`,
        className: "bg-amber-50 text-amber-700 border-amber-200",
      };
    }

    if (aula.status === "FINALIZADA") {
      return {
        label: "Live finalizada",
        className: "bg-slate-100 text-slate-700 border-slate-200",
      };
    }

    return {
      label: "Cancelada",
      className: "bg-slate-100 text-slate-700 border-slate-200",
    };
  }, [aula]);

  useEffect(() => {
    estudioMontadoRef.current = true;

    if (!aulaId) {
      setLoadingAula(false);
      return;
    }

    void carregarAula().then(() => {
      if (
        estudioMontadoRef.current &&
        estudioAutorizadoRef.current &&
        !estudioSessaoInvalidadaRef.current
      ) {
        void carregarMensagens();
      }
    });

    const interval = window.setInterval(() => {
      void carregarAula(false).then(() => {
        if (
          estudioMontadoRef.current &&
          estudioAutorizadoRef.current &&
          !estudioSessaoInvalidadaRef.current
        ) {
          void carregarMensagens(false);
        }
      });
    }, 8000);

    const verificarExpiracaoAutorizacao = () => {
      const sessao =
        sessaoTransmissaoRef.current;

      const sessaoExpirada =
        Boolean(
          sessao &&
          (
            Date.now() >=
              sessao.expiraEm ||

            sessao.geracao !==
              estudioGeracaoRef.current ||

            sessao.tokenAutenticacao !==
              getToken()
          )
        );

      const autorizacaoExpirada =
        estudioAutorizadoRef.current &&
        Date.now() >=
          estudioAutorizadoAteRef.current;

      if (
        sessaoExpirada ||
        autorizacaoExpirada
      ) {
        revogarAcessoEstudio();

        if (estudioMontadoRef.current) {
          setBroadcastError(
            "A autorização do estúdio expirou. " +
            "A transmissão foi interrompida por segurança."
          );
        }
      }
    };

    const intervaloAutorizacao =
      window.setInterval(
        verificarExpiracaoAutorizacao,
        1000
      );

    const intervaloRenovacaoSessao =
      window.setInterval(
        () => {
          void renovarSessaoTransmissaoEstudio();
        },

        8000
      );

    window.addEventListener(
      "offline",
      verificarExpiracaoAutorizacao
    );

    document.addEventListener(
      "visibilitychange",
      verificarExpiracaoAutorizacao
    );

    const tratarMudancaSessao = () => {
      estudioSessaoInvalidadaRef.current = true;

      revogarAcessoEstudio();
      setAula(null);
      setMessages([]);
      setBroadcastError(
        "Sua sessão ou perfil ativo foi alterado. " +
        "Abra novamente o estúdio para transmitir."
      );
    };

    const tratarMudancaStorage = (
      event: StorageEvent
    ) => {
      if (
        event.key === null ||
        [
          "token",
          "usuarioId",
          "activeContext",
          "tipoUsuario",
          "tipoUsuarioId",
        ].includes(event.key)
      ) {
        tratarMudancaSessao();
      }
    };

    window.addEventListener(
      "footera:auth-changed",
      tratarMudancaSessao
    );

    window.addEventListener(
      "storage",
      tratarMudancaStorage
    );

    const tratarSaidaPagina = () => {
      estudioGeracaoRef.current += 1;

      estudioAutorizadoRef.current =
        false;

      estudioAutorizadoAteRef.current =
        0;

      estudioSessaoInvalidadaRef.current =
        true;

      invalidarSessaoTransmissaoLocal();

      const client =
        broadcastClientRef.current;

      broadcastClientRef.current =
        null;

      if (client) {
        void pararBroadcastSeguro(client);
      }

      encerrarCapturasLocais();
    };

    window.addEventListener(
      "pagehide",
      tratarSaidaPagina
    );

    return () => {
      estudioMontadoRef.current = false;
      estudioAutorizadoRef.current = false;
      estudioGeracaoRef.current += 1;
      invalidarSessaoTransmissaoLocal();

      window.clearInterval(interval);

      window.clearInterval(intervaloAutorizacao);
      window.clearInterval(
        intervaloRenovacaoSessao
      );

      window.removeEventListener(
        "offline",
        verificarExpiracaoAutorizacao
      );

      window.removeEventListener(
        "pagehide",
        tratarSaidaPagina
      );

      document.removeEventListener(
        "visibilitychange",
        verificarExpiracaoAutorizacao
      );

      window.removeEventListener(
        "footera:auth-changed",
        tratarMudancaSessao
      );

      window.removeEventListener(
        "storage",
        tratarMudancaStorage
      );

      estudioAutorizadoAteRef.current = 0;

      const client = broadcastClientRef.current;

      broadcastClientRef.current = null;

      if (client) {
        void pararBroadcastSeguro(client);
      }

      encerrarCapturasLocais();
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aulaId]);

  useEffect(() => {
    if (liveMicGainRef.current) {
      liveMicGainRef.current.gain.value = micInputVolume / 100;
    }
  }, [micInputVolume]);

  useEffect(() => {
    if (micTestGainRef.current && micTestListening) {
      micTestGainRef.current.gain.value = micMonitorVolume / 100;
    }
  }, [micMonitorVolume, micTestListening]);

  useEffect(() => {
    if (!estudioAutorizado) {
      return;
    }

    void inicializarDispositivos();

    return () => {
      pararStream(cameraStreamRef.current);
      pararStream(micStreamRef.current);
      pararStream(screenStreamRef.current);
      pararStream(placeholderStreamRef.current);
      pararStream(screenCanvasStreamRef.current);
      pararProgramCanvasStream();
      pararAudioLiveProcessado();
      fecharTesteMicrofone();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estudioAutorizado]);

  useEffect(() => {
    const elemento =
      previewRef.current;

    const streamAtual =
      cameraStreamRef.current ||
      cameraStream;

    if (
      !elemento ||
      !streamAtual
    ) {
      return;
    }

    if (
      elemento.srcObject !==
      streamAtual
    ) {
      elemento.srcObject =
        streamAtual;
    }

    void elemento
      .play()
      .catch((erro) => {
        console.warn(
          "[LIVE] Falha ao atualizar preview da câmera:",
          erro
        );
      });
  }, [
    cameraStream,
    screenEnabled,
    cameraEnabled,
  ]);

  useEffect(() => {
    if (screenPreviewRef.current && screenStream) {
      screenPreviewRef.current.srcObject = screenStream;
      screenPreviewRef.current.play().catch(() => null);
    }
  }, [screenStream]);

  useEffect(() => {
    if (!isFinished) {
      return;
    }

    encerrarCapturasLocais();
    setBroadcastClient(
      null
    );
  }, [isFinished]);

  async function registrarPresenca(showError = false) {
    if (!aulaId) return;

    const token = getToken();
    if (!token) return;

    try {
      const res = await fetch(`${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/presenca`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const json = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(json?.message || "Erro ao registrar presença.");
      }

      setAula((prev) =>
        prev
          ? {
              ...prev,
              totalOnline:
                typeof json?.totalOnline === "number"
                  ? json.totalOnline
                  : prev.totalOnline,
              totalParticipantes:
                typeof json?.totalParticipantes === "number"
                  ? json.totalParticipantes
                  : prev.totalParticipantes,
            }
          : prev
      );
    } catch (e: any) {
      if (showError) {
        console.warn("[LIVE STUDIO] Falha ao registrar presença:", e?.message || e);
      }
    }
  }

  async function solicitarEncerramentoSessaoTransmissao(
    sessao: SessaoTransmissaoEstudio,
  ) {
    if (
      !sessao.aulaId ||
      !sessao.sessaoId ||
      !sessao.tokenSessao ||
      !sessao.tokenAutenticacao
    ) {
      return;
    }

    try {
      await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${sessao.aulaId}/sessao/encerrar`,
        {
          method: "POST",

          keepalive: true,

          headers: {
            "Content-Type":
              "application/json",

            Authorization:
              `Bearer ${sessao.tokenAutenticacao}`,
          },

          body: JSON.stringify({
            sessaoId:
              sessao.sessaoId,

            tokenSessao:
              sessao.tokenSessao,
          }),
        },
      );

    } catch {
      // Se a requisicao nao chegar ao servidor,
      // o prazo da sessao e o worker devem
      // recuperar a revogacao.
    }
  }

  function invalidarSessaoTransmissaoLocal() {
    const sessao =
      sessaoTransmissaoRef.current;

    sessaoTransmissaoRef.current =
      null;

    if (sessao) {
      void solicitarEncerramentoSessaoTransmissao(
        sessao
      );
    }
  }

  function exigirSessaoTransmissaoLocal(
    sessaoId?: string,
  ) {
    // Compatibilidade temporaria
    // com o fluxo legado.

    if (!sessaoId) {
      return;
    }

    const sessao =
      sessaoTransmissaoRef.current;

    if (
      !sessao ||

      sessao.sessaoId !==
        sessaoId ||

      sessao.geracao !==
        estudioGeracaoRef.current ||

      sessao.tokenAutenticacao !==
        getToken() ||

      Date.now() >=
        sessao.expiraEm
    ) {
      revogarAcessoEstudio();

      throw new Error(
        "A sessão de transmissão expirou ou foi revogada."
      );
    }
  }

  useEffect(() => {
    const intervalo =
      window.setInterval(() => {
        const client =
          broadcastClientRef.current;

        if (
          !client ||
          !estudioMontadoRef.current ||
          !broadcastConectadoRef.current
        ) {
          return;
        }

        const desde =
          broadcastDesconectadoDesdeRef.current;

        if (
          desde === null ||
          Date.now() - desde < 15000
        ) {
          return;
        }

        broadcastConectadoRef.current =
          false;

        broadcastDesconectadoDesdeRef.current =
          null;

        invalidarSessaoTransmissaoLocal();

        broadcastClientRef.current =
          null;

        setBroadcastClient(null);

        setBroadcastConfig({
          ingestEndpoint: "",
          streamKey: "",
          playbackUrl: "",
        });

        void pararBroadcastSeguro(client);

        setBroadcastError(
          "A conexão com a transmissão foi interrompida. Verifique sua internet antes de tentar transmitir novamente."
        );

      }, 1000);

    return () => {
      window.clearInterval(intervalo);
    };
  }, []);

  async function renovarSessaoTransmissaoEstudio() {
    const sessao =
      sessaoTransmissaoRef.current;

    if (
      !sessao ||

      renovandoSessaoTransmissaoRef.current ===
        sessao.sessaoId
    ) {
      return;
    }

    if (
      !estudioMontadoRef.current ||

      estudioSessaoInvalidadaRef.current ||

      !estudioAutorizadoRef.current ||

      sessao.geracao !==
        estudioGeracaoRef.current ||

      sessao.tokenAutenticacao !==
        getToken() ||

      Date.now() >= sessao.expiraEm
    ) {
      revogarAcessoEstudio();
      return;
    }

    renovandoSessaoTransmissaoRef.current =
      sessao.sessaoId;

    const controlador =
      new AbortController();

    const inicioRequisicao =
      Date.now();

    const timeout =
      window.setTimeout(
        () => controlador.abort(),
        5000
      );

    try {
      const res =
        await fetch(
          `${API.BASE_URL}/api/aulas-ao-vivo/${sessao.aulaId}/sessao/renovar`,
          {
            method: "POST",

            cache: "no-store",

            signal:
              controlador.signal,

            headers: {
              "Content-Type":
                "application/json",

              Authorization:
                `Bearer ${sessao.tokenAutenticacao}`,
            },

            body: JSON.stringify({
              sessaoId:
                sessao.sessaoId,

              tokenSessao:
                sessao.tokenSessao,
            }),
          }
        );

      const json =
        await res.json().catch(
          () => ({})
        );

      const atual =
        sessaoTransmissaoRef.current;

      if (
        !atual ||

        atual.sessaoId !==
          sessao.sessaoId ||

        atual.geracao !==
          sessao.geracao ||

        sessao.geracao !==
          estudioGeracaoRef.current ||

        !estudioMontadoRef.current
      ) {
        return;
      }

      if (
        !estudioAutorizadoRef.current ||

        estudioSessaoInvalidadaRef.current ||

        sessao.tokenAutenticacao !==
          getToken() ||

        Date.now() >= atual.expiraEm
      ) {
        revogarAcessoEstudio();
        return;
      }

      if (!res.ok) {
        revogarAcessoEstudio();

        setBroadcastError(
          json?.message ||
          "A autorização da transmissão foi revogada."
        );

        return;
      }

      const novaExpiracao =
        Math.min(
          Date.parse(
            String(json?.expiraEm ?? "")
          ),

          inicioRequisicao + 30_000
        );

      if (
        json?.ok !== true ||

        !Number.isFinite(
          novaExpiracao
        ) ||

        novaExpiracao <= Date.now()
      ) {
        revogarAcessoEstudio();

        setBroadcastError(
          "Não foi possível renovar a autorização da transmissão."
        );

        return;
      }

      sessaoTransmissaoRef.current = {
        ...atual,

        expiraEm:
          novaExpiracao,
      };

    } catch {
      const atual =
        sessaoTransmissaoRef.current;

      if (
        atual?.sessaoId ===
          sessao.sessaoId &&

        atual.geracao ===
          sessao.geracao &&

        Date.now() >=
          atual.expiraEm
      ) {
        revogarAcessoEstudio();

        if (estudioMontadoRef.current) {
          setBroadcastError(
            "A conexão com o servidor foi perdida. A transmissão foi interrompida."
          );
        }
      }

      // Uma falha temporaria de rede nao
      // aumenta o prazo da autorizacao.

    } finally {
      window.clearTimeout(timeout);

      if (
        renovandoSessaoTransmissaoRef.current ===
          sessao.sessaoId
      ) {
        renovandoSessaoTransmissaoRef.current =
          null;
      }
    }
  }

  function revogarAcessoEstudio() {
    invalidarSessaoTransmissaoLocal();

    estudioAutorizadoRef.current = false;
    estudioAutorizadoAteRef.current = 0;
    estudioGeracaoRef.current += 1;

    setEstudioAutorizado(false);

    setBroadcastConfig({
      ingestEndpoint: "",
      streamKey: "",
      playbackUrl: "",
    });

    const client = broadcastClientRef.current;

    broadcastClientRef.current = null;

    if (client) {
      void pararBroadcastSeguro(client);
    }

    setBroadcastClient(null);

    encerrarCapturasLocais();
  }

  async function carregarAula(showLoading = true) {
    if (
      estudioSessaoInvalidadaRef.current ||
      !estudioMontadoRef.current ||
      consultandoEstudioRef.current
    ) {
      return;
    }

    consultandoEstudioRef.current = true;

    const geracaoConsulta =
      estudioGeracaoRef.current;

    const controlador = new AbortController();

    const timeoutConsulta = window.setTimeout(
      () => controlador.abort(),
      10000
    );

    try {
      if (showLoading) setLoadingAula(true);

      const token = getToken();

      const res = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}`,
        {
          cache: "no-store",

          signal: controlador.signal,

          headers: token
            ? { Authorization: `Bearer ${token}` }
            : {},
        }
      );

      const json = await res.json().catch(() => ({}));

      if (
        estudioSessaoInvalidadaRef.current ||
        !estudioMontadoRef.current ||
        geracaoConsulta !== estudioGeracaoRef.current
      ) {
        return;
      }

      if (!res.ok) {
        if (
          res.status === 401 ||
          res.status === 403 ||
          res.status === 404
        ) {
          revogarAcessoEstudio();
          setAula(null);
        }

        throw new Error(
          json?.message || "Erro ao carregar aula ao vivo."
        );
      }

      const item = json?.item || json?.aula || json;

      if (json?.isOwner !== true) {
        revogarAcessoEstudio();
        setAula(null);

        throw new Error(
          "Você não possui autorização para acessar este estúdio."
        );
      }

      setAula(item);

      const podeUtilizarDispositivos =
        item.status === "AGENDADA" ||
        item.status === "AO_VIVO";

      if (!podeUtilizarDispositivos) {
        revogarAcessoEstudio();
        return;
      }

      estudioAutorizadoAteRef.current =
        Date.now() + 20_000;

      estudioAutorizadoRef.current = true;

      setEstudioAutorizado(true);

      setBroadcastConfig((prev) => ({
        ingestEndpoint:
          prev.ingestEndpoint ||
          item?.ingestEndpoint ||
          item?.ivsIngestEndpoint ||
          "",
        streamKey: prev.streamKey || "",
        playbackUrl: prev.playbackUrl || item?.urlStream || "",
      }));
    } catch (e: any) {
      if (
        estudioMontadoRef.current &&
        geracaoConsulta === estudioGeracaoRef.current
      ) {
        if (
          estudioAutorizadoRef.current &&
          Date.now() >= estudioAutorizadoAteRef.current
        ) {
          revogarAcessoEstudio();
        }

        setBroadcastError(
          e?.message ||
          "Não foi possível confirmar a autorização do estúdio."
        );
      }
    } finally {
      window.clearTimeout(timeoutConsulta);

      consultandoEstudioRef.current = false;

      if (
        showLoading &&
        estudioMontadoRef.current
      ) {
        setLoadingAula(false);
      }
    }
  }

  async function carregarMensagens(
    showError = false
  ) {
    if (
      !aulaId ||
      !estudioMontadoRef.current ||
      estudioSessaoInvalidadaRef.current ||
      !estudioAutorizadoRef.current
    ) {
      return;
    }

    const geracao =
      estudioGeracaoRef.current;

    const token = getToken();

    if (!token) {
      return;
    }

    const controlador =
      new AbortController();

    const timeout = window.setTimeout(
      () => controlador.abort(),
      10000
    );

    try {
      const res = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/mensagens`,
        {
          cache: "no-store",

          signal: controlador.signal,

          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const json =
        await res.json().catch(() => ({}));

      if (
        !estudioMontadoRef.current ||
        estudioSessaoInvalidadaRef.current ||
        !estudioAutorizadoRef.current ||
        geracao !== estudioGeracaoRef.current
      ) {
        return;
      }

      if (!res.ok) {
        if ([401, 403, 404].includes(res.status)) {
          revogarAcessoEstudio();

          setMessages([]);
        }

        throw new Error(
          json?.message ||
          "Erro ao carregar chat."
        );
      }

      const lista = Array.isArray(json?.items)
        ? json.items
        : Array.isArray(json?.mensagens)
          ? json.mensagens
          : Array.isArray(json)
            ? json
            : [];

      setMessages(lista);
    } catch (e: any) {
      if (
        showError &&
        estudioMontadoRef.current &&
        geracao === estudioGeracaoRef.current
      ) {
        toast.error(
          e?.message ||
          "Falha ao carregar chat."
        );
      }
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function enviarMensagem() {
    const texto = chatInput.trim();
    if (!texto || sendingMessage || !aulaId) return;

    try {
      setSendingMessage(true);

      const token = getToken();

      const res = await fetch(`${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/mensagens`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          mensagem: texto,
          tipo: "TEXTO",
        }),
      });

      const json = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(json?.message || "Erro ao enviar mensagem.");
      }

      setChatInput("");
      await carregarMensagens(false);
    } catch (e: any) {
      toast.error(e?.message || "Falha ao enviar mensagem.");
    } finally {
      setSendingMessage(false);
    }
  }

  async function apagarMensagem(
    mensagem: ChatMessage
  ) {
    if (
      !aulaId ||
      apagandoMensagemId
    ) {
      return;
    }

    const ehAutor =
      String(mensagem.usuarioId) ===
      String(usuarioIdAtual);

    if (!ehAutor) {
      toast.error(
        "Você só pode apagar suas próprias mensagens."
      );
      return;
    }

    const confirmou =
      window.confirm(
        "Deseja apagar esta mensagem?"
      );

    if (!confirmou) {
      return;
    }

    const token = getToken();

    if (!token) {
      toast.error(
        "Você precisa estar logado."
      );
      return;
    }

    try {
      setApagandoMensagemId(
        mensagem.id
      );

      const resposta = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/mensagens/${mensagem.id}/deletar`,
        {
          method: "PATCH",
          headers: {
            Authorization:
              `Bearer ${token}`,
          },
        }
      );

      const json =
        await resposta
          .json()
          .catch(() => ({}));

      if (!resposta.ok) {
        throw new Error(
          json?.message ||
            "Não foi possível apagar a mensagem."
        );
      }

      setMessages((anteriores) =>
        anteriores.filter(
          (item) =>
            item.id !== mensagem.id
        )
      );

      setAula((anterior) =>
        anterior
          ? {
              ...anterior,

              totalMensagens:
                typeof json
                  ?.totalMensagens ===
                "number"
                  ? json.totalMensagens
                  : Math.max(
                      0,
                      Number(
                        anterior
                          .totalMensagens ??
                          messages.length
                      ) - 1
                    ),
            }
          : anterior
      );

      toast.success(
        "Mensagem apagada."
      );
    } catch (error: any) {
      toast.error(
        error?.message ||
          "Falha ao apagar mensagem."
      );
    } finally {
      setApagandoMensagemId(
        null
      );
    }
  }

  function criarPlaceholderVideoStream(texto = "Sem câmera") {
    pararStream(placeholderStreamRef.current);

    const canvas = document.createElement("canvas");
    canvas.width = VIDEO_FULL_HD.width;
    canvas.height = VIDEO_FULL_HD.height;

    const ctx = canvas.getContext("2d");

    function desenhar() {
      if (!ctx) return;

      ctx.fillStyle = "#0b4a2f";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = "#f5f2e8";
      ctx.font = "bold 54px Arial";
      ctx.textAlign = "center";
      ctx.fillText("FootEra Learning", canvas.width / 2, canvas.height / 2 - 35);

      ctx.font = "32px Arial";
      ctx.fillText(texto, canvas.width / 2, canvas.height / 2 + 25);

      ctx.font = "22px Arial";
      ctx.fillText("Transmissão sem câmera ativa", canvas.width / 2, canvas.height / 2 + 70);
    }

    desenhar();

    const interval = window.setInterval(desenhar, 1000);

    const stream = canvas.captureStream(30);

    stream.getVideoTracks()[0]?.addEventListener("ended", () => {
      window.clearInterval(interval);
    });

    placeholderStreamRef.current = stream;

    return stream;
  }

  function pararProgramCanvasStream() {
    if (programAnimationFrameRef.current) {
      cancelAnimationFrame(programAnimationFrameRef.current);
      programAnimationFrameRef.current = null;
    }

    pararStream(programCanvasStreamRef.current);
    programCanvasStreamRef.current = null;
  }

  function criarVideoFonte(
    stream: MediaStream
  ) {
    const video =
      document.createElement(
        "video"
      );

    video.srcObject =
      stream;

    video.muted =
      true;

    video.playsInline =
      true;

    video.autoplay =
      true;

    const iniciarVideo =
      () => {
        void video
          .play()
          .catch(() => null);
      };

    video.addEventListener(
      "loadedmetadata",
      iniciarVideo,
      {
        once: true,
      }
    );

    video.addEventListener(
      "canplay",
      iniciarVideo,
      {
        once: true,
      }
    );

    iniciarVideo();

    return video;
  }

  function desenharCover(
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    x: number,
    y: number,
    width: number,
    height: number
  ): boolean {


    if (
      video.readyState < 2 ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      return false;
    }

    const videoWidth =
      video.videoWidth;

    const videoHeight =
      video.videoHeight;

    const scale = Math.max(
      width / videoWidth,
      height / videoHeight
    );

    const drawWidth =
      videoWidth * scale;

    const drawHeight =
      videoHeight * scale;

    const dx =
      x +
      (width - drawWidth) / 2;

    const dy =
      y +
      (height - drawHeight) /
        2;

    try {
      ctx.drawImage(
        video,
        dx,
        dy,
        drawWidth,
        drawHeight
      );

      return true;
    } catch (error) {
      console.warn(
        "[IVS] Fonte de vídeo ainda não está pronta:",
        error
      );

      return false;
    }
  }

  function desenharRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number
  ) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function criarProgramaIvsStream(
    telaStream?: MediaStream | null,
    cameraRealStream?: MediaStream | null
  ) {
    pararProgramCanvasStream();

    const canvas = document.createElement("canvas");
    canvas.width = VIDEO_FULL_HD.width;
    canvas.height = VIDEO_FULL_HD.height;

    const ctx = canvas.getContext("2d");

    const telaVideo =
      telaStream?.getVideoTracks().length ? criarVideoFonte(telaStream) : null;

    const cameraVideo =
      cameraRealStream?.getVideoTracks().length ? criarVideoFonte(cameraRealStream) : null;

    function desenhar() {
      if (!ctx) {
        return;
      }

      try {
        ctx.fillStyle = "#000";

        ctx.fillRect(
          0,
          0,
          canvas.width,
          canvas.height
        );

        const desenhouTela =
          telaVideo
            ? desenharCover(
                ctx,
                telaVideo,
                0,
                0,
                canvas.width,
                canvas.height
              )
            : false;

        const desenhouCameraPrincipal =
          !desenhouTela &&
          cameraVideo
            ? desenharCover(
                ctx,
                cameraVideo,
                0,
                0,
                canvas.width,
                canvas.height
              )
            : false;

        if (
          !desenhouTela &&
          !desenhouCameraPrincipal
        ) {
          ctx.fillStyle =
            "#0b4a2f";

          ctx.fillRect(
            0,
            0,
            canvas.width,
            canvas.height
          );

          ctx.fillStyle =
            "#f5f2e8";

          ctx.textAlign =
            "center";

          ctx.font =
            "bold 72px Arial";

          ctx.fillText(
            "FootEra Learning",
            canvas.width / 2,
            canvas.height / 2 -
              45
          );

          ctx.font =
            "40px Arial";

          ctx.fillText(
            "Preparando vídeo…",
            canvas.width / 2,
            canvas.height / 2 +
              25
          );
        }

        if (
          desenhouTela &&
          cameraVideo
        ) {
          const pipW =
            420;

          const pipH =
            236;

          const pipX =
            canvas.width -
            pipW -
            54;

          const pipY =
            54;

          const radius =
            18;

          ctx.save();

          desenharRoundedRect(
            ctx,
            pipX,
            pipY,
            pipW,
            pipH,
            radius
          );

          ctx.clip();

          ctx.fillStyle =
            "#000";

          ctx.fillRect(
            pipX,
            pipY,
            pipW,
            pipH
          );

          const desenhouCameraPip =
            desenharCover(
              ctx,
              cameraVideo,
              pipX,
              pipY,
              pipW,
              pipH
            );

          ctx.restore();

          if (desenhouCameraPip) {
            ctx.lineWidth =
              4;

            ctx.strokeStyle =
              "rgba(255,255,255,0.85)";

            desenharRoundedRect(
              ctx,
              pipX,
              pipY,
              pipW,
              pipH,
              radius
            );

            ctx.stroke();
          }
        }
      } catch (error) {
        console.warn(
          "[IVS] Falha ao desenhar frame:",
          error
        );
      } finally {
        programAnimationFrameRef.current =
          requestAnimationFrame(
            desenhar
          );
      }
    }

    desenhar();

    const stream = canvas.captureStream(30);
    programCanvasStreamRef.current = stream;

    return stream;
  }

  async function atualizarProgramaIvs(client = broadcastClient) {
    if (!client) return;

    try {
      try {
        client.removeVideoInputDevice?.("screen");
      } catch {}

      try {
        client.removeVideoInputDevice?.("camera");
      } catch {}

      try {
        client.removeVideoInputDevice?.("program");
      } catch {}

      const telaAtual = screenStreamRef.current;

      const cameraAtual =
        cameraStreamRef.current;

      const possuiCameraAtiva =
        cameraAtual
          ?.getVideoTracks()
          .some(
            (track) =>
              track.readyState ===
                "live" &&
              track.enabled
          ) === true;

      const cameraReal =
        possuiCameraAtiva &&
        !usandoPlaceholderCamera
          ? cameraAtual
          : null;

      const programaStream = criarProgramaIvsStream(telaAtual, cameraReal);

      const dimensao = client.getCanvasDimensions?.() || {
        width: VIDEO_FULL_HD.width,
        height: VIDEO_FULL_HD.height,
      };

      await client.addVideoInputDevice(
        programaStream,
        "program",
        {
          index: 0,
          x: 0,
          y: 0,
          width: dimensao.width,
          height: dimensao.height,
        }
      );

      console.log("[IVS] Programa atualizado: tela principal + câmera real opcional.");
    } catch (e) {
      console.error("[IVS] Erro ao atualizar programa:", e);
    }
  }

  function exigirEstudioAutorizado(
    geracaoEsperada?: number
  ) {
    if (
      estudioSessaoInvalidadaRef.current ||
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current ||
      (
        geracaoEsperada !== undefined &&
        geracaoEsperada !== estudioGeracaoRef.current
      )
    ) {
      throw new Error(
        "Você não possui mais autorização para utilizar este estúdio."
      );
    }

    if (
      Date.now() >= estudioAutorizadoAteRef.current
    ) {
      revogarAcessoEstudio();

      throw new Error(
        "A autorização da transmissão expirou."
      );
    }
  }

  async function obterMidiaAutorizada(
    constraints: MediaStreamConstraints
  ): Promise<MediaStream> {
    exigirEstudioAutorizado();

    const geracao = estudioGeracaoRef.current;

    const stream =
      await navigator.mediaDevices.getUserMedia(
        constraints
      );

    if (
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current ||
      geracao !== estudioGeracaoRef.current
    ) {
      pararStream(stream);

      throw new Error(
        "A autorização do estúdio foi encerrada."
      );
    }

    return stream;
  }

  async function obterTelaAutorizada(
    options?: DisplayMediaStreamOptions
  ): Promise<MediaStream> {
    exigirEstudioAutorizado();

    const geracao = estudioGeracaoRef.current;

    const stream =
      await obterTelaAutorizada(
        options
      );

    if (
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current ||
      geracao !== estudioGeracaoRef.current
    ) {
      pararStream(stream);

      throw new Error(
        "A autorização do estúdio foi encerrada."
      );
    }

    return stream;
  }

  async function inicializarDispositivos() {
    if (
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current
    ) {
      return;
    }

    const geracaoInicial =
      estudioGeracaoRef.current;

    const inicializacaoValida = () =>
      estudioMontadoRef.current &&
      estudioAutorizadoRef.current &&
      geracaoInicial === estudioGeracaoRef.current;

    try {
      setBroadcastError(null);

      if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) {
        throw new Error(
          "Seu navegador não suporta acesso à câmera/microfone. Use Google Chrome ou Microsoft Edge."
        );
      }

      try {
        const permissaoAudio = await obterMidiaAutorizada({
          video: false,
          audio: true,
        });

        permissaoAudio.getTracks().forEach((track) => track.stop());
      } catch (permissionError) {
        console.warn("[LIVE] Permissão inicial de áudio falhou:", permissionError);
      }

      const dispositivos = await navigator.mediaDevices.enumerateDevices();
      if (!inicializacaoValida()) {
        return;
      }

      const cams = dispositivos.filter((d) => d.kind === "videoinput");
      const mics = dispositivos.filter((d) => d.kind === "audioinput");

      console.log("[LIVE] Dispositivos encontrados:", {
        cameras: cams,
        microphones: mics,
      });

      setCameras(cams);
      setMicrophones(mics);

      const cameraSelecionadaExiste = cams.some(
        (cam) => cam.deviceId === selectedCameraId
      );

      const cameraIdInicial = cameraSelecionadaExiste
        ? selectedCameraId
        : cams[0]?.deviceId || "";
      const micSelecionadoExiste = mics.some(
        (mic) => mic.deviceId === selectedMicId
      );

      const micIdInicial = micSelecionadoExiste
        ? selectedMicId
        : mics[0]?.deviceId || "";

      setSelectedCameraId(cameraIdInicial);
      setSelectedMicId(micIdInicial);

      let abriuCameraReal = false;
      let abriuMicrofone = false;

      if (cams.length > 0) {
        try {
          const novoVideoStream = await obterMidiaAutorizada({
            video: cameraIdInicial
              ? { deviceId: { exact: cameraIdInicial } }
              : true,
            audio: false,
          });

          novoVideoStream.getVideoTracks().forEach((track) => {
            track.enabled = cameraEnabled;
          });

          pararStream(cameraStreamRef.current);

          setUsandoPlaceholderCamera(false);
          setCameraStream(novoVideoStream);
          cameraStreamRef.current = novoVideoStream;

          if (previewRef.current) {
            previewRef.current.srcObject = novoVideoStream;
            await previewRef.current.play().catch(() => null);
          }

          abriuCameraReal = true;
        } catch (cameraError: any) {
          if (!inicializacaoValida()) {
            return;
          }

          console.warn("[LIVE] Câmera real falhou. Usando placeholder:", cameraError);

          const placeholder = criarPlaceholderVideoStream("Câmera indisponível");

          setUsandoPlaceholderCamera(true);
          pararStream(cameraStreamRef.current);

          setCameraStream(placeholder);
          cameraStreamRef.current = placeholder;

          if (previewRef.current) {
            previewRef.current.srcObject = placeholder;
            await previewRef.current.play().catch(() => null);
          }

          setCameraEnabled(false);
        }
      } else {
        const placeholder = criarPlaceholderVideoStream("Nenhuma câmera encontrada");

        setUsandoPlaceholderCamera(true);
        pararStream(cameraStreamRef.current);
        setCameraStream(placeholder);
        cameraStreamRef.current = placeholder;

        if (previewRef.current) {
          previewRef.current.srcObject = placeholder;
          await previewRef.current.play().catch(() => null);
        }

        setCameraEnabled(false);
      }

      if (!inicializacaoValida()) {
        return;
      }

      if (mics.length > 0) {
        try {
          let novoAudioStream: MediaStream;

          try {
            novoAudioStream =
              await obterMidiaAutorizada({
                video: false,
                audio: micIdInicial
                  ? {
                      deviceId: {
                        exact: micIdInicial,
                      },
                    }
                  : true,
              });
          } catch (error: any) {
            if (
              error?.name === "OverconstrainedError" ||
              error?.name === "NotFoundError"
            ) {
              console.warn(
                "[LIVE] Microfone selecionado indisponível. Tentando dispositivo padrão."
              );

              novoAudioStream =
                await obterMidiaAutorizada({
                  video: false,
                  audio: true,
                });
            } else {
              throw error;
            }
          }

          novoAudioStream.getAudioTracks().forEach((track) => {
            track.enabled = micEnabled;
          });

          pararStream(micStreamRef.current);

          setMicStream(novoAudioStream);
          micStreamRef.current = novoAudioStream;

          abriuMicrofone = true;
        } catch (micError: any) {
          if (
            !estudioMontadoRef.current ||
            !inicializacaoValida()
          ) {
            return;
          }

          console.error("[LIVE] Erro ao abrir microfone:", micError);

          setBroadcastError(
            "Não foi possível abrir o microfone selecionado. Verifique se ele não está sendo usado por outro aplicativo."
          );
        }
      }

      if (!abriuCameraReal) {
        console.warn("[LIVE] Live continuará sem câmera real, usando vídeo placeholder.");
      }

      if (mics.length === 0) {
        setBroadcastError(
          "Nenhum microfone foi encontrado. Você ainda pode compartilhar a tela, mas a live ficará sem áudio."
        );
      }

      if (abriuMicrofone) {
        console.log("[LIVE] Microfone ativo.");
      }
    } catch (e: any) {
      if (!inicializacaoValida()) {
        return;
      }

      console.error("[LIVE] Erro geral ao inicializar dispositivos:", e);

      let mensagem =
        "Não foi possível acessar os dispositivos. Verifique as permissões do navegador.";

      if (e?.name === "NotAllowedError" || e?.name === "PermissionDeniedError") {
        mensagem =
          "Permissão negada para câmera/microfone. Clique no cadeado do navegador e permita câmera e microfone para este site.";
      }

      if (e?.name === "NotFoundError" || e?.name === "DevicesNotFoundError") {
        mensagem =
          "Nenhuma câmera ou microfone foi encontrado. Conecte os dispositivos e recarregue a página.";
      }

      if (e?.name === "SecurityError") {
        mensagem =
          "O navegador bloqueou o acesso por segurança. Use localhost, HTTPS, Google Chrome ou Microsoft Edge.";
      }

      setBroadcastError(mensagem);
    }
  }

  async function trocarCameraDuranteLive(cameraId: string) {
    if (
      !broadcastClient ||
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current
    ) {
      return false;
    }

    const geracao = estudioGeracaoRef.current;

    let novoVideoStream: MediaStream;

    try {
      novoVideoStream = await obterMidiaAutorizada({
        video: cameraId ? { deviceId: { exact: cameraId } } : true,
        audio: false,
      });

      novoVideoStream.getVideoTracks().forEach((track) => {
        track.enabled = cameraEnabled;
      });

      setUsandoPlaceholderCamera(false);
    } catch (e) {
      if (
        !estudioMontadoRef.current ||
        !estudioAutorizadoRef.current ||
        geracao !== estudioGeracaoRef.current
      ) {
        return false;
      }

      console.warn("[IVS] Câmera falhou durante a live. Usando placeholder:", e);

      novoVideoStream = criarPlaceholderVideoStream("Câmera indisponível");
      setCameraEnabled(false);
      setUsandoPlaceholderCamera(true);
    }


    pararStream(cameraStreamRef.current);

    setCameraStream(novoVideoStream);
    cameraStreamRef.current = novoVideoStream;

    await atualizarProgramaIvs(broadcastClient);

    if (previewRef.current) {
      previewRef.current.srcObject = novoVideoStream;
      await previewRef.current.play().catch(() => null);
    }

    return true;
  }

  async function trocarMicrofoneDuranteLive(micId: string) {
    if (
      !broadcastClient ||
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current
    ) {
      return false;
    }

    const geracao = estudioGeracaoRef.current;

    const novoAudioStream = await obterMidiaAutorizada({
      video: false,
      audio: micId ? { deviceId: { exact: micId } } : true,
    });

    novoAudioStream.getAudioTracks().forEach((track) => {
      track.enabled = micEnabled;
    });

    try {
      broadcastClient.removeAudioInputDevice?.("microphone");
    } catch (e) {
      console.warn("[IVS] Falha ao remover microfone antigo:", e);
    }

    const audioProcessado = criarAudioLiveComVolume(novoAudioStream);

    try {
      await broadcastClient.addAudioInputDevice(
        audioProcessado,
        "microphone"
      );
    } catch (error) {
      pararStream(novoAudioStream);
      pararStream(audioProcessado);
      throw error;
    }

    if (
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current ||
      geracao !== estudioGeracaoRef.current
    ) {
      pararStream(novoAudioStream);
      pararStream(audioProcessado);

      return false;
    }

    pararStream(micStreamRef.current);

    setMicStream(novoAudioStream);
    micStreamRef.current = novoAudioStream;

    return true;
  }

  async function trocarDispositivo(
    cameraId = selectedCameraId,
    micId = selectedMicId,
    tipo?: "camera" | "microfone" | "ambos"
  ) {
    if (
      switchingDevice ||
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current
    ) {
      return;
    }

    const geracao = estudioGeracaoRef.current;

    const operacaoValida = () =>
      estudioMontadoRef.current &&
      estudioAutorizadoRef.current &&
      geracao === estudioGeracaoRef.current;

    try {
      setSwitchingDevice(true);
      setBroadcastError(null);

      const liveAtiva = isLive || !!broadcastClient;

      if (liveAtiva && broadcastClient) {
        if (tipo === "camera") {
          await trocarCameraDuranteLive(cameraId);
        } else if (tipo === "microfone") {
          await trocarMicrofoneDuranteLive(micId);
        } else {
          await trocarCameraDuranteLive(cameraId);
          await trocarMicrofoneDuranteLive(micId);
        }

        return;
      }

      if (tipo === "camera" || tipo === "ambos" || !tipo) {
        let novoVideoStream: MediaStream;

        try {
          novoVideoStream = await obterMidiaAutorizada({
            video: cameraId ? { deviceId: { exact: cameraId } } : true,
            audio: false,
          });

          novoVideoStream.getVideoTracks().forEach((track) => {
            track.enabled = cameraEnabled;
          });

          setUsandoPlaceholderCamera(false);
        } catch (cameraError) {
          if (!operacaoValida()) {
            return;
          }

          console.warn("[LIVE] Falha ao trocar câmera. Usando placeholder:", cameraError);

          novoVideoStream = criarPlaceholderVideoStream("Câmera indisponível");
          setCameraEnabled(false);
          setUsandoPlaceholderCamera(true);
        }

        pararStream(cameraStreamRef.current);

        setCameraStream(novoVideoStream);
        cameraStreamRef.current = novoVideoStream;

        if (previewRef.current) {
          previewRef.current.srcObject = novoVideoStream;
          await previewRef.current.play().catch(() => null);
        }
      }

      if (!operacaoValida()) {
        return;
      }

      if (tipo === "microfone" || tipo === "ambos" || !tipo) {
        try {
          const novoAudioStream = await obterMidiaAutorizada({
            video: false,
            audio: micId ? { deviceId: { exact: micId } } : true,
          });

          novoAudioStream.getAudioTracks().forEach((track) => {
            track.enabled = micEnabled;
          });

          pararStream(micStreamRef.current);

          setMicStream(novoAudioStream);
          micStreamRef.current = novoAudioStream;
        } catch (micError: any) {
          if (!operacaoValida()) {
            return;
          }

          console.error("[LIVE] Falha ao trocar microfone:", micError);

          setBroadcastError(
            "Falha ao trocar microfone. Verifique se ele não está sendo usado por outro aplicativo."
          );
        }
      }
    } finally {
      setSwitchingDevice(false);
    }
  }

  function pararStream(stream: MediaStream | null) {
    if (!stream) return;
    stream.getTracks().forEach((track) => track.stop());
  }

  async function pararBroadcastSeguro(
    client: any,
    propagarErro = false,
  ): Promise<void> {
    if (
      broadcastClientRef.current === client ||
      broadcastClientRef.current === null
    ) {
      broadcastConectadoRef.current = false;

      broadcastDesconectadoDesdeRef.current =
        null;
    }

    if (!client?.stopBroadcast) {
      if (propagarErro) {
        throw new Error(
          "Cliente de transmissão indisponível."
        );
      }

      return;
    }

    try {
      const result =
        client.stopBroadcast();

      if (
        result &&
        typeof result.then === "function"
      ) {
        await result;
      }
    } catch (e) {
      console.warn(
        "[IVS] Erro ao parar broadcast:",
        e,
      );

      if (propagarErro) {
        throw e;
      }
    }
  }

  function pararAudioLiveProcessado() {
    pararStream(liveMicProcessedStreamRef.current);
    liveMicProcessedStreamRef.current = null;

    if (liveMicGainRef.current) {
      try {
        liveMicGainRef.current.disconnect();
      } catch {}
      liveMicGainRef.current = null;
    }

    if (liveMicSourceRef.current) {
      try {
        liveMicSourceRef.current.disconnect();
      } catch {}
      liveMicSourceRef.current = null;
    }

    if (liveMicAudioContextRef.current) {
      liveMicAudioContextRef.current.close().catch(() => null);
      liveMicAudioContextRef.current = null;
    }

    liveMicDestinationRef.current = null;
  }

  function encerrarCapturasLocais() {
    pararProgramCanvasStream();

    pararAudioLiveProcessado();

    pararStream(
      cameraStreamRef.current
    );

    pararStream(
      micStreamRef.current
    );

    pararStream(
      screenStreamRef.current
    );

    pararStream(
      placeholderStreamRef.current
    );

    pararStream(
      screenCanvasStreamRef.current
    );

    cameraStreamRef.current =
      null;

    micStreamRef.current =
      null;

    screenStreamRef.current =
      null;

    placeholderStreamRef.current =
      null;

    screenCanvasStreamRef.current =
      null;

    if (previewRef.current) {
      previewRef.current.srcObject =
        null;
    }

    if (
      screenPreviewRef.current
    ) {
      screenPreviewRef.current
        .srcObject = null;
    }

    setCameraStream(
      null
    );

    setMicStream(
      null
    );

    setScreenStream(
      null
    );

    setCameraEnabled(
      false
    );

    setMicEnabled(
      false
    );

    setScreenEnabled(
      false
    );

    setUsandoPlaceholderCamera(
      false
    );

    fecharTesteMicrofone();
  }

  function criarAudioLiveComVolume(stream: MediaStream) {
    pararAudioLiveProcessado();

    const AudioContextClass =
      window.AudioContext || (window as any).webkitAudioContext;

    if (!AudioContextClass) {
      return stream;
    }

    const audioContext = new AudioContextClass();
    const source = audioContext.createMediaStreamSource(stream);
    const gain = audioContext.createGain();
    const destination = audioContext.createMediaStreamDestination();

    gain.gain.value = micInputVolume / 100;

    source.connect(gain);
    gain.connect(destination);

    liveMicAudioContextRef.current = audioContext;
    liveMicSourceRef.current = source;
    liveMicGainRef.current = gain;
    liveMicDestinationRef.current = destination;
    liveMicProcessedStreamRef.current = destination.stream;

    return destination.stream;
  }

  function pararMonitoramentoMicrofone() {
    if (micTestAnimationFrameRef.current) {
      cancelAnimationFrame(micTestAnimationFrameRef.current);
      micTestAnimationFrameRef.current = null;
    }

    if (micTestGainRef.current) {
      try {
        micTestGainRef.current.disconnect();
      } catch {}
      micTestGainRef.current = null;
    }

    if (micTestSourceRef.current) {
      try {
        micTestSourceRef.current.disconnect();
      } catch {}
      micTestSourceRef.current = null;
    }

    if (micTestAudioContextRef.current) {
      micTestAudioContextRef.current.close().catch(() => null);
      micTestAudioContextRef.current = null;
    }

    pararStream(micTestStreamRef.current);
    micTestStreamRef.current = null;

    setMicTestListening(false);
    setMicTestLevel(0);
  }

  async function iniciarMonitoramentoMicrofone(micId?: string) {
    try {
      setMicTestStarting(true);
      setMicTestError(null);

      pararMonitoramentoMicrofone();

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Seu navegador não permite testar microfone nesta página.");
      }

      const stream = await obterMidiaAutorizada({
        video: false,
        audio: micId
          ? {
              deviceId: { exact: micId },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          : {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
      });

      micTestStreamRef.current = stream;

      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;

      if (!AudioContextClass) {
        throw new Error("Seu navegador não suporta monitoramento de áudio.");
      }

      const audioContext = new AudioContextClass();
      micTestAudioContextRef.current = audioContext;

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      const gain = audioContext.createGain();

      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.75;
      gain.gain.value = 0;

      source.connect(analyser);
      source.connect(gain);
      gain.connect(audioContext.destination);

      micTestSourceRef.current = source;
      micTestGainRef.current = gain;
      setMicTestListening(false);

      const dataArray = new Uint8Array(analyser.fftSize);

      function atualizarVolume() {
        analyser.getByteTimeDomainData(dataArray);

        let soma = 0;

        for (let i = 0; i < dataArray.length; i++) {
          const valor = (dataArray[i] - 128) / 128;
          soma += valor * valor;
        }

        const rms = Math.sqrt(soma / dataArray.length);

        const volume = Math.min(100, Math.round(rms * 320));

        setMicTestLevel(volume);

        micTestAnimationFrameRef.current = requestAnimationFrame(atualizarVolume);
      }

      atualizarVolume();
    } catch (e: any) {
      console.error("[MIC TEST] Erro ao testar microfone:", e);

      let mensagem = "Não foi possível testar o microfone selecionado.";

      if (e?.name === "NotAllowedError" || e?.name === "PermissionDeniedError") {
        mensagem =
          "Permissão negada para o microfone. Clique no cadeado do navegador e permita o uso do microfone.";
      }

      if (e?.name === "NotFoundError" || e?.name === "DevicesNotFoundError") {
        mensagem =
          "Nenhum microfone foi encontrado. Conecte um microfone e tente novamente.";
      }

      if (e?.name === "NotReadableError" || e?.name === "TrackStartError") {
        mensagem =
          "O microfone está sendo usado por outro aplicativo. Feche Discord, OBS, Teams ou outro app e tente novamente.";
      }

      setMicTestError(mensagem);
      setMicTestLevel(0);
    } finally {
      setMicTestStarting(false);
    }
  }

  async function abrirTesteMicrofone() {
    const idInicial = selectedMicId || microphones[0]?.deviceId || "";

    setMicTestSelectedId(idInicial);
    setMicTestOpen(true);

    await iniciarMonitoramentoMicrofone(idInicial);
  }

  function fecharTesteMicrofone() {
    pararMonitoramentoMicrofone();
    setMicTestOpen(false);
    setMicTestError(null);
  }

  async function trocarMicrofoneDoTeste(micId: string) {
    setMicTestSelectedId(micId);
    setMicTestListening(false);
    await iniciarMonitoramentoMicrofone(micId);
  }

  async function toggleEscutarMicrofoneTeste() {
    try {
      if (!micTestAudioContextRef.current || !micTestGainRef.current) {
        await iniciarMonitoramentoMicrofone(micTestSelectedId);
      }

      if (micTestAudioContextRef.current?.state === "suspended") {
        await micTestAudioContextRef.current.resume();
      }

      const next = !micTestListening;

      if (micTestGainRef.current) {
        micTestGainRef.current.gain.value = next ? micMonitorVolume / 100 : 0;
      }

      setMicTestListening(next);
    } catch (e) {
      console.error("[MIC TEST] Erro ao alternar escuta do microfone:", e);
      setMicTestError("Não foi possível reproduzir o áudio do microfone.");
    }
  }

  async function aplicarMicrofoneTestado() {
    if (!micTestSelectedId) return;
    setSelectedMicId(micTestSelectedId);
    await trocarDispositivo(selectedCameraId, micTestSelectedId, "microfone");
    fecharTesteMicrofone();
  }

  async function toggleCamera() {
    if (
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current
    ) {
      return;
    }

    const geracao = estudioGeracaoRef.current;

    const next = !cameraEnabled;

    if (!next) {
      cameraStreamRef.current
        ?.getVideoTracks()
        .forEach((track) => {
          track.enabled =
            false;
        });

      setCameraEnabled(
        false
      );

      if (broadcastClient) {
        await atualizarProgramaIvs(
          broadcastClient
        );
      }

      return;
    }

    try {
      const novoVideoStream = await obterMidiaAutorizada({
        video: selectedCameraId
          ? { deviceId: { exact: selectedCameraId } }
          : true,
        audio: false,
      });

      novoVideoStream.getVideoTracks().forEach((track) => {
        track.enabled = true;
      });

      pararStream(cameraStreamRef.current);

      setUsandoPlaceholderCamera(false);
      setCameraStream(novoVideoStream);
      cameraStreamRef.current = novoVideoStream;
      setCameraEnabled(true);

      if (previewRef.current) {
        previewRef.current.srcObject = novoVideoStream;
        await previewRef.current.play().catch(() => null);
      }

      if (broadcastClient) {
        await atualizarProgramaIvs(broadcastClient);
      }
    } catch (e) {
      if (
        !estudioMontadoRef.current ||
        !estudioAutorizadoRef.current ||
        geracao !== estudioGeracaoRef.current
      ) {
        return;
      }

      console.warn("[LIVE] Não foi possível ligar câmera real. Mantendo placeholder:", e);

      const placeholder = criarPlaceholderVideoStream("Câmera indisponível");

      setUsandoPlaceholderCamera(true);
      pararStream(cameraStreamRef.current);

      setCameraStream(placeholder);
      cameraStreamRef.current = placeholder;

      if (broadcastClient) {
        await atualizarProgramaIvs(broadcastClient);
      }

      setCameraEnabled(false);

      if (previewRef.current) {
        previewRef.current.srcObject = placeholder;
        await previewRef.current.play().catch(() => null);
      }
    }
  }

  async function toggleMic() {
    const streamAtual = micStreamRef.current;

    if (!streamAtual) {
      try {
        await inicializarDispositivos();
      } catch (error) {
        console.error(
          "[LIVE] Falha ao tentar reativar microfone:",
          error
        );
      }

      return;
    }

    const proximoEstado = !micEnabled;

    streamAtual.getAudioTracks().forEach((track) => {
      track.enabled = proximoEstado;
    });

    setMicEnabled(proximoEstado);

    if (proximoEstado) {
      fecharTesteMicrofone();
    }
  }

  async function encerrarCompartilhamentoTela(
    atualizarPrograma = true
  ) {
    const telaAnterior =
      screenStreamRef.current;

    const canvasAnterior =
      screenCanvasStreamRef.current;

    screenStreamRef.current =
      null;

    screenCanvasStreamRef.current =
      null;

    pararStream(
      telaAnterior
    );

    pararStream(
      canvasAnterior
    );

    setScreenStream(
      null
    );

    setScreenEnabled(
      false
    );

    if (
      cameraEnabled &&
      !usandoPlaceholderCamera
    ) {
      cameraStreamRef.current
        ?.getVideoTracks()
        .forEach((track) => {
          if (
            track.readyState ===
            "live"
          ) {
            track.enabled =
              true;
          }
        });
    }

    if (
      screenPreviewRef.current
    ) {
      screenPreviewRef.current
        .srcObject = null;
    }

    if (
      atualizarPrograma &&
      broadcastClient
    ) {
      await atualizarProgramaIvs(
        broadcastClient
      );
    }
  }

  async function toggleScreenShare() {
    if (
      !estudioMontadoRef.current ||
      !estudioAutorizadoRef.current
    ) {
      return;
    }

    const geracao =
      estudioGeracaoRef.current;

    const operacaoValida = () =>
      estudioMontadoRef.current &&
      estudioAutorizadoRef.current &&
      geracao === estudioGeracaoRef.current;

    if (isNativeApp) {
      setBroadcastError(
        "Compartilhar tela está disponível apenas pelo site no navegador. No app Android, use câmera e microfone."
      );

      return;
    }

    if (screenEnabled) {
      await encerrarCompartilhamentoTela(
        true
      );

      return;
    }

    try {
      const stream =
        await obterTelaAutorizada({
            video: {
              width: {
                ideal: 1920,
              },

              height: {
                ideal: 1080,
              },

              frameRate: {
                ideal: 30,
              },
            },

            audio: false,
          });

      if (!operacaoValida()) {
        pararStream(stream);
        return;
      }

      const track =
        stream.getVideoTracks()[0];

      if (!track) {
        pararStream(stream);

        throw new Error(
          "Nenhuma tela foi selecionada."
        );
      }

      screenStreamRef.current =
        stream;

      setScreenStream(
        stream
      );

      setScreenEnabled(
        true
      );

      track.addEventListener(
        "ended",
        () => {
          if (
            !operacaoValida() ||
            screenStreamRef.current !== stream
          ) {
            return;
          }

          void encerrarCompartilhamentoTela(
            true
          );
        },
        {
          once: true,
        }
      );

      if (
        screenPreviewRef.current
      ) {
        screenPreviewRef.current
          .srcObject = stream;

        await screenPreviewRef.current
          .play()
          .catch(() => null);
      }

      if (!operacaoValida()) {
        pararStream(stream);
        return;
      }

      if (
        cameraEnabled &&
        !usandoPlaceholderCamera
      ) {
        cameraStreamRef.current
          ?.getVideoTracks()
          .forEach((track) => {
            if (
              track.readyState ===
              "live"
            ) {
              track.enabled =
                true;
            }
          });
      }

      if (broadcastClient) {
        await atualizarProgramaIvs(
          broadcastClient
        );
      }
    } catch (error: any) {
      if (!operacaoValida()) {
        return;
      }

      if (
        error?.name ===
        "NotAllowedError"
      ) {
        return;
      }

      console.error(
        "[LIVE] Erro ao compartilhar tela:",
        error
      );

      setBroadcastError(
        error?.message ||
          "Não foi possível compartilhar a tela."
      );
    }
  }

  async function buscarBroadcastConfig(): Promise<BroadcastConfig> {
    const geracao =
      estudioGeracaoRef.current;

    exigirEstudioAutorizado(geracao);

    const token = getToken();

    if (!token) {
      revogarAcessoEstudio();

      throw new Error(
        "Sua sessão foi encerrada."
      );
    }

    if (sessaoTransmissaoRef.current) {
      throw new Error(
        "Já existe uma sessão de transmissão neste estúdio."
      );
    }

    const controlador =
      new AbortController();

    const inicioRequisicao =
      Date.now();

    const timeout = window.setTimeout(
      () => controlador.abort(),
      15000
    );

    try {
      const res = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/broadcast-config`,
        {
          method: "POST",

          cache: "no-store",

          signal: controlador.signal,

          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },

          body: JSON.stringify({
            dispositivoId:
              obterDispositivoTransmissao(),
          }),
        }
      );

      const json =
        await res.json().catch(() => ({}));

      if (!res.ok) {
        if (
          [401, 403, 404].includes(res.status)
        ) {
          revogarAcessoEstudio();
        }

        throw new Error(
          json?.message ||
          "Erro ao buscar configuração da transmissão."
        );
      }

      const config =
        json?.item ||
        json?.config ||
        json;

      const possuiDadosSessao =
        config?.sessaoId != null ||
        config?.tokenSessao != null ||
        config?.expiraEm != null;

      let novaSessao:
        SessaoTransmissaoEstudio | null = null;

      if (possuiDadosSessao) {
        const sessaoId =
          config?.sessaoId;

        const tokenSessao =
          config?.tokenSessao;

        const expiraEm =
          Date.parse(
            String(config?.expiraEm ?? "")
          );

        if (
          typeof sessaoId !== "string" ||

          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
            .test(sessaoId) ||

          typeof tokenSessao !== "string" ||

          !/^[a-f0-9]{64}$/
            .test(tokenSessao)
        ) {
          throw new Error(
            "Credenciais de transmissão inválidas."
          );
        }

        novaSessao = {
          aulaId,
          sessaoId,
          tokenSessao,

          expiraEm: Math.min(
            expiraEm,
            inicioRequisicao + 30_000
          ),

          geracao,

          tokenAutenticacao:
            token,
        };

        // Uma resposta atrasada nao pode
        // reativar uma sessao encerrada.

        if (
          !estudioMontadoRef.current ||

          estudioSessaoInvalidadaRef.current ||

          !estudioAutorizadoRef.current ||

          geracao !==
            estudioGeracaoRef.current ||

          token !== getToken() ||

          Date.now() >=
            estudioAutorizadoAteRef.current ||

          !Number.isFinite(
            novaSessao.expiraEm
          ) ||

          novaSessao.expiraEm <=
            Date.now()
        ) {
          void solicitarEncerramentoSessaoTransmissao(
            novaSessao
          );

          throw new Error(
            "A autorização da transmissão foi alterada."
          );
        }

        sessaoTransmissaoRef.current =
          novaSessao;
      }

      exigirEstudioAutorizado(geracao);

      if (
        typeof config?.ingestEndpoint !== "string" ||

        !config.ingestEndpoint.trim() ||

        typeof config?.streamKey !== "string" ||

        !config.streamKey.trim()
      ) {
        invalidarSessaoTransmissaoLocal();

        throw new Error(
          "Configuração IVS incompleta."
        );
      }

      const resultado: BroadcastConfig = {
        ingestEndpoint:
          config.ingestEndpoint,

        streamKey:
          config.streamKey,

        playbackUrl:
          config.playbackUrl ||
          config.urlStream ||
          "",

        ...(novaSessao
          ? {
              sessaoId:
                novaSessao.sessaoId,

              expiraEm:
                new Date(
                  novaSessao.expiraEm
                ).toISOString(),
            }
          : {}),
      };

      // O token exclusivo fica somente na ref.
      // Nao armazenar no estado visual.

      setBroadcastConfig({
        ingestEndpoint:
          resultado.ingestEndpoint,

        streamKey: "",

        playbackUrl:
          resultado.playbackUrl,
      });

      return resultado;

    } catch (error) {
      const sessao =
        sessaoTransmissaoRef.current;

      if (
        sessao &&
        sessao.geracao === geracao
      ) {
        invalidarSessaoTransmissaoLocal();
      }

      throw error;

    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function criarBroadcastClient(config: BroadcastConfig) {
    const geracaoCliente =
      estudioGeracaoRef.current;

    exigirEstudioAutorizado(
      geracaoCliente
    );

    exigirSessaoTransmissaoLocal(
      config.sessaoId
    );

    if (!cameraStream?.getVideoTracks().length && !screenStream?.getVideoTracks().length) {
      throw new Error("Ligue a câmera ou compartilhe a tela antes de iniciar a live.");
    }

    const mod: any = await import("amazon-ivs-web-broadcast");

    const IVSBroadcastClient =
      mod.IVSBroadcastClient ||
      mod.default?.IVSBroadcastClient ||
      mod.default ||
      mod;

    if (!IVSBroadcastClient?.create) {
      console.log("[IVS] módulo carregado:", mod);
      throw new Error("IVS Broadcast SDK não carregou corretamente.");
    }

    const streamConfig = {
      maxResolution: {
        width: VIDEO_FULL_HD.width,
        height: VIDEO_FULL_HD.height,
      },
      maxFramerate: 30,
      maxBitrate: 8500,
    };


    const endpointIvs = normalizarIvsIngestEndpoint(config.ingestEndpoint);
    const streamKeyLimpa = String(config.streamKey || "").trim();

    if (!endpointIvs) {
      throw new Error("Ingest endpoint do IVS não informado.");
    }

    if (!streamKeyLimpa) {
      throw new Error("Stream key do IVS não informada.");
    }

    if (
      !screenStream?.getVideoTracks().length &&
      cameraStream?.getVideoTracks().length &&
      !usandoPlaceholderCamera
    ) {
      cameraStream.getVideoTracks().forEach((track) => {
        track.enabled = true;
      });

      setCameraEnabled(true);
    }

    if (micStream?.getAudioTracks().length) {
      micStream.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });
      setMicEnabled(true);
    }

    if (import.meta.env.DEV) {
      console.debug("[IVS] Preparando cliente de transmissão.");
    }

    exigirEstudioAutorizado(
      geracaoCliente
    );

    exigirSessaoTransmissaoLocal(
      config.sessaoId
    );

    const client = IVSBroadcastClient.create({
      streamConfig,
      ingestEndpoint: endpointIvs,
    });

    broadcastClientRef.current =
      client;

    try {
    broadcastConectadoRef.current = false;

    broadcastDesconectadoDesdeRef.current =
      null;

    client.on?.(
      "connectionStateChange",
      (state: unknown) => {
        if (
          broadcastClientRef.current !== client ||
          !estudioMontadoRef.current
        ) {
          return;
        }

        const estado =
          String(state ?? "")
            .trim()
            .toLowerCase();

        if (import.meta.env.DEV) {
          console.debug(
            "[IVS] Estado da conexão:",
            estado
          );
        }

        if (
          estado === "connected" ||
          estado === "active"
        ) {
          broadcastConectadoRef.current = true;

          broadcastDesconectadoDesdeRef.current =
            null;

          return;
        }

        if (
          broadcastConectadoRef.current &&

          (
            estado === "disconnected" ||
            estado === "failed" ||
            estado === "closed" ||
            estado === "connecting" ||
            estado === "reconnecting"
          )
        ) {
          broadcastDesconectadoDesdeRef.current ??=
            Date.now();
        }
      }
    );

    client.on?.("clientError", () => {
      if (
        broadcastClientRef.current !== client ||
        !estudioMontadoRef.current
      ) {
        return;
      }

      console.error(
        "[IVS] Erro no cliente de transmissão."
      );
    });

    if (micStream?.getAudioTracks().length) {
      const audioProcessado = criarAudioLiveComVolume(micStream);

      await client.addAudioInputDevice(audioProcessado, "microphone");

      console.log("[IVS] áudio adicionado com volume:", micInputVolume);
    }

    const telaAtual = screenStreamRef.current;

    const cameraReal =
      cameraEnabled && !usandoPlaceholderCamera
        ? cameraStreamRef.current
        : null;

    const temTela = !!telaAtual?.getVideoTracks().length;
    const temCameraReal = !!cameraReal?.getVideoTracks().length;
    const temCameraQualquer = !!cameraStreamRef.current?.getVideoTracks().length;

    if (!temTela && !temCameraReal && !temCameraQualquer) {
      throw new Error("Nenhuma fonte de vídeo ativa para transmitir.");
    }

    const programaStream = criarProgramaIvsStream(telaAtual, cameraReal);

    console.log("[IVS DEBUG] programaStream tracks:", programaStream.getVideoTracks().map((track) => ({
      id: track.id,
      label: track.label,
      enabled: track.enabled,
      readyState: track.readyState,
      settings: track.getSettings?.(),
    })));

    const dimensao = client.getCanvasDimensions?.() || {
      width: VIDEO_FULL_HD.width,
      height: VIDEO_FULL_HD.height,
    };

    console.log("[IVS DEBUG] posição enviada para addVideoInputDevice:", {
      index: 0,
      x: 0,
      y: 0,
      width: dimensao.width,
      height: dimensao.height,
    });

    await client.addVideoInputDevice(
      programaStream,
      "program",
      {
        index: 0,
        x: 0,
        y: 0,
        width: dimensao.width,
        height: dimensao.height,
      }
    );

    console.log("[IVS] Programa adicionado como único vídeo principal.", {
      temTela,
      temCameraReal,
      usandoPlaceholderCamera,
    });

    console.log("[IVS] devices no client:", {
      programDevice: client.getVideoInputDevice?.("program"),
      cameraDevice: client.getVideoInputDevice?.("camera"),
      screenDevice: client.getVideoInputDevice?.("screen"),
      audioDevice: client.getAudioInputDevice?.("microphone"),
      canvasDimensions: client.getCanvasDimensions?.(),
    });

    exigirEstudioAutorizado(
      geracaoCliente
    );

    exigirSessaoTransmissaoLocal(
      config.sessaoId
    );

    if (
      broadcastClientRef.current !== client
    ) {
      throw new Error(
        "O cliente de transmissão foi invalidado."
      );
    }

    setBroadcastClient(client);

    return client;

    } catch (error) {
      if (
        broadcastClientRef.current === client
      ) {
        broadcastClientRef.current =
          null;
      }

      await pararBroadcastSeguro(client);

      if (estudioMontadoRef.current) {
        setBroadcastClient(null);
      }

      throw error;
    }
  }

  async function iniciarLive() {
    if (
      inicioEmAndamentoRef.current ||
      finalizacaoEmAndamentoRef.current ||
      broadcastClientRef.current ||
      obterSessaoTransmissaoAtual() ||
      stopping
    ) {
      return;
    }

    inicioEmAndamentoRef.current = true;

    const geracaoInicio =
      estudioGeracaoRef.current;

    let clienteInicio: any = null;

    try {
      exigirEstudioAutorizado(
        geracaoInicio
      );

      setStarting(true);
      setBroadcastError(null);

      const config =
        await buscarBroadcastConfig();

      exigirEstudioAutorizado(
        geracaoInicio
      );

      exigirSessaoTransmissaoLocal(
        config.sessaoId
      );

      const client =
        await criarBroadcastClient(config);

      clienteInicio = client;

      exigirEstudioAutorizado(
        geracaoInicio
      );

      const streamKeyLimpa = String(config.streamKey || "").trim();

      if (import.meta.env.DEV) {
        console.debug("[IVS] Iniciando transmissão.", {
          configuracaoPresente: Boolean(
            config.ingestEndpoint &&
            streamKeyLimpa
          ),
        });
      }

      exigirEstudioAutorizado(
        geracaoInicio
      );

      if (config.sessaoId) {
        await renovarSessaoTransmissaoEstudio();
      }

      exigirEstudioAutorizado(
        geracaoInicio
      );

      exigirSessaoTransmissaoLocal(
        config.sessaoId
      );

      const startResult = await client.startBroadcast(streamKeyLimpa);

      exigirEstudioAutorizado(
        geracaoInicio
      );

      exigirSessaoTransmissaoLocal(
        config.sessaoId
      );

      if (
        !estudioAutorizadoRef.current ||
        geracaoInicio !== estudioGeracaoRef.current ||
        Date.now() >= estudioAutorizadoAteRef.current
      ) {
        await pararBroadcastSeguro(client);

        throw new Error(
          "A autorização da transmissão foi encerrada."
        );
      }

      if (startResult) {
        throw new Error(
          "O IVS recusou o início da transmissão."
        );
      }

      const limiteConexao =
        Date.now() + 15000;

      while (Date.now() < limiteConexao) {
        exigirEstudioAutorizado(
          geracaoInicio
        );

        exigirSessaoTransmissaoLocal(
          config.sessaoId
        );

        if (
          broadcastClientRef.current !== client
        ) {
          throw new Error(
            "A transmissão foi interrompida."
          );
        }

        const estadoAtual =
          String(
            client.getConnectionState?.() ?? ""
          ).trim().toLowerCase();

        if (
          estadoAtual === "connected" ||
          estadoAtual === "active"
        ) {
          break;
        }

        if (
          estadoAtual === "failed" ||
          estadoAtual === "closed"
        ) {
          throw new Error(
            "Não foi possível estabelecer a conexão com o IVS."
          );
        }

        await new Promise<void>(
          resolve =>
            window.setTimeout(resolve, 250)
        );
      }

      exigirEstudioAutorizado(
        geracaoInicio
      );

      exigirSessaoTransmissaoLocal(
        config.sessaoId
      );

      if (
        !estudioAutorizadoRef.current ||
        geracaoInicio !== estudioGeracaoRef.current ||
        Date.now() >= estudioAutorizadoAteRef.current
      ) {
        await pararBroadcastSeguro(client);

        throw new Error(
          "Você não possui mais autorização para transmitir."
        );
      }

      const estadoConexao = client.getConnectionState?.();

      if (import.meta.env.DEV) {
        console.debug(
          "[IVS] Estado da conexão:",
          estadoConexao
        );
      }

      const estadoNormalizado =
        String(
          estadoConexao ?? ""
        ).toLowerCase();

      const transmissaoAceita =
        estadoNormalizado === "connected" ||
        estadoNormalizado === "active";

      if (!transmissaoAceita) {
        await pararBroadcastSeguro(client);

        throw new Error(
          "A transmissão não conectou ao IVS. Tente usar Google Chrome ou Edge, sem VPN ou bloqueadores ativos."
        );
      }

      broadcastConectadoRef.current = true;

      broadcastDesconectadoDesdeRef.current =
        null;

      exigirEstudioAutorizado(
        geracaoInicio
      );

      exigirSessaoTransmissaoLocal(
        config.sessaoId
      );

      const sessao =
        obterSessaoTransmissaoAtual();

      if (
        config.sessaoId &&
        (
          !sessao ||
          sessao.sessaoId !== config.sessaoId
        )
      ) {
        throw new Error(
          "A sessão de transmissão não está mais disponível."
        );
      }

      const token =
        sessao?.tokenAutenticacao ??
        getToken();

      if (!token) {
        throw new Error(
          "Sua sessão foi encerrada."
        );
      }

      let aulaConfirmada:
        AulaAoVivoDetalhe | null = null;

      try {
        const iniciarRes = await fetch(
          `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/iniciar`,
          {
            method: "POST",
            cache: "no-store",
            signal: AbortSignal.timeout(15000),
            headers: {
              "Content-Type": "application/json",

              ...(token
                ? {
                    Authorization: `Bearer ${token}`,
                  }
                : {}),
            },

            body: JSON.stringify(
              sessao
                ? {
                    sessaoId:
                      sessao.sessaoId,

                    tokenSessao:
                      sessao.tokenSessao,
                  }
                : {}
            ),
          },
        );

        const iniciarJson =
          await iniciarRes.json().catch(
            () => ({})
          );

        exigirEstudioAutorizado(
          geracaoInicio
        );

        exigirSessaoTransmissaoLocal(
          config.sessaoId
        );

        if (!iniciarRes.ok) {
          throw new Error(
            iniciarJson?.message ||
              "A transmissão não foi autorizada pelo servidor."
          );
        }

        if (
          !iniciarJson?.item ||

          iniciarJson.item.id !== aulaId ||

          iniciarJson.item.status !== "AO_VIVO"
        ) {
          throw new Error(
            "O servidor não confirmou o início da transmissão."
          );
        }

        aulaConfirmada =
          iniciarJson.item;
      } catch (error) {
        try {
          await pararBroadcastSeguro(
            client,
            true,
          );
        } catch (stopError) {
          console.error(
            "[IVS] Erro ao interromper transmissão:",
            stopError,
          );

          throw new Error(
            "O servidor recusou o início da live, " +
            "mas não foi possível confirmar a interrupção " +
            "da transmissão. Encerre a transmissão " +
            "e atualize o estúdio."
          );
        }

        throw error;
      }

      exigirEstudioAutorizado(
        geracaoInicio
      );

      exigirSessaoTransmissaoLocal(
        config.sessaoId
      );

      if (!aulaConfirmada) {
        throw new Error(
          "Não foi possível confirmar os dados da transmissão."
        );
      }

      const dadosConfirmados =
        aulaConfirmada;

      setAula((prev) =>
        prev
          ? {
              ...prev,
              ...dadosConfirmados,
            }
          : dadosConfirmados
      );
    } catch (e: any) {
      const sessao =
        obterSessaoTransmissaoAtual();

      if (
        sessao &&
        sessao.geracao === geracaoInicio
      ) {
        invalidarSessaoTransmissaoLocal();
      }

      if (estudioMontadoRef.current) {
        setBroadcastConfig({
          ingestEndpoint: "",
          streamKey: "",
          playbackUrl: "",
        });
      }

      if (clienteInicio) {
        await pararBroadcastSeguro(
          clienteInicio
        );

        if (
          broadcastClientRef.current === clienteInicio
        ) {
          broadcastClientRef.current = null;

          setBroadcastClient(null);
        }
      }

      if (estudioMontadoRef.current) {
        setBroadcastError(
          e?.message ||
          "Falha ao iniciar transmissão."
        );
      }
    } finally {
      inicioEmAndamentoRef.current = false;

      if (estudioMontadoRef.current) {
        setStarting(false);
      }
    }
  }

  async function sincronizarReplayComTentativas(tentativas = 3) {
    const token = getToken();

    if (!aulaId) return false;

    if (
      aula?.status === "FINALIZADA" &&
      aula.replayDisponivel === true
    ) {
      setBroadcastError(null);
      return true;
    }

    for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
      try {
        const syncRes = await fetch(
          `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/sincronizar-replay`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
          }
        );

        const syncJson = await syncRes.json().catch(() => ({}));

        if (syncRes.ok && syncJson?.item) {
          const item = syncJson.item;

          setAula((prev) =>
            prev
              ? {
                  ...prev,
                  replayDisponivel: item?.replayDisponivel === true,
                  videoGravadoUrl: item?.videoGravadoUrl || prev.videoGravadoUrl,
                  thumbUrl: item?.thumbUrl || prev.thumbUrl,
                }
              : prev
          );

          setBroadcastError(null);
          await carregarAula(false);

          return item?.replayDisponivel === true;
        }

        if (syncRes.status === 202 || syncJson?.processing) {
          setBroadcastError(
            syncJson?.message ||
              "Replay ainda está processando no S3. Aguarde alguns minutos."
          );

          if (tentativa < tentativas) {
            await new Promise((resolve) =>
              setTimeout(resolve, 30_000)
            );

            continue;
          }

          return false;
        }

        console.warn(`[REPLAY] Tentativa ${tentativa} falhou:`, syncJson);
      } catch (e) {
        console.warn(`[REPLAY] Tentativa ${tentativa} com erro:`, e);
      }

      if (tentativa < tentativas) {
        await new Promise((resolve) => setTimeout(resolve, 30000));
      }
    }

    setBroadcastError("Live finalizada. O replay ainda está processando no S3.");
    return false;
  }

  async function finalizarLive() {
    if (
      inicioEmAndamentoRef.current ||
      finalizacaoEmAndamentoRef.current
    ) {
      return;
    }

    finalizacaoEmAndamentoRef.current =
      true;

    const geracaoFinalizacao =
      estudioGeracaoRef.current;

    const tokenFinalizacao =
      getToken();

    try {
      setStopping(true);
      setBroadcastError(null);

      exigirEstudioAutorizado();

      const client =
        broadcastClientRef.current;

      broadcastClientRef.current =
        null;

      setBroadcastClient(null);

      invalidarSessaoTransmissaoLocal();

      if (client) {
        await pararBroadcastSeguro(client);
      }

      setBroadcastConfig({
        ingestEndpoint: "",
        streamKey: "",
        playbackUrl: "",
      });

      exigirEstudioAutorizado(
        geracaoFinalizacao
      );

      if (
        !tokenFinalizacao ||
        tokenFinalizacao !== getToken()
      ) {
        throw new Error(
          "Sua sessão ou perfil ativo foi alterado."
        );
      }

      const token =
        tokenFinalizacao;

      const finalizarRes = await fetch(`${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/finalizar`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      const finalizarJson = await finalizarRes.json().catch(() => ({}));

      if (
        !estudioMontadoRef.current ||

        estudioSessaoInvalidadaRef.current ||

        geracaoFinalizacao !==
          estudioGeracaoRef.current ||

        tokenFinalizacao !== getToken()
      ) {
        return;
      }

      if (!finalizarRes.ok) {
        throw new Error(finalizarJson?.message || "Erro ao finalizar aula ao vivo.");
      }

      const aulaFinalizada =
        finalizarJson?.item;

      if (
        !aulaFinalizada ||

        aulaFinalizada.id !== aulaId ||

        aulaFinalizada.status !==
          "FINALIZADA"
      ) {
        throw new Error(
          "O servidor não confirmou a finalização da live."
        );
      }

      revogarAcessoEstudio();

      setAula((prev) =>
        prev
          ? {
              ...prev,
              ...aulaFinalizada,
            }
          : aulaFinalizada
      );

      setBroadcastError(
        aulaFinalizada.gravacaoAtiva
          ? "Live finalizada. A gravação será processada automaticamente."
          : "Live finalizada com sucesso."
      );
    } catch (e: any) {
      if (
        estudioMontadoRef.current &&

        !estudioSessaoInvalidadaRef.current &&

        geracaoFinalizacao ===
          estudioGeracaoRef.current &&

        tokenFinalizacao === getToken()
      ) {
        setBroadcastError(
          e?.message ||
          "Falha ao finalizar transmissão."
        );
      }
    } finally {
      finalizacaoEmAndamentoRef.current =
        false;

      if (estudioMontadoRef.current) {
        setStopping(false);
      }
    }
  }

  async function copiar(texto?: string | null) {
    if (!texto) return;
    await navigator.clipboard.writeText(texto);
    toast.success("Copiado!");
  }

  function abrirPaginaDaLive() {
    if (!aulaId) return;

    navigate(`/learning/live?aulaId=${encodeURIComponent(aulaId)}`);
  }

  if (!aulaId) {
    return (
      <div className="min-h-screen bg-[#f7f7f4] p-5">
        <div className="max-w-4xl mx-auto rounded-2xl bg-white border border-slate-200 p-6">
          <h1 className="text-xl font-bold text-slate-900">Aula ao vivo não encontrada</h1>
          <p className="text-slate-600 mt-2">
            Abra essa página usando uma URL com <strong>?aulaId=ID_DA_AULA</strong>.
          </p>
          <button
            type="button"
            onClick={() => navigate("/learning")}
            className="mt-5 h-11 px-4 rounded-xl bg-green-900 text-white font-semibold"
          >
            Voltar para Learning
          </button>
        </div>
      </div>
    );
  }

  if (loadingAula) {
    return (
      <div className="min-h-screen bg-[#f7f7f4] flex items-center justify-center">
        <div className="rounded-2xl bg-white border border-slate-200 px-6 py-5 shadow-sm flex items-center gap-3 text-slate-700">
          <Loader2 className="w-5 h-5 animate-spin" />
          Carregando estúdio da live...
        </div>
      </div>
    );
  }

  if (!aula) {
    return (
      <div className="min-h-screen bg-[#f7f7f4] flex items-center justify-center p-5">
        <div className="w-full max-w-lg rounded-2xl bg-white border border-red-200 shadow-sm p-6">

          <div className="flex items-center gap-3 text-red-700">
            <AlertCircle className="w-6 h-6 shrink-0" />

            <h1 className="text-xl font-bold">
              Estúdio indisponível
            </h1>
          </div>

          <p className="mt-3 text-sm text-slate-600">
            {broadcastError ||
              "Você não possui autorização para acessar este estúdio."}
          </p>

          <div className="mt-5 flex flex-wrap gap-3">

            <button
              type="button"
              onClick={abrirPaginaDaLive}
              className="rounded-xl bg-green-800 px-4 py-3 text-sm font-semibold text-white"
            >
              Ir para a live
            </button>

            <button
              type="button"
              onClick={() => navigate("/perfil")}
              className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700"
            >
              Voltar ao perfil
            </button>

          </div>

        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7f7f4] pb-10">
      <div className="bg-[#073b25] text-white">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/learning")}
              className="h-11 w-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div>
              <div className="text-xs uppercase tracking-[0.18em] text-white/70">
                FootEra Learning
              </div>
              <div className="text-lg font-extrabold leading-tight">
                Estúdio da aula ao vivo
              </div>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2">
            {liveBadge ? (
              <span className={`rounded-full border px-3 py-1 text-sm font-bold ${liveBadge.className}`}>
                {liveBadge.label}
              </span>
            ) : null}

            <span className="rounded-full bg-white/10 px-3 py-1 text-sm font-semibold inline-flex items-center gap-2">
              <Users className="w-4 h-4" />
              {viewerCount} online
            </span>
          </div>
        </div>
      </div>

      <main className="max-w-7xl mx-auto px-4 py-6">
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_420px] gap-5">
          <section className="space-y-5">
            <div className="rounded-[26px] bg-white border border-slate-200 shadow-sm p-5">
              <div className="flex flex-col md:flex-row md:items-start gap-4 mb-5">
                <div className="h-20 w-20 rounded-2xl bg-[#0b4a2f] text-white flex items-center justify-center shrink-0">
                  <Radio className="w-9 h-9" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-sm text-[#216c43] font-bold mb-1">
                    {metodologiaTitulo}
                  </div>

                  <h1 className="text-3xl md:text-4xl font-black text-slate-950 leading-tight">
                    {aula?.titulo || "Aula ao vivo"}
                  </h1>

                  {aula?.descricao ? (
                    <p className="text-slate-600 mt-2">{aula.descricao}</p>
                  ) : null}

                  <div className="flex flex-wrap gap-2 mt-4">
                    {liveBadge ? (
                      <span className={`rounded-xl border px-3 py-2 text-sm font-bold ${liveBadge.className}`}>
                        {liveBadge.label}
                      </span>
                    ) : null}

                    {aula?.gravacaoAtiva ? (
                      <span className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-700 inline-flex items-center gap-2">
                        <Video className="w-4 h-4" />
                        Gravação automática ativa
                      </span>
                    ) : (
                      <span className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-600">
                        Gravação desativada
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {broadcastError ? (
                <div className="mb-4 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700 flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 mt-0.5 shrink-0" />
                  <div>
                    <div className="font-bold">Atenção</div>
                    <div className="text-sm">{broadcastError}</div>
                  </div>
                </div>
              ) : null}

              {broadcastError && estudioAutorizado ? (
                <button
                  type="button"
                  onClick={inicializarDispositivos}
                  className="mb-4 h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold"
                >
                  Tentar liberar câmera/microfone novamente
                </button>
              ) : null}

              {navegadorPossivelmenteIncompativel ? (
                <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-800 flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 mt-0.5 shrink-0" />
                  <div>
                    <div className="font-bold">Recomendamos usar Google Chrome</div>
                    <div className="text-sm mt-1">
                      Para transmitir aulas ao vivo, use preferencialmente Google Chrome ou Microsoft Edge,
                      sem VPN, bloqueador de anúncios ou proteção WebRTC ativa. Alguns navegadores, como Opera GX,
                      podem bloquear a transmissão mesmo com câmera e microfone funcionando.
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="relative overflow-hidden rounded-[24px] bg-[#021e14] border border-slate-900">
                {screenEnabled && screenStream ? (
                  <>
                    <video
                      ref={screenPreviewRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full aspect-video object-contain bg-black"
                    />

                    {cameraEnabled && !usandoPlaceholderCamera && cameraStream ? (
                      <div className="absolute right-4 top-4 w-[260px] max-w-[36%] overflow-hidden rounded-2xl border-2 border-white/70 bg-black shadow-xl">
                        <video
                          ref={conectarPreviewCamera}
                          autoPlay
                          muted
                          playsInline
                          className="w-full aspect-video object-cover"
                        />
                        <div className="absolute left-2 bottom-2 rounded-lg bg-black/60 px-2 py-1 text-xs font-semibold text-white">
                          Câmera
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    <video
                      ref={conectarPreviewCamera}
                      autoPlay
                      muted
                      playsInline
                      className="w-full aspect-video object-contain bg-black"
                    />

                    {!cameraEnabled && !usandoPlaceholderCamera ? (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/80 text-white">
                        <div className="text-center">
                          <CameraOff className="w-12 h-12 mx-auto mb-3 opacity-80" />
                          <div className="font-bold">Câmera desligada</div>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}

                <div className="absolute left-4 bottom-4 flex items-center gap-2">
                 {transmitindoNesteEstudio ? (
                    <span className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-black text-white">
                      LIVE
                    </span>
                  ) : (
                    <span className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-black text-white">
                      PREVIEW
                    </span>
                  )}

                  <span className="rounded-lg bg-black/55 px-3 py-1.5 text-xs font-bold text-white inline-flex items-center gap-1.5">
                    <Users className="w-4 h-4" />
                    {viewerCount}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4">
                <button
                  type="button"
                  onClick={toggleCamera}
                  disabled={!estudioAutorizado}
                  className="h-16 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 flex flex-col items-center justify-center gap-1 text-sm font-semibold text-slate-700"
                >
                  {cameraEnabled && !usandoPlaceholderCamera ? (
                    <Camera className="w-5 h-5 text-[#216c43]" />
                  ) : (
                    <CameraOff className="w-5 h-5 text-red-600" />
                  )}

                  {usandoPlaceholderCamera
                    ? "Sem câmera"
                    : `Câmera ${cameraEnabled ? "ligada" : "desligada"}`}
                </button>

                <button
                  type="button"
                  onClick={toggleMic}
                  disabled={!estudioAutorizado}
                  className="h-16 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 flex flex-col items-center justify-center gap-1 text-sm font-semibold text-slate-700"
                >
                  {micEnabled ? <Mic className="w-5 h-5 text-[#216c43]" /> : <MicOff className="w-5 h-5 text-red-600" />}
                  Microfone {micEnabled ? "ligado" : "desligado"}
                </button>

                <button
                  type="button"
                  onClick={toggleScreenShare}
                  disabled={
                    isNativeApp ||
                    !estudioAutorizado
                  }
                  title={isNativeApp ? "Disponível apenas no navegador web" : ""}
                  className={[
                    "h-16 rounded-2xl border border-slate-200 bg-white flex flex-col items-center justify-center gap-1 text-sm font-semibold",
                    isNativeApp
                      ? "opacity-50 cursor-not-allowed text-slate-400"
                      : "hover:bg-slate-50 text-slate-700",
                  ].join(" ")}
                >
                  <MonitorUp className={`w-5 h-5 ${screenEnabled ? "text-[#216c43]" : "text-slate-600"}`} />
                  {isNativeApp ? "Compartilhar tela exclusivo para o site" : screenEnabled ? "Parar tela" : "Compartilhar tela"}
                </button>

                {podeIniciarOuRetomar &&
                  !transmitindoNesteEstudio && (
                    <button
                      type="button"
                      onClick={iniciarLive}
                      disabled={
                        starting ||
                        stopping ||
                        isFinished ||
                        !estudioAutorizado
                      }
                      className="h-16 rounded-2xl bg-red-600 hover:bg-red-700 disabled:bg-slate-300 text-white flex flex-col items-center justify-center gap-1 text-sm font-bold"
                    >
                      {starting ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <Radio className="w-5 h-5" />
                      )}

                      {starting
                        ? "Iniciando..."
                        : isLive
                          ? "Retomar live"
                          : "Iniciar live"}
                    </button>
                  )}

                {isLive && (
                  <button
                    type="button"
                    onClick={finalizarLive}
                    disabled={
                      starting ||
                      stopping ||
                      !estudioAutorizado
                    }
                    className="h-16 rounded-2xl bg-slate-900 hover:bg-black disabled:bg-slate-300 text-white flex flex-col items-center justify-center gap-1 text-sm font-bold"
                  >
                    {stopping ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Square className="w-5 h-5" />
                    )}

                    {stopping
                      ? "Finalizando..."
                      : "Finalizar live"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setManualConfigOpen((v) => !v)}
                  className="h-16 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 flex flex-col items-center justify-center gap-1 text-sm font-semibold text-slate-700"
                >
                  <MoreHorizontal className="w-5 h-5" />
                  Config. IVS
                </button>
              </div>

              {!micEnabled ? (
                <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="h-10 w-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                      <MicOff className="w-5 h-5" />
                    </div>

                    <div>
                      <div className="font-black text-amber-900">
                        Microfone desligado
                      </div>
                      <div className="text-sm text-amber-800/80">
                        Você pode testar se o áudio está captando antes de ligar o microfone na live.
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={abrirTesteMicrofone}
                    className="h-11 px-5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold"
                  >
                    Testar microfone
                  </button>
                </div>
              ) : null}

              <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between gap-3 mb-3">
                  <div>
                    <div className="font-black text-[#193b2e]">
                      Volume do microfone
                    </div>
                    <div className="text-sm text-slate-500">
                      Controla o volume enviado para a live.
                    </div>
                  </div>

                  <div
                    className={`text-sm font-black ${
                      micInputVolume > 85 ? "text-red-600" : "text-slate-600"
                    }`}
                  >
                    {micInputVolume}%
                  </div>
                </div>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={micInputVolume}
                  onChange={(e) => setMicInputVolume(Number(e.target.value))}
                  className="w-full accent-[#216c43]"
                />

                <div className="mt-2 flex justify-between text-xs text-slate-400">
                  <span>Baixo</span>
                  <span>Recomendado: 60% a 80%</span>
                  <span>Alto</span>
                </div>

                {micInputVolume > 85 ? (
                  <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 font-semibold">
                    O volume está alto e pode estourar. Tente reduzir para 70%.
                  </div>
                ) : null}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">
                    Câmera
                  </label>
                  <select
                    value={selectedCameraId}
                    disabled={switchingDevice}
                    onChange={(e) => {
                      const novoCameraId = e.target.value;
                      setSelectedCameraId(novoCameraId);
                      trocarDispositivo(novoCameraId, selectedMicId, "camera");
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    {cameras.length === 0 ? (
                      <option value="">Nenhuma câmera encontrada</option>
                    ) : (
                      cameras.map((cam, index) => (
                        <option key={cam.deviceId || index} value={cam.deviceId}>
                          {cam.label || `Câmera ${index + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">
                    Microfone
                  </label>
                  <select
                    value={selectedMicId}
                    disabled={switchingDevice}
                    onChange={(e) => {
                      const novoMicId = e.target.value;
                      setSelectedMicId(novoMicId);
                      trocarDispositivo(selectedCameraId, novoMicId, "microfone");
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    {microphones.length === 0 ? (
                      <option value="">Nenhum microfone encontrado</option>
                    ) : (
                      microphones.map((mic, index) => (
                        <option key={mic.deviceId || index} value={mic.deviceId}>
                          {mic.label || `Microfone ${index + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              {manualConfigOpen ? (
                <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <div className="font-bold text-[#193b2e] mb-2">
                    Configuração Amazon IVS
                  </div>

                  <p className="text-sm text-slate-600 mb-4">
                    O canal, a chave de transmissão e a URL de reprodução
                    são preparados automaticamente pelo servidor quando você
                    clica em Iniciar live. Os dados abaixo são disponibilizados
                    para diagnóstico, e a chave de transmissão é protegida.
                  </p>

                  <div className="space-y-3">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1">
                        Ingest endpoint
                      </label>
                      <input
                        value={broadcastConfig.ingestEndpoint}
                        readOnly
                        placeholder="Ex.: xxxxx.global-contribute.live-video.net"
                        className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1">
                        Stream key
                      </label>
                      <input
                        type="password"
                        autoComplete="off"
                        readOnly
                        value={broadcastConfig.streamKey ? "****************" : ""}
                        placeholder="Gerenciada automaticamente pelo servidor"
                        className="w-full rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 outline-none cursor-default"
                      />

                      <p className="mt-1 text-xs text-slate-500">
                        A chave de transmissão é gerenciada automaticamente
                        pelo servidor por motivos de segurança.
                      </p>
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1">
                        Playback URL
                      </label>
                      <div className="flex gap-2">
                        <input
                          value={broadcastConfig.playbackUrl || ""}
                          readOnly
                          placeholder="URL HLS para os alunos assistirem"
                          className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => copiar(broadcastConfig.playbackUrl)}
                          className="h-12 w-12 rounded-xl border border-slate-300 bg-white flex items-center justify-center"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-[#216c43] mt-0.5 shrink-0" />

                  <div className="flex-1">
                    <div className="font-bold text-[#193b2e]">
                      Após a aula, a gravação poderá ser disponibilizada como replay.
                    </div>

                    <div className="text-sm text-slate-600 mt-1">
                      Quando o replay estiver disponível, o criador também pode abrir a página normal da live
                      para assistir como os alunos.
                    </div>

                    <div className="mt-4 flex flex-col sm:flex-row gap-2">
                      <button
                        type="button"
                        onClick={abrirPaginaDaLive}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#216c43] px-4 py-3 text-sm font-black text-white hover:bg-[#185333]"
                      >
                        <Video className="w-4 h-4" />
                        {aula?.status === "FINALIZADA" && aula?.replayDisponivel
                          ? "Ver replay da live"
                          : "Ver página da live"}
                      </button>
                    </div>

                    {aula?.status === "FINALIZADA" && aula?.replayDisponivel ? (
                      <p className="mt-2 text-xs font-semibold text-emerald-800">
                        Replay disponível. Clique para assistir na página pública da aula.
                      </p>
                    ) : aula?.status === "FINALIZADA" ? (
                      <p className="mt-2 text-xs font-semibold text-amber-700">
                        A live foi finalizada, mas o replay ainda pode estar processando.
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </section>

          <aside className="space-y-5">
            <div className="rounded-[24px] bg-white border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <div className="font-black text-[#193b2e]">Resumo da aula</div>
                  <div className="text-sm text-slate-500">Controle da transmissão</div>
                </div>

                <Radio className={isLive ? "w-5 h-5 text-red-600" : "w-5 h-5 text-slate-400"} />
              </div>

              <div className="p-5 space-y-4 text-sm">
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Status</span>
                  <span className="font-bold text-slate-800">{aula?.status || "-"}</span>
                </div>

                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Início previsto</span>
                  <span className="font-bold text-slate-800 text-right">
                    {formatarDataHora(aula?.dataInicio)}
                  </span>
                </div>

                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Término previsto</span>
                  <span className="font-bold text-slate-800 text-right">
                    {aula?.dataFim ? formatarDataHora(aula.dataFim) : "Não definido"}
                  </span>
                </div>

                <div className="flex justify-between gap-4">
                  <span>Participantes</span>
                  <strong>{aula?.totalParticipantes ?? 0}</strong>
                </div>

                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Chat</span>
                  <span className="font-bold text-slate-800">
                    {aula?.chatAtivo ? "Ativo" : "Desativado"}
                  </span>
                </div>

                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Replay</span>
                  <span className="font-bold text-slate-800">
                    {aula?.replayDisponivel ? "Disponível" : "Ainda não disponível"}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-[24px] bg-white border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div className="font-black text-[#193b2e] flex items-center gap-2">
                  <MessageCircle className="w-5 h-5" />
                  Chat / Perguntas
                </div>

                <div className="text-sm text-slate-500">
                  {messages.length} mensagens
                </div>
              </div>

              <div className="h-[430px] overflow-y-auto p-5 space-y-4">
                {messages.length ? (
                  messages.map((msg) => {
                    const ehMinhaMensagem =
                      String(msg.usuarioId) ===
                      String(usuarioIdAtual);

                    const podeApagar =
                      ehMinhaMensagem &&
                      msg.tipo !== "SISTEMA";

                    return (
                      <div
                        key={msg.id}
                        className="flex items-start gap-3"
                      >
                        <Avatar
                          foto={msg.usuario?.foto}
                          alt={
                            msg.usuario?.nome ||
                            "Usuário"
                          }
                          className="h-9 w-9"
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <div className="truncate text-sm font-bold text-slate-800">
                                  {msg.usuario?.nome ||
                                    "Usuário"}
                                </div>

                                <div className="shrink-0 text-xs text-slate-400">
                                  {formatarHora(
                                    msg.criadoEm
                                  )}
                                </div>
                              </div>
                            </div>

                            {podeApagar && (
                              <button
                                type="button"
                                disabled={
                                  apagandoMensagemId ===
                                  msg.id
                                }
                                onClick={() =>
                                  void apagarMensagem(
                                    msg
                                  )
                                }
                                title="Apagar mensagem"
                                aria-label="Apagar mensagem"
                                className="
                                  flex h-8 w-8
                                  shrink-0 items-center
                                  justify-center
                                  rounded-full
                                  text-red-500
                                  hover:bg-red-50
                                  disabled:opacity-50
                                "
                              >
                                {apagandoMensagemId ===
                                msg.id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            )}
                          </div>

                          <div
                            className={`mt-1 text-sm leading-relaxed ${
                              msg.tipo === "ALERTA"
                                ? "text-amber-700"
                                : msg.tipo ===
                                  "SISTEMA"
                                ? "italic text-slate-500"
                                : "text-slate-700"
                            }`}
                          >
                            {msg.mensagem}
                          </div>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="h-full flex items-center justify-center text-center text-slate-500">
                    <div>
                      <MessageCircle className="w-10 h-10 mx-auto mb-3 opacity-40" />
                      Nenhuma mensagem ainda.
                    </div>
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-slate-100">
                <div className="flex gap-2">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") enviarMensagem();
                    }}
                    disabled={!aula?.chatAtivo}
                    placeholder={aula?.chatAtivo ? "Escreva uma mensagem..." : "Chat desativado"}
                    className="flex-1 rounded-xl border border-slate-300 px-4 py-3 outline-none disabled:bg-slate-100"
                  />

                  <button
                    type="button"
                    onClick={enviarMensagem}
                    disabled={sendingMessage || !aula?.chatAtivo || !chatInput.trim()}
                    className="h-12 w-12 rounded-xl bg-[#216c43] text-white flex items-center justify-center disabled:bg-slate-300"
                  >
                    {sendingMessage ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Send className="w-5 h-5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </main>

{micTestOpen ? (
  <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
    <div className="w-full max-w-lg rounded-[26px] bg-white shadow-2xl border border-slate-200 overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
        <div>
          <div className="text-xs uppercase tracking-[0.16em] text-slate-500 font-bold">
            Teste de áudio
          </div>
          <h2 className="text-xl font-black text-[#193b2e]">
            Testar microfone
          </h2>
        </div>

        <button
          type="button"
          onClick={fecharTesteMicrofone}
          className="h-10 w-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black"
        >
          ×
        </button>
      </div>

      <div className="p-5 space-y-5">
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1">
            Microfone para teste
          </label>

          <select
            value={micTestSelectedId}
            onChange={(e) => trocarMicrofoneDoTeste(e.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none"
          >
            {microphones.length === 0 ? (
              <option value="">Nenhum microfone encontrado</option>
            ) : (
              microphones.map((mic, index) => (
                <option key={mic.deviceId || index} value={mic.deviceId}>
                  {mic.label || `Microfone ${index + 1}`}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="font-bold text-slate-800">
              Nível de entrada
            </div>

            <div className="text-sm font-bold text-slate-500">
              {micTestStarting ? "Iniciando..." : `${micTestLevel}%`}
            </div>
          </div>

          <div className="h-5 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-100 ${
                micTestLevel > 70
                  ? "bg-red-500"
                  : micTestLevel > 35
                    ? "bg-amber-500"
                    : "bg-emerald-500"
              }`}
              style={{ width: `${Math.max(4, micTestLevel)}%` }}
            />
          </div>

          <div className="mt-3 text-sm text-slate-600">
            {micTestLevel > 85
              ? "O áudio está muito alto e pode estourar. Reduza o volume do microfone."
              : "Fale perto do microfone. Se a barra mexer, o áudio está sendo captado."}
          </div>
          <div className="mt-2 text-xs text-amber-700 font-semibold">
            Para escutar seu próprio microfone, use fone de ouvido para evitar eco ou microfonia.
          </div>
        </div>

<div className="rounded-2xl border border-slate-200 bg-white p-4">
  <div className="flex items-center justify-between mb-2">
    <div>
      <div className="font-bold text-slate-800">
        Volume para escutar
      </div>
      <div className="text-sm text-slate-500">
        Controla o volume do retorno no seu fone.
      </div>
    </div>

    <div className="text-sm font-black text-slate-600">
      {micMonitorVolume}%
    </div>
  </div>

  <input
    type="range"
    min={0}
    max={100}
    value={micMonitorVolume}
    onChange={(e) => setMicMonitorVolume(Number(e.target.value))}
    className="w-full accent-[#216c43]"
  />

  <div className="mt-2 text-xs text-amber-700 font-semibold">
    Use fone de ouvido. Se usar alto-falante, pode gerar eco ou microfonia.
  </div>
</div>

        {micTestError ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700 flex gap-3">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="text-sm">{micTestError}</div>
          </div>
        ) : null}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={() => iniciarMonitoramentoMicrofone(micTestSelectedId)}
            disabled={micTestStarting}
            className="h-12 flex-1 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 disabled:bg-slate-100"
          >
            {micTestStarting ? "Testando..." : "Testar novamente"}
          </button>

          <button
            type="button"
            onClick={toggleEscutarMicrofoneTeste}
            disabled={micTestStarting || !!micTestError}
            className={`h-12 flex-1 rounded-xl font-bold disabled:bg-slate-100 disabled:text-slate-400 ${
              micTestListening
                ? "bg-red-600 hover:bg-red-700 text-white"
                : "border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
            }`}
          >
            {micTestListening ? "Parar de escutar" : "Escutar meu microfone"}
          </button>

          <button
            type="button"
            onClick={aplicarMicrofoneTestado}
            disabled={!micTestSelectedId || switchingDevice}
            className="h-12 flex-1 rounded-xl bg-[#216c43] hover:bg-[#185334] text-white font-bold disabled:bg-slate-300"
          >
            Usar este microfone
          </button>
        </div>
      </div>
    </div>
  </div>
) : null}

    </div>
  );
}
