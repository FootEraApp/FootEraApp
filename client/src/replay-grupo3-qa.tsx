import React, {
  useState,
  useEffect,
} from "react";
import "./index.css";
import {
  createRoot,
} from "react-dom/client";
import ReplayPrivadoPlayer from
  "./components/learning/ReplayPrivadoPlayer.js";
import {
  API,
} from "./config.js";

const QA_AULA_KEY =
  "footera:grupo3:qa:aula";

const QA_TOKEN_KEY =
  "footera:grupo3:qa:token";

const QA_INICIADO_KEY =
  "footera:grupo3:qa:iniciado";

const QA_LOCAL =
  import.meta.env.DEV &&
  (
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1"
  ) &&
  (
    API.BASE_URL === "http://127.0.0.1:3011" ||
    API.BASE_URL === "http://localhost:3011"
  );

function ReplayQa() {
  const [aulaId, setAulaId] =
  useState(() =>
    QA_LOCAL
      ? sessionStorage.getItem(
          QA_AULA_KEY
        ) ?? ""
      : ""
  );

const [token, setToken] =
  useState(() =>
    QA_LOCAL
      ? sessionStorage.getItem(
          QA_TOKEN_KEY
        ) ?? ""
      : ""
  );

const [iniciado, setIniciado] =
  useState(() =>
    QA_LOCAL &&

    sessionStorage.getItem(
      QA_INICIADO_KEY
    ) === "true" &&

    Boolean(
      sessionStorage.getItem(
        QA_AULA_KEY
      )
    ) &&

    Boolean(
      sessionStorage.getItem(
        QA_TOKEN_KEY
      )
    )
  );

  const [acesso, setAcesso] =
    useState(true);

  const [conclusao, setConclusao] =
    useState(false);

  useEffect(() => {
    if (!QA_LOCAL) {
        return;
    }

    if (iniciado && aulaId && token && acesso) {
        sessionStorage.setItem(
        QA_AULA_KEY,
        aulaId,
        );

        sessionStorage.setItem(
        QA_TOKEN_KEY,
        token,
        );

        sessionStorage.setItem(
        QA_INICIADO_KEY,
        "true",
        );

    } else {
        sessionStorage.removeItem(
        QA_AULA_KEY
        );

        sessionStorage.removeItem(
        QA_TOKEN_KEY
        );

        sessionStorage.removeItem(
        QA_INICIADO_KEY
        );
    }

    }, [
    aulaId,
    token,
    iniciado,
    acesso,
    ]);

  if (!import.meta.env.DEV) {
  return null;
}

if (!QA_LOCAL) {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="mb-4 text-xl font-bold">
        Homologação Replay Grupo 3
      </h1>

      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
        <p className="font-bold">
          Ambiente de homologação incorreto.
        </p>

        <p className="mt-2 text-sm">
          Inicie o Vite dentro da pasta client
          utilizando a API local da porta 3011.
        </p>

        <p className="mt-2 break-all text-sm">
          API atual: {API.BASE_URL}
        </p>

        <p className="mt-2 text-sm">
          API esperada: http://127.0.0.1:3011
        </p>
      </div>
    </main>
  );
}

  return (
    <main
      style={{
        maxWidth: 900,
        margin: "30px auto",
        padding: 20,
      }}
    >
      <h1>
        Homologação Replay Grupo 3
      </h1>

      {!iniciado ? (
        <>
          <input
            placeholder="ID da aula QA"
            value={aulaId}
            onChange={e =>
              setAulaId(e.target.value)
            }
            style={{
              display: "block",
              width: "100%",
              marginBottom: 12,
            }}
          />

          <input
            type="password"
            placeholder="Token temporário QA"
            value={token}
            onChange={e =>
              setToken(e.target.value)
            }
            style={{
              display: "block",
              width: "100%",
              marginBottom: 12,
            }}
          />

          <button
            disabled={!aulaId || !token}
            onClick={() => {
              setAcesso(true);
              setIniciado(true);
            }}
          >
            Iniciar homologação
          </button>
        </>
      ) : (
        <>
          <div
            style={{
                width: "100%",
                minWidth: 0,
            }}
            >
            <ReplayPrivadoPlayer
              aulaId={aulaId}
              token={token}
              acessoValido={() => acesso}
              onConcluido={async () => {
                setConclusao(true);
                return true;
              }}
              onAcessoPerdido={() => {
                setAcesso(false);
              }}
            />
          </div>

          <button
            onClick={() => {
              setAcesso(false);
            }}
            style={{ marginTop: 20 }}
          >
            Simular perda de acesso
          </button>

          <button
            onClick={() => {
              setIniciado(false);
              setConclusao(false);
            }}
            style={{ marginLeft: 15 }}
          >
            Fechar player
          </button>

          <button
            type="button"
            onClick={() => {
                sessionStorage.removeItem(
                QA_AULA_KEY
                );

                sessionStorage.removeItem(
                QA_TOKEN_KEY
                );

                sessionStorage.removeItem(
                QA_INICIADO_KEY
                );

                setIniciado(false);
                setAulaId("");
                setToken("");
                setConclusao(false);
                setAcesso(false);
            }}
            style={{
                marginLeft: 15,
                color: "#b91c1c",
            }}
            >
            Limpar sessão QA
            </button>

          <p>
            Acesso local:
            {" "}
            {acesso ? "Ativo" : "Revogado"}
          </p>

          <p>
            Callback de conclusão:
            {" "}
            {conclusao ? "Confirmado" : "Pendente"}
          </p>
        </>
      )}
    </main>
  );
}

createRoot(
  document.getElementById("root")!
).render(
  <ReplayQa />
);