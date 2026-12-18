import { Server } from "socket.io";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma } from "./prisma.js";
import { podeVerPresenca } from "./utils/privacy.js";
import {
  getActiveContext,
} from "./services/activeContext.js";

let io: Server;

const ONLINE_TTL_MS = 45_000; 

async function touchSeen(userId: string, extra?: { login?: boolean; logout?: boolean }) {
  const data: any = { lastSeenAt: new Date() };
  if (extra?.login) data.lastLoginAt = new Date();
  if (extra?.logout) data.lastLogoutAt = new Date();

  try {
    await prisma.usuario.update({ where: { id: userId }, data });
  } catch (e) {
    console.error("[SOCKET] touchSeen failed", userId, e);
  }
}

export function setupSocket(server: http.Server) {
  io = new Server(server, {
    cors: {
      origin: [
      "http://localhost",
      "https://localhost",
      "http://localhost:5173",
      "http://10.0.2.2:5173",
      "https://footera.app.br",
      "https://www.footera.app.br",
    ],
    credentials: true,
      methods: ["GET", "POST"],
    },
  });

  io.use(
    async (
      socket,
      next
    ) => {
      try {
        const token =
          (
            socket.handshake
              .auth as any
          )?.token ||
          (
            socket.handshake
              .query as any
          )?.token;

        if (!token) {
          return next(
            new Error(
              "NO_TOKEN"
            )
          );
        }

        const secret =
          process.env
            .JWT_SECRET;

        if (!secret) {
          console.error(
            "[SOCKET] JWT_SECRET não configurado."
          );

          return next(
            new Error(
              "SERVER_AUTH_ERROR"
            )
          );
        }

        const payload =
          jwt.verify(
            String(token),
            secret
          ) as any;

        const userId =
          String(
            payload?.id ??
            payload?.sub ??
            payload?.userId ??
            ""
          ).trim();

        if (!userId) {
          return next(
            new Error(
              "NO_USER"
            )
          );
        }

        const usuario =
          await prisma.usuario.findUnique({
            where: {
              id:
                userId,
            },

            select: {
              id:
                true,

              tokenVersion:
                true,

              verified:
                true,

              deletedAt:
                true,

              status:
                true,

              blockedAt:
                true,
            },
          });

        if (!usuario) {
          return next(
            new Error(
              "USER_NOT_FOUND"
            )
          );
        }

        if (
          usuario.deletedAt
        ) {
          return next(
            new Error(
              "ACCOUNT_DELETED"
            )
          );
        }

        const status =
          String(
            usuario.status ??
            ""
          ).toUpperCase();

        if (
          status ===
            "BLOQUEADO" ||
          usuario.blockedAt
        ) {
          return next(
            new Error(
              "ACCOUNT_BLOCKED"
            )
          );
        }

        if (
          !usuario.verified
        ) {
          return next(
            new Error(
              "EMAIL_NOT_VERIFIED"
            )
          );
        }

        const tokenVersion =
          Number(
            payload
              ?.tokenVersion ??
            0
          );

        const dbTokenVersion =
          Number(
            usuario
              .tokenVersion ??
            0
          );

        if (
          tokenVersion !==
          dbTokenVersion
        ) {
          return next(
            new Error(
              "TOKEN_VERSION_MISMATCH"
            )
          );
        }

        const activeContext =
          await getActiveContext(
            userId
          );

        if (!activeContext) {
          return next(
            new Error(
              "ACTIVE_CONTEXT_REQUIRED"
            )
          );
        }

        if (
          payload?.purpose ===
            "registration-consent" ||

          !Number.isSafeInteger(
            payload?.exp
          ) ||

          payload.exp * 1000 <=
            Date.now()
        ) {
          return next(
            new Error("INVALID_SOCKET_TOKEN")
          );
        }

        socket.data.tokenVersion =
          tokenVersion;

        socket.data.tokenExpiraEm =
          payload.exp * 1000;

        socket.data.userId =
          userId;

        socket.data.activeContext =
          activeContext;

        socket.data.activeContextKey =
          activeContext.key;

        socket.data.activeContextKind =
          activeContext.kind;

        socket.data.activeRole =
          activeContext.role ??
          activeContext.tipoUsuario ??
          null;

        socket.data.profileId =
          activeContext.profileId ??
          activeContext.tipoUsuarioId ??
          null;

        socket.data.organizationId =
          activeContext.organizationId ??
          null;

        socket.data.organizationType =
          activeContext.organizationType ??
          null;

        socket.data.organizationRole =
          activeContext.organizationRole ??
          null;

        socket.data
          .legacyOrganizationId =
          activeContext
            .legacyOrganizationId ??
          null;

        return next();
      } catch (error: any) {
        console.error(
          "[SOCKET] autenticação recusada:",
          error?.message ??
            error
        );

        if (
          error?.name ===
            "TokenExpiredError"
        ) {
          return next(
            new Error(
              "TOKEN_EXPIRED"
            )
          );
        }

        if (
          error?.name ===
            "JsonWebTokenError"
        ) {
          return next(
            new Error(
              "INVALID_TOKEN"
            )
          );
        }

        return next(
          new Error(
            "SOCKET_AUTH_FAILED"
          )
        );
      }
    }
  );

  io.on(
    "connection",
    (
      socket
    ) => {
      const userId =
        String(
          socket.data
            ?.userId ??
          ""
        ).trim();

      const activeContextKey =
        String(
          socket.data
            ?.activeContextKey ??
          ""
        ).trim();

      const activeContextKind =
        String(
          socket.data
            ?.activeContextKind ??
          ""
        ).trim();

      const organizationId =
        String(
          socket.data
            ?.organizationId ??
          ""
        ).trim();

      async function revisarSalasGruposAtuais() {
        const salasGrupos =
          Array.from(socket.rooms)
            .filter(
              room => room.startsWith("g:")
            );

        if (!salasGrupos.length) {
          return;
        }

        const gruposIds =
          salasGrupos.map(
            room => room.slice(2)
          );

        const participacoes =
          await prisma.membroGrupo.findMany({
            where: {
              usuarioId: userId,

              grupoId: {
                in: gruposIds,
              },
            },

            select: {
              grupoId: true,
            },
          });

        const permitidos =
          new Set(
            participacoes.map(
              membro => membro.grupoId
            )
          );

        for (const sala of salasGrupos) {
          const grupoId =
            sala.slice(2);

          if (!permitidos.has(grupoId)) {
            await socket.leave(sala);
          }
        }
      }

      async function validarConexaoAtual() {
        if (
          !socket.connected ||

          !userId ||

          !Number.isFinite(
            socket.data.tokenExpiraEm
          ) ||

          Date.now() >=
            socket.data.tokenExpiraEm
        ) {
          return false;
        }

        const usuario =
          await prisma.usuario.findUnique({
            where: {
              id: userId,
            },

            select: {
              tokenVersion: true,
              verified: true,
              status: true,
              blockedAt: true,
              deletedAt: true,
            },
          });

        if (
          !usuario ||

          !usuario.verified ||

          usuario.deletedAt ||

          usuario.blockedAt ||

          String(
            usuario.status ?? ""
          ).toUpperCase() ===
            "BLOQUEADO" ||

          usuario.tokenVersion !==
            socket.data.tokenVersion
        ) {
          return false;
        }

        const contexto =
          await getActiveContext(
            userId
          );

        if (
          !contexto ||

          contexto.key !==
            socket.data.activeContextKey ||

          (contexto.organizationRole ?? null) !==
            (socket.data.organizationRole ?? null)
        ) {
          return false;
        }

        return (
          socket.connected &&

          Date.now() <
            socket.data.tokenExpiraEm
        );
      }

      let validandoConexao = false;

      const verificarConexao =
        async () => {
          if (
            validandoConexao ||
            !socket.connected
          ) {
            return;
          }

          validandoConexao = true;

          try {
            const valida =
              await validarConexaoAtual();

            if (!valida) {
              socket.disconnect(true);
              return;
            }

            await revisarSalasGruposAtuais();

          } catch {
            // Falha fechada:
            // nao manter uma conexao cuja
            // autorizacao nao pode ser confirmada.

            socket.disconnect(true);

          } finally {
            validandoConexao = false;
          }
        };

      const intervaloConexao =
        setInterval(
          () => {
            void verificarConexao();
          },
          15_000
        );

      socket.once(
        "disconnect",
        () => {
          clearInterval(
            intervaloConexao
          );
        }
      );

      socket.use(
        async (_packet, next) => {
          try {
            const valida =
              await validarConexaoAtual();

            if (!valida) {
              socket.disconnect(true);

              return next(
                new Error(
                  "SOCKET_AUTH_REVOKED"
                )
              );
            }

            return next();

          } catch {
            socket.disconnect(true);

            return next(
              new Error(
                "SOCKET_AUTH_FAILED"
              )
            );
          }
        }
      );

      if (userId) {
        socket.join(
          `u:${userId}`
        );

        void touchSeen(
          userId
        );
      }

      socket.join("public:eventos");
      if (activeContextKey) {
        socket.join(
          `ctx:${activeContextKey}`
        );
      }

      if (
        activeContextKind ===
          "ORGANIZATION" &&
        organizationId
      ) {
        socket.join(
          `org:${organizationId}`
        );
      }

    socket.on(
      "context:sync",

      async (
        cb?: (resp: any) => void
      ) => {
        try {
          const contexto =
            await getActiveContext(
              userId
            );

          if (!contexto) {
            cb?.({
              ok: false,

              error:
                "ACTIVE_CONTEXT_REQUIRED",
            });

            socket.disconnect(true);
            return;
          }

          const socketsDoUsuario =
            await io
              .in(`u:${userId}`)
              .fetchSockets();

          for (
            const conexao of
            socketsDoUsuario
          ) {
            const contextoDiferente =
              conexao.data
                .activeContextKey !==
                  contexto.key ||

              (
                conexao.data
                  .organizationRole ?? null
              ) !==
              (
                contexto.organizationRole ??
                  null
              );

            if (contextoDiferente) {
              conexao.disconnect(true);
            }
          }

          cb?.({
            ok: true,

            activeContextKey:
              contexto.key,

            activeContextKind:
              contexto.kind,

            organizationId:
              contexto.organizationId ??
              null,
          });

        } catch {
          cb?.({
            ok: false,

            error:
              "CONTEXT_SYNC_FAILED",
          });
        }
      },
    );

    socket.on("presence:ping", async () => {
      const uid = String((socket.data as any)?.userId || "");
      if (!uid) return;

      await touchSeen(uid);
    });

    socket.on(
      "presence:status",
      async (
        ids: string[],
        cb?: (resp: any) => void
      ) => {
        try {
          const viewerId = String(
            (socket.data as any)
              ?.userId || ""
          );

          if (!viewerId) {
            return cb?.({
              items: [],
            });
          }

          const uniq =
            Array.from(
              new Set(
                (ids || [])
                  .map(String)
                  .filter(Boolean)
              )
            ).slice(0, 200);

          if (!uniq.length) {
            return cb?.({
              items: [],
            });
          }

          const rows =
            await prisma.usuario
              .findMany({
                where: {
                  id: {
                    in: uniq,
                  },
                },

                select: {
                  id: true,
                  lastSeenAt: true,
                  lastLogoutAt: true,
                },
              });

          const now =
            Date.now();

          const items =
            await Promise.all(
              rows.map(
                async (u) => {
                  const permitido =
                    await podeVerPresenca(
                      viewerId,
                      u.id
                    );

                  if (!permitido) {
                    return {
                      userId: u.id,
                      online: false,
                      lastSeenAt:
                        null,
                      lastLogoutAt:
                        null,
                      hidden: true,
                    };
                  }

                  const lastSeenMs =
                    u.lastSeenAt
                      ? new Date(
                          u.lastSeenAt
                        ).getTime()
                      : 0;

                  const online =
                    !!lastSeenMs &&
                    now -
                      lastSeenMs <=
                      ONLINE_TTL_MS;

                  return {
                    userId: u.id,
                    online,

                    lastSeenAt:
                      u.lastSeenAt,

                    lastLogoutAt:
                      u.lastLogoutAt,

                    hidden: false,
                  };
                }
              )
            );

          cb?.({
            items,
          });
        } catch (e) {
          console.error(
            "[SOCKET] presence:status",
            e
          );

          cb?.({
            items: [],
            error:
              "STATUS_FAILED",
          });
        }
      }
    );

    socket.on(
      "join",
      () => {
        const uid =
          String(
            (socket.data as any)
              ?.userId || ""
          );

        if (!uid) return;

        socket.join(
          `u:${uid}`
        );
      }
    );

    socket.on(
      "joinGroup",
      async (
        grupoId:
          string
      ) => {
        try {
          const uid =
            String(
              (
                socket.data as any
              )?.userId ??
              ""
            ).trim();

          const gid =
            String(
              grupoId ??
              ""
            ).trim();

          if (
            !uid ||
            !gid
          ) {
            return;
          }

          const membro =
            await prisma
              .membroGrupo
              .findUnique({
                where: {
                  grupoId_usuarioId: {
                    grupoId:
                      gid,

                    usuarioId:
                      uid,
                  },
                },

                select: {
                  usuarioId:
                    true,
                },
              });

          if (!membro) {
            console.warn(
              "[SOCKET] joinGroup negado",
              {
                userId:
                  uid,

                grupoId:
                  gid,
              }
            );

            return;
          }

          socket.join(
            `g:${gid}`
          );
        } catch (error) {
          console.error(
            "[SOCKET] joinGroup:",
            error
          );
        }
      }
    );

    socket.on("leaveGroup", (grupoId: string) => {
      if (grupoId) socket.leave(`g:${grupoId}`);
    });

    socket.on(
      "disconnect",
      () => {
        const uid = String(
          (socket.data as any)
            ?.userId || ""
        );

        if (!uid) return;

        setTimeout(
          async () => {
            try {
              const room =
                io.sockets
                  .adapter
                  .rooms
                  .get(
                    `u:${uid}`
                  );

              const aindaConectado =
                !!room &&
                room.size > 0;

              if (
                aindaConectado
              ) {
                return;
              }

              await touchSeen(
                uid,
                {
                  logout: true,
                }
              );
            } catch (e) {
              console.error(
                "[SOCKET] disconnect presence:",
                e
              );
            }
          },
          1500
        );
      }
    );
  });

  return io;
}

