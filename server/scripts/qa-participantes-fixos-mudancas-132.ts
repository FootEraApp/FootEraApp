import assert from "node:assert/strict";
import { PrismaClient, TipoMembro } from "@prisma/client";

const prisma = new PrismaClient();
const GRUPO_ID = "ecf34204-723f-4f1f-bbf1-51b942741784";
const ATRIBUICOES = [
  "65c1086e-be1a-49ed-b938-726ad051af08",
  "f2e960dd-27a7-4770-a5cf-36422a517f42",
];
const ATLETA_SAINDO = "13f1f68c-516f-40d3-ba1e-84f13b02cf39";
const PARTICIPANTES_FIXOS = [
  "f509e88c-2df8-4ad6-8972-ad5c2697a35b",
  "13f1f68c-516f-40d3-ba1e-84f13b02cf39",
  "106373d1-099b-47f9-9757-ea1721ae9ae0",
].sort();
const ROLLBACK_QA = "ROLLBACK_QA_PARTICIPANTES_FIXOS_132";

function iguais(a: string[], b: string[]) {
  assert.deepEqual([...a].sort(), [...b].sort());
}

async function main() {
  const [db] = await prisma.$queryRaw<Array<{ nome: string }>>`
    SELECT current_database() AS nome
  `;
  assert.equal(db?.nome, "footera_billing_qa", "PROIBIDO fora do banco QA");
  console.log("✅ Banco QA confirmado");

  const origem = await prisma.desafioEmGrupo.findMany({
    where: { id: { in: ATRIBUICOES } },
    select: {
      id: true,
      grupoId: true,
      bonusDado: true,
      membros: { select: { id: true } },
      submissaoEmGrupo: {
        select: {
          id: true,
          usuarioId: true,
          aprovado: true,
          dentroDoPrazo: true,
          pontosGanhos: true,
          bonusRecebido: true,
          submissaoDesafio: { select: { aprovado: true } },
        },
      },
    },
  });
  assert.equal(origem.length, ATRIBUICOES.length);
  for (const d of origem) {
    assert.equal(d.grupoId, GRUPO_ID);
    iguais(d.membros.map((m) => m.id), PARTICIPANTES_FIXOS);
  }
  const membroSaindo = await prisma.membroGrupo.findUnique({
    where: { grupoId_usuarioId: { grupoId: GRUPO_ID, usuarioId: ATLETA_SAINDO } },
  });
  assert.ok(membroSaindo && membroSaindo.tipo !== TipoMembro.ADMIN, "Atleta de saída não é membro comum");

  const candidatos = await prisma.$queryRaw<Array<{ usuarioId: string }>>`
    SELECT a."usuarioId"
    FROM "Atleta" a
    WHERE NOT EXISTS (
      SELECT 1 FROM "MembroGrupo" m
      WHERE m."usuarioId" = a."usuarioId"
        AND m."grupoId" = ${GRUPO_ID}
    )
    ORDER BY a."usuarioId" LIMIT 1
  `;
  const candidato = candidatos[0];
  assert.ok(candidato, "Nenhum quarto atleta fora do grupo encontrado no QA");
  const NOVO_ID = candidato.usuarioId;
  assert.ok(!PARTICIPANTES_FIXOS.includes(NOVO_ID));

  try {
    await prisma.$transaction(async (tx) => {
      await tx.membroGrupo.create({
        data: { grupoId: GRUPO_ID, usuarioId: NOVO_ID, tipo: TipoMembro.MEMBRO },
      });
      const comQuarto = await tx.membroGrupo.findMany({
        where: { grupoId: GRUPO_ID }, select: { usuarioId: true },
      });
      assert.ok(comQuarto.some((m) => m.usuarioId === NOVO_ID));
      console.log("✅ Quarto atleta entrou temporariamente no grupo");

      await tx.membroGrupo.delete({ where: { id: membroSaindo.id } });
      const atuais = await tx.membroGrupo.findMany({
        where: { grupoId: GRUPO_ID }, select: { usuarioId: true },
      });
      assert.ok(!atuais.some((m) => m.usuarioId === ATLETA_SAINDO));
      assert.ok(atuais.some((m) => m.usuarioId === NOVO_ID));
      console.log("✅ Atleta antigo saiu temporariamente do grupo");

      for (const antes of origem) {
        const depois = await tx.desafioEmGrupo.findUniqueOrThrow({
          where: { id: antes.id },
          select: {
            bonusDado: true,
            membros: { select: { id: true } },
            submissaoEmGrupo: {
              select: {
                id: true,
                usuarioId: true,
                aprovado: true,
                dentroDoPrazo: true,
                pontosGanhos: true,
                bonusRecebido: true,
                submissaoDesafio: { select: { aprovado: true } },
              },
            },
          },
        });
        iguais(depois.membros.map((m) => m.id), PARTICIPANTES_FIXOS);
        assert.equal(depois.bonusDado, antes.bonusDado);
        assert.deepEqual(
          depois.submissaoEmGrupo.sort((a, b) => a.id.localeCompare(b.id)),
          antes.submissaoEmGrupo.sort((a, b) => a.id.localeCompare(b.id))
        );
        const validos = depois.submissaoEmGrupo.filter((s) =>
          PARTICIPANTES_FIXOS.includes(s.usuarioId) && s.aprovado === true &&
          s.dentroDoPrazo && s.submissaoDesafio.aprovado === true
        ).length;
        console.log(`✅ ${antes.id}: snapshot fixo=3, válidos=${validos}, bônus=${depois.bonusDado}`);
      }
      // Força ROLLBACK de ambas as operações de MembroGrupo.
      throw new Error(ROLLBACK_QA);
    }, { timeout: 20000 });
    throw new Error("A transação foi confirmada inesperadamente!");
  } catch (e) {
    if (!(e instanceof Error) || e.message !== ROLLBACK_QA) throw e;
    console.log("✅ ROLLBACK concluído: alterações temporárias descartadas");
  }

  assert.equal(await prisma.membroGrupo.count({
    where: { grupoId: GRUPO_ID, usuarioId: NOVO_ID },
  }), 0, "Quarto atleta permaneceu no grupo!");
  assert.equal(await prisma.membroGrupo.count({
    where: { grupoId: GRUPO_ID, usuarioId: ATLETA_SAINDO },
  }), 1, "Atleta original não foi restaurado!");
  console.log("✅ QA de integridade dos participantes fixos após mudança passou");
  console.log("ℹ️ Este teste valida a persistência do snapshot, não a autorização HTTP nem criação via endpoint.");
}

main().catch((e) => { console.error("❌", e); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); });
