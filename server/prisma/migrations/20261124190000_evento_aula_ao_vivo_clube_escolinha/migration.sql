-- Item 133: evento de clube/escolinha vinculado a uma AulaAoVivo real.
-- NÃO aplicar manualmente na produção sem reconciliar histórico Prisma.
ALTER TYPE "EventoTipo" ADD VALUE IF NOT EXISTS 'AULA_AO_VIVO';
ALTER TABLE "Evento" ADD COLUMN IF NOT EXISTS "aulaAoVivoId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Evento_aulaAoVivoId_key" ON "Evento"("aulaAoVivoId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Evento_aulaAoVivoId_fkey') THEN
    ALTER TABLE "Evento"
      ADD CONSTRAINT "Evento_aulaAoVivoId_fkey"
      FOREIGN KEY ("aulaAoVivoId") REFERENCES "AulaAoVivo"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
