-- TASK-047: checkout como invitado. Aditiva: una columna con default y otra nullable.
-- Rollback: ALTER TABLE "customers" DROP COLUMN "isGuest", DROP COLUMN "contactEmail";
-- (borrar antes los clientes invitados si los hay: su email interno no sirve para entrar).

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "isGuest" BOOLEAN NOT NULL DEFAULT false;
