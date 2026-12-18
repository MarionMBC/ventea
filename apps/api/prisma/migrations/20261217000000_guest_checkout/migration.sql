-- TASK-047: checkout como invitado. Aditiva: una columna con default, otra nullable y un CHECK
-- que solo mira filas de invitados (ninguna existe aún: las cuentas actuales lo cumplen).
-- Rollback: ALTER TABLE "customers" DROP CONSTRAINT "customers_guest_contact_email_check",
--   DROP COLUMN "isGuest", DROP COLUMN "contactEmail";
-- (borrar antes los clientes invitados si los hay: su email interno no sirve para entrar).

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "isGuest" BOOLEAN NOT NULL DEFAULT false;

-- Un invitado siempre tiene email de contacto: su `email` es interno y nunca se muestra ni se
-- manda a Square (Prisma no modela CHECK: vive solo en la migración).
ALTER TABLE "customers" ADD CONSTRAINT "customers_guest_contact_email_check"
  CHECK (NOT "isGuest" OR "contactEmail" IS NOT NULL);
