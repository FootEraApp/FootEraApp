import {
  IvsClient,
  DeleteStreamKeyCommand,
  StopStreamCommand,
  GetStreamCommand,
  GetChannelCommand,
  ListStreamKeysCommand,
} from "@aws-sdk/client-ivs";
import {
  exigirOperacaoIvsRealPermitida,
} from "./ivsAmbienteService.js";
import { prisma } from "../prisma.js";

type RecursosRevogacaoIvs = {
  channelArn: string;
  streamKeyArn: string | null;
};

export interface GatewayRevogacaoIvs {
  excluirChave(
    streamKeyArn: string,
  ): Promise<void>;

  interromperStream(
    channelArn: string,
  ): Promise<void>;

  streamAtiva(
    channelArn: string,
  ): Promise<boolean>;

  confirmarCanalSemChaves?(
    channelArn: string,
  ): Promise<void>;
}

function nomeErro(error: unknown) {
  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error
  ) {
    return String(error.name);
  }

  return "";
}

export function criarGatewayRevogacaoIvsReal():
  GatewayRevogacaoIvs {

  const ivs = new IvsClient({
    region:
      process.env.AWS_REGION ||
      process.env.AWS_DEFAULT_REGION ||
      "us-east-1",
  });

  return {
    async excluirChave(streamKeyArn) {
      await exigirOperacaoIvsRealPermitida();

      try {
        await ivs.send(
          new DeleteStreamKeyCommand({
            arn: streamKeyArn,
          }),
        );
      } catch (error) {
        if (
          nomeErro(error) !==
            "ResourceNotFoundException"
        ) {
          throw error;
        }
      }
    },

    async interromperStream(channelArn) {
      await exigirOperacaoIvsRealPermitida();

      try {
        await ivs.send(
          new StopStreamCommand({
            channelArn,
          }),
        );
      } catch (error) {
        if (
          ![
            "ResourceNotFoundException",
            "ChannelNotBroadcasting",
          ].includes(nomeErro(error))
        ) {
          throw error;
        }
      }
    },

    async streamAtiva(channelArn) {
      await exigirOperacaoIvsRealPermitida();

      try {
        const resultado =
          await ivs.send(
            new GetStreamCommand({
              channelArn,
            }),
          );

        return Boolean(
          resultado.stream
        );
      } catch (error) {
        if (
          [
            "ResourceNotFoundException",
            "ChannelNotBroadcasting",
          ].includes(nomeErro(error))
        ) {
          return false;
        }

        throw error;
      }
    },
  };
}

export async function revogarRecursosIvs(
  recursos: RecursosRevogacaoIvs,
  gateway: GatewayRevogacaoIvs,
) {
  const channelArn =
    recursos.channelArn.trim();

  const streamKeyArn =
    recursos.streamKeyArn === null
      ? null
      : recursos.streamKeyArn.trim();

  if (
    !channelArn ||

    (
      streamKeyArn !== null &&
      !streamKeyArn
    )
  ) {
    throw new Error(
      "IVS_REVOGACAO_RECURSOS_INCOMPLETOS"
    );
  }

  if (streamKeyArn) {
    // Impedir uma nova conexão com
    // a chave anteriormente registrada.
    await gateway.excluirChave(
      streamKeyArn
    );

  } else {
    if (!gateway.confirmarCanalSemChaves) {
      throw new Error(
        "IVS_REVOGACAO_SEM_CONFIRMACAO_DE_CHAVES"
      );
    }

    await gateway.confirmarCanalSemChaves(
      channelArn
    );
  }

  await gateway.interromperStream(
    channelArn
  );

  if (
    await gateway.streamAtiva(
      channelArn
    )
  ) {
    throw new Error(
      "IVS_STREAM_AINDA_ATIVA"
    );
  }

  // Confirmar novamente após interromper.
  if (!streamKeyArn) {
    await gateway.confirmarCanalSemChaves!(
      channelArn
    );
  }

  return {
    chaveRevogada: true,
    streamEncerrada: true,
  };
}

