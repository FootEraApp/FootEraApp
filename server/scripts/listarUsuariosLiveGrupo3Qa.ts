import assert from "node:assert/strict";

import { prisma } from "../lib/prisma.js";

import {
  canPermission,
} from "../services/permissions.js";

import {
  getActiveContext,
} from "../services/activeContext.js";

async function main() {
  assert.equal(
    process.env.NODE_ENV,
    "test",
  );

  assert.equal(
    process.env.FOOTERA_QA_EVENTOS,
    "true",
  );

  const url = new URL(
    process.env.DATABASE_URL ?? "",
  );

  assert.equal(
    url.protocol,
    "postgresql:",
  );

  assert.ok(
    ["localhost", "127.0.0.1"]
      .includes(url.hostname),
  );

  assert.equal(url.port, "5433");

  assert.equal(
    url.pathname,
    "/footera_billing_qa",
  );

  const banco =
    await prisma.$queryRaw<
      Array<{ nome: string }>
    >`
      SELECT current_database() AS nome
    `;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa",
  );

  const usuarios =
    await prisma.usuario.findMany({
      where: {
        verified: true,
        deletedAt: null,
        blockedAt: null,
      },
      select: {
        id: true,
        nome: true,
        tipo: true,
      },
    });

  const autorizados = [];

  for (const usuario of usuarios) {
    if (
      !(await canPermission(
        usuario.id,
        "CRIAR_AULA_AO_VIVO",
      ))
    ) {
      continue;
    }

    const contexto =
      await getActiveContext(
        usuario.id,
      );

    if (!contexto) {
      continue;
    }

    if (
      contexto.kind === "PERSONAL" &&
      !(contexto.profileId ??
        contexto.tipoUsuarioId)
    ) {
      continue;
    }

    if (
      contexto.kind === "ORGANIZATION" &&
      (
        !contexto.organizationId ||
        !contexto.legacyOrganizationId ||
        !contexto.organizationType
      )
    ) {
      continue;
    }

    autorizados.push({
      id: usuario.id,
      nome: usuario.nome,
      tipo: usuario.tipo,
      contexto: contexto.key,
    });
  }

  console.table(autorizados);
}

main()
  .catch(error => {
    console.error("[FAIL]", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());