import type { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { jest } from '@jest/globals';

import {
  DEFAULT_GUEST_RETENTION_DAYS,
  GuestRetention,
} from '@/modules/auth/guest-retention.service';

function retentionWith(raw: string | undefined) {
  const config = { get: () => raw } as unknown as ConfigService;
  return new GuestRetention({} as never, config);
}

describe('GuestRetention.retentionDays', () => {
  let warn: jest.SpiedFunction<Logger['warn']>;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it.each([
    [undefined, DEFAULT_GUEST_RETENTION_DAYS],
    ['', DEFAULT_GUEST_RETENTION_DAYS],
    ['45', 45],
    [' 7 ', 7],
  ])('%j → %j sin avisos', (raw, expected) => {
    expect(retentionWith(raw).retentionDays()).toBe(expected);
    expect(warn).not.toHaveBeenCalled();
  });

  it('«0» apaga la retención', () => {
    expect(retentionWith('0').retentionDays()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['0.5', '-3', '30d', 'abc', '1e2'])(
    '%j es inválido: usa el default y avisa, no apaga',
    (raw) => {
      expect(retentionWith(raw).retentionDays()).toBe(DEFAULT_GUEST_RETENTION_DAYS);
      expect(warn).toHaveBeenCalledTimes(1);
    },
  );
});