export async function criarGatewayRevogacaoProvisionamentoReal(
  params: {
    aulaId: string;
    provisionamentoId: string;
  },
): Promise<GatewayRevogacaoIvs> {

  await exigirOperacaoIvsRealPermitida();

  const registro =
    await prisma.liveIvsProvisionamento.findUnique({
      where: {
        id: params.provisionamentoId,
      },
    });

  if (
    !registro ||
    registro.aulaAoVivoId !== params.aulaId ||
    !registro.ivsChannelArn
  ) {
    throw new Error(
      "IVS_PROVISIONAMENTO_INVALIDO"
    );
  }

  const channelArn =
    registro.ivsChannelArn;

  const streamKeyArn =
    registro.ivsStreamKeyArn;

  const region =
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    "us-east-1";

  const conta = String(
    process.env.AWS_ACCOUNT_ID ?? ""
  ).trim();

  if (!/^\d{12}$/.test(conta)) {
    throw new Error(
      "IVS_CONTA_AWS_NAO_CONFIGURADA"
    );
  }

  if (
    !channelArn.startsWith(
      `arn:aws:ivs:${region}:${conta}:channel/`
    ) ||

    (
      streamKeyArn !== null &&

      !streamKeyArn.startsWith(
        `arn:aws:ivs:${region}:${conta}:stream-key/`
      )
    )
  ) {
    throw new Error(
      "IVS_RECURSOS_PROPRIEDADE_INVALIDA"
    );
  }

  const ivs = new IvsClient({
    region,
  });

  await exigirOperacaoIvsRealPermitida();

  const resposta =
    await ivs.send(
      new GetChannelCommand({
        arn: channelArn,
      }),
    );

  const canal =
    resposta.channel;

  if (
    !canal ||

    canal.arn !== channelArn ||

    canal.name !==
      registro.nomeCanal ||

    canal.tags?.app !==
      "footera" ||

    canal.tags?.aulaAoVivoId !==
      registro.aulaAoVivoId ||

    canal.tags?.sessaoId !==
      registro.sessaoId ||

    canal.tags?.provisionamentoId !==
      registro.id
  ) {
    throw new Error(
      "IVS_CANAL_NAO_PERTENCE_PROVISIONAMENTO"
    );
  }

  const chavesEncontradas: string[] = [];

  let nextToken:
    string | undefined;

  do {
    await exigirOperacaoIvsRealPermitida();

    const pagina =
      await ivs.send(
        new ListStreamKeysCommand({
          channelArn,
          nextToken,
        }),
      );

    for (const chave of pagina.streamKeys ?? []) {
      if (
        !chave.arn ||
        chave.channelArn !== channelArn
      ) {
        throw new Error(
          "IVS_CHAVE_INCONSISTENTE"
        );
      }

      chavesEncontradas.push(
        chave.arn
      );
    }

    nextToken =
      pagina.nextToken;

  } while (nextToken);

  if (
    chavesEncontradas.some(
      arn => arn !== streamKeyArn
    )
  ) {
    throw new Error(
      "IVS_CHAVE_DIFERENTE_DA_GERACAO"
    );
  }

  const gateway =
    criarGatewayRevogacaoIvsReal();

  return {
    async confirmarCanalSemChaves(arn) {
      if (arn !== channelArn) {
        throw new Error(
          "IVS_CANAL_FORA_DO_PROVISIONAMENTO"
        );
      }

      let tokenPagina:
        string | undefined;

      do {
        await exigirOperacaoIvsRealPermitida();

        const pagina =
          await ivs.send(
            new ListStreamKeysCommand({
              channelArn,
              nextToken: tokenPagina,
            }),
          );

        if (
          (pagina.streamKeys ?? []).length > 0
        ) {
          throw new Error(
            "IVS_CANAL_AINDA_POSSUI_CHAVE"
          );
        }

        tokenPagina =
          pagina.nextToken;

      } while (tokenPagina);
    },

    async excluirChave(arn) {
      if (arn !== streamKeyArn) {
        throw new Error(
          "IVS_CHAVE_FORA_DO_PROVISIONAMENTO"
        );
      }

      await gateway.excluirChave(arn);
    },

    async interromperStream(arn) {
      if (arn !== channelArn) {
        throw new Error(
          "IVS_CANAL_FORA_DO_PROVISIONAMENTO"
        );
      }

      await gateway.interromperStream(arn);
    },

    async streamAtiva(arn) {
        if (arn !== channelArn) {
            throw new Error(
            "IVS_CANAL_FORA_DO_PROVISIONAMENTO"
            );
        }

        const ativa =
            await gateway.streamAtiva(arn);

        if (ativa) {
            return true;
        }

        let tokenPagina:
            string | undefined;

        do {
            await exigirOperacaoIvsRealPermitida();

            const pagina =
            await ivs.send(
                new ListStreamKeysCommand({
                channelArn,
                nextToken: tokenPagina,
                }),
            );

            if (
            (pagina.streamKeys ?? []).length > 0
            ) {
            throw new Error(
                "IVS_CANAL_AINDA_POSSUI_CHAVE"
            );
            }

            tokenPagina =
            pagina.nextToken;

        } while (tokenPagina);

        return false;
        },
  };
}