import {
  randomUUID,
} from "node:crypto";

import {
  executarTransacaoAutorizacao,
} from "./transacaoAutorizacaoService.js";

import {
  LiveTransmissaoError,
  validarVinculoSessaoTx,
  conferirCredenciaisSessao,
  ativarSessaoTransmissaoTx,
  solicitarRevogacaoTransmissaoTx,
} from "./liveTransmissaoSessaoService.js";

type ReservarProvisionamentoParams = {
  aulaId: string;
  sessaoId: string;
  usuarioId: string;
  tokenVersionAutenticada: number;
  token: string;
};

export async function reservarProvisionamentoIvs(
  params: ReservarProvisionamentoParams,
) {
  const provisionamentoId = randomUUID();

  const nomeCanal =
    `footera-live-${provisionamentoId}`;

  return executarTransacaoAutorizacao(
    async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${params.aulaId}
        FOR UPDATE
      `;

      const aula =
        await tx.aulaAoVivo.findUnique({
          where: {
            id: params.aulaId,
          },
        });

      const sessao =
        await tx.liveTransmissaoSessao.findUnique({
          where: {
            aulaAoVivoId: params.aulaId,
          },
        });

      if (
        !aula ||
        !sessao ||

        sessao.id !== params.sessaoId ||

        sessao.usuarioId !==
          params.usuarioId ||

        sessao.status !== "RESERVADA" ||

        sessao.expiraEm <= new Date()
      ) {
        throw new LiveTransmissaoError(
          "LIVE_RESERVA_INVALIDA",
          409,
          "A reserva da transmissão não está mais disponível.",
        );
      }

      conferirCredenciaisSessao(sessao, params);

      if (
        !Number.isSafeInteger(
          params.tokenVersionAutenticada
        ) ||

        params.tokenVersionAutenticada < 0 ||

        sessao.tokenVersion !==
          params.tokenVersionAutenticada
      ) {
        throw new LiveTransmissaoError(
          "LIVE_TOKEN_VERSION_ALTERADA",
          401,
          "Sua autenticação foi alterada.",
        );
      }

      await validarVinculoSessaoTx(
        tx,
        aula,
        sessao,
      );

      const existente =
        await tx.liveIvsProvisionamento.findUnique({
          where: {
            sessaoId: sessao.id,
          },
        });

      if (existente) {
        return {
          criada: false,
          provisionamento: existente,
        };
      }

      // Impede provisionar uma nova geracao
      // enquanto uma operacao anterior estiver
      // sem conclusao ou reconciliacao.

      const operacaoAnterior =
        await tx.liveIvsProvisionamento.findFirst({
          where: {
            aulaAoVivoId: aula.id,

            status: {
              not: "REVOGADO",
            },
          },

          select: {
            id: true,
          },
        });

      if (operacaoAnterior) {
        throw new LiveTransmissaoError(
          "LIVE_PROVISIONAMENTO_PENDENTE",
          409,
          "Existe uma operação anterior de transmissão aguardando conclusão.",
        );
      }

      // Nao sobrescrever recursos legados nem gravações anteriores.
      // Uma nova geração gravada exige integração com o replay.
      const anterior = await tx.liveIvsProvisionamento.findFirst({
        where: { aulaAoVivoId: aula.id, ivsChannelArn: aula.ivsChannelArn ?? "" },
        select: { id: true, status: true },
      });

      if (
        aula.streamKey || aula.ivsStreamKeyArn ||
        (aula.ivsChannelArn && (!anterior || anterior.status !== "REVOGADO"))
      ) {
        throw new LiveTransmissaoError(
          "LIVE_IVS_LEGADO_PENDENTE", 409,
          "Os recursos anteriores precisam ser reconciliados.",
        );
      }

      if (
        aula.gravacaoAtiva &&
        aula.ivsChannelArn
        ) {
        const retomadaHabilitada =
            process.env.ENABLE_LIVE_REPLAY_MULTIGERACAO ===
            "true";

        const replayPrivadoHabilitado =
            process.env.ENABLE_REPLAY_PRIVADO ===
            "true";

        const schedulerReplayHabilitado =
            process.env.ENABLE_REPLAY_SCHEDULER ===
            "true";

        const coberturaEstritaHabilitada =
          process.env.ENABLE_REPLAY_COBERTURA_ESTRITA ===
            "true";

        if (
          !retomadaHabilitada ||
          !replayPrivadoHabilitado ||
          !schedulerReplayHabilitado ||
          !coberturaEstritaHabilitada
        ) {
            throw new LiveTransmissaoError(
            "LIVE_REPLAY_MULTIGERACAO_PENDENTE",

            409,

            "A retomada desta live gravada ainda não está disponível.",
            );
        }

        const historico =
            await tx.liveIvsProvisionamento.findMany({
            where: {
                aulaAoVivoId:
                aula.id,
            },

            select: {
                id: true,
                status: true,
                revogadoEm: true,
                ivsChannelArn: true,
                recordingConfigurationArn: true,
            },
            });

        const historicoInconsistente =
            historico.some(
            item =>
                item.status !== "REVOGADO" ||

                (
                item.ivsChannelArn !== null &&

                (
                    !item.revogadoEm ||

                    !item.recordingConfigurationArn
                )
                )
            );

        if (historicoInconsistente) {
            throw new LiveTransmissaoError(
            "LIVE_REPLAY_HISTORICO_INCONSISTENTE",

            409,

            "As gravações anteriores ainda precisam ser verificadas.",
            );
        }

        const anteriorConfirmado =
            historico.some(
            item =>
                item.ivsChannelArn ===
                aula.ivsChannelArn &&

                item.status === "REVOGADO" &&

                item.revogadoEm !== null &&

                item.recordingConfigurationArn !== null
            );

        if (!anteriorConfirmado) {
            throw new LiveTransmissaoError(
            "LIVE_REPLAY_GERACAO_ANTERIOR_INVALIDA",

            409,

            "Não foi possível confirmar a geração anterior da transmissão.",
            );
        }
        }

      const provisionamento =
        await tx.liveIvsProvisionamento.create({
          data: {
            id: provisionamentoId,

            aulaAoVivoId:
              aula.id,

            sessaoId:
              sessao.id,

            nomeCanal,

            status:
              "RESERVADO",
          },
        });

      return {
        criada: true,
        provisionamento,
      };
    },
  );
}

export async function adquirirProvisionamentoIvs(
  params: ReservarProvisionamentoParams & {
    provisionamentoId: string;
  },
) {
  const reservaId = randomUUID();

  return executarTransacaoAutorizacao(
    async tx => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "AulaAoVivo"
        WHERE "id" = ${params.aulaId}
        FOR UPDATE
      `;

      const aula =
        await tx.aulaAoVivo.findUnique({
          where: {
            id: params.aulaId,
          },
        });

      const sessao =
        await tx.liveTransmissaoSessao.findUnique({
          where: {
            aulaAoVivoId: params.aulaId,
          },
        });

      const provisionamento =
        await tx.liveIvsProvisionamento.findUnique({
          where: {
            id: params.provisionamentoId,
          },
        });

      const agora = new Date();

      if (
        !aula ||
        !sessao ||
        !provisionamento ||

        sessao.id !== params.sessaoId ||

        provisionamento.sessaoId !==
          sessao.id ||

        provisionamento.aulaAoVivoId !==
          aula.id ||

        sessao.status !== "RESERVADA" ||

        sessao.expiraEm <= agora ||

        provisionamento.status !==
          "RESERVADO"
      ) {
        return null;
      }

      conferirCredenciaisSessao(sessao, params);
      if (sessao.tokenVersion !== params.tokenVersionAutenticada) {
        throw new LiveTransmissaoError(
          "LIVE_TOKEN_VERSION_ALTERADA", 401,
          "Sua autenticação foi alterada.",
        );
      }

      await validarVinculoSessaoTx(
        tx,
        aula,
        sessao,
      );

      const resultado =
        await tx.liveIvsProvisionamento.updateMany({
          where: {
            id: provisionamento.id,

            status:
              "RESERVADO",
          },

          data: {
            status:
              "CRIANDO",

            operacaoReservaId:
              reservaId,

            operacaoIniciadaEm:
              agora,

            operacaoReservadaAte:
              new Date(
                agora.getTime() + 120_000
              ),

            tentativas: {
              increment: 1,
            },
          },
        });

      if (resultado.count !== 1) {
        return null;
      }

      return {
        provisionamentoId:
          provisionamento.id,

        aulaId:
          aula.id,

        sessaoId:
          sessao.id,

        nomeCanal:
          provisionamento.nomeCanal,
        gravacaoAtiva: aula.gravacaoAtiva,

        reservaId,
      };
    },
  );
}

