import { useState } from 'react';
import { InlineAlert } from '../../components/feedback/InlineAlert';
import { Button } from '../../components/ui/Button';
import { getTenant } from '../../api/endpoints';
import { errorText } from '../../api/errorText';
import type { SocialProvider } from '../../api/types';
import { BUILD_BRAND, IS_BUILD_BRAND } from '../../brand/runtime';
import { t } from '../../i18n';
import { currentPlatform, SocialSignInCancelled, socialProviders } from '../../native/socialLogin';
import { useResource } from '../useResource';
import { useAuth } from './authContext';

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
      {providers.map((provider) => (
        <Button
          key={provider}
          variant="secondary"
          size="lg"
          block
          iconStart={provider === 'apple' ? 'logoApple' : 'logoGoogle'}
          loading={busy === provider}
          loadingLabel={t('auth.social.connecting')}
          disabled={busy !== null && busy !== provider}
          onClick={() => void start(provider)}
        >
          {provider === 'apple' ? t('auth.social.apple') : t('auth.social.google')}
        </Button>
      ))}
      <p className="vt-caption vt-text-secondary" style={{ textAlign: 'center' }}>
        {t('auth.social.or')}
      </p>
    </div>
  );
};
