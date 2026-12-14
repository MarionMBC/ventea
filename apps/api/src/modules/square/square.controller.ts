import {
  BadGatewayException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { TenantContext } from '@ventea/shared';
import { z } from 'zod';

import type { StaffPrincipal } from '@/common/auth/auth.context';
import { CurrentStaff, StaffAuth } from '@/common/decorators/auth.decorators';
import { CurrentTenant } from '@/common/tenant.context';
import { ZodValidationPipe } from '@/common/zod-validation.pipe';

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

  /** `?dryRun=true` calcula los cambios sin escribir. Body `{ force: true }` (solo dueño). */
  @Post('sync')
  @HttpCode(HttpStatus.OK)
  async sync(
    @CurrentTenant() tenant: TenantContext,
    @CurrentStaff() staff: StaffPrincipal,
    // Body opcional: `force: true` salta el freno de vaciado (0 ítems o bajas > 50 %); solo
    // el dueño, cuando el cambio en Square es real.
    @Body(
      new ZodValidationPipe(
        z
          .strictObject({ force: z.boolean().default(false) })
          .optional()
          .transform((body) => body ?? { force: false }),
      ),
    )
    body: { force: boolean },
    @Query('dryRun') dryRun?: string,
  ): Promise<SquareSyncResult> {
    if (!this.settings.enabledFor(tenant.slug)) {
      throw new NotFoundException('Esta marca no tiene Square conectado');
    }
    if (body.force && staff.role !== 'owner') {
      throw new ForbiddenException('Solo el dueño puede forzar el sync de Square');
    }
    try {
      return await this.syncService.sync({
        dryRun: dryRun === 'true',
        force: body.force,
        reason: body.force ? 'staff-force' : 'staff',
      });
    } catch (error) {
      if (error instanceof SquareCatalogError) throw new ConflictException(error.message);
      if (error instanceof SquareApiError) {
        throw new BadGatewayException('Square no respondió bien; intenta de nuevo en un rato');
      }
      throw error;
    }
  }
}