export async function marcarProvisionamentoParaReconciliacao(
  params: { aulaId: string; sessaoId: string; provisionamentoId: string; reservaId: string },
) {
  return executarTransacaoAutorizacao(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "AulaAoVivo" WHERE "id" = ${params.aulaId} FOR UPDATE`;
    const resultado = await tx.liveIvsProvisionamento.updateMany({
      where: {
        id: params.provisionamentoId, aulaAoVivoId: params.aulaId,
        sessaoId: params.sessaoId, status: "CRIANDO",
        operacaoReservaId: params.reservaId,
      },
      data: {
        status: "RECONCILIACAO_PENDENTE",
        ultimoErro: "IVS_RESULTADO_INDETERMINADO",
        proximaTentativaEm: new Date(),
      },
    });
    if (resultado.count === 1) {
      const sessao = await tx.liveTransmissaoSessao.findUnique({
        where: { aulaAoVivoId: params.aulaId },
      });
      if (sessao?.id === params.sessaoId) {
        await solicitarRevogacaoTransmissaoTx(tx, params.aulaId, "IVS_RESULTADO_INDETERMINADO");
      }
    }
    return { alterado: resultado.count === 1 };
  });
}

export type RecursosProvisionamentoIvs = {
  channelArn: string;
  streamKeyArn: string;
  ingestEndpoint: string;
  playbackUrl: string;
  streamKey: string;
  recordingConfigurationArn?: string | null;
  recordingS3Prefix?: string | null;
};

export type GatewayProvisionamentoIvs = {
  criarCanal(params: {
    provisionamentoId: string;
    aulaId: string;
    sessaoId: string;
    nomeCanal: string;
    gravacaoAtiva: boolean;
  }): Promise<RecursosProvisionamentoIvs>;
};

type Operacao = ReservarProvisionamentoParams & {
  provisionamentoId: string;
  reservaId: string;
};

function dadosRecursos(r: RecursosProvisionamentoIvs) {
  return {
    ivsChannelArn: r.channelArn,
    ivsStreamKeyArn: r.streamKeyArn,
    ingestEndpoint: r.ingestEndpoint,
    playbackUrl: r.playbackUrl,
    recordingConfigurationArn: r.recordingConfigurationArn ?? null,
    recordingS3Prefix: r.recordingS3Prefix ?? null,
  };
}

function recursosCompletos(r: RecursosProvisionamentoIvs) {
  return [r.channelArn, r.streamKeyArn, r.ingestEndpoint, r.playbackUrl, r.streamKey]
    .every(v => typeof v === "string" && v.trim().length > 0);
}

// Executar somente com uma resposta autenticada do gateway do servidor.
// Não receber recursos de req.body.
async function confirmarProvisionamentoIvs(
  params: Operacao,
  recursos: RecursosProvisionamentoIvs,
) {
  if (!recursosCompletos(recursos)) {
    throw new Error("IVS_RECURSOS_INCOMPLETOS");
  }

  return executarTransacaoAutorizacao(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "AulaAoVivo" WHERE "id" = ${params.aulaId} FOR UPDATE`;

    const aula = await tx.aulaAoVivo.findUniqueOrThrow({ where: { id: params.aulaId } });
    const sessao = await tx.liveTransmissaoSessao.findUnique({ where: { aulaAoVivoId: aula.id } });
    const registro = await tx.liveIvsProvisionamento.findUniqueOrThrow({
      where: { id: params.provisionamentoId },
    });

    if (
      registro.aulaAoVivoId !== aula.id ||
      registro.sessaoId !== params.sessaoId ||
      registro.operacaoReservaId !== params.reservaId ||
      registro.status !== "CRIANDO" ||
      !registro.operacaoReservadaAte ||
      registro.operacaoReservadaAte <= new Date()
    ) {
      throw new LiveTransmissaoError("LIVE_PROVISIONAMENTO_ALTERADO", 409,
        "O provisionamento não pode mais ser confirmado.");
    }

    conferirCredenciaisSessao(sessao, params);
    if (
      sessao.status !== "RESERVADA" || sessao.expiraEm <= new Date() ||
      sessao.tokenVersion !== params.tokenVersionAutenticada
    ) {
      throw new LiveTransmissaoError("LIVE_RESERVA_INVALIDA", 409,
        "A reserva da transmissão não está mais disponível.");
    }
    await validarVinculoSessaoTx(tx, aula, sessao);
    if (
      aula.gravacaoAtiva &&
      (!recursos.recordingConfigurationArn || !recursos.recordingS3Prefix)
    ) {
      throw new LiveTransmissaoError("LIVE_GRAVACAO_NAO_CONFIGURADA", 409,
        "A gravação solicitada não foi configurada.");
    }
    if (aula.streamKey || aula.ivsStreamKeyArn) {
      throw new LiveTransmissaoError("LIVE_IVS_LEGADO_PENDENTE", 409,
        "Os recursos anteriores precisam ser reconciliados.");
    }

    await tx.aulaAoVivo.update({
      where: { id: aula.id },
      data: {
        provedorStream: "AWS_IVS",
        ivsChannelArn: recursos.channelArn,
        ivsStreamKeyArn: recursos.streamKeyArn,
        ivsIngestEndpoint: recursos.ingestEndpoint,
        urlStream: recursos.playbackUrl,
        streamKey: null,
        ivsRecordingConfigurationArn: recursos.recordingConfigurationArn ?? null,
        ivsRecordingS3Prefix: recursos.recordingS3Prefix ?? null,
        ivsRecordingStatus: recursos.recordingConfigurationArn ? "CONFIGURADA" : null,
      },
    });
    await tx.liveTransmissaoSessao.update({
      where: { id: sessao.id },
      data: { ivsChannelArn: recursos.channelArn, ivsStreamKeyArn: recursos.streamKeyArn },
    });

    const ativa = await ativarSessaoTransmissaoTx(tx, {
      ...params, channelArn: recursos.channelArn, streamKeyArn: recursos.streamKeyArn,
    });

    await tx.liveIvsProvisionamento.update({
      where: { id: registro.id },
      data: {
        ...dadosRecursos(recursos),
        status: "CONFIGURADO",
        configuradoEm: new Date(),
        operacaoReservaId: null,
        operacaoReservadaAte: null,
        ultimoErro: null,
        proximaTentativaEm: null,
      },
    });
    return ativa;
  });
}

