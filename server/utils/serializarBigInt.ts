export function serializarBigInt<T>(valor: T): unknown {
  return JSON.parse(
    JSON.stringify(valor, (_chave, item) =>
      typeof item === "bigint"
        ? item.toString()
        : item
    )
  );
}