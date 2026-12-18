import {
  localDay,
  qrSigningKey,
  qrWindow,
  qrWindowEnd,
  signQrToken,
  verifyQrToken,
} from '@/modules/rewards/rewards-qr';

const KEY = qrSigningKey('test-secret-for-qr-signing');
const TENANT = 'tenant-a';
const NOW = new Date('2026-12-17T15:30:20.000Z');

describe('QR del mostrador (TASK-048)', () => {
  const current = qrWindow(NOW);
  const tokenAt = (window: number, tenantId = TENANT, key = KEY) =>
    signQrToken(key, tenantId, window);

  it('ventana de 60 s y su vencimiento', () => {
    expect(qrWindowEnd(current).getTime() - NOW.getTime()).toBeGreaterThan(0);
    expect(qrWindowEnd(current).getTime() - NOW.getTime()).toBeLessThanOrEqual(60_000);
    expect(qrWindow(new Date(NOW.getTime() + 60_000))).toBe(current + 1);
  });

  it('acepta el QR actual y el de la ventana anterior', () => {
    expect(verifyQrToken(KEY, TENANT, tokenAt(current), NOW)).toBe('ok');
    expect(verifyQrToken(KEY, TENANT, tokenAt(current - 1), NOW)).toBe('ok');
    expect(verifyQrToken(KEY, TENANT, `  ${tokenAt(current)}\n`, NOW)).toBe('ok');
  });

  it('un QR de hace dos ventanas o más venció', () => {
    expect(verifyQrToken(KEY, TENANT, tokenAt(current - 2), NOW)).toBe('expired');
    expect(verifyQrToken(KEY, TENANT, tokenAt(current - 1000), NOW)).toBe('expired');
  });

  it('rechaza QR de otra marca, otra clave, ventanas futuras y basura', () => {
    expect(verifyQrToken(KEY, TENANT, tokenAt(current, 'tenant-b'), NOW)).toBe('invalid');
    expect(verifyQrToken(KEY, TENANT, tokenAt(current, TENANT, qrSigningKey('x')), NOW)).toBe(
      'invalid',
    );
    expect(verifyQrToken(KEY, TENANT, tokenAt(current + 1), NOW)).toBe('invalid');
    for (const junk of [
      '',
      'hola',
      'https://example.com',
      `VQ2.${current}.abc`,
      `VQ1.-1.abc`,
      `VQ1.${current}.`,
      `VQ1.${current}`,
      `${tokenAt(current)}.extra`,
    ]) {
      expect(verifyQrToken(KEY, TENANT, junk, NOW)).toBe('invalid');
    }
  });

  it('una firma alterada (mismo largo) no pasa', () => {
    const token = tokenAt(current);
    const last = token.at(-1) === 'A' ? 'B' : 'A';
    expect(verifyQrToken(KEY, TENANT, token.slice(0, -1) + last, NOW)).toBe('invalid');
  });

  it('el token es corto: entra en un QR chico', () => {
    expect(tokenAt(current).length).toBeLessThan(48);
    expect(tokenAt(current)).toMatch(/^VQ1\.\d+\.[\w-]+$/);
  });

  describe('localDay', () => {
    it('usa el día calendario de la zona de la marca', () => {
      // 02:00 UTC del 18 = 21:00 del 17 en Chicago (UTC-6) y 23:00 del 17 en Santiago (UTC-3).
      const late = new Date('2026-12-18T02:00:00.000Z');
      expect(localDay(late, 'America/Chicago').toISOString()).toBe('2026-12-17T00:00:00.000Z');
      expect(localDay(late, 'America/Santiago').toISOString()).toBe('2026-12-17T00:00:00.000Z');
      expect(localDay(late, 'UTC').toISOString()).toBe('2026-12-18T00:00:00.000Z');
    });

    it('zona inválida → UTC', () => {
      expect(localDay(NOW, 'No/Existe').toISOString()).toBe('2026-12-17T00:00:00.000Z');
    });
  });
});
