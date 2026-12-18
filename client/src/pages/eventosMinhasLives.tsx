import {
  useContext,
  useEffect,
  useState,
  useRef,
} from "react";
import axios from "axios";
import { Link } from "wouter";
import { API } from "../config.js";
import Storage from "../utils/storage.js";
import { UserContext } from "../context/UserContext.js";
import socket from "../services/socket.js";
import {
  obterHrefEventoPerfil,
} from "../utils/eventosPerfil.js";

type Evento = {
  id: string;
  titulo: string;
  dataEvento: string;
  status: string;
  tipo: string;
  aulaAoVivoId?: string | null;
  vagas?: number | null;
  valorInscricao?:
    number | string | null;
};

type Aula = {
  id: string;
  eventoId?: string | null;
  titulo: string;
  dataInicio: string;
  status: string;
  vagas?: number | null;
  acessoPago?: boolean;
  precoAcesso?: number | string | null;
  replayDisponivel?: boolean;
  contextoTipo?: string | null;
  metodologiaId?: string | null;
  metodologiaAvulsaId?: string | null;
  estruturaId?: string | null;
  estruturaAvulsaId?: string | null;
  itemId?: string | null;
  itemAvulsaId?: string | null;
};

function formatarVagas(
  vagas?: number | null,
) {
  if (vagas === null) {
    return "Vagas ilimitadas";
  }

  if (
    vagas === undefined ||
    !Number.isSafeInteger(vagas) ||
    vagas < 0
  ) {
    return "Vagas não informadas";
  }

  if (vagas === 0) {
    return "0 vagas";
  }

  return vagas === 1
    ? "1 vaga"
    : `${vagas} vagas`;
}

function formatarPreco(
  valor?: number | string | null,
) {
  if (valor === undefined) {
    return "Preço não informado";
  }

  if (valor === null) {
    return "Gratuito";
  }

  if (
    typeof valor === "string" &&
    !valor.trim()
  ) {
    return "Preço não informado";
  }

  const numero = Number(valor);

  if (
    !Number.isFinite(numero) ||
    numero < 0
  ) {
    return "Preço não informado";
  }

  if (numero === 0) {
    return "Gratuito";
  }

  return numero.toLocaleString(
    "pt-BR",
    {
      style: "currency",
      currency: "BRL",
    },
  );
}

function obterPrecoAula(
  aula: Aula,
) {
  if (aula.acessoPago === false) {
    return 0;
  }

  if (
    aula.acessoPago === true &&
    (
      aula.precoAcesso == null ||
      Number(aula.precoAcesso) <= 0
    )
  ) {
    return undefined;
  }

  return aula.precoAcesso;
}

