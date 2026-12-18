import { Module } from '@nestjs/common';

import { RateLimitGuard, RateLimitStore } from '@/modules/platform/rate-limit.guard';

import { RewardsQrController, StaffRewardsQrController } from './rewards-qr.controller';
import { RewardsQrService } from './rewards-qr.service';
import { RewardsController } from './rewards.controller';
import { RewardsService } from './rewards.service';
import { StaffRewardsController } from './staff-rewards.controller';
import { StaffRewardsService } from './staff-rewards.service';

@Module({
  controllers: [
    RewardsController,
    StaffRewardsController,
    RewardsQrController,
    StaffRewardsQrController,
  ],
  providers: [
    RewardsService,
    StaffRewardsService,
    RewardsQrService,
    RateLimitStore,
    RateLimitGuard,
  ],
  exports: [RewardsService, StaffRewardsService],
})
export class RewardsModule {}
