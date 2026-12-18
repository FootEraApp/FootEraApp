import { toast } from "@/lib/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircle,
  PlayCircle,
  Radio,
  Send,
  Users,
  Trash2,
  Video,
} from "lucide-react";
import { API } from "@/config.js";
import CoverImage from "../../components/shared/CoverImage";
import Avatar from "../../components/shared/Avatar";
import ReplayPrivadoPlayer from "../../components/learning/ReplayPrivadoPlayer";
import CancelarInscricaoLive from "../../components/learning/CancelarInscricaoLive";
import ResponderConviteLive from "../../components/learning/ResponderConviteLive";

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
  videoGravadoUrl?: string | null;
  replayPrivadoObrigatorio?: boolean;
  playbackPrivadoObrigatorio?: boolean;
  playbackCanalId?: string | null;
  thumbUrl?: string | null;
  chatAtivo: boolean;
  gravacaoAtiva: boolean;
  replayDisponivel: boolean;
  contextoTipo?: string | null;
  replayExpiraEm?:
    | string
    | null;
  replayExpirado?:
    boolean;
  segundosRestantes?:
    number
    | null;
  isOwner?:
    boolean;
  acesso?: {
    temAcesso:
      boolean;
    inscritoIndividualmente?: boolean;
    podeDesinscrever?: boolean;
    isOwner:
      boolean;
    isConvidadoFootEra?:
      boolean;
    precisaLogin?:
      boolean;
    precisaInscricao?: boolean;
    precisaPagamento?:
      boolean;
    produtoTipo?:
      | "METODOLOGIA"
      | "METODOLOGIA_AVULSA"
      | "AULA_AO_VIVO";
    conviteStatus?:
      | "PENDENTE"
      | "ACEITO"
      | "RECUSADO"
      | null;
    podeResponderConvite?: boolean;
    planoId?:
      string
      | null;
    preco?:
      number
      | null;
    replayExpiraEm?:
      string
      | null;
    replayExpirado?:
      boolean;
    segundosRestantes?:
      number
      | null;
    motivo?:
      | "PRECISA_LOGIN"
      | "PRECISA_PAGAMENTO"
      | "REPLAY_EXPIRADO"
      | string
      | null;
  };
  ivsRecordingStatus?:
    | "CONFIGURADA"
    | "PROCESSANDO"
    | "DISPONIVEL"
    | "NAO_CONFIGURADA"
    | string
    | null;
  totalMensagens?: number;
  totalParticipantes?: number;
  totalOnline?: number;
  totalAcessosUnicos?: number;
  metodologia?: {
    id: string;
    titulo: string;
    capaUrl?: string | null;
    criadorUsuario?: {
      nome?: string | null;
      foto?: string | null;
    } | null;
  } | null;
  metodologiaAvulsa?: {
    id: string;
    titulo: string;
    capaUrl?: string | null;
    criadorUsuario?: {
      nome?: string | null;
      foto?: string | null;
    } | null;
  } | null;
  estrutura?: {
    id: string;
    titulo?: string | null;
  } | null;
  estruturaAvulsa?: {
    id: string;
    titulo?: string | null;
  } | null;
  item?: {
    id: string;
    titulo?: string | null;
    tipo?: string | null;
  } | null;
  itemAvulsa?: {
    id: string;
    titulo?: string | null;
    tipo?: string | null;
  } | null;
  metodologiaId?: string | null;
  metodologiaAvulsaId?: string | null;
  estruturaId?: string | null;
  estruturaAvulsaId?: string | null;
  itemId?: string | null;
  itemAvulsaId?: string | null;
};

