BEGIN;

-- CreateEnum
CREATE TYPE "LiveIvsProvisionamentoStatus" AS ENUM ('RESERVADO', 'CRIANDO', 'CONFIGURADO', 'REVOGACAO_PENDENTE', 'REVOGANDO', 'REVOGADO', 'RECONCILIACAO_PENDENTE');

-- CreateTable
CREATE TABLE "LiveIvsProvisionamento" (
    "id" TEXT NOT NULL,
    "aulaAoVivoId" TEXT NOT NULL,
    "sessaoId" TEXT NOT NULL,
    "nomeCanal" TEXT NOT NULL,
    "status" "LiveIvsProvisionamentoStatus" NOT NULL DEFAULT 'RESERVADO',
    "ivsChannelArn" TEXT,
    "ivsStreamKeyArn" TEXT,
    "ingestEndpoint" TEXT,
    "playbackUrl" TEXT,
    "recordingConfigurationArn" TEXT,
    "recordingS3Prefix" TEXT,
    "recordingId" TEXT,
    "operacaoReservaId" TEXT,
    "operacaoIniciadaEm" TIMESTAMP(3),
    "operacaoReservadaAte" TIMESTAMP(3),
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "proximaTentativaEm" TIMESTAMP(3),
    "ultimoErro" TEXT,
    "configuradoEm" TIMESTAMP(3),
    "revogadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LiveIvsProvisionamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LiveIvsProvisionamento_sessaoId_key" ON "LiveIvsProvisionamento"("sessaoId");

-- CreateIndex
CREATE UNIQUE INDEX "LiveIvsProvisionamento_nomeCanal_key" ON "LiveIvsProvisionamento"("nomeCanal");

-- CreateIndex
CREATE UNIQUE INDEX "LiveIvsProvisionamento_ivsChannelArn_key" ON "LiveIvsProvisionamento"("ivsChannelArn");

-- CreateIndex
CREATE UNIQUE INDEX "LiveIvsProvisionamento_ivsStreamKeyArn_key" ON "LiveIvsProvisionamento"("ivsStreamKeyArn");

-- CreateIndex
CREATE INDEX "LiveIvsProvisionamento_aulaAoVivoId_status_idx" ON "LiveIvsProvisionamento"("aulaAoVivoId", "status");

-- CreateIndex
CREATE INDEX "LiveIvsProvisionamento_status_proximaTentativaEm_idx" ON "LiveIvsProvisionamento"("status", "proximaTentativaEm");

-- CreateIndex
CREATE INDEX "LiveIvsProvisionamento_status_operacaoReservadaAte_idx" ON "LiveIvsProvisionamento"("status", "operacaoReservadaAte");

-- AddForeignKey
ALTER TABLE "LiveIvsProvisionamento" ADD CONSTRAINT "LiveIvsProvisionamento_aulaAoVivoId_fkey" FOREIGN KEY ("aulaAoVivoId") REFERENCES "AulaAoVivo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
