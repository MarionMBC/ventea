import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { Category } from '../../types/product';
import { CategoryCard } from './CategoryCard';

const base: Category = {
  id: 'c1',
  name: 'Sliders & Signature',
  icon: 'fastFood',
  accent: 'brand',
  itemCount: 3,
};
const withImage: Category = { ...base, imageUrl: '/assets/sliders-signature.webp' };

describe('CategoryCard', () => {
  test('with a brand tile: the image replaces icon and visible name, the name stays accessible', () => {
    const onSelect = vi.fn();
    const { container } = render(<CategoryCard category={withImage} onSelect={onSelect} />);
    const button = screen.getByRole('button', { name: /Sliders & Signature/ });
    const image = container.querySelector('img');
    expect(image).not.toBeNull();
    expect(image).toHaveAttribute('src', '/assets/sliders-signature.webp');
    expect(image).toHaveAttribute('alt', '');
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).toHaveAttribute('decoding', 'async');
    expect(image).toHaveAttribute('width', '320');
    expect(image).toHaveAttribute('height', '320');
    expect(container.querySelector('ion-icon')).toBeNull();
    expect(container.querySelector('.vt-category__name')).toBeNull();
    expect(screen.getByText('Sliders & Signature')).toHaveClass('vt-visually-hidden');
    expect(button).toHaveClass('vt-category--image');
    expect(container.querySelector('.vt-category__count')).not.toBeNull();
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledWith(withImage);
  });

  test('rail tile: square image, no count', () => {
    const { container } = render(<CategoryCard category={withImage} variant="rail" />);
    expect(screen.getByRole('button', { name: 'Sliders & Signature' })).toHaveClass(
      'vt-category--rail',
      'vt-category--image',
    );
    expect(container.querySelector('img')).not.toBeNull();
    expect(container.querySelector('.vt-category__count')).toBeNull();
  });

  test('without a tile: the icon card as before', () => {
    const { container } = render(<CategoryCard category={base} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('ion-icon')).not.toBeNull();
    expect(screen.getByText('Sliders & Signature')).toHaveClass('vt-category__name');
    expect(screen.getByRole('button')).not.toHaveClass('vt-category--image');
    expect(container.querySelector('.vt-category__count')).not.toBeNull();
  });
});
