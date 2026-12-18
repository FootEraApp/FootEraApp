import {
  IvsClient,
  CreateChannelCommand,
  CreateStreamKeyCommand,
  ChannelType,
  ChannelLatencyMode,
  GetRecordingConfigurationCommand,
  ListChannelsCommand,
  GetChannelCommand,
  ListStreamKeysCommand,
  type ListChannelsCommandOutput,
  type ListStreamKeysCommandOutput,
  type StreamKeySummary,
  ListStreamSessionsCommand,
  type ListStreamSessionsCommandOutput,
} from "@aws-sdk/client-ivs";
import type {
  GatewayProvisionamentoIvs,
} from "./liveIvsProvisionamentoService.js";
import {
  LiveTransmissaoError,
} from "./liveTransmissaoSessaoService.js";
import {
  exigirOperacaoIvsRealPermitida,
} from "./ivsAmbienteService.js";
import type {
  GatewayReconciliacaoIvs,
  CanalIvsEncontrado,
} from "./liveIvsReconciliacaoService.js";

const ivsClient = new IvsClient({
  region:
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    "us-east-1",
});

type CriarCanalIvsParams = {
  nome: string;
};

export function exigirConfiguracaoPlaybackPrivado() {
  if (
    process.env.ENABLE_IVS_PLAYBACK_PRIVADO !==
      "true"
  ) {
    return;
  }

  if (
    process.env.ENABLE_LIVE_PLAYBACK_SCHEDULER !==
      "true" ||

    process.env.ENABLE_IVS_PLAYBACK_REVOGACAO_REAL !==
      "true"
  ) {
    throw new LiveTransmissaoError(
      "IVS_PLAYBACK_PROTECAO_INCOMPLETA",

      503,

      "A proteção da reprodução ainda não está configurada.",
    );
  }
}

export async function criarCanalIvsParaAula(
  { nome }: CriarCanalIvsParams
) {
  await exigirOperacaoIvsRealPermitida();
  exigirConfiguracaoPlaybackPrivado();

  const createChannel = await ivsClient.send(
    new CreateChannelCommand({
      name: nome,

      type:
        (process.env.IVS_CHANNEL_TYPE as ChannelType) ||
        "STANDARD",

      latencyMode:
        (process.env.IVS_LATENCY_MODE as ChannelLatencyMode) ||
        "LOW",

      authorized: process.env.ENABLE_IVS_PLAYBACK_PRIVADO === "true",
    })
  );

  const channel = createChannel.channel;

  if (
    !channel?.arn ||
    !channel?.ingestEndpoint ||
    !channel?.playbackUrl
  ) {
    throw new Error(
      "Falha ao criar canal IVS. Dados do canal incompletos."
    );
  }

  let streamKey = createChannel.streamKey;

  if (!streamKey?.arn || !streamKey?.value) {
    await exigirOperacaoIvsRealPermitida();

    const createStreamKey = await ivsClient.send(
      new CreateStreamKeyCommand({
        channelArn: channel.arn,
      })
    );

    streamKey = createStreamKey.streamKey;
  }

  if (!streamKey?.arn || !streamKey?.value) {
    throw new Error(
      "Falha ao criar stream key IVS."
    );
  }

  return {
    channelArn: channel.arn,
    streamKeyArn: streamKey.arn,
    ingestEndpoint: channel.ingestEndpoint,
    playbackUrl: channel.playbackUrl,
    streamKey: streamKey.value,
  };
}

