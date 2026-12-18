import {
  S3Client,
  GetObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import type {
  GatewayDescobertaReplay,
} from "./liveReplayDescobertaService.js";
import {
  exigirOperacaoIvsRealPermitida,
} from "./ivsAmbienteService.js";
import {
  resolverArquivoReplay,
} from "./liveReplayHlsService.js";
import { Readable } from "node:stream";

let clienteS3Replay:
  S3Client | null = null;

function obterClienteS3Replay() {
  if (!clienteS3Replay) {
    clienteS3Replay =
      new S3Client({
        region:
          process.env.AWS_REGION ||
          process.env.AWS_DEFAULT_REGION ||
          "us-east-1",

        maxAttempts: 2,
      });
  }

  return clienteS3Replay;
}

export type ArquivoReplayParams = {
  bucket: string;
  masterKey: string;
  arquivo: string;
  range?: string;
};

export type ArquivoReplayResultado =
  | {
      tipo: "playlist";
      conteudo: string;
    }
  | {
      tipo: "midia";
      body: Readable;
      contentType?: string;
      contentLength?: number;
      contentRange?: string;
    };

type GatewayArquivoReplayQa = (
  params: ArquivoReplayParams
) => Promise<ArquivoReplayResultado>;

let gatewayArquivoReplayQa:
  GatewayArquivoReplayQa | null = null;

function exigirAmbienteReplayQa() {
  const banco = new URL(
    process.env.DATABASE_URL ?? ""
  );

  if (
    process.env.NODE_ENV !== "test" ||

    process.env.FOOTERA_QA_EVENTOS !== "true" ||

    process.env.IVS_OPERACOES_REAIS_HABILITADAS !== "false" ||

    !["localhost", "127.0.0.1"]
      .includes(banco.hostname) ||

    banco.port !== "5433" ||

    banco.pathname !== "/footera_billing_qa"
  ) {
    throw new Error(
      "REPLAY_GATEWAY_QA_PROIBIDO"
    );
  }
}

export function configurarGatewayArquivoReplayQa(
  gateway: GatewayArquivoReplayQa | null,
) {
  exigirAmbienteReplayQa();

  gatewayArquivoReplayQa = gateway;
}

export async function buscarArquivoReplayS3(
  params: ArquivoReplayParams,
): Promise<ArquivoReplayResultado> {

  if (
    process.env.ENABLE_REPLAY_PRIVADO !==
      "true"
  ) {
    throw new Error(
      "REPLAY_PRIVADO_DESABILITADO"
    );
  }

  const bucketPrincipal =
    String(
      process.env.AWS_S3_BUCKET ?? ""
    ).trim();

  const bucketGravacao =
    String(
      process.env.IVS_RECORDING_S3_BUCKET ||
      bucketPrincipal
    ).trim();

  if (
    !bucketPrincipal ||

    bucketGravacao !==
      bucketPrincipal ||

    params.bucket !==
      bucketPrincipal
  ) {
    throw new Error(
      "REPLAY_BUCKET_INCONSISTENTE"
    );
  }

  const key =
    resolverArquivoReplay(
      params.masterKey,
      params.arquivo,
    );

  const ehPlaylist =
    key.endsWith(".m3u8");

  const range =
    params.range?.trim();

  if (
    range &&
    !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)
  ) {
    throw new Error(
      "REPLAY_RANGE_INVALIDO"
    );
  }

  if (gatewayArquivoReplayQa) {
    exigirAmbienteReplayQa();

    return gatewayArquivoReplayQa({
        ...params,
        range,
    });
    }

    // Sem gateway QA, a proteção real
    // continua obrigatória.
    await exigirOperacaoIvsRealPermitida();

  const s3 = obterClienteS3Replay();

  const resposta =
    await s3.send(
      new GetObjectCommand({
        Bucket:
          bucketPrincipal,

        Key:
          key,

        ...(
          range &&
          !ehPlaylist
            ? { Range: range }
            : {}
        ),
      })
    );

  if (!resposta.Body) {
    throw new Error(
      "REPLAY_ARQUIVO_INDISPONIVEL"
    );
  }

  if (ehPlaylist) {
    if (
      resposta.ContentLength == null ||

      resposta.ContentLength >
        2 * 1024 * 1024
    ) {
      const body =
        resposta.Body as {
          destroy?: () => void;
        };

      body.destroy?.();

      throw new Error(
        "REPLAY_PLAYLIST_MUITO_GRANDE"
      );
    }

    return {
      tipo: "playlist" as const,

      conteudo:
        await resposta.Body
          .transformToString("utf-8"),
    };
  }

  if (!(resposta.Body instanceof Readable)) {
    throw new Error(
        "REPLAY_STREAM_INVALIDO"
    );
  }

  return {
    tipo: "midia",
    body: resposta.Body,
    contentType:
        resposta.ContentType,
    contentLength:
        resposta.ContentLength,
    contentRange:
        resposta.ContentRange,
  };
}

