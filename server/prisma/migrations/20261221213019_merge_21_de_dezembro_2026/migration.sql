/*
  Warnings:

  - A unique constraint covering the columns `[turmaId,treinoProgramadoId,data]` on the table `SessaoTreinoTurma` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "AulaAoVivoPresenca" ADD COLUMN     "segundosAoVivoAcumulados" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "ultimoPingReproduzindo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SessaoTreinoTurma" ADD COLUMN     "tempoAtivoAcumuladoMs" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "tempoAtivoDesde" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SubmissaoDesafioEmGrupo" ADD COLUMN     "bonusRecebido" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "invalidadoEm" TIMESTAMP(3),
ADD COLUMN     "invalidadoPorId" TEXT,
ADD COLUMN     "motivoInvalidacao" TEXT;

-- AlterTable
ALTER TABLE "TreinoAgendado" ADD COLUMN     "metodologiaEstruturaId" TEXT,
ADD COLUMN     "metodologiaItemId" TEXT,
ADD COLUMN     "metodologiaOrigemId" TEXT,
ADD COLUMN     "metodologiaOrigemTipo" TEXT,
ADD COLUMN     "sessaoTreinoTurmaId" TEXT,
ADD COLUMN     "tempoAtivoAcumuladoMs" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "tempoAtivoDesde" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "MetodologiaProgressoVideo" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "origemTipo" TEXT NOT NULL,
    "metodologiaId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "posicaoSegundos" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "duracaoSegundos" DOUBLE PRECISION,
    "capturadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trechosAssistidos" JSONB,
    "ultimaSessaoId" TEXT,
    "ultimaAmostraPosicao" DOUBLE PRECISION,
    "ultimaAmostraEm" TIMESTAMP(3),
    "ultimaAmostraReproduzindo" BOOLEAN NOT NULL DEFAULT false,
    "versao" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MetodologiaProgressoVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AulaAoVivoProgressoVideo" (
    "id" TEXT NOT NULL,
    "aulaAoVivoId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "posicaoSegundos" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "duracaoSegundos" DOUBLE PRECISION,
    "concluido" BOOLEAN NOT NULL DEFAULT false,
    "concluidoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "capturadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trechosAssistidos" JSONB,
    "ultimaSessaoId" TEXT,
    "ultimaAmostraPosicao" DOUBLE PRECISION,
    "ultimaAmostraEm" TIMESTAMP(3),
    "ultimaAmostraReproduzindo" BOOLEAN NOT NULL DEFAULT false,
    "versao" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AulaAoVivoProgressoVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreinoAgendadoExercicioProgresso" (
    "id" TEXT NOT NULL,
    "treinoAgendadoId" TEXT NOT NULL,
    "exercicioChave" TEXT NOT NULL,
    "concluido" BOOLEAN NOT NULL DEFAULT false,
    "concluidoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreinoAgendadoExercicioProgresso_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MetodologiaProgressoVideo_usuarioId_atualizadoEm_idx" ON "MetodologiaProgressoVideo"("usuarioId", "atualizadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "MetodologiaProgressoVideo_usuarioId_origemTipo_metodologiaI_key" ON "MetodologiaProgressoVideo"("usuarioId", "origemTipo", "metodologiaId", "itemId");

-- CreateIndex
CREATE INDEX "AulaAoVivoProgressoVideo_usuarioId_atualizadoEm_idx" ON "AulaAoVivoProgressoVideo"("usuarioId", "atualizadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "AulaAoVivoProgressoVideo_aulaAoVivoId_usuarioId_key" ON "AulaAoVivoProgressoVideo"("aulaAoVivoId", "usuarioId");

-- CreateIndex
CREATE INDEX "TreinoAgendadoExercicioProgresso_treinoAgendadoId_idx" ON "TreinoAgendadoExercicioProgresso"("treinoAgendadoId");

-- CreateIndex
CREATE UNIQUE INDEX "TreinoAgendadoExercicioProgresso_treinoAgendadoId_exercicio_key" ON "TreinoAgendadoExercicioProgresso"("treinoAgendadoId", "exercicioChave");

-- CreateIndex
CREATE UNIQUE INDEX "SessaoTreinoTurma_turmaId_treinoProgramadoId_data_key" ON "SessaoTreinoTurma"("turmaId", "treinoProgramadoId", "data");

-- CreateIndex
CREATE INDEX "TreinoAgendado_sessaoTreinoTurmaId_idx" ON "TreinoAgendado"("sessaoTreinoTurmaId");

-- AddForeignKey
ALTER TABLE "MetodologiaProgressoVideo" ADD CONSTRAINT "MetodologiaProgressoVideo_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AulaAoVivoProgressoVideo" ADD CONSTRAINT "AulaAoVivoProgressoVideo_aulaAoVivoId_fkey" FOREIGN KEY ("aulaAoVivoId") REFERENCES "AulaAoVivo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AulaAoVivoProgressoVideo" ADD CONSTRAINT "AulaAoVivoProgressoVideo_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreinoAgendado" ADD CONSTRAINT "TreinoAgendado_sessaoTreinoTurmaId_fkey" FOREIGN KEY ("sessaoTreinoTurmaId") REFERENCES "SessaoTreinoTurma"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreinoAgendadoExercicioProgresso" ADD CONSTRAINT "TreinoAgendadoExercicioProgresso_treinoAgendadoId_fkey" FOREIGN KEY ("treinoAgendadoId") REFERENCES "TreinoAgendado"("id") ON DELETE CASCADE ON UPDATE CASCADE;
