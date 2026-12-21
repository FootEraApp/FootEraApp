import {
  useContext,
  useEffect,
  useState,
} from "react";
import {
  UserContext,
} from "../context/UserContext.js";
import axios from "axios";
import {
  useLocation,
} from "wouter";
import {
  API,
} from "../config.js";
import {
  EventoTipo,
  labelEventoTipo,
} from "../utils/eventos.js";
import {
  useAuthGate,
} from "../context/AuthGateContext.js";
import {
  lerAcaoPendenteAuth,
  limparAcaoPendenteAuth,
} from "../utils/authSession.js";
import {
  toast,
} from "@/lib/toast";
import PublicShareModal from "../components/share/PublicShareModal.js";
import {
  tipoEventoPermiteConvocacao,
} from "../utils/eventosConvocacao.js";
import {
  PUBLIC_PATHS,
} from "../utils/publicRoutes.js";
import MinhaConvocacaoEvento from "../components/eventos/MinhaConvocacaoEvento.js";

type Evento = {
  id: string;
  titulo: string;
  tipo: EventoTipo;
  descricao?: string | null;
  dataEvento: string;
  inscricaoInicio?: string | null;
  inscricaoFim?: string | null;
  arquivadoEm?: string | null;
  cidade?: string | null;
  estado?: string | null;
  endereco?: string | null;
  vagas?: number | null;
  valorInscricao?: number | string | null;
  requisitos?: string[] | null;
  clubeId?: string | null;
  escolinhaId?: string | null;
  creatorUsuarioId?: string | null;

  totalInscritos?: number;
  vagasDisponiveis?: number | null;

  inscrito?: boolean;
  inscricaoStatus?: string | null;

  inscricoesAbertas?: boolean;
  podeGerenciar?: boolean;
  podeGerenciarLive?: boolean;

  organizador?: {
    tipo: string;
    id: string;
    nome: string;
    logo?: string | null;
    fotoAlternativa?: string | null;
    nomeDeUsuario?: string | null;
  } | null;

  status?:
    | "ABERTO"
    | "ENCERRADO"
    | "CANCELADO";

  linkInscricao?: string | null;
  aulaAoVivoId?: string | null;
  aulaAoVivo?: {
    dataFim?: string | null;
    status: "AGENDADA" | "AO_VIVO" | "FINALIZADA" | "CANCELADA";
    arquivadoEm?: string | null;
  } | null;
};

const AVATAR_FALLBACK =
  "/assets/usuarios/footera-logo-fundo-verde.png";

function resolverFotoOrganizador(
  valor?: string | null,
): string | null {
  const texto = valor?.trim();

  if (!texto) {
    return null;
  }

  if (
    texto === AVATAR_FALLBACK ||
    texto === AVATAR_FALLBACK.slice(1)
  ) {
    return AVATAR_FALLBACK;
  }

  try {
    const url = new URL(
      texto,
      `${API.BASE_URL.replace(/\/+$/, "")}/`,
    );

    if (
      !["http:", "https:"].includes(
        url.protocol
      ) ||
      url.username ||
      url.password
    ) {
      return null;
    }

    return url.href;

  } catch {
    return null;
  }
}

function FotoOrganizadorEvento({
  logo,
  fotoAlternativa,
  nome,
}: {
  logo?: string | null;
  fotoAlternativa?: string | null;
  nome: string;
}) {
  const candidatos = Array.from(
    new Set(
      [
        resolverFotoOrganizador(logo),

        resolverFotoOrganizador(
          fotoAlternativa
        ),
      ].filter(
        (valor): valor is string =>
          Boolean(valor) &&
          valor !== AVATAR_FALLBACK
      )
    )
  );

  candidatos.push(AVATAR_FALLBACK);

  const [indice, setIndice] =
    useState(0);

  const src =
    candidatos[indice];

  if (!src) {
    return (
      <div
        role="img"
        aria-label={`Foto de ${nome}`}
        className="h-12 w-12 shrink-0 rounded-full bg-green-900"
      />
    );
  }

  return (
    <img
      key={src}
      src={src}
      alt={`Foto de ${nome}`}
      className="h-12 w-12 shrink-0 rounded-full bg-green-900 object-cover"
      onError={() => {
        setIndice(atual =>
          atual === indice
            ? atual + 1
            : atual
        );
      }}
    />
  );
}

