import { useContext, useEffect, useState } from "react";
import axios from "axios";
import { Link, useLocation } from "wouter";
import Storage from "../utils/storage.js";
import { API } from "../config.js";
import { EventoTipo, labelEventoTipo } from "@/utils/eventos.js";
import { UserContext } from "../context/UserContext.js";
import DataHoraQuatroDigitos from "../components/DataHoraQuatroDigitos.js";
import { ArrowLeft } from "lucide-react";

type EventoListItem = {
  id: string;
  titulo: string;
  tipo: EventoTipo;
  descricao?: string | null;
  dataEvento: string;
  cidade?: string | null;
  estado?: string | null;
  status: "ABERTO" | "ENCERRADO" | "CANCELADO";
  linkInscricao?: string | null;
  aulaAoVivoId?: string | null;
  valorInscricao?: number | string | null;
  dataFim?: string | null;
  inscricaoInicio?: string | null;
  inscricaoFim?: string | null;
  local?: string | null;
  pais?: string | null;
  endereco?: string | null;
  vagas?: number | null;
  requisitos?: string[] | null;
};

type FormEdicao = {
  titulo: string;
  descricao: string;
  dataEvento: string;
  dataFim: string;
  inscricaoInicio: string;
  inscricaoFim: string;
  cidade: string;
  estado: string;
  pais: string;
  endereco: string;
  local: string;
  linkInscricao: string;
  vagas: string;
  requisitos: string;
};

