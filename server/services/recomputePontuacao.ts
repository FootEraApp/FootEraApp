import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

export async function recomputePontuacaoAtleta(atletaId: string) {
  const [{ totTreinos }] = await prisma.$queryRawUnsafe<any[]>(`
    SELECT COALESCE(
      SUM(COALESCE(st."pontosCreditados", st."pontuacaoSnapshot", 0)),
      0
    ) AS "totTreinos"
    FROM "SubmissaoTreino" st
    LEFT JOIN "TreinoAgendado" ta ON ta.id = st."treinoAgendadoId"
    LEFT JOIN "TreinoProgramado" tp ON tp.id = ta."treinoProgramadoId"
    WHERE st."atletaId" = $1 AND COALESCE(st."aprovado", true) = true
  `, atletaId);

  const [{ totDesafios }] =
    await prisma.$queryRawUnsafe<any[]>(`
      SELECT COALESCE(
        SUM(
          CASE
            WHEN EXISTS (
              SELECT 1
              FROM "SubmissaoDesafioEmGrupo" sg
              WHERE sg."submissaoDesafioId" = sd.id
            )
            THEN (
              SELECT COALESCE(
                SUM(
                  CASE
                    WHEN sg."aprovado" = true
                    THEN COALESCE(sg."pontosGanhos", 0)
                    ELSE 0
                  END
                ),
                0
              )
              FROM "SubmissaoDesafioEmGrupo" sg
              WHERE sg."submissaoDesafioId" = sd.id
            )
            ELSE COALESCE(d."pontuacao", 0)
          END
        ),
        0
      ) AS "totDesafios"
      FROM "SubmissaoDesafio" sd
      JOIN "DesafioOficial" d
        ON d.id = sd."desafioId"
      WHERE sd."atletaId" = $1
        AND COALESCE(sd."aprovado", true) = true
    `, atletaId);

  const [{ qtdTreinosUnicos }] = await prisma.$queryRawUnsafe<any[]>(`
    SELECT COUNT(DISTINCT st."treinoAgendadoId") AS "qtdTreinosUnicos"
    FROM "SubmissaoTreino" st
    WHERE st."atletaId" = $1 AND COALESCE(st."aprovado", true) = true
  `, atletaId);

  const [{ qtdDesafiosUnicos }] = await prisma.$queryRawUnsafe<any[]>(`
    SELECT COUNT(DISTINCT sd."desafioId") AS "qtdDesafiosUnicos"
    FROM "SubmissaoDesafio" sd
    WHERE sd."atletaId" = $1 AND COALESCE(sd."aprovado", true) = true
  `, atletaId);

  const [{ qtdTreinosLivres }] = await prisma.$queryRawUnsafe<any[]>(`
    SELECT COUNT(*) AS "qtdTreinosLivres"
    FROM "TreinoLivre"
    WHERE "atletaId" = $1
  `, atletaId);

  const pontosTreinosLivres =
    (Number(qtdTreinosLivres) || 0) * 5;

  const performance =
    (Number(totTreinos) || 0) +
    (Number(totDesafios) || 0) +
    pontosTreinosLivres;

  const disciplina =
    (Number(qtdTreinosUnicos) || 0) * 2;

  const responsabilidade =
    (Number(qtdDesafiosUnicos) || 0) * 2;

  const total =
    performance +
    disciplina +
    responsabilidade;

  await prisma.$transaction([
    prisma.pontuacaoAtleta.upsert({
      where: { atletaId },

      create: {
        atletaId,
        pontuacaoTotal: total,
        pontuacaoPerformance: performance,
        pontuacaoDisciplina: disciplina,
        pontuacaoResponsabilidade: responsabilidade,
      },

      update: {
        pontuacaoTotal: total,
        pontuacaoPerformance: performance,
        pontuacaoDisciplina: disciplina,
        pontuacaoResponsabilidade: responsabilidade,
        ultimaAtualizacao: new Date(),
      },
    }),

    prisma.atleta.update({
      where: { id: atletaId },

      data: {
        pontosTotal: total,
      },
    }),
  ]);
}