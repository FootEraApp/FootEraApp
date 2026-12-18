import { prisma } from "../prisma.js";
import {
  revisarProvisionamentoIvs,
  revogarProvisionamentoIvs,
  liberarSessaoSemProvisionamento,
} from "./liveIvsProvisionamentoWorker.js";
import {
  criarGatewayRevogacaoProvisionamentoReal,
} from "./ivsRevogacaoService.js";
import {
  exigirOperacaoIvsRealPermitida,
} from "./ivsAmbienteService.js";
import {
  revisarAutorizacaoSessaoTransmissao,
} from "./liveTransmissaoSessaoService.js";
import {
  reconciliarProvisionamentoIvs,
} from "./liveIvsReconciliacaoService.js";
import {
  criarGatewayReconciliacaoIvsReal,
} from "./ivsService.js";

const INTERVALO_MS = 5_000;
const TAMANHO_LOTE = 50;

let executando = false;
let timer: NodeJS.Timeout | null = null;
let cursorId: string | null = null;
let cursorProvisionamentoId:
  string | null = null;

export async function revisarSessoesTransmissaoPendentes() {
  if (executando) {
    return {
      ignorado: true,
      verificadas: 0,
      revogadas: 0,
      falhas: 0,
    };
  }

  executando = true;

  let verificadas = 0;
  let revogadas = 0;
  let falhas = 0;

  try {
    const sessoes =
      await prisma.liveTransmissaoSessao.findMany({
        where: {
          status: {
            in: [
              "RESERVADA",
              "ATIVA",
            ],
          },

          ...(cursorId
            ? {
                id: {
                  gt: cursorId,
                },
              }
            : {}),
        },

        orderBy: {
          id: "asc",
        },

        take: TAMANHO_LOTE,

        select: {
          id: true,
          aulaAoVivoId: true,
        },
      });

    for (const sessao of sessoes) {
      verificadas++;

      try {
        const resultado =
          await revisarAutorizacaoSessaoTransmissao({
            aulaId:
              sessao.aulaAoVivoId,

            sessaoId:
              sessao.id,
          });

        if (resultado.revogada) {
          revogadas++;
        }
      } catch {
        falhas++;

        console.error(
          "[LIVE-AUTH] Falha ao revisar sessao",
          {
            sessaoId: sessao.id,
          },
        );
      }
    }

    cursorId =
      sessoes.length === TAMANHO_LOTE
        ? sessoes[sessoes.length - 1].id
        : null;

    if (revogadas > 0) {
      console.log(
        "[LIVE-AUTH] Revogacoes solicitadas:",
        revogadas,
      );
    }

    return {
      ignorado: false,
      verificadas,
      revogadas,
      falhas,
    };
  } finally {
    executando = false;
  }
}

export async function revisarHistoricoProvisionamentoIvs() {

  const registros =
    await prisma.liveIvsProvisionamento.findMany({
      where: {
        status: {
          in: [
            "RESERVADO",
            "CRIANDO",
            "CONFIGURADO",
          ],
        },

        ...(cursorProvisionamentoId
          ? {
              id: {
                gt: cursorProvisionamentoId,
              },
            }
          : {}),
      },

      orderBy: {
        id: "asc",
      },

      take: TAMANHO_LOTE,

      select: {
        id: true,
        aulaAoVivoId: true,
      },
    });

  let verificadas = 0;
  let alteradas = 0;
  let falhas = 0;

  for (const registro of registros) {
    verificadas++;

    try {
      const resultado =
        await revisarProvisionamentoIvs({
          aulaId:
            registro.aulaAoVivoId,

          provisionamentoId:
            registro.id,
        });

      if (resultado.alterado) {
        alteradas++;
      }

    } catch {
      falhas++;

      console.error(
        "[LIVE-IVS] Falha na revisao do provisionamento.",
        {
          provisionamentoId:
            registro.id,
        },
      );
    }
  }

  cursorProvisionamentoId =
    registros.length === TAMANHO_LOTE
      ? registros[registros.length - 1].id
      : null;

  return {
    verificadas,
    alteradas,
    falhas,
  };
}

