
import { useEffect, useId, useRef, useState } from "react";
import { Timer, ChevronUp, CircleCheck } from "lucide-react";

const PAUSA_OPCOES = [
  { segundos: 30, label: "30s" },
  { segundos: 45, label: "45s" },
  { segundos: 60, label: "1min" },
  { segundos: 90, label: "1min30s" },
  { segundos: 120, label: "2min" },
];

function formatarTempo(segundos: number): string {
  const minutos = Math.floor(segundos / 60);
  const resto = segundos % 60;

  return `${String(minutos).padStart(2, "0")}:${String(resto).padStart(2, "0")}`;
}

type DescansoConfiguravelProps = {
  habilitado?: boolean;
  podeConfigurar?: boolean;
  posicaoMenu?: "acima" | "abaixo";
};

export default function DescansoConfiguravel({
  habilitado = true,
  podeConfigurar = true,
  posicaoMenu = "acima",
}: DescansoConfiguravelProps) {
  const [aberto, setAberto] = useState(false);
  const [duracao, setDuracao] = useState(60);
  const [terminaEm, setTerminaEm] = useState<number | null>(null);
  const [restante, setRestante] = useState(0);
  const [terminou, setTerminou] = useState(false);

  const painelRef = useRef<HTMLDivElement | null>(null);
  const botaoRef = useRef<HTMLButtonElement | null>(null);
  const opcoesId = useId();

  const emPausa = habilitado && terminaEm !== null;
  const tempoPausa = formatarTempo(restante);

  useEffect(() => {
    if (!habilitado) {
      setTerminaEm(null);
      setRestante(0);
      setTerminou(false);
    }

    if (!podeConfigurar) {
      setAberto(false);
    }
  }, [habilitado, podeConfigurar]);

  useEffect(() => {
    if (terminaEm === null || !habilitado) return;

    const atualizar = () => {
      const segundos = Math.max(
        0,
        Math.ceil((terminaEm - Date.now()) / 1000)
      );

      setRestante(segundos);

      if (segundos === 0) {
        setTerminaEm(null);
        setTerminou(true);
      }
    };

    atualizar();

    const intervalo = window.setInterval(atualizar, 250);

    window.addEventListener("focus", atualizar);
    document.addEventListener("visibilitychange", atualizar);

    return () => {
      window.clearInterval(intervalo);
      window.removeEventListener("focus", atualizar);
      document.removeEventListener("visibilitychange", atualizar);
    };
  }, [terminaEm, habilitado]);

  useEffect(() => {
    if (!aberto) return;

    const fecharFora = (event: PointerEvent) => {
      if (!painelRef.current?.contains(event.target as Node)) {
        setAberto(false);
      }
    };

    const fecharEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAberto(false);
        botaoRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", fecharFora);
    document.addEventListener("keydown", fecharEscape);

    return () => {
      document.removeEventListener("pointerdown", fecharFora);
      document.removeEventListener("keydown", fecharEscape);
    };
  }, [aberto]);

  return (
    <div ref={painelRef} className="relative shrink-0">
      <div
        className={`flex h-12 overflow-hidden rounded-xl border ${
          emPausa
            ? "border-amber-300 bg-amber-50 text-amber-800"
            : "border-emerald-200 bg-emerald-50 text-emerald-800"
        }`}
      >
        <button
          type="button"
          disabled={!habilitado || !podeConfigurar}
          aria-label={
            emPausa
              ? `Encerrar pausa: ${tempoPausa} restantes`
              : `Iniciar pausa de ${duracao} segundos`
          }
          title={emPausa ? "Encerrar pausa" : "Iniciar pausa"}
          onClick={() => {
            setAberto(false);
            setTerminou(false);

            if (emPausa) {
              setTerminaEm(null);
              setRestante(0);
              return;
            }

            if (!habilitado || !podeConfigurar) return;

            setRestante(duracao);
            setTerminaEm(Date.now() + duracao * 1000);
          }}
          className="inline-flex items-center justify-center gap-2 px-3 text-sm font-semibold transition hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Timer className="h-4 w-4" />

          <span
            className="font-mono tabular-nums"
            role="timer"
            aria-label="Tempo da pausa"
          >
            {emPausa
              ? tempoPausa
              : formatarTempo(duracao)}
          </span>
        </button>

        <button
          ref={botaoRef}
          type="button"
          disabled={!podeConfigurar || emPausa}
          onClick={() => setAberto((valor) => !valor)}
          aria-label="Escolher duração da pausa"
          aria-expanded={aberto}
          aria-controls={opcoesId}
          className={`absolute right-0 z-50 w-36 overflow-hidden rounded-xl border border-emerald-100 bg-white p-1 shadow-lg ${
            posicaoMenu === "abaixo"
                ? "top-full mt-2"
                : "bottom-full mb-2"
            }`}
        >
          <ChevronUp
            className={`h-4 w-4 transition-transform ${
              aberto ? "rotate-180" : ""
            }`}
          />
        </button>
      </div>

      {aberto && podeConfigurar && !emPausa && (
        <div
          id={opcoesId}
          role="group"
          aria-label="Duração da pausa"
          className="
            inline-flex
            h-12
            w-10
            shrink-0
            items-center
            justify-center
            border-l
            border-emerald-200
            bg-emerald-50
            text-emerald-800
            hover:bg-emerald-100
            disabled:cursor-not-allowed
            disabled:opacity-50
            "
        >
          {PAUSA_OPCOES.map((opcao) => (
            <button
              key={opcao.segundos}
              type="button"
              aria-pressed={duracao === opcao.segundos}
              onClick={() => {
                setDuracao(opcao.segundos);
                setTerminou(false);
                setAberto(false);
                botaoRef.current?.focus();
              }}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-semibold ${
                duracao === opcao.segundos
                  ? "bg-emerald-50 text-emerald-800"
                  : "text-gray-600 hover:bg-gray-50"
              }`}
            >
              <span>{opcao.label}</span>

              {duracao === opcao.segundos && (
                <CircleCheck className="h-4 w-4" />
              )}
            </button>
          ))}
        </div>
      )}

      <span role="status" className="sr-only">
        {terminou
          ? "Pausa concluída. Você pode continuar os exercícios."
          : ""}
      </span>
    </div>
  );
}