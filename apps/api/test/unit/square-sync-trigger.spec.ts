import { jest } from '@jest/globals';

import {
  SquareSyncService,
  type SquareSyncOptions,
  type SquareSyncResult,
} from '@/modules/square/square-sync.service';

const notRan = { ran: false } as SquareSyncResult;
const ran = { ran: true } as SquareSyncResult;

/** El servicio sin base ni Square: solo la cola de `trigger` (sync reemplazado por un mock). */
function serviceWith(sync: (options?: SquareSyncOptions) => Promise<SquareSyncResult>) {
  const service = new SquareSyncService(
    ...([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ] as unknown as ConstructorParameters<typeof SquareSyncService>),
  );
  const mock = jest.fn(sync);
  service.sync = mock;
  service.triggerRetryMs = 1_000;
  service.triggerMaxWaitMs = 3_000;
  return { service, mock };
}

describe('SquareSyncService.trigger (cola con el lock tomado)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('reintenta mientras el lock sigue tomado y descarta al pasar triggerMaxWaitMs', async () => {
    const { service, mock } = serviceWith(() => Promise.resolve(notRan));
    service.trigger('webhook');
    await jest.advanceTimersByTimeAsync(10_000);
    await service.pending;
    // t=0, 1 s, 2 s y 3 s (3 s = tope: se descarta sin esperar más).
    expect(mock).toHaveBeenCalledTimes(4);

    // Tras el descarte la cola quedó libre: un aviso nuevo arranca otra vuelta.
    mock.mockImplementation(() => Promise.resolve(ran));
    service.trigger('webhook');
    await service.pending;
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it('al apagar corta la espera del reintento sin avanzar el reloj y no corre más', async () => {
    const { service, mock } = serviceWith(() => Promise.resolve(notRan));
    service.trigger('webhook');
    await jest.advanceTimersByTimeAsync(0);
    expect(mock).toHaveBeenCalledTimes(1);

    await service.beforeApplicationShutdown();
    expect(mock).toHaveBeenCalledTimes(1);
    service.trigger('webhook');
    await jest.advanceTimersByTimeAsync(10_000);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('avisos durante una corrida se juntan en UNA corrida más (no se pierden)', async () => {
    let release!: () => void;
    const { service, mock } = serviceWith(
      () => new Promise<SquareSyncResult>((resolve) => (release = () => resolve(ran))),
    );
    service.trigger('a');
    await jest.advanceTimersByTimeAsync(0);
    service.trigger('b');
    service.trigger('c');
    release();
    await jest.advanceTimersByTimeAsync(0);
    release();
    await service.pending;
    expect(mock.mock.calls.map(([options]) => options?.reason)).toEqual(['a', 'c']);
  });
});
