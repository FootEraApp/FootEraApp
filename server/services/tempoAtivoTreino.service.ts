export type EstadoTempoAtivo = {
  tempoAtivoAcumuladoMs: bigint;
  tempoAtivoDesde: Date | null;
};

export function calcularTempoAtivoMs(
  estado: EstadoTempoAtivo,
  agora: Date = new Date()
): bigint {
  const acumulado = estado.tempoAtivoAcumuladoMs;

  if (!estado.tempoAtivoDesde) {
    return acumulado;
  }

  const diferenca = Math.max(
    0,
    agora.getTime() - estado.tempoAtivoDesde.getTime()
  );

  return acumulado + BigInt(diferenca);
}

export function calcularDuracaoSegundos(
  estado: EstadoTempoAtivo,
  agora: Date = new Date()
): number {
  return Number(
    calcularTempoAtivoMs(estado, agora) / 1000n
  );
}

export function prepararPausa(
  estado: EstadoTempoAtivo,
  agora: Date = new Date()
): EstadoTempoAtivo {
  return {
    tempoAtivoAcumuladoMs: calcularTempoAtivoMs(
      estado,
      agora
    ),
    tempoAtivoDesde: null,
  };
}

export function prepararRetomada(
  estado: EstadoTempoAtivo,
  agora: Date = new Date()
): EstadoTempoAtivo {
  return {
    tempoAtivoAcumuladoMs:
      estado.tempoAtivoAcumuladoMs,

    tempoAtivoDesde:
      estado.tempoAtivoDesde ?? agora,
  };
}