import type { User } from '@easysend/shared';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Notice } from '@/components/common/Notice';
import { Button } from '@/components/ui/button';
import { loginWithPasskey } from '@/lib/api/auth';
import { PasskeyError, passkeysSupported } from '@/lib/webauthn';
import { apiErrorText } from './helpers';

/** The device names its accounts: no email to type, and no code after it. */
export function PasskeyLogin({ onDone }: { onDone: (user: User) => void }) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!passkeysSupported()) return null;

  const signIn = async () => {
    setPending(true);
    setError(null);
    try {
      onDone((await loginWithPasskey()).user);
    } catch (e) {
      setPending(false);
      if (!(e instanceof PasskeyError)) setError(apiErrorText(t, e));
      else if (e.failure === 'address') setError(t('common.passkeys.wrongAddress'));
      else if (e.failure === 'none') setError(t('auth.passkeyNone'));
      else if (e.failure === 'unavailable') setError(t('common.passkeys.noScreenLock'));
      else if (e.failure !== 'cancelled') setError(t('common.passkeys.failed'));
    }
  };

  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={pending}
        aria-busy={pending}
        onClick={() => void signIn()}
      >
        <KeyRound aria-hidden="true" />
        {t(pending ? 'auth.passkeyWaiting' : 'auth.passkeySignIn')}
      </Button>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  );
}
