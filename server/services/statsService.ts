import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();


type ExercicioIncluidoInput = {
  treinoId: string;
  exercicioId: string;
  professorId?: string | null;
};




export async function onExercicioIncluidoNoTreino(input: ExercicioIncluidoInput) {
  const { exercicioId, professorId } = input;
  if (!exercicioId) return;

  const now = new Date();

  await prisma.estatisticaExercicio.upsert({
    where: { exercicioId },
    create: {
      exercicioId,
      inclusoesEmTreinos: 1,
      ultimoIncluidoEm: now,
      recomendadoPorProfessorId: professorId ?? null,
      ultimoProfessorId: professorId ?? null,
    },
    update: {
      inclusoesEmTreinos: { increment: 1 },
      ultimoIncluidoEm: now,
      ...(professorId ? { ultimoProfessorId: professorId } : {}),
    },
  });
}