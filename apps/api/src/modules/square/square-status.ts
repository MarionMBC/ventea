import { Injectable, Module } from '@nestjs/common';

import { SquareSettings } from './square.settings';

export interface SquareSyncErrorInfo {
  message: string;
  at: Date;
}

/**
 * Resultado del último sync de Square que corrió en ESTA réplica (en memoria: sin migración).
 * El panel lo muestra como aviso (`squareSyncError` en `GET /api/staff/menu`) para que el dueño
 * se entere de un sync frenado (vaciado, Square caído) sin mirar los logs. Se reinicia al
 * reiniciar la API; el próximo sync programado lo vuelve a llenar.
 */
@Injectable()
export class SquareSyncStatus {
  private error: SquareSyncErrorInfo | null = null;

  get lastError(): SquareSyncErrorInfo | null {
    return this.error;
  }

  failed(message: string, at = new Date()): void {
    this.error = { message, at };
  }

  succeeded(): void {
    this.error = null;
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
