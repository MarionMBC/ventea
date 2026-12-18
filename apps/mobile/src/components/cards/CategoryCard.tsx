import { IonIcon } from '@ionic/react';
import type { Category } from '../../types/product';
import { resolveIcon } from '../ui/icons';
import { t } from '../../i18n';
import './cards.css';

export interface CategoryCardProps {
  category: Category;
  onSelect?: (category: Category) => void;
  selected?: boolean;
  /** `grid` fills a two-column grid; `rail` is the narrow home scroller card. */
  variant?: 'grid' | 'rail';
  /** Hide the item count when the number would be noise. */
  showCount?: boolean;
}

/** Pixel size of the brand tiles (`brands/assets/<slug>/categories`); CSS scales them square. */
const TILE_SIZE = 320;

/** Entry point to a menu section. Icon-led, because category photography at
 *  this size competes with the product cards right below it. A brand that ships
 *  its own tiles (`categoryImages`, name already drawn in) gets the tile instead:
 *  the name stays as hidden text, so the button keeps its accessible name. */
export const CategoryCard = ({
  category,
  onSelect,
  selected = false,
  variant = 'grid',
  showCount = true,
}: CategoryCardProps) => {
  const count = showCount && variant === 'grid' && (
    <span className="vt-category__count">
      {t(category.itemCount === 1 ? 'category.countOne' : 'category.countOther', {
        count: category.itemCount,
      })}
    </span>
  );
  return (
    <button
      type="button"
      aria-pressed={onSelect ? selected : undefined}
      onClick={onSelect ? () => onSelect(category) : undefined}
      className={[
        'vt-card',
        'vt-category',
        'vt-pressable',
        variant === 'rail' ? 'vt-category--rail' : '',
        category.imageUrl ? 'vt-category--image' : '',
        selected ? 'vt-card--selected vt-category--selected' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {category.imageUrl ? (
        <>
          <img
            className="vt-category__image"
            src={category.imageUrl}
            alt=""
            width={TILE_SIZE}
            height={TILE_SIZE}
            loading="lazy"
            decoding="async"
          />
          <span className="vt-visually-hidden">{category.name}</span>
          {count}
        </>
      ) : (
        <>
          <span className={`vt-category__icon vt-category__icon--${category.accent}`}>
            <IonIcon aria-hidden="true" icon={resolveIcon(category.icon)} />
          </span>
          <span className="vt-stack-1">
            <span className="vt-category__name">{category.name}</span>
            {count}
          </span>
        </>
      )}
    </button>
  );
};
