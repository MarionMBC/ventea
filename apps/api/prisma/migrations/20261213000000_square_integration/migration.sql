-- TASK-037/038: integración Square (catálogo, sucursal, cobro con Payment Links, webhook).
-- Solo agrega columnas nullable, índices únicos COMPUESTOS por tenant (no parciales: Postgres
-- admite varios NULL en un único, así las filas sin vínculo a Square no chocan), un índice de
-- vencimiento de pagos y la tabla square_webhook_events. No modifica ni borra datos.
-- Reversa (down): SQL en docs/square-integration.md, sección "Revertir la migración".

-- AlterTable
ALTER TABLE "locations" ADD COLUMN     "squareLocationId" TEXT;

-- AlterTable
ALTER TABLE "menu_categories" ADD COLUMN     "squareId" TEXT;

-- AlterTable
ALTER TABLE "menu_items" ADD COLUMN     "squareImageUrl" TEXT,
ADD COLUMN     "squareItemId" TEXT,
ADD COLUMN     "squareVariationId" TEXT;

-- AlterTable
ALTER TABLE "modifier_groups" ADD COLUMN     "squareId" TEXT;

-- AlterTable
ALTER TABLE "modifier_options" ADD COLUMN     "squareId" TEXT;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "paymentExpiresAt" TIMESTAMP(3),
ADD COLUMN     "paymentProvider" TEXT,
ADD COLUMN     "squareCheckoutUrl" TEXT,
ADD COLUMN     "squareOrderId" TEXT,
ADD COLUMN     "squarePaymentLinkId" TEXT;

-- CreateTable
CREATE TABLE "square_webhook_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "square_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "square_webhook_events_tenantId_eventId_key" ON "square_webhook_events"("tenantId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "locations_tenantId_squareLocationId_key" ON "locations"("tenantId", "squareLocationId");

-- CreateIndex
CREATE UNIQUE INDEX "menu_categories_tenantId_squareId_key" ON "menu_categories"("tenantId", "squareId");

-- CreateIndex
CREATE UNIQUE INDEX "menu_items_tenantId_squareItemId_key" ON "menu_items"("tenantId", "squareItemId");

-- CreateIndex
CREATE UNIQUE INDEX "modifier_groups_tenantId_squareId_key" ON "modifier_groups"("tenantId", "squareId");

-- CreateIndex
CREATE UNIQUE INDEX "modifier_options_tenantId_groupId_squareId_key" ON "modifier_options"("tenantId", "groupId", "squareId");

-- CreateIndex
CREATE INDEX "orders_status_paymentExpiresAt_idx" ON "orders"("status", "paymentExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "orders_tenantId_squareOrderId_key" ON "orders"("tenantId", "squareOrderId");

-- AddForeignKey
ALTER TABLE "square_webhook_events" ADD CONSTRAINT "square_webhook_events_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
