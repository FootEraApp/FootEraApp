// client/src/pages/treino/treino-metodologia.tsx
import { toast } from "@/lib/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { MoreVertical, X } from "lucide-react";
import { API } from "../../config.js";
import DescansoConfiguravel from "../../components/treinos/DescansoConfiguravel.js";
import { TreinosApi } from "../../utils/treinosApi.js";

type ExercicioItem = {
  id: string;
  nome: string;
  objetivo?: string | null;
  videoDemonstrativoUrl?: string | null;
  imgDemonstrativaUrl?: string | null;
  repeticoes?: string | null;
  series?: number | null;
  duracao?: string | null;
  descanso?: string | null;
};

type TreinoProgramadoDetalhe = {
  id: string;
  nome: string;
  codigo?: string | null;
  descricao?: string | null;
  objetivo?: string | null;
  imagemUrl?: string | null;
  nivel?: string | null;
  categoria?: string[] | string | null;
  pontuacao?: number | null;
  duracao?: number | null;
  exercicios: ExercicioItem[];
};

type Checklist = Record<string, boolean>;

const Storage = {
  get token() {
    return localStorage.getItem("token") || sessionStorage.getItem("token") || "";
  },
};

const TIMER_KEY = (id: string) =>
  `footera:treino-metodologia:timer:${id}`;

const TIMER_PAUSED_KEY = (id: string) =>
  `footera:treino-metodologia:timer-paused:${id}`;

const TIMER_CONTINUE_KEY = (id: string) =>
  `footera:treino-metodologia:timer-continue:${id}`;

const CHECKLIST_KEY = (id: string) =>
  `footera:treino-metodologia:checklist:${id}`;

function lerTempoTreinoMs(id: string): number {
  const inicio = Number(localStorage.getItem(TIMER_KEY(id)));
  const pausado = Number(localStorage.getItem(TIMER_PAUSED_KEY(id)) || 0);

  if (inicio > 0 && Number.isFinite(inicio)) {
    return Math.max(0, pausado + Date.now() - inicio);
  }

  return Math.max(0, pausado);
}

function pausarTempoTreino(id: string): number {
  const tempoMs = lerTempoTreinoMs(id);

  localStorage.setItem(TIMER_PAUSED_KEY(id), String(tempoMs));
  localStorage.removeItem(TIMER_KEY(id));
  localStorage.removeItem(TIMER_CONTINUE_KEY(id));

  return Math.floor(tempoMs / 1000);
}

function continuarTempoTreino(id: string): void {
  const inicio = Number(localStorage.getItem(TIMER_KEY(id)));

  if (!(inicio > 0 && Number.isFinite(inicio))) {
    localStorage.setItem(TIMER_KEY(id), String(Date.now()));
  }

  localStorage.setItem(TIMER_CONTINUE_KEY(id), "1");
}

function retomarTempoTreino(id: string): void {
  localStorage.setItem(TIMER_KEY(id), String(Date.now()));
  localStorage.removeItem(TIMER_CONTINUE_KEY(id));
}

