import assert from "node:assert/strict";
import {
  classificarHistoricoReplay,
  verificarCoberturaTemporalReplay,
  provisionamentoSemEntregaConfirmada,
} from "../services/liveReplayHistoricoService.js";

let total = 0;

function pass(nome: string) {
  total++;
  console.log(`[PASS] ${nome}`);
}

const agora = new Date();

const revogadoEm =
  new Date(
    agora.getTime() - 120_000
  );

const sessao = {
  streamId: "QA_STREAM_1",

  iniciouEm:
    new Date(
      agora.getTime() - 600_000
    ),

  finalizouEm:
    new Date(
      agora.getTime() - 180_000
    ),
};

const base = {
  agora,
  revogadoEm,

  historico: [],

  gravacoesConcluidas: 0,
};

assert.equal(
  classificarHistoricoReplay({
    ...base,
    revogadoEm: null,
  }),

  "AGUARDANDO_HISTORICO",
);

pass(
  "Canal nao revogado permanece pendente"
);

assert.equal(
  classificarHistoricoReplay(base),

  "SEM_TRANSMISSAO_IDENTIFICADA",
);

pass(
  "Historico vazio nao confirma gravacao"
);

assert.equal(
  classificarHistoricoReplay({
    ...base,

    historico: [{
      ...sessao,
      finalizouEm: null,
    }],
  }),

  "TRANSMISSAO_EM_ANDAMENTO",
);

pass(
  "Transmissao aberta impede publicacao"
);

assert.equal(
  classificarHistoricoReplay({
    ...base,

    historico: [sessao],
  }),

  "AGUARDANDO_GRAVACAO",
);

pass(
  "Transmissao encerrada sem gravacao permanece pendente"
);

assert.equal(
  classificarHistoricoReplay({
    ...base,

    historico: [sessao],

    gravacoesConcluidas: 1,
  }),

  "GRAVACAO_IDENTIFICADA",
);

pass(
  "Transmissao encerrada com gravacao identificada"
);

assert.throws(
  () =>
    classificarHistoricoReplay({
      ...base,

      gravacoesConcluidas: -1,
    }),

  /REPLAY_HISTORICO_PARAMETROS_INVALIDOS/,
);

pass(
  "Quantidade invalida de gravacoes recusada"
);

assert.equal(
  classificarHistoricoReplay({
    ...base,

    historico: [
      sessao,

      {
        ...sessao,
        streamId: "QA_STREAM_2",
      },
    ],

    gravacoesConcluidas: 1,
  }),

  "GRAVACAO_IDENTIFICADA",
);

pass(
  "Reconexoes nao exigem quantidade identica de gravacoes"
);

assert.throws(
  () =>
    classificarHistoricoReplay({
      ...base,

      historico: [
        sessao,
        sessao,
      ],

      gravacoesConcluidas: 1,
    }),

  /REPLAY_HISTORICO_SESSAO_INVALIDA/,
);

pass(
  "Sessao duplicada recusada"
);

assert.throws(
  () =>
    classificarHistoricoReplay({
      ...base,

      historico: [{
        ...sessao,

        finalizouEm:
          new Date(
            sessao.iniciouEm.getTime() -
            1000
          ),
      }],

      gravacoesConcluidas: 1,
    }),

  /REPLAY_HISTORICO_DATAS_INVALIDAS/,
);

pass(
  "Encerramento anterior ao inicio recusado"
);

assert.equal(
  classificarHistoricoReplay({
    ...base,

    historico: [{
      ...sessao,

      finalizouEm:
        new Date(
          revogadoEm.getTime() +
          1000
        ),
    }],

    gravacoesConcluidas: 1,
  }),

  "AGUARDANDO_HISTORICO",
);

pass(
  "Historico posterior a revogacao permanece pendente"
);

const inicioCobertura =
  sessao.iniciouEm.getTime();

const fimCobertura =
  sessao.finalizouEm.getTime();

assert.equal(
  verificarCoberturaTemporalReplay({
    historico: [sessao],

    gravacoes: [{
      iniciouEm:
        new Date(inicioCobertura),

      finalizouEm:
        new Date(fimCobertura),
    }],
  }),
  true,
);

