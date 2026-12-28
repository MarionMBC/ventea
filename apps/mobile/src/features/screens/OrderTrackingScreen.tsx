import { useEffect, useRef, useState } from 'react';
import { IonAlert, useIonViewDidEnter, useIonViewWillLeave } from '@ionic/react';
import { cancelOrder, getOrder, refreshOrderPayment } from '../../api/endpoints';
import { errorText } from '../../api/errorText';
import { CartItemCard } from '../../components/cards/CartItemCard';
import { InlineAlert } from '../../components/feedback/InlineAlert';
import { OrderProgress } from '../../components/feedback/OrderProgress';
import { OrderStatusBadge } from '../../components/feedback/OrderStatusBadge';
import { orderStatusLabel } from '../../components/feedback/orderStatus';
import { Button } from '../../components/ui/Button';
import { Skeleton, SkeletonText } from '../../components/ui/Skeleton';
import { formatPrice } from '../../components/ui/formatPrice';
import { BackHeader } from '../../components/navigation/AppHeader';
import { StickyActionArea } from '../../components/navigation/StickyActionArea';
import { useToast } from '../../components/feedback/toastContext';
import { formatDate, t } from '../../i18n';
import { payments } from '../../native/payment';
import { useAuth } from '../auth/authContext';
import { canCancelNow, useCancellationPolicy, useClock } from '../orders/cancellation';
import { isTerminalOrder, mapOrder } from '../orders/mapOrder';
import type { ApiOrder } from '../../api/types';
import { paymentOutcome } from '../orders/placeOrder';
import { cancelUnlessPaid } from '../orders/unpaidOrder';
import { useMenu } from '../menu/useMenu';
import { useReorder } from '../orders/useReorder';
import { useResource } from '../useResource';
import { ScreenShell } from './ScreenShell';
import { RetryState, SignInState } from './ScreenStates';
import './screens.css';

export interface OrderTrackingScreenProps {
  orderId?: string;
  embedded?: boolean;
  onBack?: () => void;
  /** Where "Order again" lands once the order is in the cart. */
  onOpenCart?: () => void;
  onSignIn?: () => void;
}

/** How often tracking asks the API for news while the order is still moving. */
export const TRACKING_POLL_MS = 10_000;

/**
 * Order tracking: where the order is, what is in it, what it cost. The order
 * is re-read every 10 s until it is completed or cancelled, so a status the
 * staff changes shows up without touching anything. Every amount on screen is
 * the API's, not a local recalculation.
 *
 * An order waiting for its online payment (TASK-039) shows "Waiting for
 * payment" with "Pay now" (reopens the provider's checkout) and "Cancel
 * order" — always offered for an unpaid order, whatever the brand's
 * cancellation policy. A payment check made elsewhere (the app's order link)
 * reloads it.
 */
