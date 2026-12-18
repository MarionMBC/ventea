import { Injectable, Module } from '@nestjs/common';
import type { SquareSyncError, SquareSyncErrorCode } from '@ventea/shared';

import { SquareSettings } from './square.settings';

/**
 * Resultado del último sync de Square que corrió en ESTA réplica (en memoria: sin migración).
 * El panel lo muestra como aviso (`squareSyncError` en `GET /api/staff/menu`) para que el dueño
 * se entere de un sync frenado (vaciado, Square caído) sin mirar los logs. Se reinicia al
 * reiniciar la API; el próximo sync programado lo vuelve a llenar.
 */
@Injectable()
export class SquareSyncStatus {
  private error: SquareSyncError | null = null;
  private success: Date | null = null;

  get lastError(): SquareSyncError | null {
    return this.error;
  }

  /** Cuándo terminó el último sync aplicado en esta réplica (TASK-052: aviso de puntos). */
  get lastSuccessAt(): Date | null {
    return this.success;
  }

  failed(
    reason: { code: SquareSyncErrorCode; params: Record<string, string | number> },
    at = new Date(),
  ): void {
    this.error = { ...reason, at };
  }

  succeeded(at = new Date()): void {
    this.error = null;
    this.success = at;
  }
}

/**
 * Config y estado de Square sin dependencias: lo importan el sync (SquareModule) y el menú del
 * panel (CatalogModule) sin que uno importe al otro. Una sola instancia de cada uno.
 */
@Module({
  providers: [SquareSettings, SquareSyncStatus],
  exports: [SquareSettings, SquareSyncStatus],
})
export class SquareStatusModule {}
