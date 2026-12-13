import { Module } from '@nestjs/common';

import { MediaModule } from '@/modules/media/media.module';
import { SquareSettings } from '@/modules/square/square.settings';

import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';
import { StaffMenuController } from './staff-menu.controller';
import { StaffMenuService } from './staff-menu.service';

/**
 * Menú público (`/api/menu`) y su edición desde el panel (`/api/staff/menu`, TASK-016).
 * `SquareSettings` (solo config, sin importar SquareModule) dice si el menú viene de Square.
 */
@Module({
  imports: [MediaModule],
  controllers: [MenuController, StaffMenuController],
  providers: [MenuService, StaffMenuService, SquareSettings],
})
export class CatalogModule {}