export const OrderTrackingScreen = ({
  orderId,
  embedded = false,
  onBack,
  onOpenCart,
  onSignIn,
}: OrderTrackingScreenProps) => {
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | undefined>();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | undefined>();
  const cancellation = useCancellationPolicy();
  const [finished, setFinished] = useState(false);
  /* Ionic keeps this page mounted under other tabs: polling stops while it is
     out of view and catches up as soon as it is shown again. */
  const [inView, setInView] = useState(true);
  const entered = useRef(false);

  const resource = useResource(
    async (signal) => {
      const order = await getOrder(orderId ?? '', signal);
      setFinished(isTerminalOrder(order));
      return order;
    },
    [orderId],
    {
      enabled: isAuthenticated && Boolean(orderId),
      pollMs: finished || !inView ? undefined : TRACKING_POLL_MS,
      refreshOnShow: !finished,
    },
  );

  const { reload } = resource;
  useEffect(
    () =>
      payments.subscribe((checked) => {
        if (checked.id === orderId) reload();
      }),
    [orderId, reload],
  );

  useIonViewWillLeave(() => setInView(false));
  useIonViewDidEnter(() => {
    setInView(true);
    if (entered.current && !finished) resource.reload();
    entered.current = true;
  });

  const { findProduct } = useMenu();
  const { reorder, busy: reordering } = useReorder(onOpenCart);
  const order = resource.data ? mapOrder(resource.data, findProduct) : undefined;
  /* Ticks only while a time limit can still run out, so the button disappears by itself. */
  const clock = useClock(Boolean(order?.cancellable && cancellation?.windowMinutes != null));
  const header = (
    <BackHeader
      title={order ? t('order.reference', { code: order.reference }) : t('order.yourOrder')}
      onBack={onBack}
      flush={embedded}
    />
  );

  if (!isAuthenticated || !orderId) {
    return (
      <ScreenShell header={header}>
        <div className="vt-screen__inner">
          {!isAuthenticated ? (
            <SignInState description={t('order.signIn')} onSignIn={onSignIn} />
          ) : (
            <InlineAlert tone="info" title={t('order.noneSelected')}>
              {t('order.noneSelectedDescription')}
            </InlineAlert>
          )}
        </div>
      </ScreenShell>
    );
  }

  if (!order) {
    return (
      <ScreenShell header={header}>
        <div className="vt-screen__inner">
          {resource.error ? (
            <RetryState
              title={t('order.loadError')}
              message={resource.error}
              onRetry={resource.reload}
            />
          ) : (
            <div
              className="vt-stack-3"
              role="status"
              aria-busy="true"
              aria-label={t('a11y.loadingOrder')}
            >
              <Skeleton width="50%" height="32px" />
              <Skeleton height="48px" radius="md" />
              <SkeletonText lines={4} />
            </div>
          )}
        </div>
      </ScreenShell>
    );
  }

  const discount = order.discount ?? 0;
  const tax = order.tax ?? 0;
  const awaitingPayment = order.status === 'awaitingPayment';
  const canCancel = awaitingPayment || canCancelNow(order, cancellation, clock);
  /* A picked-up order can be placed again in one tap. */
  const canReorder = order.status === 'delivered';

  /** Tells what the payment check found once the order is no longer waiting for payment. */
  const showChecked = (checked: Pick<ApiOrder, 'code' | 'status'>) => {
    const outcome = paymentOutcome(checked);
    showToast({ message: outcome.message, tone: outcome.tone });
  };

  /* "Pay now" only shows with a link (no link = the API retired it, TASK-038). */
  const pay = async (url: string) => {
    setPaying(true);
    setPayError(undefined);
    try {
      /* Paid or cancelled meanwhile is news, not an error: say so and show it. */
      const checked = await payments.pay(order.id, url);
      if (checked) showChecked(checked);
    } catch (error) {
      setPayError(errorText(error));
    } finally {
      setPaying(false);
      resource.reload();
    }
  };

  const cancel = async () => {
    setCancelling(true);
    setCancelError(undefined);
    try {
      if (awaitingPayment) {
        /* Never cancel an order the guest may have just paid (see `cancelUnlessPaid`). */
        const result = await cancelUnlessPaid(
          { id: order.id, code: order.reference },
          { refresh: refreshOrderPayment, cancel: cancelOrder },
        );
        if (result.outcome === 'not_unpaid') {
          showChecked(result.order);
          return;
        }
      } else {
        await cancelOrder(order.id);
      }
      showToast({ message: t('order.cancelledToast', { code: order.reference }), tone: 'info' });
    } catch (error) {
      /* The API said no (time over, already in the kitchen): show the state as it is now. */
      setCancelError(errorText(error));
    } finally {
      setCancelling(false);
      resource.reload();
    }
  };

  return (
    <ScreenShell
      header={header}
      onRefresh={resource.reload}
      footer={
        canCancel ? (
          <StickyActionArea>
            <Button
              variant={awaitingPayment ? 'secondary' : 'danger'}
              size="md"
              block
              loading={cancelling}
              loadingLabel={t('order.cancelling')}
              disabled={paying}
              onClick={() => setConfirmingCancel(true)}
            >
              {t('order.cancel')}
            </Button>
            {/* Sin link (la API ya lo retiró) no hay "Pay now": solo queda cancelar o esperar. */}
            {awaitingPayment && order.paymentUrl && (
              <Button
                variant="primary"
                size="md"
                block
                loading={paying}
                loadingLabel={t('checkout.paying')}
                disabled={cancelling}
                onClick={() => void pay(order.paymentUrl!)}
              >
                {t('order.payNow')}
              </Button>
            )}
          </StickyActionArea>
        ) : canReorder && resource.data ? (
          <StickyActionArea>
            <Button
              variant="primary"
              size="md"
              block
              loading={reordering}
              loadingLabel={t('order.reordering')}
              onClick={() => resource.data && void reorder(resource.data)}
            >
              {t('order.orderAgain')}
            </Button>
          </StickyActionArea>
        ) : undefined
      }
    >
      <IonAlert
        isOpen={confirmingCancel}
        header={t('order.cancelConfirmTitle', { code: order.reference })}
        message={
          order.pointsRedeemed
            ? t('order.cancelConfirmPoints', { count: order.pointsRedeemed })
            : t('order.cancelConfirmMessage')
        }
        buttons={[
          { text: t('order.cancelConfirmNo'), role: 'cancel' },
          { text: t('order.cancelConfirmYes'), role: 'destructive', handler: () => void cancel() },
        ]}
        onDidDismiss={() => setConfirmingCancel(false)}
      />
      <div className="vt-screen__inner">
        <div className="vt-row-between">
          <div className="vt-stack-1">
            <span className="vt-overline vt-text-brand">{t('order.pickupOrder')}</span>
            <span className="vt-price vt-price--lg">{orderStatusLabel(order.status)}</span>
          </div>
          <OrderStatusBadge status={order.status} />
        </div>

        <OrderProgress status={order.status} />

        {/* A failed background refresh keeps the last known state on screen. */}
        {resource.error && (
          <InlineAlert tone="warning" title={t('order.staleStatus')}>
            {resource.error}
          </InlineAlert>
        )}
        {awaitingPayment && !order.paymentUrl && (
          /* Link retired (being cancelled or expiring): the API is settling it with Square. */
          <InlineAlert tone="info" title={t('order.confirmingPaymentTitle')}>
            {t('order.confirmingPaymentDescription')}
          </InlineAlert>
        )}
        {awaitingPayment && order.paymentUrl && (
          <InlineAlert tone="warning" title={t('order.awaitingPaymentTitle')}>
            {order.paymentExpiresAt
              ? t('order.awaitingPaymentUntil', {
                  time: formatDate(order.paymentExpiresAt, { hour: '2-digit', minute: '2-digit' }),
                })
              : t('order.awaitingPaymentDescription')}
          </InlineAlert>
        )}
        {payError && (
          <InlineAlert tone="danger" title={t('order.payFailed')}>
            {payError}
          </InlineAlert>
        )}
        {cancelError && (
          <InlineAlert tone="danger" title={t('order.cancelError')}>
            {cancelError}
          </InlineAlert>
        )}
        {order.status === 'onTheWay' && (
          <InlineAlert tone="success" title={t('order.readyTitle')}>
            {t('order.readyDescription', { code: order.reference })}
          </InlineAlert>
        )}

        <section className="vt-section">
          <h2 className="vt-h3">{t('order.yourOrder')}</h2>
          <div className="vt-stack-3">
            {order.lines.map((line) => (
              <CartItemCard key={line.id} line={line} />
            ))}
          </div>
        </section>

        <div className="vt-totals">
          {(discount > 0 || tax > 0) && (
            <>
              <div className="vt-totals__row">
                <span>{t('totals.subtotal')}</span>
                <span>{formatPrice(order.subtotal ?? order.total)}</span>
              </div>
              {discount > 0 && (
                <div className="vt-totals__row">
                  <span>{t('totals.points', { points: order.pointsRedeemed ?? 0 })}</span>
                  <span className="vt-text-brand">-{formatPrice(discount)}</span>
                </div>
              )}
              {tax > 0 && (
                <div className="vt-totals__row">
                  <span>{t('totals.tax')}</span>
                  <span>{formatPrice(tax)}</span>
                </div>
              )}
              <hr className="vt-divider" />
            </>
          )}
          <div className="vt-totals__row vt-totals__row--total">
            <span>{t('totals.total')}</span>
            <span className="vt-price vt-price--md">{formatPrice(order.total)}</span>
          </div>
          {order.pointsEarned !== undefined && order.pointsEarned > 0 && (
            <span className="vt-caption">
              {t('order.pointsEarned', { points: order.pointsEarned })}
            </span>
          )}
        </div>
      </div>
    </ScreenShell>
  );
};
