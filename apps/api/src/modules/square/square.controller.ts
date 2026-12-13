import {
  BadGatewayException,
  ConflictException,
  Controller,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { TenantContext } from '@ventea/shared';

import { StaffAuth } from '@/common/decorators/auth.decorators';
import { CurrentTenant } from '@/common/tenant.context';

import { SquareCatalogError } from './square-catalog';
import { SquareApiError } from './square.client';
import { SquareSettings } from './square.settings';
import { SquareSyncService, type SquareSyncResult } from './square-sync.service';

/** Sync manual del catálogo de Square desde el panel (dueño o encargado). */
@ApiTags('square')
@StaffAuth('owner', 'manager')
@Controller('staff/square')
export class StaffSquareController {
  constructor(
    private readonly settings: SquareSettings,
    private readonly syncService: SquareSyncService,
  ) {}

  /** `?dryRun=true` calcula los cambios sin escribir. */
  @Post('sync')
  @HttpCode(HttpStatus.OK)
  async sync(
    @CurrentTenant() tenant: TenantContext,
    @Query('dryRun') dryRun?: string,
  ): Promise<SquareSyncResult> {
    if (!this.settings.enabledFor(tenant.slug)) {
      throw new NotFoundException('Esta marca no tiene Square conectado');
    }
    try {
      return await this.syncService.sync({ dryRun: dryRun === 'true', reason: 'staff' });
    } catch (error) {
      if (error instanceof SquareCatalogError) throw new ConflictException(error.message);
      if (error instanceof SquareApiError) {
        throw new BadGatewayException('Square no respondió bien; intenta de nuevo en un rato');
      }
      throw error;
    }
  }
}
