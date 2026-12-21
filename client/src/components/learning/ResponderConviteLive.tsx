import { useState } from "react";

import { API } from "@/config.js";
import { toast } from "@/lib/toast";

type ConviteStatus =
  | "PENDENTE"
  | "ACEITO"
  | "RECUSADO";

type Props = {
  aulaId: string;

  conviteStatus?:
    ConviteStatus | null;

  podeResponderConvite?: boolean;
};

export default function ResponderConviteLive({
  aulaId,
  conviteStatus,
  podeResponderConvite,
}: Props) {
  const [loading, setLoading] =
    useState(false);

  async function responder(
    status: "ACEITO" | "RECUSADO"
  ) {
    if (
      loading ||
      !podeResponderConvite ||
      !aulaId
    ) {
      return;
    }

    if (
      status === "RECUSADO" &&
      !window.confirm(
        "Deseja recusar este convite? Você deixará de receber avisos por esse convite. Compras e assinaturas válidas não serão canceladas."
      )
    ) {
      return;
    }

    const token =
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      "";

    if (!token) {
      toast.error(
        "Entre na sua conta para responder ao convite."
      );

      return;
    }

    try {
      setLoading(true);

      const resposta = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${encodeURIComponent(
          aulaId
        )}/convite/responder`,

        {
          method: "POST",

          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },

          body: JSON.stringify({
            status,
          }),
        }
      );

      const dados =
        await resposta.json()
          .catch(() => ({}));

      if (
        !resposta.ok ||
        dados.ok !== true
      ) {
        throw new Error(
          dados.message ||
          "Não foi possível responder ao convite."
        );
      }

      toast.success(
        status === "ACEITO"
          ? "Convite aceito."
          : "Convite recusado."
      );

      window.location.reload();

    } catch (erro: any) {
      toast.error(
        erro?.message ||
        "Erro ao responder ao convite."
      );

    } finally {
      setLoading(false);
    }
  }

  if (
    !conviteStatus ||
    !podeResponderConvite
  ) {
    return null;
  }

  return (
    <div className="w-full rounded-xl border border-green-100 bg-green-50 p-4">

      <div className="font-bold text-green-900">
        Convite para participação
      </div>

      <div className="mt-1 text-sm text-slate-600">
        {conviteStatus === "ACEITO"
          ? "Você aceitou este convite."
          : conviteStatus === "RECUSADO"
            ? "Você recusou este convite."
            : "Você foi convidado pelo organizador."}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">

        {conviteStatus !== "ACEITO" && (
          <button
            type="button"
            disabled={loading}
            onClick={() => responder("ACEITO")}
            className="rounded-lg bg-green-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            Aceitar convite
          </button>
        )}

        {conviteStatus !== "RECUSADO" && (
          <button
            type="button"
            disabled={loading}
            onClick={() => responder("RECUSADO")}
            className="rounded-lg border border-red-200 px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-50"
          >
            Recusar convite
          </button>
        )}

      </div>
    </div>
  );
}