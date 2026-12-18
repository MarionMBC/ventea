-- TASK-048: puntos por escanear el QR del mostrador y parámetros leídos de Square. Solo agrega
-- (enum y valor de enum, columnas con default y tabla nueva): la versión anterior de la API sigue funcionando sobre este esquema.

-- CreateEnum
CREATE TYPE "RewardsConfigSource" AS ENUM ('panel', 'square');

-- AlterEnum
ALTER TYPE "RewardLedgerReason" ADD VALUE 'qr_scan';

-- AlterTable
ALTER TABLE "reward_programs" ADD COLUMN     "configSource" "RewardsConfigSource" NOT NULL DEFAULT 'panel',
ADD COLUMN     "qrScanPoints" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "reward_qr_claims" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "ledgerEntryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_qr_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reward_qr_claims_ledgerEntryId_key" ON "reward_qr_claims"("ledgerEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "reward_qr_claims_tenantId_customerId_day_key" ON "reward_qr_claims"("tenantId", "customerId", "day");

-- AddForeignKey
ALTER TABLE "reward_qr_claims" ADD CONSTRAINT "reward_qr_claims_ledgerEntryId_fkey" FOREIGN KEY ("ledgerEntryId") REFERENCES "reward_ledger_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
