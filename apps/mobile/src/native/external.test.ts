import { afterEach, describe, expect, test, vi } from 'vitest';

const browser = vi.hoisted(() => ({ open: vi.fn(async (_options: { url: string }) => undefined) }));
const runtime = vi.hoisted(() => ({ IS_NATIVE: false }));

vi.mock('@capacitor/browser', () => ({ Browser: browser }));
vi.mock('../brand/runtime', () => runtime);

const URL = 'https://order.online/store/50617091';

describe('openExternal', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    browser.open.mockClear();
  });

  test('native app: system browser sheet, never the WebView', async () => {
    runtime.IS_NATIVE = true;
    const { openExternal } = await import('./external');
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    await openExternal(URL);
    expect(browser.open).toHaveBeenCalledWith({ url: URL });
    expect(windowOpen).not.toHaveBeenCalled();
  });

  test('web: new tab without opener or referrer', async () => {
    runtime.IS_NATIVE = false;
    const { openExternal } = await import('./external');
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    await openExternal(URL);
    expect(windowOpen).toHaveBeenCalledWith(URL, '_blank', 'noopener,noreferrer');
    expect(browser.open).not.toHaveBeenCalled();
  });
});
