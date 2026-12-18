import assert from "node:assert/strict";

import {
  prisma,
} from "../lib/prisma.js";

import {
  exigirOperacaoIvsRealPermitida,
} from "../services/ivsAmbienteService.js";

let total = 0;

function pass(nome: string) {
  total += 1;

  console.log(`[PASS] ${nome}`);
}

async function main() {
  const url = new URL(
    process.env.DATABASE_URL ?? ""
  );

  assert.equal(
    url.protocol,
    "postgresql:"
  );

  assert.ok(
    ["localhost", "127.0.0.1"].includes(
      url.hostname
    )
  );

  assert.equal(url.port, "5433");

  assert.equal(
    url.pathname,
    "/footera_billing_qa"
  );

  const bancos = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  assert.equal(
    bancos[0]?.nome,
    "footera_billing_qa"
  );

  pass("Banco QA confirmado");

  const envOriginal = {
    NODE_ENV: process.env.NODE_ENV,

    FOOTERA_QA_EVENTOS:
      process.env.FOOTERA_QA_EVENTOS,

    IVS_OPERACOES_REAIS_HABILITADAS:
      process.env.IVS_OPERACOES_REAIS_HABILITADAS,
  };

  try {
    process.env.NODE_ENV = "test";

    process.env.FOOTERA_QA_EVENTOS = "true";

    process.env.IVS_OPERACOES_REAIS_HABILITADAS =
      "false";

    await assert.rejects(
      () => exigirOperacaoIvsRealPermitida(),
      /IVS_OPERACAO_REAL_BLOQUEADA_QA/
    );

    pass("Operacao real bloqueada no QA");

    process.env.IVS_OPERACOES_REAIS_HABILITADAS =
      "true";

    await assert.rejects(
      () => exigirOperacaoIvsRealPermitida(),
      /IVS_OPERACAO_REAL_BLOQUEADA_QA/
    );

    pass("Flag real nao supera bloqueio QA");

    process.env.NODE_ENV = "development";

    await assert.rejects(
      () => exigirOperacaoIvsRealPermitida(),
      /IVS_OPERACAO_REAL_BLOQUEADA_QA/
    );

    pass("Flag FOOTERA_QA_EVENTOS protege desenvolvimento");

    process.env.FOOTERA_QA_EVENTOS = "false";

    process.env.IVS_OPERACOES_REAIS_HABILITADAS =
      "false";

    await assert.rejects(
      () => exigirOperacaoIvsRealPermitida(),
      /IVS_OPERACAO_REAL_DESABILITADA/
    );

    pass("Operacao real exige habilitacao explicita");

    process.env.IVS_OPERACOES_REAIS_HABILITADAS =
      "true";

    await assert.rejects(
      () => exigirOperacaoIvsRealPermitida(),
      /IVS_OPERACAO_REAL_BANCO_INVALIDO/
    );

    pass("Banco QA bloqueia operacao mesmo com flags reais");

  } finally {
    for (const [nome, valor] of Object.entries(
      envOriginal
    )) {
      if (valor === undefined) {
        delete process.env[nome];
      } else {
        process.env[nome] = valor;
      }
    }
  }

  console.log(
    `\nTOTAL APROVADO: ${total}`
  );

  console.log(
    "PROTECAO IVS AMBIENTE QA OK"
  );
}

main()
  .catch((error) => {
    console.error("[FAIL]", error);

    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());