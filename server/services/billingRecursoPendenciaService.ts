export const MOTIVOS_PENDENCIA_EVENTO = [
  "BILLING_EVENT_CAPACITY_EXCEEDED",
  "BILLING_EVENT_UNAVAILABLE",
  "BILLING_EVENT_DUPLICATE_ACCESS",
] as const;

export const MOTIVOS_PENDENCIA_LIVE = [
  "BILLING_LIVE_CAPACITY_EXCEEDED",
  "BILLING_LIVE_UNAVAILABLE",
  "BILLING_LIVE_DUPLICATE_ACCESS",
] as const;

export type MotivoPendenciaEvento =
  typeof MOTIVOS_PENDENCIA_EVENTO[number];

export type MotivoPendenciaLive =
  typeof MOTIVOS_PENDENCIA_LIVE[number];

export type MotivoPendenciaFinanceira =
  | MotivoPendenciaEvento
  | MotivoPendenciaLive;

export type DadosRecursoPendencia = {
  eventoId: string | null;
  aulaAoVivoId: string | null;
  motivo: string;
};

export type RecursoPendencia =
  | {
      tipo: "EVENTO";
      id: string;
      plano: string;
      motivo: MotivoPendenciaEvento;
    }
  | {
      tipo: "AULA_AO_VIVO";
      id: string;
      plano: string;
      motivo: MotivoPendenciaLive;
    };

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function identificarRecursoPendencia(
  pendencia: DadosRecursoPendencia
): RecursoPendencia | null {
  const eventoId = pendencia.eventoId;
  const aulaId = pendencia.aulaAoVivoId;

  if (
    eventoId !== null &&
    aulaId === null &&
    UUID.test(eventoId) &&
    MOTIVOS_PENDENCIA_EVENTO.some(
      motivo => motivo === pendencia.motivo
    )
  ) {
    return {
      tipo: "EVENTO",
      id: eventoId,
      plano: `EVENTO:${eventoId}`,
      motivo:
        pendencia.motivo as MotivoPendenciaEvento,
    };
  }

  if (
    aulaId !== null &&
    eventoId === null &&
    UUID.test(aulaId) &&
    MOTIVOS_PENDENCIA_LIVE.some(
      motivo => motivo === pendencia.motivo
    )
  ) {
    return {
      tipo: "AULA_AO_VIVO",
      id: aulaId,
      plano: `AULA_AO_VIVO:${aulaId}`,
      motivo:
        pendencia.motivo as MotivoPendenciaLive,
    };
  }

  return null;
}

export function pendenciaCorrespondeAoPagamento(
  pendencia: DadosRecursoPendencia,
  plano: string
): boolean {
  const recurso =
    identificarRecursoPendencia(pendencia);

  return (
    recurso !== null &&
    recurso.plano === plano
  );
}