let cursorSessaoSemProvisionamento:
  string | null = null;

export async function processarSessoesSemProvisionamento() {
  const sessoes =
    await prisma.liveTransmissaoSessao.findMany({
      where: {
        status: "REVOGACAO_PENDENTE",

        ...(cursorSessaoSemProvisionamento
          ? {
              id: {
                gt: cursorSessaoSemProvisionamento,
              },
            }
          : {}),
      },

      orderBy: {
        id: "asc",
      },

      take: TAMANHO_LOTE,

      select: {
        id: true,
        aulaAoVivoId: true,
      },
    });

  let liberadas = 0;
  let falhas = 0;

  for (const sessao of sessoes) {
    try {
      const resultado =
        await liberarSessaoSemProvisionamento({
          aulaId:
            sessao.aulaAoVivoId,

          sessaoId:
            sessao.id,
        });

      if (resultado.liberada) {
        liberadas++;
      }

    } catch {
      falhas++;

      console.error(
        "[LIVE-IVS] Falha ao liberar sessao sem provisionamento.",
        {
          sessaoId: sessao.id,
        },
      );
    }
  }

  cursorSessaoSemProvisionamento =
    sessoes.length === TAMANHO_LOTE
      ? sessoes[sessoes.length - 1].id
      : null;

  return {
    verificadas: sessoes.length,
    liberadas,
    falhas,
  };
}

let cursorRevogacaoIvs:
  string | null = null;

export async function processarRevogacoesIvsPendentes() {

  // Bloqueio independente da protecao
  // presente no gateway.

  if (
    process.env.NODE_ENV === "test" ||

    process.env.FOOTERA_QA_EVENTOS === "true" ||

    process.env.IVS_OPERACOES_REAIS_HABILITADAS
      !== "true" ||

    process.env.ENABLE_LIVE_IVS_REVOGACAO_REAL
      !== "true"
  ) {
    return {
      ignorado: true,
      processadas: 0,
      revogadas: 0,
      falhas: 0,
    };
  }

  await exigirOperacaoIvsRealPermitida();

  const agora = new Date();

  const registros =
    await prisma.liveIvsProvisionamento.findMany({
      where: {
        ivsChannelArn: {
          not: null,
        },

        AND: [
          {
            OR: [
              {
                status:
                  "REVOGACAO_PENDENTE",
              },

              {
                status: "REVOGANDO",

                operacaoReservadaAte: {
                  lte: agora,
                },
              },
            ],
          },

          {
            OR: [
              {
                proximaTentativaEm:
                  null,
              },

              {
                proximaTentativaEm: {
                  lte: agora,
                },
              },
            ],
          },

          ...(cursorRevogacaoIvs
            ? [
                {
                  id: {
                    gt: cursorRevogacaoIvs,
                  },
                },
              ]
            : []),
        ],
      },

      orderBy: {
        id: "asc",
      },

      take: 20,

      select: {
        id: true,
        aulaAoVivoId: true,
      },
    });

  let processadas = 0;
  let revogadas = 0;
  let falhas = 0;

  for (const registro of registros) {
    const alvo = {
      aulaId:
        registro.aulaAoVivoId,

      provisionamentoId:
        registro.id,
    };

    try {
      const gateway =
        await criarGatewayRevogacaoProvisionamentoReal(
          alvo,
        );

      const resultado =
        await revogarProvisionamentoIvs(
          alvo,
          gateway,
        );

      if (resultado.processada) {
        processadas++;
      }

      if (resultado.revogada) {
        revogadas++;
      }

      if (
        resultado.processada &&
        !resultado.revogada &&
        !resultado.ignorada
      ) {
        falhas++;
      }

    } catch {
      falhas++;

      console.error(
        "[LIVE-IVS] Revogacao externa pendente.",
        {
          provisionamentoId:
            registro.id,
        },
      );
    }
  }

  cursorRevogacaoIvs =
    registros.length === 20
      ? registros[registros.length - 1].id
      : null;

  return {
    ignorado: false,
    processadas,
    revogadas,
    falhas,
  };
}

