import path from "node:path";

const SUFIXO_MASTER =
  "/media/hls/master.m3u8";

export function obterRaizReplayHls(
  masterKey: string,
) {
  if (
    !masterKey.startsWith("ivs/v1/") ||

    !masterKey.endsWith(SUFIXO_MASTER) ||

    /[\\?#%\x00-\x1f]/.test(masterKey) ||

    masterKey.split("/").some(
      parte =>
        !parte ||
        parte === "." ||
        parte === ".."
    )
  ) {
    throw new Error(
      "REPLAY_MASTER_KEY_INVALIDA"
    );
  }

  return masterKey.slice(
    0,
    -"master.m3u8".length,
  );
}

export function resolverArquivoReplay(
  masterKey: string,
  arquivo: string,
) {
  const raiz =
    obterRaizReplayHls(masterKey);

  if (
    typeof arquivo !== "string" ||

    !arquivo ||

    arquivo.length > 2048 ||

    arquivo.startsWith("/") ||

    /[\\?#%:\x00-\x1f]/.test(arquivo) ||

    arquivo.split("/").some(
      parte =>
        !parte ||
        parte === "." ||
        parte === ".."
    )
  ) {
    throw new Error(
      "REPLAY_ARQUIVO_INVALIDO"
    );
  }

  if (
    !/\.(m3u8|ts|m4s|mp4|aac|vtt)$/i
      .test(arquivo)
  ) {
    throw new Error(
      "REPLAY_EXTENSAO_INVALIDA"
    );
  }

  const key =
    `${raiz}${arquivo}`;

  if (
    !key.startsWith(raiz) ||
    path.posix.normalize(key) !== key
  ) {
    throw new Error(
      "REPLAY_ARQUIVO_FORA_DA_RAIZ"
    );
  }

  return key;
}

export function reescreverPlaylistReplay(
  params: {
    masterKey: string;

    arquivoPlaylist: string;

    conteudo: string;

    gerarUrl: (
      arquivo: string
    ) => string;
  },
) {
  const {
    masterKey,
    arquivoPlaylist,
    conteudo,
    gerarUrl,
  } = params;

  resolverArquivoReplay(
    masterKey,
    arquivoPlaylist,
  );

  if (
    !conteudo.trimStart()
      .startsWith("#EXTM3U") ||

    conteudo.length >
      2 * 1024 * 1024
  ) {
    throw new Error(
      "REPLAY_PLAYLIST_INVALIDA"
    );
  }

  const diretorio =
    path.posix.dirname(
      arquivoPlaylist
    );

  function converterUri(
    uri: string
  ) {
    if (
        !uri ||
        uri.startsWith("/") ||
        /[\\?#%:\x00-\x1f]/.test(uri) ||
        uri.split("/").some(
            parte =>
            !parte ||
            parte === "." ||
            parte === ".."
        )
    ) {
      throw new Error(
        "REPLAY_URI_HLS_INVALIDA"
      );
    }

    const arquivo =
      path.posix.join(
        diretorio,
        uri,
      );

    resolverArquivoReplay(
      masterKey,
      arquivo,
    );

    return gerarUrl(arquivo);
  }

  return conteudo
    .split(/\r?\n/)
    .map(linha => {
      const texto =
        linha.trim();

      if (!texto) {
        return linha;
      }

      if (texto.startsWith("#")) {
        return linha.replace(
          /URI="([^"]+)"/g,

          (_match, uri: string) =>
            `URI="${converterUri(uri)}"`,
        );
      }

      return converterUri(texto);
    })
    .join("\n");
}