type CredencialPlaybackLive = {
  aulaId: string;
  canalId: string;
  url: string;
  expiraEm: number;
  geracao: number;
  tokenAutenticacao: string;
  sessaoId: string;
  sessaoExpiraEm: number;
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

function getAulaIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get("aulaId") || params.get("id") || "";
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

function tempoAteLive(dataInicio?: string | null) {
  if (!dataInicio) return "";

  const inicio = new Date(dataInicio).getTime();
  const agora = Date.now();
  const diff = inicio - agora;

  if (Number.isNaN(inicio)) return "";
  if (diff <= 0) return "A live deve começar em instantes.";

  const minutos = Math.floor(diff / 60000);
  const horas = Math.floor(minutos / 60);
  const dias = Math.floor(horas / 24);

  if (dias > 0) return `Começa em ${dias} dia${dias > 1 ? "s" : ""}.`;
  if (horas > 0) return `Começa em ${horas} hora${horas > 1 ? "s" : ""}.`;
  return `Começa em ${Math.max(minutos, 1)} minuto${minutos > 1 ? "s" : ""}.`;
}

function carregarScriptIvsPlayer(): Promise<any> {
  return new Promise((resolve, reject) => {
    const w = window as any;

    if (w.IVSPlayer) {
      resolve(w.IVSPlayer);
      return;
    }

    const scriptExistente = document.querySelector(
      'script[data-ivs-player="true"]'
    ) as HTMLScriptElement | null;

    if (scriptExistente) {
      scriptExistente.addEventListener("load", () => {
        if (w.IVSPlayer) resolve(w.IVSPlayer);
        else reject(new Error("IVS Player carregou, mas não ficou disponível."));
      });

      scriptExistente.addEventListener("error", () => {
        reject(new Error("Falha ao carregar o script do IVS Player."));
      });

      return;
    }

    const script = document.createElement("script");
    script.src = "https://player.live-video.net/1.51.0/amazon-ivs-player.min.js";
    script.async = true;
    script.dataset.ivsPlayer = "true";

    script.onload = () => {
      if (w.IVSPlayer) {
        resolve(w.IVSPlayer);
      } else {
        reject(new Error("IVS Player carregou, mas não ficou disponível."));
      }
    };

    script.onerror = () => {
      reject(new Error("Falha ao carregar o script do IVS Player."));
    };

    document.body.appendChild(script);
  });
}

export default function LearningLivePage() {
  const [, navigate] = useLocation();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ivsPlayerRef = useRef<any>(null);
  const [replayTerminou, setReplayTerminou] = useState(false);
  const [replayConclusaoConfirmada, setReplayConclusaoConfirmada] = useState(false);
  const salvandoReplayRef = useRef(false);

  const replayPosicaoRef = useRef(0);
  const replayConcluidoAnteriormenteRef = useRef(false);

  const replayRestauradoRef = useRef(false);

  const replayCarregandoRef = useRef(false);
  const replaySessaoIdRef = useRef<string>("");
  const replayReproduzindoRef = useRef(false);
  const replayPausadoUsuarioRef = useRef(false);
  const replayRequisicaoAmostraRef = useRef(false);
  const replayFinalizandoRef = useRef(false);
  // Um player IVS novo para cada reprodução; não reutilizar a instância em ENDED.
  const [replayPlayerKey, setReplayPlayerKey] = useState(0);
  const replayIgnorarRetomadaRef = useRef(false);
  const replayIniciouRef = useRef(false);
  const replayTerminouRef = useRef(false);
  const [replayPercentual, setReplayPercentual] = useState<number | null>(null);

  const progressoMarcadoRef = useRef(false);
  const conclusaoEmAndamentoRef = useRef(false);
  const aulaAtualRef = useRef<AulaAoVivoDetalhe | null>(null);

  const geracaoAcessoLiveRef =
    useRef(0);

  const paginaLiveMontadaRef =
    useRef(false);

  const consultaAcessoLiveRef =
    useRef(false);

  const acessoLiveValidoAteRef =
    useRef(0);

  const credencialPlaybackRef =
    useRef<CredencialPlaybackLive | null>(null);

  function acessoLiveContinuaValido(
    geracao: number,
    token: string,
  ) {
    return (
      paginaLiveMontadaRef.current &&

      geracao ===
        geracaoAcessoLiveRef.current &&

      token === getToken() &&

      Date.now() <
        acessoLiveValidoAteRef.current
    );
  }

  const [aulaId] = useState(() => getAulaIdFromUrl());
  const [aula, setAula] = useState<AulaAoVivoDetalhe | null>(null);
  const [loadingAula, setLoadingAula] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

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
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [playerLoading, setPlayerLoading] = useState(false);
  const [
    replaySincronizando,
    setReplaySincronizando,
  ] = useState(false);

  const [
    replayMensagem,
    setReplayMensagem,
  ] = useState<string | null>(
    null
  );

  const isLive = aula?.status === "AO_VIVO";
  const isScheduled = aula?.status === "AGENDADA";
  const isFinished = aula?.status === "FINALIZADA";
  const isCanceled = aula?.status === "CANCELADA";

  const totalAcessosUnicos =
    aula?.totalAcessosUnicos ??
    aula?.totalParticipantes ??
    0;

  const contadorPessoas =
    isLive
      ? aula?.totalOnline ?? 0
      : isFinished
      ? totalAcessosUnicos
      : 0;

  const textoContadorPessoas =
    isLive
      ? "online agora"
      : isFinished
      ? "acessos únicos"
      : "participantes";

  const metodologiaTitulo =
    aula?.metodologia?.titulo ||
    aula?.metodologiaAvulsa?.titulo ||
    (aula?.contextoTipo === "CLUBE"
      ? "FootEra Clube"
      : aula?.contextoTipo === "ESCOLA"
        ? "FootEra Escolinha"
        : "FootEra Learning");

  const capaUrl =
    aula?.metodologia?.capaUrl ||
    aula?.metodologiaAvulsa?.capaUrl ||
    aula?.thumbUrl ||
    null;

  const criadorNome =
    aula?.metodologia?.criadorUsuario?.nome ||
    aula?.metodologiaAvulsa?.criadorUsuario?.nome ||
    (aula?.contextoTipo === "CLUBE"
      ? "Clube organizador"
      : aula?.contextoTipo === "ESCOLA"
        ? "Escolinha organizadora"
        : "Professor FootEra");

  const criadorFoto =
    aula?.metodologia?.criadorUsuario?.foto ||
    aula?.metodologiaAvulsa?.criadorUsuario?.foto ||
    null;

  const streamAtual =
    useMemo(() => {
      if (
        aula?.acesso?.temAcesso !== true
      ) {
        return "";
      }

      if (isLive) {
        return aula.urlStream || "";
      }

      if (
        isFinished &&
        aula.replayDisponivel &&
        !aula.replayExpirado
      ) {
        if (
          aula.replayPrivadoObrigatorio === true
        ) {
          return "";
        }

        return aula.videoGravadoUrl || "";
      }

      return "";
    }, [
      aula?.acesso?.temAcesso,
      aula?.urlStream,
      aula?.videoGravadoUrl,
      aula?.replayDisponivel,
      aula?.replayExpirado,
      aula?.replayPrivadoObrigatorio,
      isLive,
      isFinished,
    ]);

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
        label: aula.replayDisponivel ? "Replay disponível" : "Live finalizada",
        className: "bg-slate-100 text-slate-700 border-slate-200",
      };
    }

    return {
      label: "Cancelada",
      className: "bg-slate-100 text-slate-700 border-slate-200",
    };
  }, [aula]);

  useEffect(() => {
    aulaAtualRef.current = aula;
  }, [aula]);

  const ehReplay =
    aula?.status === "FINALIZADA" &&
    aula?.replayDisponivel === true &&
    aula?.replayExpirado !== true &&
    aula?.acesso?.temAcesso === true;

  const ehReplayPrivado =
    ehReplay &&
    aula?.replayPrivadoObrigatorio === true;

  async function enviarAmostraReplay(reproduzindo: boolean) {
    if (
      !paginaLiveMontadaRef.current ||

      Date.now() >=
        acessoLiveValidoAteRef.current
    ) {
      return;
    }

    if (!ehReplay || !aulaId || !replaySessaoIdRef.current || replayRequisicaoAmostraRef.current) return;
    const token = getToken();
    const player = ivsPlayerRef.current;
    if (!token || !player) return;
    const posicaoSegundos = Number(player.getPosition?.() ?? NaN);
    const duracaoSegundos = Number(player.getDuration?.() ?? NaN);
    if (!Number.isFinite(posicaoSegundos) || posicaoSegundos < 0 ||
        !Number.isFinite(duracaoSegundos) || duracaoSegundos <= 0) return;
    const sessaoDaAmostra = replaySessaoIdRef.current;
    replayRequisicaoAmostraRef.current = true;

    const controlador = new AbortController();

    const timeoutAmostra = window.setTimeout(
      () => controlador.abort(),
      5000
    );

    try {
      const resposta = await fetch(
        `${API.BASE_URL}/api/learning/eventos/aulas/${encodeURIComponent(aulaId)}/reproducao`,
        {
          signal: controlador.signal,

          method: "POST",

          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },

          body: JSON.stringify({
            sessaoId: sessaoDaAmostra,
            posicaoSegundos,
            duracaoSegundos,
            reproduzindo,
          }),
        }
      );
      if (!resposta.ok) {
        console.warn("[REPLAY] Amostra rejeitada:", resposta.status);
      } else {
        const dados = await resposta.json().catch(() => ({}));
        const percentual = Number(dados?.percentualAssistido);
        // Nunca sobrescrever a porcentagem final com resposta atrasada de amostra.
        if (
          sessaoDaAmostra === replaySessaoIdRef.current &&
          !replayFinalizandoRef.current &&
          !replayTerminouRef.current &&
          Number.isFinite(percentual)
        ) {
          setReplayPercentual(percentual);
        }
      }
    } catch (e) {
      console.error("[REPLAY] Falha na amostra:", e);
    } finally {
      window.clearTimeout(timeoutAmostra);
      replayRequisicaoAmostraRef.current = false;
    }
  }

  async function buscarProgressoReplay() {
    if (!aulaId || !ehReplay) return 0;

    const token = getToken();

    if (!token) return 0;

    const resposta = await fetch(
      `${API.BASE_URL}/api/learning/eventos/aulas/${encodeURIComponent(
        aulaId
      )}/progresso-video`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    if (!resposta.ok) {
      throw new Error(
        `Erro ao consultar progresso: ${resposta.status}`
      );
    }

    const json = await resposta.json();

    // Ajustar ao formato exato retornado pelo controller.
    const progresso = json?.item ?? json?.progresso ?? json;

    replayConcluidoAnteriormenteRef.current =
      progresso?.concluido === true;
    const percentual = Number(progresso?.percentualAssistido);
    if (Number.isFinite(percentual)) setReplayPercentual(percentual);

    if (replayConcluidoAnteriormenteRef.current) {
      return 0;
    }

    return Math.max(
      0,
      Number(
        progresso?.posicaoSegundos ??
        progresso?.posicaoAtualSegundos ??
        0
      ) || 0
    );
  }

  async function salvarProgressoReplay(
    posicaoSegundos: number,
    duracaoSegundos: number | null,
    concluido = false,
    reiniciar = false
  ) {
    if (!aulaId || !ehReplay) {
      throw new Error(
        "Replay não identificado."
      );
    }

    const token = getToken();

    if (!token) {
      throw new Error(
        "Faça login para salvar o progresso."
      );
    }

    const controlador = new AbortController();

    const limite = window.setTimeout(
      () => controlador.abort(),
      12000
    );

    try {
      const resposta = await fetch(
        `${API.BASE_URL}/api/learning/eventos/aulas/${encodeURIComponent(
          aulaId
        )}/progresso-video`,
        {
          signal: controlador.signal,

          method: "PATCH",

          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },

          body: JSON.stringify({
            posicaoSegundos,
            duracaoSegundos,
            capturadoEm: new Date().toISOString(),
            concluido,
            reiniciar,
          }),
        }
      );

      const resultado = await resposta.json();

      if (!resposta.ok) {
        const erro: any = new Error(
          resultado?.message ||
          `Erro ao salvar progresso: ${resposta.status}`
        );

        erro.status = resposta.status;
        erro.code = resultado?.code;
        erro.percentualAssistido =
          resultado?.percentualAssistido;

        throw erro;
      }

      return resultado;

    } catch (error: any) {
      if (error?.name === "AbortError") {
        throw new Error(
          "O servidor demorou para responder. Tente novamente."
        );
      }

      throw error;

    } finally {
      window.clearTimeout(limite);
    }
  }

  async function assistirReplayNovamente() {
    if (!streamAtual || !ehReplay || replayCarregandoRef.current) return;

    // Esconde o aviso imediatamente ao clicar, e invalida as respostas
    // pendentes da reprodução anterior.
    replayCarregandoRef.current = true;
    replayFinalizandoRef.current = true;
    replayTerminouRef.current = false;
    replayIniciouRef.current = false;
    replaySessaoIdRef.current = crypto.randomUUID();
    setReplayTerminou(false);
    setReplayConclusaoConfirmada(false);
    setReplayMensagem(null);
    setPlayerError(null);
    setPlayerLoading(true);

    try {
      await salvarProgressoReplay(
        0,
        null,
        false,
        false
      );

      replayPosicaoRef.current = 0;
      replayRestauradoRef.current = false;
      replayReproduzindoRef.current = false;
      replayPausadoUsuarioRef.current = false;
      replayIgnorarRetomadaRef.current = true;

      // Descarta o player que ficou em ENDED/BUFFERING. React monta um <video>
      // novo e o effect cria uma instância IVS limpa a partir do segundo zero.
      setReplayPlayerKey((anterior) => anterior + 1);
    } catch (error: any) {
      console.error("[REPLAY] Erro ao reiniciar reprodução:", error);
      setReplayTerminou(true);
      replayTerminouRef.current = true;
      replayFinalizandoRef.current = false;
      setPlayerLoading(false);
      setReplayMensagem(
        error?.message || "Não foi possível reiniciar o replay. Tente novamente."
      );
    } finally {
      replayCarregandoRef.current = false;
    }
  }

  async function salvarPosicaoAtualReplay() {
    if (
      !ehReplay ||
      replayFinalizandoRef.current ||
      replayTerminouRef.current ||
      replayCarregandoRef.current
    ) {
      return;
    }

    const player = ivsPlayerRef.current;

    if (!player || salvandoReplayRef.current) {
      return;
    }

    const posicao = Number(
      player.getPosition?.() ?? 0
    );

    const duracao = Number(
      player.getDuration?.() ?? 0
    );

    if (
      !Number.isFinite(posicao) ||
      posicao <= 0
    ) {
      return;
    }

    salvandoReplayRef.current = true;

    try {
      await salvarProgressoReplay(
        posicao,
        Number.isFinite(duracao) && duracao > 0
          ? duracao
          : null
      );
    } catch (error) {
      console.error(
        "[REPLAY] Erro ao salvar posição:",
        error
      );
    } finally {
      salvandoReplayRef.current = false;
    }
  }

  useEffect(() => {
    paginaLiveMontadaRef.current =
      true;

    if (!aulaId) {
      setLoadingAula(false);

      setPageError(
        "Aula ao vivo não encontrada."
      );

      return;
    }

    void carregarAula().then(() => {
      void carregarMensagens();
    });

    const interval =
      window.setInterval(() => {
        void carregarAula(false).then(() => {
          void carregarMensagens(false);
        });
      }, 8000);

    const verificarAutorizacao = () => {
      if (
        acessoLiveValidoAteRef.current > 0 &&

        Date.now() >=
          acessoLiveValidoAteRef.current
      ) {
        geracaoAcessoLiveRef.current += 1;

        acessoLiveValidoAteRef.current =
          0;

        interromperReproducaoSemAutorizacao();

        setAula(null);

        setPageError(
          "O acesso à transmissão expirou. Atualize a página para continuar."
        );
      }
    };

    const intervaloAutorizacao =
      window.setInterval(
        verificarAutorizacao,
        1000
      );

    const tratarMudancaAutenticacao =
      () => {
        geracaoAcessoLiveRef.current += 1;

        acessoLiveValidoAteRef.current =
          0;

        interromperReproducaoSemAutorizacao();

        setAula(null);

        setPageError(
          "Sua sessão foi alterada. Confirme novamente seu acesso."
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
        tratarMudancaAutenticacao();
      }
    };

    window.addEventListener(
      "footera:auth-changed",
      tratarMudancaAutenticacao
    );

    window.addEventListener(
      "storage",
      tratarMudancaStorage
    );

    document.addEventListener(
      "visibilitychange",
      verificarAutorizacao
    );

    return () => {
      paginaLiveMontadaRef.current =
        false;

      geracaoAcessoLiveRef.current += 1;

      acessoLiveValidoAteRef.current =
        0;

      window.clearInterval(interval);

      window.clearInterval(
        intervaloAutorizacao
      );

      window.removeEventListener(
        "footera:auth-changed",
        tratarMudancaAutenticacao
      );

      window.removeEventListener(
        "storage",
        tratarMudancaStorage
      );

      document.removeEventListener(
        "visibilitychange",
        verificarAutorizacao
      );
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aulaId]);

  useEffect(() => {
    if (!aulaId) {
      return;
    }

    const ehDono =
      aula?.acesso
        ?.isOwner ===
        true ||
      aula?.isOwner ===
        true;

    if (!ehDono) {
      return;
    }

    if (
      aula?.replayExpirado
    ) {
      return;
    }

    if (
      aula?.status !==
        "FINALIZADA"
    ) {
      return;
    }

    if (
      aula
        .replayDisponivel
    ) {
      return;
    }

    if (
      !aula
        .gravacaoAtiva
    ) {
      return;
    }

    if (
      aula
        .ivsRecordingStatus ===
        "NAO_CONFIGURADA"
    ) {
      return;
    }

    void sincronizarReplay(
      false
    );

    const intervalo =
      window.setInterval(
        () => {
          void sincronizarReplay(
            false
          );
        },
        30_000
      );

    return () => {
      window.clearInterval(
        intervalo
      );
    };
  }, [
    aulaId,
    aula?.status,
    aula?.replayDisponivel,
    aula?.gravacaoAtiva,
    aula?.ivsRecordingStatus,
    aula?.replayExpirado,
    aula?.isOwner,
    aula?.acesso?.isOwner,
  ]);

  useEffect(() => {
    if (!aulaId) return;

    registrarPresenca(false);

    const interval = window.setInterval(() => {
      registrarPresenca(false);
    }, 12000);

    return () => {
      window.clearInterval(interval);

      const token = getToken();
      if (!token) return;

      fetch(`${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/presenca/sair`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        keepalive: true,
      }).catch(() => null);
    };
  }, [aulaId]);

  useEffect(() => {
    if (
      !streamAtual ||
      !videoRef.current
    ) {
      return;
    }

    const geracaoPlayer =
      geracaoAcessoLiveRef.current;

    const tokenPlayer =
      getToken();

    let player: any = null;
    let cancelled = false;

    let removerEventosVideo:
      (() => void) | null = null;

    function playerAutorizado() {
      return (
        !cancelled &&

        acessoLiveContinuaValido(
          geracaoPlayer,
          tokenPlayer,
        )
      );
    }

    if (!playerAutorizado()) {
      return;
    }

    async function prepararPlayerIvs() {
      try {
        setPlayerLoading(true);
        setPlayerError(null);

        const video = videoRef.current;
        if (!video) return;

        setReplayTerminou(false);
        setReplayConclusaoConfirmada(false);
        setReplayMensagem(null);
        replayTerminouRef.current = false;
        replayIniciouRef.current = false;
        replaySessaoIdRef.current = crypto.randomUUID();
        replayFinalizandoRef.current = false;
        replayReproduzindoRef.current = false;
        replayPausadoUsuarioRef.current = false;
        replayRestauradoRef.current = false;
        replayPosicaoRef.current = 0;

        if (ehReplay && !replayIgnorarRetomadaRef.current) {
          try {
            replayCarregandoRef.current = true;

            const posicaoRecuperada =
              await buscarProgressoReplay();

            if (!playerAutorizado()) {
              return;
            }

            replayPosicaoRef.current =
              posicaoRecuperada;

            console.log(
              "[REPLAY] Posição recuperada:",
              replayPosicaoRef.current
            );
          } catch (error) {
            console.error(
              "[REPLAY] Falha ao recuperar progresso:",
              error
            );
          } finally {
            replayCarregandoRef.current = false;
          }
        }

        // O reinício já foi persistido como posição zero no servidor.
        replayIgnorarRetomadaRef.current = false;
        if (!playerAutorizado()) {
          return;
        }

        const IVSPlayer =
          await carregarScriptIvsPlayer();

        if (!playerAutorizado()) {
          return;
        }

        if (IVSPlayer.isPlayerSupported && !IVSPlayer.isPlayerSupported) {
          throw new Error("Seu navegador não suporta o Amazon IVS Player.");
        }

        player = IVSPlayer.create();
        ivsPlayerRef.current = player;

        const PlayerState = IVSPlayer.PlayerState;
        const PlayerEventType = IVSPlayer.PlayerEventType;

        player.attachHTMLVideoElement(video);

        player.addEventListener(PlayerState.READY, () => {
          if (
            !playerAutorizado() ||
            ivsPlayerRef.current !== player
          ) {
            return;
          }

          console.log("[IVS PLAYER] READY");

          if (
            !ehReplay ||
            replayRestauradoRef.current
          ) {
            return;
          }

          const posicao = replayPosicaoRef.current;

          try {
            if (posicao > 0) {
              player.seekTo(posicao);
              console.log("[REPLAY] Posição restaurada:", posicao);
            }
            // Também libera a tela quando a posição inicial é zero.
            replayRestauradoRef.current = true;
            setPlayerLoading(false);
          } catch (error) {
            console.error("[REPLAY] Erro ao restaurar posição:", error);
            setPlayerLoading(false);
          }
        });

        player.addEventListener(PlayerState.PLAYING, () => {
          if (
            !playerAutorizado() ||
            ivsPlayerRef.current !== player ||
            replayFinalizandoRef.current ||
            replayTerminouRef.current
          ) {
            return;
          }

          console.log("[IVS PLAYER] PLAYING");

          if (ehReplay) {
            replayPausadoUsuarioRef.current = false;
            replayReproduzindoRef.current = true;
            replayIniciouRef.current = true;
            // Registra o início da reprodução sem esperar o próximo intervalo.
            void enviarAmostraReplay(true);
            // Qualquer aviso antigo deve desaparecer enquanto o replay toca.
            replayTerminouRef.current = false;
            setReplayTerminou(false);
            setReplayMensagem(null);
          }

          setPlayerLoading(false);
          setPlayerError(null);
        });

        player.addEventListener(
          PlayerState.IDLE,
          () => {
            if (
              !playerAutorizado() ||
              ivsPlayerRef.current !== player ||
              replayFinalizandoRef.current ||
              replayTerminouRef.current ||
              replayCarregandoRef.current
            ) {
              return;
            }

            if (ehReplay) {
              replayReproduzindoRef.current = false;

              void enviarAmostraReplay(false);
              void salvarPosicaoAtualReplay();
            }
          }
        );

        player.addEventListener(PlayerState.BUFFERING, () => {
          if (!playerAutorizado() || replayFinalizandoRef.current || replayTerminouRef.current) return;
          console.log("[IVS PLAYER] BUFFERING");
          if (ehReplay) {
            replayReproduzindoRef.current = false;
            void enviarAmostraReplay(false);
          }
          setPlayerLoading(true);
        });

        // O IVS nem sempre emite ENDED quando a pessoa arrasta até o fim.
        // Validamos também no evento ended do elemento HTML e após seeked.
        // A API continua sendo a única autoridade para os 90% assistidos.
        const finalizarReplay = () => {
          if (
            !ehReplay || !playerAutorizado() || ivsPlayerRef.current !== player ||
            !replayIniciouRef.current || replayFinalizandoRef.current ||
            replayTerminouRef.current
          ) return;
          replayFinalizandoRef.current = true;
          replayReproduzindoRef.current = false;

          setPlayerLoading(false);

          try {
            player.pause?.();
          } catch (error) {
            console.warn(
              "[REPLAY] Falha ao pausar player finalizado:",
              error
            );
          }

          const sessaoNoInicio = replaySessaoIdRef.current;
          const duracao = Number(player.getDuration?.() ?? video.duration ?? 0);
          const posicao = Number(player.getPosition?.() ?? video.currentTime ?? 0);

          void (async () => {
            try {
              const limiteEspera = Date.now() + 5500;

              while (
                replayRequisicaoAmostraRef.current &&
                Date.now() < limiteEspera &&
                sessaoNoInicio === replaySessaoIdRef.current &&
                !cancelled
              ) {
                await new Promise<void>((resolve) => {
                  window.setTimeout(resolve, 100);
                });
              }

              if (
                !playerAutorizado() ||
                sessaoNoInicio !== replaySessaoIdRef.current
              ) {
                return;
              }

              await enviarAmostraReplay(false);

              if (
                !playerAutorizado() ||
                sessaoNoInicio !== replaySessaoIdRef.current
              ) {
                return;
              }

              const resultado = await salvarProgressoReplay(
                Number.isFinite(duracao) && duracao > 0 ? duracao : Math.max(0, posicao),
                Number.isFinite(duracao) && duracao > 0 ? duracao : null,
                true
              );
              if (
                resultado?.ok !== true ||
                resultado?.progresso?.concluido !== true ||
                !Number.isFinite(
                  Number(resultado?.percentualAssistido)
                ) ||
                Number(resultado.percentualAssistido) < 90
              ) {
                throw new Error(
                  "O servidor não confirmou a conclusão do replay."
                );
              }

              if (sessaoNoInicio !== replaySessaoIdRef.current) return;
              const percentualBruto = Number(resultado?.percentualAssistido);
              const percentual = Number.isFinite(percentualBruto) ? percentualBruto : null;
              if (percentual !== null) setReplayPercentual(percentual);

              const aulaAtual = aulaAtualRef.current;
              const possuiItem = Boolean(aulaAtual?.itemId || aulaAtual?.itemAvulsaId);
              const metodologiaConfirmada = aulaAtual && possuiItem
                ? await marcarAulaAoVivoComoConcluida(aulaAtual)
                : false;
              if (sessaoNoInicio !== replaySessaoIdRef.current) return;
              replayConcluidoAnteriormenteRef.current = true;
              setReplayConclusaoConfirmada(true);
              const textoPercentual = percentual === null
                ? "Você atingiu o mínimo de 90% de trechos assistidos."
                : percentual === 100
                  ? "Cobertura acumulada de 100% do replay, considerando a tolerância de amostragem."
                  : `Você possui ${percentual.toFixed(1)}% de cobertura acumulada dos trechos registrados (mínimo de 90%).`;
              setReplayMensagem(
                !possuiItem ? `${textoPercentual} Replay concluído!`
                  : metodologiaConfirmada
                    ? `${textoPercentual} Replay e item da metodologia concluídos!`
                    : `${textoPercentual} Replay concluído; conclusão da metodologia pendente.`
              );
            } catch (error: any) {
              if (
                !playerAutorizado() ||
                sessaoNoInicio !== replaySessaoIdRef.current
              ) {
                return;
              }

              if (sessaoNoInicio !== replaySessaoIdRef.current) return;
              setReplayConclusaoConfirmada(false);
              if (error?.code === "VIDEO_PERCENTUAL_INSUFICIENTE") {
                const percentual = Number(error.percentualAssistido);
                const valido = Number.isFinite(percentual) ? percentual : null;
                if (valido !== null) setReplayPercentual(valido);
                const texto = valido === null
                  ? "Você ainda não assistiu 90% dos trechos do replay. Assista aos trechos restantes para concluir."
                  : `Você assistiu ${valido.toFixed(1)}% dos trechos. Faltam ${Math.max(0, 90 - valido).toFixed(1)} pontos percentuais para concluir.`;
                setReplayMensagem(texto);
                toast.error(texto);
              } else {
                console.error("[REPLAY] Não foi possível concluir:", error);
                setReplayMensagem("Não foi possível validar o replay. Tente novamente.");
                toast.error("Não foi possível validar o replay.");
              }
              // Não grava 'fim do vídeo' como ponto de retomada em caso de rejeição.
              try {
                await salvarProgressoReplay(0, Number.isFinite(duracao) && duracao > 0 ? duracao : null);
              } catch (e) { console.error("[REPLAY] Falha ao zerar posição:", e); }
            } finally {
              if (sessaoNoInicio === replaySessaoIdRef.current && !cancelled) {
                replayTerminouRef.current = true;
                setPlayerLoading(false);
                setReplayTerminou(true);
              }
            }
          })();
        };

        player.addEventListener(
          PlayerState.ENDED,
          finalizarReplay
        );

        video.addEventListener(
          "ended",
          finalizarReplay
        );

        let timerFimReplay: number | null = null;

        const limparTimerFimReplay = () => {
          if (timerFimReplay !== null) {
            window.clearTimeout(timerFimReplay);
            timerFimReplay = null;
          }
        };

        const obterPosicaoReplay = () => {
          const duracaoIvs = Number(
            player.getDuration?.()
          );

          const posicaoIvs = Number(
            player.getPosition?.()
          );

          const duracao =
            Number.isFinite(video.duration) &&
            video.duration > 0
              ? video.duration
              : duracaoIvs;

          const posicao =
            Number.isFinite(video.currentTime)
              ? video.currentTime
              : posicaoIvs;

          return { duracao, posicao };
        };

        const verificarFimReplay = () => {
          if (
            !ehReplay ||
            !playerAutorizado() ||
            ivsPlayerRef.current !== player ||
            !replayIniciouRef.current ||
            replayFinalizandoRef.current ||
            replayTerminouRef.current
          ) {
            limparTimerFimReplay();
            return;
          }

          if (video.ended) {
            limparTimerFimReplay();
            finalizarReplay();
            return;
          }

          if (
            replayPausadoUsuarioRef.current ||
            video.seeking
          ) {
            limparTimerFimReplay();
            return;
          }

          const { duracao, posicao } =
            obterPosicaoReplay();

          if (
            !Number.isFinite(duracao) ||
            duracao <= 0 ||
            !Number.isFinite(posicao)
          ) {
            limparTimerFimReplay();
            return;
          }

          if (duracao - posicao > 1.5) {
            limparTimerFimReplay();
            return;
          }

          // Não reinicia o temporizador a cada timeupdate.
          if (timerFimReplay !== null) {
            return;
          }

          timerFimReplay = window.setTimeout(() => {
            timerFimReplay = null;

            if (
              !playerAutorizado() ||
              ivsPlayerRef.current !== player ||
              replayFinalizandoRef.current ||
              replayTerminouRef.current ||
              replayPausadoUsuarioRef.current ||
              video.seeking
            ) {
              return;
            }

            if (video.ended) {
              finalizarReplay();
              return;
            }

            const atual = obterPosicaoReplay();

            const permaneceuNoFinal =
              Number.isFinite(atual.posicao) &&
              Number.isFinite(atual.duracao) &&
              atual.duracao > 0 &&
              atual.duracao - atual.posicao <= 1.5 &&
              Math.abs(atual.posicao - posicao) < 0.15;

            if (permaneceuNoFinal) {
              console.info(
                "[REPLAY] Final detectado pelo fallback."
              );

              finalizarReplay();
              return;
            }

            // O vídeo avançou: continua verificando.
            verificarFimReplay();

          }, 2500);
        };

        const aoPausarReplay = () => {
          if (!ehReplay || cancelled) return;

          if (video.ended) {
            finalizarReplay();
            return;
          }

          replayPausadoUsuarioRef.current = true;
          replayReproduzindoRef.current = false;

          limparTimerFimReplay();

          if (
            !replayFinalizandoRef.current &&
            !replayTerminouRef.current
          ) {
            void enviarAmostraReplay(false);
          }
        };

        const limparAvisoAoReverReplay = () => {
          if (
            !ehReplay ||
            !playerAutorizado() ||
            ivsPlayerRef.current !== player ||
            replayCarregandoRef.current
          ) {
            return;
          }

          if (
            !replayTerminouRef.current &&
            !replayFinalizandoRef.current
          ) {
            return;
          }

          // Invalida respostas pendentes da reprodução anterior.
          replaySessaoIdRef.current = crypto.randomUUID();

          replayTerminouRef.current = false;
          replayFinalizandoRef.current = false;
          replayPausadoUsuarioRef.current = false;
          replayReproduzindoRef.current = false;

          setReplayTerminou(false);
          setReplayConclusaoConfirmada(false);
          setReplayMensagem(null);
          setPlayerLoading(false);

          limparTimerFimReplay();
        };

        const aoBuscarTrechoReplay = () => {
          limparTimerFimReplay();

          const { duracao, posicao } =
            obterPosicaoReplay();

          if (
            Number.isFinite(duracao) &&
            duracao > 0 &&
            Number.isFinite(posicao) &&
            duracao - posicao > 1.5
          ) {
            limparAvisoAoReverReplay();
          }
        };

        const aoTerminarBuscaReplay = () => {
          aoBuscarTrechoReplay();
          verificarFimReplay();
        };

        const aoReproduzirReplay = () => {
          if (
            !ehReplay ||
            !playerAutorizado() ||
            ivsPlayerRef.current !== player
          ) {
            return;
          }

          const { duracao, posicao } =
            obterPosicaoReplay();

          if (
            Number.isFinite(duracao) &&
            duracao > 0 &&
            Number.isFinite(posicao) &&
            duracao - posicao > 1.5
          ) {
            limparAvisoAoReverReplay();
          }

          if (
            replayFinalizandoRef.current ||
            replayTerminouRef.current
          ) {
            return;
          }

          replayPausadoUsuarioRef.current = false;

          limparTimerFimReplay();

          if (
            player.getState?.() === PlayerState.PLAYING
          ) {
            replayIniciouRef.current = true;
            replayReproduzindoRef.current = true;

            void enviarAmostraReplay(true);
          }
        };

        video.addEventListener(
          "seeked",
          aoTerminarBuscaReplay
        );

        video.addEventListener(
          "timeupdate",
          verificarFimReplay
        );

        video.addEventListener(
          "waiting",
          verificarFimReplay
        );

        video.addEventListener(
          "stalled",
          verificarFimReplay
        );

        video.addEventListener(
          "pause",
          aoPausarReplay
        );

        video.addEventListener(
          "play",
          aoReproduzirReplay
        );

        video.addEventListener(
          "playing",
          aoReproduzirReplay
        );

        video.addEventListener(
          "seeking",
          aoBuscarTrechoReplay
        );

        // Verificação independente dos eventos do navegador.
        // Alguns travamentos do IVS não emitem novos eventos.
        const intervaloFimReplay = ehReplay
          ? window.setInterval(
              verificarFimReplay,
              1000
            )
          : null;

        removerEventosVideo = () => {
          limparTimerFimReplay();

          if (intervaloFimReplay !== null) {
            window.clearInterval(intervaloFimReplay);
          }

          video.removeEventListener(
            "ended",
            finalizarReplay
          );

          video.removeEventListener(
            "seeked",
            aoTerminarBuscaReplay
          );

          video.removeEventListener(
            "timeupdate",
            verificarFimReplay
          );

          video.removeEventListener(
            "waiting",
            verificarFimReplay
          );

          video.removeEventListener(
            "stalled",
            verificarFimReplay
          );

          video.removeEventListener(
            "pause",
            aoPausarReplay
          );

          video.removeEventListener(
            "play",
            aoReproduzirReplay
          );

          video.removeEventListener(
            "playing",
            aoReproduzirReplay
          );

          video.removeEventListener(
            "seeking",
            aoBuscarTrechoReplay
          );
        };

        player.addEventListener(
          PlayerEventType.ERROR,
          () => {
            if (
              !playerAutorizado() ||
              ivsPlayerRef.current !== player
            ) {
              return;
            }

            setPlayerLoading(false);

            setPlayerError(
              "Erro ao reproduzir a transmissão."
            );

            if (!ehReplay) {
              credencialPlaybackRef.current =
                null;

              ivsPlayerRef.current =
                null;

              try {
                player.pause?.();
                player.delete?.();
              } catch {}

              void carregarAula(false);
            }
          }
        );

        player.setAutoplay?.(!ehReplay || replayPlayerKey > 0);
        player.setVolume?.(0);

        video.muted = true;
        video.autoplay = !ehReplay || replayPlayerKey > 0;
        video.playsInline = true;

        player.load(streamAtual);

        if (!ehReplay){
          try {
            await player.play();
            console.log("[IVS PLAYER] play chamado com sucesso.");
          } catch (err) {
            console.warn("[IVS PLAYER] autoplay bloqueado:", err);
            setPlayerLoading(false);
            setPlayerError("Clique no botão de play para iniciar a transmissão.");
          }
        }

        window.setTimeout(() => {
          try {
            console.log("[IVS PLAYER] version:", player.getVersion?.());
            console.log("[IVS PLAYER] state:", player.getState?.());
            console.log("[IVS PLAYER] liveLatency:", player.getLiveLatency?.());
            console.log("[IVS PLAYER] sessionId:", player.getSessionId?.());
          } catch {}
        }, 5000);
      } catch (e: any) {
        console.error("[IVS PLAYER] Falha:", e);
        setPlayerError(e?.message || "Erro ao carregar player da live.");
        setPlayerLoading(false);
      }
    }

    prepararPlayerIvs();

    return () => {
      cancelled = true;
      removerEventosVideo?.();

      if (ivsPlayerRef.current === player) {
        ivsPlayerRef.current = null;
      }

      try {
        // Ao desmontar, o elemento de vídeo será removido pelo React.
        player?.pause?.();
        player?.delete?.();
      } catch (error) {
        console.warn(
          "[IVS] Erro ao liberar player:",
          error
        );
      }

      player = null;
    };
  }, [streamAtual, aula?.id, aula?.status, aula?.replayDisponivel, replayPlayerKey]);

  useEffect(() => {
    if (
      !ehReplay ||
      ehReplayPrivado
    ) {
      return;
    }

    const intervalo = window.setInterval(() => {
      if (
        replayFinalizandoRef.current ||
        replayTerminouRef.current ||
        replayCarregandoRef.current ||
        salvandoReplayRef.current
      ) {
        return;
      }

      const player = ivsPlayerRef.current;

      if (!player) return;

      const posicao = Number(
        player.getPosition?.() ?? 0
      );

      const duracao = Number(
        player.getDuration?.() ?? 0
      );

      if (
        !Number.isFinite(posicao) ||
        posicao <= 0
      ) {
        return;
      }

      if (
        Number.isFinite(duracao) &&
        duracao > 0 &&
        posicao > duracao + 2
      ) {
        return;
      }

      void salvarPosicaoAtualReplay();
    }, 10000);

    return () => {
      window.clearInterval(intervalo);
    };
  }, [ehReplay, ehReplayPrivado, aulaId]);

  useEffect(() => {
    if (
      !ehReplay ||
      ehReplayPrivado
    ) {
      return;
    }
    const intervalo = window.setInterval(() => {
      if (
        replayReproduzindoRef.current &&
        !replayFinalizandoRef.current &&
        !replayTerminouRef.current
      ) void enviarAmostraReplay(true);
    }, 1000);
    return () => window.clearInterval(intervalo);
  }, [ehReplay, ehReplayPrivado, aulaId]);

  async function marcarAulaAoVivoComoConcluida(
    aulaAtual: AulaAoVivoDetalhe
  ): Promise<boolean> {
    const geracaoConclusao =
      geracaoAcessoLiveRef.current;

    const tokenConclusao =
      getToken();

    if (
      !tokenConclusao ||

      !acessoLiveContinuaValido(
        geracaoConclusao,
        tokenConclusao,
      )
    ) {
      return false;
    }

    if (progressoMarcadoRef.current) {
      return true;
    }

    if (conclusaoEmAndamentoRef.current) {
      return false;
    }

    const token = tokenConclusao;

    if (!token) {
      console.warn("[LIVE] Usuário sem token.");
      return false;
    }

    const metodologiaId =
      aulaAtual.metodologia?.id ||
      aulaAtual.metodologiaId ||
      "";

    const metodologiaAvulsaId =
      aulaAtual.metodologiaAvulsa?.id ||
      aulaAtual.metodologiaAvulsaId ||
      "";

    const estruturaId =
      aulaAtual.estrutura?.id ||
      aulaAtual.estruturaId ||
      "";

    const estruturaAvulsaId =
      aulaAtual.estruturaAvulsa?.id ||
      aulaAtual.estruturaAvulsaId ||
      "";

    const itemId =
      aulaAtual.item?.id ||
      aulaAtual.itemId ||
      "";

    const itemAvulsaId =
      aulaAtual.itemAvulsa?.id ||
      aulaAtual.itemAvulsaId ||
      "";

    const isAvulsa = Boolean(
      metodologiaAvulsaId && itemAvulsaId
    );

    const isLearning = Boolean(
      metodologiaId && itemId
    );

    if (!isAvulsa && !isLearning) {
      console.warn(
        "[LIVE] Aula sem vínculo completo com metodologia."
      );
      return false;
    }

    const metodologiaAtualId = isAvulsa
      ? metodologiaAvulsaId
      : metodologiaId;

    const estruturaAtualId = isAvulsa
      ? estruturaAvulsaId
      : estruturaId;

    const itemAtualId = isAvulsa
      ? itemAvulsaId
      : itemId;

    if (!metodologiaAtualId || !estruturaAtualId) {
      console.warn(
        "[LIVE] Estrutura da metodologia não identificada."
      );
      return false;
    }

    const base = isAvulsa
      ? `${API.BASE_URL}/api/metodologias/metodologias-avulsas/${metodologiaAtualId}`
      : `${API.BASE_URL}/api/metodologias/${metodologiaAtualId}`;

    const url =
      `${base}/estruturas/${estruturaAtualId}/concluir-item`;

    conclusaoEmAndamentoRef.current = true;

    try {
      const resposta = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          itemId: itemAtualId,
        }),
      });

      const json = await resposta.json().catch(() => ({}));

      if (
        !acessoLiveContinuaValido(
          geracaoConclusao,
          tokenConclusao,
        )
      ) {
        return false;
      }

      if (!resposta.ok) {
        console.warn("[LIVE] Conclusão não autorizada:", {
          status: resposta.status,
          code: json?.code,
          message: json?.message,
        });

        progressoMarcadoRef.current = false;
        return false;
      }

      console.info(
        "[LIVE] Item concluído pelo backend:",
        itemAtualId
      );

      progressoMarcadoRef.current = true;
      return true;
    } catch (error) {
      if (
        acessoLiveContinuaValido(
          geracaoConclusao,
          tokenConclusao,
        )
      ) {
        progressoMarcadoRef.current = false;
      }

      console.error(
        "[LIVE] Erro ao concluir item:",
        error
      );

      return false;
    } finally {
      conclusaoEmAndamentoRef.current = false;
    }
  }

  async function registrarPresenca(showError = false) {
    if (!aulaId) return;

    const token = getToken();

    const geracao =
      geracaoAcessoLiveRef.current;

    if (
      !token ||
      !acessoLiveContinuaValido(
        geracao,
        token,
      )
    ) {
      return;
    }

    try {
      const video = videoRef.current;

      const reproduzindo =
        aulaAtualRef.current?.status === "AO_VIVO" &&
        document.visibilityState === "visible" &&
        video != null &&
        !video.paused &&
        !video.ended;

      const res = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/presenca`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            reproduzindo,
          }),
        }
      );

      const json = await res.json().catch(() => ({}));

      if (
        !acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        return;
      }

      if (!res.ok) {
        throw new Error(json?.message || "Erro ao registrar presença.");
      }

      const aulaAtual = aulaAtualRef.current;

      const possuiItemMetodologia =
        Boolean(aulaAtual?.metodologiaId && aulaAtual?.itemId) ||
        Boolean(aulaAtual?.metodologiaAvulsaId && aulaAtual?.itemAvulsaId);

      if (
        json?.elegivelConclusao === true &&
        aulaAtual?.status === "AO_VIVO" &&
        possuiItemMetodologia &&
        !progressoMarcadoRef.current
      ) {
        void marcarAulaAoVivoComoConcluida(aulaAtual);
      }

      setAula((prev) =>
        prev
          ? {
              ...prev,

              totalOnline:
                typeof json
                  ?.totalOnline ===
                "number"
                  ? json.totalOnline
                  : prev.totalOnline,

              totalParticipantes:
                typeof json
                  ?.totalParticipantes ===
                "number"
                  ? json
                      .totalParticipantes
                  : prev
                      .totalParticipantes,

              totalAcessosUnicos:
                typeof json
                  ?.totalAcessosUnicos ===
                "number"
                  ? json
                      .totalAcessosUnicos
                  : typeof json
                      ?.totalParticipantes ===
                    "number"
                  ? json
                      .totalParticipantes
                  : prev
                      .totalAcessosUnicos,
            }
          : prev
      );
    } catch (e: any) {
      if (showError) {
        console.warn("[LIVE] Falha ao registrar presença:", e?.message || e);
      }
    }
  }

  async function sincronizarReplay(
    mostrarErro = false
  ) {
    if (
      !aulaId ||
      replaySincronizando
    ) {
      return;
    }

    const token = getToken();

    const geracao =
      geracaoAcessoLiveRef.current;

    if (
      !token ||

      !acessoLiveContinuaValido(
        geracao,
        token,
      )
    ) {
      return;
    }

    try {
      setReplaySincronizando(true);

      const resposta = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/replay/sincronizar`,
        {
          method: "POST",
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

      if (
        !acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        return;
      }

      if (resposta.status === 202) {
        setReplayMensagem(
          json?.message ||
            "A gravação ainda está sendo processada."
        );

        setAula((anterior) =>
          anterior
            ? {
                ...anterior,
                ivsRecordingStatus:
                  "PROCESSANDO",
              }
            : anterior
        );

        return;
      }

      if (!resposta.ok) {
        const mensagem =
          json?.message ||
          "Não foi possível sincronizar o replay.";

        setReplayMensagem(
          mensagem
        );

        if (mostrarErro) {
          toast.error(mensagem);
        }

        return;
      }

      setReplayMensagem(
        "Gravação processada. Confirmando disponibilidade."
      );

      await carregarAula(false);
    } catch (error: any) {
      if (
        !acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        return;
      }

      const mensagem =
        error?.message ||
        "Erro ao verificar o replay.";

      setReplayMensagem(
        mensagem
      );

      if (mostrarErro) {
        toast.error(mensagem);
      }
    } finally {
      if (paginaLiveMontadaRef.current) {
        setReplaySincronizando(false);
      }
    }
  }

  function interromperReproducaoSemAutorizacao() {
    credencialPlaybackRef.current = null;

    geracaoAcessoLiveRef.current += 1;

    acessoLiveValidoAteRef.current =
      0;

    replaySessaoIdRef.current =
      "";

    replayReproduzindoRef.current =
      false;

    replayFinalizandoRef.current =
      false;

    replayIniciouRef.current =
      false;

    replayRestauradoRef.current =
      false;

    replayPosicaoRef.current =
      0;

    replayConcluidoAnteriormenteRef.current =
      false;

    replayTerminouRef.current =
      false;

    setReplayTerminou(false);

    setReplayConclusaoConfirmada(false);

    setReplayPercentual(null);

    setReplayMensagem(null);

    replayReproduzindoRef.current =
      false;

    replayCarregandoRef.current =
      false;

    const player =
      ivsPlayerRef.current;

    ivsPlayerRef.current =
      null;

    if (player) {
      try {
        player.pause?.();
      } catch {}

      try {
        player.delete?.();
      } catch {}
    }

    const video =
      videoRef.current;

    if (video) {
      try {
        video.pause();

        video.removeAttribute("src");

        video.load();
      } catch {}
    }

    aulaAtualRef.current =
      null;

    setPlayerLoading(false);

    setMessages([]);
    setChatInput("");

    progressoMarcadoRef.current =
      false;
  }

  async function obterUrlPlaybackPrivado(
    item: AulaAoVivoDetalhe,
    geracao: number,
    token: string,
    signal: AbortSignal,
  ): Promise<string> {
    if (
      !token ||
      !item.playbackCanalId ||
      item.acesso?.temAcesso !== true
    ) {
      throw new Error(
        "A reprodução não está autorizada."
      );
    }

    const credencial =
      credencialPlaybackRef.current;

    if (
      credencial &&

      credencial.aulaId === item.id &&

      credencial.canalId === item.playbackCanalId &&

      credencial.geracao === geracao &&

      credencial.tokenAutenticacao === token &&

      (
        ivsPlayerRef.current != null ||

        credencial.expiraEm >
          Date.now() + 5000
      )
    ) {
      if (
        credencial.sessaoExpiraEm <= Date.now()
      ) {
        interromperReproducaoSemAutorizacao();
        setAula(null);
        setPageError(
          "A sessão de reprodução expirou."
        );
        throw new Error(
          "A sessão de reprodução expirou."
        );
      }

      return renovarCredencialPlayback(
        credencial,
        signal,
      );
    }

    const resposta = await fetch(
      `${API.BASE_URL}/api/learning/eventos/aulas/${encodeURIComponent(
        item.id
      )}/playback`,
      {
        method: "POST",

        cache: "no-store",

        signal,

        headers: {
          Authorization:
            `Bearer ${token}`,

          "Content-Type":
            "application/json",
        },
      }
    );

    const json =
      await resposta.json().catch(
        () => ({})
      );

    if (
      !paginaLiveMontadaRef.current ||

      geracao !==
        geracaoAcessoLiveRef.current ||

      token !== getToken()
    ) {
      throw new Error(
        "A sessão de reprodução foi alterada."
      );
    }

    if (!resposta.ok) {
      if (
        [401, 403, 404, 409, 410]
          .includes(resposta.status)
      ) {
        interromperReproducaoSemAutorizacao();

        setAula(null);

        setPageError(
          json?.message ||
          "A reprodução não está mais autorizada."
        );
      }

      throw new Error(
        json?.message ||
        "Não foi possível autorizar a reprodução."
      );
    }

    const expiraEm =
      Date.parse(
        String(json?.expiraEm ?? "")
      );

    const sessaoId =
      String(
        json?.sessaoPlaybackId ?? ""
      ).trim();

    const sessaoExpiraEm =
      Date.parse(
        String(
          json?.sessaoExpiraEm ?? ""
        )
      );

    if (
      json?.ok !== true ||

      json?.aulaId !== item.id ||

      json?.canalId !== item.playbackCanalId ||

      !sessaoId ||

      !Number.isFinite(sessaoExpiraEm) ||

      sessaoExpiraEm <= Date.now() ||

      typeof json?.playbackUrl !== "string" ||

      !Number.isFinite(expiraEm) ||

      expiraEm <= Date.now()
    ) {
      throw new Error(
        "O servidor retornou uma credencial de reprodução inválida."
      );
    }

    const url =
      new URL(json.playbackUrl);

    if (
      url.protocol !== "https:" ||

      !url.hostname.endsWith(
        ".playback.live-video.net"
      ) ||

      !url.searchParams.get("token")
    ) {
      throw new Error(
        "Endereço de reprodução inválido."
      );
    }

    credencialPlaybackRef.current = {
      aulaId: item.id,
      sessaoId,
      sessaoExpiraEm,
      canalId:
        item.playbackCanalId,
      url: url.toString(),
      expiraEm,
      geracao,
      tokenAutenticacao:
        token,
    };

    return url.toString();
  }

  async function renovarCredencialPlayback(
    credencial: CredencialPlaybackLive,
    signal: AbortSignal,
  ) {
    const resposta =
      await fetch(
        `${API.BASE_URL}/api/learning/eventos/aulas/${encodeURIComponent(
          credencial.aulaId
        )}/playback/renovar`,
        {
          method: "POST",

          cache: "no-store",

          signal,

          headers: {
            Authorization:
              `Bearer ${credencial.tokenAutenticacao}`,

            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            sessaoId:
              credencial.sessaoId,
          }),
        },
      );

    const json =
      await resposta.json().catch(
        () => ({})
      );

    if (
      !paginaLiveMontadaRef.current ||

      credencialPlaybackRef.current !==
        credencial ||

      credencial.geracao !==
        geracaoAcessoLiveRef.current ||

      credencial.tokenAutenticacao !==
        getToken()
    ) {
      throw new Error(
        "A sessão de reprodução foi alterada."
      );
    }

    const expiraEm =
      Date.parse(
        String(
          json?.sessaoExpiraEm ?? ""
        )
      );

    if (
      !resposta.ok ||

      json?.ok !== true ||

      json?.sessaoPlaybackId !==
        credencial.sessaoId ||

      !Number.isFinite(expiraEm) ||

      expiraEm <= Date.now()
    ) {
      const mensagem =
        json?.message ||
        "A autorização de reprodução não pôde ser renovada.";

      interromperReproducaoSemAutorizacao();
      setAula(null);
      setPageError(mensagem);

      throw new Error(mensagem);
    }

    credencial.sessaoExpiraEm =
      expiraEm;

    return credencial.url;
  }

  async function carregarAula(
    showLoading = true
  ) {
    if (
      !paginaLiveMontadaRef.current ||
      consultaAcessoLiveRef.current
    ) {
      return;
    }

    consultaAcessoLiveRef.current =
      true;

    const geracaoConsulta =
      geracaoAcessoLiveRef.current;

    const tokenConsulta =
      getToken();

    const controlador =
      new AbortController();

    const timeoutConsulta =
      window.setTimeout(
        () => controlador.abort(),
        5000
      );

    try {
      if (showLoading) {
        setLoadingAula(
          true
        );
      }

      setPageError(
        null
      );

      const token = tokenConsulta;

      const resposta =
        await fetch(
          `${API.BASE_URL}/api/learning/eventos/aulas/${encodeURIComponent(
            aulaId
          )}`,
          {
            cache: "no-store",

            signal:
              controlador.signal,
            headers:
              token
                ? {
                    Authorization:
                      `Bearer ${token}`,
                  }
                : {},
          }
        );

      const json =
        await resposta
          .json()
          .catch(
            () => ({})
          );

      if (
        !paginaLiveMontadaRef.current ||

        geracaoConsulta !==
          geracaoAcessoLiveRef.current ||

        tokenConsulta !== getToken()
      ) {
        return;
      }

      if (!resposta.ok) {
        if (
          [401, 403, 404, 410].includes(
            resposta.status
          )
        ) {
          geracaoAcessoLiveRef.current += 1;

          acessoLiveValidoAteRef.current =
            0;

          interromperReproducaoSemAutorizacao();

          setAula(null);

          setPageError(
            json?.message ||
            "Você não possui mais acesso a esta transmissão."
          );

          return;
        }

        throw new Error(
          json?.message ||
          "Erro ao carregar aula ao vivo."
        );
      }

      const item =
        json?.item ||
        json?.evento ||
        json;

      const acesso =
        item?.acesso ||
        json?.acesso ||
        null;

      if (
        item?.replayExpirado ||
        acesso?.motivo ===
          "REPLAY_EXPIRADO"
      ) {

        acessoLiveValidoAteRef.current =
          0;

        interromperReproducaoSemAutorizacao();

        setAula(
          item
        );

        setPageError(
          "Este replay não está mais disponível. O prazo de sete dias após a finalização terminou."
        );

        return;
      }

      if (
        acesso?.temAcesso !== true &&
        (
          item?.status === "CANCELADA" ||
          acesso?.motivo === "LIVE_CANCELADA" ||
          acesso?.motivo === "LIVE_ARQUIVADA" ||
          acesso?.motivo === "EVENTO_INDISPONIVEL"
        )
      ) {
        acessoLiveValidoAteRef.current =
          0;

        interromperReproducaoSemAutorizacao();

        setAula(null);

        setPageError(
          "Esta live não está mais disponível."
        );

        return;
      }

      if (
        acesso?.temAcesso !== true
      ) {
        acessoLiveValidoAteRef.current =
          0;

        interromperReproducaoSemAutorizacao();

        setAula(null);

        const texto =
          String(
            item?.titulo ||
              item?.descricao ||
              ""
          ).toLowerCase();

        const isCopa =
          texto.includes(
            "copa"
          );

        if (isCopa) {
          navigate(
            `/learning/evento/sala-copa?aulaId=${encodeURIComponent(
              aulaId
            )}`
          );
        } else {
          navigate(
            `/learning/evento/${encodeURIComponent(
              aulaId
            )}`
          );
        }

        return;
      }

      if (
        item.status === "AO_VIVO" &&
        item.playbackPrivadoObrigatorio === true
      ) {
        item.urlStream = null;

        const urlAutorizada =
          await obterUrlPlaybackPrivado(
            item,
            geracaoConsulta,
            tokenConsulta,
            controlador.signal,
          );

        if (
          !paginaLiveMontadaRef.current ||

          geracaoConsulta !==
            geracaoAcessoLiveRef.current ||

          tokenConsulta !== getToken()
        ) {
          return;
        }

        item.urlStream =
          urlAutorizada;

      } else {
        credencialPlaybackRef.current =
          null;
      }

      let limiteAutorizacao =
        Date.now() + 20_000;

      if (
        item.status === "AO_VIVO" &&

        item.playbackPrivadoObrigatorio === true
      ) {
        const credencial =
          credencialPlaybackRef.current;

        if (!credencial) {
          interromperReproducaoSemAutorizacao();

          setAula(null);

          return;
        }

        limiteAutorizacao =
          Math.min(
            limiteAutorizacao,
            credencial.sessaoExpiraEm,
          );
      }

      if (item.status === "FINALIZADA") {
        const expiraEm =
          Date.parse(
            String(
              item.replayExpiraEm ??
              acesso?.replayExpiraEm ??
              ""
            )
          );

        if (
          item.replayDisponivel &&
          (
            !Number.isFinite(expiraEm) ||
            expiraEm <= Date.now()
          )
        ) {
          interromperReproducaoSemAutorizacao();

          setAula(null);

          setPageError(
            "O prazo de disponibilidade deste replay terminou ou não pôde ser confirmado."
          );

          return;
        }

        if (Number.isFinite(expiraEm)) {
          limiteAutorizacao =
            Math.min(
              limiteAutorizacao,
              expiraEm,
            );
        }
      }

      acessoLiveValidoAteRef.current =
        limiteAutorizacao;

      setAula(
        item
      );

    } catch (error: any) {
      if (
        paginaLiveMontadaRef.current &&

        geracaoConsulta ===
          geracaoAcessoLiveRef.current
      ) {
        if (
          Date.now() >=
            acessoLiveValidoAteRef.current
        ) {
          interromperReproducaoSemAutorizacao();

          setAula(null);
        }

        setPageError(
          error?.message ||
          "Não foi possível confirmar o acesso à transmissão."
        );
      }

    } finally {
      window.clearTimeout(
        timeoutConsulta
      );

      consultaAcessoLiveRef.current =
        false;

      if (
        showLoading &&
        paginaLiveMontadaRef.current
      ) {
        setLoadingAula(false);
      }
    }
  }

  async function carregarMensagens(
    showError = false,
  ) {
    if (!aulaId) {
      return;
    }

    const geracao =
      geracaoAcessoLiveRef.current;

    const token =
      getToken();

    if (
      !token ||
      !acessoLiveContinuaValido(
        geracao,
        token,
      )
    ) {
      return;
    }

    const controlador =
      new AbortController();

    const timeout =
      window.setTimeout(
        () => controlador.abort(),
        5000,
      );

    try {
      const res =
        await fetch(
          `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/mensagens`,
          {
            cache: "no-store",

            signal:
              controlador.signal,

            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          },
        );

      const json =
        await res.json().catch(
          () => ({})
        );

      if (
        !acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        return;
      }

      if (!res.ok) {
        if (
          [401, 403, 404, 410]
            .includes(res.status)
        ) {
          setMessages([]);

          // O chat pode estar desativado.
          // Confirmar o acesso pela rota da aula.

          void carregarAula(false);

          return;
        }

        throw new Error(
          json?.message ||
          "Erro ao carregar chat."
        );
      }

      const lista =
        Array.isArray(json?.items)
          ? json.items
          : Array.isArray(json?.mensagens)
            ? json.mensagens
            : Array.isArray(json)
              ? json
              : [];

      setMessages(lista);

    } catch (error: any) {
      if (
        showError &&

        acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        toast.error(
          error?.message ||
          "Falha ao carregar chat."
        );
      }

    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function enviarMensagem() {
    const texto = chatInput.trim();

    if (!texto || sendingMessage || !aulaId) {
      return;
    }

    const token = getToken();

    const geracao =
      geracaoAcessoLiveRef.current;

    if (
      !token ||

      !acessoLiveContinuaValido(
        geracao,
        token,
      )
    ) {
      return;
    }

    try {
      setSendingMessage(true);

      const res = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${aulaId}/mensagens`,
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",

            Authorization:
              `Bearer ${token}`,
          },

          body: JSON.stringify({
            mensagem: texto,
            tipo: "TEXTO",
          }),
        },
      );

      const json =
        await res.json().catch(
          () => ({})
        );

      if (
        !acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        return;
      }

      if (!res.ok) {
        throw new Error(
          json?.message ||
          "Erro ao enviar mensagem."
        );
      }

      setChatInput("");

      await carregarMensagens(false);

    } catch (e: any) {
      if (
        acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        toast.error(
          e?.message ||
          "Falha ao enviar mensagem."
        );
      }

    } finally {
      if (paginaLiveMontadaRef.current) {
        setSendingMessage(false);
      }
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

    const geracao =
      geracaoAcessoLiveRef.current;

    if (
      !acessoLiveContinuaValido(
        geracao,
        token,
      )
    ) {
      return;
    }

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

      if (
        !acessoLiveContinuaValido(
          geracao,
          token,
        )
      ) {
        return;
      }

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

  function voltarParaOrigem() {
    const metodologiaAvulsaId =
      aula?.metodologiaAvulsa?.id || aula?.metodologiaAvulsaId || "";

    const metodologiaId =
      aula?.metodologia?.id || aula?.metodologiaId || "";

    if (metodologiaAvulsaId) {
      navigate(`/learning/${metodologiaAvulsaId}?origem=avulsa`);
      return;
    }

    if (metodologiaId) {
      navigate(`/learning/${metodologiaId}`);
      return;
    }

    navigate("/learning");
  }

  function renderPlayerContent() {
    if (isCanceled) {
      return (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 text-white">
          <div className="text-center px-6">
            <AlertCircle className="w-14 h-14 mx-auto mb-4 text-slate-300" />
            <div className="text-2xl font-black">Live cancelada</div>
            <p className="text-white/70 mt-2">
              Esta aula ao vivo foi cancelada pelo responsável.
            </p>
          </div>
        </div>
      );
    }

    if (isScheduled) {
      return (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 text-white overflow-hidden">
          <CoverImage
            src={capaUrl}
            alt={aula?.titulo || "Capa da aula"}
            pasta="metodologias"
            className="absolute inset-0 h-full w-full opacity-25"
          />

          <div className="relative w-full max-w-[92%] sm:max-w-xl text-center px-3 sm:px-6 py-3">
            <CalendarClock className="w-8 h-8 sm:w-16 sm:h-16 mx-auto mb-2 sm:mb-4 text-amber-300" />

            <div className="text-lg sm:text-3xl font-black leading-tight">
              Aula agendada
            </div>

            <p className="text-white/80 mt-1 sm:mt-3 text-xs sm:text-base">
              A transmissão começará em:
            </p>

            <div className="mt-2 sm:mt-3 rounded-xl sm:rounded-2xl border border-white/20 bg-white/10 px-3 sm:px-5 py-2 sm:py-4 text-sm sm:text-xl font-black leading-tight break-words">
              {formatarDataHora(aula?.dataInicio)}
            </div>

            <p className="text-amber-200 font-bold mt-2 sm:mt-4 text-xs sm:text-base leading-tight">
              {tempoAteLive(aula?.dataInicio)}
            </p>
          </div>
        </div>
      );
    }

    if (
      ehReplayPrivado &&
      aula
    ) {
      const geracao =
        geracaoAcessoLiveRef.current;

      const token =
        getToken();

      const aulaParaConclusao =
        aula;

      return (
        <ReplayPrivadoPlayer
          key={`${aula.id}:${geracao}`}
          aulaId={aula.id}
          token={token}
          poster={
            aula.thumbUrl ||
            capaUrl ||
            undefined
          }
          acessoValido={() =>
            acessoLiveContinuaValido(
              geracao,
              token,
            )
          }
          onAcessoPerdido={() => {
            interromperReproducaoSemAutorizacao();

            setAula(null);

            setPageError(
              "Você não possui mais acesso a este replay."
            );
          }}
          onConcluido={() =>
            marcarAulaAoVivoComoConcluida(
              aulaParaConclusao,
            )
          }
        />
      );
    }

    if (
      isFinished &&
      !streamAtual
    ) {
      const gravacaoNaoConfigurada =
        aula?.ivsRecordingStatus ===
        "NAO_CONFIGURADA";

      return (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 text-white">
          <div className="max-w-lg px-6 text-center">
            {replaySincronizando ? (
              <Loader2 className="mx-auto mb-4 h-14 w-14 animate-spin text-emerald-300" />
            ) : (
              <CheckCircle2 className="mx-auto mb-4 h-14 w-14 text-emerald-300" />
            )}

            <div className="text-2xl font-black">
              Live finalizada
            </div>

            <p className="mt-2 text-white/70">
              {gravacaoNaoConfigurada
                ? "Esta live não foi gravada pela AWS IVS, portanto não existe replay automático."
                : replayMensagem ||
                  "A gravação está sendo processada. Esta página verificará automaticamente quando o replay estiver pronto."}
            </p>

            {!gravacaoNaoConfigurada && (
              <button
                type="button"
                disabled={
                  replaySincronizando
                }
                onClick={() =>
                  void sincronizarReplay(
                    true
                  )
                }
                className="mt-5 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-bold text-white hover:bg-white/20 disabled:opacity-60"
              >
                {replaySincronizando
                  ? "Verificando..."
                  : "Verificar replay agora"}
              </button>
            )}
          </div>
        </div>
      );
    }

    if (!streamAtual) {
      return (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 text-white">
          <div className="text-center px-6">
            <Video className="w-14 h-14 mx-auto mb-4 text-slate-300" />
            <div className="text-2xl font-black">Sem transmissão disponível</div>
            <p className="text-white/70 mt-2">
              Aguarde a live ser iniciada pelo responsável.
            </p>
          </div>
        </div>
      );
    }

    return (
      <>
        <video
          key={replayPlayerKey}
          ref={videoRef}
          controls
          autoPlay={!ehReplay || replayPlayerKey > 0}
          muted
          playsInline
          poster={aula?.thumbUrl || capaUrl || undefined}
          className="absolute inset-0 h-full w-full bg-black !object-cover"
          style={{
            objectFit: "cover",
            objectPosition: "center",
          }}
        />

        {ehReplay && replayTerminou && (
          <div className="pointer-events-none absolute inset-x-2 top-2 z-30 flex justify-center sm:inset-x-4 sm:top-4">
            <div
              role="status"
              aria-live="polite"
              className={`pointer-events-auto w-full max-w-md rounded-xl border p-3 shadow-xl backdrop-blur-sm sm:p-4 ${
                replayConclusaoConfirmada
                  ? "border-emerald-300/40 bg-emerald-950/95 text-white"
                  : "border-amber-300/60 bg-slate-950/95 text-white"
              }`}
            >
              <div className="flex items-start gap-2 sm:gap-3">
                {replayConclusaoConfirmada ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
                ) : (
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold leading-snug sm:text-base">
                    {replayConclusaoConfirmada
                      ? "Replay concluído!"
                      : "O replay terminou, mas a conclusão está pendente"}
                  </p>
                  {replayPercentual !== null && (
                    <p className="mt-1 text-xs font-semibold text-white/90">
                      Cobertura validada: {replayPercentual.toFixed(1)}% de 90% necessários
                    </p>
                  )}
                  <p className="mt-1 text-xs leading-snug text-white/85 sm:text-sm">
                    {replayMensagem ||
                      "Assista aos trechos que faltam para completar 90%."}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void assistirReplayNovamente()}
                  className="inline-flex min-h-9 flex-1 items-center justify-center rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 sm:text-sm"
                >
                  <PlayCircle className="mr-2 h-4 w-4 shrink-0" />
                  Assistir novamente
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="min-h-9 rounded-lg border border-white/30 px-3 py-2 text-xs font-semibold text-white hover:bg-white/10 sm:text-sm"
                >
                  Recarregar
                </button>
              </div>
            </div>
          </div>
        )}

        {playerLoading && !replayTerminou ? (
          <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex justify-center sm:top-4">
            <div className="inline-flex max-w-[95%] items-center gap-2 rounded-lg bg-black/75 px-3 py-2 text-xs text-white shadow-md sm:text-sm">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              <span className="leading-tight">
                {ehReplay ? "Preparando replay — use o Play para iniciar" : "Carregando transmissão..."}
              </span>
            </div>
          </div>
        ) : null}

        {playerError ? (
          <div className="absolute inset-x-4 top-4 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 mt-0.5 shrink-0" />
            <div>
              <div className="font-bold">Erro no player</div>
              <div className="text-sm">{playerError}</div>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  if (!aulaId) {
    return (
      <div className="min-h-screen bg-[#f7f7f4] p-5">
        <div className="max-w-4xl mx-auto rounded-2xl bg-white border border-slate-200 p-6">
          <h1 className="text-xl font-bold text-slate-900">
            Aula ao vivo não encontrada
          </h1>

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
          Carregando aula ao vivo...
        </div>
      </div>
    );
  }

  if (pageError) {
    return (
      <div className="min-h-screen bg-[#f7f7f4] p-5">
        <div className="max-w-4xl mx-auto rounded-2xl bg-white border border-red-200 p-6">
          <div className="flex items-start gap-3 text-red-700">
            <AlertCircle className="w-6 h-6 mt-0.5" />
            <div>
              <h1 className="text-xl font-bold">Erro ao abrir live</h1>
              <p className="mt-1 text-sm">{pageError}</p>
            </div>
          </div>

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

  return (
    <div className="min-h-screen bg-[#f7f7f4] pb-10">
      <div className="bg-[#073b25] text-white">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={voltarParaOrigem}
              className="h-11 w-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div>
              <div className="text-xs uppercase tracking-[0.18em] text-white/70">
                FootEra Learning
              </div>
              <div className="text-lg font-extrabold leading-tight">
                Aula ao vivo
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
              <Users className="h-4 w-4" />

              {contadorPessoas}

              {isLive
                ? " online agora"
                : isFinished
                ? " acessos únicos"
                : " participantes"}
            </span>
          </div>
        </div>
      </div>

      <main className="max-w-7xl mx-auto px-4 py-6">
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_420px] gap-5">
          <section className="space-y-5">
            <div className="rounded-[22px] sm:rounded-[26px] bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
              <div className="flex flex-col md:flex-row md:items-start gap-4 mb-5">
                <div className="h-20 w-20 rounded-2xl bg-[#0b4a2f] text-white flex items-center justify-center shrink-0 overflow-hidden">
                  <Avatar
                    foto={criadorFoto}
                    alt={criadorNome}
                    className="h-full w-full rounded-2xl"
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-sm text-[#216c43] font-bold mb-1">
                    {metodologiaTitulo}
                  </div>

                  <h1 className="text-3xl md:text-4xl font-black text-slate-950 leading-tight">
                    {aula?.titulo || "Aula ao vivo"}
                  </h1>

                  <div className="text-sm text-slate-500 mt-1">
                    Com {criadorNome}
                  </div>

                  {aula?.descricao ? (
                    <p className="text-slate-600 mt-3">{aula.descricao}</p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 mt-4">
                    {aula && (
                      <ResponderConviteLive
                        aulaId={aula.id}
                        conviteStatus={
                          aula.acesso?.conviteStatus
                        }
                        podeResponderConvite={
                          aula.acesso?.podeResponderConvite
                        }
                      />
                    )}

                    {aula?.acesso?.podeDesinscrever && (
                      <CancelarInscricaoLive
                        key={aula.id}
                        aulaId={aula.id}
                        podeDesinscrever={
                          aula.acesso.podeDesinscrever
                        }
                      />
                    )}

                    {liveBadge ? (
                      <span className={`rounded-xl border px-3 py-2 text-sm font-bold ${liveBadge.className}`}>
                        {liveBadge.label}
                      </span>
                    ) : null}

                    {isLive ? (
                      <span className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-red-700 inline-flex items-center gap-2">
                        <Radio className="w-4 h-4" />
                        Transmissão em andamento
                      </span>
                    ) : null}

                    {isFinished && aula?.replayDisponivel ? (
                      <span className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-700 inline-flex items-center gap-2">
                        <PlayCircle className="w-4 h-4" />
                        Assistir replay
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div
                className={
                  ehReplayPrivado
                    ? "relative w-full min-w-0"
                    : "relative overflow-hidden rounded-2xl sm:rounded-[24px] bg-black border border-slate-900 aspect-video"
                }
              >
                {renderPlayerContent()}

                <div className="absolute right-2 top-2 sm:right-4 sm:top-4 flex items-center gap-1.5 sm:gap-2 z-20">
                  {isLive ? (
                    <span className="rounded-md sm:rounded-lg bg-red-600 px-2 sm:px-3 py-1 sm:py-1.5 text-[9px] sm:text-xs font-black text-white shadow">
                      LIVE
                    </span>
                  ) : isFinished ? (
                    <span className="rounded-md sm:rounded-lg bg-slate-800 px-2 sm:px-3 py-1 sm:py-1.5 text-[9px] sm:text-xs font-black text-white shadow">
                      REPLAY
                    </span>
                  ) : (
                    <span className="rounded-md sm:rounded-lg bg-white/15 px-2 sm:px-3 py-1 sm:py-1.5 text-[9px] sm:text-xs font-black text-white shadow">
                      AGENDADA
                    </span>
                  )}

                  <span
                    title={
                      textoContadorPessoas
                    }
                    className="
                      rounded-md
                      bg-black/55
                      px-2 py-1
                      text-[9px]
                      font-bold text-white
                      shadow
                      inline-flex
                      items-center gap-1
                      sm:rounded-lg
                      sm:px-3
                      sm:py-1.5
                      sm:text-xs
                      sm:gap-1.5
                    "
                  >
                    <Users className="h-3 w-3 sm:h-4 sm:w-4" />

                    {contadorPessoas}

                    <span className="hidden sm:inline">
                      {isLive
                        ? " online"
                        : isFinished
                        ? " acessos"
                        : ""}
                    </span>
                  </span>
                </div>
              </div>

              <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-3">
                {isLive ? (
                  <Radio className="w-6 h-6 text-red-600 mt-0.5 shrink-0" />
                ) : isScheduled ? (
                  <Clock className="w-6 h-6 text-amber-600 mt-0.5 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-6 h-6 text-[#216c43] mt-0.5 shrink-0" />
                )}

                <div>
                  <div className="font-bold text-[#193b2e]">
                    {isLive
                      ? "A aula está ao vivo agora."
                      : isScheduled
                        ? "A aula ainda não começou."
                        : isFinished
                          ? "A aula foi finalizada."
                          : "Status da aula"}
                  </div>

                  <div className="text-sm text-slate-600 mt-1">
                    {isLive
                      ? "Acompanhe a transmissão e envie suas perguntas pelo chat."
                      : isScheduled
                        ? `Início previsto: ${formatarDataHora(aula?.dataInicio)}.`
                        : isFinished && aula?.replayDisponivel
                          ? "O replay já está disponível para assistir novamente."
                          : isFinished
                            ? aula?.ivsRecordingStatus ===
                              "NAO_CONFIGURADA"
                              ? "Esta transmissão não possui gravação configurada."
                              : replayMensagem ||
                                "A gravação está sendo processada automaticamente."
                            : "Acompanhe as informações dessa aula ao vivo."}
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
                  <div className="text-sm text-slate-500">Informações da transmissão</div>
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
                  <span className="text-slate-500">
                    {isLive
                      ? "Online agora"
                      : isFinished
                      ? "Acessos únicos"
                      : "Participantes"}
                  </span>

                  <span className="font-bold text-slate-800">
                    {contadorPessoas}
                  </span>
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
                    placeholder={aula?.chatAtivo ? "Escreva sua pergunta..." : "Chat desativado"}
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
    </div>
  );
}