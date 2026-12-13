import { Module } from '@nestjs/common';

import { BillingModule } from '@/modules/billing/billing.module';
import { MediaModule } from '@/modules/media/media.module';
import { SubscriptionsModule } from '@/modules/subscriptions/subscriptions.module';

import { HttpSquareClient, SQUARE_CLIENT } from './square.client';
import { StaffSquareController } from './square.controller';
import { SquareSettings } from './square.settings';
import { SquareSyncScheduler } from './square-sync.scheduler';
import { SquareSyncService } from './square-sync.service';

/**
 * Integración con Square (TASK-037): configuración, cliente HTTP y sync de catálogo/sucursal.
 * Sin `SQUARE_ACCESS_TOKEN` todo queda apagado. El lock de sesión de Postgres es el del cobro
 * (`BillingLockService`, exportado por BillingModule). El alta de la sucursal respeta el límite
 * del plan (`PlanLimitsService`).
 */
@Module({
  imports: [BillingModule, MediaModule, SubscriptionsModule],
  controllers: [StaffSquareController],
  providers: [
    SquareSettings,
    { provide: SQUARE_CLIENT, useClass: HttpSquareClient },
    SquareSyncService,
    SquareSyncScheduler,
  ],
  exports: [SquareSettings, SQUARE_CLIENT, SquareSyncService],
})
export class SquareModule {}
