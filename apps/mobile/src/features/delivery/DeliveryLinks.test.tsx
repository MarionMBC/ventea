import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DeliveryLinks } from './DeliveryLinks';

const LINKS = [
  { name: 'DoorDash', url: 'https://order.online/store/50617091' },
  {
    name: 'Uber Eats',
    url: 'https://www.ubereats.com/store/carolina-hot-chicken/iG4Hq4p2VT2LtG3BeeqSOg',
  },
];

describe('DeliveryLinks', () => {
  test('one button per marketplace, each opening its store page', () => {
    const onOpen = vi.fn();
    render(<DeliveryLinks links={LINKS} onOpen={onOpen} />);
    expect(screen.getByRole('heading', { name: 'Delivery' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^DoorDash/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Uber Eats/ }));
    expect(onOpen.mock.calls).toEqual(LINKS.map((link) => [link.url]));
  });

  test('the accessible name says the link leaves the app', () => {
    render(<DeliveryLinks links={LINKS} onOpen={vi.fn()} />);
    expect(
      screen.getByRole('button', { name: 'DoorDash (opens in your browser)' }),
    ).toBeInTheDocument();
  });

  test('a brand without marketplaces renders nothing', () => {
    const { container } = render(<DeliveryLinks links={undefined} />);
    expect(container).toBeEmptyDOMElement();
    render(<DeliveryLinks links={[]} />);
    expect(screen.queryByRole('heading', { name: 'Delivery' })).not.toBeInTheDocument();
  });

  test('a browser that fails to open does not throw', async () => {
    const onOpen = vi.fn().mockRejectedValue(new Error('no browser'));
    render(<DeliveryLinks links={LINKS} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: /^DoorDash/ }));
    await Promise.resolve();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
