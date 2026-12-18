BEGIN;

CREATE TYPE "LiveTransmissaoSessaoStatus" AS ENUM ('RESERVADA', 'ATIVA', 'REVOGACAO_PENDENTE', 'REVOGANDO', 'REVOGADA');

-- CreateTable
CREATE TABLE "LiveTransmissaoSessao" (
    "id" TEXT NOT NULL,
    "aulaAoVivoId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tokenVersion" INTEGER NOT NULL,
    "dispositivoId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "contextoKey" TEXT NOT NULL,
    "contextoKind" TEXT NOT NULL,
    "contextoTipo" TEXT,
    "contextoPerfilId" TEXT,
    "contextoOrganizacaoId" TEXT,
    "contextoLegacyOrganizationId" TEXT,
    "status" "LiveTransmissaoSessaoStatus" NOT NULL DEFAULT 'RESERVADA',
    "reservadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ativadaEm" TIMESTAMP(3),
    "ultimoPingEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "revogacaoSolicitadaEm" TIMESTAMP(3),
    "revogadaEm" TIMESTAMP(3),
    "motivoRevogacao" TEXT,
    "ivsChannelArn" TEXT,
    "ivsStreamKeyArn" TEXT,
    "tentativasRevogacao" INTEGER NOT NULL DEFAULT 0,
    "proximaTentativaEm" TIMESTAMP(3),
    "revogacaoReservadaAte" TIMESTAMP(3),
    "revogacaoReservaId" TEXT,
    "ultimoErroRevogacao" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LiveTransmissaoSessao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LiveTransmissaoSessao_aulaAoVivoId_key" ON "LiveTransmissaoSessao"("aulaAoVivoId");

-- CreateIndex
CREATE INDEX "LiveTransmissaoSessao_usuarioId_status_idx" ON "LiveTransmissaoSessao"("usuarioId", "status");

-- CreateIndex
CREATE INDEX "LiveTransmissaoSessao_contextoOrganizacaoId_status_idx" ON "LiveTransmissaoSessao"("contextoOrganizacaoId", "status");

-- CreateIndex
CREATE INDEX "LiveTransmissaoSessao_status_expiraEm_idx" ON "LiveTransmissaoSessao"("status", "expiraEm");

-- CreateIndex
CREATE INDEX "LiveTransmissaoSessao_status_proximaTentativaEm_idx" ON "LiveTransmissaoSessao"("status", "proximaTentativaEm");

-- CreateIndex
CREATE INDEX "LiveTransmissaoSessao_status_revogacaoReservadaAte_idx" ON "LiveTransmissaoSessao"("status", "revogacaoReservadaAte");

-- AddForeignKey
ALTER TABLE "LiveTransmissaoSessao" ADD CONSTRAINT "LiveTransmissaoSessao_aulaAoVivoId_fkey" FOREIGN KEY ("aulaAoVivoId") REFERENCES "AulaAoVivo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
