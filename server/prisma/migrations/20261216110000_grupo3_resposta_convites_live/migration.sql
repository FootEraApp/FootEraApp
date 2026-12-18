BEGIN;

CREATE TYPE "LiveConviteRespostaStatus" AS ENUM (
    'PENDENTE',
    'ACEITO',
    'RECUSADO'
);

CREATE TABLE "AulaAoVivoConviteResposta" (
    "aulaAoVivoId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,

    "status" "LiveConviteRespostaStatus"
        NOT NULL DEFAULT 'PENDENTE',

    "respondidoEm" TIMESTAMP(3),

    "criadoEm" TIMESTAMP(3)
        NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AulaAoVivoConviteResposta_pkey"
        PRIMARY KEY ("aulaAoVivoId", "usuarioId")
);

CREATE INDEX
    "AulaAoVivoConviteResposta_usuarioId_status_idx"

ON "AulaAoVivoConviteResposta"(
    "usuarioId",
    "status"
);

ALTER TABLE "AulaAoVivoConviteResposta"
ADD CONSTRAINT
    "AulaAoVivoConviteResposta_aulaAoVivoId_fkey"

FOREIGN KEY ("aulaAoVivoId")
REFERENCES "AulaAoVivo"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;

ALTER TABLE "AulaAoVivoConviteResposta"
ADD CONSTRAINT
    "AulaAoVivoConviteResposta_usuarioId_fkey"

FOREIGN KEY ("usuarioId")
REFERENCES "Usuario"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;

COMMIT;