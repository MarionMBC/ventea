import { useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { InlineAlert } from '../../components/feedback/InlineAlert';
import { TextField } from '../../components/forms/TextField';
import { Button } from '../../components/ui/Button';
import { BackHeader } from '../../components/navigation/AppHeader';
import { ScreenShell } from '../screens/ScreenShell';
import { errorText } from '../../api/errorText';
import { EMAIL_PATTERN, MAX_NAME_LENGTH, MAX_PHONE_LENGTH, MIN_PHONE_LENGTH } from './validation';
import { t } from '../../i18n';
import { useAuth } from './authContext';
import '../screens/screens.css';

export interface GuestScreenProps {
  embedded?: boolean;
  onBack?: () => void;
  /** Called once the guest session exists; the page decides where to go. */
  onSignedIn?: () => void;
  onOpenLogin?: () => void;
}

interface GuestForm {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

/** Field rules mirrored from `guestCheckoutSchema` (the register ones, minus the password). */
const validate = (form: GuestForm): Partial<Record<keyof GuestForm, string>> => ({
  firstName: form.firstName.trim() ? undefined : t('auth.firstNameRequired'),
  email: EMAIL_PATTERN.test(form.email.trim()) ? undefined : t('auth.emailInvalid'),
  phone:
    !form.phone.trim() || form.phone.trim().length >= MIN_PHONE_LENGTH
      ? undefined
      : t('auth.phoneInvalid'),
});

/**
 * Guest checkout (TASK-047): name, email and an optional phone, then straight
 * on to pay. Every guest session is a customer of its own on the API, so the
 * email is only for contact. An email that already has an account comes back
 * as a 409, shown in the app's language with a way to sign in.
 */
export const GuestScreen = ({
  embedded = false,
  onBack,
  onSignedIn,
  onOpenLogin,
}: GuestScreenProps) => {
  const { continueAsGuest } = useAuth();
  const [form, setForm] = useState<GuestForm>({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();

  const errors = submitted ? validate(form) : {};
  const update = (field: keyof GuestForm) => (event: ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setFailure(undefined);
    if (Object.values(validate(form)).some(Boolean)) return;
    setSubmitting(true);
    try {
      await continueAsGuest({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim() || undefined,
        email: form.email,
        phone: form.phone.trim() || undefined,
      });
      onSignedIn?.();
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenShell
      header={<BackHeader title={t('auth.guestTitle')} onBack={onBack} flush={embedded} />}
    >
      <form className="vt-screen__inner" onSubmit={submit} noValidate>
        <p className="vt-body vt-text-secondary">{t('auth.guestIntro')}</p>

        {failure && (
          <InlineAlert tone="danger" title={t('auth.guestFailed')}>
            {failure}
          </InlineAlert>
        )}

        <div className="vt-stack-3">
          <TextField
            label={t('auth.firstName')}
            autoComplete="given-name"
            maxLength={MAX_NAME_LENGTH}
            value={form.firstName}
            error={errors.firstName}
            onChange={update('firstName')}
          />
          <TextField
            label={t('auth.lastName')}
            autoComplete="family-name"
            optional
            maxLength={MAX_NAME_LENGTH}
            value={form.lastName}
            onChange={update('lastName')}
          />
          <TextField
            label={t('auth.email')}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            value={form.email}
            error={errors.email}
            onChange={update('email')}
          />
          <TextField
            label={t('auth.phone')}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            optional
            maxLength={MAX_PHONE_LENGTH}
            value={form.phone}
            error={errors.phone}
            onChange={update('phone')}
          />
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          loading={submitting}
          loadingLabel={t('auth.continuingAsGuest')}
        >
          {t('auth.continueAsGuest')}
        </Button>
        <Button variant="ghost" block onClick={onOpenLogin}>
          {t('auth.haveAccount')}
        </Button>
      </form>
    </ScreenShell>
  );
};
