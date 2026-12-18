import { useEffect, useRef, useState } from "react";

type Chave = "dia" | "mes" | "ano" | "hora" | "minuto";
type Partes = Record<Chave, string>;

const CAMPOS: readonly { chave: Chave; tamanho: number; placeholder: string }[] = [
  { chave: "dia", tamanho: 2, placeholder: "DD" },
  { chave: "mes", tamanho: 2, placeholder: "MM" },
  { chave: "ano", tamanho: 4, placeholder: "AAAA" },
  { chave: "hora", tamanho: 2, placeholder: "HH" },
  { chave: "minuto", tamanho: 2, placeholder: "MM" },
];
const VAZIO: Partes = { dia: "", mes: "", ano: "", hora: "", minuto: "" };
const LIMITE = "2050-12-31T23:59";

function decompor(valor: string): Partes {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(valor);
  return m
    ? { ano: m[1], mes: m[2], dia: m[3], hora: m[4], minuto: m[5] }
    : { ...VAZIO };
}

function montar(partes: Partes): string | null {
  const { ano, mes, dia, hora, minuto } = partes;
  if (
    ano.length !== 4 || mes.length !== 2 || dia.length !== 2 ||
    hora.length !== 2 || minuto.length !== 2
  ) return null;

  const y = Number(ano);
  const m = Number(mes);
  const d = Number(dia);
  const h = Number(hora);
  const mm = Number(minuto);
  const data = new Date(Date.UTC(y, m - 1, d));

  if (
    y < 1000 || y > 2050 ||
    data.getUTCFullYear() !== y ||
    data.getUTCMonth() !== m - 1 ||
    data.getUTCDate() !== d ||
    h > 23 || mm > 59
  ) return null;

  return `${ano}-${mes}-${dia}T${hora}:${minuto}`;
}

export type DataHoraQuatroDigitosProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
};

/**
 * Digitação sequencial DD/MM/AAAA HH:mm, com avanço automático.
 * Emite YYYY-MM-DDTHH:mm quando válida, "" quando inteiramente vazia,
 * e INVALID_DATE quando parcialmente preenchida/inválida/fora dos limites.
 */
export default function DataHoraQuatroDigitos({
  label, value, onChange, min, max = LIMITE, required, disabled,
}: DataHoraQuatroDigitosProps) {
  const [partes, setPartes] = useState<Partes>(() => decompor(value));
  const [erro, setErro] = useState("");
  const ultimoEmitido = useRef(value);
  const camposRef = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (value !== ultimoEmitido.current) {
      setPartes(decompor(value));
      setErro("");
      ultimoEmitido.current = value;
    }
  }, [value]);

  function atualizar(novas: Partes) {
    setPartes(novas);
    const vazio = CAMPOS.every(({ chave }) => novas[chave] === "");
    const data = montar(novas);
    let emitido: string;

    if (vazio) {
      emitido = "";
      setErro("");
    } else if (!data) {
      emitido = "INVALID_DATE";
      setErro("Complete uma data válida no futuro com ano de quatro dígitos.");
    } else if ((min && data < min) || data > max) {
      emitido = "INVALID_DATE";
      setErro(`A data precisa estar no período permitido (até ${max.slice(0, 4)}) e depois da data de hoje.` );
    } else {
      emitido = data;
      setErro("");
    }

    ultimoEmitido.current = emitido;
    onChange(emitido);
  }

  function focar(indice: number) {
    const campo = camposRef.current[indice];
    if (!campo) return;
    campo.focus();
    campo.select();
  }

  function preencherSequencia(digitos: string) {
    if (!/^\d{12}$/.test(digitos)) return false;
    atualizar({
      dia: digitos.slice(0, 2),
      mes: digitos.slice(2, 4),
      ano: digitos.slice(4, 8),
      hora: digitos.slice(8, 10),
      minuto: digitos.slice(10, 12),
    });
    focar(4);
    return true;
  }

  function inputParte(chave: Chave, indice: number, tamanho: number, placeholder: string) {
    return (
      <input
        ref={(elemento) => { camposRef.current[indice] = elemento; }}
        aria-label={`${label} - ${placeholder}`}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        maxLength={tamanho}
        placeholder={placeholder}
        disabled={disabled}
        value={partes[chave]}
        onChange={(e) => {
          const digitado = e.currentTarget.value.replace(/\D/g, "");
          // Suporta preenchimento automático/colagem de 12 dígitos no campo Dia.
          if (indice === 0 && preencherSequencia(digitado)) return;
          const limpo = digitado.slice(0, tamanho);
          atualizar({ ...partes, [chave]: limpo });
          if (limpo.length === tamanho && indice < CAMPOS.length - 1) {
            focar(indice + 1);
          }
        }}
        onPaste={(e) => {
          if (indice !== 0) return;
          const digitado = e.clipboardData.getData("text").replace(/\D/g, "");
          if (/^\d{12}$/.test(digitado)) {
            e.preventDefault();
            preencherSequencia(digitado);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Backspace" && !e.currentTarget.value && indice > 0) {
            e.preventDefault();
            focar(indice - 1);
          }
          if (e.key === "ArrowRight" && e.currentTarget.selectionStart === e.currentTarget.value.length && indice < 4) {
            focar(indice + 1);
          }
        }}
        className={`rounded-md border border-slate-300 bg-white px-1 py-2 text-center text-sm text-green-950 outline-offset-1 focus:border-green-600 disabled:opacity-60 ${chave === "ano" ? "w-16" : "w-11"}`}
      />
    );
  }

  const calendarioValor = montar(partes)?.slice(0, 10) ?? "";

  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <span className="font-medium text-green-950">
        {label}{required ? "*" : ""}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {inputParte("dia", 0, 2, "DD")}
        <span aria-hidden="true">/</span>
        {inputParte("mes", 1, 2, "MM")}
        <span aria-hidden="true">/</span>
        {inputParte("ano", 2, 4, "AAAA")}
        <span className="px-0.5">às</span>
        {inputParte("hora", 3, 2, "HH")}
        <span aria-hidden="true">:</span>
        {inputParte("minuto", 4, 2, "MM")}
      </div>
      <label className="flex min-w-0 items-center gap-2 text-xs text-green-900">
        <span>Calendário</span>
        <input
          aria-label={`Escolher data no calendário: ${label}`}
          type="date"
          disabled={disabled}
          value={calendarioValor}
          min={min?.slice(0, 10)}
          max={max.slice(0, 10)}
          onChange={(e) => {
            if (!e.target.value) return;
            const [ano, mes, dia] = e.target.value.split("-");
            atualizar({
              ...partes, ano, mes, dia,
              hora: partes.hora || "00",
              minuto: partes.minuto || "00",
            });
          }}
          className="w-36 min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-green-900"
        />
      </label>
      {erro && <span role="alert" className="text-xs text-red-600">{erro}</span>}
    </div>
  );
}