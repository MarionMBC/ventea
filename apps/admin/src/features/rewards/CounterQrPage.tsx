import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { useSession } from '@/app/services';
import { describeError, useI18n } from '@/i18n';
import { IconAlert, IconRefresh } from '@/ui/icons';

import { isCounterQrStale, useCounterQr } from './api';

/** Módulos oscuros del QR como un solo `path` (sin HTML inyectado). */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  let d = '';
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { size, d };
}

const QUIET_ZONE = 4;

function QrImage({ text, label }: { text: string; label: string }) {
  const { size, d } = useMemo(() => qrPath(text), [text]);
  const box = size + QUIET_ZONE * 2;
  return (
    <svg
      className="rw-qr__code"
      role="img"
      aria-label={label}
      viewBox={`${-QUIET_ZONE} ${-QUIET_ZONE} ${box} ${box}`}
      shapeRendering="crispEdges"
      data-token={text}
    >
      <rect x={-QUIET_ZONE} y={-QUIET_ZONE} width={box} height={box} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/**
 * QR del mostrador (`/admin/rewards/qr`, TASK-048, cualquier staff): se deja abierto en la
 * tablet junto a la caja de Square; el cliente lo escanea con la app y suma los puntos que el
 * dueño definió en Puntos (o en el ítem de Square, si los puntos los manda Square). Cambia solo
 * cada `windowSeconds` (30 s por defecto).
 */
export function CounterQrPage() {
  const i18n = useI18n();
  const { t } = i18n;
  const session = useSession();
  const isOwner = session?.staff.role === 'owner';
  const qr = useCounterQr();
  const stageRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    document.title = t('rewards.qr.pageTitle');
  }, [t]);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageRef.current?.requestFullscreen?.();
  };

  if (qr.error && !qr.data) {
    return (
      <div className="state state--error" role="alert">
        <span className="state__icon">
          <IconAlert size={28} />
        </span>
        <h1>{t('rewards.qr.error')}</h1>
        <p>{describeError(qr.error, i18n)}</p>
        <button type="button" className="btn btn--primary" onClick={() => void qr.refetch()}>
          <IconRefresh size={18} />
          {t('board.retry')}
        </button>
      </div>
    );
  }
  if (!qr.data) {
    return (
      <div className="state" role="status">
        {t('rewards.qr.loading')}
      </div>
    );
  }

  const stale = isCounterQrStale(qr.data, qr.dataUpdatedAt, now, qr.isError);

  return (
    <section className="page rw-qr" aria-labelledby="counter-qr-title">
      <header className="page-head">
        <div className="page-head__text">
          <h1 id="counter-qr-title" className="page-head__title">
            {t('rewards.qr.title')}
          </h1>
          <p className="page-head__sub">{t('rewards.qr.subtitle')}</p>
        </div>
        {qr.data.enabled && (
          <button type="button" className="btn btn--ghost" onClick={toggleFullscreen}>
            {fullscreen ? t('rewards.qr.exitFullscreen') : t('rewards.qr.fullscreen')}
          </button>
        )}
      </header>

      {qr.data.enabled ? (
        <div className="card rw-qr__stage" ref={stageRef}>
          <p className="rw-qr__earn">{t('rewards.qr.earn', { count: qr.data.points })}</p>
          {stale ? (
            <p className="banner banner--danger" role="alert">
              {t('rewards.qr.stale')}
            </p>
          ) : (
            <QrImage text={qr.data.token} label={t('rewards.qr.alt')} />
          )}
          <p className="muted">{t('rewards.qr.rule', { seconds: qr.data.windowSeconds })}</p>
        </div>
      ) : (
        <div className="state" role="status">
          <h2>{t('rewards.qr.off')}</h2>
          <p>
            {qr.data.squareItemName
              ? t(isOwner ? 'rewards.qr.offSquareOwner' : 'rewards.qr.offSquareStaff', {
                  item: qr.data.squareItemName,
                })
              : t(isOwner ? 'rewards.qr.offOwner' : 'rewards.qr.offStaff')}
          </p>
          {isOwner && (
            <Link className="btn btn--primary" to="/rewards">
              {t('rewards.qr.goRewards')}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
