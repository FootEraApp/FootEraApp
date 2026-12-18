// client/src/context/UserContext
import React, {
  createContext,
  useCallback,
  useEffect,
  useState,
  useRef,
} from "react";
import axios from "axios";
import { API } from "../config.js";
import {
  applyActiveContextSession,
  applyAuthSession,
  clearAuthSession,
  type ActiveContextSession,
  readAuthSessionSnapshot,
  clearActiveContextSession,
} from "../utils/authSession.js";
import socket from "../services/socket.js";

export interface User {
  id: string | number;
  name: string;
  username: string;
  age?: number;
  position?: string;
  team?: string;
  avatar?: string;
}

export interface Score {
  total: number;
  performance: number;
  discipline: number;
  responsibility: number;
}

export type AppPermission =
  | "CRIAR_TREINO"
  | "GERENCIAR_TURMA"
  | "GERENCIAR_ORGANIZACAO"
  | "CRIAR_EVENTO"
  | "CRIAR_AULA_AO_VIVO"
  | "PUBLICAR_METODOLOGIA"
  | "VER_ADMIN";

export type PermissionMap =
  Record<AppPermission, boolean>;

const EMPTY_PERMISSIONS: PermissionMap = {
  CRIAR_TREINO: false,
  GERENCIAR_TURMA: false,
  GERENCIAR_ORGANIZACAO: false,
  CRIAR_EVENTO: false,
  PUBLICAR_METODOLOGIA: false,
  VER_ADMIN: false,
  CRIAR_AULA_AO_VIVO: false,
};

export interface UserContextType {
  user: User | null;
  score: Score | null;
  isLoading: boolean;
  isLoggedIn: boolean;
  login: (
    username: string,
    password: string
  ) => Promise<void>;
  logout: () => void;
  setUser?: React.Dispatch<
    React.SetStateAction<User | null>
  >;
  setIsLoading?: React.Dispatch<
    React.SetStateAction<boolean>
  >;
  permissions: PermissionMap;
  permissionsLoading: boolean;
  can: (
    permission: AppPermission
  ) => boolean;
  refreshPermissions:
    () => Promise<void>;
  activeContext:
    ActiveContextSession | null;
  activeTipoUsuario:
    string | null;
  activeTipoUsuarioId:
    string | null;
  activeOrganizationId:
    string | null;
  isOrganizationContext:
    boolean;
  contexts:
    ActiveContextSession[];
  contextsLoading:
    boolean;
  refreshActiveContexts:
    () => Promise<void>;
  switchActiveContext:
    (
      contextKey: string
    ) => Promise<void>;
}

export const UserContext =
  createContext<UserContextType | undefined>(
    undefined
  );

function readStoredSessionUser():
  User | null {
  const session =
    readAuthSessionSnapshot();

  if (
    !session.token ||
    !session.usuarioId
  ) {
    return null;
  }

  return {
    id:
      session.usuarioId,

    name:
      session.nomeUsuario ||
      "Usuário FootEra",

    username:
      session.nomeUsuario,
  };
}

