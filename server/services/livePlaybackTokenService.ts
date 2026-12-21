import jwt from "jsonwebtoken";
import {
  createPrivateKey,
  createHmac,
} from "node:crypto";

const PLAYBACK_TTL_SEGUNDOS = 60;

export function obterViewerIdIvs(
  channelArn: string,
  usuarioId: string,
  viewerIdSecret: string,
) {
  const segredo =
    viewerIdSecret.trim();

  if (
    !channelArn.trim() ||

    !usuarioId.trim() ||

    segredo.length < 32
  ) {
    throw new Error(
      "IVS_VIEWER_IDENTIDADE_INVALIDA"
    );
  }

  return createHmac(
    "sha256",
    segredo,
  )
    .update(
      `${channelArn.trim()}:${usuarioId.trim()}`
    )
    .digest("hex")
    .slice(0, 40);
}

export type CriarPlaybackTokenParams = {
  channelArn: string;
  playbackUrl: string;
  usuarioId: string;
  privateKeyPem: string;
  viewerIdSecret: string;
  agora?: Date;
  versaoSessao?: number;
};

export function criarPlaybackTokenIvs(
  params: CriarPlaybackTokenParams,
) {
  const channelArn =
    params.channelArn.trim();

  const usuarioId =
    params.usuarioId.trim();

  if (
    !/^arn:aws:ivs:[a-z0-9-]+:\d{12}:channel\/[a-zA-Z0-9-]+$/
      .test(channelArn)
  ) {
    throw new Error(
      "IVS_PLAYBACK_CHANNEL_ARN_INVALIDO"
    );
  }

  if (!usuarioId) {
    throw new Error(
      "IVS_PLAYBACK_USUARIO_INVALIDO"
    );
  }

  const url =
    new URL(params.playbackUrl);

  if (
    url.protocol !== "https:" ||

    !url.hostname.endsWith(
      ".playback.live-video.net"
    ) ||

    url.username ||

    url.password ||

    url.hash ||

    !url.pathname.endsWith(".m3u8")
  ) {
    throw new Error(
      "IVS_PLAYBACK_URL_INVALIDA"
    );
  }

  const segredoViewer =
    params.viewerIdSecret.trim();

  if (segredoViewer.length < 32) {
    throw new Error(
      "IVS_PLAYBACK_VIEWER_SECRET_INVALIDO"
    );
  }

  const chave =
    createPrivateKey(
      params.privateKeyPem
        .replace(/\\n/g, "\n")
        .trim()
    );

  if (
    chave.asymmetricKeyType !== "ec" ||

    chave.asymmetricKeyDetails
      ?.namedCurve !== "secp384r1"
  ) {
    throw new Error(
      "IVS_PLAYBACK_CHAVE_INVALIDA"
    );
  }

  const agora =
    params.agora ??
    new Date();

  const agoraSegundos =
    Math.floor(
      agora.getTime() / 1000
    );

  if (
    !Number.isSafeInteger(
      agoraSegundos
    )
  ) {
    throw new Error(
      "IVS_PLAYBACK_DATA_INVALIDA"
    );
  }

  const exp =
    agoraSegundos +
    PLAYBACK_TTL_SEGUNDOS;

  const versaoSessao =
    params.versaoSessao ?? 1;

    if (
    !Number.isSafeInteger(
        versaoSessao
    ) ||

    versaoSessao < 1 || versaoSessao > 2147483647
    ) {
    throw new Error(
        "IVS_PLAYBACK_VERSAO_INVALIDA"
    );
    }

  const viewerId =
    obterViewerIdIvs(
        channelArn,
        usuarioId,
        segredoViewer,
    );

  const token =
    jwt.sign(
      {
        "aws:channel-arn":
          channelArn,

        "aws:viewer-id":
        viewerId,

        "aws:viewer-session-version":
        versaoSessao,

        exp,
      },

      chave,

      {
        algorithm: "ES384",

        noTimestamp: true,
      },
    );

  url.searchParams.set(
    "token",
    token,
  );

  return {
    url: url.toString(),
    expiraEm:
      new Date(
        exp * 1000
      ).toISOString(),
    viewerId,
    versaoSessao,
  };
}