export function criarGatewayDescobertaReplayReal():
  GatewayDescobertaReplay {

  const s3 = obterClienteS3Replay();

  async function validarBucket(
    bucket: string,
  ) {
    await exigirOperacaoIvsRealPermitida();

    const principal =
      String(
        process.env.AWS_S3_BUCKET ?? ""
      ).trim();

    const gravacoes =
      String(
        process.env.IVS_RECORDING_S3_BUCKET ||
        principal
      ).trim();

    if (
      !principal ||
      principal !== gravacoes ||
      bucket !== principal
    ) {
      throw new Error(
        "REPLAY_BUCKET_INCONSISTENTE"
      );
    }
  }

  return {
    async listarChaves(
      bucket,
      prefixo,
    ) {
      await validarBucket(bucket);

      if (
        !/^ivs\/v1\/\d{12}\/[a-zA-Z0-9]+\/$/
          .test(prefixo)
      ) {
        throw new Error(
          "REPLAY_PREFIXO_INVALIDO"
        );
      }

      const chaves: string[] = [];

      let continuationToken:
        string | undefined;

      do {
        const resposta =
          await s3.send(
            new ListObjectsV2Command({
              Bucket: bucket,

              Prefix: prefixo,

              ContinuationToken:
                continuationToken,
            }),
          );

        for (
          const objeto of
          resposta.Contents ?? []
        ) {
          if (objeto.Key) {
            chaves.push(objeto.Key);
          }
        }

        if (
          resposta.IsTruncated &&
          !resposta.NextContinuationToken
        ) {
          throw new Error(
            "REPLAY_LISTAGEM_INCOMPLETA"
          );
        }

        continuationToken =
          resposta.IsTruncated
            ? resposta.NextContinuationToken
            : undefined;

      } while (continuationToken);

      return chaves;
    },

    async lerJson(bucket, key) {
      await validarBucket(bucket);

      if (
        !key.startsWith("ivs/v1/") ||

        !key.endsWith(
          "/events/recording-ended.json"
        ) ||

        /[\\?#%\x00-\x1f]/.test(key) ||

        key.split("/").some(
          parte =>
            !parte ||
            parte === "." ||
            parte === ".."
        )
      ) {
        throw new Error(
          "REPLAY_METADATA_KEY_INVALIDA"
        );
      }

      const resposta =
        await s3.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: key,
          }),
        );

      if (!resposta.Body) {
        throw new Error(
          "REPLAY_METADATA_INDISPONIVEL"
        );
      }

      if (
        resposta.ContentLength == null ||
        resposta.ContentLength > 262144
      ) {
        const body =
          resposta.Body as {
            destroy?: () => void;
          };

        body.destroy?.();

        throw new Error(
          "REPLAY_METADATA_MUITO_GRANDE"
        );
      }

      const texto =
        await resposta.Body
          .transformToString("utf-8");

      return JSON.parse(texto);
    },
  };
}