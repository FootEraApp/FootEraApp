import { prisma } from "../lib/prisma.js";
import { sincronizarReplayInterno } from "../controllers/aulasAoVivoController.js";

const INTERVALO_MS = 15_000;

let executando = false;
let timer: NodeJS.Timeout | null = null;
let cursorReplayId:
  string | null = null;

async function verificarReplaysPendentes() {
  if (executando) {
    return;
  }

  executando = true;

  try {
    const limite = new Date(
        Date.now() -
            7 * 24 * 60 * 60 * 1000
    );

    const aulas =
      await prisma.aulaAoVivo.findMany({
        where: {
          status: "FINALIZADA",
          gravacaoAtiva: true,
          ivsChannelArn: {
            not: null,
          },
          ivsRecordingConfigurationArn: {
            not: null,
          },
          ...(cursorReplayId
            ? {
                id: {
                  gt: cursorReplayId,
                },
              }
            : {}),
          AND: [
            {
              OR: [
                {
                  finalizouEm: {
                    gte: limite,
                  },
                },
                {
                  finalizouEm: null,
                  dataFim: {
                    gte: limite,
                  },
                },
              ],
            },
            {
              OR: [
                {
                  replayDisponivel:
                    false,
                  ivsRecordingStatus:
                    "PROCESSANDO",
                },
                ...(
                  (
                    process.env.ENABLE_REPLAY_PRIVADO === "true" ||
                    process.env.ENABLE_REPLAY_PREPARACAO_PARTES === "true"
                  )
                    ? [
                        {
                          replayDisponivel: true,
                          partesReplay: {
                            none: {},
                          },
                        },
                      ]
                    : []
                ),
              ],
            },
          ],
        },
        orderBy: {
          id: "asc",
        },
        take: 20,
        select: {
          id: true,
        },
      });

    cursorReplayId =
      aulas.length === 20
        ? aulas[aulas.length - 1].id
        : null;

    for (const aula of aulas) {
      try {
        const resultado =
          await sincronizarReplayInterno(
            aula.id
          );

        if (
          resultado.replayDisponivel
        ) {
          console.log(
            `[REPLAY] Replay disponível: ${aula.id}`
          );
        }
      } catch (error) {
        console.error(
          `[REPLAY] Erro ao sincronizar ${aula.id}:`,
          error
        );
      }
    }
  } catch (error) {
    console.error(
      "[REPLAY] Erro no scheduler:",
      error
    );
  } finally {
    executando = false;
  }
}

export function startReplayScheduler() {
  if (
    timer ||
    process.env.NODE_ENV === "test" ||
    process.env.FOOTERA_QA_EVENTOS === "true" ||
    process.env.ENABLE_REPLAY_SCHEDULER !== "true" ||
    process.env.IVS_OPERACOES_REAIS_HABILITADAS !== "true"
  ) {
    return;
  }

  console.log(
    "[REPLAY] Scheduler iniciado."
  );

  void verificarReplaysPendentes();

  timer = setInterval(() => {
    void verificarReplaysPendentes();
  }, INTERVALO_MS);
}