import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ToastProvider } from './ToastProvider';
import { useToast } from './toastContext';
import type { ToastRequest } from './toastContext';

/** IonToast takes its options as properties, not as attributes or text. */
const toast = () =>
  document.querySelector('ion-toast') as
    (HTMLElement & { message?: string; position?: string }) | null;

const Trigger = ({ request }: { request: ToastRequest }) => {
  const { showToast } = useToast();
  return (
    <button type="button" onClick={() => showToast(request)}>
      show
    </button>
  );
};

const show = (request: ToastRequest) => {
  render(
    <ToastProvider>
      <Trigger request={request} />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'show' }));
};

describe('ToastProvider position', () => {
  test('a toast goes at the bottom unless the request says otherwise', () => {
    show({ message: 'Saved.' });
    expect(toast()?.message).toBe('Saved.');
    expect(toast()?.position).toBe('bottom');
  });

  test('a request can put the toast on top', () => {
    show({ message: 'Added 3 items to your cart.', position: 'top' });
    expect(toast()?.position).toBe('top');
  });
});
