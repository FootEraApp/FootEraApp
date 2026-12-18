import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const atribuicoes = [
  "65c1086e-be1a-49ed-b938-726ad051af08",
  "f2e960dd-27a7-4770-a5cf-36422a517f42",
];

const participantes = [
  "f509e88c-2df8-4ad6-8972-ad5c2697a35b",
  "13f1f68c-516f-40d3-ba1e-84f13b02cf39",
  "106373d1-099b-47f9-9757-ea1721ae9ae0",
];

async function main() {
  const banco = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`
    SELECT current_database() AS nome
  `;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa",
    "Este script só pode executar no banco QA."
  );

  for (const id of atribuicoes) {
    const atribuicao =
      await prisma.desafioEmGrupo.findUnique({
        where: { id },
        include: {
          membros: {
            select: { id: true },
          },
        },
      });

    assert.ok(
      atribuicao,
      `Atribuição não encontrada: ${id}`
    );

    assert.equal(
      atribuicao.grupoId,
      "ecf34204-723f-4f1f-bbf1-51b942741784"
    );

    if (atribuicao.membros.length > 0) {
      assert.deepEqual(
        atribuicao.membros.map((m) => m.id).sort(),
        [...participantes].sort(),
        "A atribuição já possui participantes diferentes."
      );

      console.log(`✅ Participantes já registrados: ${id}`);
      continue;
    }

    await prisma.desafioEmGrupo.update({
      where: { id },
      data: {
        membros: {
          connect: participantes.map((usuarioId) => ({
            id: usuarioId,
          })),
        },
      },
    });

    console.log(`✅ Participantes registrados: ${id}`);
  }

  console.log(
    "\n✅ PARTICIPANTES FIXOS REGISTRADOS"
  );
}

main()
  .catch((error) => {
    console.error("❌ ERRO:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });