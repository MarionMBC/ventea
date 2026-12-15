import { Browser } from '@capacitor/browser';
import { IS_NATIVE } from '../brand/runtime';

/**
 * Opens a third-party page (a marketplace store, for instance) outside the app: the system
 * browser sheet in the native app (SFSafariViewController / Custom Tabs), a new tab on the
 * web. Never inside the app's own WebView, which would keep the guest stuck on that site.
 */
export const openExternal = async (url: string): Promise<void> => {
  if (IS_NATIVE) {
    await Browser.open({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
};
