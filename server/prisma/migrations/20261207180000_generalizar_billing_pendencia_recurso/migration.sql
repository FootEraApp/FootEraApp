ALTER TABLE "BillingPendenciaEvento"
ADD COLUMN IF NOT EXISTS "aulaAoVivoId" TEXT;

ALTER TABLE "BillingPendenciaEvento"
ALTER COLUMN "eventoId" DROP NOT NULL;

CREATE INDEX IF NOT EXISTS
    "BillingPendenciaEvento_aulaAoVivoId_idx"
ON "BillingPendenciaEvento" ("aulaAoVivoId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid =
            'public."BillingPendenciaEvento"'::regclass
          AND conname =
            'BillingPendenciaEvento_recurso_unico_check'
    ) THEN
        ALTER TABLE "BillingPendenciaEvento"
        ADD CONSTRAINT
            "BillingPendenciaEvento_recurso_unico_check"
        CHECK (
            num_nonnulls(
                "eventoId",
                "aulaAoVivoId"
            ) = 1
        );
    END IF;
END $$;