import type {
  SessaoHistoricoIvs,
} from "./ivsService.js";

export function provisionamentoSemEntregaConfirmada(
  params: {
    status: string;

    configuradoEm:
      Date | null;

    revogadoEm:
      Date | null;

    historico:
      SessaoHistoricoIvs[];

    agora?: Date;
  }
): boolean {
  const agora =
    params.agora ?? new Date();

  if (
    !Number.isFinite(
      agora.getTime()
    )
  ) {
    return false;
  }

  return (
    params.status === "REVOGADO" &&

    params.configuradoEm === null &&

    params.revogadoEm !== null &&

    Number.isFinite(
      params.revogadoEm.getTime()
    ) &&

    params.revogadoEm.getTime() <=
      agora.getTime() &&

    params.historico.length === 0
  );
}

export type SituacaoHistoricoReplay =
  | "AGUARDANDO_HISTORICO"
  | "SEM_TRANSMISSAO_IDENTIFICADA"
  | "TRANSMISSAO_EM_ANDAMENTO"
  | "AGUARDANDO_GRAVACAO"
  | "GRAVACAO_IDENTIFICADA";

export function classificarHistoricoReplay(
  params: {
    revogadoEm: Date | null;

    historico:
      SessaoHistoricoIvs[];

    gravacoesConcluidas:
      number;

    agora?: Date;
  },
): SituacaoHistoricoReplay {
  const agora =
    params.agora ?? new Date();

  if (
    !Number.isFinite(agora.getTime()) ||

    !Number.isSafeInteger(
      params.gravacoesConcluidas
    ) ||

    params.gravacoesConcluidas < 0
  ) {
    throw new Error(
      "REPLAY_HISTORICO_PARAMETROS_INVALIDOS"
    );
  }

  if (
    !params.revogadoEm ||

    !Number.isFinite(
      params.revogadoEm.getTime()
    ) ||

    params.revogadoEm > agora
  ) {
    return "AGUARDANDO_HISTORICO";
  }

  const ids = new Set<string>();

  for (const sessao of params.historico) {
    if (
        !sessao.streamId ||

        ids.has(sessao.streamId) ||

        !Number.isFinite(
        sessao.iniciouEm.getTime()
        ) ||

        sessao.iniciouEm > agora
    ) {
        throw new Error(
        "REPLAY_HISTORICO_SESSAO_INVALIDA"
        );
    }

    ids.add(sessao.streamId);

    if (
        sessao.finalizouEm !== null &&

        (
        !Number.isFinite(
            sessao.finalizouEm.getTime()
        ) ||

        sessao.finalizouEm <
            sessao.iniciouEm ||

        sessao.finalizouEm > agora
        )
    ) {
        throw new Error(
        "REPLAY_HISTORICO_DATAS_INVALIDAS"
        );
    }
  }

  if (
    params.historico.some(
      sessao =>
        sessao.finalizouEm === null
    )
  ) {
    return "TRANSMISSAO_EM_ANDAMENTO";
  }

  if (
    params.historico.some(
        sessao =>
        sessao.finalizouEm !== null &&

        sessao.finalizouEm >
            params.revogadoEm!
  )
    ) {
    return "AGUARDANDO_HISTORICO";
  }

  if (!params.historico.length) {
    return "SEM_TRANSMISSAO_IDENTIFICADA";
  }

  if (
    params.gravacoesConcluidas === 0
  ) {
    return "AGUARDANDO_GRAVACAO";
  }

  return "GRAVACAO_IDENTIFICADA";
}

export function verificarCoberturaTemporalReplay(
  params: {
    historico: SessaoHistoricoIvs[];

    gravacoes: Array<{
      iniciouEm: Date;
      finalizouEm: Date;
    }>;
  },
): boolean {
  if (
    !params.historico.length ||
    !params.gravacoes.length
  ) {
    return false;
  }

  const intervalos =
    params.gravacoes.map(
      gravacao => {
        const inicio =
          gravacao.iniciouEm.getTime();

        const fim =
          gravacao.finalizouEm.getTime();

        if (
          !Number.isFinite(inicio) ||
          !Number.isFinite(fim) ||
          fim <= inicio
        ) {
          throw new Error(
            "REPLAY_INTERVALO_GRAVACAO_INVALIDO"
          );
        }

        return {
          inicio,
          fim,
        };
      }
    ).sort(
      (a, b) => a.inicio - b.inicio
    );

  const unidos: Array<{
    inicio: number;
    fim: number;
  }> = [];

  for (const intervalo of intervalos) {
    const anterior =
      unidos[unidos.length - 1];

    if (
      anterior &&
      intervalo.inicio <= anterior.fim
    ) {
      anterior.fim =
        Math.max(
          anterior.fim,
          intervalo.fim,
        );

    } else {
      unidos.push({
        ...intervalo,
      });
    }
  }

  return params.historico.every(
    sessao => {
      if (!sessao.finalizouEm) {
        return false;
      }

      const inicio =
        sessao.iniciouEm.getTime();

      const fim =
        sessao.finalizouEm.getTime();

      if (
        !Number.isFinite(inicio) ||
        !Number.isFinite(fim) ||
        fim < inicio
      ) {
        return false;
      }

      return unidos.some(
        intervalo =>
          intervalo.inicio <= inicio &&
          intervalo.fim >= fim
      );
    }
  );
}