import { afterEach, describe, expect, test, vi } from 'vitest';
import { SocialLogin } from '@capgo/capacitor-social-login';
import type { SocialLoginConfig } from '../brand/brandConfig';
import { newNonce, obtainIdToken, SocialSignInCancelled, socialProviders } from './socialLogin';

vi.mock('@capgo/capacitor-social-login', () => ({
  SocialLogin: { initialize: vi.fn(async () => undefined), login: vi.fn() },
}));

const WEB = '123-web.apps.googleusercontent.com';
const IOS = '123-ios.apps.googleusercontent.com';
const full: SocialLoginConfig = {
  google: { webClientId: WEB, iosClientId: IOS },
  apple: { enabled: true },
};
const on = { socialLogin: { google: true, apple: true } };

afterEach(() => vi.clearAllMocks());

describe('socialProviders (TASK-050)', () => {
  test('iOS: Apple and Google; Android: Google only; web: none', () => {
    expect(socialProviders({ platform: 'ios', config: full, tenant: on })).toEqual([
      'apple',
      'google',
    ]);
    expect(socialProviders({ platform: 'android', config: full, tenant: on })).toEqual(['google']);
    expect(socialProviders({ platform: 'web', config: full, tenant: on })).toEqual([]);
  });

  test('guideline 4.8: no Google on iOS without Apple', () => {
    const googleOnly: SocialLoginConfig = { google: { webClientId: WEB, iosClientId: IOS } };
    expect(socialProviders({ platform: 'ios', config: googleOnly, tenant: on })).toEqual([]);
    expect(
      socialProviders({
        platform: 'ios',
        config: full,
        tenant: { socialLogin: { google: true, apple: false } },
      }),
    ).toEqual([]);
    // Android does not care about Apple.
    expect(socialProviders({ platform: 'android', config: googleOnly, tenant: on })).toEqual([
      'google',
    ]);
  });

  test('iOS without its own Google client ID: Apple only', () => {
    const config: SocialLoginConfig = { google: { webClientId: WEB }, apple: { enabled: true } };
    expect(socialProviders({ platform: 'ios', config, tenant: on })).toEqual(['apple']);
  });

  test('nothing until the API says it is on, nor without brand config', () => {
    expect(socialProviders({ platform: 'ios', config: full, tenant: undefined })).toEqual([]);
    expect(socialProviders({ platform: 'ios', config: full, tenant: {} })).toEqual([]);
    expect(
      socialProviders({
        platform: 'android',
        config: full,
        tenant: { socialLogin: { google: false, apple: true } },
      }),
    ).toEqual([]);
    expect(socialProviders({ platform: 'ios', config: undefined, tenant: on })).toEqual([]);
  });
});

describe('obtainIdToken (TASK-050)', () => {
  test('Google: sends a fresh nonce and returns it with the ID token', async () => {
    vi.mocked(SocialLogin.login).mockResolvedValueOnce({
      provider: 'google',
      result: {
        responseType: 'online',
        idToken: 'g.token.sig',
        accessToken: null,
        profile: {
          email: 'a@b.test',
          familyName: null,
          givenName: null,
          id: null,
          name: null,
          imageUrl: null,
        },
      },
    } as never);
    const input = await obtainIdToken('google', full);
    expect(input.idToken).toBe('g.token.sig');
    expect(input.nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(SocialLogin.login).toHaveBeenCalledWith({
      provider: 'google',
      options: { nonce: input.nonce },
    });
    expect(SocialLogin.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        google: expect.objectContaining({ webClientId: WEB, iOSClientId: IOS }),
      }),
    );
  });

  test('Apple: passes the first-time name along, trimmed', async () => {
    vi.mocked(SocialLogin.login).mockResolvedValueOnce({
      provider: 'apple',
      result: {
        idToken: 'a.token.sig',
        accessToken: null,
        profile: { user: 'u', email: null, givenName: ' Leo ', familyName: null },
      },
    } as never);
    const input = await obtainIdToken('apple', full);
    expect(input).toMatchObject({ idToken: 'a.token.sig', firstName: 'Leo' });
    expect(input).not.toHaveProperty('lastName');
  });

  test('closing the sheet is a SocialSignInCancelled, other errors pass through', async () => {
    vi.mocked(SocialLogin.login).mockRejectedValueOnce(
      Object.assign(new Error('closed'), { code: 'USER_CANCELLED' }),
    );
    await expect(obtainIdToken('google', full)).rejects.toBeInstanceOf(SocialSignInCancelled);
    vi.mocked(SocialLogin.login).mockRejectedValueOnce(new Error('boom'));
    await expect(obtainIdToken('google', full)).rejects.toThrow('boom');
  });

  test('without brand config it never opens the plugin', async () => {
    await expect(obtainIdToken('google', undefined)).rejects.toThrow(/not configured/);
    expect(SocialLogin.login).not.toHaveBeenCalled();
  });

  test('nonces are random', () => {
    expect(newNonce()).not.toBe(newNonce());
  });
});
