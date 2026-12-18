BEGIN;

ALTER TABLE "CreatorVenda"
ADD COLUMN "eventoId" TEXT,
ADD COLUMN "aulaAoVivoId" TEXT,
ADD COLUMN "tituloRecurso" TEXT;

CREATE INDEX "CreatorVenda_eventoId_idx"
ON "CreatorVenda"("eventoId");

CREATE INDEX "CreatorVenda_aulaAoVivoId_idx"
ON "CreatorVenda"("aulaAoVivoId");

ALTER TABLE "CreatorVenda"
ADD CONSTRAINT "CreatorVenda_eventoId_fkey"
FOREIGN KEY ("eventoId")
REFERENCES "Evento"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

ALTER TABLE "CreatorVenda"
ADD CONSTRAINT "CreatorVenda_aulaAoVivoId_fkey"
FOREIGN KEY ("aulaAoVivoId")
REFERENCES "AulaAoVivo"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

COMMIT;