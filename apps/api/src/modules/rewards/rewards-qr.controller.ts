import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  rewardQrClaimSchema,
  type RewardQr,
  type RewardQrClaimInput,
  type RewardQrClaimResult,
} from '@ventea/shared';

import type { CustomerPrincipal, StaffPrincipal } from '@/common/auth/auth.context';
import {
  CurrentCustomer,
  CurrentStaff,
  CustomerAuth,
  StaffAuth,
} from '@/common/decorators/auth.decorators';
import { ZodValidationPipe } from '@/common/zod-validation.pipe';
import { RateLimit, RateLimitGuard } from '@/modules/platform/rate-limit.guard';

import { RewardsQrService } from './rewards-qr.service';

const MINUTE = 1 / 60;

/** La app escanea el QR del mostrador (TASK-048). */
@ApiTags('rewards')
@CustomerAuth()
@Controller('rewards/qr')
export class RewardsQrController {
  constructor(private readonly qr: RewardsQrService) {}

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  // Cuenta todo intento (también los inválidos): frena a quien prueba tokens.
  @RateLimit({
    bucket: 'rewards-qr-claim',
    envKey: 'REWARDS_QR_RATE_LIMIT_PER_MINUTE',
    defaultPerHour: 10,
    windowHours: MINUTE,
    key: 'principal',
  })
  @UseGuards(RateLimitGuard)
  claim(
    @CurrentCustomer() customer: CustomerPrincipal,
    @Body(new ZodValidationPipe(rewardQrClaimSchema)) input: RewardQrClaimInput,
  ): Promise<RewardQrClaimResult> {
    return this.qr.claim(customer.tenantId, customer.customerId, input.token);
  }
}

/**
 * El QR vigente para la pantalla del mostrador (TASK-048). Cualquier staff del local: el cajero
 * lo deja abierto en la tablet; los puntos los decide el dueño en Puntos.
 */
@ApiTags('staff-rewards')
@StaffAuth()
@Controller('staff/rewards/qr')
export class StaffRewardsQrController {
  constructor(private readonly qr: RewardsQrService) {}

  @Get()
  current(@CurrentStaff() staff: StaffPrincipal): Promise<RewardQr> {
    return this.qr.current(staff.tenantId);
  }
}
