CREATE TABLE "BillingCancelamentoInscricaoTentativa" (
    "id" TEXT NOT NULL,
    "solicitacaoId" TEXT NOT NULL,
    "autorizacaoId" TEXT NOT NULL,
    "executorId" TEXT NOT NULL,

    "status" "BillingCancelamentoTentativaStatus"
        NOT NULL DEFAULT 'INTENCAO_REGISTRADA',

    "ambiente" TEXT NOT NULL,
    "chaveIdempotencia" TEXT NOT NULL,

    "providerRef" TEXT NOT NULL,

    "valor" DECIMAL(10,2) NOT NULL,
    "moeda" TEXT NOT NULL DEFAULT 'BRL',

    "postAutorizacaoConsumidaEm" TIMESTAMP(3),

    "estornoProviderRef" TEXT,

    "operacaoExternaExecutada" BOOLEAN
        NOT NULL DEFAULT false,

    "evidenciaConfirmadaEm" TIMESTAMP(3),
    "evidencia" JSONB,

    "observacao" TEXT,

    "criadoEm" TIMESTAMP(3)
        NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "confirmadoEm" TIMESTAMP(3),

    CONSTRAINT "BillingCancelamentoInscricaoTentativa_pkey"
        PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX
    "BillingCancelamentoInscricaoTentativa_solicitacaoId_key"
ON "BillingCancelamentoInscricaoTentativa"("solicitacaoId");

CREATE UNIQUE INDEX
    "BillingCancelamentoInscricaoTentativa_autorizacaoId_key"
ON "BillingCancelamentoInscricaoTentativa"("autorizacaoId");

CREATE UNIQUE INDEX
    "BillingCancelamentoInscricaoTentativa_chaveIdempotencia_key"
ON "BillingCancelamentoInscricaoTentativa"("chaveIdempotencia");

CREATE UNIQUE INDEX
    "BillingCancelamentoInscricaoTentativa_estornoProviderRef_key"
ON "BillingCancelamentoInscricaoTentativa"("estornoProviderRef");

CREATE INDEX
    "BillingCancelamentoInscricaoTentativa_status_criadoEm_idx"
ON "BillingCancelamentoInscricaoTentativa"("status", "criadoEm");

CREATE INDEX
    "BillingCancelamentoInscricaoTentativa_executorId_idx"
ON "BillingCancelamentoInscricaoTentativa"("executorId");

ALTER TABLE "BillingCancelamentoInscricaoTentativa"
ADD CONSTRAINT
    "BillingCancelamentoInscricaoTentativa_solicitacaoId_fkey"
FOREIGN KEY ("solicitacaoId")
REFERENCES "BillingCancelamentoInscricao"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "BillingCancelamentoInscricaoTentativa"
ADD CONSTRAINT
    "BillingCancelamentoInscricaoTentativa_autorizacaoId_fkey"
FOREIGN KEY ("autorizacaoId")
REFERENCES "BillingAutorizacaoEstorno"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;