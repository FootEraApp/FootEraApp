import assert from "node:assert/strict";

import {
  revogarRecursosIvs,
  type GatewayRevogacaoIvs,
} from "../services/ivsRevogacaoService.js";

let total = 0;

function pass(nome: string) {
  total++;

  console.log(`[PASS] ${nome}`);
}

async function main() {
  assert.equal(
    process.env.NODE_ENV,
    "test",
  );

  assert.equal(
    process.env.FOOTERA_QA_EVENTOS,
    "true",
  );

  assert.equal(
    process.env.IVS_OPERACOES_REAIS_HABILITADAS,
    "false",
  );

  pass("Ambiente QA confirmado");

  const recursos = {
    channelArn: "QA-CHANNEL",
    streamKeyArn: "QA-STREAM-KEY",
  };

  const chamadas: string[] = [];

  let chaveExiste = true;
  let transmitindo = true;

  let falharChave = false;
  let falharStop = false;
  let falharConsulta = false;

  let manterStreamAtiva = false;

  const gateway:
    GatewayRevogacaoIvs = {

    async excluirChave(arn) {
      chamadas.push("DELETE_KEY");

      assert.equal(
        arn,
        recursos.streamKeyArn,
      );

      if (falharChave) {
        throw new Error(
          "QA_FALHA_DELETE_KEY"
        );
      }

      chaveExiste = false;
    },

    async interromperStream(arn) {
      chamadas.push("STOP_STREAM");

      assert.equal(
        arn,
        recursos.channelArn,
      );

      if (falharStop) {
        throw new Error(
          "QA_FALHA_STOP_STREAM"
        );
      }

      if (!manterStreamAtiva) {
        transmitindo = false;
      }
    },

    async streamAtiva(arn) {
      chamadas.push("GET_STREAM");

      assert.equal(
        arn,
        recursos.channelArn,
      );

      if (falharConsulta) {
        throw new Error(
          "QA_FALHA_GET_STREAM"
        );
      }

      return transmitindo;
    },
  };

  function reset() {
    chamadas.length = 0;

    chaveExiste = true;
    transmitindo = true;

    falharChave = false;
    falharStop = false;
    falharConsulta = false;

    manterStreamAtiva = false;
  }

  const resultado =
    await revogarRecursosIvs(
      recursos,
      gateway,
    );

  assert.equal(
    resultado.chaveRevogada,
    true,
  );

  assert.equal(
    resultado.streamEncerrada,
    true,
  );

  assert.equal(chaveExiste, false);
  assert.equal(transmitindo, false);

  pass("Chave e transmissao revogadas");

  assert.deepEqual(
    chamadas,
    [
      "DELETE_KEY",
      "STOP_STREAM",
      "GET_STREAM",
    ],
  );

  pass("Ordem de revogacao correta");

  await revogarRecursosIvs(
    recursos,
    gateway,
  );

  assert.equal(chaveExiste, false);
  assert.equal(transmitindo, false);

  pass("Revogacao repetida simulada");

  reset();

  falharChave = true;

  await assert.rejects(
    () => revogarRecursosIvs(
      recursos,
      gateway,
    ),
    /QA_FALHA_DELETE_KEY/,
  );

  assert.deepEqual(
    chamadas,
    ["DELETE_KEY"],
  );

  assert.equal(chaveExiste, true);

  pass("Falha ao excluir chave nao confirma revogacao");

  reset();

  falharStop = true;

  await assert.rejects(
    () => revogarRecursosIvs(
      recursos,
      gateway,
    ),
    /QA_FALHA_STOP_STREAM/,
  );

  assert.equal(chaveExiste, false);
  assert.equal(transmitindo, true);

  pass("Falha ao interromper stream preserva pendencia");

  falharStop = false;

  await revogarRecursosIvs(
    recursos,
    gateway,
  );

  assert.equal(chaveExiste, false);
  assert.equal(transmitindo, false);

  pass("Nova tentativa conclui revogacao simulada");

  reset();

  manterStreamAtiva = true;

  await assert.rejects(
    () => revogarRecursosIvs(
      recursos,
      gateway,
    ),
    /IVS_STREAM_AINDA_ATIVA/,
  );

  pass("Stream ativa impede confirmacao");

  reset();

  falharConsulta = true;

  await assert.rejects(
    () => revogarRecursosIvs(
      recursos,
      gateway,
    ),
    /QA_FALHA_GET_STREAM/,
  );

  pass("Falha na consulta impede confirmacao");

  reset();

  await assert.rejects(
    () => revogarRecursosIvs(
      {
        channelArn: "",
        streamKeyArn:
          recursos.streamKeyArn,
      },
      gateway,
    ),
    /IVS_REVOGACAO_RECURSOS_INCOMPLETOS/,
  );

  assert.equal(
    chamadas.length,
    0,
  );

  pass("Recursos incompletos recusados");

  // ======================================================
  // VALIDACAO DE CHAVE NULA OU INVALIDA
  // ======================================================

  reset();

  await assert.rejects(
    () =>
      revogarRecursosIvs(
        {
          channelArn:
            recursos.channelArn,

          streamKeyArn: "",
        },

        gateway,
      ),

    /IVS_REVOGACAO_RECURSOS_INCOMPLETOS/,
  );

  assert.equal(
    chamadas.length,
    0,
  );

  pass(
    "Chave vazia nao e considerada chave ausente"
  );

  reset();

  await assert.rejects(
    () =>
      revogarRecursosIvs(
        {
          channelArn:
            recursos.channelArn,

          streamKeyArn: "   ",
        },

        gateway,
      ),

    /IVS_REVOGACAO_RECURSOS_INCOMPLETOS/,
  );

  assert.equal(
    chamadas.length,
    0,
  );

  pass(
    "Chave contendo apenas espacos e recusada"
  );

  reset();

  await assert.rejects(
    () =>
      revogarRecursosIvs(
        {
          channelArn:
            recursos.channelArn,

          streamKeyArn: null,
        },

        gateway,
      ),

    /IVS_REVOGACAO_SEM_CONFIRMACAO_DE_CHAVES/,
  );

  assert.equal(
    chamadas.length,
    0,
  );

  pass(
    "Chave nula exige gateway com confirmacao"
  );

  reset();

  const gatewaySemChave:
    GatewayRevogacaoIvs = {

    ...gateway,

    async excluirChave() {
      assert.fail(
        "Nao deve excluir chave desconhecida"
      );
    },

    async confirmarCanalSemChaves(arn) {
      assert.equal(
        arn,
        recursos.channelArn,
      );

      chamadas.push(
        "CONFIRMAR_SEM_CHAVES"
      );
    },
  };

  const revogacaoSemChave =
    await revogarRecursosIvs(
      {
        channelArn:
          recursos.channelArn,

        streamKeyArn: null,
      },

      gatewaySemChave,
    );

  assert.equal(
    revogacaoSemChave.chaveRevogada,
    true,
  );

  assert.equal(
    revogacaoSemChave.streamEncerrada,
    true,
  );

  assert.deepEqual(
    chamadas,
    [
      "CONFIRMAR_SEM_CHAVES",
      "STOP_STREAM",
      "GET_STREAM",
      "CONFIRMAR_SEM_CHAVES",
    ],
  );

  pass(
    "Revogacao sem chave confirma ausencia antes e depois"
  );

  console.log(
    `\nTOTAL APROVADO: ${total}`,
  );

  console.log(
    "REVOGACAO IVS SIMULADA GRUPO 3 QA OK",
  );
}

main().catch(error => {
  console.error("[FAIL]", error);

  process.exitCode = 1;
});