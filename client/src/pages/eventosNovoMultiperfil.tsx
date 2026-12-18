import { toast } from "@/lib/toast";
import { useContext, useEffect, useState } from "react";
import axios from "axios";
import { useLocation } from "wouter";
import { API } from "../config.js";
import Storage from "../utils/storage.js";
import { UserContext } from "../context/UserContext.js";
import DataHoraQuatroDigitos from "../components/DataHoraQuatroDigitos.js";
import { EVENTO_TIPOS, type EventoTipo } from "../utils/eventos.js";
import AvisoCreatorMonetizacao from "../components/creator/AvisoCreatorMonetizacao.js";

const TIPOS_VALIDOS = new Set(["PENEIRA", "EVENTO", "TORNEIO", "COPA", "LIGA", "AMISTOSO", "TREINO_ABERTO", "CAMP", "CLINICA", "SHOWCASE", "WORKSHOP", "PALESTRA", "AULA_AO_VIVO", "LIVE"]);
const TIPOS = EVENTO_TIPOS.filter(t => TIPOS_VALIDOS.has(t.value));
const TIPOS_OPCOES = TIPOS.some(t => t.value === "LIVE") ? TIPOS : [...TIPOS, { value: "LIVE" as EventoTipo, label: "Live" }];

type ConvidadoForm = {
  usuarioId: string | null;
  nome: string;
  descricao: string;
};

type Campos = {
  titulo: string; tipo: string; status: "ABERTO" | "ENCERRADO" | "CANCELADO";
  dataEvento: string; dataFim: string; inscricaoInicio: string; inscricaoFim: string;
  descricao: string; cidade: string; estado: string; pais: string;
  endereco: string; local: string; vagas: string; valorInscricao: string;
  linkInscricao: string; requisitos: string; chatAtivo: boolean; gravacaoAtiva: boolean;
  convidados: ConvidadoForm[];
};

const inicial: Campos = {
  titulo: "", tipo: "PENEIRA", status: "ABERTO", dataEvento: "", dataFim: "",
  inscricaoInicio: "", inscricaoFim: "", descricao: "", cidade: "", estado: "", pais: "Brasil",
  endereco: "", local: "", vagas: "", valorInscricao: "", linkInscricao: "", requisitos: "",
  chatAtivo: true, gravacaoAtiva: true, convidados: [],
};
const formatLocal = (d: Date) => {
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function validarOrdemDatas(
  form: {
    dataEvento: string;
    dataFim: string;
    inscricaoInicio: string;
    inscricaoFim: string;
  },
  opcoes: {
    editando?: boolean;
    inscricaoInicioOriginal?: string;
    inscricaoFimOriginal?: string;
  } = {}
): string | null {
  const agora = new Date();

  const datas = [
    form.dataEvento,
    form.dataFim,
    form.inscricaoInicio,
    form.inscricaoFim,
  ];

  if (datas.some(data => data === "INVALID_DATE")) {
    return "Corrija ou complete as datas inválidas.";
  }

  if (!form.dataEvento) {
    return "Informe a data e o horário do evento.";
  }

  const inicioEvento = new Date(form.dataEvento);

  if (
    !Number.isFinite(inicioEvento.getTime()) ||
    inicioEvento <= agora
  ) {
    return "A data do evento precisa estar no futuro.";
  }

  const temInicio = Boolean(form.inscricaoInicio);
  const temFim = Boolean(form.inscricaoFim);

  if (temInicio !== temFim) {
    return "Informe o início e o fim das inscrições, ou deixe os dois vazios.";
  }

  if (temInicio && temFim) {
    const inicioInscricao = new Date(form.inscricaoInicio);
    const fimInscricao = new Date(form.inscricaoFim);

    if (
      !Number.isFinite(inicioInscricao.getTime()) ||
      !Number.isFinite(fimInscricao.getTime())
    ) {
      return "As datas das inscrições são inválidas.";
    }

    const preservarInicio =
      opcoes.editando === true &&
      form.inscricaoInicio ===
        opcoes.inscricaoInicioOriginal;

    const preservarFim =
      opcoes.editando === true &&
      form.inscricaoFim ===
        opcoes.inscricaoFimOriginal;

    if (inicioInscricao <= agora && !preservarInicio) {
      return "O início das inscrições precisa estar no futuro.";
    }

    if (fimInscricao <= agora && !preservarFim) {
      return "O fim das inscrições precisa estar no futuro.";
    }

    if (inicioInscricao >= fimInscricao) {
      return "O início das inscrições deve ser anterior ao fim das inscrições.";
    }

    if (fimInscricao >= inicioEvento) {
      return "O fim das inscrições deve ser anterior à data do evento.";
    }
  }

  if (form.dataFim) {
    const dataFinal = new Date(form.dataFim);

    if (
      !Number.isFinite(dataFinal.getTime()) ||
      dataFinal <= inicioEvento
    ) {
      return "A data final deve ser posterior à data do evento.";
    }
  }

  return null;
}

function validarDataHoraCampo(
  valor: string,
  nome: string,
  permitirPassado = false
): string | null {
  if (!valor) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(valor))
    return `${nome}: informe um ano com exatamente quatro dígitos.`;
  const ano = Number(valor.slice(0, 4));
  if (ano < 2026 || ano > 2050) return `${nome}: o ano deve estar entre 2026 e 2050.`;
  const data = new Date(valor);
  if (!Number.isFinite(data.getTime())) return `${nome}: data inválida.`;
  if (!permitirPassado && data.getTime() <= Date.now()) return `${nome}: não pode estar no passado.`;
  return null;
}