// Se AWS respondeu mas a autorização mudou, guardar os ARNs no histórico,
// sem publicar o canal nem entregar a credencial ao navegador.
async function registrarRecursosNaoEntregues(params: Operacao, recursos: RecursosProvisionamentoIvs) {
  return executarTransacaoAutorizacao(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "AulaAoVivo" WHERE "id" = ${params.aulaId} FOR UPDATE`;
    const atualizado = await tx.liveIvsProvisionamento.updateMany({
      where: {
        id: params.provisionamentoId, aulaAoVivoId: params.aulaId,
        sessaoId: params.sessaoId, operacaoReservaId: params.reservaId,
        status: { in: ["CRIANDO", "RECONCILIACAO_PENDENTE"] },
      },
      data: {
        ...dadosRecursos(recursos),
        status: "REVOGACAO_PENDENTE",
        operacaoReservaId: null,
        operacaoReservadaAte: null,
        proximaTentativaEm: new Date(),
        ultimoErro: "IVS_RECURSOS_NAO_ENTREGUES",
      },
    });
    if (atualizado.count !== 1) {
      throw new Error("LIVE_PROVISIONAMENTO_NAO_REGISTRADO");
    }
    const sessao = await tx.liveTransmissaoSessao.findUnique({
      where: { aulaAoVivoId: params.aulaId },
    });
    if (sessao?.id === params.sessaoId) {
      await solicitarRevogacaoTransmissaoTx(tx, params.aulaId, "IVS_RECURSOS_NAO_ENTREGUES");
    }
  });
}

export async function provisionarTransmissaoIvs(
  params: ReservarProvisionamentoParams,
  gateway: GatewayProvisionamentoIvs,
) {
  const registro = await reservarProvisionamentoIvs(params);
  const operacao = await adquirirProvisionamentoIvs({
    ...params, provisionamentoId: registro.provisionamento.id,
  });

  if (!operacao) {
    throw new LiveTransmissaoError("LIVE_PROVISIONAMENTO_OCUPADO", 409,
      "O provisionamento já foi iniciado.");
  }

  const credenciais = { ...params, ...operacao };
  let recursos: RecursosProvisionamentoIvs;
  try {
    // Fora da transação: não repetir CreateChannel automaticamente.
    recursos = await gateway.criarCanal({
      provisionamentoId: operacao.provisionamentoId,
      aulaId: operacao.aulaId,
      sessaoId: operacao.sessaoId,
      nomeCanal: operacao.nomeCanal,
      gravacaoAtiva: operacao.gravacaoAtiva,
    });
    if (!recursosCompletos(recursos)) {
      throw new Error("IVS_RECURSOS_INCOMPLETOS");
    }
  } catch {
    await marcarProvisionamentoParaReconciliacao(credenciais);
    throw new LiveTransmissaoError("IVS_RESULTADO_INDETERMINADO", 503,
      "A criação do canal exige reconciliação antes de uma nova tentativa.");
  }

  try {
    const ativa = await confirmarProvisionamentoIvs(credenciais, recursos);
    return {
      ...ativa, ingestEndpoint: recursos.ingestEndpoint,
      playbackUrl: recursos.playbackUrl, streamKey: recursos.streamKey,
    };
  } catch (error) {
    // Nenhuma credencial é devolvida se o commit de autorização falhar.
    await registrarRecursosNaoEntregues(credenciais, recursos);
    if (error instanceof LiveTransmissaoError) throw error;
    throw new LiveTransmissaoError("LIVE_PROVISIONAMENTO_NAO_CONFIRMADO", 503,
      "Não foi possível confirmar a transmissão.");
  }
}
