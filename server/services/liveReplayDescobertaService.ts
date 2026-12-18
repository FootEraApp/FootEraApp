import {
  organizarPartesReplay,
  type GravacaoReplayIdentificada,
} from "./liveReplayPartesService.js";

export type CanalReplay = {
  channelArn: string;
  provisionamentoId:
    string | null;
  semEntregaConfirmada?: boolean;
};

export type GatewayDescobertaReplay = {
  listarChaves(
    bucket: string,
    prefixo: string,
  ): Promise<string[]>;

  lerJson(
    bucket: string,
    key: string,
  ): Promise<unknown>;
};

export async function descobrirGravacoesReplay(
  params: {
    bucket: string;
    accountId: string;
    region: string;
    canais: CanalReplay[];
  },

  gateway: GatewayDescobertaReplay,
) {
  const gravacoes:
    GravacaoReplayIdentificada[] = [];

  const pendencias: string[] = [];

  const canaisSemGravacaoConfirmados: string[] = [];

  const canaisProcessados =
    new Map<string, CanalReplay>();

  if (
    !params.bucket ||
    !/^\d{12}$/.test(params.accountId) ||
    !params.canais.length
  ) {
    throw new Error(
      "REPLAY_CONFIGURACAO_INVALIDA"
    );
  }

  for (const canal of params.canais) {
    const arn =
      /^arn:aws:ivs:([a-z0-9-]+):(\d{12}):channel\/([a-zA-Z0-9]+)$/
        .exec(canal.channelArn);

    if (
      !arn ||
      arn[1] !== params.region ||
      arn[2] !== params.accountId
    ) {
      throw new Error(
        "REPLAY_CANAL_INVALIDO"
      );
    }

    const canalAnterior =
      canaisProcessados.get(
        canal.channelArn
      );

    if (canalAnterior) {
      if (
        canalAnterior.provisionamentoId !==
          canal.provisionamentoId ||

        Boolean(
          canalAnterior.semEntregaConfirmada
        ) !==
          Boolean(
            canal.semEntregaConfirmada
          )
      ) {
        throw new Error(
          "REPLAY_CANAL_DUPLICADO_INCONSISTENTE"
        );
      }

      continue;
    }

    canaisProcessados.set(
      canal.channelArn,
      canal,
    );

    const prefixo =
      `ivs/v1/${arn[2]}/${arn[3]}/`;

    const chaves =
      new Set(
        await gateway.listarChaves(
          params.bucket,
          prefixo,
        )
      );

    const raizes =
      new Set<string>();

    for (const key of chaves) {
      if (!key.startsWith(prefixo)) {
        throw new Error(
          "REPLAY_PREFIXO_INCONSISTENTE"
        );
      }

      const raiz = key.replace(
        /\/(?:events\/recording-(?:started|ended|failed)\.json|media\/hls\/master\.m3u8)$/,
        "",
      );

      if (raiz !== key) {
        raizes.add(raiz);
      }
    }

    if (!raizes.size) {
      if (
        canal.semEntregaConfirmada === true &&
        canal.provisionamentoId !== null &&
        chaves.size === 0
      ) {
        canaisSemGravacaoConfirmados.push(
          canal.channelArn
        );

        continue;
      }

      pendencias.push(
        `${canal.channelArn}:SEM_GRAVACAO`
      );

      continue;
    }

    for (const raiz of raizes) {
      const endedKey =
        `${raiz}/events/recording-ended.json`;

      const failedKey =
        `${raiz}/events/recording-failed.json`;

      const masterKey =
        `${raiz}/media/hls/master.m3u8`;

      if (chaves.has(failedKey)) {
        pendencias.push(
          `${raiz}:GRAVACAO_FALHOU`
        );

        continue;
      }

      if (
        !chaves.has(endedKey) ||
        !chaves.has(masterKey)
      ) {
        pendencias.push(
          `${raiz}:PROCESSANDO`
        );

        continue;
      }

      const metadata =
        await gateway.lerJson(
          params.bucket,
          endedKey,
        ) as {
          channel_arn?: string;
          recording_status?: string;
          recording_started_at?: string;
          recording_ended_at?: string;

          media?: {
            hls?: {
              duration_ms?: number;
              path?: string;
              playlist?: string;
            };
          };
        };

      const hls =
        metadata?.media?.hls;

      if (
        metadata?.channel_arn !==
          canal.channelArn ||

        metadata?.recording_status !==
          "RECORDING_ENDED" ||

        hls?.path !== "media/hls" ||

        hls?.playlist !== "master.m3u8" ||

        typeof hls?.duration_ms !==
          "number" ||

        !Number.isFinite(
          hls.duration_ms
        ) ||

        hls.duration_ms <= 0
      ) {
        pendencias.push(
          `${raiz}:METADADOS_INVALIDOS`
        );

        continue;
      }

      const recordingId =
        raiz.split("/").at(-1) ?? "";

      const iniciouEm =
        new Date(
          metadata.recording_started_at ?? ""
        );

      const finalizouEm =
        new Date(
          metadata.recording_ended_at ?? ""
        );

      gravacoes.push({
        provisionamentoId:
          canal.provisionamentoId,

        channelArn:
          canal.channelArn,

        recordingId,

        bucket:
          params.bucket,

        masterKey,

        iniciouEm,
        finalizouEm,

        duracaoSegundos:
          hls.duration_ms / 1000,
      });
    }
  }

  if (!gravacoes.length) {
    pendencias.push(
      "REPLAY_SEM_GRAVACOES_VALIDAS"
    );
  }

  if (pendencias.length) {
    return {
      completo: false as const,

      pendencias,

      canaisSemGravacaoConfirmados,
    };
  }

  const organizado =
    organizarPartesReplay(
      gravacoes,
      params.bucket,
    );

  return {
    completo: true as const,
    pendencias: [],
    canaisSemGravacaoConfirmados,
    ...organizado,
  };
}