function limparTempoTreino(id: string): void {
  localStorage.removeItem(TIMER_KEY(id));
  localStorage.removeItem(TIMER_PAUSED_KEY(id));
  localStorage.removeItem(TIMER_CONTINUE_KEY(id));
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
  if (!raw) return "";

  const p = String(raw).trim().replace(/\\/g, "/");

  if (!p || p === "null" || p === "undefined") return "";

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

function isVideoUrl(url: string) {
  const clean = url.split("?")[0].toLowerCase();
  return /\.(mp4|webm|ogg|mov|m4v)$/i.test(clean);
}

function isYouTubeUrl(u?: string | null) {
  if (!u) return false;
  return /(?:youtube\.com|youtu\.be)/i.test(u);
}

function toYouTubeEmbed(u: string) {
  try {
    const url = new URL(u);
    if (url.hostname.includes("youtu.be")) {
      const id = url.pathname.replace("/", "");
      return `https://www.youtube.com/embed/${id}`;
    }
    if (url.hostname.includes("youtube.com")) {
      const id = url.searchParams.get("v") || "";
      if (id) return `https://www.youtube.com/embed/${id}`;
      const shorts = url.pathname.match(/\/shorts\/([^/]+)/);
      if (shorts?.[1]) return `https://www.youtube.com/embed/${shorts[1]}`;
    }
  } catch {}
  return u;
}

function formatSerieXReps(series?: number | null, repeticoes?: string | null) {
  const reps = String(repeticoes ?? "").trim();
  if (!reps) return "";
  if (/\d+\s*x\s*\d+/i.test(reps)) return reps;
  if (series && series > 0) return `${series}x${reps}`;
  return reps;
}

function formatHHMMSS(totalSec: number) {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatCabecalhoData(date: Date) {
  const data = date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).replace(".", "");

  const hora = date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return `${data} • ${hora}`;
}

function parseTreinoProgramadoResponse(raw: any): TreinoProgramadoDetalhe {
  const t = raw?.item ?? raw?.treino ?? raw?.data ?? raw ?? {};
  const exerciciosBrutos = Array.isArray(t?.exercicios) ? t.exercicios : [];

  const exercicios: ExercicioItem[] = exerciciosBrutos.map((row: any, idx: number) => {
    const ex =
      row?.exercicio ??
      row?.exercicioPersonalizado ??
      row?.exercicioTemporario ??
      row ??
      {};

    return {
      id: String(row?.id ?? ""),
      nome: ex?.nome ?? row?.nome ?? "Exercício",
      objetivo: ex?.objetivo ?? row?.objetivo ?? null,
      videoDemonstrativoUrl:
        ex?.videoDemonstrativoUrl ??
        ex?.videoUrl ??
        row?.videoDemonstrativoUrl ??
        row?.videoUrl ??
        null,
      imgDemonstrativaUrl:
        ex?.imgDemonstrativaUrl ??
        ex?.imagemUrl ??
        row?.imgDemonstrativaUrl ??
        row?.imagemUrl ??
        null,
      repeticoes: row?.repeticoes ?? null,
      series: row?.series ?? null,
      duracao: row?.duracao ?? null,
      descanso: row?.descanso ?? null,
    };
  });

  return {
    id: String(t?.id ?? ""),
    nome: t?.nome ?? "Treino",
    codigo: t?.codigo ?? null,
    descricao: t?.descricao ?? null,
    objetivo: t?.objetivo ?? null,
    imagemUrl: t?.imagemUrl ?? null,
    nivel: t?.nivel ?? null,
    categoria: t?.categoria ?? null,
    pontuacao: t?.pontuacao ?? null,
    duracao: t?.duracao ?? null,
    exercicios,
  };
}

export default function TreinoMetodologiaPage() {
  const [, navigate] = useLocation();

  const qs = useMemo(() => new URLSearchParams(window.location.search), []);
  const treinoProgramadoId = qs.get("treinoProgramadoId") || "";
  const metodologiaId = qs.get("metodologiaId") || "";
  const estruturaId = qs.get("estruturaId") || "";
  const metodologiaItemId = qs.get("metodologiaItemId") || "";

  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [treino, setTreino] = useState<TreinoProgramadoDetalhe | null>(null);
  const [treinoAgendadoId, setTreinoAgendadoId] = useState<string>("");
  const [startedAtIso, setStartedAtIso] = useState<string | null>(null);
  const [status, setStatus] = useState<"PENDING" | "IN_PROGRESS" | "READY_TO_SUBMIT">("PENDING");
  const [elapsedSec, setElapsedSec] = useState(0);
  const tempoOficialRef = useRef({
    acumuladoMs: 0,
    consultadoEm: Date.now(),
    pausado: true,
  });

  const [mostrarModalSaida, setMostrarModalSaida] = useState(false);
  const [menuTreinoAberto, setMenuTreinoAberto] = useState<boolean>(false);
  const [tempoPausado, setTempoPausado] = useState(false);

  const saidaConfirmadaRef = useRef(false);
  const [checklist, setChecklist] = useState<Checklist>({});
  const [videoModal, setVideoModal] = useState<{ nome: string; url: string } | null>(null);
  const tickRef = useRef<number | null>(null);

  useEffect(() => {
    if (!treinoAgendadoId) return;

    let cancelado = false;

    async function carregarProgresso() {
      try {
        const resposta =
          await TreinosApi.consultarProgressoExercicios(
            treinoAgendadoId!
          );

        if (cancelado) return;

        const checklistServidor =
          resposta.data?.checklist ?? {};

        setChecklist(checklistServidor);
      } catch (error) {
        console.error(
          "Erro ao recuperar progresso:",
          error
        );
      }
    }

    void carregarProgresso();

    return () => {
      cancelado = true;
    };
  }, [treinoAgendadoId]);

  function abrirModalSaida() {
    if (status === "IN_PROGRESS") {
      setMostrarModalSaida(true);
      return;
    }

    voltarParaMetodologia();
  }

  function voltarParaMetodologia() {
    const backParams = new URLSearchParams();

    if (origem) backParams.set("origem", origem);
    if (from) backParams.set("from", from);
    if (origemTipo) backParams.set("origemTipo", origemTipo);

    navigate(
      `/learning/${metodologiaId}${
        backParams.toString()
          ? `?${backParams.toString()}`
          : ""
      }`
    );
  }

  async function sairPausandoTempo() {
    try {
      if (status === "IN_PROGRESS") {
        if (!treinoAgendadoId) {
          throw new Error(
            "Não foi possível identificar o treino em andamento."
          );
        }

        await pausarTempoOficial(treinoAgendadoId);
      }

      saidaConfirmadaRef.current = true;

      setMostrarModalSaida(false);

      voltarParaMetodologia();
    } catch (error: any) {
      toast.error(
        error?.message ||
        "Não foi possível pausar o treino."
      );
    }
  }

  async function sairContinuandoTempo() {
    try {
      if (status === "IN_PROGRESS") {
        if (!treinoAgendadoId) {
          throw new Error(
            "Não foi possível identificar o treino em andamento."
          );
        }

        await retomarTempoOficial(treinoAgendadoId);
      }

      saidaConfirmadaRef.current = true;
      setMostrarModalSaida(false);
      voltarParaMetodologia();
    } catch (error: any) {
      toast.error(
        error?.message ||
        "Não foi possível continuar o cronômetro."
      );
    }
  }

  const headers = useMemo(
    () => ({
      Authorization: `Bearer ${Storage.token}`,
      "Content-Type": "application/json",
    }),
    []
  );

  async function consultarTempoOficial(
    agendadoId: string
  ) {
    const resposta = await fetch(
      `${API.BASE_URL}/api/treinos/${agendadoId}/tempo`,
      {
        headers,
      }
    );

    const dados = await resposta.json();

    if (!resposta.ok) {
      throw new Error(
        dados?.message ||
        "Não foi possível consultar o tempo do treino."
      );
    }

    const acumuladoMs = Math.max(
      0,
      Number(dados.tempoAtivoMs || 0)
    );

    const pausado = Boolean(dados.pausado);

    tempoOficialRef.current = {
      acumuladoMs,
      consultadoEm: Date.now(),
      pausado,
    };

    setElapsedSec(
      Math.floor(acumuladoMs / 1000)
    );

    setTempoPausado(pausado);

    return dados;
  }

  async function pausarTempoOficial(
    agendadoId: string
  ) {
    const resposta = await fetch(
      `${API.BASE_URL}/api/treinos/${agendadoId}/pausar`,
      {
        method: "POST",
        headers,
      }
    );

    const dados = await resposta.json();

    if (!resposta.ok) {
      throw new Error(
        dados?.message ||
        "Não foi possível pausar o treino."
      );
    }

    await consultarTempoOficial(agendadoId);

    return dados;
  }

  async function retomarTempoOficial(
    agendadoId: string
  ) {
    const resposta = await fetch(
      `${API.BASE_URL}/api/treinos/${agendadoId}/retomar`,
      {
        method: "POST",
        headers,
      }
    );

    const dados = await resposta.json();

    if (!resposta.ok) {
      throw new Error(
        dados?.message ||
        "Não foi possível retomar o treino."
      );
    }

    await consultarTempoOficial(agendadoId);

    return dados;
  }

  const checklistDone = useMemo(() => {
    const exs = treino?.exercicios ?? [];
    if (!exs.length) return false;
    return exs.every((ex) => !!checklist[ex.id]);
  }, [treino, checklist]);

  useEffect(() => {
    if (!treinoProgramadoId) {
      toast.error("Treino da metodologia inválido.");

      const backParams = new URLSearchParams();
      if (origem) backParams.set("origem", origem);
      if (from) backParams.set("from", from);
      if (origemTipo) backParams.set("origemTipo", origemTipo);

      navigate(`/learning${backParams.toString() ? `?${backParams.toString()}` : ""}`);
      return;
    }

    const agendadoSalvo = localStorage.getItem(
      `footera:metodologia:agendado:${treinoProgramadoId}`
    );

    if (agendadoSalvo) {
      setTreinoAgendadoId(agendadoSalvo);
    }

    (async () => {
      setLoading(true);
      try {
        const r = await fetch(`${API.BASE_URL}/api/treinos/programados/${treinoProgramadoId}`, {
          headers: { Authorization: `Bearer ${Storage.token}` },
        });

        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          throw new Error(j?.message || "Erro ao carregar treino.");
        }

        const parsed = parseTreinoProgramadoResponse(j);
        setTreino(parsed);

        if (
          metodologiaId &&
          estruturaId &&
          metodologiaItemId
        ) {
          const respostaExecucao =
            await TreinosApi.consultarExecucaoMetodologia(
              treinoProgramadoId,
              {
                metodologiaId,
                estruturaId,
                metodologiaItemId,
                origemTipo,
              }
            );

          const execucao = respostaExecucao.data;

          if (
            execucao.encontrada &&
            execucao.treinoAgendadoId
          ) {
            const agendadoId = String(
              execucao.treinoAgendadoId
            );

            setTreinoAgendadoId(agendadoId);

            setStartedAtIso(
              execucao.startedAt || null
            );

            if (
              execucao.status === "IN_PROGRESS"
            ) {
              setStatus("IN_PROGRESS");
            }

            await consultarTempoOficial(
              agendadoId
            );
          }
        }

        const initialChecklist: Checklist = {};

        parsed.exercicios.forEach((ex) => {
          initialChecklist[ex.id] = false;
        });

      } catch (e: any) {
        console.error(e);
        toast.error(e?.message || "Erro ao carregar treino da metodologia.");
        navigate(`/learning/${metodologiaId || ""}`);
      } finally {
        setLoading(false);
      }
    })();
  }, [navigate, metodologiaId, treinoProgramadoId]);

  useEffect(() => {
    if (tickRef.current !== null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }

    if (status !== "IN_PROGRESS" || tempoPausado) {
      return;
    }

    const atualizarTempo = () => {
      const referencia = tempoOficialRef.current;

      const tempoMs = referencia.pausado
        ? referencia.acumuladoMs
        : referencia.acumuladoMs +
          Math.max(
            0,
            Date.now() - referencia.consultadoEm
          );

      setElapsedSec(
        Math.floor(tempoMs / 1000)
      );
    };

    atualizarTempo();

    const intervalId = window.setInterval(atualizarTempo, 1000);

    tickRef.current = intervalId;

    return () => {
      window.clearInterval(intervalId);

      if (tickRef.current === intervalId) {
        tickRef.current = null;
      }
    };
  }, [status, treinoProgramadoId, tempoPausado]);

  useEffect(() => {
    if (
      status !== "IN_PROGRESS" ||
      !treinoAgendadoId
    ) {
      return;
    }

    let cancelado = false;

    async function sincronizar() {
      if (cancelado || document.hidden) {
        return;
      }

      try {
        await consultarTempoOficial(
          treinoAgendadoId!
        );
      } catch (error) {
        console.error(
          "Erro ao sincronizar tempo da metodologia:",
          error
        );
      }
    }

    function aoVoltarParaPagina() {
      void sincronizar();
    }

    document.addEventListener(
      "visibilitychange",
      aoVoltarParaPagina
    );

    window.addEventListener(
      "focus",
      aoVoltarParaPagina
    );

    void sincronizar();

    return () => {
      cancelado = true;

      document.removeEventListener(
        "visibilitychange",
        aoVoltarParaPagina
      );

      window.removeEventListener(
        "focus",
        aoVoltarParaPagina
      );
    };
  }, [status, treinoAgendadoId]);

  async function garantirTreinoAgendado(): Promise<string> {
    if (treinoAgendadoId) return treinoAgendadoId;

    const r = await fetch(
      `${API.BASE_URL}/api/treinos/programados/${treinoProgramadoId}/iniciar-via-metodologia`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          metodologiaId,
          estruturaId,
          metodologiaItemId,
          origemTipo: origemTipo || "AVULSA",
        }),
      }
    );

    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      throw new Error(j?.message || "Erro ao preparar treino da metodologia.");
    }

    const agId = String(j?.treinoAgendadoId || j?.treino?.id || "");
    if (!agId) {
      throw new Error("TreinoAgendado não retornado pelo servidor.");
    }

    setTreinoAgendadoId(agId);

    localStorage.setItem(
      `footera:metodologia:agendado:${treinoProgramadoId}`,
      agId
    );

    if (metodologiaId && estruturaId && metodologiaItemId) {
      localStorage.setItem(
        `footera:metodologiaLink:${agId}`,
        JSON.stringify({
          metodologiaId,
          estruturaId,
          metodologiaItemId,
          treinoProgramadoId,
        })
      );
    }

    const startedAt = j?.startedAt || j?.treino?.startedAt;

    if (startedAt) {
      setStartedAtIso(String(startedAt));
    }

    return agId;
  }

  async function iniciarTreino() {
    if (salvando) return;

    try {
      setSalvando(true);

      const agId = await garantirTreinoAgendado();

      if (!agId) {
        throw new Error(
          "Não foi possível identificar a execução do treino."
        );
      }

      const dados = await consultarTempoOficial(
        agId
      );

      if (
        dados.status === "COMPLETED"
      ) {
        throw new Error(
          "Este treino já foi concluído."
        );
      }

      setStatus("IN_PROGRESS");

      toast.success(
        dados.pausado
          ? "Treino recuperado. Retome o cronômetro quando desejar."
          : "Treino iniciado!"
      );
    } catch (error: any) {
      console.error(
        "Erro ao iniciar treino:",
        error
      );

      toast.error(
        error?.message ||
        "Não foi possível iniciar o treino."
      );
    } finally {
      setSalvando(false);
    }
  }

  async function retomarTreinoPausado() {
    try {
      if (!treinoAgendadoId) {
        throw new Error(
          "Treino em andamento não identificado."
        );
      }

      await retomarTempoOficial(treinoAgendadoId);

      toast.success("Cronômetro retomado!");
    } catch (error: any) {
      toast.error(
        error?.message ||
        "Não foi possível retomar o treino."
      );
    }
  }

  async function finalizarTreino() {
    try {
      if (!checklistDone) {
        toast.error("Marque todos os exercícios antes de finalizar.");
        return;
      }

      setSalvando(true);
      const agId = await garantirTreinoAgendado();

      const r = await fetch(`${API.BASE_URL}/api/treinos/${agId}/finish`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          metodologiaId,
          estruturaId,
          metodologiaItemId,
        }),
      });

      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        throw new Error(j?.message || "Erro ao finalizar treino.");
      }

      if (tickRef.current != null) {
        window.clearInterval(tickRef.current);
        tickRef.current = null;
      }

      try {
        localStorage.removeItem(CHECKLIST_KEY(treinoProgramadoId));
        limparTempoTreino(treinoProgramadoId);
      } catch {}

       setStartedAtIso(null);
       setTempoPausado(false);
       setStatus("READY_TO_SUBMIT");
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || "Não foi possível finalizar o treino.");
    } finally {
      setSalvando(false);
    }
  }

  function irParaSubmissao() {
    if (!treinoAgendadoId) {
      toast.error("Treino ainda não foi preparado corretamente.");
      return;
    }

    if (tickRef.current != null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }

    try {
      limparTempoTreino(treinoProgramadoId);
    } catch {}

    const params = new URLSearchParams();
    params.set("treinoAgendadoId", treinoAgendadoId);

    if (elapsedSec > 0) params.set("tempoSeg", String(elapsedSec));
    if (metodologiaId) params.set("metodologiaId", metodologiaId);
    if (estruturaId) params.set("estruturaId", estruturaId);
    if (metodologiaItemId) params.set("metodologiaItemId", metodologiaItemId);

    const currentSearch = new URLSearchParams(window.location.search);
    const fromAdmin = currentSearch.get("from") === "admin";
    const origem = currentSearch.get("origem");
    const origemTipo = currentSearch.get("origemTipo");

    if (fromAdmin) params.set("from", "admin");

    if (origem) {
      params.set("origem", origem);
    }

    if (origemTipo) {
      params.set("origemTipo", origemTipo);
    }

    if (!origemTipo && origem === "avulsa") {
      params.set("origemTipo", "AVULSA");
    }

    navigate(`/submissao?${params.toString()}`);
  }

  async function toggleChecklist(exId: string) {
    if (!exId) {
      toast.error(
        "Não foi possível identificar este exercício."
      );
      return;
    }

    if (!treinoAgendadoId) {
      toast.error(
        "Inicie o treino antes de marcar exercícios."
      );
      return;
    }

    const valorAnterior = Boolean(
      checklist[exId]
    );

    const novoValor = !valorAnterior;

    setChecklist((anterior) => ({
      ...anterior,
      [exId]: novoValor,
    }));

    try {
      await TreinosApi.atualizarProgressoExercicio(
        treinoAgendadoId,
        exId,
        novoValor
      );
    } catch (error: any) {
      setChecklist((anterior) => ({
        ...anterior,
        [exId]: valorAnterior,
      }));

      toast.error(
        error?.response?.data?.message ||
        "Não foi possível salvar o exercício."
      );
    }
  }

  function abrirMidia(ex: ExercicioItem) {
    const url = resolveUploadUrl(ex.videoDemonstrativoUrl || ex.imgDemonstrativaUrl || "");
    if (!url) {
      toast.error("Este exercício ainda não possui vídeo ou imagem cadastrados.");
      return;
    }
    setVideoModal({ nome: ex.nome, url });
  }

  const cabecalhoData = useMemo(() => formatCabecalhoData(new Date()), []);
  const origem = qs.get("origem") || "";

  const origemTipo =
    qs.get("origemTipo") ||
    (origem.toLowerCase() === "avulsa"
      ? "AVULSA"
      : "");
  const from = qs.get("from") || "";

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-gray-600">
        Carregando treino...
      </div>
    );
  }

  if (!treino) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-gray-600">
        Treino não encontrado.
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white">
      {mostrarModalSaida && (
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">

            <h2 className="text-xl font-bold text-green-900 mb-3">
              Deseja pausar o treino?
            </h2>

            <p className="text-gray-600 mb-5">
              Você está realizando um treino.
              Escolha o que deseja fazer com o cronômetro antes de sair.
            </p>

            <div className="rounded-xl bg-gray-50 p-4 mb-5 text-center">
              <p className="text-sm text-gray-500">
                Tempo atual
              </p>

              <p className="text-3xl font-bold text-green-800">
                {formatHHMMSS(elapsedSec)}
              </p>
            </div>

            <div className="flex flex-col gap-3">

              <button
                type="button"
                onClick={sairPausandoTempo}
                className="w-full py-3 rounded-xl bg-green-700 text-white font-semibold"
              >
                Pausar tempo e sair
              </button>

              <button
                type="button"
                onClick={sairContinuandoTempo}
                className="w-full py-3 rounded-xl border border-green-700 text-green-700 font-semibold"
              >
                Continuar contando e sair
              </button>

              <button
                type="button"
                onClick={() => setMostrarModalSaida(false)}
                className="w-full py-3 text-gray-500"
              >
                Cancelar
              </button>

            </div>
          </div>
        </div>
      )}
      <div className="sticky top-0 z-10 bg-white border-b">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <button
            onClick={abrirModalSaida}
            className="h-12 w-12 rounded-xl border flex items-center justify-center text-green-900"
            aria-label="Voltar"
          >
            <X className="w-6 h-6" />
          </button>

          <div className="text-center">
            <div className="text-2xl font-semibold text-green-800">{cabecalhoData}</div>
            {status === "IN_PROGRESS" && (
              <div className="text-sm text-gray-500 mt-1">
                {tempoPausado ? "Tempo pausado: " : "Tempo correndo: "}
                {formatHHMMSS(elapsedSec)}
              </div>
            )}
            {status === "READY_TO_SUBMIT" && (
              <div className="text-sm text-gray-500 mt-1">
                Tempo realizado: {formatHHMMSS(elapsedSec)}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuTreinoAberto((anterior) => !anterior)}
              aria-label="Mais opções do treino"
              aria-expanded={menuTreinoAberto}
              className="h-12 w-12 rounded-xl border flex items-center justify-center text-green-900"
            >
              <MoreVertical className="w-6 h-6" />
            </button>

            {menuTreinoAberto && (
              <div className="absolute right-0 top-full mt-2 w-56 rounded-xl border bg-white shadow-lg z-50 overflow-hidden">
                {status === "IN_PROGRESS" && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuTreinoAberto(false);
                      setMostrarModalSaida(true);
                    }}
                    className="w-full px-4 py-3 text-left text-sm hover:bg-gray-50"
                  >
                    Pausar ou continuar ao sair
                  </button>
                )}

                {status === "IN_PROGRESS" && tempoPausado && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuTreinoAberto(false);
                      retomarTreinoPausado();
                    }}
                    className="w-full px-4 py-3 text-left text-sm hover:bg-gray-50"
                  >
                    Retomar cronômetro
                  </button>
                )}

                {treinoAgendadoId && status === "IN_PROGRESS" && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuTreinoAberto(false);

                      const params = new URLSearchParams();

                      params.set("openAgendadoId", treinoAgendadoId);

                      if (metodologiaId) {
                        params.set("metodologiaId", metodologiaId);
                      }

                      if (estruturaId) {
                        params.set("estruturaId", estruturaId);
                      }

                      if (metodologiaItemId) {
                        params.set("metodologiaItemId", metodologiaItemId);
                      }

                      navigate(`/treinos?${params.toString()}`);
                    }}
                    className="w-full px-4 py-3 text-left text-sm hover:bg-gray-50"
                  >
                    Abrir em Treinos Atleta
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMenuTreinoAberto(false);
                    voltarParaMetodologia();
                  }}
                  className="w-full px-4 py-3 text-left text-sm hover:bg-gray-50"
                >
                  Voltar para metodologia
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-6 pb-32">
        <h1 className="text-3xl md:text-[42px] font-semibold text-green-900 mb-6">{treino.nome}</h1>
        <div className="mb-5">
          <div className="mb-5 flex justify-end">
            <DescansoConfiguravel
              habilitado={
                status === "IN_PROGRESS" &&
                !tempoPausado
              }
              posicaoMenu="abaixo"
            />
          </div>
        </div>
        <div className="space-y-5">
          {treino.exercicios.map((ex) => {
            const serieRep = formatSerieXReps(ex.series, ex.repeticoes);
            const done = !!checklist[ex.id];
            const mediaUrl = resolveUploadUrl(ex.videoDemonstrativoUrl || ex.imgDemonstrativaUrl || "");
            const hasMedia = !!mediaUrl;

            return (
              <div
                key={ex.id}
                className="rounded-2xl border border-[#b8c8be] bg-white px-4 py-4 flex items-start gap-4"
              >
                <button
                  onClick={() => toggleChecklist(ex.id)}
                  className={`mt-1 shrink-0 h-8 w-8 rounded-full border flex items-center justify-center ${
                    done ? "bg-green-700 border-green-700 text-white" : "bg-white border-gray-300 text-gray-400"
                  }`}
                  aria-label={done ? "Desmarcar exercício" : "Marcar exercício"}
                >
                  {done ? "✓" : "◌"}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="text-xl md:text-[24px] font-semibold text-green-900">{ex.nome}</div>

                  {serieRep ? (
                    <div className="text-base md:text-lg text-gray-600 mt-1">Repetições: {serieRep}</div>
                  ) : null}

                  {!!ex.duracao && (
                    <div className="text-base md:text-lg text-gray-600 mt-1">Duração: {ex.duracao}</div>
                  )}

                  {!!ex.descanso && (
                    <div className="text-base md:text-lg text-gray-600 mt-1">Descanso: {ex.descanso}</div>
                  )}

                  {!!ex.objetivo && (
                    <div className="text-sm text-gray-500 mt-2">{ex.objetivo}</div>
                  )}
                </div>

                <button
                    onClick={() => abrirMidia(ex)}
                    className={`shrink-0 text-base md:text-lg mt-2 ${
                        hasMedia
                        ? "text-green-700 underline"
                        : "text-gray-400 cursor-not-allowed"
                    }`}
                    >
                    Ver vídeo
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="fixed bottom-0 left-0 right-0 z-20 bg-white/95 backdrop-blur border-t px-4 py-4">
        <div className="max-w-4xl mx-auto flex items-center gap-3">
          <button
            onClick={abrirModalSaida}
            className="h-14 px-4 rounded-xl border text-gray-700 bg-white flex-1"
          >
            Voltar
          </button>

          {status === "PENDING" && (
            <button
              onClick={iniciarTreino}
              disabled={salvando}
              className="h-14 px-5 rounded-xl text-white font-semibold flex-[1.4] bg-green-700 hover:bg-green-800 disabled:opacity-60"
            >
              {salvando ? "Iniciando..." : "Iniciar"}
            </button>
          )}

          {status === "IN_PROGRESS" && tempoPausado && (
            <button
              onClick={retomarTreinoPausado}
              className="h-14 px-5 rounded-xl text-white font-semibold bg-blue-600 hover:bg-blue-700"
            >
              Retomar tempo
            </button>
          )}

          {status === "IN_PROGRESS" && (
            <button
              onClick={finalizarTreino}
              disabled={salvando || !checklistDone}
              className="h-14 px-5 rounded-xl text-white font-semibold flex-[1.4] bg-green-700 hover:bg-green-800 disabled:opacity-60"
            >
              {salvando ? "Finalizando..." : "Finalizar"}
            </button>
          )}

          {status === "READY_TO_SUBMIT" && (
            <button
              onClick={irParaSubmissao}
              className="h-14 px-5 rounded-xl text-white font-semibold flex-[1.4] bg-green-700 hover:bg-green-800"
            >
              Enviar submissão
            </button>
          )}
        </div>

        {status === "IN_PROGRESS" && !checklistDone && (
          <div className="max-w-4xl mx-auto mt-2 text-xs text-gray-500">
            Marque todos os exercícios antes de finalizar o treino.
          </div>
        )}
      </div>

      {videoModal && (
        <div
            className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
            onClick={() => setVideoModal(null)}
        >
            <div
            className="relative bg-white rounded-2xl w-full max-w-[720px] max-h-[85vh] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            >
            <button
                onClick={() => setVideoModal(null)}
                className="absolute top-3 right-3 z-10 h-10 w-10 rounded-full bg-white/95 border shadow flex items-center justify-center"
                aria-label="Fechar vídeo"
                type="button"
            >
                <X className="w-5 h-5" />
            </button>

            <div className="px-4 pt-4 pb-2 border-b">
                <div className="font-semibold text-green-900 pr-12">{videoModal.nome}</div>
            </div>

            <div className="p-4 overflow-auto max-h-[calc(85vh-64px)]">
                {isYouTubeUrl(videoModal.url) ? (
                <iframe
                    src={toYouTubeEmbed(videoModal.url)}
                    className="w-full aspect-video rounded-xl border bg-black"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    title={videoModal.nome}
                />
                ) : isVideoUrl(videoModal.url) ? (
                <video
                  src={videoModal.url}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-[70vh] rounded-xl border bg-black"
                />
                ) : (
                <img
                    src={videoModal.url}
                    alt={videoModal.nome}
                    className="w-full max-h-[70vh] rounded-xl border object-contain"
                />
                )}
            </div>
            </div>
        </div>
        )}
    </div>
  );
}