export function getIO() {
  return io;
}

export function emitToUser(userId: string, event: string, payload: any) {
  if (io) io.to(`u:${userId}`).emit(event, payload);
}

export function emitToUsers(userIds: string[], event: string, payload: any) {
  if (!io || !userIds?.length) return;
  io.to(userIds.map((id) => `u:${id}`)).emit(event, payload);
}

export async function emitToGrupoAutorizado(
  grupoId: string,
  event: string,
  payload: unknown,
) {
  if (!io || !grupoId) {
    return;
  }

  const sala =
    `g:${grupoId}`;

  const sockets =
    await io.in(sala).fetchSockets();

  if (!sockets.length) {
    return;
  }

  const usuariosIds =
    Array.from(
      new Set(
        sockets
          .map(s =>
            String(
              s.data?.userId ?? ""
            ).trim()
          )
          .filter(Boolean)
      )
    );

  const membros =
    await prisma.membroGrupo.findMany({
      where: {
        grupoId,

        usuarioId: {
          in: usuariosIds,
        },
      },

      select: {
        usuarioId: true,

        usuario: {
          select: {
            tokenVersion: true,
            verified: true,
            status: true,
            deletedAt: true,
            blockedAt: true,
          },
        },
      },
    });

  const membrosPorUsuario =
    new Map(
      membros.map(membro => [
        membro.usuarioId,
        membro.usuario,
      ])
    );

  for (const conexao of sockets) {
    const usuarioId =
      String(
        conexao.data?.userId ?? ""
      );

    const usuario =
      membrosPorUsuario.get(
        usuarioId
      );

    if (!usuario) {
      await conexao.leave(sala);
      continue;
    }

    const contaValida =
      usuario.verified &&

      !usuario.deletedAt &&

      !usuario.blockedAt &&

      String(
        usuario.status ?? ""
      ).toUpperCase() !==
        "BLOQUEADO" &&

      usuario.tokenVersion ===
        conexao.data.tokenVersion &&

      Number.isFinite(
        conexao.data.tokenExpiraEm
      ) &&

      Date.now() <
        conexao.data.tokenExpiraEm;

    if (!contaValida) {
      conexao.disconnect(true);
      continue;
    }

    conexao.emit(event, payload);
  }
}