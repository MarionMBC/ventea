-- TASK-038: marca de reembolso hecho en Square (quién y cuándo). Solo columnas nullable.

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "refundedAt" TIMESTAMP(3),
ADD COLUMN     "refundedByStaffId" TEXT;
