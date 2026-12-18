import { prisma } from "../lib/prisma.js";
import {
  verificarAcessoPresencaLive,
} from "../controllers/learningEventosController.js";
import {
  revisarSessaoPlayback,
  processarRevogacaoPlayback,
} from "./livePlaybackWorker.js";
import {
  criarGatewayRevogacaoPlaybackReal,
} from "./livePlaybackRevogacaoService.js";
import {
  exigirOperacaoIvsRealPermitida,
} from "./ivsAmbienteService.js";

const INTERVALO_MS = 5_000;
const LIMITE_LOTE = 50;

let executando = false;
let timer: NodeJS.Timeout | null = null;
let cursorAtivas: string | null = null;

export async function verificarSessoesPlayback() {
  if (
    executando ||
    process.env.NODE_ENV === "test" ||
    process.env.FOOTERA_QA_EVENTOS === "true" ||
    process.env.ENABLE_LIVE_PLAYBACK_SCHEDULER !== "true" ||
    process.env.ENABLE_IVS_PLAYBACK_REVOGACAO_REAL !== "true"
  ) {
    return;
  }

  executando = true;

  try {
    await exigirOperacaoIvsRealPermitida();
    const agora = new Date();

    // Priorizar as sessoes expiradas.

    const expiradas =
      await prisma.livePlaybackSessao.findMany({
        where: {
          status:
            "ATIVA",
          expiraEm: {
            lte: agora,
          },
        },
        orderBy: {
          expiraEm: "asc",
        },
        take:
          LIMITE_LOTE,
        select: {
          id: true,
        },
      });

    for (const sessao of expiradas) {
        try {
            await revisarSessaoPlayback(
            sessao.id,
            verificarAcessoPresencaLive,
            );

        } catch {
            console.error(
            "[PLAYBACK] Falha ao revisar sessão expirada.",
            sessao.id,
            );
        }
    }

    const ativas =
      await prisma.livePlaybackSessao.findMany({
        where: {
          status:
            "ATIVA",
          expiraEm: {
            gt: agora,
          },
          ...(cursorAtivas
            ? {
                id: {
                  gt: cursorAtivas,
                },
              }
            : {}),
        },
        orderBy: {
          id: "asc",
        },
        take: LIMITE_LOTE,
        select: {
          id: true,
        },
      });

    cursorAtivas =
      ativas.length === LIMITE_LOTE
        ? ativas[ativas.length - 1].id
        : null;

    for (const sessao of ativas) {
      try {
        await revisarSessaoPlayback(
          sessao.id,
          verificarAcessoPresencaLive,
        );
      } catch {
        console.error(
          "[PLAYBACK] Falha ao revisar sessão.",
          sessao.id,
        );
      }
    }

    const pendentes =
      await prisma.livePlaybackSessao.findMany({
        where: {
          OR: [
            {
              status:
                "REVOGACAO_PENDENTE",
              OR: [
                {
                  proximaTentativaEm:
                    null,
                },
                {
                  proximaTentativaEm: {
                    lte: new Date(),
                  },
                },
              ],
            },
            {
              status:
                "REVOGANDO",
              revogacaoReservadaAte: {
                lte: new Date(),
              },
            },
          ],
        },
        orderBy: {
          criadoEm: "asc",
        },
        take: LIMITE_LOTE,
        select: {
          id: true,
        },
      });

    const gateway = criarGatewayRevogacaoPlaybackReal();

    for (const sessao of pendentes) {
      try {
        await processarRevogacaoPlayback(
          sessao.id,
          gateway,
        );

      } catch {
        console.error(
          "[PLAYBACK] Falha na revogação.",
          sessao.id,
        );
      }
    }
  } catch {
    console.error(
      "[PLAYBACK] Falha no scheduler."
    );
  } finally {
    executando = false;
  }
}

export function startLivePlaybackScheduler() {
  if (
    timer ||
    process.env.NODE_ENV === "test" ||
    process.env.FOOTERA_QA_EVENTOS === "true" ||
    process.env.ENABLE_LIVE_PLAYBACK_SCHEDULER !==
      "true" ||
    process.env.ENABLE_IVS_PLAYBACK_REVOGACAO_REAL !==
      "true"
  ) {
    return;
  }

  console.log(
    "[PLAYBACK] Scheduler iniciado."
  );

  void verificarSessoesPlayback();

  timer = setInterval(() => {
    void verificarSessoesPlayback();
  }, INTERVALO_MS);
}