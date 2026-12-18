import {
  EventoTipo,
} from "@prisma/client";

const TIPOS_CONVOCAVEIS =
  new Set<string>([
    EventoTipo.TORNEIO,
    EventoTipo.COPA,
    EventoTipo.LIGA,
    EventoTipo.AMISTOSO,
    EventoTipo.TREINO_ABERTO,
  ]);

export function tipoEventoPermiteConvocacao(
  tipo: unknown
): boolean {
  return TIPOS_CONVOCAVEIS.has(
    String(tipo ?? "")
      .trim()
      .toUpperCase()
  );
}