let cursorReconciliacaoIvs:
  string | null = null;

export async function processarReconciliacoesIvsPendentes() {

  if (
    process.env.NODE_ENV === "test" ||

    process.env.FOOTERA_QA_EVENTOS === "true" ||

    process.env.IVS_OPERACOES_REAIS_HABILITADAS
      !== "true" ||

    process.env.ENABLE_LIVE_IVS_RECONCILIACAO_REAL
      !== "true"
  ) {
    return {
      ignorado: true,
      verificadas: 0,
      reconciliadas: 0,
      falhas: 0,
    };
  }

  await exigirOperacaoIvsRealPermitida();

  const agora =
    new Date();

  const registros =
    await prisma.liveIvsProvisionamento.findMany({
      where: {
        status:
          "RECONCILIACAO_PENDENTE",

        AND: [
          {
            OR: [
              {
                proximaTentativaEm:
                  null,
              },

              {
                proximaTentativaEm: {
                  lte: agora,
                },
              },
            ],
          },

          {
            OR: [
              {
                operacaoReservadaAte:
                  null,
              },

              {
                operacaoReservadaAte: {
                  lte: agora,
                },
              },
            ],
          },

          ...(cursorReconciliacaoIvs
            ? [
                {
                  id: {
                    gt:
                      cursorReconciliacaoIvs,
                  },
                },
              ]
            : []),
        ],
      },

      orderBy: {
        id: "asc",
      },

      take: 10,

      select: {
        id: true,
        aulaAoVivoId: true,
      },
    });

  const gateway =
    criarGatewayReconciliacaoIvsReal();

  let reconciliadas = 0;
  let falhas = 0;

  for (
    const registro of registros
  ) {
    try {
      const resultado =
        await reconciliarProvisionamentoIvs(
          {
            aulaId:
              registro.aulaAoVivoId,

            provisionamentoId:
              registro.id,
          },

          gateway,
        );

      if (resultado.reconciliado) {
        reconciliadas++;
      }

      if (
        resultado.motivo ===
        "IVS_CONSULTA_RECONCILIACAO_FALHOU"
      ) {
        falhas++;
      }

    } catch {
      falhas++;

      console.error(
        "[LIVE-IVS] Reconciliacao pendente.",
        {
          provisionamentoId:
            registro.id,
        },
      );
    }
  }

  cursorReconciliacaoIvs =
    registros.length === 10

      ? registros[
          registros.length - 1
        ].id

      : null;

  return {
    ignorado: false,

    verificadas:
      registros.length,

    reconciliadas,
    falhas,
  };
}

let cicloCompletoExecutando = false;

async function executarCiclo() {
  if (cicloCompletoExecutando) {
    return;
  }

  cicloCompletoExecutando = true;

  try {
    await revisarSessoesTransmissaoPendentes();
    await revisarHistoricoProvisionamentoIvs();
    await processarSessoesSemProvisionamento();
    await processarReconciliacoesIvsPendentes();
    await processarRevogacoesIvsPendentes();

  } catch {
    console.error(
      "[LIVE-AUTH] Falha no ciclo de autorizacao.",
    );

  } finally {
    cicloCompletoExecutando = false;
  }
}

export function startLiveTransmissaoScheduler() {
  if (
    process.env.NODE_ENV === "test" ||
    process.env.FOOTERA_QA_EVENTOS === "true" ||
    process.env.ENABLE_LIVE_TRANSMISSAO_SCHEDULER
      !== "true"
  ) {
    console.log(
      "[LIVE-AUTH] Scheduler desativado.",
    );

    return;
  }

  if (timer) {
    return;
  }

  console.log(
    "[LIVE-AUTH] Scheduler iniciado.",
  );

  void executarCiclo();

  timer = setInterval(() => {
    void executarCiclo();
  }, INTERVALO_MS);
}

export function stopLiveTransmissaoScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}