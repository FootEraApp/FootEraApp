import { Prisma } from "@prisma/client";
import {
  classificarConciliacaoMercadoPago,
} from "./billingConciliacaoMercadoPagoService.js";
import type {
  PagamentoMercadoPago,
  EstornoMercadoPago,
} from "./billingConciliacaoMercadoPagoService.js";
import {
  avaliarListaEstornosCompensacaoEvento,
} from "./billingCompensacaoEventoListaEstornosService.js";

type PagamentoLocal = {
  id: string;
  provider: string | null;
  providerRef: string | null;
  valor: Prisma.Decimal | string | number;
  moeda: string;
  status: string;
};

function identificadorFinanceiroSeguro(
  valor: unknown,
): string | null {
  if (
    typeof valor === "string" &&
    /^\d+$/.test(valor)
  ) {
    return valor;
  }

  if (
    typeof valor === "number" &&
    Number.isSafeInteger(valor) &&
    valor > 0
  ) {
    return String(valor);
  }

  return null;
}

export function validarPagamentoOriginalCancelamento(
  local: PagamentoLocal,
  externo: PagamentoMercadoPago,
) {
  if (
    local.status !== "APROVADO" ||
    local.provider !== "MERCADOPAGO" ||
    local.moeda !== "BRL" ||
    !local.providerRef ||
    !/^\d+$/.test(local.providerRef) ||
    identificadorFinanceiroSeguro(externo.id) !== local.providerRef
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_IDENTIDADE_INVALIDA"
    );
  }

  const identidades = [
    externo.external_reference,
    externo.metadata?.pagamentoId,
    externo.metadata?.pagamento_id,
    ].filter(
    item =>
        item != null &&
        String(item).trim() !== ""
    );

    if (
    identidades.length === 0 ||
    identidades.some(
        item =>
        String(item).trim() !== local.id
    )
    ) {
    throw new Error(
        "BILLING_CANCELAMENTO_IDENTIDADE_INVALIDA"
    );
    }

  const valor =
    new Prisma.Decimal(local.valor);

  if (
    !valor.isFinite() ||
    valor.lessThanOrEqualTo(0) ||
    !valor.mul(100).isInteger()
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_VALOR_INVALIDO"
    );
  }

  const resultado =
    classificarConciliacaoMercadoPago(
        {
        ...local,
        provider: local.provider,
        },
        externo,
    );

  if (
    resultado.acao !== "JA_CONCILIADO" ||
    resultado.motivo !== "JA_APROVADO" ||
    externo.status !== "approved" ||
    externo.status_detail !== "accredited"
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_APROVACAO_EXTERNA_NAO_COMPROVADA"
    );
  }

  return {
    pagamentoId: local.id,
    providerRef: local.providerRef,
    moeda: local.moeda,
    valor,
  };
}

export function validarAusenciaEstornosAntesEnvio(
  estornos: EstornoMercadoPago[],
): void {
  if (
    !Array.isArray(estornos) ||
    estornos.length !== 0
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_ESTORNO_ANTERIOR_REQUER_ANALISE"
    );
  }
}

export function avaliarEvidenciaCancelamentoReal(
  local: PagamentoLocal,
  externo: PagamentoMercadoPago,
  estornos: EstornoMercadoPago[],
) {
  const providerRef =
    local.providerRef;

  const valor =
    new Prisma.Decimal(local.valor);

  if (
    local.provider !== "MERCADOPAGO" ||
    local.moeda !== "BRL" ||
    !["APROVADO", "REEMBOLSADO"].includes(
      local.status
    ) ||
    !providerRef ||
    !/^\d+$/.test(providerRef) ||
    identificadorFinanceiroSeguro(externo.id) !== providerRef ||
    externo.currency_id !== local.moeda ||
    typeof externo.transaction_amount !== "number" ||
    !Number.isFinite(externo.transaction_amount) ||
    !valor.isFinite() ||
    valor.lessThanOrEqualTo(0) ||
    !valor.mul(100).isInteger() ||
    !new Prisma.Decimal(
      externo.transaction_amount
    ).equals(valor)
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_EVIDENCIA_IDENTIDADE_INVALIDA"
    );
  }

  const identidades = [
    externo.external_reference,
    externo.metadata?.pagamentoId,
    externo.metadata?.pagamento_id,
  ].filter(
    item =>
      item != null &&
      String(item).trim() !== ""
  );

  if (
    identidades.length === 0 ||
    identidades.some(
      item =>
        String(item).trim() !== local.id
    )
  ) {
    throw new Error(
      "BILLING_CANCELAMENTO_EVIDENCIA_IDENTIDADE_INVALIDA"
    );
  }

  const avaliacao =
    avaliarListaEstornosCompensacaoEvento({
      pagamentoId: local.id,
      providerRef,
      valorOriginal: valor,
      moeda: local.moeda,
      estornos,
    });

  if (
    externo.status !== "refunded" ||
    estornos.length !== 1 ||
    avaliacao.decisao !== "ESTORNO_TOTAL_PARA_REVISAO" ||
    estornos[0].status !== "approved"
  ) {
    return {
      confirmada: false as const,
      motivo:
        externo.status !== "refunded"
            ? "PAGAMENTO_EXTERNO_NAO_REEMBOLSADO"
            : estornos.length !== 1
            ? "QUANTIDADE_ESTORNOS_REQUER_ANALISE"
            : avaliacao.motivo,
      podeReenviarEstorno: false as const,
      atualizarPagamento: false as const,
    };
  }

  const estornoProviderRef =
    identificadorFinanceiroSeguro(
        estornos[0].id
    );

    if (!estornoProviderRef) {
    throw new Error(
      "BILLING_CANCELAMENTO_ESTORNO_REF_INVALIDA"
    );
  }

  return {
    confirmada: true as const,
    pagamentoId: local.id,
    pagamentoProviderRef: providerRef,
    estornoProviderRef,
    valor: valor.toFixed(2),
    moeda: local.moeda,
    statusPagamentoExterno:
      externo.status,
    statusEstornoExterno:
      estornos[0].status,
    podeReenviarEstorno: false as const,
  };
}