
import assert from "node:assert/strict";
import {
  PrismaClient,
  TipoMensagem,
} from "@prisma/client";

const prisma = new PrismaClient();

const grupoId =
  "7db7220a-f1b0-495f-8712-1b8a587ac9d9";

const desafioOficialId =
  "02447114-42b4-4889-87cc-8416f1b39c34";

const adminId =
  "f509e88c-2df8-4ad6-8972-ad5c2697a35b";

const ERRO_ESPERADO =
  "QA_ROLLBACK_INTENCIONAL";

async function main() {
  const banco = await prisma.$queryRaw<
    Array<{ nome: string }>
  >`SELECT current_database() AS nome`;

  assert.equal(
    banco[0]?.nome,
    "footera_billing_qa",
    "Banco incorreto"
  );

  let atribuicaoId = "";

  try {
    await prisma.$transaction(async (tx) => {
      const criada =
        await tx.desafioEmGrupo.create({
          data: {
            grupoId,
            desafioOficialId,
            criadoPorId: adminId,
            pontosSnapshot: 30,
            bonus: 60,
          },
        });

      atribuicaoId = criada.id;

      await tx.mensagemGrupo.create({
        data: {
          grupoId,
          usuarioId: adminId,
          desafioEmGrupoId: criada.id,
          tipo: TipoMensagem.GRUPO_DESAFIO,
          conteudo: "QA rollback item 132",
          conteudoJson: {
            qa: true,
            teste: "rollback",
          },
        },
      });

      throw new Error(ERRO_ESPERADO);
    });

    throw new Error("QA_TRANSACAO_NAO_REVERTEU");

  } catch (error) {
    assert.ok(error instanceof Error);
    assert.equal(error.message, ERRO_ESPERADO);
  }

  assert.ok(atribuicaoId);

  const atribuicao =
    await prisma.desafioEmGrupo.findUnique({
      where: { id: atribuicaoId },
    });

  const mensagens =
    await prisma.mensagemGrupo.count({
      where: {
        desafioEmGrupoId: atribuicaoId,
      },
    });

  assert.equal(atribuicao, null);
  assert.equal(mensagens, 0);

  console.log("✅ Atribuição revertida");
  console.log("✅ Mensagem revertida");
  console.log("✅ ROLLBACK TRANSACIONAL APROVADO");
}

main()
  .catch((error) => {
    console.error("❌ QA FALHOU:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
