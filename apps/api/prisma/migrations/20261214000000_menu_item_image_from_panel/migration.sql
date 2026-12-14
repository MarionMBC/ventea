-- TASK-037: la foto subida en el panel gana sobre la de Square. Solo agrega una columna con
-- default (false = la foto, si hay, vino de Square o de antes de la integración). No toca datos.
-- Reversa: ALTER TABLE "menu_items" DROP COLUMN "imageFromPanel"; (ver docs/square-integration.md).

-- AlterTable
ALTER TABLE "menu_items" ADD COLUMN     "imageFromPanel" BOOLEAN NOT NULL DEFAULT false;