export function UserProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [user, setUser] =
    useState<User | null>(
      () => readStoredSessionUser()
    );

  const [score, setScore] =
    useState<Score | null>(null);

  const [isLoading, setIsLoading] =
    useState(false);

  const [
    permissions,
    setPermissions,
  ] = useState<PermissionMap>({
    ...EMPTY_PERMISSIONS,
  });

  const [
    activeContext,
    setActiveContext,
  ] =
    useState<
      ActiveContextSession |
      null
    >(
      () =>
        readAuthSessionSnapshot()
          .activeContext
    );

  const [
    contexts,
    setContexts,
  ] =
    useState<
      ActiveContextSession[]
    >([]);

  const [
    contextsLoading,
    setContextsLoading,
  ] =
    useState(false);

  const [
    permissionsLoading,
    setPermissionsLoading,
  ] = useState(false);

  const requisicaoPermissoesRef =
    useRef(0);

  const requisicaoContextosRef =
    useRef(0);

  const trocaContextoEmAndamentoRef =
    useRef(false);

  const refreshPermissions =
    useCallback(
      async () => {
        const requisicao = ++requisicaoPermissoesRef.current;

        const token =
          readAuthSessionSnapshot()
            .token;

        const contextoInicial =
          readAuthSessionSnapshot()
            .activeContext?.key ?? null;

        function requisicaoContinuaValida() {
          const atual =
            readAuthSessionSnapshot();

          return (
            requisicao ===
              requisicaoPermissoesRef.current &&

            token === atual.token &&

            contextoInicial ===
              (atual.activeContext?.key ?? null)
          );
        }

        if (
          !token ||
          readAuthSessionSnapshot().somenteGestaoConta
        ) {
          setPermissions({
            ...EMPTY_PERMISSIONS,
          });

          setPermissionsLoading(
            false
          );

          return;
        }

        try {
          setPermissionsLoading(
            true
          );

          const response =
            await axios.get(
              `${API.BASE_URL}/api/permissoes/me`,
              {
                headers: {
                  Authorization:
                    `Bearer ${token}`,
                },
              }
            );

          if (!requisicaoContinuaValida()) {
            return;
          }

          setPermissions({
            ...EMPTY_PERMISSIONS,
            ...(response.data
              ?.permissions ?? {}),
          });
        } catch (error: any) {
          if (!requisicaoContinuaValida()) {
            return;
          }

          const semContexto =
            error?.response?.status === 403 &&
            error?.response?.data?.code === "NO_ACTIVE_CONTEXT";

          if (!semContexto) {
            console.error(
              "[UserContext] Erro ao carregar permissões:",
              error,
            );
          }

          setPermissions({ ...EMPTY_PERMISSIONS });
        } finally {
          if (
            requisicao ===
              requisicaoPermissoesRef.current
          ) {
            setPermissionsLoading(false);
          }
        }
      },
      []
    );


  const can =
    useCallback(
      (
        permission:
          AppPermission
      ) => {
        if (
          trocaContextoEmAndamentoRef.current ||
          contextsLoading ||
          permissionsLoading
        ) {
          return false;
        }

        return permissions[permission] === true;
      },
      [
        permissions,
        contextsLoading,
        permissionsLoading,
      ]
    );

  const syncSession =
    useCallback(() => {
      setUser(
        readStoredSessionUser()
      );
    }, []);

  const refreshActiveContexts =
    useCallback(
      async () => {
        const requisicao = ++requisicaoContextosRef.current;

        const token =
          readAuthSessionSnapshot()
            .token;

        function requisicaoContinuaValida() {
          return (
            requisicao ===
              requisicaoContextosRef.current &&

            token ===
              readAuthSessionSnapshot().token
          );
        }

        if (
          !token ||
          readAuthSessionSnapshot().somenteGestaoConta
        ) {
          clearActiveContextSession();

          setActiveContext(null);
          setContexts([]);
          setContextsLoading(false);

          return;
        }

        try {
          setContextsLoading(
            true
          );

          const {
            data,
          } =
            await axios.get(
              `${API.BASE_URL}/api/usuarios/me/contextos`,
              {
                headers: {
                  Authorization:
                    `Bearer ${token}`,
                },
              }
            );

          if (!requisicaoContinuaValida()) {
            return;
          }

          const items =
            Array.isArray(
              data?.contexts
            )
              ? data.contexts
              : [];

          const active =
            data?.activeContext ??
            null;

          setContexts(
            items
          );

          setActiveContext(
            active
          );

          if (active) {
            applyActiveContextSession(active, {
              notify: false,
            });
          } else {
            clearActiveContextSession();
          }

        } catch (error: any) {
          if (!requisicaoContinuaValida()) {
            return;
          }

          const semContexto =
            error?.response?.status === 403 &&
            error?.response?.data?.code === "NO_ACTIVE_CONTEXT";

          if (semContexto) {
            clearActiveContextSession();
            setPermissions({ ...EMPTY_PERMISSIONS });
            setActiveContext(null);
            setContexts([]);
            return;
          }

          console.error(
            "[UserContext] Erro ao carregar contextos:",
            error,
          );

          setActiveContext(null);
          setContexts([]);
        } finally {
          if (
            requisicao ===
              requisicaoContextosRef.current
          ) {
            setContextsLoading(false);
          }
        }
      },
      []
    );

  const switchActiveContext =
    useCallback(
      async (
        contextKey:
          string
      ) => {
        const token =
          readAuthSessionSnapshot()
            .token;

        if (!token) {
          throw new Error(
            "Usuário não autenticado."
          );
        }

        if (trocaContextoEmAndamentoRef.current) {
          throw new Error(
            "Já existe uma troca de perfil em andamento."
          );
        }

        trocaContextoEmAndamentoRef.current =
          true;

        setContextsLoading(true);
        setPermissionsLoading(true);

        try {

        const {
          data,
        } =
          await axios.patch(
            `${API.BASE_URL}/api/usuarios/me/contexto-ativo`,
            {
              contextKey,
            },
            {
              headers: {
                Authorization:
                  `Bearer ${token}`,
              },
            }
          );

        if (
          token !==
          readAuthSessionSnapshot().token
        ) {
          throw new Error(
            "A sessão foi alterada durante a troca de perfil."
          );
        }

        const active =
          data?.activeContext ??
          null;

        if (!active) {
          throw new Error(
            "O servidor não retornou o contexto ativo."
          );
        }

        requisicaoPermissoesRef.current += 1;
        requisicaoContextosRef.current += 1;

        setActiveContext(
          active
        );

        applyActiveContextSession(
          active,
          {
            notify:
              false,
          }
        );

        setPermissions({
          ...EMPTY_PERMISSIONS,
        });

        window.dispatchEvent(
          new CustomEvent(
            "footera:auth-changed",
            {
              detail: {
                authenticated: true,
                contextChanged: true,
              },
            }
          )
        );

        await refreshActiveContexts();
        await refreshPermissions();

        } finally {
          trocaContextoEmAndamentoRef.current =
            false;

          setContextsLoading(false);
          setPermissionsLoading(false);
        }
      },
      [
        refreshPermissions,
        refreshActiveContexts,
        syncSession,
      ]
    );

  useEffect(() => {
    syncSession();

    void refreshActiveContexts()
      .then(() => refreshPermissions());

    const onAuthChanged =
      () => {
        requisicaoPermissoesRef.current += 1;
        requisicaoContextosRef.current += 1;

        setPermissions({
          ...EMPTY_PERMISSIONS,
        });

        syncSession();

        void refreshActiveContexts()
          .then(() => refreshPermissions());
      };

    window.addEventListener(
      "footera:auth-changed",
      onAuthChanged
    );

    return () => {
      window.removeEventListener(
        "footera:auth-changed",
        onAuthChanged
      );
    };
  }, [
    syncSession,
    refreshPermissions,
    refreshActiveContexts,
  ]);

  useEffect(() => {
    const onContextSynced =
      (
        payload?: {
          activeContextKey?:
            string;

          activeContextKind?:
            "PERSONAL" |
            "ORGANIZATION";

          organizationId?:
            string | null;
        }
      ) => {
        const nextContextKey =
          String(
            payload
              ?.activeContextKey ??
            ""
          ).trim();

        if (!nextContextKey) {
          return;
        }

        /*
        * O servidor já alterou o
        * ActiveContext da conta.
        *
        * Esta aba apenas atualiza
        * seu estado React/storage
        * a partir do backend.
        */
        syncSession();

        void Promise.all([
          refreshPermissions(),
          refreshActiveContexts(),
        ]);
      };

    socket.on(
      "context:synced",
      onContextSynced
    );

    return () => {
      socket.off(
        "context:synced",
        onContextSynced
      );
    };
  }, [
    syncSession,
    refreshPermissions,
    refreshActiveContexts,
  ]);

  const login = async (
    username: string,
    password: string
  ) => {
    setIsLoading(true);

    try {
      const resp = await axios.post(
        `${API.BASE_URL}/api/auth/login`,
        {
          nomeDeUsuario: username,
          senha: password,
        }
      );

      applyAuthSession(
        resp.data ?? {},
        {
          lembrar: false,
        }
      );

      syncSession();
      await Promise.all([
        refreshPermissions(),
        refreshActiveContexts(),
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const logout =
    useCallback(() => {
      clearAuthSession();
      setActiveContext(
        null
      );

      setContexts([]);
      setContextsLoading(
        false
      );
      setUser(null);
      setScore(null);
      setPermissions({
        ...EMPTY_PERMISSIONS,
      });

      setPermissionsLoading(
        false
      );

      if (
        typeof window !==
        "undefined"
      ) {
        window.dispatchEvent(
          new CustomEvent(
            "footera:auth-changed",
            {
              detail: {
                authenticated: false,
              },
            }
          )
        );
      }
    }, []);

  const activeTipoUsuario =
    activeContext
      ?.tipoUsuario ??
    null;

  const activeTipoUsuarioId =
    activeContext
      ?.tipoUsuarioId ??
    null;

  const activeOrganizationId =
    activeContext
      ?.organizationId ??
    null;

  const isOrganizationContext =
    activeContext
      ?.kind ===
    "ORGANIZATION";

  return (
    <UserContext.Provider
      value={{
        user,
        score,
        isLoading,
        isLoggedIn: !!user,
        login,
        logout,
        setUser,
        setIsLoading,
        activeContext,
        contexts,
        contextsLoading,
        refreshActiveContexts,
        switchActiveContext,
        permissions,
        permissionsLoading,
        can,
        refreshPermissions,
        activeTipoUsuario,
        activeTipoUsuarioId,
        activeOrganizationId,
        isOrganizationContext,
      }}
    >
      {children}
    </UserContext.Provider>
  );
}