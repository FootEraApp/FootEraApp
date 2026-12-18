import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type {
  Request,
  Response,
} from "express";

import {
  validarWebhookMercadoPago,
} from "../middlewares/validarWebhookMercadoPago.js";

const SEGREDO =
  "SEGREDO_ARTIFICIAL_EXCLUSIVO_TESTE_QA";

const ID =
  "1234567890";

const REQUEST_ID =
  "request-qa-grupo2";

let total = 0;

function pass(mensagem: string) {
  total++;

  console.log(
    `[PASS] ${mensagem}`
  );
}

function assinatura(
  ts: string,
  id = ID,
  requestId = REQUEST_ID,
): string {
  const manifesto =
    `id:${id.toLowerCase()};` +
    `request-id:${requestId};` +
    `ts:${ts};`;

  const hash =
    createHmac("sha256", SEGREDO)
      .update(manifesto)
      .digest("hex");

  return `ts=${ts},v1=${hash}`;
}

function executar(args: {
  signature?: string;
  queryId?: string;
  bodyId?: string;
  requestId?: string;
}) {
  let status = 200;
  let chamouNext = false;
  let body: unknown = null;

  const req = {
    query: {
      "data.id": args.queryId ?? ID,
    },

    body: {
      type: "payment",

      data: {
        id: args.bodyId ?? ID,
      },
    },

    header(nome: string) {
      if (nome === "x-signature") {
        return args.signature;
      }

      if (nome === "x-request-id") {
        return args.requestId ??
          REQUEST_ID;
      }

      return undefined;
    },
  } as unknown as Request;

  const res = {
    status(codigo: number) {
      status = codigo;

      return this;
    },

    json(dados: unknown) {
      body = dados;

      return this;
    },
  } as unknown as Response;

  validarWebhookMercadoPago(
    req,

    res,

    () => {
      chamouNext = true;
    },
  );

  return {
    status,
    chamouNext,
    body,
  };
}

function main() {
  const segredoAnterior =
    process.env.MP_WEBHOOK_SECRET;

  try {
    process.env.MP_WEBHOOK_SECRET =
      SEGREDO;

    const ts = String(
      Math.floor(Date.now() / 1000)
    );

    const valida =
      assinatura(ts);

    assert.equal(
      executar({
        signature: valida,
      }).chamouNext,

      true,
    );

    pass("Assinatura valida aceita");

    assert.equal(
      executar({
        signature: assinatura(
          String(Date.now())
        ),
      }).chamouNext,

      true,
    );

    pass("Timestamp em milissegundos aceito");

    const expirada =
      assinatura(
        String(
          Math.floor(Date.now() / 1000) - 600
        )
      );

    assert.equal(
      executar({
        signature: expirada,
      }).status,

      401,
    );

    pass("Assinatura expirada bloqueada");

    const futura =
      assinatura(
        String(
          Math.floor(Date.now() / 1000) + 600
        )
      );

    assert.equal(
      executar({
        signature: futura,
      }).status,

      401,
    );

    pass("Timestamp futuro bloqueado");

    assert.equal(
      executar({
        signature:
          `ts=${ts},v1=${"0".repeat(64)}`,
      }).status,

      401,
    );

    pass("Assinatura invalida bloqueada");

    assert.equal(
      executar({
        signature: valida,
        queryId: "9999999999",
        bodyId: "9999999999",
      }).status,

      401,
    );

    pass("ID alterado bloqueado");

    assert.equal(
      executar({
        signature: valida,
        bodyId: "9999999999",
      }).status,

      401,
    );

    pass("ID divergente no body bloqueado");

    assert.equal(
      executar({
        signature: valida,
        requestId: "request-diferente",
      }).status,

      401,
    );

    pass("Request ID alterado bloqueado");

    assert.equal(
      executar({
        signature:
          `${valida},ts=${ts}`,
      }).status,

      401,
    );

    pass("Campo de assinatura duplicado bloqueado");

    assert.equal(
      executar({}).status,

      401,
    );

    pass("Ausencia de assinatura bloqueada");

    delete process.env.MP_WEBHOOK_SECRET;

    assert.equal(
      executar({
        signature: valida,
      }).status,

      503,
    );

    pass("Ausencia de segredo impede processamento");

    console.log(
      `TOTAL APROVADO: ${total}`
    );
  } finally {
    if (segredoAnterior === undefined) {
      delete process.env.MP_WEBHOOK_SECRET;
    } else {
      process.env.MP_WEBHOOK_SECRET =
        segredoAnterior;
    }
  }
}

main();