function lerToken() {
  if (
    typeof window === "undefined"
  ) {
    return "";
  }

  return (
    localStorage.getItem(
      "token"
    ) ||
    sessionStorage.getItem(
      "token"
    ) ||
    ""
  );
}

function obterLinkInscricaoSeguro(
  valor?: string | null,
): string | null {
  if (
    typeof valor !== "string" ||
    !valor.trim()
  ) {
    return null;
  }

  try {
    const url = new URL(
      valor.trim()
    );

    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password
    ) {
      return null;
    }

    return url.href;

  } catch {
    return null;
  }
}

export default function PaginaEventoDetalhe({
  eventoId,
}: {
  eventoId: string;
}) {
  const [, navigate] =
    useLocation();

  const {
    requireAuth,
    handleAuthError,
  } = useAuthGate();

  const token =
    lerToken();

  const contexto = useContext(UserContext);

  const chaveContexto =
    contexto?.activeContext?.key ?? "";

  const [ev, setEv] =
    useState<Evento | null>(
      null
    );

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    participando,
    setParticipando,
  ] = useState(false);

  const [cancelandoInscricao, setCancelandoInscricao] =
    useState(false);

  const [confirmarDesinscricao, setConfirmarDesinscricao] =
    useState(false);

  const [
    shareOpen,
    setShareOpen,
  ] =
    useState(false);

  useEffect(() => {
    if (contexto?.contextsLoading) {
      setEv(null);
      setLoading(true);
      return;
    }

    if (!eventoId) {
      setLoading(false);
      return;
    }

    let ativo = true;

    setEv(null);
    setLoading(true);

    const headers =
      token
        ? {
            Authorization:
              `Bearer ${token}`,
          }
        : undefined;

    axios
      .get(
        `${API.BASE_URL}/api/eventos/${encodeURIComponent(
          eventoId
        )}`,
        {
          headers,
        }
      )
      .then(({ data }) => {
        if (!ativo) return;

        setEv(
          data ?? null
        );
      })
      .catch((error) => {
        if (!ativo) return;

        console.error(
          "Erro ao carregar evento:",
          error
        );

        setEv(null);
      })
      .finally(() => {
        if (ativo) {
          setLoading(false);
        }
      });

    return () => {
      ativo = false;
    };
  }, [
    eventoId,
    token,
    chaveContexto,
    contexto?.contextsLoading,
  ]);

  async function participarEvento(
    retomando = false
  ) {
    const evento = ev;

    if (!evento) {
      return;
    }
    const retorno =
      `/evento/${encodeURIComponent(
        evento.id
      )}`;

    const options = {
      message:
        "Entre na FootEra para participar deste evento.",

      returnTo:
        retorno,

      action: {
        type:
          "JOIN_EVENT" as const,

        eventoId:
          String(evento.id),
      },
    };

    if (
      !retomando &&
      !requireAuth(options)
    ) {
      return;
    }

    const tokenAtual =
      lerToken();

    if (!tokenAtual) {
      requireAuth(options);
      return;
    }

    try {
      setParticipando(true);

      const response =
        await fetch(
          `${API.BASE_URL}/api/eventos/${encodeURIComponent(
            evento.id
          )}/participar`,
          {
            method: "POST",

            headers: {
              Authorization:
                `Bearer ${tokenAtual}`,
            },
          }
        );

      const data =
        await response
          .json()
          .catch(() => ({}));

      if (response.status === 401) {
        handleAuthError(
          { status: response.status },
          options
        );

        return;
      }

      if (
        response.ok &&
        data?.external &&
        data?.linkInscricao
      ) {
        const destino =
          obterLinkInscricaoSeguro(
            data.linkInscricao
          );

        if (!destino) {
          throw new Error(
            "O link de inscrição deste evento é inválido."
          );
        }

        limparAcaoPendenteAuth();

        window.location.assign(
          destino
        );

        return;
      }

      if (
        response.status === 402 &&
        data?.code === "PAYMENT_REQUIRED"
      ) {
        limparAcaoPendenteAuth();

        const retorno =
          `/evento/${encodeURIComponent(
            evento.id
          )}`;

        if (evento.aulaAoVivoId) {
          const planoId =
            `AULA_AO_VIVO:${evento.aulaAoVivoId}`;

          navigate(
            `/pagamentos?planoId=${encodeURIComponent(
              planoId
            )}` +
              `&returnTo=${encodeURIComponent(
                retorno
              )}`
          );

          return;
        }

        const planoId =
          `EVENTO:${evento.id}`;

        navigate(
          `/pagamentos?produto=evento` +
            `&planoId=${encodeURIComponent(
              planoId
            )}` +
            `&returnTo=${encodeURIComponent(
              retorno
            )}`
        );

        return;
      }

      if (!response.ok) {
        throw new Error(
          data?.message ||
            "Não foi possível participar."
        );
      }

      limparAcaoPendenteAuth();

      setEv(
        (atual) =>
          atual
            ? {
                ...atual,

                inscrito: true,

                inscricaoStatus:
                  data.status ||
                  "CONFIRMADA",

                totalInscritos:
                  data.totalInscritos ??
                  atual.totalInscritos,

                vagasDisponiveis:
                  data.vagasDisponiveis ??
                  atual.vagasDisponiveis,
              }
            : atual
      );

      if (
        data.status === "PENDENTE"
      ) {
        toast.success(
          "Sua inscrição está aguardando confirmação."
        );
      } else {
        toast.success(
          "Inscrição confirmada."
        );
      }
    } catch (error: any) {
      limparAcaoPendenteAuth();

      toast.error(
        error?.message ||
          "Não foi possível realizar a inscrição."
      );
    } finally {
      setParticipando(false);
    }
  }

  async function cancelarMinhaInscricao() {
    if (
      !ev ||
      cancelandoInscricao ||
      !confirmarDesinscricao
    ) {
      return;
    }

    const tokenAtual = lerToken();

    if (!tokenAtual) {
      toast.error(
        "Entre na sua conta para cancelar a inscrição."
      );

      return;
    }

    try {
      setCancelandoInscricao(true);

      const resposta = await fetch(
        `${API.BASE_URL}/api/eventos/${encodeURIComponent(
          ev.id
        )}/desinscrever`,
        {
          method: "POST",

          headers: {
            Authorization:
              `Bearer ${tokenAtual}`,
          },
        }
      );

      const dados =
        await resposta.json()
          .catch(() => ({}));

      if (!resposta.ok) {
        throw new Error(
          dados.message ||
          "Não foi possível cancelar a inscrição."
        );
      }

      setConfirmarDesinscricao(false);

      toast.success(
        "Inscrição cancelada com sucesso."
      );

      try {
        const { data } = await axios.get(
          `${API.BASE_URL}/api/eventos/${encodeURIComponent(
            ev.id
          )}`,
          {
            headers: {
              Authorization:
                `Bearer ${tokenAtual}`,
            },
          }
        );

        setEv(atual =>
          atual?.id === data?.id
            ? data
            : atual
        );

      } catch {
        window.location.reload();
      }

    } catch (erro: any) {
      toast.error(
        erro?.message ||
        "Não foi possível cancelar a inscrição."
      );

    } finally {
      setCancelandoInscricao(false);
    }
  }

  const abrirConvocacao =
    () => {
      if (!ev?.id) {
        return;
      }

      const retorno =
        `/evento/${encodeURIComponent(
          ev.id
        )}`;

      if (
        !requireAuth({
          message:
            "Entre na FootEra para convocar atletas para este evento.",

          returnTo:
            retorno,

          action: {
            type:
              "OPEN_EVENT_CONVOCATION",

            eventoId:
              String(ev.id),
          },
        })
      ) {
        return;
      }

      if (
        !ev.podeGerenciar ||
        !contexto?.can("GERENCIAR_TURMA") ||
        ev.status !== "ABERTO" ||
        ev.aulaAoVivoId ||
        !tipoEventoPermiteConvocacao(ev.tipo)
      ) {
        toast.error(
          "A convocação não está disponível para este evento."
        );

        return;
      }

      navigate(
        `/eventos/convocar?eventoId=${encodeURIComponent(
          ev.id
        )}`
      );
    };

  useEffect(() => {
    if (
      !token ||
      !ev?.id ||
      loading ||
      participando ||
      contexto?.contextsLoading
    ) {
      return;
    }

    const action = lerAcaoPendenteAuth();

    if (
      !action ||
      action.type !== "JOIN_EVENT" ||
      action.eventoId !== String(ev.id)
    ) {
      return;
    }

    if (ev.inscrito) {
      limparAcaoPendenteAuth();
      return;
    }

    if (ev.podeGerenciar) {
      limparAcaoPendenteAuth();
      return;
    }

    if (
      ev.inscricoesAbertas === false ||
      ev.vagasDisponiveis === 0
    ) {
      limparAcaoPendenteAuth();

      toast.error(
        "As inscrições para este evento não estão mais disponíveis."
      );

      return;
    }

    limparAcaoPendenteAuth();

    void participarEvento(false);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token,
    ev?.id,
    ev?.inscrito,
    ev?.podeGerenciar,
    ev?.inscricoesAbertas,
    ev?.vagasDisponiveis,
    loading,
    participando,
    chaveContexto,
    contexto?.contextsLoading,
  ]);

  useEffect(() => {
    if (
      !token ||
      !ev?.id ||
      contexto?.contextsLoading
    ) {
      return;
    }

    const action =
      lerAcaoPendenteAuth();

    if (
      !action ||
      action.type !==
        "OPEN_EVENT_CONVOCATION" ||
      action.eventoId !==
        String(ev.id)
    ) {
      return;
    }

    limparAcaoPendenteAuth();

    if (
      !ev.podeGerenciar ||
      !contexto?.can("GERENCIAR_TURMA") ||
      ev.status !== "ABERTO" ||
      ev.aulaAoVivoId ||
      !tipoEventoPermiteConvocacao(ev.tipo)
    ) {
      toast.error(
        "A convocação não está disponível para este evento."
      );

      return;
    }

    const confirmar =
      window.confirm(
        "Você entrou na FootEra. Deseja continuar e convocar atletas para este evento?"
      );

    if (!confirmar) {
      return;
    }

    navigate(
      `/eventos/convocar?eventoId=${encodeURIComponent(
        ev.id
      )}`
    );
  }, [
    token,
    ev?.id,
    ev?.podeGerenciar,
    ev?.status,
    ev?.tipo,
    ev?.aulaAoVivoId,
    chaveContexto,
    contexto?.contextsLoading,
    navigate,
  ]);

  if (loading) {
    return (
      <div className="p-6">
        Carregando evento...
      </div>
    );
  }


  if (!ev) {
    return (
      <div className="p-6 text-red-600">
        Evento não encontrado.
      </div>
    );
  }


  const fmtDataHora = (
    iso?: string | null
  ) =>
    iso
      ? new Date(
          iso
        ).toLocaleString()
      : null;


  const valorNum =
    typeof ev.valorInscricao ===
    "string"
      ? parseFloat(
          ev.valorInscricao
        )
      : ev.valorInscricao ??
        null;


  const valorFmt =
    valorNum != null
      ? new Intl.NumberFormat(
          "pt-BR",
          {
            style:
              "currency",

            currency:
              "BRL",
          }
        ).format(
          Number.isFinite(
            valorNum
          )
            ? valorNum
            : 0
        )
      : "—";


  const temRequisitos =
    Array.isArray(
      ev.requisitos
    ) &&
    ev.requisitos.length >
      0;

  const linkInscricaoSeguro =
    obterLinkInscricaoSeguro(
      ev.linkInscricao
    );

  const ehLive =
    Boolean(ev.aulaAoVivoId) ||
    ev.tipo === "AULA_AO_VIVO" ||
    String(ev.tipo) === "LIVE";

  const possuiInscricaoExterna =
    Boolean(linkInscricaoSeguro) &&

    !(
      ehLive &&
      Number(ev.valorInscricao ?? 0) > 0
    );

  const podeAbrirInscricaoExterna =
    possuiInscricaoExterna &&

    (
      ev.podeGerenciar === true ||

      (
        ev.inscricoesAbertas === true &&
        ev.vagasDisponiveis !== 0
      )
    );

  const podeConvocar = Boolean(
    token &&
    ev.podeGerenciar &&
    contexto?.can("GERENCIAR_TURMA") &&
    ev.status === "ABERTO" &&
    !ev.aulaAoVivoId &&
    tipoEventoPermiteConvocacao(ev.tipo)
  );

  return (
    <div className="p-6 max-w-2xl mx-auto bg-cream text-green-900">
      <h1 className="text-3xl font-extrabold">
        {ev.titulo}
      </h1>

      <p className="mt-1 text-sm opacity-80">
        {fmtDataHora(
          ev.dataEvento
        )}{" "}
        •{" "}
        {labelEventoTipo(
          ev.tipo
        )}
      </p>

      {ev.aulaAoVivoId && (ev.tipo === "AULA_AO_VIVO" || String(ev.tipo) === "LIVE") && (
        <div className="mt-4 flex flex-wrap gap-3">
          <a
            href={PUBLIC_PATHS.learningEvento(ev.aulaAoVivoId)}
            className="rounded-lg bg-green-700 px-4 py-2 text-white"
          >
            {ev.aulaAoVivo?.status === "AGENDADA"
              ? "Ver live e inscrições"
              : "Assistir aula ao vivo / replay"}
          </a>
          {ev.podeGerenciarLive &&
            ev.status === "ABERTO" &&
            !ev.aulaAoVivo?.arquivadoEm &&
            (
              ev.aulaAoVivo?.status === "AGENDADA" ||
              ev.aulaAoVivo?.status === "AO_VIVO"
            ) && (
              <a
                href={`/learning/live-studio?aulaId=${encodeURIComponent(
                  ev.aulaAoVivoId
                )}`}
                className="rounded-lg border border-green-700 px-4 py-2"
              >
                Entrar no estúdio
              </a>
          )}
        </div>
      )}

      <div className="mt-6 grid gap-3 bg-white rounded-lg border p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold text-lg font-green">
            Informações
          </h2>

        </div>

        {ev.status && (
          <p className="text-sm">
            <b>Status: </b>
            {ev.status}
          </p>
        )}

        {ev.descricao && (
          <p className="text-sm">
            <b>Descrição: </b>
            {ev.descricao}
          </p>
        )}

        {(ev.cidade ||
          ev.estado) && (
          <p className="text-sm">
            <b>Cidade:</b>{" "}
            {[
              ev.cidade,
              ev.estado,
            ]
              .filter(Boolean)
              .join(" - ")}
          </p>
        )}

        {ev.endereco && (
          <div className="text-sm">
            <b>
              Endereço/Local:
            </b>{" "}
            {ev.endereco}
          </div>
        )}

        {(ev.inscricaoInicio ||
          ev.inscricaoFim) && (
          <div className="text-sm">
            <b>
              Inscrições:
            </b>{" "}
            {ev.inscricaoInicio
              ? fmtDataHora(
                  ev.inscricaoInicio
                )
              : "—"}{" "}
            até{" "}
            {ev.inscricaoFim
              ? fmtDataHora(
                  ev.inscricaoFim
                )
              : "—"}
          </div>
        )}

        <div className="text-sm">
          <b>
            Valor da inscrição:
          </b>{" "}
          {ev.tipo === "AULA_AO_VIVO" && valorNum == null
            ? "Gratuito"
            : valorNum === 0
              ? "Gratuito"
              : valorFmt ?? "Não informado"}
        </div>

        <div className="text-sm">
          <b>Vagas disponíveis:</b>{" "}
            {ev.vagas != null
              ? `${ev.vagasDisponiveis ?? 0} de ${ev.vagas}`
              : "Sem limite informado"}
        </div>

        {possuiInscricaoExterna &&
          linkInscricaoSeguro && (
            <div className="text-sm min-w-0">
              <b>Link de inscrição:</b>

              {podeAbrirInscricaoExterna ? (
                ev.podeGerenciar ? (
                  <a
                    href={linkInscricaoSeguro}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 block break-all font-medium text-green-700 underline hover:text-green-900"
                  >
                    {linkInscricaoSeguro}
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={participando}
                    onClick={() =>
                      void participarEvento(false)
                    }
                    className="mt-1 block max-w-full break-all text-left font-medium text-green-700 underline hover:text-green-900 disabled:opacity-50"
                  >
                    {linkInscricaoSeguro}
                  </button>
                )
              ) : (
                <p className="mt-1 text-gray-500">
                  Inscrições indisponíveis no momento.
                </p>
              )}
            </div>
        )}

        {ev.organizador && (
          <div className="flex items-center gap-3">
            <FotoOrganizadorEvento
              key={[
                ev.organizador.tipo,
                ev.organizador.id,
                ev.organizador.logo ?? "",
                ev.organizador.fotoAlternativa ?? "",
              ].join("|")}

              logo={ev.organizador.logo}

              fotoAlternativa={
                ev.organizador.fotoAlternativa
              }

              nome={ev.organizador.nome}
            />

            <div className="min-w-0">
              <div className="text-xs text-gray-500">
                Organizado por
              </div>

              <div className="break-words font-semibold">
                {ev.organizador.nome}
              </div>
            </div>
          </div>
        )}

        {temRequisitos && (
          <div className="text-sm">
            <b>
              Requisitos:
            </b>

            <ul className="list-disc ml-5 mt-1 space-y-0.5">
              {ev.requisitos!.map(
                (
                  requisito,
                  index
                ) => (
                  <li
                    key={
                      index
                    }
                  >
                    {
                      requisito
                    }
                  </li>
                )
              )}
            </ul>
          </div>
        )}

        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={() =>
              setShareOpen(
                true
              )
            }
            className="px-4 py-3 rounded-xl border border-green-700 text-green-800 font-semibold"
          >
            Compartilhar
          </button>

          {confirmarDesinscricao && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="titulo-desinscricao"
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
            >
              <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
                <h2
                  id="titulo-desinscricao"
                  className="text-lg font-bold text-green-900"
                >
                  Cancelar inscrição?
                </h2>

                <p className="mt-3 text-sm text-gray-600">
                  Deseja cancelar sua inscrição em
                  {" "}
                  <strong>{ev.titulo}</strong>?
                </p>

                <p className="mt-2 text-sm text-gray-600">
                  Sua vaga será liberada. Para participar
                  novamente, será necessário realizar
                  uma nova inscrição, caso ainda existam vagas.
                </p>

                <div className="mt-5 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={cancelandoInscricao}
                    onClick={() =>
                      setConfirmarDesinscricao(false)
                    }
                    className="rounded-lg border px-4 py-2 text-green-900"
                  >
                    Voltar
                  </button>

                  <button
                    type="button"
                    disabled={cancelandoInscricao}
                    onClick={() =>
                      void cancelarMinhaInscricao()
                    }
                    className="rounded-lg bg-red-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                  >
                    {cancelandoInscricao
                      ? "Cancelando..."
                      : "Confirmar cancelamento"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {ev && (
            <PublicShareModal
              open={shareOpen}
              onClose={() =>
                setShareOpen(
                  false
                )
              }
              titulo={
                ev.titulo
              }
              path={PUBLIC_PATHS.evento(
                ev.id
              )}
            />
          )}

          {token && tipoEventoPermiteConvocacao(ev.tipo) && (
            <MinhaConvocacaoEvento
              key={`${ev.id}:${chaveContexto}`}
              eventoId={ev.id}
              token={token}
              podeResponder={
                ev.status === "ABERTO" &&
                !ev.aulaAoVivoId &&
                new Date(ev.dataEvento).getTime() > Date.now()
              }
            />
          )}

          {ev.podeGerenciar ? (
            <>
              {podeConvocar && (
                <button
                  type="button"
                  onClick={
                    abrirConvocacao
                  }
                  className="px-4 py-3 rounded-xl bg-green-700 text-white font-semibold"
                >
                  Convocar atletas
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  navigate("/eventos/minhas-lives");
                }}
                className="px-4 py-3 rounded-xl border border-green-700 text-green-800 font-semibold"
              >
                Gerenciar evento
              </button>
            </>
          ) : ev.inscrito ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled
                className="px-4 py-3 rounded-xl bg-green-100 text-green-800 font-semibold"
              >
                {ev.inscricaoStatus === "PENDENTE"
                  ? "Inscrição pendente"
                  : "Inscrito"}
              </button>

              {ev.status === "ABERTO" &&
                !ev.arquivadoEm &&

                new Date(ev.dataEvento).getTime() >
                  Date.now() &&

                Number(ev.valorInscricao ?? 0) === 0 &&

                (
                  !ev.aulaAoVivoId ||
                  (
                    ev.aulaAoVivo?.status === "AGENDADA" &&
                    !ev.aulaAoVivo?.arquivadoEm
                  )
                ) && (
                  <button
                    type="button"
                    disabled={cancelandoInscricao}
                    onClick={() =>
                      setConfirmarDesinscricao(true)
                    }
                    className="rounded-xl border border-red-300 px-4 py-3 font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Cancelar inscrição
                  </button>
                )
              }
              {ev.status === "ABERTO" &&
                !ev.arquivadoEm &&
                new Date(ev.dataEvento).getTime() > Date.now() &&
                Number(ev.valorInscricao ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => navigate("/pagamentos")}
                    className="rounded-xl border border-green-700 px-4 py-3 font-medium text-green-800 hover:bg-green-50"
                  >
                    Consultar meus pagamentos
                  </button>
                )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() =>
                void participarEvento(
                  false
                )
              }
              disabled={
                participando ||
                ev.inscricoesAbertas ===
                  false ||
                ev.vagasDisponiveis ===
                  0
              }
              className="px-4 py-3 rounded-xl bg-green-800 text-white font-semibold disabled:opacity-50"
            >
              {participando
                ? "Carregando..."
                : ev.vagasDisponiveis === 0
                  ? "Vagas esgotadas"
                  : ev.inscricoesAbertas === false
                    ? "Inscrições indisponíveis"
                    : possuiInscricaoExterna
                      ? "Abrir inscrição"
                      : ev.aulaAoVivoId ||
                        Number(ev.valorInscricao ?? 0) > 0
                        ? "Inscrever-se"
                        : "Participar"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}