import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { PrismaClientExtended } from '@/prisma/prisma.client';
import { PRISMA } from '@/prisma/prisma.module';

export const DEFAULT_GUEST_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Retención de invitados (TASK-047): cada alta de `POST /auth/guest` es una fila de `customers`.
 * Borra los invitados SIN pedidos creados hace más de `GUEST_RETENTION_DAYS` (default 30; `0`
 * lo apaga): quien abrió el checkout y no pidió. Los invitados con pedidos se quedan (el pedido
 * es del local). Sus dispositivos y movimientos de puntos se van en cascada (no tienen puntos).
 *
 * Lo corre el `LifecycleScheduler` (MAIL_SCHEDULER_ENABLED=false lo apaga en los tests). Es
 * idempotente: varias réplicas a la vez solo repiten un DELETE vacío.
 */
@Injectable()
export class GuestRetention {
  private readonly logger = new Logger(GuestRetention.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    private readonly config: ConfigService,
  ) {}

  /** Días de retención; `null` = apagado. */
  retentionDays(): number | null {
    const raw = this.config.get<string>('GUEST_RETENTION_DAYS');
    if (raw === undefined || raw.trim() === '') return DEFAULT_GUEST_RETENTION_DAYS;
    // Solo enteros sin decimales ni signo: «0.5» o «30d» no apagan la retención en silencio.
    if (!/^\d+$/.test(raw.trim())) {
      this.logger.warn(
        `GUEST_RETENTION_DAYS inválido («${raw}»): se usa el default de ${DEFAULT_GUEST_RETENTION_DAYS} días`,
      );
      return DEFAULT_GUEST_RETENTION_DAYS;
    }
    const days = Number.parseInt(raw, 10);
    return days === 0 ? null : days;
  }

  /** Una vuelta (los tests la llaman con su reloj). Devuelve cuántos invitados borró. */
  async run(now = new Date()): Promise<number> {
    const days = this.retentionDays();
    if (days === null) return 0;
    // Por marca, como toda consulta de negocio (tenantGuard): una vuelta recorre todas.
    let count = 0;
    const tenants = await this.prisma.tenant.findMany({ select: { id: true } });
    for (const { id: tenantId } of tenants) {
      count += await this.sweepTenant(tenantId, new Date(now.getTime() - days * DAY_MS));
    }
    if (count > 0) this.logger.log(`Invitados sin pedidos borrados: ${count}`);
    return count;
  }

  private async sweepTenant(tenantId: string, createdBefore: Date): Promise<number> {
    const { count } = await this.prisma.customer.deleteMany({
      where: {
        tenantId,
        isGuest: true,
        createdAt: { lt: createdBefore },
        orders: { none: {} },
      },
    });
    return count;
  }
}
