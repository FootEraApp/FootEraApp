
export function readToken(): string | null {
  const token = (
    localStorage.getItem("token") ||
    sessionStorage.getItem("token") ||
    ""
  ).trim();

  if (
    !token ||
    token === "null" ||
    token === "undefined"
  ) {
    return null;
  }

  return token;
}

export function readUserId(): string | null {
  const id = (
    localStorage.getItem("usuarioId") ||
    sessionStorage.getItem("usuarioId") ||
    ""
  ).trim();

  return id && id !== "null" && id !== "undefined"
    ? id
    : null;
}