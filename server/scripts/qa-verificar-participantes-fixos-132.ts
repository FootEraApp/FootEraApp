
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const atribuicoes = [
  "65c1086e-be1a-49ed-b938-726ad051af08",
  "f2e960dd-27a7-4770-a5cf-36422a517f42",
];

const participantesEsperados = [
  "f509e88c-2df8-4ad6-8972-ad5c2697a35b",
  "13f1f68c-516f-40d3-ba1e-84f13b02cf39",
  "106373d1-099b-47f9-9757-ea1721ae9ae0",
].sort();

async function main() {
  const banco = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`SELECT current_database() AS nome`;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa",
    "O teste só pode usar o banco QA."
  );

  console.log("✅ Banco QA confirmado");

  for (const id of atribuicoes) {
    const atribuicao =
      await prisma.desafioEmGrupo.findUnique({
        where: { id },
        include: {
          membros: {
            select: { id: true },
          },
          submissaoEmGrupo: {
            select: {
              usuarioId: true,
              aprovado: true,
              dentroDoPrazo: true,
              pontosGanhos: true,
              bonusRecebido: true,
            },
          },
        },
      });

    assert.ok(atribuicao, `Atribuição ausente: ${id}`);

    const participantes = atribuicao.membros
      .map((m) => m.id)
      .sort();

    assert.deepEqual(
      participantes,
      participantesEsperados,
      `Participantes incorretos: ${id}`
    );

    const enviados = atribuicao.submissaoEmGrupo.filter(
      (s) =>
        s.aprovado === true &&
        s.dentroDoPrazo === true
    );

    for (const sub of enviados) {
      assert.ok(
        participantes.includes(sub.usuarioId),
        "Submissão de usuário fora da lista fixa."
      );

      assert.ok(
        Number(sub.pontosGanhos ?? 0) >= 0,
        "Pontuação negativa."
      );

      assert.ok(
        Number(sub.bonusRecebido ?? 0) >= 0,
        "Bônus negativo."
      );
    }

    console.log(`✅ Atribuição: ${id}`);
    console.log(`   Participantes fixos: ${participantes.length}`);
    console.log(`   Submissões válidas: ${enviados.length}`);
    console.log(`   Bônus concedido: ${atribuicao.bonusDado}`);
  }

  console.log(
    "\n✅ INTEGRIDADE DOS PARTICIPANTES FIXOS APROVADA"
  );
}

main()
  .catch((error) => {
    console.error("❌ QA FALHOU:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
