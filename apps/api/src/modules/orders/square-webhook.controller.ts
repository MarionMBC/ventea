import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { OrderStatus } from '@ventea/shared';
import type { Request } from 'express';

import { RateLimit, RateLimitGuard } from '@/modules/platform/rate-limit.guard';
import { SquareApiError } from '@/modules/square/square.client';
import { SquareSettings } from '@/modules/square/square.settings';
import { SquareSyncService } from '@/modules/square/square-sync.service';
import type { PrismaClientExtended } from '@/prisma/prisma.client';
import { isUniqueViolation } from '@/prisma/prisma-errors';
import { PRISMA } from '@/prisma/prisma.module';

import { OrdersService } from './orders.service';
import { SquareCheckoutService } from './square-checkout.service';

export const SQUARE_SIGNATURE_HEADER = 'x-square-hmacsha256-signature';
const MAX_BODY = 256 * 1024;

/** base64(HMAC-SHA256(clave, url + cuerpo crudo)) comparada en tiempo constante (doc de Square). */
export function verifySquareSignature(
  rawBody: Buffer,
  header: string | undefined,
  url: string,
  key: string,
): boolean {
  if (!header || !key || !url) return false;
  const expected = createHmac('sha256', key).update(url).update(rawBody).digest();
  const got = Buffer.from(header, 'base64');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** Estado del fulfillment PICKUP de Square → estado de cocina de Ventea (contrato). */
const KITCHEN_STATE: Record<string, OrderStatus> = {
  PROPOSED: 'preparing',
  RESERVED: 'preparing',
  PREPARED: 'ready',
  COMPLETED: 'completed',
  CANCELED: 'cancelled',
};

interface SquareEvent {
  event_id?: string;
  type?: string;
  data?: {
    id?: string;
    object?: {
      payment?: { order_id?: string };
      order_updated?: { order_id?: string };
      order_created?: { order_id?: string };
      order_fulfillment_updated?: { order_id?: string };
    };
  };
}

/**
 * Webhook de Square (TASK-038): `POST /api/webhooks/square`. Fuera del middleware de tenant y
 * de suscripción: la marca sale de la config (`SQUARE_TENANT_SLUG`). El payload solo dice QUÉ
 * orden cambió: el estado se relee siempre en Square (fuente de verdad).
 *
 * - `payment.created|updated`, `order.updated` ⇒ si está pagado, el pedido pasa a `confirmed`
 *   (mismo código que el refresh de la app; idempotente).
 * - `order.fulfillment.updated` ⇒ estado de cocina (preparing/ready/completed/cancelled) con
 *   push y puntos, para pedidos ya pagados.
 * - `catalog.version.updated` ⇒ sync del catálogo (TASK-037).
 *
 * Idempotente por `event_id` (`square_webhook_events`). Responde 2xx salvo fallo transitorio
 * (Square reintenta): un evento se registra solo después de procesarse bien.
 */
@ApiExcludeController()
@Controller('webhooks/square')
export class SquareWebhookController {
  private readonly logger = new Logger(SquareWebhookController.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    private readonly settings: SquareSettings,
    private readonly orders: OrdersService,
    private readonly checkout: SquareCheckoutService,
    private readonly catalogSync: SquareSyncService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  // Por IP: frena a quien martilla el endpoint (y el log de firmas inválidas).
  @RateLimit({
    bucket: 'square-webhook',
    envKey: 'SQUARE_WEBHOOK_RATE_LIMIT_PER_MINUTE',
    defaultPerHour: 120,
    windowHours: 1 / 60,
  })
  @UseGuards(RateLimitGuard)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers(SQUARE_SIGNATURE_HEADER) signature: string | undefined,
  ): Promise<{ ok: true; reason: string }> {
    const { webhookSignatureKey, webhookUrl } = this.settings;
    if (!this.settings.enabled || !webhookSignatureKey || !webhookUrl) {
      throw new ServiceUnavailableException('Webhook de Square no configurado');
    }
    const raw = req.rawBody;
    if (
      !raw ||
      raw.length > MAX_BODY ||
      !verifySquareSignature(raw, signature, webhookUrl, webhookSignatureKey)
    ) {
      this.logger.warn('Webhook de Square con firma inválida o ausente');
      throw new UnauthorizedException('Firma inválida');
    }
    let event: SquareEvent;
    try {
      event = JSON.parse(raw.toString('utf8')) as SquareEvent;
    } catch {
      throw new BadRequestException('JSON inválido');
    }
    const eventId = event.event_id;
    const type = event.type ?? '';
    if (!eventId) return { ok: true, reason: 'no_event_id' };

    const tenant = await this.prisma.tenant.findUnique({
      where: { slug: this.settings.tenantSlug },
      select: { id: true },
    });
    if (!tenant) throw new ServiceUnavailableException('Marca de Square no encontrada');
    const tenantId = tenant.id;

    const seen = await this.prisma.squareWebhookEvent.findFirst({
      where: { tenantId, eventId },
      select: { id: true },
    });
    if (seen) return { ok: true, reason: 'duplicate' };

    let reason: string;
    try {
      reason = await this.handle(tenantId, type, event);
    } catch (error) {
      if (error instanceof SquareApiError) {
        this.logger.warn(`Webhook ${type} ${eventId}: Square no respondió (${error.message})`);
        throw new ServiceUnavailableException('Reintentar');
      }
      throw error;
    }

    try {
      await this.prisma.squareWebhookEvent.create({ data: { tenantId, eventId, type } });
    } catch (error) {
      // Dos entregas simultáneas del mismo evento: el procesamiento es idempotente.
      if (!isUniqueViolation(error)) throw error;
    }
    this.logger.log(`Webhook ${type} ${eventId}: ${reason}`);
    return { ok: true, reason };
  }

  private async handle(tenantId: string, type: string, event: SquareEvent): Promise<string> {
    if (type === 'catalog.version.updated') {
      this.catalogSync.trigger('webhook');
      return 'sync_triggered';
    }
    const object = event.data?.object;
    const squareOrderId =
      object?.payment?.order_id ??
      object?.order_updated?.order_id ??
      object?.order_created?.order_id ??
      object?.order_fulfillment_updated?.order_id;
    if (!type.startsWith('payment.') && !type.startsWith('order.')) return 'ignored_type';
    if (!squareOrderId) return 'no_order_id';

    // Solo pedidos de la app (`reference_id` app-…): los guarda la API al crear el link.
    const order = await this.orders.findBySquareOrder(tenantId, squareOrderId);
    if (!order) return 'not_app_order';

    let paid = order.status !== 'pending_payment' && order.paymentStatus === 'paid';
    if (order.status === 'pending_payment' || order.status === 'cancelled') {
      paid = (await this.orders.settleFromSquare(tenantId, order)) || paid;
      if (order.status === 'cancelled') return paid ? 'paid_after_cancel' : 'cancelled';
    }
    const fulfillmentEvent = type === 'order.fulfillment.updated';
    // order.updated de una orden pagada: solo importa si el POS la canceló entera (el
    // avance de cocina llega por order.fulfillment.updated).
    if (!fulfillmentEvent && type !== 'order.updated') return paid ? 'paid' : 'unpaid';
    if (!paid) return fulfillmentEvent ? 'kitchen_before_payment' : 'unpaid';

    const kitchen = await this.checkout.kitchenState(squareOrderId);
    if (!fulfillmentEvent && kitchen?.state !== 'CANCELED') return 'paid';
    const target =
      kitchen?.state === 'CANCELED'
        ? 'cancelled'
        : kitchen?.fulfillment
          ? KITCHEN_STATE[kitchen.fulfillment]
          : undefined;
    if (!target) return 'kitchen_unknown';
    await this.orders.applyKitchenStatus(tenantId, order.id, target);
    return `kitchen_${target}`;
  }
}
