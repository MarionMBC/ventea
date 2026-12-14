import { jest } from '@jest/globals';

import type { NormalizedMenu } from '@/modules/square/square-catalog';
import {
  logSafe,
  SquareSyncService,
  type SquareSyncResult,
} from '@/modules/square/square-sync.service';

/** TASK-041 CA5: nombre y error de Square no inyectan líneas en el log. */
describe('SquareSyncService: log de imagen no importada', () => {
  it('escapa \\r\\n del nombre del ítem y del error', async () => {
    const prisma = { menuItem: { findMany: async () => [] } };
    const square = {
      fetchImage: async () => {
        throw new Error('caída\r\n[Nest] FAKE log');
      },
    };
    const service = new SquareSyncService(
      ...([
        prisma,
        square,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ] as unknown as ConstructorParameters<typeof SquareSyncService>),
    );
    const internals = service as unknown as {
      logger: { warn: (message: string) => void };
      importImages: (
        tenantId: string,
        menu: NormalizedMenu,
        dryRun: boolean,
        result: SquareSyncResult,
        panelPhotos: Set<string>,
      ) => Promise<unknown>;
    };
    const warn = jest.spyOn(internals.logger, 'warn').mockImplementation(() => undefined);
    const result = {
      images: { imported: 0, failed: 0, pending: 0 },
    } as unknown as SquareSyncResult;
    const menu = {
      items: [{ squareItemId: 'I1', name: 'Wings\r\n[Nest] FAKE', imageUrl: 'https://x/y.png' }],
    } as unknown as NormalizedMenu;
    await internals.importImages('t1', menu, false, result, new Set());
    expect(result.images.failed).toBe(1);
    const message = warn.mock.calls[0]![0] as string;
    expect(message).not.toMatch(/[\r\n]/);
    expect(message).toContain('"Wings\\r\\n[Nest] FAKE"');
  });
});

describe('logSafe', () => {
  it('entre comillas, sin saltos de línea ASCII ni Unicode', () => {
    expect(logSafe('Wings')).toBe('"Wings"');
    expect(logSafe(new Error('a\r\nb'))).toBe('"a\\r\\nb"');
    const out = logSafe('a\u2028b\u2029c\u0085d\u001be\u009bf\u007fg');
    expect(out).not.toMatch(/[\r\n\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
    expect(out).toBe('"a\\u2028b\\u2029c\\u0085d\\u001be\\u009bf\\u007fg"');
  });
});
