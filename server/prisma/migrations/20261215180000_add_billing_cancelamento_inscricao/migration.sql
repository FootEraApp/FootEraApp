BEGIN;

-- CreateEnum
CREATE TYPE "BillingCancelamentoInscricaoStatus" AS ENUM ('SOLICITADO', 'EM_ANALISE', 'AGUARDANDO_CONCILIACAO', 'AGUARDANDO_ESTORNO', 'CONCLUIDO', 'RECUSADO', 'REVISAO_MANUAL');

-- CreateTable
CREATE TABLE "BillingCancelamentoInscricao" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "pagamentoId" TEXT NOT NULL,
    "eventoId" TEXT,
    "aulaAoVivoId" TEXT,
    "plano" TEXT NOT NULL,
    "chaveIdempotencia" TEXT NOT NULL,
    "status" "BillingCancelamentoInscricaoStatus" NOT NULL DEFAULT 'SOLICITADO',
    "motivo" TEXT,
    "valorSolicitado" DECIMAL(10,2),
    "valorReembolsado" DECIMAL(10,2),
    "moeda" TEXT NOT NULL DEFAULT 'BRL',
    "solicitadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvidoEm" TIMESTAMP(3),
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "observacao" TEXT,
    "analisadoPorId" TEXT,
    "analisadoEm" TIMESTAMP(3),
    "motivoDecisao" TEXT,
    "providerRef" TEXT,
    "estornoProviderRef" TEXT,
    "intencaoEstornoEm" TIMESTAMP(3),
    "estornoConfirmadoEm" TIMESTAMP(3),

    CONSTRAINT "BillingCancelamentoInscricao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingCancelamentoInscricao_chaveIdempotencia_key" ON "BillingCancelamentoInscricao"("chaveIdempotencia");

-- CreateIndex
CREATE UNIQUE INDEX "BillingCancelamentoInscricao_estornoProviderRef_key" ON "BillingCancelamentoInscricao"("estornoProviderRef");

-- CreateIndex
CREATE INDEX "BillingCancelamentoInscricao_usuarioId_status_idx" ON "BillingCancelamentoInscricao"("usuarioId", "status");

-- CreateIndex
CREATE INDEX "BillingCancelamentoInscricao_eventoId_idx" ON "BillingCancelamentoInscricao"("eventoId");

-- CreateIndex
CREATE INDEX "BillingCancelamentoInscricao_aulaAoVivoId_idx" ON "BillingCancelamentoInscricao"("aulaAoVivoId");

-- CreateIndex
CREATE INDEX "BillingCancelamentoInscricao_status_solicitadoEm_idx" ON "BillingCancelamentoInscricao"("status", "solicitadoEm");

-- CreateIndex
CREATE INDEX "BillingCancelamentoInscricao_pagamentoId_status_idx" ON "BillingCancelamentoInscricao"("pagamentoId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BillingCancelamentoInscricao_pagamentoId_plano_key" ON "BillingCancelamentoInscricao"("pagamentoId", "plano");

-- AddForeignKey
ALTER TABLE "BillingCancelamentoInscricao" ADD CONSTRAINT "BillingCancelamentoInscricao_pagamentoId_fkey" FOREIGN KEY ("pagamentoId") REFERENCES "Pagamento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingCancelamentoInscricao" ADD CONSTRAINT "BillingCancelamentoInscricao_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
