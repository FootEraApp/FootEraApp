import assert from "node:assert/strict";
import {
  prisma as prismaPrincipal,
} from "../prisma.js";
import {
  prisma as prismaLib,
} from "../lib/prisma.js";

assert.strictEqual(
  prismaPrincipal,
  prismaLib,
  "Os modulos utilizam instancias Prisma diferentes.",
);

console.log(
  "[PASS] Instancia Prisma compartilhada"
);