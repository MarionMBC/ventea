import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import { BillingLockService } from '@/modules/billing/billing-lock.service';
import { SquareSettings } from '@/modules/square/square.settings';
import type { PrismaClientExtended } from '@/prisma/prisma.client';
import { PRISMA } from '@/prisma/prisma.module';

import { OrdersService } from './orders.service';

const INTERVAL_MS = 60_000;
const SHUTDOWN_WAIT_MS = 20_000;
export const PAYMENT_EXPIRY_LOCK = 'ventea:square:payment-expiry';

/**
 * Vencimiento de cobros online (TASK-038): cada minuto cancela los `pending_payment` sin pagar
 * a los `SQUARE_PAYMENT_TTL_MIN` (puntos devueltos), re-chequeando Square antes. Una réplica a
 * la vez (lock de Postgres). Apagado sin Square o con `SQUARE_PAYMENT_EXPIRY_ENABLED=false`.
 */
@Injectable()
export class SquarePaymentExpiryScheduler
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(SquarePaymentExpiryScheduler.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<void>;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    private readonly settings: SquareSettings,
    private readonly orders: OrdersService,
    private readonly locks: BillingLockService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.enabled || !this.settings.paymentExpiryEnabled) return;
    this.timer = setInterval(() => void this.tick(), INTERVAL_MS);
    this.timer.unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (!this.current) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      this.current,
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, SHUTDOWN_WAIT_MS);
      }),
    ]);
    if (timeout) clearTimeout(timeout);
  }

  /** Una vuelta (los tests la llaman con su reloj). Devuelve cuántos pedidos canceló. */
  async runOnce(now = new Date()): Promise<number> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { slug: this.settings.tenantSlug },
      select: { id: true },
    });
    if (!tenant) return 0;
    const result = await this.locks.withTryLock(PAYMENT_EXPIRY_LOCK, () =>
      this.orders.expirePendingPayments(tenant.id, now),
    );
    const cancelled = result.acquired ? result.value : 0;
    if (cancelled > 0) this.logger.log(`${cancelled} pedidos sin pagar cancelados`);
    return cancelled;
  }

  private tick(): Promise<void> {
    if (this.current) return this.current;
    this.current = this.runOnce()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          `Vencimiento de pagos falló: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        this.current = undefined;
      });
    return this.current;
  }
}