const inputClass = "block w-full min-w-0 max-w-full rounded border border-slate-300 bg-white px-3 py-2 text-green-950 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500";

export default function EventosNovoMultiperfil() {
  const ctx = useContext(UserContext);
  const [, navegar] = useLocation();
  const params = new URLSearchParams(
    window.location.search
  );

  const eventoIdEdicao =
    params.get("editar") || "";

  const aulaIdEdicao =
    params.get("aulaId") || "";

  const editandoLiveAvulsa =
    Boolean(aulaIdEdicao) &&
    !eventoIdEdicao;

  const editando = Boolean(
    eventoIdEdicao || aulaIdEdicao
  );

  const [carregandoEdicao, setCarregandoEdicao] = useState(false);
  const [edicaoCarregada, setEdicaoCarregada] = useState(false);
  const [inscricaoInicioOriginal, setInscricaoInicioOriginal] =
    useState("");
  const [inscricaoFimOriginal, setInscricaoFimOriginal] =
    useState("");
  const [form, setForm] = useState<Campos>(inicial);
  const [adicionais, setAdicionais] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [erroCreator, setErroCreator] = useState(false);
  const [buscaConvidado, setBuscaConvidado] =
    useState("");

  const [resultadosConvidado, setResultadosConvidado] =
    useState<Array<{
      id: string;
      nome?: string;
      nomeDeUsuario?: string;
    }>>([]);

  const [buscandoConvidado, setBuscandoConvidado] =
    useState(false);

  useEffect(() => {
    if (
      !editando ||
      !ctx ||
      ctx.contextsLoading
    ) {
      return;
    }

    let cancelado = false;

    async function carregar() {
      const token =
        Storage.token ||
        localStorage.getItem("token") ||
        sessionStorage.getItem("token") ||
        "";

      try {
        setCarregandoEdicao(true);
        setErro("");
        setEdicaoCarregada(false);

        const endpoint = editandoLiveAvulsa
          ? `${API.BASE_URL}/api/aulas-ao-vivo/${encodeURIComponent(aulaIdEdicao)}`
          : `${API.BASE_URL}/api/eventos/contexto/${encodeURIComponent(eventoIdEdicao)}`;

        const resposta = await axios.get(
          endpoint,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        if (cancelado) return;

        let data = resposta.data;

        if (editandoLiveAvulsa) {
          const aula = resposta.data?.item;

          if (
            !aula ||
            resposta.data?.isOwner !== true
          ) {
            throw new Error(
              "Esta live não pertence ao contexto ativo."
            );
          }

          if (
            aula.arquivadoEm ||
            aula.status !== "AGENDADA" ||
            aula.iniciouEm
          ) {
            throw new Error(
              "Somente lives agendadas podem ser editadas."
            );
          }

          if (
            aula.metodologiaId ||
            aula.metodologiaAvulsaId ||
            aula.estruturaId ||
            aula.estruturaAvulsaId ||
            aula.itemId ||
            aula.itemAvulsaId
          ) {
            throw new Error(
              "Edite esta live pelo editor da metodologia."
            );
          }

          if (aula.eventoId) {
            navegar(
              `/eventos/novo?editar=${encodeURIComponent(
                aula.eventoId
              )}`
            );

            return;
          }

          data = {
            ...aula,

            tipo: "AULA_AO_VIVO",
            status: "ABERTO",

            dataEvento: aula.dataInicio,

            valorInscricao:
              aula.precoAcesso ?? 0,

            convidados:
              Array.isArray(aula.convidados) &&
              aula.convidados.length > 0

                ? aula.convidados.map(
                    (c: any) => ({
                      usuarioId: c.usuarioId ?? null,
                      nome: c.nome ?? c.usuario?.nome ?? "",
                      descricao: c.descricao ?? "",
                    })
                  )

                : aula.convidadoUsuarioId ||
                  aula.convidadoNome

                  ? [{
                      usuarioId:
                        aula.convidadoUsuarioId ?? null,

                      nome:
                        aula.convidadoNome ??
                        aula.convidadoUsuario?.nome ??
                        "",

                      descricao:
                        aula.convidadoDescricao ?? "",
                    }]

                  : [],
          };
        }

        const dataLocal = (valor: string | null) =>
          valor ? formatLocal(new Date(valor)) : "";

        setInscricaoInicioOriginal(
          data.inscricaoInicio
            ? formatLocal(new Date(data.inscricaoInicio))
            : ""
        );

        setInscricaoFimOriginal(
          data.inscricaoFim
            ? formatLocal(new Date(data.inscricaoFim))
            : ""
        );

        setForm({
          titulo: data.titulo ?? "",
          tipo: data.tipo ?? "EVENTO",
          status: data.status ?? "ABERTO",
          descricao: data.descricao ?? "",
          dataEvento: dataLocal(data.dataEvento),
          dataFim: dataLocal(data.dataFim),
          inscricaoInicio: dataLocal(data.inscricaoInicio),
          inscricaoFim: dataLocal(data.inscricaoFim),
          cidade: data.cidade ?? "",
          estado: data.estado ?? "",
          pais: data.pais ?? "Brasil",
          endereco: data.endereco ?? "",
          local: data.local ?? "",
          vagas:
            data.vagas == null ? "" : String(data.vagas),
          valorInscricao:
            data.valorInscricao == null
              ? "0.00"
              : String(data.valorInscricao),
          linkInscricao: data.linkInscricao ?? "",
          requisitos: Array.isArray(data.requisitos)
            ? data.requisitos.join(", ")
            : "",
          chatAtivo: data.chatAtivo ?? true,
          gravacaoAtiva: data.gravacaoAtiva ?? true,
          convidados: Array.isArray(data.convidados)
            ? data.convidados.map(
                (c: ConvidadoForm) => ({
                  usuarioId: c.usuarioId ?? null,
                  nome: c.nome ?? "",
                  descricao: c.descricao ?? "",
                })
              )
            : [],
        });

        setEdicaoCarregada(true);
        setAdicionais(true);
      } catch (error: any) {
        if (!cancelado) {
          setEdicaoCarregada(false);
          setErro(
            error?.response?.data?.message ||
            error?.message ||
            "Não foi possível carregar o conteúdo para edição."
          );
        }
      } finally {
        if (!cancelado) {
          setCarregandoEdicao(false);
        }
      }
    }

    void carregar();

    return () => {
      cancelado = true;
    };
  }, [
    eventoIdEdicao,
    aulaIdEdicao,
    editando,
    editandoLiveAvulsa,
    ctx?.contextsLoading,
    ctx?.activeContext?.key,
    navegar,
  ]);

  const avisoOrdemDatas = form.dataEvento
    ? validarOrdemDatas(form, {
        editando,
        inscricaoInicioOriginal,
        inscricaoFimOriginal,
      })
    : null;
  const live = ["LIVE", "AULA_AO_VIVO"].includes(form.tipo);
  const autorizado = editandoLiveAvulsa
    ? Boolean(
        ctx?.can("CRIAR_AULA_AO_VIVO")
      )

    : Boolean(
        ctx?.can("CRIAR_EVENTO") &&
        (
          !live ||
          ctx?.can("CRIAR_AULA_AO_VIVO")
        )
      );

  const carregando = !ctx || ctx.contextsLoading;
  const papel = ctx?.activeContext?.tipoUsuario || ctx?.activeContext?.organizationType || ctx?.activeTipoUsuario || "perfil ativo";
  const alterar = <K extends keyof Campos>(k: K, v: Campos[K]) => setForm(f => ({ ...f, [k]: v }));
  const dataHora = (
    nome: string,
    chave:
      | "dataEvento"
      | "dataFim"
      | "inscricaoInicio"
      | "inscricaoFim",
    obrigatorio = false
  ) => {
    const preservarDataOriginal =
      editando &&
      (
        (
          chave === "inscricaoInicio" &&
          Boolean(inscricaoInicioOriginal) &&
          form[chave] === inscricaoInicioOriginal
        ) ||
        (
          chave === "inscricaoFim" &&
          Boolean(inscricaoFimOriginal) &&
          form[chave] === inscricaoFimOriginal
        )
      );

    return (
      <DataHoraQuatroDigitos
        label={nome}
        value={form[chave]}
        required={obrigatorio}
        min={
          preservarDataOriginal
            ? form[chave]
            : formatLocal(new Date())
        }
        max="2050-12-31T23:59"
        onChange={valor => alterar(chave, valor)}
      />
    );
  };
  const campo = (nome: string, chave: keyof Campos, inputType = "text") => (
    <label className="grid min-w-0 gap-1 text-sm">{nome}
      <input
        className={inputClass}
        type={inputType}
        value={String(form[chave])}
        disabled={
          editando &&
          (
            chave === "valorInscricao" ||
            (
              live &&
              (
                chave === "local" ||
                chave === "endereco" ||
                chave === "cidade" ||
                chave === "estado" ||
                chave === "pais" ||
                chave === "requisitos"
              )
            )
          )
        }
        min={
          chave === "vagas"
            ? 1
            : chave === "valorInscricao"
              ? 0
              : inputType === "datetime-local"
                ? formatLocal(new Date())
                : undefined
        }
        max={
          chave === "vagas"
            ? 1000
            : inputType === "datetime-local"
              ? "2050-12-31T23:59"
              : undefined
        }
        step={
          chave === "vagas"
            ? "1"
            : chave === "valorInscricao"
              ? "0.01"
              : undefined
        }
        onChange={(e) =>
          alterar(chave, e.target.value as never)
        }
      />
    </label>
  );

  const campoValor = () => {
    if (!editando) {
      return campo(
        "Valor (R$)",
        "valorInscricao",
        "number"
      );
    }

    const valor =
      Number(form.valorInscricao || 0);

    const valorLabel =
      Number.isFinite(valor) && valor >= 0
        ? valor === 0
          ? "Gratuito — R$ 0,00"
          : valor.toLocaleString("pt-BR", {
              style: "currency",
              currency: "BRL",
            })
        : "Valor indisponível";

    return (
      <label className="grid min-w-0 gap-1 text-sm">
        Valor da inscrição

        <input
          type="text"
          className={inputClass}
          value={valorLabel}
          disabled
          readOnly
        />

        <span className="text-xs text-gray-500">
          O valor definido na criação não pode ser alterado.
        </span>
      </label>
    );
  };

  useEffect(() => {
    const busca = buscaConvidado.trim();

    if (busca.length < 2) {
      setResultadosConvidado([]);
      setBuscandoConvidado(false);
      return;
    }

    setResultadosConvidado([]);
    let ativo = true;
    const controller = new AbortController();

    const timeout = setTimeout(async () => {
      try {
        setBuscandoConvidado(true);

        const token =
          Storage.token ||
          localStorage.getItem("token") ||
          sessionStorage.getItem("token") ||
          "";

        const { data } = await axios.get(
          `${API.BASE_URL}/api/usuarios/buscar`,
            {
              params: {
                q: busca,
                finalidade: "convidados",
              },
            headers: {
              Authorization: `Bearer ${token}`,
            },
            signal: controller.signal,
          }
        );

        const usuarios = Array.isArray(data)
          ? data
          : data.items ?? data.usuarios ?? [];

        if (ativo) {
          setResultadosConvidado(
            Array.isArray(usuarios) ? usuarios : []
          );
        }
      } catch {
        if (ativo) {
          setResultadosConvidado([]);
        }
      } finally {
        if (ativo) {
          setBuscandoConvidado(false);
        }
      }
    }, 300);

    return () => {
      ativo = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [
    buscaConvidado,
    ctx?.activeContext?.key,
  ]);

  function adicionarConvidadoExterno() {
    setForm(atual => ({
      ...atual,
      convidados: [
        ...atual.convidados,
        {
          usuarioId: null,
          nome: "",
          descricao: "",
        },
      ],
    }));
  }

  function selecionarConvidado(usuario: {
    id: string;
    nome?: string;
    nomeDeUsuario?: string;
  }) {
    if (
      form.convidados.some(
        c => c.usuarioId === usuario.id
      )
    ) {
      toast.error("Este usuário já foi convidado.");
      return;
    }

    setForm(atual => ({
      ...atual,
      convidados: [
        ...atual.convidados,
        {
          usuarioId: usuario.id,
          nome:
            usuario.nome ||
            usuario.nomeDeUsuario ||
            "",
          descricao: "",
        },
      ],
    }));

    setBuscaConvidado("");
    setResultadosConvidado([]);
  }

  function atualizarConvidado(
    index: number,
    dados: Partial<ConvidadoForm>
  ) {
    setForm(atual => ({
      ...atual,
      convidados: atual.convidados.map(
        (c, i) =>
          i === index
            ? { ...c, ...dados }
            : c
      ),
    }));
  }

  function removerConvidado(index: number) {
    setForm(atual => ({
      ...atual,
      convidados: atual.convidados.filter(
        (_, i) => i !== index
      ),
    }));
  }

  async function salvar() {
    if (salvando) return;
    if (editando && (!edicaoCarregada || carregandoEdicao)) {
      setErro("Carregue os dados do evento antes de salvar.");
      return;
    }

    setErro("");
    setErroCreator(false);
    if (!autorizado) return setErro("Perfil ativo sem permissão para criar este tipo de evento.");

    const token = Storage.token || localStorage.getItem("token") || sessionStorage.getItem("token");
    if (!token) return setErro("Entre na conta novamente.");
    if (!form.titulo.trim()) return setErro("Informe o título.");

    for (const [nome, valor] of [
      ["Data do evento", form.dataEvento], ["Data final", form.dataFim],
      ["Início das inscrições", form.inscricaoInicio], ["Fim das inscrições", form.inscricaoFim],
    ] as const) {
      const preservarInscricaoExistente =
        editando &&
        (
          (nome === "Início das inscrições" &&
            valor === inscricaoInicioOriginal) ||
          (nome === "Fim das inscrições" &&
            valor === inscricaoFimOriginal)
        );

      const erroData = validarDataHoraCampo(
        valor,
        nome,
        preservarInscricaoExistente
      );
      if (erroData) return setErro(erroData);
    }

    const erroDatas = validarOrdemDatas(form, {
      editando,
      inscricaoInicioOriginal,
      inscricaoFimOriginal,
    });

    if (erroDatas) {
      setErro(erroDatas);
      toast.error(erroDatas);
      return;
    }

    const inicio = new Date(form.dataEvento);

    const fim = form.dataFim
      ? new Date(form.dataFim)
      : null;

    const insI = form.inscricaoInicio
      ? new Date(form.inscricaoInicio)
      : null;

    const insF = form.inscricaoFim
      ? new Date(form.inscricaoFim)
      : null;

    if (
      form.vagas &&
      (
        !Number.isSafeInteger(+form.vagas) ||
        +form.vagas <= 0 ||
        +form.vagas > 1000
      )
    ) {
      return setErro(
        "Informe uma quantidade inteira entre 1 e 1000 vagas."
      );
    }
    if (form.valorInscricao && (!Number.isFinite(+form.valorInscricao) || +form.valorInscricao < 0)) return setErro("Valor inválido.");
    if (live && form.status !== "ABERTO") {
      return setErro(
        "Uma live nova precisa começar com status Aberto."
      );
    }

    if (form.linkInscricao.trim()) {
      try {
        const url = new URL(form.linkInscricao.trim());

        if (url.protocol !== "https:") {
          throw new Error("PROTOCOLO_INVALIDO");
        }
      } catch {
        return setErro("Use um link de inscrição HTTPS válido.");
      }
    }

    if (
      live &&
      Number(form.valorInscricao) > 0 &&
      form.linkInscricao.trim()
    ) {
      return setErro(
        "Para uma live paga na FootEra, utilize o checkout interno. Retire o link externo."
      );
    }

    if (
      live &&
      (
        form.convidados.length > 20 ||
        form.convidados.some(
          c => !c.usuarioId && !c.nome.trim()
        )
      )
    ) {
      return setErro(
        "Preencha os nomes dos convidados e respeite o limite de 20 pessoas."
      );
    }

    const payload = {
      ...form, tipo: live ? "AULA_AO_VIVO" : form.tipo,
      dataEvento: inicio.toISOString(), dataFim: fim?.toISOString() ?? null,
      inscricaoInicio: insI?.toISOString() ?? null, inscricaoFim: insF?.toISOString() ?? null,
      vagas: form.vagas ? +form.vagas : null,
      valorInscricao: form.valorInscricao ? +form.valorInscricao : null,
      requisitos: form.requisitos.split(",").map(s => s.trim()).filter(Boolean),
      convidados: live
        ? form.convidados.map(c => ({
            usuarioId: c.usuarioId,
            nome: c.nome.trim(),
            descricao: c.descricao.trim(),
          }))
        : undefined,
    };
    try {
      setSalvando(true);

      if (editandoLiveAvulsa) {
        const dadosLive = {
          vagas: form.vagas
            ? Number(form.vagas)
            : null,

          linkInscricao:
            form.linkInscricao.trim() || null,

          titulo: form.titulo.trim(),

          descricao:
            form.descricao.trim() || null,

          dataInicio:
            inicio.toISOString(),

          dataFim:
            fim?.toISOString() ?? null,

          inscricaoInicio:
            form.inscricaoInicio ===
            inscricaoInicioOriginal

              ? undefined

              : insI?.toISOString() ?? null,

          inscricaoFim:
            form.inscricaoFim ===
            inscricaoFimOriginal

              ? undefined

              : insF?.toISOString() ?? null,

          convidados: form.convidados.map(
            c => ({
              usuarioId: c.usuarioId,

              nome:
                c.nome.trim() || null,

              descricao:
                c.descricao.trim() || null,
            })
          ),
        };

        await axios.put(
          `${API.BASE_URL}/api/aulas-ao-vivo/${encodeURIComponent(aulaIdEdicao)}`,
          dadosLive,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        toast.success(
          "Live atualizada com sucesso!"
        );

        navegar("/eventos/minhas-lives");

        return;
      }

      if (editando) {
        const {
          tipo: _tipo,
          status: _status,
          valorInscricao: _preco,
          chatAtivo: _chat,
          gravacaoAtiva: _gravacao,
          ...dadosEditaveis
        } = payload;

        const camposEditaveis = {
          ...dadosEditaveis,

          ...(live
            ? {
                local: undefined,
                endereco: undefined,
                cidade: undefined,
                estado: undefined,
                pais: undefined,
                requisitos: undefined,
              }
            : {}),
        };

        const dadosAtualizacao = {
          ...camposEditaveis,
          inscricaoInicio:
            form.inscricaoInicio === inscricaoInicioOriginal
              ? undefined
              : dadosEditaveis.inscricaoInicio,

          inscricaoFim:
            form.inscricaoFim === inscricaoFimOriginal
              ? undefined
              : dadosEditaveis.inscricaoFim,
        };

        await axios.put(
          `${API.BASE_URL}/api/eventos/contexto/${eventoIdEdicao}`,
          dadosAtualizacao,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        toast.success("Evento atualizado com sucesso!");
        navegar("/eventos/minhas-lives");
        return;
      }

      await axios.post(
        `${API.BASE_URL}/api/eventos/contexto`,
        payload,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      toast.success(
        live ? "Live criada com sucesso!" : "Evento criado com sucesso!"
      );

      navegar("/eventos/minhas-lives");
    } catch (e: any) {
      setErroCreator(
        e?.response?.data?.code ===
          "CREATOR_ATIVO_REQUIRED"
      );

      const mensagem =
        e?.response?.data?.message ||
        e?.response?.data?.error ||
        e?.message ||
        "Erro ao salvar.";

      setErro(mensagem);
      toast.error(mensagem);
    } finally {
      setSalvando(false);
    }
  }
  return (
   <div className="min-h-screen bg-cream text-green-900">
      <div className="bg-green-900 p-4 text-center text-xl font-bold text-white">
        {editando ? "Editar evento / live" : "Novo Evento"}
      </div>
      <div className="mx-auto max-w-xl p-4">
        <div className="grid gap-3 rounded-lg border bg-white p-4">
          <p className="text-sm text-green-800/75">Perfil ativo: {String(papel)}</p>
          {carregando ? <p>Verificando perfil ativo...</p> : <>
            {campo("Título*", "titulo")}
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm" >Tipo
                <select className={inputClass} value={form.tipo} disabled={editando} onChange={e => alterar("tipo", e.target.value)}>
                  {TIPOS_OPCOES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-sm" >Status
                <select className={inputClass} value={form.status} disabled={editando} onChange={e => alterar("status", e.target.value as Campos["status"])}>
                  <option value="ABERTO">Aberto</option><option value="ENCERRADO">Encerrado</option><option value="CANCELADO">Cancelado</option>
                </select>
              </label>
            </div>
            {dataHora("Data do evento", "dataEvento", true)}
            {live && <p className="rounded-lg border border-green-100 bg-green-50 p-3 text-xs">Aula ao vivo/Live cria transmissão IVS com chat e gravação. Aula ao vivo/Live com transmissão IVS, chat e gravação
              configuráveis. Se informar um preço, o acesso será
              adquirido pelo checkout da FootEra.</p>}
            {live && (
              <div className="grid gap-3 rounded-xl border border-green-200 bg-green-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-green-900">
                    Convidados da live
                  </span>

                  <button
                    type="button"
                    disabled={form.convidados.length >= 20}
                    onClick={adicionarConvidadoExterno}
                    className="rounded bg-green-700 px-3 py-2 text-sm text-white disabled:opacity-50"
                  >
                    + Convidado externo
                  </button>
                </div>

                <input
                  className={inputClass}
                  placeholder="Buscar pessoa da FootEra"
                  value={buscaConvidado}
                  onChange={e =>
                    setBuscaConvidado(e.target.value)
                  }
                />

                {buscandoConvidado && (
                  <p className="text-xs">
                    Buscando usuários...
                  </p>
                )}

                {resultadosConvidado.length > 0 && (
                  <div className="max-h-48 overflow-auto rounded border bg-white">
                    {resultadosConvidado.map(usuario => (
                      <button
                        key={usuario.id}
                        type="button"
                        disabled={form.convidados.length >= 20}
                        onClick={() =>
                          selecionarConvidado(usuario)
                        }
                        className="block w-full border-b p-2 text-left text-sm hover:bg-green-50 disabled:opacity-50"
                      >
                        {usuario.nome ||
                          usuario.nomeDeUsuario ||
                          "Usuário FootEra"}
                      </button>
                    ))}
                  </div>
                )}

                {form.convidados.map((convidado, index) => (
                  <div
                    key={index}
                    className="grid gap-2 rounded-lg border bg-white p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold">
                        Convidado {index + 1}
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          removerConvidado(index)
                        }
                        className="text-sm font-medium text-red-600"
                      >
                        Remover
                      </button>
                    </div>

                    {convidado.usuarioId && (
                      <span className="text-xs text-green-700">
                        Usuário da FootEra
                      </span>
                    )}

                    <input
                      className={inputClass}
                      placeholder="Nome do convidado"
                      value={convidado.nome}
                      readOnly={Boolean(convidado.usuarioId)}
                      onChange={e =>
                        atualizarConvidado(index, {
                          nome: e.target.value,
                        })
                      }
                    />

                    <textarea
                      className={inputClass}
                      placeholder="Descrição do convidado"
                      rows={2}
                      value={convidado.descricao}
                      onChange={e =>
                        atualizarConvidado(index, {
                          descricao: e.target.value,
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            )}
            <button type="button" className="rounded-lg border border-green-200 bg-green-50 p-3 text-left font-semibold" onClick={() => setAdicionais(!adicionais)}>
              Informações adicionais (opcionais) {adicionais ? "−" : "+"}
            </button>
            {adicionais &&
            <div className="grid gap-3 rounded-lg border border-green-100 bg-green-50/30 p-3">
              <p className="text-xs text-green-800">
                Ordem obrigatória: início das inscrições, fim das inscrições,
                data do evento e data final. Os horários precisam ser diferentes
                e crescentes.
              </p>
              {live && dataHora("Data final", "dataFim")}
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                {dataHora("Início das inscrições", "inscricaoInicio")}
                {dataHora("Fim das inscrições", "inscricaoFim")}
              </div>
              {avisoOrdemDatas && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                >
                  {avisoOrdemDatas}
                </p>
              )}
              <label className="grid gap-1 text-sm">Descrição
                <textarea className={inputClass} rows={4} value={form.descricao} onChange={e => alterar("descricao", e.target.value)} />
              </label>
              {!editandoLiveAvulsa && (
                <>
                  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                    {campo("Cidade", "cidade")}
                    {campo("Estado", "estado")}
                  </div>

                  {campo("Endereço", "endereco")}
                  {campo("Local", "local")}

                  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
                    {campoValor()}
                  </div>

                  {campo(
                    "Requisitos (separados por vírgula)",
                    "requisitos"
                  )}
                </>
              )}

              {editandoLiveAvulsa && campoValor()}
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
                {campo("Vagas", "vagas", "number")}
                {campo("Link inscrição", "linkInscricao", "url")}
              </div>
              {live && <>
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.chatAtivo}
                    disabled={editando}
                    onChange={e =>
                      alterar("chatAtivo", e.target.checked)
                    }
                  />
                  Permitir chat
                </label>

                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.gravacaoAtiva}
                    disabled={editando}
                    onChange={e =>
                      alterar("gravacaoAtiva", e.target.checked)
                    }
                  />
                  Gravar transmissão para replay
                </label>

                {editando && (
                  <p className="text-xs text-gray-500">
                    As configurações de chat e gravação são
                    definidas na criação da live.
                  </p>
                )}
              </>}
            </div>}
            {!autorizado && <p className="text-red-600">Perfil sem permissão de criação para o tipo selecionado.</p>}
            {!editando &&
              erroCreator &&
              Number(form.valorInscricao || 0) > 0 && (
                <AvisoCreatorMonetizacao
                  organizacao={
                    ctx?.activeContext?.kind ===
                    "ORGANIZATION"
                  }
                />
            )}

            {erro && (!erroCreator || editando) && (
              <p
                role="alert"
                className="text-sm text-red-600"
              >
                {erro}
              </p>
            )}
            <div className="flex justify-end gap-2">
              {editando && carregandoEdicao && (
                <p className="text-sm text-green-700">
                  Carregando dados para edição...
                </p>
              )}
              <button type="button" className="rounded border px-4 py-2" onClick={() => navegar("/perfil")}>Cancelar</button>
              <button type="button" disabled={
                !autorizado ||
                salvando ||
                carregandoEdicao ||
                (editando && !edicaoCarregada)
              }
                className="rounded bg-green-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
                onClick={() =>
                  void salvar()}>{
                    salvando
                    ? "Salvando..."
                    : editando
                      ? "Salvar alterações"
                      : "Salvar"}</button>
            </div>
          </>}
        </div>
      </div>
   </div>
  )
}