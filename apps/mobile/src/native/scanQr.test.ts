import { afterEach, describe, expect, test, vi } from 'vitest';

const scanner = vi.hoisted(() => ({
  scanBarcode: vi.fn<(options: object) => Promise<{ ScanResult: string; format: number }>>(),
}));
const runtime = vi.hoisted(() => ({ IS_NATIVE: true }));

vi.mock('@capacitor/barcode-scanner', () => ({
  CapacitorBarcodeScanner: scanner,
  CapacitorBarcodeScannerTypeHint: { QR_CODE: 0, ALL: 17 },
}));
vi.mock('../brand/runtime', () => runtime);

const pluginError = (code: string) => Object.assign(new Error('x'), { code });

describe('scanQr (TASK-048)', () => {
  afterEach(() => {
    vi.resetModules();
    scanner.scanBarcode.mockReset();
  });

  test('reads one QR code with the instructions, trimmed', async () => {
    scanner.scanBarcode.mockResolvedValue({ ScanResult: '  VQ1.1.abc \n', format: 0 });
    const { scanQr } = await import('./scanQr');
    expect(await scanQr('Point the camera')).toEqual({ status: 'scanned', text: 'VQ1.1.abc' });
    expect(scanner.scanBarcode).toHaveBeenCalledWith({
      hint: 0,
      scanInstructions: 'Point the camera',
    });
  });

  test.each([
    ['OS-PLUG-BARC-0006', 'cancelled'],
    ['OS-PLUG-BARC-0007', 'denied'],
    ['OS-PLUG-BARC-0004', 'failed'],
  ])('plugin error %s → %s', async (code, status) => {
    scanner.scanBarcode.mockRejectedValue(pluginError(code));
    const { scanQr } = await import('./scanQr');
    expect(await scanQr('x')).toEqual({ status });
  });

  test('an empty read counts as cancelled; a non-plugin error as failed', async () => {
    const { scanQr } = await import('./scanQr');
    scanner.scanBarcode.mockResolvedValueOnce({ ScanResult: '   ', format: 0 });
    expect(await scanQr('x')).toEqual({ status: 'cancelled' });
    scanner.scanBarcode.mockRejectedValueOnce('boom');
    expect(await scanQr('x')).toEqual({ status: 'failed' });
  });

  test('only the native app can scan', async () => {
    runtime.IS_NATIVE = false;
    expect((await import('./scanQr')).canScanQr()).toBe(false);
    vi.resetModules();
    runtime.IS_NATIVE = true;
    expect((await import('./scanQr')).canScanQr()).toBe(true);
  });
});
