ALTER TABLE "Evento"
  ADD COLUMN IF NOT EXISTS "arquivadoEm" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "arquivadoPorId" TEXT;

ALTER TABLE "AulaAoVivo"
  ADD COLUMN IF NOT EXISTS "arquivadoEm" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "arquivadoPorId" TEXT;

CREATE INDEX IF NOT EXISTS "Evento_arquivadoEm_idx"
  ON "Evento" ("arquivadoEm");

CREATE INDEX IF NOT EXISTS "AulaAoVivo_arquivadoEm_idx"
  ON "AulaAoVivo" ("arquivadoEm");