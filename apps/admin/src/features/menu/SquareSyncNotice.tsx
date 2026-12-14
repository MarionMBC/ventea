import type { SquareSyncError, SquareSyncErrorCode } from '@ventea/shared';

import { useI18n, type TKey } from '@/i18n';

/** Motivo del último sync de Square que no se aplicó, en palabras del dueño. */
const REASON: Record<SquareSyncErrorCode, TKey> = {
  SYNC_GUARD_EMPTY_MENU: 'squareSync.emptyMenu',
  SYNC_GUARD_TOO_MANY_REMOVALS: 'squareSync.tooManyRemovals',
  SQUARE_MENU_NOT_FOUND: 'squareSync.menuNotFound',
  SQUARE_CURRENCY_MISMATCH: 'squareSync.currencyMismatch',
  SQUARE_LOCATIONS_UNLINKED: 'squareSync.locationsUnlinked',
  SQUARE_LOCATION_NO_COORDINATES: 'squareSync.locationNoCoordinates',
  PLAN_LIMIT: 'squareSync.planLimit',
  SQUARE_UNAVAILABLE: 'squareSync.unavailable',
  SYNC_FAILED: 'squareSync.failed',
};

/** Freno de vaciado: el dueño puede aplicar el cambio igual si es real. */
const FORCEABLE = new Set<SquareSyncErrorCode>([
  'SYNC_GUARD_EMPTY_MENU',
  'SYNC_GUARD_TOO_MANY_REMOVALS',
]);

/**
 * Aviso del último sync de Square que no se aplicó (`squareSyncError` del menú). Si lo frenó el
 * freno de vaciado, el dueño (solo él) puede aplicarlo igual.
 */
export function SquareSyncNotice({
  error,
  canForce,
  forcing,
  onForce,
}: {
  error: SquareSyncError;
  canForce: boolean;
  forcing: boolean;
  onForce: () => void;
}) {
  const { t, dateTime } = useI18n();
  return (
    <div className="banner banner--warn square-sync" role="alert">
      <p>
        {t('squareSync.notApplied', {
          when: dateTime(error.at),
          reason: t(REASON[error.code], error.params),
        })}
      </p>
      {canForce && FORCEABLE.has(error.code) && (
        <button
          type="button"
          className="btn btn--ghost btn--small"
          disabled={forcing}
          onClick={onForce}
        >
          {forcing ? t('squareSync.applying') : t('squareSync.applyAnyway')}
        </button>
      )}
    </div>
  );
}
