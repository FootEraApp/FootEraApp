import {
  IvsClient,
  StartViewerSessionRevocationCommand,
} from "@aws-sdk/client-ivs";
import {
  obterViewerIdIvs,
} from "./livePlaybackTokenService.js";
import {
  exigirOperacaoIvsRealPermitida,
} from "./ivsAmbienteService.js";

export type RevogarPlaybackParams = {
  channelArn: string;
  usuarioId: string;
  viewerIdSecret: string;
  versaoSessao: number;
};

export type GatewayRevogacaoPlayback = {
  revogar(
    channelArn: string,
    viewerId: string,
    versaoSessao: number,
  ): Promise<void>;
};

export async function revogarPlaybackUsuario(
  params: RevogarPlaybackParams,
  gateway: GatewayRevogacaoPlayback,
) {
  if (
    !/^arn:aws:ivs:[a-z0-9-]+:\d{12}:channel\/[a-zA-Z0-9-]+$/
      .test(params.channelArn)
  ) {
    throw new Error(
      "IVS_PLAYBACK_CHANNEL_ARN_INVALIDO"
    );
  }

  if (
    !Number.isSafeInteger(
        params.versaoSessao
    ) ||

    params.versaoSessao < 1 || params.versaoSessao > 2147483647
    ) {
    throw new Error(
        "IVS_PLAYBACK_VERSAO_INVALIDA"
    );
    }

  const viewerId =
    obterViewerIdIvs(
      params.channelArn,
      params.usuarioId,
      params.viewerIdSecret,
    );

  await gateway.revogar(
    params.channelArn,
    viewerId,
    params.versaoSessao,
  );
}

export function criarGatewayRevogacaoPlaybackReal():
  GatewayRevogacaoPlayback {

  const region =
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    "us-east-1";

  const ivs =
    new IvsClient({
      region,
      maxAttempts: 3,
    });

  return {
    async revogar(
    channelArn,
    viewerId,
    versaoSessao,
    ) {
      await exigirOperacaoIvsRealPermitida();

      if (
        process.env.ENABLE_IVS_PLAYBACK_REVOGACAO_REAL
          !== "true"
      ) {
        throw new Error(
          "IVS_PLAYBACK_REVOGACAO_DESABILITADA"
        );
      }

      const conta =
        String(
          process.env.AWS_ACCOUNT_ID ?? ""
        ).trim();

      if (
        !/^\d{12}$/.test(conta) ||

        !channelArn.startsWith(
          `arn:aws:ivs:${region}:${conta}:channel/`
        )
      ) {
        throw new Error(
          "IVS_PLAYBACK_CANAL_INVALIDO"
        );
      }

      await ivs.send(
        new StartViewerSessionRevocationCommand({
            channelArn,
            viewerId,
            viewerSessionVersionsLessThanOrEqualTo:
            versaoSessao,
        })
        );
    },
  };
}