import assert from "node:assert/strict";
import { transportarCancelamentoUmaVez } from "../services/billingCancelamentoRecursoTransporteService.js";

const args = { providerRef: "1234567890", chaveIdempotencia: "footera-cancelamento-refund-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", valorEsperado: "25.00", token: "TOKEN_FICTICIO_SEM_VALIDADE" };
const ok = { id: "9876543210", payment_id: args.providerRef, amount: 25, status: "approved" };
let total = 0;
async function main() {
  // Este teste nunca injeta o fetch real, não usa credenciais ou banco.
  const casos: Array<{ nome: string; responder: () => Response | Promise<Response>; ref: string | null; http: number | null; recebido: boolean }> = [
    { nome: "Resposta aprovada ainda exige GET de conciliacao", responder: () => Response.json(ok), ref: ok.id, http: 200, recebido: true },
    { nome: "Resposta pendente nao finaliza", responder: () => Response.json({ ...ok, status: "pending" }), ref: ok.id, http: 200, recebido: true },
    { nome: "Timeout sem reenvio", responder: () => { throw new DOMException("timeout", "TimeoutError"); }, ref: null, http: null, recebido: false },
    { nome: "HTTP 500 sem reenvio", responder: () => new Response("erro", { status: 500 }), ref: null, http: 500, recebido: true },
    { nome: "HTTP 409 sem reenvio", responder: () => new Response("conflito", { status: 409 }), ref: null, http: 409, recebido: true },
    { nome: "HTTP 429 sem reenvio", responder: () => new Response("limite", { status: 429 }), ref: null, http: 429, recebido: true },
    { nome: "JSON invalido", responder: () => new Response("{invalido"), ref: null, http: 200, recebido: true },
    { nome: "Pagamento divergente", responder: () => Response.json({ ...ok, payment_id: "1111111111" }), ref: null, http: 200, recebido: true },
    { nome: "Valor parcial", responder: () => Response.json({ ...ok, amount: 10 }), ref: null, http: 200, recebido: true },
    { nome: "Valor com fracao de centavo", responder: () => Response.json({ ...ok, amount: 25.001 }), ref: null, http: 200, recebido: true },
    { nome: "ID numerico impreciso", responder: () => Response.json({ ...ok, id: Number.MAX_SAFE_INTEGER + 1 }), ref: null, http: 200, recebido: true },
    { nome: "Resposta sem ID", responder: () => Response.json({ ...ok, id: null }), ref: null, http: 200, recebido: true },
    {
      nome: "HTTP 401 sem reenvio",
      responder: () =>
        new Response("nao autorizado", {
          status: 401,
        }),
      ref: null,
      http: 401,
      recebido: true,
    },
    {
      nome: "HTTP 403 sem reenvio",
      responder: () =>
        new Response("proibido", {
          status: 403,
        }),
      ref: null,
      http: 403,
      recebido: true,
    },
    {
      nome: "Resposta vazia HTTP 204",
      responder: () =>
        new Response(null, {
          status: 204,
        }),
      ref: null,
      http: 204,
      recebido: true,
    },
    {
      nome: "Identificador do pagamento impreciso",
      responder: () =>
        Response.json({
          ...ok,
          payment_id:
            Number.MAX_SAFE_INTEGER + 1,
        }),
      ref: null,
      http: 200,
      recebido: true,
    },
  ];
  for (const caso of casos) {
    let chamadas = 0;
    // O mock implementa toda a comunicação, sem acesso à rede.
    const requisicoes: Array<{ input: string; init?: RequestInit }> = [];
    const mock: typeof fetch = async (input, init) => {
      chamadas++;
      requisicoes.push({ input: String(input), init });
      return caso.responder();
    };
    const r = await transportarCancelamentoUmaVez({ ...args, fetchImpl: mock });
    assert.equal(chamadas, 1);
    const req = requisicoes[0];
    assert.equal(req.input, `https://api.mercadopago.com/v1/payments/${args.providerRef}/refunds`);
    assert.equal(req.init?.method, "POST");
    assert.equal(req.init?.redirect, "error");
    assert.equal(req.init?.body, "{}");
    assert.ok(req.init?.signal);
    assert.equal(new Headers(req.init?.headers).get("X-Idempotency-Key"), args.chaveIdempotencia);
    assert.equal(new Headers(req.init?.headers).get("Authorization"), `Bearer ${args.token}`);
    assert.equal(r.estornoProviderRef, caso.ref);
    assert.equal(r.statusHttp, caso.http);
    assert.equal(r.respostaRecebida, caso.recebido);
    assert.equal(r.requerConciliacao, true);
    assert.equal(r.podeReenviar, false);
    total++; console.log(`[PASS] ${caso.nome}`);
  }
  let chamadas = 0;
  const nunca: typeof fetch = async () => { chamadas++; throw new Error("MOCK_NAO_DEVERIA_SER_CHAMADO"); };
  await assert.rejects(() => transportarCancelamentoUmaVez({ ...args, providerRef: "invalido", fetchImpl: nunca }), /BILLING_CANCELAMENTO_TRANSPORTE_ARGUMENTOS_INVALIDOS/);
  await assert.rejects(() => transportarCancelamentoUmaVez({ ...args, chaveIdempotencia: "curta", fetchImpl: nunca }), /BILLING_CANCELAMENTO_TRANSPORTE_ARGUMENTOS_INVALIDOS/);
  await assert.rejects(() => transportarCancelamentoUmaVez({ ...args, valorEsperado: "0.00", fetchImpl: nunca }), /BILLING_CANCELAMENTO_TRANSPORTE_ARGUMENTOS_INVALIDOS/);
  assert.equal(chamadas, 0);
  total++; console.log("[PASS] Argumentos invalidos nao geram POST");
  console.log(`TOTAL APROVADO: ${total}`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
