import { useState } from "react";

import { API } from "@/config.js";

import { toast } from "@/lib/toast";

type Props = {
  aulaId: string;

  podeDesinscrever?: boolean;

  onCancelado?: () => void | Promise<void>;
};

export default function CancelarInscricaoLive({
  aulaId,

  podeDesinscrever,

  onCancelado,
}: Props) {
  const [confirmando, setConfirmando] =
    useState(false);

  const [cancelando, setCancelando] =
    useState(false);

  const [cancelado, setCancelado] =
    useState(false);

  async function cancelar() {
    if (
      cancelando ||
      cancelado ||
      !podeDesinscrever ||
      !aulaId
    ) {
      return;
    }

    const token =
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      "";

    if (!token) {
      toast.error(
        "Entre na sua conta para cancelar a inscrição."
      );

      return;
    }

    try {
      setCancelando(true);

      const resposta = await fetch(
        `${API.BASE_URL}/api/aulas-ao-vivo/${encodeURIComponent(
          aulaId
        )}/desinscrever`,

        {
          method: "POST",

          headers: {
            Authorization:
              `Bearer ${token}`,
          },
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
          "Não foi possível cancelar a inscrição."
        );
      }

      setCancelado(true);
      setConfirmando(false);

      toast.success(
        "Inscrição cancelada com sucesso."
      );

      try {
        if (onCancelado) {
          await onCancelado();
        } else {
          window.location.reload();
        }

      } catch {
        window.location.reload();
      }

    } catch (erro: any) {
      toast.error(
        erro?.message ||
        "Não foi possível cancelar a inscrição."
      );

    } finally {
      setCancelando(false);
    }
  }

  if (
    !podeDesinscrever ||
    cancelado
  ) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        disabled={cancelando}
        onClick={() =>
          setConfirmando(true)
        }
        className="rounded-xl border border-red-300 px-4 py-3 text-sm font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50"
      >
        Cancelar inscrição
      </button>

      {confirmando && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cancelar inscrição"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">

            <h2 className="text-lg font-bold text-green-900">
              Cancelar inscrição?
            </h2>

            <p className="mt-3 text-sm text-gray-600">
              Sua inscrição será cancelada e
              sua vaga será liberada.
            </p>

            <p className="mt-2 text-sm text-gray-600">
              Para participar novamente,
              será necessário realizar
              uma nova inscrição, caso
              ainda existam vagas.
            </p>

            <div className="mt-5 flex flex-wrap justify-end gap-2">

              <button
                type="button"
                disabled={cancelando}
                onClick={() =>
                  setConfirmando(false)
                }
                className="rounded-lg border px-4 py-2 text-green-900"
              >
                Voltar
              </button>

              <button
                type="button"
                disabled={cancelando}
                onClick={() => {
                  void cancelar();
                }}
                className="rounded-lg bg-red-600 px-4 py-2 font-medium text-white disabled:opacity-50"
              >
                {cancelando
                  ? "Cancelando..."
                  : "Confirmar cancelamento"}
              </button>

            </div>
          </div>
        </div>
      )}
    </>
  );
}