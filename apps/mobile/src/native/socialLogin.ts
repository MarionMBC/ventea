import { Capacitor } from '@capacitor/core';
import { SocialLogin } from '@capgo/capacitor-social-login';
import type { SocialProvider, SocialSignInInput, Tenant } from '../api/types';
import type { SocialLoginConfig } from '../brand/brandConfig';
import { BUILD_BRAND } from '../brand/runtime';

/**
 * Sign in with Google / Apple (TASK-050). The native plugin shows the provider's own sheet and
 * hands back an OIDC ID token; the API verifies it and answers like a sign-in. Nothing here is a
 * secret: client IDs ship inside every app.
 */

export type AppPlatform = 'ios' | 'android' | 'web';

export const currentPlatform = (): AppPlatform => {
  const platform = Capacitor.getPlatform();
  return platform === 'ios' || platform === 'android' ? platform : 'web';
};

/**
 * Which buttons to show, in order. A provider needs the brand's native config AND the API saying
 * it is on for the brand (an older API, or `/api/tenant` not answered yet → nothing).
 *
 * - Google: Android and iOS (iOS also needs its own client ID). Not on the web: the public web
 *   menu keeps email sign-in (its CSP does not load Google's script).
 * - Apple: iOS only. App Store guideline 4.8: an iOS app that offers Google must offer Sign in
 *   with Apple too, so on iOS Google only shows when Apple does.
 */
export const socialProviders = ({
  platform,
  config,
  tenant,
}: {
  platform: AppPlatform;
  config: SocialLoginConfig | undefined;
  tenant: Pick<Tenant, 'socialLogin'> | undefined;
}): SocialProvider[] => {
  const on = tenant?.socialLogin;
  if (!config || !on || platform === 'web') return [];
  const apple = platform === 'ios' && on.apple && config.apple?.enabled === true;
  const google =
    on.google &&
    !!config.google &&
    (platform === 'android' || (platform === 'ios' && !!config.google.iosClientId && apple));
  return [...(apple ? (['apple'] as const) : []), ...(google ? (['google'] as const) : [])];
};

/** The person closed the provider's sheet: not an error, nothing to show. */
export class SocialSignInCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'SocialSignInCancelled';
  }
}

/** 32 random bytes as hex: binds the ID token to this attempt (the API checks it). */
export const newNonce = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

let initialized: Promise<void> | null = null;

const initialize = (config: SocialLoginConfig): Promise<void> => {
  initialized ??= SocialLogin.initialize({
    ...(config.google
      ? {
          google: {
            webClientId: config.google.webClientId,
            ...(config.google.iosClientId
              ? {
                  iOSClientId: config.google.iosClientId,
                  iOSServerClientId: config.google.webClientId,
                }
              : {}),
            mode: 'online' as const,
          },
        }
      : {}),
    // On iOS the client ID is not used by the OS; the plugin needs one to set Apple up.
    ...(config.apple ? { apple: { clientId: BUILD_BRAND.bundleId } } : {}),
  }).catch((error: unknown) => {
    initialized = null;
    throw error;
  });
  return initialized;
};

const isCancelled = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === 'USER_CANCELLED';

const text = (value: string | null | undefined): string | undefined => {
  const trimmed = value?.trim().slice(0, 80);
  return trimmed || undefined;
};

/**
 * Opens the provider's sheet and returns what `/api/auth/<provider>` needs. Rejects with
 * {@link SocialSignInCancelled} when the person backs out.
 */
export const obtainIdToken = async (
  provider: SocialProvider,
  config: SocialLoginConfig | undefined = BUILD_BRAND.socialLogin,
): Promise<SocialSignInInput> => {
  if (!config) throw new Error(`${provider} sign-in is not configured for this brand`);
  await initialize(config);
  const nonce = newNonce();
  try {
    if (provider === 'google') {
      const { result } = await SocialLogin.login({ provider: 'google', options: { nonce } });
      if (result.responseType !== 'online' || !result.idToken)
        throw new Error('Google: no ID token');
      return { idToken: result.idToken, nonce };
    }
    const { result } = await SocialLogin.login({
      provider: 'apple',
      options: { scopes: ['email', 'name'], nonce },
    });
    if (!result.idToken) throw new Error('Apple: no ID token');
    const firstName = text(result.profile.givenName);
    const lastName = text(result.profile.familyName);
    return {
      idToken: result.idToken,
      nonce,
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
    };
  } catch (error) {
    if (isCancelled(error)) throw new SocialSignInCancelled();
    throw error;
  }
};
