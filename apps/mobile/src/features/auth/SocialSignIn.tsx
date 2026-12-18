import { useState } from 'react';
import { InlineAlert } from '../../components/feedback/InlineAlert';
import { IonIcon } from '@ionic/react';
import { icons } from '../../components/ui/icons';
import { getTenant } from '../../api/endpoints';
import { errorText } from '../../api/errorText';
import type { SocialProvider } from '../../api/types';
import { BUILD_BRAND, IS_BUILD_BRAND } from '../../brand/runtime';
import { t } from '../../i18n';
import { currentPlatform, SocialSignInCancelled, socialProviders } from '../../native/socialLogin';
import { useResource } from '../useResource';
import { useAuth } from './authContext';
import './SocialSignIn.css';

/** Official multicolour Google «G» (Google Sign-In branding guidelines). */
const GoogleG = () => (
  <svg className="vt-social__logo" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

export interface SocialSignInProps {
  /** Called once the session exists; the page decides where to go. */
  onSignedIn?: () => void;
  /** Title of the alert when it fails: the sign-in or the sign-up screen's own wording. */
  failureTitle: string;
}

/**
 * «Sign in with Apple» / «Continue with Google» (TASK-050), on the sign-in and sign-up screens.
 * The same button signs in or creates the account. Renders nothing when the brand or the
 * platform has none: the buttons only appear once `/api/tenant` says the provider is on.
 */
export const SocialSignIn = ({ onSignedIn, failureTitle }: SocialSignInProps) => {
  const { signInWithProvider } = useAuth();
  const config = IS_BUILD_BRAND ? BUILD_BRAND.socialLogin : undefined;
  const tenant = useResource((signal) => getTenant(signal), [], { enabled: !!config });
  const [busy, setBusy] = useState<SocialProvider | null>(null);
  const [failure, setFailure] = useState<string | undefined>();

  const providers = socialProviders({ platform: currentPlatform(), config, tenant: tenant.data });
  if (providers.length === 0) return null;

  const start = async (provider: SocialProvider) => {
    setFailure(undefined);
    setBusy(provider);
    try {
      await signInWithProvider(provider);
      onSignedIn?.();
    } catch (error) {
      if (!(error instanceof SocialSignInCancelled)) setFailure(errorText(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="vt-stack-3">
      {failure && (
        <InlineAlert tone="danger" title={failureTitle}>
          {failure}
        </InlineAlert>
      )}
      {providers.map((provider) => {
        const label = provider === 'apple' ? t('auth.social.apple') : t('auth.social.google');
        const loading = busy === provider;
        return (
          <button
            key={provider}
            type="button"
            className={`vt-social vt-social--${provider}`}
            aria-busy={loading || undefined}
            disabled={busy !== null}
            onClick={() => void start(provider)}
          >
            {loading ? (
              <>
                <span className="vt-spinner" aria-hidden="true" />
                <span>{t('auth.social.connecting')}</span>
              </>
            ) : (
              <>
                {provider === 'apple' ? (
                  <IonIcon className="vt-social__logo" aria-hidden="true" icon={icons.logoApple} />
                ) : (
                  <GoogleG />
                )}
                <span>{label}</span>
              </>
            )}
          </button>
        );
      })}
      <p className="vt-caption vt-text-secondary" style={{ textAlign: 'center' }}>
        {t('auth.social.or')}
      </p>
    </div>
  );
};
