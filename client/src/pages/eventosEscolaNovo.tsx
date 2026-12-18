import DataHoraQuatroDigitos from "../components/DataHoraQuatroDigitos.js";
import { toast } from "@/lib/toast";
import {
  useContext,
  useState,
} from "react";
import {
  UserContext,
} from "../context/UserContext.js";
import axios from "axios";
import { useLocation } from "wouter";
import Storage from "../utils/storage.js";
import { API } from "../config.js";
import { EVENTO_TIPOS, EventoTipo } from "@/utils/eventos.js";
import AvisoCreatorMonetizacao from "../components/creator/AvisoCreatorMonetizacao.js";

type Props = { escolaId: string };

type EventoForm = {
  titulo: string;
  tipo: EventoTipo;
  descricao: string;
  dataEvento: string;
  dataFim: string;
  inscricaoInicio: string;
  inscricaoFim: string;
  local: string;
  cidade: string;
  estado: string;
  pais: string;
  endereco: string;
  vagas: string;
  valorInscricao: string;
  linkInscricao: string;
  requisitos: string;
  status: "ABERTO" | "ENCERRADO" | "CANCELADO";
  chatAtivo: boolean;
  gravacaoAtiva: boolean;
};

export default function PaginaNovoEventoEscola({ escolaId }: Props) {
  const [, setLocation] = useLocation();

  const authContext =
    useContext(UserContext);

  const activeContext =
    authContext?.activeContext;

  const contextoCorreto =
    activeContext?.kind === "ORGANIZATION" &&

    String(
      activeContext.organizationType ?? ""
    ).toUpperCase() === "ESCOLA" &&

    String(
      activeContext.legacyOrganizationId ?? ""
    ) === String(escolaId);

  const podeCriarEvento =
    !authContext?.contextsLoading &&
    !authContext?.permissionsLoading &&

    (
      authContext?.can("VER_ADMIN") === true ||

      (
        contextoCorreto &&
        authContext?.can("CRIAR_EVENTO") === true
      )
    );

  const podeCriarLive =
    !authContext?.contextsLoading &&
    !authContext?.permissionsLoading &&

    (
      authContext?.can("VER_ADMIN") === true ||

      (
        contextoCorreto &&
        authContext?.can("CRIAR_AULA_AO_VIVO") === true
      )
    );

  const [form, setForm] = useState<EventoForm>({
    titulo: "",
    tipo: "PENEIRA",
    descricao: "",

    dataEvento: "",
    inscricaoInicio: "",
    inscricaoFim: "",

    local: "",
    cidade: "",
    estado: "",
    pais: "Brasil",
    endereco: "",
    vagas: "",
    valorInscricao: "",
    linkInscricao: "",
    requisitos: "",
    status: "ABERTO",
    dataFim: "",
    chatAtivo: true,
    gravacaoAtiva: true,
  });

  const [salvando, setSalvando] = useState<boolean>(false);
  const [
    mostrarInformacoesAdicionais,
    setMostrarInformacoesAdicionais
  ] = useState(false);
  const [erro, setErro] = useState<string>("");
  const [erroCreator, setErroCreator] = useState(false);

  const avisoOrdemDatas = (() => {
    const evento = form.dataEvento
      ? new Date(form.dataEvento)
      : null;

    const inicio = form.inscricaoInicio
      ? new Date(form.inscricaoInicio)
      : null;

    const fim = form.inscricaoFim
      ? new Date(form.inscricaoFim)
      : null;

    const final = form.dataFim
      ? new Date(form.dataFim)
      : null;

    if (inicio && fim && inicio >= fim) {
      return "O início das inscrições deve ser anterior ao fim.";
    }

    if (fim && evento && fim >= evento) {
      return "O fim das inscrições deve ser anterior ao evento.";
    }

    if (final && evento && final <= evento) {
      return "A data final precisa ser posterior ao evento.";
    }

    return null;
  })();

  function pad2(n: number) {
    return String(n).padStart(2, "0");
  }

  function toLocalInput(dt: Date) {
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}T${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  }

  const minDateTime = toLocalInput(new Date());
  const maxDateTime = "2050-12-31T23:59";

  function set<K extends keyof EventoForm>(k: K, v: EventoForm[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function submit() {
    if (salvando) return;

    setErro("");

    const solicitandoLive =
      form.tipo === "AULA_AO_VIVO" ||
      String(form.tipo) === "LIVE";

    const autorizado =
      podeCriarEvento &&
      (
        !solicitandoLive ||
        podeCriarLive
      );

    if (!autorizado) {
      setErro(
        "Seu perfil ativo não possui permissão para criar este evento."
      );

      return;
    }

    if (!form.titulo.trim()) {
      setErro("Informe o título do evento.");
      return;
    }

    if (!form.dataEvento) {
      setErro("Informe a data do evento.");
      return;
    }

    const agora = new Date();
    const dataEvento = new Date(form.dataEvento);

    if (
      !Number.isFinite(dataEvento.getTime()) ||
      dataEvento.getTime() <= agora.getTime()
    ) {
      setErro(
        "A data do evento deve ser posterior ao momento atual."
      );
      return;
    }

    const inicioInscricao = form.inscricaoInicio
      ? new Date(form.inscricaoInicio)
      : null;

    const fimInscricao = form.inscricaoFim
      ? new Date(form.inscricaoFim)
      : null;

    if (
      Boolean(inicioInscricao) !== Boolean(fimInscricao)
    ) {
      setErro(
        "Preencha as duas datas de inscrição ou deixe ambas vazias."
      );
      setMostrarInformacoesAdicionais(true);
      return;
    }

    if (
      inicioInscricao &&
      (
        !Number.isFinite(inicioInscricao.getTime()) ||
        inicioInscricao.getTime() < agora.getTime()
      )
    ) {
      setErro(
        "O início das inscrições não pode estar no passado."
      );
      return;
    }

    if (
      fimInscricao &&
      (
        !Number.isFinite(fimInscricao.getTime()) ||
        fimInscricao.getTime() < agora.getTime()
      )
    ) {
      setErro(
        "O fim das inscrições não pode estar no passado."
      );
      return;
    }

    if (
      inicioInscricao &&
      fimInscricao &&
      fimInscricao.getTime() <= inicioInscricao.getTime()
    ) {
      setErro(
        "O fim das inscrições deve ser posterior ao início."
      );
      return;
    }

    if (
      inicioInscricao &&
      inicioInscricao.getTime() >= dataEvento.getTime()
    ) {
      setErro(
        "O início das inscrições deve ser anterior ao evento."
      );
      return;
    }

    if (
      fimInscricao &&
      fimInscricao.getTime() >= dataEvento.getTime()
    ) {
      setErro(
        "O fim das inscrições não pode ultrapassar a data do evento."
      );
      return;
    }

    if (form.dataFim === "INVALID_DATE") {
      setErro("Preencha uma data final válida.");
      setMostrarInformacoesAdicionais(true);
      return;
    }

    const dataFinal = form.dataFim
      ? new Date(form.dataFim)
      : null;

    if (
      dataFinal &&
      (
        !Number.isFinite(dataFinal.getTime()) ||
        dataFinal.getTime() <= dataEvento.getTime()
      )
    ) {
      setErro("A data final precisa ser posterior à data do evento.");
      setMostrarInformacoesAdicionais(true);
      return;
    }

    if (
      form.valorInscricao.trim() !== "" &&
      (
        !Number.isFinite(Number(form.valorInscricao)) ||
        Number(form.valorInscricao) < 0
      )
    ) {
      setErro(
        "O valor da inscrição deve ser zero ou maior."
      );
      return;
    }

    if (
      form.vagas.trim() !== "" &&
      (
        !Number.isSafeInteger(Number(form.vagas)) ||
        Number(form.vagas) <= 0 ||
        Number(form.vagas) > 1000
      )
    ) {
      setErro(
        "Informe uma quantidade inteira entre 1 e 1000 vagas."
      );
      return;
    }

    const live =
      form.tipo === "AULA_AO_VIVO" ||
      String(form.tipo) === "LIVE";

    if (live && form.status !== "ABERTO") {
      setErro("Uma nova live precisa iniciar com status Aberto.");
      return;
    }

    const preco = form.valorInscricao.trim()
      ? Number(form.valorInscricao)
      : 0;

    const link = form.linkInscricao.trim();

    if (live && link) {
      try {
        const url = new URL(link);

        if (url.protocol !== "https:" || !url.hostname) {
          throw new Error("LINK_INVALIDO");
        }
      } catch {
        setErro("Informe um link de inscrição HTTPS válido.");
        return;
      }
    }

    if (live && preco > 0 && link) {
      setErro(
        "Para uma live paga, use o checkout interno da FootEra. Retire o link externo."
      );
      return;
    }

    try {
      setSalvando(true);

      const body = {
        ...form,
        dataFim: dataFinal
          ? dataFinal.toISOString()
          : null,
        inscricaoInicio: form.inscricaoInicio ? form.inscricaoInicio : null,
        inscricaoFim: form.inscricaoFim ? form.inscricaoFim : null,
        vagas: form.vagas ? Number(form.vagas) : null,
        valorInscricao:
          form.valorInscricao.trim() === ""
            ? null
            : Number(form.valorInscricao),
        requisitos: form.requisitos
          ? form.requisitos
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      };

      const token =
        Storage?.token ||
        (typeof window !== "undefined" ? localStorage.getItem("token") : null);

      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      await axios.post(`${API.BASE_URL}/api/eventos/escolas/${escolaId}`, body, {
        headers,
      });

      if (
        form.tipo === "AULA_AO_VIVO" ||
        String(form.tipo) === "LIVE"
      ) {
        toast.success(
          "Aula ao vivo criada com sucesso!"
        );

        setLocation("/eventos/minhas-lives");
        return;
      }

      toast.success("Evento criado com sucesso!");
      setLocation("/eventos/minhas-lives");
    } catch (e: any) {
      const resposta = e?.response?.data;

      const msg =
        resposta?.code === "CREATOR_ATIVO_REQUIRED"
          ? "Ative o Creator da sua escolinha para criar eventos e lives pagos. Você pode continuar criando eventos gratuitos normalmente."
          : resposta?.message ||
            resposta?.error ||
            "Erro ao criar evento.";

      setErro(msg);
      toast.error(msg);

    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="min-h-screen bg-cream text-green-900">
      <div className="bg-green-900 p-4 text-white text-center text-xl font-bold">
        Novo Evento
      </div>

      <div className="p-4 max-w-xl mx-auto">
        <div className="grid gap-3 bg-white rounded-lg border p-4">
          <div>
            <label className="block text-sm">Título*</label>
            <input
              className="w-full border rounded px-3 py-2"
              value={form.titulo}
              onChange={(e) => set("titulo", e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm">Tipo</label>
              <select
                className="w-full border rounded px-3 py-2"
                value={form.tipo}
                onChange={(e) => set("tipo", e.target.value as EventoTipo)}
              >
                {EVENTO_TIPOS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              {(form.tipo === "AULA_AO_VIVO" || String(form.tipo) === "LIVE") && (
                <p className="mt-2 text-xs text-green-800" role="status">
                  Uma transmissão real será criada com chat e gravação.
                  Ao salvar, você irá para o estúdio de transmissão.
                  Se informar um preço, a aula poderá ser adquirida
                  pela página de pagamentos da FootEra.
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm">Status</label>
              <select
                className="w-full border rounded px-3 py-2"
                value={form.status}
                onChange={(e) =>
                  set("status", e.target.value as EventoForm["status"])
                }
              >
                <option value="ABERTO">Aberto</option>
                <option value="ENCERRADO">Encerrado</option>
                <option value="CANCELADO">Cancelado</option>
              </select>
            </div>
          </div>

          <div>
            <DataHoraQuatroDigitos label="Data do evento" value={form.dataEvento} min={minDateTime} max={maxDateTime} required onChange={v => set("dataEvento", v)} />
          </div>

          <button
            type="button"
            onClick={() =>
              setMostrarInformacoesAdicionais((valor) => !valor)
            }
            aria-expanded={mostrarInformacoesAdicionais}
            className="w-full flex items-center justify-between rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-left font-semibold text-green-900"
          >
            <span>
              Informações adicionais (opcionais)
            </span>

            <span>
              {mostrarInformacoesAdicionais ? "−" : "+"}
            </span>
          </button>

          {mostrarInformacoesAdicionais && (
            <div className="space-y-4 rounded-lg border border-green-100 bg-green-50/30 p-3">
             {(
                form.tipo === "AULA_AO_VIVO" ||
                String(form.tipo) === "LIVE"
              ) && (
                <DataHoraQuatroDigitos
                  label="Data final da live (opcional)"
                  value={form.dataFim}
                  min={minDateTime}
                  max={maxDateTime}
                  onChange={(valor) => set("dataFim", valor)}
                />
              )}
             <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <DataHoraQuatroDigitos label="Início das inscrições (opcional)" value={form.inscricaoInicio} min={minDateTime} max={maxDateTime} onChange={v => set("inscricaoInicio", v)} />
              </div>

              <div>
                <DataHoraQuatroDigitos label="Fim das inscrições (opcional)" value={form.inscricaoFim} min={minDateTime} max={maxDateTime} onChange={v => set("inscricaoFim", v)} />
              </div>
              <p className="text-xs text-slate-500 sm:col-span-2">
                Se quiser definir um período de inscrições,
                informe as duas datas.
              </p>
              </div>

              {avisoOrdemDatas && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                >
                  {avisoOrdemDatas}
                </p>
              )}
              <div>
                <label className="block text-sm">Descrição (opcional)</label>
                <textarea className="w-full border rounded px-3 py-2" rows={4} value={form.descricao} onChange={(e)=>set("descricao", e.target.value)} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm">Cidade (opcional)</label>
                  <input className="w-full border rounded px-3 py-2" value={form.cidade} onChange={(e)=>set("cidade", e.target.value)} />
                </div>
                <div>
                  <label className="block text-sm">Estado (opcional)</label>
                  <input className="w-full border rounded px-3 py-2" value={form.estado} onChange={(e)=>set("estado", e.target.value)} />
                </div>
              </div>

              <div>
                <label className="block text-sm">Endereço/Local (opcional)</label>
                <input className="w-full border rounded px-3 py-2" value={form.endereco} onChange={(e)=>set("endereco", e.target.value)} />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-sm">Vagas (opcional)</label>
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    step="1"
                    className="w-full border rounded px-3 py-2"
                    value={form.vagas}
                    onChange={e =>
                      set("vagas", e.target.value)
                    }
                  />
                </div>
                <div>
                  <label className="block text-sm">Valor inscrição (R$) (opcional)</label>
                  <input type="number" min="0" step="0.01" className="w-full border rounded px-3 py-2" value={form.valorInscricao} onChange={(e)=>set("valorInscricao", e.target.value)} />
                </div>
                <div>
                  <label className="block text-sm">Link de inscrição (opcional)</label>
                  <input className="w-full border rounded px-3 py-2" value={form.linkInscricao} onChange={(e)=>set("linkInscricao", e.target.value)} />
                </div>
              </div>

              <div>
                <label className="block text-sm">Requisitos (separe por vírgulas) (opcional)</label>
                <input className="w-full border rounded px-3 py-2" value={form.requisitos} onChange={(e)=>set("requisitos", e.target.value)} />
              </div>

              {(
                form.tipo === "AULA_AO_VIVO" ||
                String(form.tipo) === "LIVE"
              ) && (
                <div className="space-y-3">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.chatAtivo}
                      onChange={(e) =>
                        set("chatAtivo", e.target.checked)
                      }
                    />
                    Permitir chat
                  </label>

                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.gravacaoAtiva}
                      onChange={(e) =>
                        set("gravacaoAtiva", e.target.checked)
                      }
                    />
                    Gravar transmissão para replay
                  </label>
                </div>
              )}
            </div>
          )}

          {erroCreator &&
            Number(form.valorInscricao || 0) > 0 && (
              <AvisoCreatorMonetizacao organizacao />
          )}

          {erro && !erroCreator && (
            <p
              role="alert"
              className="text-sm text-red-600"
            >
              {erro}
            </p>
          )}

          <div className="flex gap-2 justify-end">
            <button
              onClick={() => history.back()}
              className="px-4 py-2 rounded border"
            >
              Cancelar
            </button>
            <button
              onClick={submit}
              disabled={
                salvando ||
                !podeCriarEvento ||
                (
                  (
                    form.tipo === "AULA_AO_VIVO" ||
                    String(form.tipo) === "LIVE"
                  ) &&
                  !podeCriarLive
                )
              }
              className="px-4 py-2 rounded bg-green-700 text-white"
            >
              {salvando ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}