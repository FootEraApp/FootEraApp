BEGIN;
-- CreateEnum
CREATE TYPE "LivePlaybackSessaoStatus" AS ENUM ('ATIVA', 'REVOGACAO_PENDENTE', 'REVOGANDO', 'REVOGADA');

-- CreateTable
CREATE TABLE "AulaAoVivoReplayParte" (
    "id" TEXT NOT NULL,
    "aulaAoVivoId" TEXT NOT NULL,
    "provisionamentoId" TEXT,
    "channelArn" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "masterKey" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "duracaoSegundos" DOUBLE PRECISION NOT NULL,
    "inicioSegundos" DOUBLE PRECISION NOT NULL,
    "iniciouEm" TIMESTAMP(3) NOT NULL,
    "finalizouEm" TIMESTAMP(3) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AulaAoVivoReplayParte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LivePlaybackSessao" (
    "id" TEXT NOT NULL,
    "aulaAoVivoId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tokenVersion" INTEGER NOT NULL,
    "channelArn" TEXT NOT NULL,
    "viewerId" TEXT NOT NULL,
    "versao" BIGINT NOT NULL,
    "status" "LivePlaybackSessaoStatus" NOT NULL DEFAULT 'ATIVA',
    "ultimoPingEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "revogacaoSolicitadaEm" TIMESTAMP(3),
    "revogadaEm" TIMESTAMP(3),
    "motivoRevogacao" TEXT,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "proximaTentativaEm" TIMESTAMP(3),
    "revogacaoReservaId" TEXT,
    "revogacaoReservadaAte" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LivePlaybackSessao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AulaAoVivoReplayParte_aulaAoVivoId_iniciouEm_idx" ON "AulaAoVivoReplayParte"("aulaAoVivoId", "iniciouEm");

-- CreateIndex
CREATE INDEX "AulaAoVivoReplayParte_provisionamentoId_idx" ON "AulaAoVivoReplayParte"("provisionamentoId");

-- CreateIndex
CREATE UNIQUE INDEX "AulaAoVivoReplayParte_bucket_masterKey_key" ON "AulaAoVivoReplayParte"("bucket", "masterKey");

-- CreateIndex
CREATE UNIQUE INDEX "AulaAoVivoReplayParte_aulaAoVivoId_ordem_key" ON "AulaAoVivoReplayParte"("aulaAoVivoId", "ordem");

-- CreateIndex
CREATE INDEX "LivePlaybackSessao_usuarioId_status_idx" ON "LivePlaybackSessao"("usuarioId", "status");

-- CreateIndex
CREATE INDEX "LivePlaybackSessao_status_expiraEm_idx" ON "LivePlaybackSessao"("status", "expiraEm");

-- CreateIndex
CREATE INDEX "LivePlaybackSessao_status_proximaTentativaEm_idx" ON "LivePlaybackSessao"("status", "proximaTentativaEm");

-- CreateIndex
CREATE INDEX "LivePlaybackSessao_status_revogacaoReservadaAte_idx" ON "LivePlaybackSessao"("status", "revogacaoReservadaAte");

-- CreateIndex
CREATE UNIQUE INDEX "LivePlaybackSessao_aulaAoVivoId_usuarioId_channelArn_versao_key" ON "LivePlaybackSessao"("aulaAoVivoId", "usuarioId", "channelArn", "versao");

-- AddForeignKey
ALTER TABLE "AulaAoVivoReplayParte" ADD CONSTRAINT "AulaAoVivoReplayParte_aulaAoVivoId_fkey" FOREIGN KEY ("aulaAoVivoId") REFERENCES "AulaAoVivo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AulaAoVivoReplayParte" ADD CONSTRAINT "AulaAoVivoReplayParte_provisionamentoId_fkey" FOREIGN KEY ("provisionamentoId") REFERENCES "LiveIvsProvisionamento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivePlaybackSessao" ADD CONSTRAINT "LivePlaybackSessao_aulaAoVivoId_fkey" FOREIGN KEY ("aulaAoVivoId") REFERENCES "AulaAoVivo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;