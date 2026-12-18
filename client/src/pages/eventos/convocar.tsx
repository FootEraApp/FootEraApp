import {
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  UserContext,
} from "../../context/UserContext.js";
import { toast } from "@/lib/toast";
import axios from "axios";
import Storage from "../../utils/storage.js";
import { API } from "../../config.js";
import PaginaElenco from "../elenco.js";
import { EventoTipo, labelEventoTipo } from "@/utils/eventos.js";
import {
  tipoEventoPermiteConvocacao,
} from "../../utils/eventosConvocacao.js";

type Evento = {
  id: string;
  titulo: string;
  tipo: EventoTipo;
  dataEvento: string; 
  status: "ABERTO" | "ENCERRADO" | "CANCELADO";
  podeGerenciar?: boolean;
  aulaAoVivoId?: string | null;
  arquivadoEm?: string | null;
  cidade?: string | null;
  estado?: string | null;
  endereco?: string | null;
};

function getEventoIdFromQuery() {
  if (typeof window === "undefined") return "";
  const qs = new URLSearchParams(window.location.search);
  return qs.get("eventoId") || "";
}

function getReturnToFromQuery() {
  if (typeof window === "undefined") return "";
  const qs = new URLSearchParams(window.location.search);
  return qs.get("returnTo") || "";
}

export default function PaginaConvocarEvento() {
  const contexto = useContext(UserContext);
  const chaveContexto = contexto?.activeContext?.key ?? "";
  const token = Storage.token;
  const eventoId = useMemo(() => getEventoIdFromQuery(), []);
  const returnToQuery = useMemo(() => getReturnToFromQuery(), []);

  const [ev, setEv] = useState<Evento | null>(null);
  const [loading, setLoading] = useState(true);

  const backHref =
    eventoId
      ? `/evento/${encodeURIComponent(eventoId)}`
      : "/eventos";

  useEffect(() => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("convocar:returnTo", backHref);
    }
  }, [backHref]);

  useEffect(() => {
    if (contexto?.contextsLoading) {
      setLoading(true);
      return;
    }

    if (!eventoId) {
      setEv(null);
      setLoading(false);
      return;
    }

    let ativo = true;

    setEv(null);
    setLoading(true);

    const headers = token
      ? {
          Authorization: `Bearer ${token}`,
        }
      : undefined;

    axios.get(
      `${API.BASE_URL}/api/eventos/${encodeURIComponent(eventoId)}`,
      { headers }
    )
      .then(({ data }) => {
        if (ativo) {
          setEv(data);
        }
      })
      .catch(() => {
        if (ativo) {
          setEv(null);
        }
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

  if (loading) return <div className="p-6">Carregando...</div>;
  if (!eventoId) return <div className="p-6 text-red-600">eventoId não informado.</div>;
  if (!ev) return <div className="p-6 text-red-600">Evento não encontrado.</div>;
  if (
    !ev.podeGerenciar ||
    !contexto?.can("GERENCIAR_TURMA")
  ) {
    return (
      <div className="p-6">
        <p className="text-red-600">
          Seu perfil ativo não possui permissão
          para gerenciar este evento.
        </p>

        <a
          href={backHref}
          className="mt-4 inline-block text-green-700 underline"
        >
          Voltar ao evento
        </a>
      </div>
    );
  }

  if (ev.status !== "ABERTO") {
    return (
      <div className="p-6">
        <p className="text-red-600">
          Eventos cancelados ou encerrados
          não aceitam novas convocações.
        </p>

        <a
          href={backHref}
          className="mt-4 inline-block text-green-700 underline"
        >
          Voltar ao evento
        </a>
      </div>
    );
  }

  if (
    ev.arquivadoEm ||
    ev.aulaAoVivoId ||
    !tipoEventoPermiteConvocacao(ev.tipo)
  ) {
    return (
      <div className="p-6">
        <p className="font-semibold text-red-600">
          Este tipo de evento não permite convocação de atletas.
        </p>

        <p className="mt-2 text-sm text-gray-600">
          A convocação está disponível somente para
          torneios, copas, ligas, amistosos e treinos abertos.
        </p>

        <a
          href={backHref}
          className="mt-4 inline-block text-green-700 underline"
        >
          Voltar ao evento
        </a>
      </div>
    );
  }

  const when = new Date(ev.dataEvento).toLocaleString();
  const where = [ev.endereco, ev.cidade, ev.estado].filter(Boolean).join(" • ");

  return (
    <PaginaElenco
      modo="convocacao"
      eventoId={eventoId}
      backHref={backHref}
      titulo={`Convocar • ${ev.titulo}`}
      permitirReservas
      onSalvar={async ({ turmaId, nome, formacao, escala, reservasIds }) => {
        const token = Storage.token;

        if (!token) {
          throw new Error("Sem token.");
        }
        await axios.put(
          `${API.BASE_URL}/api/eventos/${eventoId}/convocacao`,
          {
            turmaId,
            nome: nome || `Convocação - ${ev.titulo}`,
            formacao,
            escala,
            reservasIds,
            metaEvento: {
              titulo: ev.titulo,
              tipo: ev.tipo,
              dataEvento: ev.dataEvento,
              local: where,
            },
          },
          { headers: { Authorization: `Bearer ${token}` } }
        );

        toast.success(
          `Convocação enviada!\n\n` +
            `${ev.titulo} (${labelEventoTipo(ev.tipo)})\n` +
            `${when}${where ? `\n${where}` : ""}`
        );

        window.location.href = backHref;
      }}
    />
  );
}