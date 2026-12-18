import { useState } from 'react';
import { ApiError } from '../../api/client';
import { claimRewardQr } from '../../api/endpoints';
import { InlineAlert } from '../../components/feedback/InlineAlert';
import { Button } from '../../components/ui/Button';
import { t } from '../../i18n';
import type { MessageKey } from '../../i18n';
import { scanQr } from '../../native/scanQr';

type Outcome = { tone: 'success' | 'warning' | 'danger'; text: string } | null;

/** API error code → what the customer reads. Anything else is a generic retry message. */
const CLAIM_ERRORS: Record<string, { tone: 'warning' | 'danger'; key: MessageKey }> = {
  QR_ALREADY_CLAIMED_TODAY: { tone: 'warning', key: 'points.qr.already' },
  QR_EXPIRED: { tone: 'warning', key: 'points.qr.expired' },
  QR_INVALID: { tone: 'danger', key: 'points.qr.invalid' },
  QR_DISABLED: { tone: 'warning', key: 'points.qr.disabled' },
  QR_GUEST_NOT_ALLOWED: { tone: 'warning', key: 'error.api.qrGuestNotAllowed' },
};

const claimError = (error: unknown): Exclude<Outcome, null> => {
  if (error instanceof ApiError) {
    const known = error.code ? CLAIM_ERRORS[error.code] : undefined;
    if (known) return { tone: known.tone, text: t(known.key) };
    if (error.status === 429) return { tone: 'warning', text: t('points.qr.tooMany') };
  }
  return { tone: 'danger', text: t('points.qr.failed') };
};

export interface QrPointsScanProps {
  /** Points the brand gives for the counter QR (> 0). */
  points: number;
  /** Called after points were added, to refresh the balance and the activity list. */
  onClaimed: () => void;
}

/**
 * "Scan the counter QR" (TASK-048): opens the camera, sends what it read to the API and says
 * how it went. The API decides everything (valid code, once a day); the app only reports it.
 */
export const QrPointsScan = ({ points, onClaimed }: QrPointsScanProps) => {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  const start = async () => {
    if (busy) return;
    setOutcome(null);
    const scan = await scanQr(t('points.qr.instructions'));
    if (scan.status === 'cancelled') return;
    if (scan.status === 'denied') {
      setOutcome({ tone: 'warning', text: t('points.qr.denied') });
      return;
    }
    if (scan.status === 'failed') {
      setOutcome({ tone: 'danger', text: t('points.qr.failed') });
      return;
    }
    setBusy(true);
    try {
      const result = await claimRewardQr(scan.text);
      setOutcome({
        tone: 'success',
        text: t('points.qr.success', { points: result.points, balance: result.balance }),
      });
      onClaimed();
    } catch (error) {
      setOutcome(claimError(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="vt-section vt-stack-2" aria-label={t('points.qr.scan')}>
      <Button
        variant="secondary"
        block
        iconStart="qrCodeOutline"
        loading={busy}
        loadingLabel={t('points.qr.claiming')}
        onClick={() => void start()}
      >
        {t('points.qr.scan')}
      </Button>
      <span className="vt-caption">{t('points.qr.hint', { points })}</span>
      {outcome && <InlineAlert tone={outcome.tone} title={outcome.text} />}
    </section>
  );
};
