const TIPOS_CONVOCAVEIS = new Set<string>([
  "TORNEIO",
  "COPA",
  "LIGA",
  "AMISTOSO",
  "TREINO_ABERTO",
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