export default function EventosMinhasLives() {
  const contexto = useContext(UserContext);
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [processandoId, setProcessandoId] = useState<string | null>(null);
  const [mensagemAcao, setMensagemAcao] = useState("");
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<"data-desc" | "data-asc" | "nome-asc" | "nome-desc">("data-desc");
  const [filtroTipo, setFiltroTipo] = useState("todos");
  const [filtroStatus, setFiltroStatus] = useState("todos");
  const chaveContexto = JSON.stringify(contexto?.activeContext ?? null);
  const [versaoEventos, setVersaoEventos] =
    useState(0);
  const contextoAtualRef =
    useRef(chaveContexto);

  contextoAtualRef.current =
    chaveContexto;

  useEffect(() => {
    setEventos([]);
    setAulas([]);
    setMensagemAcao("");
    setErro("");
    setCarregando(true);
  }, [chaveContexto]);

  useEffect(() => {
    const atualizar = () => {
      setVersaoEventos(atual => atual + 1);
    };

    socket.on("eventos:sync", atualizar);
    socket.on("connect", atualizar);

    return () => {
      socket.off("eventos:sync", atualizar);
      socket.off("connect", atualizar);
    };
  }, []);

  useEffect(() => {
    if (!contexto || contexto.contextsLoading) {
      return;
    }

    if (!contexto.activeContext) {
      setEventos([]);
      setAulas([]);
      setCarregando(false);
      setErro("Selecione um perfil ativo.");
      return;
    }

    let ativo = true;
    const token = Storage.token || localStorage.getItem("token") || sessionStorage.getItem("token") || "";

    if (!token) {
      setEventos([]);
      setAulas([]);
      setCarregando(false);
      setErro("Entre na sua conta novamente.");
      return;
    }

    setCarregando(true); setErro("");

    Promise.allSettled([
      axios.get(`${API.BASE_URL}/api/eventos/contexto`, { headers: { Authorization: `Bearer ${token}` } }),
      axios.get(`${API.BASE_URL}/api/aulas-ao-vivo/minhas`, { headers: { Authorization: `Bearer ${token}` } }),
    ]).then(resultados => {
      if (!ativo) return;
      const [e, a] = resultados;
      setEventos(
        e.status === "fulfilled" && Array.isArray(e.value.data?.items)
          ? e.value.data.items
          : []
      );

      setAulas(
        a.status === "fulfilled" && Array.isArray(a.value.data?.items)
          ? a.value.data.items
          : []
      );
      const falhas: string[] = [];

      if (e.status === "rejected") {
        console.error(
          "Erro ao carregar eventos:",
          e.reason
        );

        falhas.push("eventos");
      }

      if (a.status === "rejected") {
        console.error(
          "Erro ao carregar lives:",
          a.reason
        );

        falhas.push("lives");
      }

      if (falhas.length > 0) {
        setErro(
          `Não foi possível carregar: ${falhas.join(" e ")}.`
        );
      }
    }).finally(() => { if (ativo) setCarregando(false); });

    return () => { ativo = false; };
  }, [
    chaveContexto,
    contexto?.contextsLoading,
    versaoEventos,
  ]);

  const linked = new Set(
    eventos.map(e => e.aulaAoVivoId).filter(Boolean)
  );

  const aulasPorId = new Map(
    aulas.map(aula => [aula.id, aula])
  );

  const todos = [
    ...eventos.map(e => {
      const aula = e.aulaAoVivoId
        ? aulasPorId.get(e.aulaAoVivoId)
        : undefined;

      return {
        key: `evento:${e.id}`,
        id: e.id,
        title: e.titulo,
        date: e.dataEvento,
        status: e.status,
        aulaStatus: aula?.status ?? null,
        tipo: e.tipo,
        detail: obterHrefEventoPerfil({
          eventoId: e.id,

          aulaAoVivoId:
            e.aulaAoVivoId ?? null,
        }),
        aulaId: e.aulaAoVivoId || null,
        vagas:
          e.vagas !== undefined
            ? e.vagas
            : aula?.vagas,
        preco:
          aula
            ? obterPrecoAula(aula)
            : e.valorInscricao,
        replay:
          Boolean(
            aula?.replayDisponivel
          ),
        liveDeMetodologia: false,
      };
    }),

    ...aulas
      .filter(a => !linked.has(a.id) && !a.eventoId)
      .map(a => ({
        key: `aula:${a.id}`,
        id: a.id,
        title: a.titulo,
        date: a.dataInicio,
        status: a.status,
        aulaStatus: a.status,
        tipo: "AULA_AO_VIVO",
        detail: obterHrefEventoPerfil({
          eventoId:
            a.eventoId ?? null,

          aulaAoVivoId:
            a.id,
        }),
        aulaId: a.id,
        vagas: a.vagas,
        preco: obterPrecoAula(a),
        replay: Boolean(a.replayDisponivel),
        liveDeMetodologia: Boolean(
          a.metodologiaId ||
          a.metodologiaAvulsaId ||
          a.estruturaId ||
          a.estruturaAvulsaId ||
          a.itemId ||
          a.itemAvulsaId
        ),
      })),
  ];

  const normalizar = (valor: string) => valor.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

  const statusExibido = (item: (typeof todos)[number]) => {
    if (item.status === "CANCELADO" || item.status === "CANCELADA") return "CANCELADO";
    if (item.status === "ENCERRADO" || item.status === "FINALIZADA") return "FINALIZADA";
    const estado = item.aulaStatus ?? item.status;
    return estado === "CANCELADA" ? "CANCELADO" : estado === "ENCERRADO" ? "FINALIZADA" : estado;
  };

  const STATUS_LABELS: Record<string, string> = {
    ABERTO: "Aberto",
    AGENDADA: "Agendada",
    AO_VIVO: "Ao vivo",
    CANCELADO: "Cancelado",
    CANCELADA: "Cancelada",
    FINALIZADA: "Finalizado",
    ENCERRADO: "Encerrado",
  };

  const todosFiltrados = todos.filter(item => {
    if (!normalizar(item.title).includes(normalizar(busca))) return false;
    if (filtroTipo === "eventos" && item.aulaId) return false;
    if (filtroTipo === "lives" && !item.aulaId) return false;
    if (filtroTipo === "replays" && !item.replay) return false;
    return filtroStatus === "todos" || statusExibido(item) === filtroStatus;
  }).sort((a, b) => {
    if (ordem === "nome-asc") return a.title.localeCompare(b.title, "pt-BR", { sensitivity: "base" });
    if (ordem === "nome-desc") return b.title.localeCompare(a.title, "pt-BR", { sensitivity: "base" });
    const dataA = new Date(a.date).getTime();
    const dataB = new Date(b.date).getTime();
    if (!Number.isFinite(dataA)) return Number.isFinite(dataB) ? 1 : 0;
    if (!Number.isFinite(dataB)) return -1;
    return ordem === "data-asc" ? dataA - dataB : dataB - dataA;
  });

  function limparFiltros() {
    setBusca("");
    setOrdem("data-desc");
    setFiltroTipo("todos");
    setFiltroStatus("todos");
  }

  async function cancelarEvento(id: string, titulo: string) {
    if (processandoId) return;

    const contextoDaOperacao =
      contextoAtualRef.current;

    function contextoContinuaValido() {
      return (
        contextoAtualRef.current ===
          contextoDaOperacao
      );
    }

    if (!window.confirm(`Cancelar "${titulo}"?`)) return;

    const token =
      Storage.token ||
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      "";

    try {
      setProcessandoId(id);
      setMensagemAcao("");

      await axios.post(
        `${API.BASE_URL}/api/eventos/contexto/${id}/cancelar`,
        {},
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!contextoContinuaValido()) {
        setVersaoEventos(atual => atual + 1);
        return;
      }

      setEventos((atual) =>
        atual.map((evento) =>
          evento.id === id
            ? { ...evento, status: "CANCELADO" }
            : evento
        )
      );

      const aulaVinculadaId = eventos.find(
        evento => evento.id === id
      )?.aulaAoVivoId;

      if (aulaVinculadaId) {
        setAulas(atual =>
          atual.map(aula =>
            aula.id === aulaVinculadaId
              ? { ...aula, status: "CANCELADA" }
              : aula
          )
        );
      }

      setMensagemAcao("Evento cancelado com sucesso.");
      setVersaoEventos(atual => atual + 1);
    } catch (error: any) {
      if (!contextoContinuaValido()) {
        return;
      }

      setMensagemAcao(
        error?.response?.data?.message ||
        "Não foi possível cancelar o evento."
      );
    } finally {
      setProcessandoId(null);
    }
  }

  async function arquivarEvento(id: string) {
    if (processandoId) return;

    const contextoDaOperacao =
      contextoAtualRef.current;

    function contextoContinuaValido() {
      return (
        contextoAtualRef.current ===
          contextoDaOperacao
      );
    }

    const token =
      Storage.token ||
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      "";

    try {
      setProcessandoId(id);
      setMensagemAcao("");

      const { data } = await axios.post(
        `${API.BASE_URL}/api/eventos/contexto/${id}/arquivar`,
        {},
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!contextoContinuaValido()) {
        setVersaoEventos(atual => atual + 1);
        return;
      }

      setEventos(atual =>
        atual.filter(evento => evento.id !== id)
      );

      if (data?.aulaAoVivoId) {
        setAulas(atual =>
          atual.filter(
            aula => aula.id !== data.aulaAoVivoId
          )
        );
      }

      setMensagemAcao("Evento apagado com sucesso.");
      setVersaoEventos(atual => atual + 1);
    } catch (error: any) {
      if (!contextoContinuaValido()) {
        return;
      }

      setMensagemAcao(
        error?.response?.data?.message ||
        "Não foi possível arquivar o evento."
      );
    } finally {
      setProcessandoId(null);
    }
  }

  async function gerenciarLiveAvulsa(
    id: string,
    titulo: string,
    acao: "cancelar" | "apagar"
  ) {
    if (processandoId) return;

    const contextoDaOperacao =
      contextoAtualRef.current;

    function contextoContinuaValido() {
      return (
        contextoAtualRef.current ===
          contextoDaOperacao
      );
    }

    if (
      !window.confirm(
        `Deseja ${acao} "${titulo}"?`
      )
    ) {
      return;
    }

    const token =
      Storage.token ||
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      "";

    const headers = {
      Authorization: `Bearer ${token}`,
    };

    try {
      setProcessandoId(id);
      setMensagemAcao("");

      if (acao === "cancelar") {
        await axios.post(
          `${API.BASE_URL}/api/aulas-ao-vivo/${id}/cancelar`,
          {},
          { headers }
        );

        if (!contextoContinuaValido()) {
          setVersaoEventos(atual => atual + 1);
          return;
        }

        setAulas(atual =>
          atual.map(aula =>
            aula.id === id
              ? { ...aula, status: "CANCELADA" }
              : aula
          )
        );
      } else {
        await axios.delete(
          `${API.BASE_URL}/api/aulas-ao-vivo/${id}`,
          { headers }
        );

        if (!contextoContinuaValido()) {
          setVersaoEventos(atual => atual + 1);
          return;
        }

        setAulas(atual =>
          atual.filter(aula => aula.id !== id)
        );
      }

      setMensagemAcao(
        acao === "cancelar"
          ? "Live cancelada com sucesso."
          : "Live apagada com sucesso."
      );
      setVersaoEventos(atual => atual + 1);
    } catch (error: any) {
      if (!contextoContinuaValido()) {
        return;
      }

      setMensagemAcao(
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        "Não foi possível concluir a operação."
      );
    } finally {
      setProcessandoId(null);
    }
  }

  return (
    <div className="min-h-screen bg-cream text-green-900">
      <div className="bg-green-900 p-4 text-center text-xl font-bold text-white">Eventos, lives e replays</div>
        <div className="mx-auto max-w-3xl space-y-4 p-4">
          <div className="flex flex-wrap gap-2">
            {!contexto?.contextsLoading &&
            (
              contexto?.can("CRIAR_EVENTO") ||
              contexto?.can("CRIAR_AULA_AO_VIVO")
            ) && (
              <Link
                href="/eventos/novo"
                className="rounded-lg bg-green-700 px-4 py-2 text-white"
              >
                + Criar evento
              </Link>
          )}

            <Link
              href="/perfil"
              className="rounded-lg border px-4 py-2"
            >
              Voltar ao perfil
            </Link>
          </div>

          <section className="space-y-3 rounded-xl border border-green-100 bg-white p-3 shadow-sm">
            <label className="block text-sm font-medium">
              Pesquisar por nome
              <input type="search" value={busca} onChange={e => setBusca(e.target.value)}
                placeholder="Buscar eventos, lives e replays..."
                className="mt-1 w-full rounded-lg border border-green-200 px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm font-medium">
              Ordenar por
              <select value={ordem} onChange={e => setOrdem(e.target.value as typeof ordem)}
                className="mt-1 w-full rounded-lg border border-green-200 bg-white px-3 py-2 text-sm">
                <option value="data-desc">Data do evento — mais recente</option>
                <option value="data-asc">Data do evento — mais antiga</option>
                <option value="nome-asc">Nome A–Z</option>
                <option value="nome-desc">Nome Z–A</option>
              </select>
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="min-w-0 text-sm font-medium">Tipo
                <select value={filtroTipo} onChange={e => setFiltroTipo(e.target.value)} className="mt-1 w-full rounded-lg border border-green-200 bg-white px-3 py-2 text-sm">
                  <option value="todos">Todos</option>
                  <option value="eventos">Eventos comuns</option>
                  <option value="lives">Lives</option>
                  <option value="replays">Replays disponíveis</option>
                </select>
              </label>
              <label className="min-w-0 text-sm font-medium">Status
                <select value={filtroStatus} onChange={e => setFiltroStatus(e.target.value)} className="mt-1 w-full rounded-lg border border-green-200 bg-white px-3 py-2 text-sm">
                  <option value="todos">Todos</option>
                  <option value="ABERTO">Aberto</option>
                  <option value="AGENDADA">Agendada</option>
                  <option value="AO_VIVO">Ao vivo</option>
                  <option value="CANCELADO">Cancelado</option>
                  <option value="FINALIZADA">Finalizado / encerrado</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              {!carregando && !erro && <span role="status">{todosFiltrados.length} de {todos.length} resultados</span>}
              <button type="button" onClick={limparFiltros} className="ml-auto rounded-lg border border-green-200 px-3 py-2 font-medium text-green-800">Limpar filtros</button>
            </div>
          </section>

          {/* Mensagem das ações */}
          {mensagemAcao && (
            <p
              role="status"
              className="rounded-lg border border-green-200 bg-white p-3 text-sm text-green-900"
            >
              {mensagemAcao}
            </p>
          )}

          {erro && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700"
            >
              {erro}
            </p>
          )}

          {carregando ? (
            <p>Carregando...</p>
          ) : todos.length === 0 ?
            <p className="rounded-lg border bg-white p-6">Nenhum evento neste perfil ativo.</p> :
            todosFiltrados.length === 0 ?
            <p className="rounded-lg border bg-white p-6">Nenhum resultado encontrado com estes filtros.</p> :
            <div className="grid gap-3">{todosFiltrados.map(item => <section key={item.key} className="rounded-xl border bg-white p-4 shadow-sm">
              <div className="font-semibold">{item.title}</div>
              <div className="text-sm text-green-900/70">
                {new Date(item.date).toLocaleString("pt-BR")}

                {" • "}

                {item.tipo === "AULA_AO_VIVO"
                  ? "Aula ao vivo"
                  : item.tipo}

                {" • "}

                {STATUS_LABELS[statusExibido(item)] ??
                  statusExibido(item)}

                {" • "}

                <span className="whitespace-nowrap">
                  {formatarVagas(item.vagas)}
                </span>

                {" • "}

                <span className="whitespace-nowrap font-medium">
                  {formatarPreco(item.preco)}
                </span>

                {item.replay && (
                  <span className="ml-2 inline-block rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                    Replay disponível
                  </span>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={item.detail} className="rounded border border-green-200 px-3 py-2 text-sm">Ver detalhes</Link>
                {item.aulaId &&
                  <Link href={`/learning/live?aulaId=${encodeURIComponent(item.aulaId)}`} className="rounded border px-3 py-2 text-sm">Ver live / replay</Link>}
                {item.aulaId &&
                  contexto?.can("CRIAR_AULA_AO_VIVO") &&
                  (
                    item.aulaStatus === "AGENDADA" ||
                    item.aulaStatus === "AO_VIVO"
                  ) &&
                  item.status !== "CANCELADO" &&
                  item.status !== "ENCERRADO" && (
                    <Link
                      href={`/learning/live-studio?aulaId=${encodeURIComponent(
                        item.aulaId
                      )}`}
                      className="rounded bg-green-700 px-3 py-2 text-sm text-white"
                    >
                      Abrir estúdio
                    </Link>
                )}
                  {item.key.startsWith("evento:") &&
                    contexto?.can("CRIAR_EVENTO") &&
                    (
                      !item.aulaId ||
                      contexto?.can("CRIAR_AULA_AO_VIVO")
                    ) && (
                    <>
                      {item.status === "ABERTO" &&
                        new Date(item.date).getTime() > Date.now() &&
                        (
                          !item.aulaId ||
                          item.aulaStatus === "AGENDADA"
                        ) && (
                        <>
                            <Link
                              href={`/eventos/novo?editar=${encodeURIComponent(item.id)}`}
                              className="rounded border border-green-300 px-3 py-2 text-sm text-green-800"
                            >
                              Editar
                            </Link>

                          <button
                            type="button"
                            disabled={processandoId !== null}
                            onClick={() => void cancelarEvento(item.id, item.title)}
                            className="rounded border border-red-300 px-3 py-2 text-sm text-red-700 disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        </>
                      )}

                      {item.aulaStatus !== "AO_VIVO" && (
                        <button
                          type="button"
                          disabled={processandoId !== null}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Arquivar "${item.title}"? O evento será removido das listas públicas.`
                              )
                            ) {
                              void arquivarEvento(item.id);
                            }
                          }}
                          className="rounded border border-red-300 px-3 py-2 text-sm text-red-700 disabled:opacity-50"
                        >
                          Apagar
                        </button>
                      )}
                    </>
                  )}
                  {item.key.startsWith("aula:") &&
                    contexto?.can("CRIAR_AULA_AO_VIVO") && (
                      <>
                        {item.status === "AGENDADA" &&
                          !item.liveDeMetodologia &&
                          new Date(item.date).getTime() > Date.now() && (
                            <Link
                              href={`/eventos/novo?aulaId=${encodeURIComponent(
                                item.id
                              )}`}
                              className="rounded border border-green-300 px-3 py-2 text-sm text-green-800"
                            >
                              Editar
                            </Link>
                        )}
                        {item.status === "AGENDADA" && (
                          <button
                            type="button"
                            disabled={processandoId !== null}
                            onClick={() =>
                              void gerenciarLiveAvulsa(
                                item.id,
                                item.title,
                                "cancelar"
                              )
                            }
                            className="rounded border border-amber-300 px-3 py-2 text-sm text-amber-700 disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        )}

                        {item.status !== "AO_VIVO" && (
                          <button
                            type="button"
                            disabled={processandoId !== null}
                            onClick={() =>
                              void gerenciarLiveAvulsa(
                                item.id,
                                item.title,
                                "apagar"
                              )
                            }
                            className="rounded border border-red-300 px-3 py-2 text-sm text-red-700 disabled:opacity-50"
                          >
                            Apagar
                          </button>
                        )}
                      </>
                  )}
              </div>
            </section>)}
          </div>}
        </div>
    </div>
  )
}