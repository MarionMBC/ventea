import { Module } from '@nestjs/common';

import { BillingModule } from '@/modules/billing/billing.module';
import { RateLimitGuard, RateLimitStore } from '@/modules/platform/rate-limit.guard';
import { PushModule } from '@/modules/push/push.module';
import { RewardsModule } from '@/modules/rewards/rewards.module';
import { SquareModule } from '@/modules/square/square.module';

import { StaffOrderSettingsController } from './order-settings.controller';
import { OrderSettingsService } from './order-settings.service';
import { OrdersController, StaffOrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { SquareCheckoutService } from './square-checkout.service';
import { SquarePaymentExpiryScheduler } from './square-payment-expiry.scheduler';
import { SquareReturnController } from './square-return.controller';
import { SquareWebhookController } from './square-webhook.controller';

/**
 * Pedidos de la app y del panel. Con Square configurado (TASK-038) los pedidos se cobran con
 * Payment Links: checkout, webhook, página de regreso y vencimiento viven acá (usan
 * OrdersService); la integración base (cliente, config, sync) es de SquareModule.
 */
@Module({
  imports: [RewardsModule, PushModule, SquareModule, BillingModule],
  controllers: [
    OrdersController,
    StaffOrdersController,
    StaffOrderSettingsController,
    SquareWebhookController,
    SquareReturnController,
  ],
  providers: [
    OrdersService,
    OrderSettingsService,
    SquareCheckoutService,
    SquarePaymentExpiryScheduler,
    RateLimitStore,
    RateLimitGuard,
  ],
})
export class OrdersModule {}
