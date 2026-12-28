import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  TERMINAL_ORDER_STATUSES,
  type CreateOrderInput,
  type Order,
  type OrderStatus,
  type StaffOrder,
  type StaffOrdersQuery,
  type TenantContext,
} from '@ventea/shared';

import { isOrderPushStatus } from '@/modules/push/push-messages';
import { PushService } from '@/modules/push/push.service';
import { computeRedemption, type Redemption } from '@/modules/rewards/points';
import { RewardsService } from '@/modules/rewards/rewards.service';
import { SquareApiError } from '@/modules/square/square.client';
import { SquareSettings } from '@/modules/square/square.settings';
import type { PrismaClientExtended, PrismaDb } from '@/prisma/prisma.client';
import { isForeignKeyViolation, isUniqueViolation } from '@/prisma/prisma-errors';
import { PRISMA } from '@/prisma/prisma.module';

import { assertSameRequest, hashOrderRequest } from './idempotency';
import { generateOrderCode, orderCodePrefix } from './order-code';
import { orderInclude, staffOrderInclude, toOrder, toStaffOrder } from './order.mapper';
import { canTransition } from './order-status';
import { priceCart, type CatalogItem } from './pricing';
import { providerUnavailable, SquareCheckoutService } from './square-checkout.service';

/** Reintentos de la transacción completa si el código de pedido choca al insertar. */
const CREATE_ATTEMPTS = 3;
/** Códigos que se prueban dentro de una transacción antes de insertar. */
const CODE_CANDIDATES = 5;

interface OrderState {
  id: string;
  status: OrderStatus;
  customerId: string | null;
  totalCents: number;
  taxCents: number;
  pointsRedeemed: number;
  paymentStatus: string;
  paymentProvider: string | null;
}

/** Pedido con cobro online pendiente (TASK-038). */
interface PendingPayment extends OrderState {
  code: string;
  squareOrderId: string | null;
  squarePaymentLinkId: string | null;
}

/** Reintento del vencimiento cuando Square no respondió (link sin borrar o sin estado). */
const EXPIRY_RETRY_MS = 5 * 60_000;

/** Avance de cocina que llega de Square (webhook), en el orden del mostrador. */
const KITCHEN_FLOW: OrderStatus[] = ['confirmed', 'preparing', 'ready', 'completed'];

/** 409 `ORDER_ALREADY_PAID`: Square ya cobró el pedido que se quería cancelar. */
function alreadyPaid(): ConflictException {
  return new ConflictException({
    message: 'El pedido ya está pagado: no se puede cancelar',
    code: 'ORDER_ALREADY_PAID',
  });
}

/** Resultado de crear: `created=false` si fue un reintento con la misma Idempotency-Key. */
export interface CreateOrderResult {
  order: Order;
  created: boolean;
}

const ORDER_STATE_SELECT = {
  id: true,
  status: true,
  customerId: true,
  totalCents: true,
  taxCents: true,
  pointsRedeemed: true,
  paymentStatus: true,
  paymentProvider: true,
  placedAt: true,
  createdAt: true,
} as const;

