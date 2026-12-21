import { useEffect, useState } from "react";
import axios from "axios";
import { API } from "@/config.js";
import { toast } from "@/lib/toast";

type StatusConvocacao =
  | "PENDENTE"
  | "CONFIRMADO"
  | "RECUSADO";

type Convocacao = {
  id: string;
  atletaId: string;
  nomeAtleta?: string;
  eventoId: string;
  turmaId: string;
  tipo: "TITULAR" | "RESERVA";
  posicao?: string | null;
  status: StatusConvocacao;
};

type Props = {
  eventoId: string;
  token: string;
  podeResponder: boolean;
};

export default function MinhaConvocacaoEvento({
  eventoId,
  token,
  podeResponder,
}: Props) {
  const [convocacoes, setConvocacoes] =
    useState<Convocacao[]>([]);

  const [respondendo, setRespondendo] =
    useState<string | null>(null);

  useEffect(() => {
    let ativo = true;

    setConvocacoes([]);

    if (!eventoId || !token) {
      return;
    }

    axios.get(
      `${API.BASE_URL}/api/eventos/${encodeURIComponent(
        eventoId
      )}/minhas-convocacoes`,

      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    )
      .then(({ data }) => {
        if (ativo) {
          setConvocacoes(
            Array.isArray(data?.convocacoes)
              ? data.convocacoes
              : []
          );
        }
      })
      .catch(() => {
        if (ativo) {
          setConvocacoes([]);
        }
      });

    return () => {
      ativo = false;
    };
  }, [eventoId, token]);

  async function responder(
    convocacao: Convocacao,

    status: "CONFIRMADO" | "RECUSADO"
  ) {
    if (respondendo || !podeResponder) {
      return;
    }

    const mensagem =
      status === "RECUSADO"
        ? "Deseja recusar esta convocação?"
        : "Deseja confirmar sua participação?";

    if (!window.confirm(mensagem)) {
      return;
    }

    try {
      setRespondendo(convocacao.id);

      const { data } =
        await axios.post(
          `${API.BASE_URL}/api/eventos/${encodeURIComponent(
            eventoId
          )}/convocacoes/${encodeURIComponent(
            convocacao.turmaId
          )}/responder`,
          {
            status,
            atletaId:
                convocacao.atletaId,
          },
          {
            headers: {
              Authorization:
                `Bearer ${token}`,
            },
          }
        );

      setConvocacoes(atuais =>
        atuais.map(item =>
          item.id === convocacao.id
            ? {
                ...item,
                status: data.status,
              }
            : item
        )
      );

      toast.success(
        status === "RECUSADO"
          ? "Convocação recusada."
          : "Participação confirmada."
      );

    } catch (erro: any) {
      toast.error(
        erro?.response?.data?.message ||
        "Não foi possível responder à convocação."
      );

    } finally {
      setRespondendo(null);
    }
  }

  if (convocacoes.length === 0) {
    return null;
  }

  return (
    <section className="mt-4 rounded-xl border border-green-200 bg-white p-4">
      <h3 className="font-semibold text-green-900">
        Minhas convocações
      </h3>

      {convocacoes.map(convocacao => (
        <div
          key={convocacao.id}
          className="mt-3 rounded-lg border p-3"
        >
          {convocacao.nomeAtleta && (
            <p className="mb-1 text-sm font-semibold text-green-900">
              {convocacao.nomeAtleta}
            </p>
          )}

          <p className="text-sm font-medium text-green-900">
            {convocacao.tipo === "TITULAR"
              ? "Titular"
              : "Reserva"}

            {convocacao.posicao
              ? ` • ${convocacao.posicao}`
              : ""}
          </p>

          <p className="mt-1 text-sm text-gray-600">
            {convocacao.status === "CONFIRMADO"
              ? "Participação confirmada"
              : convocacao.status === "RECUSADO"
                ? "Convocação recusada"
                : "Aguardando sua resposta"}
          </p>

          {podeResponder && (
            <div className="mt-3 flex flex-wrap gap-2">

              {convocacao.status !== "CONFIRMADO" && (
                <button
                  type="button"

                  disabled={respondendo !== null}

                  onClick={() =>
                    void responder(
                      convocacao,
                      "CONFIRMADO"
                    )
                  }

                  className="rounded-lg bg-green-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  Confirmar participação
                </button>
              )}

              {convocacao.status !== "RECUSADO" && (
                <button
                  type="button"

                  disabled={respondendo !== null}

                  onClick={() =>
                    void responder(
                      convocacao,
                      "RECUSADO"
                    )
                  }

                  className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-50"
                >
                  Recusar convocação
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}