export default function PaginaEventosEscola({ escolaId }: { escolaId: string }) {
  const [, navegar] = useLocation();
  const authContext =
    useContext(
      UserContext
    );

  const activeContext =
    authContext?.activeContext;

  const isAdmin =
    authContext?.can(
      "VER_ADMIN"
    ) ?? false;

  const contextoEscolaCorreto =
    activeContext?.kind ===
      "ORGANIZATION" &&
    String(
      activeContext.organizationType ||
        ""
    ).toUpperCase() ===
      "ESCOLA" &&
    String(
      activeContext.legacyOrganizationId ||
        ""
    ) === String(escolaId);

  const podeCriarEvento =
    !authContext?.contextsLoading &&
    !authContext?.permissionsLoading &&
    (
      isAdmin ||
      (
        contextoEscolaCorreto &&
        authContext?.can("CRIAR_EVENTO") === true
      )
    );

  const [lista, setLista] = useState<EventoListItem[]>([]);
  const [filtroPeriodo, setFiltroPeriodo] =
    useState<"proximos" | "anteriores" | "todos">(
      "proximos"
    );
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [processandoId, setProcessandoId] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [formEdicao, setFormEdicao] = useState<FormEdicao | null>(null);
  const [datasOriginais, setDatasOriginais] =
    useState({
      inscricaoInicio: "",
      inscricaoFim: "",
    });

  useEffect(() => {
    setEditandoId(null);
    setFormEdicao(null);
    setErroAcao("");

    setDatasOriginais({
      inscricaoInicio: "",
      inscricaoFim: "",
    });
  }, [authContext?.activeContext?.key]);

  const alterarEdicao = <K extends keyof FormEdicao>(
    campo: K,
    valor: FormEdicao[K]
  ) => {
    setFormEdicao(atual =>
      atual ? { ...atual, [campo]: valor } : atual
    );
  };

  const token =
    Storage.token;

  const baseEventos = `${API.BASE_URL}/api/eventos/escolas/${escolaId}`;

  async function iniciarEdicao(e: EventoListItem) {
    if (
      processandoId ||
      !podeCriarEvento ||
      authContext?.contextsLoading ||
      authContext?.permissionsLoading
    ) {
      return;
    }

    if (e.aulaAoVivoId) {
      navegar(
        `/eventos/novo?editar=${encodeURIComponent(e.id)}`
      );

      return;
    }

    try {
      setProcessandoId(e.id);
      setErroAcao("");

      const { data: original } = await axios.get(
        `${API.BASE_URL}/api/eventos/${e.id}`,
        {
          headers: {
            Authorization: `Bearer ${Storage.token}`,
          },
        }
      );

      const dataLocal = (valor?: string | null) => {
        if (!valor) return "";

        const d = new Date(valor);
        if (!Number.isFinite(d.getTime())) return "";

        const p = (n: number) => String(n).padStart(2, "0");

        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
      };

      setDatasOriginais({
        inscricaoInicio:
          dataLocal(original.inscricaoInicio),

        inscricaoFim:
          dataLocal(original.inscricaoFim),
      });

      setFormEdicao({
        titulo: original.titulo ?? "",
        descricao: original.descricao ?? "",
        dataEvento: dataLocal(original.dataEvento),
        dataFim: dataLocal(original.aulaAoVivo?.dataFim ?? original.dataFim),
        inscricaoInicio: dataLocal(original.inscricaoInicio),
        inscricaoFim: dataLocal(original.inscricaoFim),
        cidade: original.cidade ?? "",
        estado: original.estado ?? "",
        pais: original.pais ?? "Brasil",
        endereco: original.endereco ?? "",
        local: original.local ?? "",
        linkInscricao: original.linkInscricao ?? "",
        vagas: original.vagas == null ? "" : String(original.vagas),
        requisitos: Array.isArray(original.requisitos)
          ? original.requisitos.join(", ")
          : "",
      });

      setEditandoId(e.id);
    } catch (error: any) {
      setErroAcao(
        error?.response?.data?.message ??
        "Não foi possível carregar o evento para edição."
      );
    } finally {
      setProcessandoId(null);
    }
  }

  async function salvarEdicao(e: EventoListItem) {
    if (
      processandoId ||
      !formEdicao ||
      !podeCriarEvento ||
      authContext?.contextsLoading ||
      authContext?.permissionsLoading
    ) {
      return;
    }

    setErroAcao("");

    const parseData = (valor: string): Date | null => {
      if (!valor || valor === "INVALID_DATE") return null;

      const data = new Date(valor);

      return Number.isFinite(data.getTime()) ? data : null;
    };

    const dataEvento = parseData(formEdicao.dataEvento);

    if (!formEdicao.titulo.trim() || formEdicao.titulo.trim().length > 200) {
      setErroAcao("Informe um título com até 200 caracteres.");
      return;
    }

    if (!dataEvento || dataEvento <= new Date() ||
        dataEvento.getFullYear() > 2050) {
      setErroAcao("Informe uma data futura válida até 2050.");
      return;
    }

    const camposData = [
      "dataFim",
      "inscricaoInicio",
      "inscricaoFim",
    ] as const;

    for (const campo of camposData) {
      const valor = formEdicao[campo];

      if (valor && !parseData(valor)) {
        setErroAcao(`Verifique a data informada em ${campo}.`);
        return;
      }
    }

    const inicio = parseData(formEdicao.inscricaoInicio);
    const fim = parseData(formEdicao.inscricaoFim);
    const final = parseData(formEdicao.dataFim);

    if (Boolean(inicio) !== Boolean(fim)) {
      setErroAcao(
        "Informe o início e o fim das inscrições ou deixe ambos vazios."
      );
      return;
    }

    const preservarInicio =
      formEdicao.inscricaoInicio ===
      datasOriginais.inscricaoInicio;

    const preservarFim =
      formEdicao.inscricaoFim ===
      datasOriginais.inscricaoFim;

    if (
      (
        inicio &&
        inicio <= new Date() &&
        !preservarInicio
      ) ||
      (
        fim &&
        fim <= new Date() &&
        !preservarFim
      ) ||
      (inicio && fim && inicio >= fim) ||
      (fim && fim >= dataEvento) ||
      (final && final <= dataEvento)
    ) {
      setErroAcao(
        "A ordem deve ser: início das inscrições < fim das inscrições < evento < data final."
      );
      return;
    }

    if (
      formEdicao.vagas.trim() &&
      (
        !Number.isSafeInteger(Number(formEdicao.vagas)) ||
        Number(formEdicao.vagas) <= 0 ||
        Number(formEdicao.vagas) > 1000
      )
    ) {
      setErroAcao("Informe um número inteiro positivo de vagas.");
      return;
    }

    const converterData = (valor: Date | null) =>
      valor ? valor.toISOString() : null;

    const payload = {
      titulo: formEdicao.titulo.trim(),
      descricao: formEdicao.descricao.trim(),
      dataEvento: dataEvento.toISOString(),
      dataFim: converterData(final),
      inscricaoInicio:
        preservarInicio
          ? undefined
          : converterData(inicio),

      inscricaoFim:
        preservarFim
          ? undefined
          : converterData(fim),
      cidade: formEdicao.cidade.trim(),
      estado: formEdicao.estado.trim(),
      pais: formEdicao.pais.trim(),
      endereco: formEdicao.endereco.trim(),
      local: formEdicao.local.trim(),
      linkInscricao: formEdicao.linkInscricao.trim(),
      vagas: formEdicao.vagas.trim()
        ? Number(formEdicao.vagas)
        : null,
      requisitos: formEdicao.requisitos
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean),
    };

    try {
      setProcessandoId(e.id);

      const { data: atualizado } = await axios.put(
        `${baseEventos}/${e.id}`,
        payload,
        {
          headers: {
            Authorization: `Bearer ${Storage.token}`,
          },
        }
      );

      setLista((atual) =>
        atual.map((item) =>
          item.id === e.id
            ? { ...item, ...atualizado }
            : item
        )
      );

      setEditandoId(null);
      setFormEdicao(null);
    } catch (erro: any) {
      setErroAcao(
        erro?.response?.data?.message ??
        "Não foi possível salvar as alterações."
      );
    } finally {
      setProcessandoId(null);
    }
  }

  async function cancelarEvento(e: EventoListItem) {
    if (
      processandoId ||
      !podeCriarEvento ||
      authContext?.contextsLoading ||
      authContext?.permissionsLoading
    ) {
      return;
    }

    if (
      !window.confirm(
        `Cancelar "${e.titulo}"? Essa ação impede a realização da aula e não apaga o histórico de compras.`
      )
    ) {
      return;
    }

    try {
      setProcessandoId(e.id);
      setErroAcao("");

      await axios.post(
        `${baseEventos}/${e.id}/cancelar`,
        {},
        {
          headers: {
            Authorization: `Bearer ${Storage.token}`,
          },
        }
      );

      setLista(atual =>
        atual.map(item =>
          item.id === e.id
            ? { ...item, status: "CANCELADO" }
            : item
        )
      );
    } catch (erro: any) {
      setErroAcao(
        erro?.response?.data?.message ??
        "Não foi possível cancelar este evento."
      );
    } finally {
      setProcessandoId(null);
    }
  }

  async function apagarEvento(e: EventoListItem) {
    if (
      processandoId ||
      !podeCriarEvento ||
      authContext?.contextsLoading ||
      authContext?.permissionsLoading
    ) {
      return;
    }

    if (
      !window.confirm(
        `Deseja apagar "${e.titulo}"? Ele será removido das listagens públicas.`
      )
    ) {
      return;
    }

    try {
      setProcessandoId(e.id);
      setErroAcao("");

      await axios.post(
        `${API.BASE_URL}/api/eventos/contexto/${e.id}/arquivar`,
        {},
        {
          headers: {
            Authorization: `Bearer ${Storage.token}`,
          },
        }
      );

      setLista(atual =>
        atual.filter(item => item.id !== e.id)
      );

      if (editandoId === e.id) {
        setEditandoId(null);
        setFormEdicao(null);
      }
    } catch (erro: any) {
      setErroAcao(
        erro?.response?.data?.message ||
        erro?.response?.data?.error ||
        "Não foi possível apagar este evento."
      );
    } finally {
      setProcessandoId(null);
    }
  }

  useEffect(() => {
    let cancelado = false;

    const controlador =
      new AbortController();

    setLista([]);

    const headers =
      token
        ? {
            Authorization: `Bearer ${token}`,
          }
        : undefined;

    axios
      .get(
        `${API.BASE_URL}/api/eventos/escolas/${escolaId}`,
        {
          headers,
          signal: controlador.signal,
        }
      )
      .then(({ data }) => {
        if (cancelado) return;

        setLista(
          Array.isArray(data)
            ? data
            : []
        );
      })
      .catch(() => {
        if (cancelado) return;

        setLista([]);
      });

    return () => {
      cancelado = true;
      controlador.abort();
    };

  }, [
    escolaId,
    token,
    authContext?.activeContext?.key,
  ]);

  const agora = Date.now();

  const listaFiltrada = lista.filter(evento => {
    if (filtroPeriodo === "todos") {
      return true;
    }

    const dataEvento =
      new Date(evento.dataEvento).getTime();

    const dataFinal = evento.dataFim
      ? new Date(evento.dataFim).getTime()
      : dataEvento;

    if (
      !Number.isFinite(dataEvento) ||
      !Number.isFinite(dataFinal)
    ) {
      return false;
    }

    const aindaDisponivel =
      evento.status === "ABERTO" &&
      dataFinal >= agora;

    return filtroPeriodo === "proximos"
      ? aindaDisponivel
      : !aindaDisponivel;
  });

  return (
    <div className="min-h-screen bg-cream text-green-900">
      <div className="relative flex min-h-16 items-center justify-center bg-green-900 p-4 text-xl font-bold text-white">
        <Link
          href="/perfil"
          aria-label="Voltar para perfil"
          className="absolute left-4 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-green-800 bg-white text-green-900 shadow-sm hover:bg-green-50"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>

        <span className="px-12 text-center">
          Eventos & Peneiras
        </span>
      </div>

      <div className="p-4">
        {podeCriarEvento && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Link
              href={`/eventos/escolas/${encodeURIComponent(escolaId)}/novo`}
              className="inline-flex items-center justify-center rounded-lg bg-green-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-green-800"
            >
              + Criar evento
            </Link>

            {contextoEscolaCorreto && (
              <Link
                href="/eventos/minhas-lives"
                className="inline-flex items-center justify-center rounded-lg border border-green-200 bg-white px-4 py-2.5 text-sm font-medium text-green-900 transition-colors hover:bg-green-50"
              >
                Gerenciar eventos
              </Link>
            )}
          </div>
        )}

        <h2 className="mb-3 text-lg font-semibold">
          {filtroPeriodo === "proximos"
            ? "Próximos eventos"
            : filtroPeriodo === "anteriores"
              ? "Eventos anteriores"
              : "Todos os eventos"}
        </h2>

        <div className="mb-4 flex flex-wrap gap-2">
          {([
            {
              valor: "proximos",
              label: "Próximos",
            },
            {
              valor: "anteriores",
              label: "Anteriores",
            },
            {
              valor: "todos",
              label: "Todos",
            },
          ] as const).map(opcao => (
            <button
              key={opcao.valor}
              type="button"
              aria-pressed={
                filtroPeriodo === opcao.valor
              }
              onClick={() =>
                setFiltroPeriodo(opcao.valor)
              }
              className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                filtroPeriodo === opcao.valor
                  ? "border-green-700 bg-green-700 text-white"
                  : "border-green-200 bg-white text-green-900 hover:bg-green-50"
              }`}
            >
              {opcao.label}
            </button>
          ))}
        </div>

        {erroAcao && !editandoId && (
          <p role="alert" className="mb-3 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {erroAcao}
          </p>
        )}

        {listaFiltrada.length === 0 ? (
          <div className="text-center text-green-900/70 py-8">
            {lista.length === 0
              ? "Nenhum evento cadastrado."
              : "Nenhum evento encontrado neste período."}
          </div>
        ) : (
          <ul className="grid gap-3">
            {listaFiltrada.map((e) => (
              <li key={e.id} className="bg-white rounded-lg border p-3">
                <div className="flex justify-between">
                  <div>
                    <div className="font-semibold">{e.titulo}</div>
                    <div className="text-sm text-green-900/70">
                      {labelEventoTipo(e.tipo)} •{" "}
                      {new Date(e.dataEvento).toLocaleString()}
                      {e.cidade
                        ? ` • ${e.cidade}${e.estado ? " - " + e.estado : ""}`
                        : ""}
                    </div>
                  </div>

                  <span className="text-xs px-2 py-1 rounded bg-green-100 text-green-900">
                    {e.status}
                  </span>
                </div>

                {e.descricao && (
                  <p className="text-sm text-green-900/90 mt-2 line-clamp-3">
                    {e.descricao}
                  </p>
                )}

                {e.linkInscricao &&
                  e.status === "ABERTO" &&
                  (
                    !e.aulaAoVivoId ||
                    Number(e.valorInscricao ?? 0) === 0
                  ) && (
                    <Link
                      href={`/eventos/${encodeURIComponent(e.id)}`}
                      className="inline-block mt-2 text-sm text-green-800 underline"
                    >
                      Informações de inscrição
                    </Link>
                )}

                {e.aulaAoVivoId && (e.tipo === "AULA_AO_VIVO" || String(e.tipo) === "LIVE") && (
                  <div className="mt-3 flex flex-wrap gap-3 text-sm">
                    <Link href={`/learning/live?aulaId=${encodeURIComponent(e.aulaAoVivoId)}`} className="rounded-lg bg-green-700 px-3 py-2 text-white">
                      Assistir aula ao vivo / replay
                    </Link>
                    {podeCriarEvento && (
                      <Link href={`/learning/live-studio?aulaId=${encodeURIComponent(e.aulaAoVivoId)}`} className="rounded-lg border border-green-700 px-3 py-2 text-green-800">
                        Abrir estúdio
                      </Link>
                    )}
                  </div>
                )}

                <div className="mt-2">
                  <Link
                    href={`/eventos/${e.id}`}
                    className="text-sm text-green-800 underline"
                  >
                    Ver detalhes
                  </Link>
                </div>

                {podeCriarEvento && (
                  <div className="mt-3 flex flex-wrap gap-2">

                    {e.status === "ABERTO" &&
                      new Date(e.dataEvento).getTime() > Date.now() && (
                        <button
                          type="button"
                          disabled={processandoId !== null}
                          onClick={() => iniciarEdicao(e)}
                          className="rounded-lg border border-green-300 px-3 py-2 text-sm text-green-800 disabled:opacity-50"
                        >
                          Editar
                        </button>
                    )}

                    {e.status === "ABERTO" && (
                      <button
                        type="button"
                        onClick={() => void cancelarEvento(e)}
                        disabled={processandoId !== null}
                        className="rounded-lg border border-amber-300 px-3 py-2 text-sm text-amber-700 disabled:opacity-50"
                      >
                        Cancelar
                      </button>
                    )}

                    {contextoEscolaCorreto && (
                      <button
                        type="button"
                        onClick={() => void apagarEvento(e)}
                        disabled={processandoId !== null}
                        className="rounded-lg border border-red-300 px-3 py-2 text-sm text-red-700 disabled:opacity-50"
                      >
                        {processandoId === e.id
                          ? "Processando..."
                          : "Apagar"}
                      </button>
                    )}

                  </div>
                )}

                {editandoId === e.id && (
                  <div className="mt-3 space-y-3 rounded-lg border p-3">
                    {podeCriarEvento &&
                      editandoId === e.id &&
                      formEdicao && (
                      <div className="mt-3 space-y-4 rounded-lg border bg-green-50/30 p-3">
                        <h3 className="font-semibold text-green-900">
                          Editar evento
                        </h3>

                        <label className="grid gap-1 text-sm">
                          Título*
                          <input
                            value={formEdicao.titulo}
                            onChange={(ev) => alterarEdicao("titulo", ev.target.value)}
                            maxLength={200}
                            className="w-full min-w-0 rounded border bg-white px-3 py-2"
                          />
                        </label>

                        <label className="grid gap-1 text-sm">
                          Descrição
                          <textarea
                            rows={3}
                            value={formEdicao.descricao}
                            onChange={(ev) => alterarEdicao("descricao", ev.target.value)}
                            className="w-full min-w-0 rounded border bg-white px-3 py-2"
                          />
                        </label>

                        <div className="grid min-w-0 gap-3">
                          <DataHoraQuatroDigitos
                            label="Data do evento"
                            value={formEdicao.dataEvento}
                            onChange={(valor) => alterarEdicao("dataEvento", valor)}
                            required
                          />

                          <DataHoraQuatroDigitos
                            label="Data final"
                            value={formEdicao.dataFim}
                            onChange={(valor) => alterarEdicao("dataFim", valor)}
                          />

                          <DataHoraQuatroDigitos
                            label="Início das inscrições"
                            value={formEdicao.inscricaoInicio}
                            min={
                              formEdicao.inscricaoInicio ===
                                datasOriginais.inscricaoInicio &&
                              Boolean(datasOriginais.inscricaoInicio)
                                ? datasOriginais.inscricaoInicio
                                : undefined
                            }
                            onChange={(valor) => alterarEdicao("inscricaoInicio", valor)}
                          />

                          <DataHoraQuatroDigitos
                            label="Fim das inscrições"
                            value={formEdicao.inscricaoFim}
                            min={
                              formEdicao.inscricaoFim ===
                                datasOriginais.inscricaoFim &&
                              Boolean(datasOriginais.inscricaoFim)
                                ? datasOriginais.inscricaoFim
                                : undefined
                            }
                            onChange={(valor) => alterarEdicao("inscricaoFim", valor)}
                          />
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {([
                            ["cidade", "Cidade"],
                            ["estado", "Estado"],
                            ["pais", "País"],
                            ["endereco", "Endereço"],
                            ["local", "Local"],
                            ["linkInscricao", "Link de inscrição"],
                          ] as const).map(([chave, nome]) => (
                            <label key={chave} className="grid min-w-0 gap-1 text-sm">
                              {nome}
                              <input
                                type={chave === "linkInscricao" ? "url" : "text"}
                                value={formEdicao[chave]}
                                onChange={(ev) => alterarEdicao(chave, ev.target.value)}
                                className="w-full min-w-0 rounded border bg-white px-3 py-2"
                              />
                            </label>
                          ))}
                        </div>

                        <label className="grid gap-1 text-sm">
                          Vagas
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={formEdicao.vagas}
                            onChange={(ev) => alterarEdicao("vagas", ev.target.value)}
                            className="w-full min-w-0 rounded border bg-white px-3 py-2"
                            placeholder="Sem limite"
                          />
                        </label>

                        <label className="grid gap-1 text-sm">
                          Requisitos (separados por vírgula)
                          <textarea
                            rows={2}
                            value={formEdicao.requisitos}
                            onChange={(ev) => alterarEdicao("requisitos", ev.target.value)}
                            className="w-full min-w-0 rounded border bg-white px-3 py-2"
                          />
                        </label>

                        <p className="text-xs text-gray-600">
                          O preço e o tipo do evento não podem ser alterados após a criação.
                          Lives pagas utilizam exclusivamente o checkout FootEra.
                        </p>

                        {erroAcao && (
                          <p role="alert" className="text-sm text-red-700">
                            {erroAcao}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void salvarEdicao(e)}
                            disabled={processandoId === e.id}
                            className="rounded bg-green-700 px-4 py-2 text-sm text-white disabled:opacity-50"
                          >
                            {processandoId === e.id
                              ? "Salvando..."
                              : "Salvar alterações"}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditandoId(null);
                              setFormEdicao(null);
                              setErroAcao("");
                            }}
                            className="rounded border px-4 py-2 text-sm"
                          >
                            Voltar
                          </button>
                        </div>
                      </div>
                    )}

                    {erroAcao && (
                      <p role="alert" className="text-sm text-red-700">
                        {erroAcao}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void salvarEdicao(e)}
                        disabled={processandoId === e.id}
                        className="rounded bg-green-700 px-4 py-2 text-sm text-white disabled:opacity-50"
                      >
                        Salvar alterações
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditandoId(null)}
                        className="rounded border px-4 py-2 text-sm"
                      >
                        Voltar
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}