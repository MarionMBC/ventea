import { Inject, Injectable, Logger } from '@nestjs/common';

import type { PrismaClientExtended } from '@/prisma/prisma.client';
import { PRISMA } from '@/prisma/prisma.module';

/**
 * Limpieza de nonces sociales (TASK-050): `social_nonces` guarda el hash de cada nonce de Google /
 * Apple hasta que su ID token vence (`expiresAt`), para rechazar el segundo uso. Vencido, el token
 * ya no pasa el verificador: la fila no protege nada y se borra.
 *
 * Lo corre el `LifecycleScheduler` cada hora, junto a la retención de invitados
 * (MAIL_SCHEDULER_ENABLED=false lo apaga en los tests). Idempotente: varias réplicas a la vez solo
 * repiten un DELETE vacío.
 */
@Injectable()
export class SocialNonceGc {
  private readonly logger = new Logger(SocialNonceGc.name);

  constructor(@Inject(PRISMA) private readonly prisma: PrismaClientExtended) {}

  /** Una vuelta (los tests la llaman con su reloj). Devuelve cuántos nonces borró. */
  async run(now = new Date()): Promise<number> {
    // Por marca, como toda consulta de negocio (tenantGuard): una vuelta recorre todas.
    let count = 0;
    const tenants = await this.prisma.tenant.findMany({ select: { id: true } });
    for (const { id: tenantId } of tenants) {
      const deleted = await this.prisma.socialNonce.deleteMany({
        where: { tenantId, expiresAt: { lt: now } },
      });
      count += deleted.count;
    }
    if (count > 0) this.logger.log(`Nonces sociales vencidos borrados: ${count}`);
    return count;
  }
}
