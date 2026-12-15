import type { DeliveryLink } from '../../brand/brandConfig';
import { Button } from '../../components/ui/Button';
import { SectionHeader } from '../../components/ui/SectionHeader';
import { t } from '../../i18n';
import { openExternal } from '../../native/external';
import './delivery.css';

export interface DeliveryLinksProps {
  /** The brand's marketplaces (`delivery` of its brand file). Empty → nothing is rendered. */
  links: readonly DeliveryLink[] | undefined;
  /** Injected by tests; the app opens the system browser. */
  onOpen?: (url: string) => void | Promise<void>;
}

/**
 * Delivery through the marketplaces the restaurant works with (DoorDash, Uber Eats…). Only links:
 * the order is placed and paid on the marketplace, so nothing here talks to our API.
 */
export const DeliveryLinks = ({ links, onOpen = openExternal }: DeliveryLinksProps) => {
  if (!links || links.length === 0) return null;
  return (
    <section className="vt-section vt-delivery">
      <SectionHeader title={t('delivery.title')} />
      <p className="vt-body vt-text-secondary">{t('delivery.caption')}</p>
      <div className="vt-delivery__links">
        {links.map((link) => (
          <Button
            key={link.url}
            variant="outline"
            iconStart="bicycle"
            aria-label={t('delivery.open', { name: link.name })}
            onClick={() => {
              void Promise.resolve(onOpen(link.url)).catch(() => undefined);
            }}
          >
            {link.name}
          </Button>
        ))}
      </div>
    </section>
  );
};