export function criarGatewayProvisionamentoIvsReal():
  GatewayProvisionamentoIvs {

  const region =
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    "us-east-1";

  const ivs = new IvsClient({
    region,
    maxAttempts: 1,
  });

  return {
    async criarCanal(params) {
      await exigirOperacaoIvsRealPermitida();
      exigirConfiguracaoPlaybackPrivado();

      const conta = String(
        process.env.AWS_ACCOUNT_ID ?? ""
      ).trim();

      if (!/^\d{12}$/.test(conta)) {
        throw new Error(
          "IVS_CONTA_AWS_NAO_CONFIGURADA"
        );
      }

      if (
        params.nomeCanal !==
        `footera-live-${params.provisionamentoId}`
      ) {
        throw new Error(
          "IVS_NOME_PROVISIONAMENTO_INVALIDO"
        );
      }

      let recordingConfigurationArn:
        string | undefined;

      if (params.gravacaoAtiva) {
        if (
          process.env.IVS_RECORDING_ENABLED !== "true"
        ) {
          throw new LiveTransmissaoError(
            "IVS_GRAVACAO_DESABILITADA",
            503,
            "A gravação automática não está disponível.",
          );
        }

        const arn = String(
          process.env
            .IVS_RECORDING_CONFIGURATION_ARN ?? ""
        ).trim();

        const prefixoEsperado =
          `arn:aws:ivs:${region}:${conta}:recording-configuration/`;

        if (
          !arn.startsWith(prefixoEsperado) ||
          !/^[a-zA-Z0-9-]+$/.test(
            arn.slice(prefixoEsperado.length)
          )
        ) {
          throw new Error(
            "IVS_RECORDING_ARN_INVALIDO"
          );
        }

        await exigirOperacaoIvsRealPermitida();

        const resposta =
          await ivs.send(
            new GetRecordingConfigurationCommand({
              arn,
            }),
          );

        if (
          resposta.recordingConfiguration?.state
            !== "ACTIVE"
        ) {
          throw new Error(
            "IVS_RECORDING_NAO_ATIVA"
          );
        }

        const bucketPrincipal =
          String(
            process.env.AWS_S3_BUCKET ?? ""
          ).trim();

        const bucketEsperado =
          String(
            process.env.IVS_RECORDING_S3_BUCKET ||
            bucketPrincipal
          ).trim();

        const bucketConfigurado =
          String(
            resposta.recordingConfiguration
              ?.destinationConfiguration
              ?.s3
              ?.bucketName ?? ""
          ).trim();

        if (
          !bucketPrincipal ||

          bucketEsperado !==
            bucketPrincipal ||

          bucketConfigurado !==
            bucketPrincipal
        ) {
          throw new LiveTransmissaoError(
            "IVS_BUCKET_GRAVACAO_INCONSISTENTE",

            503,

            "A configuração de gravação deve utilizar o bucket de conteúdo do aplicativo.",
          );
        }

        recordingConfigurationArn = arn;
      }

      await exigirOperacaoIvsRealPermitida();

      const resposta =
        await ivs.send(
          new CreateChannelCommand({
            name: params.nomeCanal,

            type: "STANDARD",
            latencyMode: "LOW",

            authorized: process.env.ENABLE_IVS_PLAYBACK_PRIVADO === "true",

            recordingConfigurationArn,

            tags: {
              app: "footera",

              aulaAoVivoId:
                params.aulaId,

              sessaoId:
                params.sessaoId,

              provisionamentoId:
                params.provisionamentoId,

              gravacaoAtiva:
                String(params.gravacaoAtiva),
            },
          }),
        );

      const canal =
        resposta.channel;

      const chave =
        resposta.streamKey;

      if (
        !canal?.arn ||
        !canal.ingestEndpoint ||
        !canal.playbackUrl ||
        !chave?.arn ||
        !chave.value
      ) {
        // Nao criar novamente.
        // O servico registra resultado indeterminado.

        throw new Error(
          "IVS_RECURSOS_INCOMPLETOS"
        );
      }

      const prefixoCanal =
        `arn:aws:ivs:${region}:${conta}:channel/`;

      const prefixoChave =
        `arn:aws:ivs:${region}:${conta}:stream-key/`;

      if (
        !canal.arn.startsWith(prefixoCanal) ||
        !chave.arn.startsWith(prefixoChave) ||
        chave.channelArn !== canal.arn
      ) {
        throw new Error(
          "IVS_RECURSOS_PROPRIEDADE_INVALIDA"
        );
      }

      return {
        channelArn:
          canal.arn,

        streamKeyArn:
          chave.arn,

        ingestEndpoint:
          canal.ingestEndpoint,

        playbackUrl:
          canal.playbackUrl,

        streamKey:
          chave.value,

        recordingConfigurationArn:
          recordingConfigurationArn ?? null,

        recordingS3Prefix:
          recordingConfigurationArn
            ? `ivs/v1/${conta}/`
            : null,
      };
    },
  };
}