const PENDING_PAYMENT_SELECT = {
  ...ORDER_STATE_SELECT,
  code: true,
  squareOrderId: true,
  squarePaymentLinkId: true,
} as const;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    private readonly rewards: RewardsService,
    private readonly push: PushService,
    private readonly square: SquareSettings,
    private readonly checkout: SquareCheckoutService,
  ) {}

  /**
   * Crea un pedido con precios recalculados desde el catálogo. El canje de puntos se
   * debita en la MISMA transacción que crea el pedido, con la fila del cliente
   * bloqueada (`FOR UPDATE`): dos pedidos simultáneos no pueden gastar el mismo saldo.
   *
   * Sucursal y catálogo se leen dentro de la transacción. Si aun así un `import-menu`
   * concurrente borra un ítem antes del insert, la FK falla y se responde 409.
   *
   * Con `idempotencyKey`: si el cliente ya creó un pedido con esa clave se devuelve
   * ese pedido (mismo cuerpo) o 409 (otro cuerpo), sin crear ni debitar nada. El
   * lock de la fila del cliente serializa los reintentos concurrentes; si aun así
   * dos llegan al insert, el índice único decide y el perdedor lee al ganador.
   */
  async create(
    tenant: TenantContext,
    customerId: string,
    input: CreateOrderInput,
    idempotencyKey?: string,
  ): Promise<CreateOrderResult> {
    const { tenantId } = tenant;
    const requestHash = idempotencyKey ? hashOrderRequest(input) : null;

    if (input.fulfillmentType === 'delivery') {
      throw new BadRequestException('delivery no disponible');
    }

    const prefix = orderCodePrefix(tenant.slug);
    // TASK-038: con Square el pedido nace esperando el pago y se cobra con un Payment Link.
    const online = this.square.enabledFor(tenant.slug);

    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.prisma.$transaction(async (tx) => {
          // Bloquea la fila del cliente hasta el commit: serializa los pedidos (y canjes)
          // del mismo cliente, y de paso confirma que la cuenta sigue existiendo.
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "customers"
            WHERE "id" = ${customerId} AND "tenantId" = ${tenantId}
            FOR UPDATE`;
          if (locked.length === 0) throw new UnauthorizedException('Sesión inválida o expirada');

          // Antes de validar contra el catálogo: un reintento devuelve el pedido original
          // aunque el menú haya cambiado desde entonces.
          if (idempotencyKey && requestHash) {
            const existing = await this.findByIdempotencyKey(
              tx,
              tenantId,
              customerId,
              idempotencyKey,
            );
            if (existing) {
              assertSameRequest(existing.idempotencyRequestHash, requestHash);
              return { id: existing.id, created: false };
            }
          }

          const location = await tx.location.findFirst({
            where: { tenantId, id: input.locationId, isActive: true },
            select: { id: true, acceptsOrders: true },
          });
          if (!location) throw new BadRequestException('Branch no disponible');
          // TASK-022: activa (se muestra) pero sin recibir pedidos.
          if (!location.acceptsOrders) {
            throw new BadRequestException('El branch no está recibiendo pedidos');
          }

          const catalog = await this.loadCatalog(
            tx,
            tenantId,
            input.lines.map((line) => line.menuItemId),
          );
          const cart = priceCart(input.lines, catalog);

          const redemption = await this.redemptionFor(
            tx,
            tenantId,
            customerId,
            input.redeemRewardPoints,
            cart.subtotalCents,
          );
          const code = await this.freeCode(tx, tenantId, prefix, attempt);

          const order = await tx.order.create({
            data: {
              tenantId,
              locationId: location.id,
              customerId,
              code,
              status: online ? 'pending_payment' : 'confirmed',
              paymentStatus: 'pending',
              paymentProvider: online ? 'square' : null,
              paymentExpiresAt: online
                ? new Date(Date.now() + this.square.paymentTtlMin * 60_000)
                : null,
              fulfillmentType: input.fulfillmentType,
              subtotalCents: cart.subtotalCents,
              discountCents: redemption.discountCents,
              taxCents: 0, // con Square, `SquareCheckoutService` pone el impuesto del catálogo
              totalCents: cart.subtotalCents - redemption.discountCents,
              pointsRedeemed: redemption.pointsUsed,
              customerNotes: input.customerNotes ?? null,
              idempotencyKey: idempotencyKey ?? null,
              idempotencyRequestHash: requestHash,
              scheduledFor: input.scheduledFor ?? null,
              // Con cobro online, `placedAt` se pone al pagar (reportes y cocina cuentan desde ahí).
              placedAt: online ? null : new Date(),
              lines: {
                create: cart.lines.map((line) => ({
                  tenantId,
                  menuItemId: line.menuItemId,
                  nameSnapshot: line.nameSnapshot,
                  quantity: line.quantity,
                  unitPriceCents: line.unitPriceCents,
                  totalCents: line.totalCents,
                  notes: line.notes,
                  options: {
                    create: line.options.map((option) => ({
                      tenantId,
                      optionId: option.optionId,
                      nameSnapshot: option.nameSnapshot,
                      priceDeltaCents: option.priceDeltaCents,
                    })),
                  },
                })),
              },
            },
            select: { id: true },
          });

          if (redemption.pointsUsed > 0) {
            await this.rewards.debitRedemption(
              tx,
              tenantId,
              customerId,
              order.id,
              redemption.pointsUsed,
            );
          }
          return { id: order.id, created: true };
        });

        if (online) await this.ensureCheckout(tenantId, result.id);
        return {
          order: await this.getOrThrow(tenantId, { id: result.id }),
          created: result.created,
        };
      } catch (error) {
        if (isUniqueViolation(error) && idempotencyKey && requestHash) {
          // Carrera: otro request con la misma clave ganó el insert. Se devuelve el suyo.
          const winner = await this.findByIdempotencyKey(
            this.prisma,
            tenantId,
            customerId,
            idempotencyKey,
          );
          if (winner) {
            assertSameRequest(winner.idempotencyRequestHash, requestHash);
            if (online) await this.ensureCheckout(tenantId, winner.id);
            return { order: await this.getOrThrow(tenantId, { id: winner.id }), created: false };
          }
        }
        // Única violación de unicidad posible: (tenantId, code) por una carrera.
        if (isUniqueViolation(error) && attempt < CREATE_ATTEMPTS) continue;
        if (isForeignKeyViolation(error)) {
          throw new ConflictException('El menú cambió mientras se creaba el pedido; recarga');
        }
        throw error;
      }
    }
  }

  async listForCustomer(tenantId: string, customerId: string): Promise<Order[]> {
    const rows = await this.prisma.order.findMany({
      where: { tenantId, customerId },
      orderBy: [{ placedAt: 'desc' }, { createdAt: 'desc' }],
      take: 50,
      include: orderInclude(tenantId),
    });
    return rows.map(toOrder);
  }

  /** 404 tanto si no existe como si es de otro cliente: no se confirma que exista. */
  getForCustomer(tenantId: string, customerId: string, orderId: string): Promise<Order> {
    return this.getOrThrow(tenantId, { id: orderId, customerId });
  }

  /** El cliente solo puede cancelar mientras el pedido no entró a cocina. */
  async cancelByCustomer(tenantId: string, customerId: string, orderId: string): Promise<Order> {
    const order = await this.prisma.order.findFirst({
      where: { tenantId, id: orderId, customerId },
      select: ORDER_STATE_SELECT,
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    // Esperando el pago: todavía no llegó a la cocina, se puede cancelar siempre (TASK-038).
    if (order.status === 'pending_payment') {
      await this.cancelPendingPayment(tenantId, order.id);
      return this.getOrThrow(tenantId, { id: order.id });
    }
    // Cobrado por Square: cancelar retendría el dinero sin reembolso automático (TASK-038).
    if (order.paymentProvider === 'square' && order.paymentStatus === 'paid') throw alreadyPaid();
    if (order.status !== 'confirmed') {
      throw new ConflictException('El pedido ya no se puede cancelar');
    }
    const settings = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { customerCanCancel: true, cancelWindowMinutes: true },
    });
    if (!settings?.customerCanCancel) {
      throw new ForbiddenException('Esta marca no permite cancelar pedidos desde la app');
    }
    if (
      settings.cancelWindowMinutes !== null &&
      Date.now() - (order.placedAt ?? order.createdAt).getTime() >
        settings.cancelWindowMinutes * 60_000
    ) {
      throw new ConflictException('Pasó el tiempo para cancelar este pedido');
    }
    await this.transition(tenantId, order, 'cancelled');
    return this.getOrThrow(tenantId, { id: order.id });
  }

  async listForStaff(tenantId: string, query: StaffOrdersQuery = {}): Promise<StaffOrder[]> {
    const { status, since } = query;
    const rows = await this.prisma.order.findMany({
      where: {
        tenantId,
        ...(status ? { status } : {}),
        // `placedAt` puede faltar en pedidos viejos: ahí cuenta `createdAt`, como en toOrder.
        ...(since
          ? { OR: [{ placedAt: { gte: since } }, { placedAt: null, createdAt: { gte: since } }] }
          : {}),
      },
      orderBy: [{ placedAt: 'desc' }, { createdAt: 'desc' }],
      take: 200,
      include: staffOrderInclude(tenantId),
    });
    return rows.map(toStaffOrder);
  }

  async updateStatusByStaff(
    tenantId: string,
    orderId: string,
    to: OrderStatus,
  ): Promise<StaffOrder> {
    const order = await this.prisma.order.findFirst({
      where: { tenantId, id: orderId },
      select: ORDER_STATE_SELECT,
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    if (order.status === 'pending_payment' && to === 'cancelled') {
      await this.cancelPendingPayment(tenantId, order.id);
      return this.getStaffOrderOrThrow(tenantId, order.id);
    }
    await this.transition(tenantId, order, to);
    // Después del commit y sin esperar: el aviso al cliente nunca demora ni rompe el cambio
    // de estado (TASK-016). La cancelación del propio cliente no le avisa a él mismo.
    if (isOrderPushStatus(to)) this.push.notifyOrderStatus(tenantId, order.id, to);
    return this.getStaffOrderOrThrow(tenantId, order.id);
  }

  /**
   * El local ya devolvió en Square el cobro de un pedido cancelado: `paid → refunded` y el
   * aviso "Refund in Square" del panel desaparece. Solo pedidos de Square cancelados y cobrados.
   */
  async markRefundedByStaff(
    tenantId: string,
    staffId: string,
    orderId: string,
  ): Promise<StaffOrder> {
    const { count } = await this.prisma.order.updateMany({
      where: {
        tenantId,
        id: orderId,
        status: 'cancelled',
        paymentStatus: 'paid',
        paymentProvider: 'square',
      },
      data: { paymentStatus: 'refunded', refundedAt: new Date(), refundedByStaffId: staffId },
    });
    if (count > 0) {
      this.logger.log(`Pedido ${orderId} marcado reembolsado en Square por staff ${staffId}`);
    }
    if (count === 0) {
      const exists = await this.prisma.order.findFirst({
        where: { tenantId, id: orderId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Pedido no encontrado');
      throw new ConflictException('El pedido no tiene un cobro de Square pendiente de reembolso');
    }
    return this.getStaffOrderOrThrow(tenantId, orderId);
  }

  /**
   * `POST /api/orders/:id/payment/refresh`: consulta Square y, si ya cobró, el pedido pasa a
   * `confirmed` + `paid`. Idempotente. 502 si Square no responde.
   */
  async refreshPayment(tenantId: string, customerId: string, orderId: string): Promise<Order> {
    const order = await this.prisma.order.findFirst({
      where: { tenantId, id: orderId, customerId },
      select: PENDING_PAYMENT_SELECT,
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    if (order.status === 'pending_payment' && order.squareOrderId) {
      try {
        await this.settleFromSquare(tenantId, order);
      } catch (error) {
        if (error instanceof SquareApiError) throw providerUnavailable();
        throw error;
      }
    }
    return this.getOrThrow(tenantId, { id: order.id });
  }

  /**
   * Relee el cobro en Square (fuente de verdad) y lo aplica: lo usan refresh, webhook,
   * cancelación y vencimiento. Devuelve si Square lo muestra pagado. Lanza `SquareApiError`.
   */
  async settleFromSquare(tenantId: string, order: PendingPayment): Promise<boolean> {
    if (!order.squareOrderId) return false;
    const state = await this.checkout.paymentState(order.squareOrderId);
    if (state !== 'paid') return false;
    await this.markPaid(tenantId, order);
    return true;
  }

  /** Pedido de la app por su orden de Square (webhook), o null si no es nuestro. */
  findBySquareOrder(tenantId: string, squareOrderId: string): Promise<PendingPayment | null> {
    return this.prisma.order.findFirst({
      where: { tenantId, squareOrderId },
      select: PENDING_PAYMENT_SELECT,
    });
  }

  /**
   * Estado de cocina que marca Square (POS/KDS) para un pedido YA pagado: avanza paso a paso
   * por el flujo normal (`transition`: puntos en completed, devolución en cancelled) y avisa
   * por push el estado final. Idempotente: un estado igual o anterior no hace nada.
   */
  async applyKitchenStatus(tenantId: string, orderId: string, target: OrderStatus): Promise<void> {
    const order = await this.prisma.order.findFirst({
      where: { tenantId, id: orderId },
      select: ORDER_STATE_SELECT,
    });
    if (!order || order.status === 'pending_payment' || order.status === 'draft') return;
    if (TERMINAL_ORDER_STATUSES.includes(order.status) || order.status === target) return;
    let current: OrderState = order;
    if (target === 'cancelled') {
      await this.transition(tenantId, current, 'cancelled');
    } else {
      const from = KITCHEN_FLOW.indexOf(current.status);
      const to = KITCHEN_FLOW.indexOf(target);
      if (from < 0 || to <= from) return;
      for (const step of KITCHEN_FLOW.slice(from + 1, to + 1)) {
        await this.transition(tenantId, current, step);
        current = { ...current, status: step };
      }
    }
    if (isOrderPushStatus(target)) this.push.notifyOrderStatus(tenantId, order.id, target);
  }

  /**
   * Vence los cobros pendientes pasados de hora (job cada minuto). Antes de cancelar borra el
   * link y vuelve a mirar Square: un pedido pagado nunca se cancela. Si Square no responde, el
   * pedido queda para la próxima vuelta. Devuelve cuántos canceló.
   */
  async expirePendingPayments(tenantId: string, now = new Date()): Promise<number> {
    const due = await this.prisma.order.findMany({
      where: { tenantId, status: 'pending_payment', paymentExpiresAt: { lte: now } },
      select: PENDING_PAYMENT_SELECT,
      // Los más vencidos primero; los que fallan se corren EXPIRY_RETRY_MS (marca de último
      // intento) y no acaparan la vuelta.
      orderBy: { paymentExpiresAt: 'asc' },
      take: 100,
    });
    let cancelled = 0;
    for (const order of due) {
      try {
        const retired = await this.retireLink(tenantId, order);
        // Pagado gana siempre, aunque el link no se haya podido borrar.
        if (await this.settleFromSquare(tenantId, order)) continue;
        // Con el link vivo el cliente todavía podría pagar: no se cancela hasta borrarlo.
        if (!retired) {
          await this.postponeExpiry(tenantId, order, now, 'no se pudo borrar el link');
          continue;
        }
        await this.transition(tenantId, order, 'cancelled');
        cancelled += 1;
      } catch (error) {
        await this.postponeExpiry(
          tenantId,
          order,
          now,
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    return cancelled;
  }

  /**
   * Borra el link en Square y, si salió bien, también la URL guardada: si después falla la
   * consulta del pago, el pedido no queda ofreciendo un link muerto. Devuelve si se borró.
   */
  private async retireLink(tenantId: string, order: PendingPayment): Promise<boolean> {
    const retired = await this.checkout.deactivate(order.squarePaymentLinkId);
    if (retired) {
      await this.prisma.order.updateMany({
        where: { tenantId, id: order.id, status: 'pending_payment' },
        data: { squareCheckoutUrl: null },
      });
    }
    return retired;
  }

  private async postponeExpiry(
    tenantId: string,
    order: PendingPayment,
    now: Date,
    reason: string,
  ): Promise<void> {
    this.logger.warn(`Vencimiento de ${order.code} pospuesto: ${reason}`);
    await this.prisma.order.updateMany({
      where: { tenantId, id: order.id, status: 'pending_payment' },
      data: { paymentExpiresAt: new Date(now.getTime() + EXPIRY_RETRY_MS) },
    });
  }

  /**
   * Crea (o recupera) el link de pago del pedido recién creado. Si Square falla o cotiza otro
   * precio, el pedido se DESCARTA (borrado, puntos devueltos): no queda nada colgado para el
   * cliente y la app reintenta con otra Idempotency-Key.
   */
  private async ensureCheckout(tenantId: string, orderId: string): Promise<void> {
    const order = await this.prisma.order.findFirst({
      where: { tenantId, id: orderId },
      select: { status: true, squareOrderId: true },
    });
    // Lo descartó un pedido concurrente con la misma clave (Square falló): 502, no 404.
    if (!order) throw providerUnavailable();
    // Con orden de Square ya creada no se vuelve a pedir el link: si se retiró (cancel o
    // vencimiento en curso), un reintento con la misma clave no debe revivirlo.
    if (order.status !== 'pending_payment' || order.squareOrderId) return;
    try {
      await this.checkout.start(tenantId, orderId);
    } catch (error) {
      await this.discardUnpaid(tenantId, orderId);
      throw error;
    }
  }

  /** Borra un pedido sin orden de Square (nunca se pudo cobrar) devolviendo los puntos. */
  private async discardUnpaid(tenantId: string, orderId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { tenantId, id: orderId, status: 'pending_payment', squareOrderId: null },
        select: ORDER_STATE_SELECT,
      });
      if (!order) return;
      await this.rewards.refundRedemption(tx, tenantId, order);
      await tx.order.deleteMany({ where: { tenantId, id: order.id, squareOrderId: null } });
    });
  }

  /**
   * Cancela un pedido que espera el pago: primero el link deja de servir y después se vuelve
   * a mirar Square. Si ya cobró, queda pagado y responde 409 `ORDER_ALREADY_PAID`.
   */
  private async cancelPendingPayment(tenantId: string, orderId: string): Promise<void> {
    const order = await this.prisma.order.findFirst({
      where: { tenantId, id: orderId },
      select: PENDING_PAYMENT_SELECT,
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    const retired = await this.retireLink(tenantId, order);
    let paid: boolean;
    try {
      paid = await this.settleFromSquare(tenantId, order);
    } catch (error) {
      // Sin saber si cobró, no se cancela.
      if (error instanceof SquareApiError) throw providerUnavailable();
      throw error;
    }
    if (paid) throw alreadyPaid();
    // Sin borrar el link no se cancela: el cliente podría pagar un pedido cancelado.
    if (!retired) throw providerUnavailable();
    try {
      await this.transition(tenantId, order, 'cancelled');
    } catch (error) {
      // Carrera con el webhook/refresh: si mientras tanto quedó pagado, 409 con código.
      const now = await this.prisma.order.findFirst({
        where: { tenantId, id: order.id },
        select: { paymentStatus: true },
      });
      if (now?.paymentStatus === 'paid') throw alreadyPaid();
      throw error;
    }
  }

  /**
   * Square cobró: `pending_payment → confirmed` + `paid` + `placedAt` (condicional sobre el
   * estado: refresh y webhook simultáneos no se pisan). Si el pedido ya estaba CANCELADO en
   * Ventea (pagó justo después de vencer), no se reabre: queda `cancelled` + `paid`, la marca
   * de "reembolsar en Square", y se registra el error.
   */
  private async markPaid(tenantId: string, order: PendingPayment): Promise<void> {
    const { count } = await this.prisma.order.updateMany({
      where: { tenantId, id: order.id, status: 'pending_payment' },
      data: { status: 'confirmed', paymentStatus: 'paid', placedAt: new Date() },
    });
    if (count > 0) return;
    const marked = await this.prisma.order.updateMany({
      // `refunded`: el local ya lo devolvió (marcado en el panel); un webhook repetido no lo reabre.
      where: {
        tenantId,
        id: order.id,
        status: 'cancelled',
        paymentStatus: { notIn: ['paid', 'refunded'] },
      },
      data: { paymentStatus: 'paid' },
    });
    if (marked.count > 0) {
      this.logger.error(
        `NEEDS REFUND: el pedido ${order.code} (Square ${order.squareOrderId}) se pagó estando cancelado. Reembolsar en Square.`,
      );
    }
  }

  /**
   * Aplica un cambio de estado con sus efectos, todo en una transacción:
   * - `completed`: pagado, `completedAt` y acreditación de puntos (idempotente).
   * - `cancelled`: devolución de los puntos canjeados (idempotente).
   *
   * El `updateMany` condicionado al estado leído evita que dos cambios simultáneos
   * pisen uno al otro: el segundo no encuentra la fila y da 409.
   *
   * No devuelve el pedido: cada llamador lo relee con la forma que necesita
   * (cliente o staff).
   */
  private async transition(tenantId: string, order: OrderState, to: OrderStatus): Promise<void> {
    if (!canTransition(order.status, to)) {
      throw new ConflictException(`No se puede pasar de ${order.status} a ${to}`);
    }

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { tenantId, id: order.id, status: order.status },
        data: {
          status: to,
          ...(to === 'completed' ? { paymentStatus: 'paid', completedAt: new Date() } : {}),
        },
      });
      if (count === 0) {
        throw new ConflictException('El pedido cambió de estado; recarga e intenta de nuevo');
      }

      if (to === 'completed') {
        // Base de puntos = subtotal − descuento: sin el impuesto que agrega Square (TASK-038),
        // igual que antes (los pedidos sin Square tienen taxCents 0).
        const points = await this.rewards.creditOrderEarned(tx, tenantId, {
          ...order,
          totalCents: order.totalCents - order.taxCents,
        });
        if (points > 0) {
          await tx.order.updateMany({
            where: { tenantId, id: order.id },
            data: { pointsEarned: points },
          });
        }
      }
      if (to === 'cancelled') {
        await this.rewards.refundRedemption(tx, tenantId, order);
      }
    });
  }

  private async getOrThrow(
    tenantId: string,
    where: { id: string; customerId?: string },
  ): Promise<Order> {
    const row = await this.prisma.order.findFirst({
      where: { tenantId, ...where },
      include: orderInclude(tenantId),
    });
    if (!row) throw new NotFoundException('Pedido no encontrado');
    return toOrder(row);
  }

  private async getStaffOrderOrThrow(tenantId: string, id: string): Promise<StaffOrder> {
    const row = await this.prisma.order.findFirst({
      where: { tenantId, id },
      include: staffOrderInclude(tenantId),
    });
    if (!row) throw new NotFoundException('Pedido no encontrado');
    return toStaffOrder(row);
  }

  private findByIdempotencyKey(
    db: PrismaDb,
    tenantId: string,
    customerId: string,
    idempotencyKey: string,
  ) {
    return db.order.findFirst({
      where: { tenantId, customerId, idempotencyKey },
      select: { id: true, idempotencyRequestHash: true },
    });
  }

  /** Ítems pedidos con sus grupos y opciones, solo del tenant y de categorías activas. */
  private async loadCatalog(
    db: PrismaDb,
    tenantId: string,
    itemIds: string[],
  ): Promise<Map<string, CatalogItem>> {
    const items = await db.menuItem.findMany({
      // Ni ítems ni categorías borrados desde el panel (soft-delete, TASK-016).
      where: {
        tenantId,
        id: { in: [...new Set(itemIds)] },
        deletedAt: null,
        category: { isActive: true, deletedAt: null },
      },
      include: {
        modifierGroups: {
          where: { group: { tenantId } },
          include: { group: { include: { options: { where: { tenantId } } } } },
        },
      },
    });

    return new Map(
      items.map((item) => [
        item.id,
        {
          id: item.id,
          name: item.name,
          basePriceCents: item.basePriceCents,
          isAvailable: item.isAvailable,
          modifierGroups: item.modifierGroups.map(({ group }) => ({
            id: group.id,
            name: group.name,
            minSelect: group.minSelect,
            maxSelect: group.maxSelect,
            options: group.options.map((option) => ({
              id: option.id,
              name: option.name,
              priceDeltaCents: option.priceDeltaCents,
              isAvailable: option.isAvailable,
            })),
          })),
        },
      ]),
    );
  }

  private async redemptionFor(
    tx: PrismaDb,
    tenantId: string,
    customerId: string,
    requestedPoints: number,
    subtotalCents: number,
  ): Promise<Redemption> {
    if (requestedPoints <= 0) return { pointsUsed: 0, discountCents: 0 };

    // La fila del cliente ya está bloqueada (create): el saldo no cambia hasta el commit.
    const balance = await this.rewards.balance(tx, tenantId, customerId);
    const program = await this.rewards.program(tx, tenantId);
    return computeRedemption({ requestedPoints, balance, subtotalCents, program });
  }

  private async freeCode(
    tx: PrismaDb,
    tenantId: string,
    prefix: string,
    attempt: number,
  ): Promise<string> {
    // En el último reintento se alarga el número: el espacio de 4 dígitos puede estar lleno.
    const digits = attempt >= CREATE_ATTEMPTS ? 6 : 4;
    for (let i = 0; i < CODE_CANDIDATES; i++) {
      const code = generateOrderCode(prefix, digits);
      const taken = await tx.order.findFirst({ where: { tenantId, code }, select: { id: true } });
      if (!taken) return code;
    }
    return generateOrderCode(prefix, 6);
  }
}
