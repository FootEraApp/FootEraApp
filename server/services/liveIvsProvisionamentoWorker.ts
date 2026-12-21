import { randomUUID } from "node:crypto";
import { executarTransacaoAutorizacao } from "./transacaoAutorizacaoService.js";
import { solicitarRevogacaoTransmissaoTx, validarVinculoSessaoTx, LiveTransmissaoError } from "./liveTransmissaoSessaoService.js";
import { revogarRecursosIvs, type GatewayRevogacaoIvs } from "./ivsRevogacaoService.js";

type Alvo = { aulaId: string; provisionamentoId: string };
const RESERVA_MS = 120_000;

export async function revisarProvisionamentoIvs(alvo: Alvo) {
  return executarTransacaoAutorizacao(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "AulaAoVivo" WHERE "id" = ${alvo.aulaId} FOR UPDATE`;
    const aula = await tx.aulaAoVivo.findUnique({ where: { id: alvo.aulaId } });
    const registro = await tx.liveIvsProvisionamento.findUnique({ where: { id: alvo.provisionamentoId } });
    if (!aula || !registro || registro.aulaAoVivoId !== aula.id) return { alterado: false };
    if (!["RESERVADO", "CRIANDO", "CONFIGURADO"].includes(registro.status)) return { alterado: false };

    const sessao = await tx.liveTransmissaoSessao.findUnique({ where: { aulaAoVivoId: aula.id } });
    const agora = new Date();
    const mesmaSessao = sessao?.id === registro.sessaoId;
    let valida = false;
    if (sessao && mesmaSessao &&
        sessao.status === (registro.status === "CONFIGURADO" ? "ATIVA" : "RESERVADA") &&
        sessao.expiraEm > agora) {
      try {
        await validarVinculoSessaoTx(tx, aula, sessao);
        valida = true;
      } catch (erro) {
        if (!(erro instanceof LiveTransmissaoError)) throw erro;
      }
    }
    const criacaoExpirada = registro.status === "CRIANDO" &&
      (!registro.operacaoReservadaAte || registro.operacaoReservadaAte <= agora);
    if (valida && !criacaoExpirada) return { alterado: false };

    if (mesmaSessao) {
      await solicitarRevogacaoTransmissaoTx(tx, aula.id, "IVS_PROVISIONAMENTO_SEM_AUTORIZACAO");
    }

    if (registro.status === "RESERVADO") {
      if (registro.ivsChannelArn || registro.ivsStreamKeyArn) {
        throw new Error("LIVE_PROVISIONAMENTO_RESERVADO_COM_RECURSOS");
      }
      await tx.liveIvsProvisionamento.update({
        where: { id: registro.id },
        data: { status: "REVOGADO", revogadoEm: agora, proximaTentativaEm: null },
      });
      if (mesmaSessao) {
        await tx.liveTransmissaoSessao.updateMany({
          where: { id: registro.sessaoId, status: "REVOGACAO_PENDENTE", ivsStreamKeyArn: null },
          data: { status: "REVOGADA", revogadaEm: agora, proximaTentativaEm: null },
        });
      }
    } else {
      await tx.liveIvsProvisionamento.update({
        where: { id: registro.id },
        data: {
          status: registro.status === "CRIANDO" ? "RECONCILIACAO_PENDENTE" : "REVOGACAO_PENDENTE",
          ultimoErro: registro.status === "CRIANDO" ? "IVS_RESULTADO_INDETERMINADO" : null,
          proximaTentativaEm: agora,
        },
      });
    }
    return { alterado: true };
  });
}

export async function revogarProvisionamentoIvs(alvo: Alvo, gateway: GatewayRevogacaoIvs) {
  const reservaId = randomUUID();
  const reserva = await executarTransacaoAutorizacao(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "AulaAoVivo" WHERE "id" = ${alvo.aulaId} FOR UPDATE`;
    const registro = await tx.liveIvsProvisionamento.findUnique({ where: { id: alvo.provisionamentoId } });
    const agora = new Date();
    if (!registro || registro.aulaAoVivoId !== alvo.aulaId ||
        !registro.ivsChannelArn ||
        (registro.proximaTentativaEm && registro.proximaTentativaEm > agora) ||
        !(registro.status === "REVOGACAO_PENDENTE" ||
          (registro.status === "REVOGANDO" && registro.operacaoReservadaAte !== null &&
            registro.operacaoReservadaAte <= agora))) return null;

    const sessao =
      await tx.liveTransmissaoSessao.findUnique({
        where: {
          aulaAoVivoId: alvo.aulaId,
        },
      });

    if (
      sessao &&
      sessao.id !== registro.sessaoId &&

      (
        sessao.status === "ATIVA" ||
        sessao.status === "RESERVADA"
      ) &&

      (
        sessao.ivsChannelArn ===
          registro.ivsChannelArn ||

        (
          registro.ivsStreamKeyArn !== null &&

          sessao.ivsStreamKeyArn ===
            registro.ivsStreamKeyArn
        )
      )
    ) {
      throw new Error(
        "LIVE_IVS_CANAL_REUTILIZADO"
      );
    }

    if (sessao?.id === registro.sessaoId) {
      await solicitarRevogacaoTransmissaoTx(tx, alvo.aulaId, "IVS_REVOGACAO_PENDENTE");
    }
    await tx.liveIvsProvisionamento.update({
      where: { id: registro.id },
      data: {
        status: "REVOGANDO", operacaoReservaId: reservaId,
        operacaoIniciadaEm: agora,
        operacaoReservadaAte: new Date(agora.getTime() + RESERVA_MS),
        tentativas: { increment: 1 },
      },
    });
    return { channelArn: registro.ivsChannelArn, streamKeyArn: registro.ivsStreamKeyArn, sessaoId: registro.sessaoId };
  });
  if (!reserva) return { processada: false, revogada: false, ignorada: true };

  let etapaRevogacao = "VALIDACAO_RECURSOS";

  const gatewayComDiagnostico: GatewayRevogacaoIvs = {
    async excluirChave(arn) {
      etapaRevogacao = "DeleteStreamKey";

      await gateway.excluirChave(arn);
    },

    async interromperStream(arn) {
      etapaRevogacao = "StopStream";

      await gateway.interromperStream(arn);
    },

    async streamAtiva(arn) {
      etapaRevogacao = "GetStream/ListStreamKeys";

      return gateway.streamAtiva(arn);
    },

    ...(gateway.confirmarCanalSemChaves
      ? {
          async confirmarCanalSemChaves(arn: string) {
            etapaRevogacao = "ListStreamKeys";

            await gateway.confirmarCanalSemChaves!(arn);
          },
        }
      : {}),
  };

  try {
    await revogarRecursosIvs(
      reserva,
      gatewayComDiagnostico
    );
  } catch (error: unknown) {
    const erro = error as {
      name?: string;
      message?: string;
      $metadata?: {
        httpStatusCode?: number;
        requestId?: string;
      };
    } | null;

    const codigoInterno =
      typeof erro?.message === "string" &&
      /^IVS_[A-Z0-9_]+$/.test(erro.message)
        ? erro.message
        : undefined;

    console.error(
      "[LIVE-IVS] Falha detalhada na revogacao.",
      {
        aulaId: alvo.aulaId,
        provisionamentoId: alvo.provisionamentoId,
        etapa: etapaRevogacao,
        erro: erro?.name ?? "UNKNOWN_ERROR",
        codigoInterno,
        statusHttp: erro?.$metadata?.httpStatusCode,
        requestId: erro?.$metadata?.requestId,
      }
    );

    await executarTransacaoAutorizacao(async tx => {
      await tx.liveIvsProvisionamento.updateMany({
        where: { id: alvo.provisionamentoId, status: "REVOGANDO", operacaoReservaId: reservaId },
        data: {
          status: "REVOGACAO_PENDENTE", operacaoReservaId: null,
          operacaoReservadaAte: null, proximaTentativaEm: new Date(Date.now() + 5000),
          ultimoErro: "IVS_REVOGACAO_FALHOU",
        },
      });
    });
    return { processada: true, revogada: false, ignorada: false };
  }
  return executarTransacaoAutorizacao(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "AulaAoVivo" WHERE "id" = ${alvo.aulaId} FOR UPDATE`;
    const registro = await tx.liveIvsProvisionamento.findUnique({ where: { id: alvo.provisionamentoId } });
    if (
      !registro ||
      registro.aulaAoVivoId !==
        alvo.aulaId ||
      registro.sessaoId !==
        reserva.sessaoId ||
      registro.status !== "REVOGANDO" ||
      registro.operacaoReservaId !==
        reservaId ||
      registro.ivsChannelArn !==
        reserva.channelArn ||
      registro.ivsStreamKeyArn !==
        reserva.streamKeyArn
    ) {
      return { processada: true, revogada: false, ignorada: true };
    }
    const sessao = await tx.liveTransmissaoSessao.findUnique({ where: { aulaAoVivoId: alvo.aulaId } });
    if (sessao?.id === registro.sessaoId) {
      await tx.aulaAoVivo.updateMany({
        where: { id: alvo.aulaId, ivsChannelArn: reserva.channelArn, ivsStreamKeyArn: reserva.streamKeyArn },
        data: { streamKey: null, ivsStreamKeyArn: null },
      });
      await tx.liveTransmissaoSessao.updateMany({
        where: { id: sessao.id, status: { in: ["REVOGACAO_PENDENTE", "REVOGANDO"] } },
        data: {
          status: "REVOGADA", revogadaEm: new Date(), ivsStreamKeyArn: null,
          revogacaoReservaId: null, revogacaoReservadaAte: null,
          proximaTentativaEm: null, ultimoErroRevogacao: null,
        },
      });
    }
    await tx.liveIvsProvisionamento.update({
      where: { id: registro.id },
      data: {
        status: "REVOGADO", revogadoEm: new Date(),
        operacaoReservaId: null, operacaoReservadaAte: null,
        proximaTentativaEm: null, ultimoErro: null,
      },
    });
    return { processada: true, revogada: true, ignorada: false };
  });
}

export async function liberarSessaoSemProvisionamento(
  params: {
    aulaId: string;
    sessaoId: string;
  },
) {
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

        sessao.status !==
          "REVOGACAO_PENDENTE"
      ) {
        return {
          liberada: false,
          motivo: "SESSAO_NAO_APLICAVEL",
        };
      }

      const provisionamento =
        await tx.liveIvsProvisionamento.findUnique({
          where: {
            sessaoId: sessao.id,
          },

          select: {
            id: true,
          },
        });

      if (provisionamento) {
        return {
          liberada: false,
          motivo: "POSSUI_PROVISIONAMENTO",
        };
      }
      
      if (
        aula.streamKey ||
        aula.ivsStreamKeyArn ||
        sessao.ivsStreamKeyArn
      ) {
        return {
          liberada: false,
          motivo: "RECURSOS_LEGADOS_PENDENTES",
        };
      }

      const canal =
        aula.ivsChannelArn;

      if (
        sessao.ivsChannelArn !== canal
      ) {
        return {
          liberada: false,
          motivo: "RECURSOS_INCONSISTENTES",
        };
      }

      if (canal) {
        const historico =
          await tx.liveIvsProvisionamento.findFirst({
            where: {
              aulaAoVivoId: aula.id,
              ivsChannelArn: canal,
              status: "REVOGADO",
            },

            select: {
              id: true,
            },
          });

        if (!historico) {
          return {
            liberada: false,
            motivo: "CANAL_LEGADO_PENDENTE",
          };
        }
      }

      const resultado =
        await tx.liveTransmissaoSessao.updateMany({
          where: {
            id: sessao.id,

            status:
              "REVOGACAO_PENDENTE",
          },

          data: {
            status: "REVOGADA",

            revogadaEm:
              new Date(),

            proximaTentativaEm:
              null,

            revogacaoReservaId:
              null,

            revogacaoReservadaAte:
              null,

            ultimoErroRevogacao:
              null,
          },
        });

      return {
        liberada: resultado.count === 1,
        motivo: "SEM_RECURSOS_NOVOS",
      };
    },
  );
}