CREATE TYPE "BillingCancelamentoTentativaStatus" AS ENUM (
    'INTENCAO_REGISTRADA',
    'RESULTADO_DESCONHECIDO',
    'CONFIRMACAO_EXTERNA_PENDENTE',
    'CONFIRMADA',
    'REVISAO_MANUAL'
);

CREATE TABLE "BillingCancelamentoRecursoTentativa" (
    "id" TEXT NOT NULL,
    "cancelamentoId" TEXT NOT NULL,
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

    CONSTRAINT "BillingCancelamentoRecursoTentativa_pkey"
        PRIMARY KEY ("id"),

    CONSTRAINT "BillingCancelamentoTentativa_valor_check"
        CHECK ("valor" > 0),

    CONSTRAINT "BillingCancelamentoTentativa_ambiente_check"
        CHECK ("ambiente" IN ('QA', 'REAL')),

    CONSTRAINT "BillingCancelamentoTentativa_qa_sem_post_check"
        CHECK (
            "ambiente" <> 'QA'
            OR (
                "operacaoExternaExecutada" = false
                AND "postAutorizacaoConsumidaEm" IS NULL
            )
        )
);

CREATE UNIQUE INDEX
    "BillingCancelamentoRecursoTentativa_cancelamentoId_key"
ON "BillingCancelamentoRecursoTentativa" ("cancelamentoId");

CREATE UNIQUE INDEX
    "BillingCancelamentoRecursoTentativa_autorizacaoId_key"
ON "BillingCancelamentoRecursoTentativa" ("autorizacaoId");

CREATE UNIQUE INDEX
    "BillingCancelamentoRecursoTentativa_chaveIdempotencia_key"
ON "BillingCancelamentoRecursoTentativa" ("chaveIdempotencia");

CREATE UNIQUE INDEX
    "BillingCancelamentoRecursoTentativa_estornoProviderRef_key"
ON "BillingCancelamentoRecursoTentativa" ("estornoProviderRef");

CREATE INDEX
    "BillingCancelamentoRecursoTentativa_status_criadoEm_idx"
ON "BillingCancelamentoRecursoTentativa" (
    "status",
    "criadoEm"
);

CREATE INDEX
    "BillingCancelamentoRecursoTentativa_executorId_idx"
ON "BillingCancelamentoRecursoTentativa" ("executorId");

ALTER TABLE "BillingCancelamentoRecursoTentativa"
ADD CONSTRAINT
    "BillingCancelamentoRecursoTentativa_cancelamentoId_fkey"
FOREIGN KEY ("cancelamentoId")
REFERENCES "BillingCancelamentoRecurso" ("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "BillingCancelamentoRecursoTentativa"
ADD CONSTRAINT
    "BillingCancelamentoRecursoTentativa_autorizacaoId_fkey"
FOREIGN KEY ("autorizacaoId")
REFERENCES "BillingAutorizacaoEstorno" ("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;