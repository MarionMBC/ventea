import {
  CapacitorBarcodeScanner,
  CapacitorBarcodeScannerTypeHint,
} from '@capacitor/barcode-scanner';

import { IS_NATIVE } from '../brand/runtime';

/** Plugin error codes (`OS-PLUG-BARC-<n>`): the customer closed the camera, or denied it. */
const CANCELLED = 'OS-PLUG-BARC-0006';
const CAMERA_DENIED = 'OS-PLUG-BARC-0007';

export type QrScan =
  | { status: 'scanned'; text: string }
  | { status: 'cancelled' }
  | { status: 'denied' }
  | { status: 'failed' };

/**
 * The counter QR (TASK-048) is scanned with the system camera screen of the plugin: only in the
 * native app. The web build (browser preview) has no button for it.
 */
export const canScanQr = (): boolean => IS_NATIVE;

const codeOf = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;

/** Opens the camera and reads one QR code. Never throws: the result says what happened. */
export const scanQr = async (instructions: string): Promise<QrScan> => {
  try {
    const result = await CapacitorBarcodeScanner.scanBarcode({
      hint: CapacitorBarcodeScannerTypeHint.QR_CODE,
      scanInstructions: instructions,
    });
    const text = result.ScanResult?.trim() ?? '';
    return text ? { status: 'scanned', text } : { status: 'cancelled' };
  } catch (error) {
    const code = codeOf(error);
    if (code === CANCELLED) return { status: 'cancelled' };
    if (code === CAMERA_DENIED) return { status: 'denied' };
    return { status: 'failed' };
  }
};
