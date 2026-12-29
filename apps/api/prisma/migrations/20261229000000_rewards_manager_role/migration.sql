-- TASK-059: el rol de puntos pasa de solo lectura a gestionarlos. Renombrar conserva miembros e
-- invitaciones pendientes. Para volver al código anterior, antes:
--   ALTER TYPE "TenantRole" RENAME VALUE 'rewards_manager' TO 'rewards_viewer';

-- AlterEnum
ALTER TYPE "TenantRole" RENAME VALUE 'rewards_viewer' TO 'rewards_manager';
