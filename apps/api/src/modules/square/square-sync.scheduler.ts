import {
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import { SquareSyncService } from './square-sync.service';
import { SquareSettings } from './square.settings';

/** Primera corrida un rato después de arrancar: no compite con el arranque ni con migraciones. */
const FIRST_RUN_DELAY_MS = 30_000;
/** Cuánto espera el apagado a que termine la corrida en curso. */
const SHUTDOWN_WAIT_MS = 20_000;

/**
 * Sync de catálogo cada `SQUARE_SYNC_INTERVAL_MIN` (15; 0 = apagado). Todas las réplicas lo
 * programan; el lock de Postgres deja correr a una sola. Sin Square configurado no hace nada.
 * El webhook `catalog.version.updated` y `POST /api/staff/square/sync` disparan corridas extra.
 */
@Injectable()
export class SquareSyncScheduler implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SquareSyncScheduler.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<void>;

  constructor(
    private readonly settings: SquareSettings,
    private readonly sync: SquareSyncService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.enabled || this.settings.syncIntervalMin === 0) return;
    const intervalMs = this.settings.syncIntervalMin * 60_000;
    this.timer = setTimeout(() => {
      void this.tick();
      this.timer = setInterval(() => void this.tick(), intervalMs);
      this.timer.unref();
    }, FIRST_RUN_DELAY_MS);
    this.timer.unref();
    this.logger.log(`Sync de catálogo de Square cada ${this.settings.syncIntervalMin} min`);
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (!this.current) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      this.current,
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, SHUTDOWN_WAIT_MS);
      }),
    ]);
    if (timeout) clearTimeout(timeout);
  }

  private tick(): Promise<void> {
    if (this.current) return this.current;
    this.current = this.sync
      .sync({ reason: 'interval' })
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          `Sync de Square falló: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        this.current = undefined;
      });
    return this.current;
  }
}
