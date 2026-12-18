import { jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';

import type { GuestRetention } from '@/modules/auth/guest-retention.service';
import type { SocialNonceGc } from '@/modules/auth/social-nonce-gc.service';
import type { MediaGc } from '@/modules/media/media-gc.service';
import type { LifecycleMailer } from '@/modules/notifications/lifecycle-mailer.service';
import {
  LIFECYCLE_SHUTDOWN_WAIT_MS,
  LifecycleScheduler,
} from '@/modules/notifications/lifecycle.scheduler';

const FIRST_RUN_DELAY_MS = 2 * 60_000;

function schedulerWith(
  runLifecycle: () => Promise<unknown>,
  runGc = jest.fn<MediaGc['run']>(),
  env: Record<string, string> = {},
  runRetention = jest.fn<GuestRetention['run']>(() => Promise.resolve(0)),
  runNonceGc = jest.fn<SocialNonceGc['run']>(() => Promise.resolve(0)),
) {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const mailer = { runLifecycle } as unknown as LifecycleMailer;
  const gc = { run: runGc } as unknown as MediaGc;
  const retention = { run: runRetention } as unknown as GuestRetention;
  const nonceGc = { run: runNonceGc } as unknown as SocialNonceGc;
  return {
    scheduler: new LifecycleScheduler(config, mailer, gc, retention, nonceGc),
    runGc,
    runRetention,
    runNonceGc,
  };
}

describe('LifecycleScheduler', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('el apagado espera la vuelta en curso con tope, no para siempre', async () => {
    // Una vuelta colgada (la base no responde).
    const { scheduler } = schedulerWith(() => new Promise(() => undefined));
    scheduler.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(FIRST_RUN_DELAY_MS);

    let finished = false;
    void scheduler.beforeApplicationShutdown().then(() => (finished = true));
    await jest.advanceTimersByTimeAsync(LIFECYCLE_SHUTDOWN_WAIT_MS - 1);
    expect(finished).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(finished).toBe(true);
    expect(LIFECYCLE_SHUTDOWN_WAIT_MS).toBeLessThanOrEqual(5_000);
  });

  it('corre el GC de medios después de los correos, aunque los correos fallen', async () => {
    const { scheduler, runGc } = schedulerWith(() => Promise.reject(new Error('base caída')));
    runGc.mockResolvedValue({ tenants: 0, skipped: 0, removedFiles: 0, removedBytes: 0 });
    scheduler.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(FIRST_RUN_DELAY_MS);
    expect(runGc).toHaveBeenCalledTimes(1);
    await scheduler.beforeApplicationShutdown();
  });

  it.each<Record<string, string>>([{}, { LIFECYCLE_EMAILS_ENABLED: 'true' }])(
    'por defecto corre los avisos (%o)',
    async (env) => {
      const runLifecycle = jest.fn(() => Promise.resolve({ locked: true, enqueued: 0 }));
      const { scheduler, runGc } = schedulerWith(runLifecycle, undefined, env);
      runGc.mockResolvedValue({ tenants: 0, skipped: 0, removedFiles: 0, removedBytes: 0 });
      scheduler.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(FIRST_RUN_DELAY_MS);
      expect(runLifecycle).toHaveBeenCalledTimes(1);
      await scheduler.beforeApplicationShutdown();
    },
  );

  it('LIFECYCLE_EMAILS_ENABLED=false no encola avisos de suscripción pero corre el GC', async () => {
    const runLifecycle = jest.fn(() => Promise.resolve({ locked: true, enqueued: 1 }));
    const { scheduler, runGc } = schedulerWith(runLifecycle, undefined, {
      LIFECYCLE_EMAILS_ENABLED: 'false',
    });
    runGc.mockResolvedValue({ tenants: 0, skipped: 0, removedFiles: 0, removedBytes: 0 });
    scheduler.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(FIRST_RUN_DELAY_MS);
    expect(runLifecycle).not.toHaveBeenCalled();
    expect(runGc).toHaveBeenCalledTimes(1);
    await scheduler.beforeApplicationShutdown();
  });

  it('corre la retención de invitados (TASK-047) después del GC, aunque el GC falle', async () => {
    const runRetention = jest.fn<GuestRetention['run']>(() => Promise.resolve(2));
    const { scheduler, runGc } = schedulerWith(
      () => Promise.resolve({ locked: true, enqueued: 0 }),
      undefined,
      {},
      runRetention,
    );
    runGc.mockRejectedValue(new Error('disco lleno'));
    scheduler.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(FIRST_RUN_DELAY_MS);
    expect(runGc).toHaveBeenCalledTimes(1);
    expect(runRetention).toHaveBeenCalledTimes(1);
    await scheduler.beforeApplicationShutdown();
  });

  it('limpia los nonces sociales vencidos (TASK-050) al final, aunque la retención falle', async () => {
    const runNonceGc = jest.fn<SocialNonceGc['run']>(() => Promise.resolve(3));
    const { scheduler, runRetention } = schedulerWith(
      () => Promise.resolve({ locked: true, enqueued: 0 }),
      undefined,
      {},
      jest.fn<GuestRetention['run']>(() => Promise.reject(new Error('base caída'))),
      runNonceGc,
    );
    scheduler.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(FIRST_RUN_DELAY_MS);
    expect(runRetention).toHaveBeenCalledTimes(1);
    expect(runNonceGc).toHaveBeenCalledTimes(1);
    await scheduler.beforeApplicationShutdown();
  });

  it('MAIL_SCHEDULER_ENABLED=false (tests) tampoco corre la retención ni la limpieza de nonces', async () => {
    const { scheduler, runRetention, runNonceGc } = schedulerWith(
      () => Promise.resolve({ locked: true, enqueued: 0 }),
      undefined,
      { MAIL_SCHEDULER_ENABLED: 'false' },
    );
    scheduler.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(FIRST_RUN_DELAY_MS * 2);
    expect(runRetention).not.toHaveBeenCalled();
    expect(runNonceGc).not.toHaveBeenCalled();
    await scheduler.beforeApplicationShutdown();
  });
});
