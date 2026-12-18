ALTER TABLE "AulaAoVivo"
ADD COLUMN "replayOrganizacaoId" TEXT;

CREATE INDEX "AulaAoVivo_replayOrganizacaoId_idx"
ON "AulaAoVivo"("replayOrganizacaoId");

ALTER TABLE "AulaAoVivo"
ADD CONSTRAINT "AulaAoVivo_replayOrganizacaoId_fkey"
FOREIGN KEY ("replayOrganizacaoId")
REFERENCES "Organizacao"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;