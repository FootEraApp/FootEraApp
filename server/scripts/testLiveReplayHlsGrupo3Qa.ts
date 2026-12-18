import assert from "node:assert/strict";

import {
  obterRaizReplayHls,
  resolverArquivoReplay,
  reescreverPlaylistReplay,
} from "../services/liveReplayHlsService.js";

let total = 0;

function pass(nome: string) {
  total++;
  console.log(`[PASS] ${nome}`);
}

const raiz =
  "ivs/v1/123456789012/canalQA/2026/12/10/10/00/gravacaoQA/media/hls/";

const masterKey =
  `${raiz}master.m3u8`;

assert.equal(
  obterRaizReplayHls(masterKey),
  raiz,
);

pass("Raiz da gravacao identificada");

assert.equal(
  resolverArquivoReplay(
    masterKey,
    "master.m3u8",
  ),
  masterKey,
);

pass("Master autorizado");

assert.equal(
  resolverArquivoReplay(
    masterKey,
    "720p/segmento001.ts",
  ),
  `${raiz}720p/segmento001.ts`,
);

pass("Segmento interno autorizado");

assert.throws(() =>
  resolverArquivoReplay(
    masterKey,
    "../arquivo.ts",
  )
);

pass("Travessia de diretorio recusada");

assert.throws(() =>
  resolverArquivoReplay(
    masterKey,
    "/outro-canal/video.ts",
  )
);

pass("Caminho absoluto recusado");

assert.throws(() =>
  resolverArquivoReplay(
    masterKey,
    "%2e%2e/video.ts",
  )
);

pass("Caminho codificado recusado");

assert.throws(() =>
  resolverArquivoReplay(
    masterKey,
    "https://example.com/video.ts",
  )
);

pass("URL externa recusada");

assert.throws(() =>
  resolverArquivoReplay(
    masterKey,
    "segredo.json",
  )
);

pass("Arquivo nao permitido recusado");

assert.throws(() =>
  obterRaizReplayHls(
    "documentos/master.m3u8",
  )
);

pass("Objeto fora do IVS recusado");

const gerarUrl =
  (arquivo: string) =>
    `/api/replay/arquivo?arquivo=${encodeURIComponent(
      arquivo
    )}`;

const master =
  reescreverPlaylistReplay({
    masterKey,

    arquivoPlaylist:
      "master.m3u8",

    conteudo:
      "#EXTM3U\n" +
      "#EXT-X-STREAM-INF:BANDWIDTH=1000000\n" +
      "720p/playlist.m3u8\n",

    gerarUrl,
  });

assert.ok(
  master.includes(
    gerarUrl(
      "720p/playlist.m3u8"
    )
  )
);

pass("Playlist secundaria protegida");

const playlist =
  reescreverPlaylistReplay({
    masterKey,

    arquivoPlaylist:
      "720p/playlist.m3u8",

    conteudo:
      "#EXTM3U\n" +
      "#EXT-X-MAP:URI=\"init.mp4\"\n" +
      "#EXTINF:5.0,\n" +
      "segmento001.m4s\n" +
      "#EXT-X-ENDLIST\n",

    gerarUrl,
  });

assert.ok(
  playlist.includes(
    gerarUrl(
      "720p/segmento001.m4s"
    )
  )
);

pass("Segmento convertido em rota protegida");

assert.ok(
  playlist.includes(
    `URI="${gerarUrl("720p/init.mp4")}"`
  )
);

pass("Referencia URI protegida");

assert.throws(() =>
  reescreverPlaylistReplay({
    masterKey,

    arquivoPlaylist:
      "master.m3u8",

    conteudo:
      "#EXTM3U\n" +
      "https://example.com/video.m3u8",

    gerarUrl,
  })
);

pass("Playlist com URL externa recusada");

assert.throws(() =>
  reescreverPlaylistReplay({
    masterKey,

    arquivoPlaylist:
      "master.m3u8",

    conteudo:
      "#EXTM3U\n" +
      "../../outro-canal/video.ts",

    gerarUrl,
  })
);

pass("Playlist fora da gravacao recusada");

assert.throws(() =>
  reescreverPlaylistReplay({
    masterKey,

    arquivoPlaylist:
      "master.m3u8",

    conteudo:
      "arquivo invalido",

    gerarUrl,
  })
);

pass("Manifesto invalido recusado");

assert.throws(() =>
  reescreverPlaylistReplay({
    masterKey,

    arquivoPlaylist:
      "720p/playlist.m3u8",

    conteudo:
      "#EXTM3U\n" +
      "../outra-playlist.m3u8",

    gerarUrl,
  })
);

pass(
  "Travessia interna recusada antes da normalizacao"
);

console.log(
  `\nTOTAL APROVADO: ${total}`
);

console.log(
  "REPLAY HLS GRUPO 3 QA OK"
);