export function criarGatewayReconciliacaoIvsReal():
  GatewayReconciliacaoIvs {

  const region =
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    "us-east-1";

  const ivs = new IvsClient({
    region,
    maxAttempts: 3,
  });

  return {
    async localizarCanais(params) {
      await exigirOperacaoIvsRealPermitida();

      const conta = String(
        process.env.AWS_ACCOUNT_ID ?? ""
      ).trim();

      if (!/^\d{12}$/.test(conta)) {
        throw new Error(
          "IVS_CONTA_AWS_NAO_CONFIGURADA"
        );
      }

      if (
        params.nomeCanal !==
        `footera-live-${params.provisionamentoId}`
      ) {
        throw new Error(
          "IVS_NOME_PROVISIONAMENTO_INVALIDO"
        );
      }

      const encontrados:
        CanalIvsEncontrado[] = [];

      const canaisVerificados =
        new Set<string>();

      let nextToken:
        string | undefined;

      do {
        await exigirOperacaoIvsRealPermitida();

        const pagina: ListChannelsCommandOutput =
          await ivs.send(
            new ListChannelsCommand({
              filterByName:
                params.nomeCanal,

              nextToken,
            }),
          );

        for (
          const resumo of
          pagina.channels ?? []
        ) {
          if (
            resumo.name !==
            params.nomeCanal
          ) {
            continue;
          }

          if (
            !resumo.arn ||

            !resumo.arn.startsWith(
              `arn:aws:ivs:${region}:${conta}:channel/`
            )
          ) {
            throw new Error(
              "IVS_CANAL_PROPRIEDADE_INVALIDA"
            );
          }

          if (
            canaisVerificados.has(
              resumo.arn
            )
          ) {
            continue;
          }

          canaisVerificados.add(
            resumo.arn
          );

          await exigirOperacaoIvsRealPermitida();

          const detalhes =
            await ivs.send(
              new GetChannelCommand({
                arn: resumo.arn,
              }),
            );

          const canal =
            detalhes.channel;

          if (
            !canal ||

            canal.arn !==
              resumo.arn ||

            canal.name !==
              params.nomeCanal ||

            canal.tags?.app !==
              "footera" ||

            canal.tags?.aulaAoVivoId !==
              params.aulaId ||

            canal.tags?.sessaoId !==
              params.sessaoId ||

            canal.tags?.provisionamentoId !==
              params.provisionamentoId
          ) {
            throw new Error(
              "IVS_CANAL_PROPRIEDADE_INCONSISTENTE"
            );
          }

          const chaves =
            new Set<string>();

          let chaveNextToken:
            string | undefined;

          do {
            await exigirOperacaoIvsRealPermitida();

            const paginaChaves: ListStreamKeysCommandOutput =
              await ivs.send(
                new ListStreamKeysCommand({
                  channelArn:
                    canal.arn,

                  nextToken:
                    chaveNextToken,
                }),
              );

            const chavesDaPagina: StreamKeySummary[] =
              paginaChaves.streamKeys ?? [];

            for (const chave of chavesDaPagina) {
              if (
                !chave.arn ||

                chave.channelArn !==
                  canal.arn ||

                !chave.arn.startsWith(
                  `arn:aws:ivs:${region}:${conta}:stream-key/`
                )
              ) {
                throw new Error(
                  "IVS_CHAVE_PROPRIEDADE_INVALIDA"
                );
              }

              chaves.add(
                chave.arn
              );
            }

            chaveNextToken =
              paginaChaves.nextToken;

          } while (chaveNextToken);

          if (chaves.size > 1) {
            throw new Error(
              "IVS_MULTIPLAS_CHAVES_ENCONTRADAS"
            );
          }

          encontrados.push({
            channelArn:
              canal.arn,

            streamKeyArn:
              Array.from(chaves)[0] ??
              null,

            nomeCanal:
              params.nomeCanal,

            aulaId:
              params.aulaId,

            sessaoId:
              params.sessaoId,

            provisionamentoId:
              params.provisionamentoId,
          });
        }

        nextToken =
          pagina.nextToken;

      } while (nextToken);

      return encontrados;
    },
  };
}

export type SessaoHistoricoIvs = {
  streamId: string;
  iniciouEm: Date;
  finalizouEm: Date | null;
};

export async function listarHistoricoTransmissoesIvs(
  channelArn: string,
): Promise<SessaoHistoricoIvs[]> {
  await exigirOperacaoIvsRealPermitida();

  const region =
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    "us-east-1";

  const conta =
    String(
      process.env.AWS_ACCOUNT_ID ?? ""
    ).trim();

  const prefixo =
    `arn:aws:ivs:${region}:${conta}:channel/`;

  if (
    !/^\d{12}$/.test(conta) ||

    !channelArn.startsWith(prefixo) ||

    !/^[a-zA-Z0-9]+$/.test(
      channelArn.slice(prefixo.length)
    )
  ) {
    throw new Error(
      "IVS_HISTORICO_CANAL_INVALIDO"
    );
  }

  const sessoes:
    SessaoHistoricoIvs[] = [];

  const ids =
    new Set<string>();

  const tokens =
    new Set<string>();

  let nextToken:
    string | undefined;

  do {
    await exigirOperacaoIvsRealPermitida();

    const resposta:
      ListStreamSessionsCommandOutput =
        await ivsClient.send(
          new ListStreamSessionsCommand({
            channelArn,
            nextToken,
          })
        );

    for (
      const sessao of
      resposta.streamSessions ?? []
    ) {
      if (
        !sessao.streamId ||

        !sessao.startTime ||

        !Number.isFinite(
          sessao.startTime.getTime()
        )
      ) {
        throw new Error(
          "IVS_HISTORICO_SESSAO_INVALIDA"
        );
      }

      if (
        sessao.endTime &&
        (
          !Number.isFinite(
            sessao.endTime.getTime()
          ) ||

          sessao.endTime <
            sessao.startTime
        )
      ) {
        throw new Error(
          "IVS_HISTORICO_DATAS_INVALIDAS"
        );
      }

      if (ids.has(sessao.streamId)) {
        throw new Error(
          "IVS_HISTORICO_SESSAO_DUPLICADA"
        );
      }

      ids.add(sessao.streamId);

      sessoes.push({
        streamId:
          sessao.streamId,

        iniciouEm:
          sessao.startTime,

        finalizouEm:
          sessao.endTime ?? null,
      });
    }

    nextToken =
      resposta.nextToken;

    if (nextToken) {
      if (tokens.has(nextToken)) {
        throw new Error(
          "IVS_HISTORICO_PAGINACAO_INVALIDA"
        );
      }

      tokens.add(nextToken);
    }

  } while (nextToken);

  return sessoes.sort(
    (a, b) =>
      a.iniciouEm.getTime() -
      b.iniciouEm.getTime()
  );
}