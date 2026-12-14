import { Module } from '@nestjs/common';

import { MediaModule } from '@/modules/media/media.module';
import { SquareStatusModule } from '@/modules/square/square-status';

import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';
import { StaffMenuController } from './staff-menu.controller';
import { StaffMenuService } from './staff-menu.service';

/**
 * Menú público (`/api/menu`) y su edición desde el panel (`/api/staff/menu`, TASK-016).
 * `SquareStatusModule` (config y último error del sync, sin importar SquareModule) dice si el
 * menú viene de Square.
 */
@Module({
  imports: [MediaModule, SquareStatusModule],
  controllers: [MenuController, StaffMenuController],
  providers: [MenuService, StaffMenuService],
})
export class CatalogModule {}
