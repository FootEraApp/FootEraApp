import { LockKeyhole } from "lucide-react";
import { Link } from "wouter";

type Props = {
  organizacao?: boolean;
};

export default function AvisoCreatorMonetizacao({
  organizacao = false,
}: Props) {
  return (
    <div
      role="alert"
      className="
        mt-3 rounded-xl border border-amber-200
        bg-amber-50 p-4 text-amber-950
      "
    >
      <div className="flex items-start gap-3">
        <LockKeyhole
          size={22}
          className="mt-1 shrink-0"
        />

        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            Ative o Creator para monetizar
          </p>

          <p className="mt-1 text-sm">
            {organizacao
              ? "Sua organização precisa de um Creator ativo para comercializar eventos e lives pagos."
              : "Você precisa de um perfil Creator ativo para comercializar eventos e lives pagos."}
          </p>

          <p className="mt-2 text-sm">
            Você pode continuar criando eventos
            e lives gratuitos normalmente.
          </p>

          <Link
            href={
              organizacao
                ? "/perfil"
                : "/perfil/recuperar"
            }
            className="
              mt-3 inline-flex items-center
              justify-center rounded-lg
              bg-green-800 px-4 py-2
              text-sm font-semibold text-white
              hover:bg-green-900
            "
          >
            {organizacao
              ? "Acessar perfil da organização"
              : "Ativar ou recuperar Creator"}
          </Link>
        </div>
      </div>
    </div>
  );
}