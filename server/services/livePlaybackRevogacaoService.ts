import {
  IvsClient,
  StartViewerSessionRevocationCommand,
} from "@aws-sdk/client-ivs";
import {
  exigirOperacaoIvsRealPermitida,
} from "./ivsAmbienteService.js";


export type GatewayRevogacaoPlayback = {
  revogar(
    channelArn: string,
    viewerId: string,
    versaoSessao: number,
  ): Promise<void>;
};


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