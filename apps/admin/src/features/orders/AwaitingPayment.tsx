import { useI18n } from '@/i18n';

import { useAwaitingPayment } from './hooks';
import { statusLabel } from './transitions';

/**
 * Pedidos de la app esperando el pago online (TASK-038): visibles para el mostrador pero sin
 * acciones de cocina. Pasan al tablero solos cuando Square confirma el pago; si no se pagan,
 * se cancelan solos al vencer. Nada si no hay ninguno (marcas sin pago online).
 */
export function AwaitingPayment({ currency }: { currency: string | undefined }) {
  const { t, money, clock, customerName } = useI18n();
  const { data: orders } = useAwaitingPayment();
  if (!orders || orders.length === 0) return null;
  return (
    <section className="awaiting" aria-labelledby="awaiting-payment">
      <header className="awaiting__head">
        <h2 id="awaiting-payment">{t('awaiting.title')}</h2>
        <span className="count">{orders.length}</span>
        <p className="awaiting__hint">{t('awaiting.hint')}</p>
      </header>
      <ol className="history__list">
        {orders.map((order) => {
          const items = order.lines.reduce((sum, line) => sum + line.quantity, 0);
          return (
            <li key={order.id} className="history-row history-row--pending_payment">
              <span className="history-row__code">{order.code}</span>
              <span className="history-row__time">
                <time dateTime={order.placedAt.toISOString()}>{clock(order.placedAt)}</time>
              </span>
              <span className="history-row__customer">
                {customerName(order.customer)}
                <span className="history-row__meta">
                  {t(`fulfillment.${order.fulfillmentType}`)} · {t('card.items', { count: items })}
                </span>
              </span>
              <span className="status-chip status-chip--pending_payment">
                {t(statusLabel(order.status))}
              </span>
              <span className="history-row__total">{money(order.totalCents, currency)}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
