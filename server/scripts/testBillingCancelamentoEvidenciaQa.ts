import assert from "node:assert/strict";
import {
  validarPagamentoOriginalCancelamento,
  validarAusenciaEstornosAntesEnvio,
  avaliarEvidenciaCancelamentoReal,
} from "../services/billingCancelamentoRecursoEvidenciaService.js";

let total = 0;

function pass(mensagem: string) {
  total++;

  console.log(
    `[PASS] ${mensagem}`
  );
}

const local = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  provider: "MERCADOPAGO",
  providerRef: "1234567890",
  valor: "25.00",
  moeda: "BRL",
  status: "APROVADO",
};

const aprovado = {
  id: local.providerRef,

  external_reference: local.id,

  metadata: {
    pagamentoId: local.id,
  },

  status: "approved",

  status_detail: "accredited",

  transaction_amount: 25,

  currency_id: "BRL",
};

const reembolsado = {
  ...aprovado,

  status: "refunded",
};

const estorno = {
  id: "9876543210",

  payment_id: local.providerRef,

  amount: 25,

  status: "approved",
};

assert.equal(
  validarPagamentoOriginalCancelamento(
    local,
    aprovado,
  ).valor.toFixed(2),

  "25.00",
);

pass("Pagamento original confirmado");

assert.throws(() =>
  validarPagamentoOriginalCancelamento(
    local,
    {
      ...aprovado,
      external_reference: "outro-pagamento",
    },
  ),
);

pass("Identidade divergente bloqueada");

assert.throws(() =>
  validarPagamentoOriginalCancelamento(
    local,
    {
      ...aprovado,
      transaction_amount: 24,
    },
  ),
);

pass("Valor divergente bloqueado");

assert.throws(() =>
  validarPagamentoOriginalCancelamento(
    local,
    {
      ...aprovado,
      currency_id: "USD",
    },
  ),
);

pass("Moeda divergente bloqueada");

assert.throws(() =>
  validarPagamentoOriginalCancelamento(
    local,
    {
      ...aprovado,
      status: "pending",
    },
  ),
);

pass("Pagamento externo pendente bloqueado");

assert.throws(() =>
  validarPagamentoOriginalCancelamento(
    local,
    {
      ...aprovado,
      status_detail: "partially_refunded",
    },
  ),
);

pass("Pagamento parcialmente devolvido bloqueado");

validarAusenciaEstornosAntesEnvio([]);

pass("Lista vazia aceita no preflight");

assert.throws(() =>
  validarAusenciaEstornosAntesEnvio([
    estorno,
  ]),
);

pass("Estorno anterior impede novo envio");

assert.equal(
  avaliarEvidenciaCancelamentoReal(
    local,
    reembolsado,
    [],
  ).confirmada,

  false,
);

pass("Ausência de evidência não confirma devolução");

assert.equal(
  avaliarEvidenciaCancelamentoReal(
    local,
    reembolsado,
    [
      {
        ...estorno,
        amount: 10,
      },
    ],
  ).confirmada,

  false,
);

pass("Devolução parcial não confirma pagamento");

assert.equal(
  avaliarEvidenciaCancelamentoReal(
    local,
    reembolsado,
    [
      {
        ...estorno,
        status: "pending",
      },
    ],
  ).confirmada,

  false,
);

pass("Estorno pendente não confirma pagamento");

assert.equal(
  avaliarEvidenciaCancelamentoReal(
    local,
    reembolsado,
    [
      {
        ...estorno,
        payment_id: "1111111111",
      },
    ],
  ).confirmada,

  false,
);

pass("Estorno de outro pagamento bloqueado");

assert.equal(
  avaliarEvidenciaCancelamentoReal(
    local,
    reembolsado,
    [estorno, estorno],
  ).confirmada,

  false,
);

pass("Evidência duplicada bloqueada");

assert.equal(
  avaliarEvidenciaCancelamentoReal(
    local,
    aprovado,
    [estorno],
  ).confirmada,

  false,
);

pass("Pagamento externo ainda aprovado não confirma estorno");

const evidencia =
  avaliarEvidenciaCancelamentoReal(
    local,
    reembolsado,
    [estorno],
  );

assert.equal(
  evidencia.confirmada,
  true,
);

assert.equal(
  evidencia.podeReenviarEstorno,
  false,
);

if (evidencia.confirmada) {
  assert.equal(
    evidencia.estornoProviderRef,
    estorno.id,
  );

  assert.equal(
    evidencia.valor,
    "25.00",
  );
}

pass("Evidência integral consistente");

assert.throws(
  () =>
    validarPagamentoOriginalCancelamento(
      local,
      {
        ...aprovado,

        metadata: {
          pagamentoId:
            local.id,

          pagamento_id:
            "outro-pagamento",
        },
      },
    ),

  /BILLING_CANCELAMENTO_IDENTIDADE_INVALIDA/
);

pass(
  "Identificadores conflitantes no metadata bloqueados"
);

assert.throws(
  () =>
    validarPagamentoOriginalCancelamento(
      local,
      {
        ...aprovado,
        external_reference: null,
        metadata: null,
      },
    ),

  /BILLING_CANCELAMENTO_IDENTIDADE_INVALIDA/
);

pass(
  "Ausencia completa de identidade bloqueada"
);

assert.throws(
  () =>
    validarPagamentoOriginalCancelamento(
      {
        ...local,
        provider: null,
      },
      aprovado,
    ),

  /BILLING_CANCELAMENTO_IDENTIDADE_INVALIDA/
);

pass(
  "Pagamento sem provider bloqueado antes do envio"
);

assert.throws(
  () =>
    avaliarEvidenciaCancelamentoReal(
      {
        ...local,
        provider: null,
      },
      reembolsado,
      [estorno],
    ),

  /BILLING_CANCELAMENTO_EVIDENCIA_IDENTIDADE_INVALIDA/
);

pass(
  "Pagamento sem provider bloqueado na conciliacao"
);

console.log(
  `\nTOTAL APROVADO: ${total}`
);

console.log(
  "VALIDACAO EVIDENCIA CANCELAMENTO OK"
);