CREATE TYPE "BillingCancelamentoRecursoStatus" AS ENUM (
    'PENDENTE_ANALISE',
    'AGUARDANDO_ESTORNO',
    'ESTORNO_CONFIRMADO',
    'REVISAO_MANUAL'
);

CREATE TABLE "BillingCancelamentoRecurso" (
    "id" TEXT NOT NULL,
    "pagamentoId" TEXT NOT NULL,
    "eventoId" TEXT,
    "aulaAoVivoId" TEXT,
    "usuarioId" TEXT NOT NULL,
    "canceladoPorUsuarioId" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,

    "status" "BillingCancelamentoRecursoStatus"
        NOT NULL DEFAULT 'PENDENTE_ANALISE',

    "providerRef" TEXT NOT NULL,
    "valor" DECIMAL(10,2) NOT NULL,
    "moeda" TEXT NOT NULL DEFAULT 'BRL',
    "observacao" TEXT,

    "criadoEm" TIMESTAMP(3)
        NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "resolvidoEm" TIMESTAMP(3),

    CONSTRAINT "BillingCancelamentoRecurso_pkey"
        PRIMARY KEY ("id"),

    CONSTRAINT "BillingCancelamentoRecurso_recurso_unico_check"
        CHECK (
            num_nonnulls(
                "eventoId",
                "aulaAoVivoId"
            ) = 1
        ),

    CONSTRAINT "BillingCancelamentoRecurso_valor_check"
        CHECK ("valor" > 0)
);

CREATE UNIQUE INDEX
    "BillingCancelamentoRecurso_pagamentoId_key"
ON "BillingCancelamentoRecurso" ("pagamentoId");

CREATE INDEX
    "BillingCancelamentoRecurso_eventoId_idx"
ON "BillingCancelamentoRecurso" ("eventoId");

CREATE INDEX
    "BillingCancelamentoRecurso_aulaAoVivoId_idx"
ON "BillingCancelamentoRecurso" ("aulaAoVivoId");

CREATE INDEX
    "BillingCancelamentoRecurso_usuarioId_idx"
ON "BillingCancelamentoRecurso" ("usuarioId");

CREATE INDEX
    "BillingCancelamentoRecurso_status_criadoEm_idx"
ON "BillingCancelamentoRecurso" (
    "status",
    "criadoEm"
);

ALTER TABLE "BillingCancelamentoRecurso"
ADD CONSTRAINT
    "BillingCancelamentoRecurso_pagamentoId_fkey"
FOREIGN KEY ("pagamentoId")
REFERENCES "Pagamento" ("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;