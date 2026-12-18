import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  REWARDS_QR_WINDOW_SECONDS,
  type ApiErrorCode,
  type RewardQr,
  type RewardQrClaimResult,
} from '@ventea/shared';

import type { PrismaClientExtended } from '@/prisma/prisma.client';
import { isUniqueViolation } from '@/prisma/prisma-errors';
import { PRISMA } from '@/prisma/prisma.module';

import {
  localDay,
  qrSigningKey,
  qrWindow,
  qrWindowEnd,
  signQrToken,
  verifyQrToken,
} from './rewards-qr';

function qrError(
  kind: typeof BadRequestException | typeof ConflictException,
  code: ApiErrorCode,
  message: string,
) {
  return new kind({ message, code });
}

/**
 * QR del mostrador (TASK-048): el panel lo muestra (`GET /api/staff/rewards/qr`) y la app lo
 * escanea (`POST /api/rewards/qr/claim`) para sumar `qrScanPoints`, una vez por cliente y día.
 */
@Injectable()
export class RewardsQrService {
  private readonly key: Buffer;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    config: ConfigService,
  ) {
    // JWT_SECRET ya se valida al arrancar (token.service): acá solo se deriva una clave aparte.
    this.key = qrSigningKey(config.get<string>('JWT_SECRET') ?? '');
  }

  private async activePoints(tenantId: string): Promise<number> {
    const program = await this.prisma.rewardProgram.findUnique({
      where: { tenantId },
      select: { isEnabled: true, qrScanPoints: true },
    });
    return program?.isEnabled ? program.qrScanPoints : 0;
  }

  /** QR vigente para la pantalla del mostrador. */
  async current(tenantId: string, now = new Date()): Promise<RewardQr> {
    const points = await this.activePoints(tenantId);
    if (points <= 0) return { enabled: false };
    const window = qrWindow(now);
    return {
      enabled: true,
      token: signQrToken(this.key, tenantId, window),
      points,
      expiresAt: qrWindowEnd(window),
      windowSeconds: REWARDS_QR_WINDOW_SECONDS,
    };
  }

  /**
   * Acredita los puntos del QR. El único (marca, cliente, día) de `reward_qr_claims` frena el
   * segundo escaneo del día aunque dos lleguen a la vez: la transacción entera (asiento incluido)
   * se deshace y responde 409.
   */
  async claim(
    tenantId: string,
    customerId: string,
    token: string,
    now = new Date(),
  ): Promise<RewardQrClaimResult> {
    const check = verifyQrToken(this.key, tenantId, token, now);
    if (check === 'invalid') {
      throw qrError(BadRequestException, 'QR_INVALID', 'Este código no es de este restaurante');
    }
    if (check === 'expired') {
      throw qrError(
        BadRequestException,
        'QR_EXPIRED',
        'El código venció: escanea el que está en pantalla',
      );
    }

    const [points, tenant] = await Promise.all([
      this.activePoints(tenantId),
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } }),
    ]);
    if (points <= 0 || !tenant) {
      throw qrError(ConflictException, 'QR_DISABLED', 'Este restaurante no da puntos por QR');
    }
    const day = localDay(now, tenant.timezone);
    const alreadyClaimed = () =>
      qrError(
        ConflictException,
        'QR_ALREADY_CLAIMED_TODAY',
        'Ya sumaste los puntos del QR hoy. Vuelve mañana',
      );

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Mismo bloqueo que pedidos y canjes: serializa contra el borrado de la cuenta.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "customers"
          WHERE "id" = ${customerId} AND "tenantId" = ${tenantId}
          FOR UPDATE`;
        if (locked.length === 0) throw new NotFoundException('Cliente no encontrado');

        const existing = await tx.rewardQrClaim.findFirst({
          where: { tenantId, customerId, day },
          select: { id: true },
        });
        if (existing) throw alreadyClaimed();

        const entry = await tx.rewardLedgerEntry.create({
          data: { tenantId, customerId, points, reason: 'qr_scan' },
          select: { id: true },
        });
        await tx.rewardQrClaim.create({
          data: { tenantId, customerId, day, ledgerEntryId: entry.id },
        });
        const balance = await tx.rewardLedgerEntry.aggregate({
          where: { tenantId, customerId },
          _sum: { points: true },
        });
        return { points, balance: Math.max(0, balance._sum.points ?? 0) };
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw alreadyClaimed();
      throw error;
    }
  }
}
