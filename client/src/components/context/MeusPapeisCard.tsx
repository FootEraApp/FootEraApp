import { useContext } from "react";
import { Link } from "wouter";
import {
  ShieldCheck,
  Shield,
  UserRound,
  GraduationCap,
  School,
  Video,
  Info,
  PlusCircle,
} from "lucide-react";
import {
  UserContext,
} from "../../context/UserContext.js";

const FUNCOES: Record<string, string> = {
  PROPRIETARIO: "Proprietário",
  ADMINISTRADOR: "Administrador",
  PROFESSOR: "Professor vinculado",
  MEMBRO: "Membro",
};

const DESCRICOES: Record<string, string> = {
  PROPRIETARIO:
    "Responsável pela propriedade e pelo gerenciamento da organização.",

  ADMINISTRADOR:
    "Possui permissões administrativas dentro desta organização.",

  PROFESSOR:
    "Possui as permissões de professor definidas para esta organização.",

  MEMBRO:
    "Possui acesso conforme seu vínculo com a organização.",
};

export default function MeusPapeisCard() {
  const contexto = useContext(UserContext);

  if (
    !contexto ||
    !contexto.isLoggedIn ||
    contexto.contextsLoading
  ) {
    return null;
  }

  const {
    contexts,
    activeContext,
  } = contexto;

  return (
    <section
      className="
        rounded-xl border border-green-100
        bg-white/70 p-4 shadow-sm
      "
    >
      <div className="flex items-center gap-2">
        <ShieldCheck
          className="h-5 w-5 text-green-700"
        />

        <h3 className="font-semibold text-green-900">
          Meus perfis e funções
        </h3>
      </div>

      <p
        className="
          mt-2 text-xs
          leading-relaxed text-green-900/70
        "
      >
        Uma mesma conta pode possuir diferentes
        perfis pessoais e funções dentro das
        organizações da FootEra.
      </p>

      <Link
        href="/perfil/editar?returnTo=/perfil"
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800"
      >
        <PlusCircle className="h-4 w-4 shrink-0" />
        Adicionar ou gerenciar perfis
      </Link>
      <p className="mt-2 text-xs text-green-900/70">
        Adicione novos perfis ou gerencie os existentes na edição do perfil.
      </p>

      <div className="mt-4 space-y-3">
        {contexts.map((item) => {
          const organizacional =
            item.kind === "ORGANIZATION";

          const ativo =
            activeContext?.key === item.key;

          const funcao = String(
            item.organizationRole ?? ""
          ).toUpperCase();

          const podeAcessarPainelCreator =
            ativo &&
            (
              (
                organizacional &&
                ["PROPRIETARIO", "ADMINISTRADOR"].includes(funcao)
              ) ||
              (
                !organizacional &&
                item.tipoUsuario === "Creator"
              )
            );

          const nome =
            organizacional
              ? item.label.split(" — ")[0]
              : item.tipoUsuario === "Responsavel"
                ? "Responsável"
                : item.tipoUsuario;

          const subtitulo =
            organizacional
              ? FUNCOES[funcao] ??
                item.organizationRole ??
                "Vínculo organizacional"
              : "Perfil pessoal";

          const descricao =
            organizacional
              ? DESCRICOES[funcao] ??
                "Permissões conforme seu vínculo."
              : "Seu perfil individual na FootEra.";

          const Icone =
            item.organizationType === "ESCOLA"
              ? School
              : organizacional
                ? Shield
                : item.tipoUsuario === "Professor"
                  ? GraduationCap
                  : item.tipoUsuario === "Creator"
                    ? Video
                    : UserRound;

          return (
            <div
              key={item.key}
              className={`
                flex items-start gap-3
                rounded-xl border p-3
                ${
                  ativo
                    ? "border-green-300 bg-green-50"
                    : "border-green-100 bg-white"
                }
              `}
            >
              <div
                className="
                  flex h-10 w-10 shrink-0
                  items-center justify-center
                  rounded-full bg-green-100
                  text-green-700
                "
              >
                <Icone className="h-5 w-5" />
              </div>

              <div className="min-w-0 flex-1">
                <div
                  className="
                    flex flex-wrap
                    items-center gap-2
                  "
                >
                  <p
                    className="
                      break-words text-sm
                      font-semibold text-green-900
                    "
                  >
                    {nome}
                  </p>

                  {ativo && (
                    <span
                      className="
                        rounded-full bg-green-600
                        px-2 py-0.5 text-[10px]
                        font-semibold text-white
                      "
                    >
                      Contexto atual
                    </span>
                  )}
                </div>

                <p
                  className="
                    mt-1 text-xs font-medium
                    text-green-800
                  "
                >
                  {subtitulo}
                </p>

                <p
                  className="
                    mt-1 text-xs leading-relaxed
                    text-green-900/65
                  "
                >
                  {descricao}
                </p>

                {podeAcessarPainelCreator && (
                  <Link
                    href="/creator/dashboard"
                    className="mt-3 inline-flex items-center gap-2 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white hover:bg-green-800"
                  >
                    <Video className="h-4 w-4" />

                    {organizacional
                      ? "Creator da organização"
                      : "Meu painel Creator"}
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div
        className="
          mt-4 flex items-start gap-2
          rounded-lg bg-green-50 p-3
          text-green-800
        "
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0" />

        <p className="text-xs leading-relaxed">
          Segure o botão de perfil no menu inferior
          para alternar entre seus perfis e
          organizações. As permissões dependem do
          contexto selecionado.
        </p>
      </div>
    </section>
  );
}