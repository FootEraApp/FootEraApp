import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

let testesPassaram = 0;
let testesFalharam = 0;

async function testar(
  nome: string,
  executar: () => Promise<void>
) {
  try {
    await executar();

    testesPassaram++;

    console.log(`✅ ${nome}`);
  } catch (error) {
    testesFalharam++;

    console.error(`❌ ${nome}`);
    console.error(error);
  }
}

async function main() {
  console.log("\n================================");
  console.log("FOOTERA — ETAPA 22 — ITEM 132");
  console.log("QA DE INTEGRIDADE DOS DESAFIOS");
  console.log("================================\n");

  // -------------------------------------------------
  // TESTE 1 — CONEXÃO COM O BANCO
  // -------------------------------------------------

  await testar(
    "Conexão com PostgreSQL",
    async () => {
      await prisma.$queryRaw`SELECT 1`;
    }
  );

  // -------------------------------------------------
  // TESTE 2 — COLUNAS DE INVALIDAÇÃO
  // -------------------------------------------------

  await testar(
    "Colunas de aprovação e invalidação",
    async () => {
      const colunas = await prisma.$queryRaw<
        Array<{ column_name: string }>
      >`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'SubmissaoDesafioEmGrupo'
      `;

      const nomes = new Set(
        colunas.map((c) => c.column_name)
      );

      const obrigatorias = [
        "aprovado",
        "pontosGanhos",
        "invalidadoEm",
        "invalidadoPorId",
        "motivoInvalidacao",
      ];

      for (const coluna of obrigatorias) {
        assert.ok(
          nomes.has(coluna),
          `Coluna ausente: ${coluna}`
        );
      }
    }
  );

  // -------------------------------------------------
  // TESTE 3 — RESTRIÇÃO DE DUPLICIDADE
  // -------------------------------------------------

  await testar(
    "Restrição única de submissão por atribuição e usuário",
    async () => {
      const indices = await prisma.$queryRaw<
        Array<{ indexdef: string }>
      >`
        SELECT indexdef
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'SubmissaoDesafioEmGrupo'
      `;

      const existe = indices.some((indice) => {
        const sql = indice.indexdef;

        return (
          sql.includes("UNIQUE") &&
          sql.includes('"desafioEmGrupoId"') &&
          sql.includes('"usuarioId"')
        );
      });

      assert.ok(
        existe,
        "Índice único não encontrado."
      );
    }
  );

  // -------------------------------------------------
  // TESTE 4 — SUBMISSÕES DUPLICADAS
  // -------------------------------------------------

  await testar(
    "Nenhuma submissão duplicada no banco",
    async () => {
      const duplicadas = await prisma.$queryRaw<
        Array<{ quantidade: bigint }>
      >`
        SELECT COUNT(*) AS quantidade
        FROM (
          SELECT
            "desafioEmGrupoId",
            "usuarioId"
          FROM "SubmissaoDesafioEmGrupo"
          GROUP BY
            "desafioEmGrupoId",
            "usuarioId"
          HAVING COUNT(*) > 1
        ) d
      `;

      assert.equal(
        Number(duplicadas[0]?.quantidade ?? 0),
        0
      );
    }
  );

  // -------------------------------------------------
  // TESTE 5 — PONTOS NEGATIVOS
  // -------------------------------------------------

  await testar(
    "Nenhuma submissão com pontos negativos",
    async () => {
      const quantidade =
        await prisma.submissaoDesafioEmGrupo.count({
          where: {
            pontosGanhos: {
              lt: 0,
            },
          },
        });

      assert.equal(
        quantidade,
        0,
        "Existem submissões com pontos negativos."
      );
    }
  );

  // -------------------------------------------------
  // TESTE 6 — APROVAÇÕES INCONSISTENTES
  // -------------------------------------------------

  await testar(
    "Aprovações das duas entidades são consistentes",
    async () => {
      const inconsistentes =
        await prisma.$queryRaw<
          Array<{ quantidade: bigint }>
        >`
          SELECT COUNT(*) AS quantidade
          FROM "SubmissaoDesafioEmGrupo" sg
          JOIN "SubmissaoDesafio" sd
            ON sd.id = sg."submissaoDesafioId"
          WHERE
            (
              sg.aprovado = true
              AND sd.aprovado = false
            )
            OR
            (
              sg.aprovado = false
              AND sd.aprovado = true
            )
        `;

      assert.equal(
        Number(
          inconsistentes[0]?.quantidade ?? 0
        ),
        0,
        "Existem aprovações inconsistentes."
      );
    }
  );

  // -------------------------------------------------
  // TESTE 7 — INVALIDAÇÕES SEM MOTIVO
  // -------------------------------------------------

  await testar(
    "Submissões invalidadas possuem justificativa",
    async () => {
      const inconsistentes =
        await prisma.submissaoDesafioEmGrupo.count({
          where: {
            aprovado: false,
            OR: [
              { invalidadoEm: null },
              { invalidadoPorId: null },
              { motivoInvalidacao: null },
              { motivoInvalidacao: "" },
            ],
          },
        });

      assert.equal(
        inconsistentes,
        0,
        "Existem invalidações sem auditoria."
      );
    }
  );

  // -------------------------------------------------
  // TESTE 8 — CONTAGEM DE REGISTROS
  // -------------------------------------------------

  await testar(
    "Consulta de atribuições e submissões",
    async () => {
      const [
        atribuicoes,
        submissoes,
        invalidadas,
      ] = await Promise.all([
        prisma.desafioEmGrupo.count(),

        prisma.submissaoDesafioEmGrupo.count(),

        prisma.submissaoDesafioEmGrupo.count({
          where: {
            aprovado: false,
          },
        }),
      ]);

      console.log(
        `   Atribuições: ${atribuicoes}`
      );

      console.log(
        `   Submissões: ${submissoes}`
      );

      console.log(
        `   Invalidadas: ${invalidadas}`
      );

      if (submissoes === 0) {
        console.log(
          "   ⚠️ Não existem submissões para validar " +
          "a lógica funcional."
        );
      }
    }
  );

  // -------------------------------------------------
  // RESULTADO
  // -------------------------------------------------

  console.log("\n================================");

  console.log(
    `Testes aprovados: ${testesPassaram}`
  );

  console.log(
    `Testes reprovados: ${testesFalharam}`
  );

  console.log("================================\n");

  if (testesFalharam > 0) {
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(
      "Erro inesperado no QA:",
      error
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });