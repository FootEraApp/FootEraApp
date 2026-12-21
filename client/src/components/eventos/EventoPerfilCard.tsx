import type { ReactNode } from "react";
import { Link } from "wouter";
import {
  CalendarClock,
  ChevronRight,
} from "lucide-react";
import {
  type EventoPerfilItem,
  formatarDataEventoPerfil,
  formatarPrecoEventoPerfil,
  formatarStatusEventoPerfil,
} from "../../utils/eventosPerfil.js";

type Props = {
  evento: EventoPerfilItem;
  acoes?: ReactNode;
};

export default function EventoPerfilCard({
  evento,
  acoes,
}: Props) {
  const precoLabel =
    formatarPrecoEventoPerfil(evento);

  const statusLabel =
    formatarStatusEventoPerfil(
      evento.status
    );

  const dataLabel =
    formatarDataEventoPerfil(
      evento.data
    );

  const local = [
    evento.cidade,
    evento.estado,
  ]
    .filter(Boolean)
    .join(" - ");

  const aoVivo =
    evento.status === "AO_VIVO";

  const cancelado = [
    "CANCELADA",
    "CANCELADO",
  ].includes(evento.status);

  const inscritos =
    evento.linkInscricao
        ? "Inscrição externa"
        : evento.totalInscritos !== null
        ? `${evento.totalInscritos} ${
            evento.totalInscritos === 1
                ? "inscrito"
                : "inscritos"
            }`
        : null;

  return (
    <div
      className="
        rounded-xl
        border border-green-100
        bg-white/80
        transition-colors
        hover:bg-white
      "
    >
      <Link
        href={evento.href}
        className="
          flex
          flex-wrap
          items-center
          gap-3
          rounded-xl
          p-3
          focus-visible:outline
          focus-visible:outline-2
          focus-visible:outline-green-600
          sm:flex-nowrap
        "
      >
        <div
          className="
            flex
            h-11 w-11
            shrink-0
            items-center
            justify-center
            rounded-full
            bg-green-100
            text-green-800
          "
        >
          <CalendarClock
            className="h-5 w-5"
          />
        </div>

        <div className="min-w-0 flex-1">
          <div
            className="
              truncate
              text-sm
              font-semibold
              text-green-900
            "
          >
            {evento.titulo}
          </div>

          <div
            className="
              mt-1
              text-xs
              leading-relaxed
              text-green-900/70
            "
          >
            {[
              evento.tipoLabel,
              dataLabel,
              precoLabel,
              local,
              inscritos,
            ]
              .filter(Boolean)
              .join(" • ")}
          </div>

          {evento.vagas !== null && (
            <div
              className="
                mt-1
                text-xs
                text-green-800
              "
            >
              Capacidade: {evento.vagas} vagas
            </div>
          )}

          {evento.criadorLabel && (
            <div className="mt-1 text-xs text-green-900/80">
              <b>Organizador:</b>{" "}
              {evento.criadorLabel}
            </div>
          )}

          {evento.convidadosLabel && (
            <div className="mt-1 text-xs text-green-900/80">
              <b>Convidados:</b>{" "}
              {evento.convidadosLabel}
            </div>
          )}

          {evento.descricao && (
            <p className="mt-1 line-clamp-2 text-xs text-green-900/70">
              {evento.descricao}
            </p>
          )}
        </div>

        <div
          className="
            ml-auto
            flex
            shrink-0
            flex-wrap
            items-center
            justify-end
            gap-2
          "
        >
          {precoLabel && (
            <span
              className="
                rounded-full
                border border-green-200
                bg-white
                px-2 py-1
                text-[11px]
                font-medium
                text-green-800
              "
            >
              {precoLabel}
            </span>
          )}

          <span
            className={`
              rounded-full
              border
              px-2 py-1
              text-[11px]
              font-medium

              ${
                aoVivo
                  ? "border-red-200 bg-red-50 text-red-700"
                  : cancelado
                    ? "border-gray-200 bg-gray-100 text-gray-600"
                    : "border-green-200 bg-green-50 text-green-800"
              }
            `}
          >
            {aoVivo && (
              <span
                className="
                  mr-1
                  inline-block
                  h-2 w-2
                  animate-pulse
                  rounded-full
                  bg-red-500
                "
              />
            )}

            {statusLabel}
          </span>

          <ChevronRight
            className="h-4 w-4 text-green-700"
          />
        </div>
      </Link>

      {acoes && (
        <div
          className="
            flex
            flex-wrap
            items-center
            gap-2
            border-t
            border-green-100
            px-3 py-2
          "
        >
          {acoes}
        </div>
      )}
    </div>
  );
}