pass(
  "Gravacao cobre toda a sessao"
);

assert.equal(
  verificarCoberturaTemporalReplay({
    historico: [sessao],

    gravacoes: [{
      iniciouEm:
        new Date(inicioCobertura),

      finalizouEm:
        new Date(
          fimCobertura - 60000
        ),
    }],
  }),
  false,
);

pass(
  "Gravacao incompleta nao cobre a sessao"
);

const meioCobertura =
  inicioCobertura +
  (fimCobertura - inicioCobertura) / 2;

assert.equal(
  verificarCoberturaTemporalReplay({
    historico: [sessao],

    gravacoes: [
      {
        iniciouEm:
          new Date(inicioCobertura),

        finalizouEm:
          new Date(meioCobertura),
      },
      {
        iniciouEm:
          new Date(meioCobertura),

        finalizouEm:
          new Date(fimCobertura),
      },
    ],
  }),
  true,
);

pass(
  "Gravacoes consecutivas cobrem a sessao"
);

assert.equal(
  verificarCoberturaTemporalReplay({
    historico: [sessao],

    gravacoes: [
      {
        iniciouEm:
          new Date(inicioCobertura),

        finalizouEm:
          new Date(meioCobertura - 5000),
      },
      {
        iniciouEm:
          new Date(meioCobertura + 5000),

        finalizouEm:
          new Date(fimCobertura),
      },
    ],
  }),
  false,
);

pass(
  "Intervalo sem gravacao impede cobertura completa"
);

assert.equal(
  verificarCoberturaTemporalReplay({
    historico: [
      {
        ...sessao,
        finalizouEm: null,
      },
    ],

    gravacoes: [{
      iniciouEm:
        new Date(inicioCobertura),

      finalizouEm:
        new Date(fimCobertura),
    }],
  }),
  false,
);

pass(
  "Sessao ainda ativa nao possui cobertura final"
);

const canalNaoEntregue = {
  status: "REVOGADO",

  configuradoEm: null,

  revogadoEm,

  historico: [],
};

assert.equal(
  provisionamentoSemEntregaConfirmada(
    canalNaoEntregue
  ),
  true,
);

pass(
  "Canal revogado sem configuracao pode ser candidato a exclusao do replay"
);

assert.equal(
  provisionamentoSemEntregaConfirmada({
    ...canalNaoEntregue,

    status: "REVOGACAO_PENDENTE",
  }),
  false,
);

pass(
  "Canal com revogacao pendente nao pode ser ignorado"
);

assert.equal(
  provisionamentoSemEntregaConfirmada({
    ...canalNaoEntregue,

    configuradoEm:
      new Date(
        agora.getTime() - 600_000
      ),
  }),
  false,
);

pass(
  "Canal configurado nao pode ser ignorado por historico vazio"
);

assert.equal(
  provisionamentoSemEntregaConfirmada({
    ...canalNaoEntregue,

    historico: [sessao],
  }),
  false,
);

pass(
  "Canal com transmissao identificada nao pode ser ignorado"
);

assert.equal(
  provisionamentoSemEntregaConfirmada({
    ...canalNaoEntregue,

    revogadoEm: null,
  }),
  false,
);

pass(
  "Canal sem confirmacao de revogacao nao pode ser ignorado"
);

assert.equal(
  provisionamentoSemEntregaConfirmada({
    ...canalNaoEntregue,

    agora,

    revogadoEm:
      new Date(
        agora.getTime() + 60_000
      ),
  }),

  false,
);

pass(
  "Revogacao futura nao permite ignorar canal"
);

assert.equal(
  provisionamentoSemEntregaConfirmada({
    ...canalNaoEntregue,

    agora,

    revogadoEm:
      new Date(Number.NaN),
  }),

  false,
);

pass(
  "Revogacao com data invalida nao permite ignorar canal"
);

console.log(
  `\nTOTAL APROVADO: ${total}`
);

console.log(
  "HISTORICO REPLAY GRUPO 3 QA OK"
);