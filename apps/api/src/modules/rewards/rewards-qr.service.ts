import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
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
import { SquareSettings } from '@/modules/square/square.settings';
import { isUniqueViolation } from '@/prisma/prisma-errors';
import { PRISMA } from '@/prisma/prisma.module';

import {
  localDay,
  parseQrWindowSeconds,
  qrSigningKey,
  qrWindow,
  qrWindowEnd,
  signQrToken,
  verifyQrToken,
} from './rewards-qr';

function qrError(
  kind: typeof BadRequestException | typeof ConflictException | typeof ForbiddenException,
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
  private readonly logger = new Logger(RewardsQrService.name);
  private readonly key: Buffer;
  /** Segundos de cada QR (`REWARDS_QR_WINDOW_SECONDS`, 30 por defecto). */
  readonly windowSeconds: number;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    config: ConfigService,
    private readonly square: SquareSettings,
  ) {
    // JWT_SECRET ya se valida al arrancar (token.service): acá solo se deriva una clave aparte.
    this.key = qrSigningKey(config.get<string>('JWT_SECRET') ?? '');
    const raw = config.get<string>('REWARDS_QR_WINDOW_SECONDS');
    const seconds = parseQrWindowSeconds(raw);
    if (seconds === null) {
      this.logger.warn(
        `REWARDS_QR_WINDOW_SECONDS inválido («${raw}»): se usa el default de ${REWARDS_QR_WINDOW_SECONDS} s`,
      );
    }
    this.windowSeconds = seconds ?? REWARDS_QR_WINDOW_SECONDS;
  }

  private async program(tenantId: string) {
    const program = await this.prisma.rewardProgram.findUnique({
      where: { tenantId },
      select: { isEnabled: true, qrScanPoints: true },
    });
    return { points: program?.isEnabled ? program.qrScanPoints : 0 };
  }

  /**
   * Misma regla que el panel (TASK-052): con Square conectado para la marca los puntos del QR se
   * fijan en Square, también antes de que el sync vea el ítem por primera vez.
   */
  private async squareItemFor(tenantId: string): Promise<string | null> {
    if (!this.square.enabled) return null;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { slug: true },
    });
    return tenant && this.square.enabledFor(tenant.slug) ? this.square.rewardsItemName : null;
  }

  /** QR vigente para la pantalla del mostrador. */
  async current(tenantId: string, now = new Date()): Promise<RewardQr> {
    const { points } = await this.program(tenantId);
    if (points <= 0) {
      return { enabled: false, squareItemName: await this.squareItemFor(tenantId) };
    }
    const window = qrWindow(now, this.windowSeconds);
    const expiresAt = qrWindowEnd(window, this.windowSeconds);
    return {
      enabled: true,
      token: signQrToken(this.key, tenantId, window),
      points,
      expiresAt,
      expiresInMs: Math.max(0, expiresAt.getTime() - now.getTime()),
      windowSeconds: this.windowSeconds,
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
    const check = verifyQrToken(this.key, tenantId, token, now, this.windowSeconds);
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

    const [{ points }, tenant] = await Promise.all([
      this.program(tenantId),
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
        const locked = await tx.$queryRaw<{ id: string; isGuest: boolean }[]>`
          SELECT "id", "isGuest" FROM "customers"
          WHERE "id" = ${customerId} AND "tenantId" = ${tenantId}
          FOR UPDATE`;
        if (locked.length === 0) throw new NotFoundException('Cliente no encontrado');
        // Invitado (TASK-047): sin cuenta donde guardar puntos, como en los pedidos.
        if (locked[0]!.isGuest) {
          throw qrError(
            ForbiddenException,
            'QR_GUEST_NOT_ALLOWED',
            'Crea una cuenta para sumar puntos con el QR.',
          );
        }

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
