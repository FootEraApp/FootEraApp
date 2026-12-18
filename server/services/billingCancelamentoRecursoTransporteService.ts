// Transporte de uma única requisição. Não autoriza estorno nem confirma pagamento.
// O chamador real deve consumir a autorização persistida antes de invocar.
type Args = {
  providerRef: string;
  chaveIdempotencia: string;
  valorEsperado: string;
  token: string;
  fetchImpl: typeof fetch;
};

export async function transportarCancelamentoUmaVez(args: Args) {
  if (!/^\d+$/.test(args.providerRef) ||
      !/^[a-zA-Z0-9_-]{16,128}$/.test(args.chaveIdempotencia) ||
      !/^\d+\.\d{2}$/.test(args.valorEsperado) ||
      !Number.isSafeInteger(Number(args.valorEsperado.replace('.', ''))) ||
      Number(args.valorEsperado) <= 0 || !args.token.trim() ||
      typeof args.fetchImpl !== 'function') {
    throw new Error('BILLING_CANCELAMENTO_TRANSPORTE_ARGUMENTOS_INVALIDOS');
  }
  let statusHttp: number | null = null;
  let estornoProviderRef: string | null = null;
  let respostaRecebida = false;
  let motivo = 'RESULTADO_DESCONHECIDO';
  try {
    const resposta = await args.fetchImpl(
      `https://api.mercadopago.com/v1/payments/${encodeURIComponent(args.providerRef)}/refunds`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${args.token}`,
          'X-Idempotency-Key': args.chaveIdempotencia,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: '{}',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      },
    );
    respostaRecebida = true;
    statusHttp = resposta.status;
    if (!resposta.ok) {
      motivo = 'HTTP_INCONCLUSIVO_REQUER_CONCILIACAO';
    } else {
      const body: unknown = await resposta.json();
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        const dados = body as Record<string, unknown>;
        const idSeguro = (v: unknown) =>
          (typeof v === 'string' && /^\d+$/.test(v)) ||
          (typeof v === 'number' && Number.isSafeInteger(v) && v > 0);
        const valor = dados.amount;
        const valorValido = typeof valor === 'number' && Number.isFinite(valor) &&
          /^\d+(?:\.\d{1,2})?$/.test(String(valor)) &&
          valor.toFixed(2) === args.valorEsperado;
        if (idSeguro(dados.id) && idSeguro(dados.payment_id) &&
            String(dados.payment_id) === args.providerRef && valorValido) {
          estornoProviderRef = String(dados.id);
          motivo = 'RESPOSTA_RECEBIDA_REQUER_CONCILIACAO';
        } else {
          motivo = 'EVIDENCIA_EXTERNA_DIVERGENTE';
        }
      } else {
        motivo = 'RESPOSTA_FORA_DO_CONTRATO';
      }
    }
  } catch {
    motivo = 'COMUNICACAO_INCONCLUSIVA_REQUER_CONCILIACAO';
  }
  return { statusHttp, estornoProviderRef, respostaRecebida, motivo,
    requerConciliacao: true as const, podeReenviar: false as const };
}
