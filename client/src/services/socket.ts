import {
  io,
} from "socket.io-client";
import {
  API,
} from "../config.js";

function readStoredToken() {
  return (
    localStorage.getItem(
      "token"
    ) ||
    sessionStorage.getItem(
      "token"
    ) ||
    ""
  );
}

const initialToken =
  readStoredToken();

const socket =
  io(API.BASE_URL, {
    auth: initialToken
      ? {
          token:
            initialToken,
        }
      : {},

    transports: [
      "websocket",
    ],

    /*
     * Visitante não precisa
     * abrir Socket.
     */
    autoConnect:
      Boolean(initialToken),
  });

function clearPresenceTimer() {
  const timer =
    (socket as any)
      .__presenceTimer;

  if (timer) {
    clearInterval(timer);

    (socket as any)
      .__presenceTimer =
      null;
  }
}

socket.on(
  "connect",
  () => {
    clearPresenceTimer();

    socket.emit(
      "presence:ping"
    );

    const timer =
      setInterval(() => {
        socket.emit(
          "presence:ping"
        );
      }, 25_000);

    (socket as any)
      .__presenceTimer =
      timer;
  }
);

socket.on(
  "disconnect",
  (reason) => {
    clearPresenceTimer();

    if (
      reason === "io server disconnect"
    ) {
      window.dispatchEvent(
        new CustomEvent(
          "footera:socket-auth-invalidated"
        )
      );
    }
  }
);

export function syncSocketAuth(
  token?: string | null
) {
  const nextToken =
    String(
      token ??
      readStoredToken() ??
      ""
    ).trim();

  if (!nextToken) {
    clearPresenceTimer();

    socket.auth = {};

    // Cancela tambem tentativas
    // de reconexao em andamento.

    socket.disconnect();

    return;
  }

  const authAtual =
    socket.auth as {
      token?: string;
    };

  if (
    socket.active &&
    authAtual.token === nextToken
  ) {
    return;
  }

  clearPresenceTimer();

  socket.disconnect();

  socket.auth = {
    token: nextToken,
  };

  socket.connect();
}

export function syncSocketContext() {
  const token =
    readStoredToken();

  if (!token) {
    syncSocketAuth("");
    return;
  }

  clearPresenceTimer();

  socket.disconnect();

  socket.auth = {
    token,
  };

  socket.connect();
}

window.addEventListener(
  "footera:auth-changed",
  (event) => {
    const detalhe =
      (
        event as CustomEvent<{
          contextChanged?: boolean;
        }>
      ).detail;

    if (
      detalhe?.contextChanged === true
    ) {
      syncSocketContext();
      return;
    }

    syncSocketAuth(
      readStoredToken()
    );
  }
);

window.addEventListener(
  "storage",
  (event) => {
    if (
      event.key === null ||
      event.key === "token" ||
      event.key === "usuarioId"
    ) {
      syncSocketAuth(
        readStoredToken()
      );
    }
  }
);

export default socket;