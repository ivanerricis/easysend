import { PASSWORD_MAX_LENGTH, TOTP_CODE_REGEX } from '@easysend/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useSession } from '@/app/providers/SessionProvider';
import { queryKeys } from '@/app/query';
import { FormErrorSummary } from '@/components/common/FormErrorSummary';
import { FormField } from '@/components/common/FormField';
import { OtpInput } from '@/components/common/OtpInput';
import { PasswordInput } from '@/components/common/PasswordInput';
import { RecoveryCodes } from '@/components/common/RecoveryCodes';
import { Button } from '@/components/ui/button';
import { disable2fa, enable2fa, regenerateRecoveryCodes, start2faSetup } from '@/lib/api/me';
import { errorMessage, hasErrorCode } from '@/lib/errors';
import { notifySuccess } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { TwoFactorEnrollment } from '../auth/TwoFactorEnrollment';
import { lockMessage } from './lock-message';
import { Section } from './Section';

const reauthFormSchema = z.object({
  password: z.string().min(1, 'profile.twoFactor.errors.passwordRequired').max(PASSWORD_MAX_LENGTH),
  code: z.string().regex(TOTP_CODE_REGEX, {
    message: 'profile.twoFactor.errors.codeRequired',
  }),
});
type ReauthForm = z.infer<typeof reauthFormSchema>;
/** Enabling 2FA: there is no code to ask for yet. */
const passwordOnlySchema = reauthFormSchema.extend({ code: z.string() });

type ReauthAction = 'enable' | 'regenerate' | 'disable';

type Mode =
  | { kind: 'idle' }
  | { kind: 'enable' }
  | { kind: 'setup'; secret: string; uri: string }
  | { kind: 'codes'; codes: readonly string[]; note: string }
  | { kind: 'regenerate' }
  | { kind: 'disable' };

/** Password (and current TOTP code, once 2FA is on) before a change to 2FA. */
function ReauthPanel({
  action,
  onDone,
  onCancel,
}: {
  action: ReauthAction;
  onDone: (next: Mode) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    setError,
    setFocus,
    formState: { errors, submitCount, isSubmitting },
  } = useForm<ReauthForm>({
    resolver: zodResolver(action === 'enable' ? passwordOnlySchema : reauthFormSchema),
    defaultValues: { password: '', code: '' },
  });
  const prefix = `reauth-${action}`;

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      if (action === 'enable') {
        const result = await start2faSetup({ password: values.password });
        onDone({ kind: 'setup', secret: result.secret, uri: result.otpauthUri });
      } else if (action === 'regenerate') {
        const result = await regenerateRecoveryCodes(values);
        onDone({
          kind: 'codes',
          codes: result.recoveryCodes,
          note: t('profile.twoFactor.codesRegeneratedNote'),
        });
      } else {
        await disable2fa(values);
        onDone({ kind: 'idle' });
      }
    } catch (error) {
      if (hasErrorCode(error, 'PASSWORD_INCORRECT')) {
        setError('password', { message: errorMessage(t, error) });
        setFocus('password');
      } else if (hasErrorCode(error, 'INVALID_TOTP_CODE')) {
        setError('code', { message: errorMessage(t, error) });
      } else if (hasErrorCode(error, 'RATE_LIMITED', 'ACCOUNT_LOCKED')) {
        setFormError(lockMessage(t, i18n.language, error));
      } else {
        setFormError(errorMessage(t, error));
      }
    }
  });

  const { help, submit } = {
    enable: {
      help: t('profile.twoFactor.enableHelp'),
      submit: t('profile.twoFactor.enableSubmit'),
    },
    regenerate: {
      help: t('profile.twoFactor.regenerateHelp'),
      submit: t('profile.twoFactor.regenerateSubmit'),
    },
    disable: {
      help: t('profile.twoFactor.disableHelp'),
      submit: t('profile.twoFactor.disableSubmit'),
    },
  }[action];

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4 border-t pt-4">
      <p className="text-muted-foreground text-sm">{help}</p>
      <FormErrorSummary errors={errors} submitCount={submitCount} idPrefix={prefix} />
      <FormField
        control={control}
        name="password"
        idPrefix={prefix}
        label={t('profile.twoFactor.reauthPassword')}
      >
        {({ field, controlProps }) => (
          <PasswordInput autoComplete="current-password" {...field} {...controlProps} />
        )}
      </FormField>
      {action === 'enable' ? null : (
        <FormField
          control={control}
          name="code"
          idPrefix={prefix}
          label={t('profile.twoFactor.reauthCode')}
        >
          {({ field, controlProps }) => (
            <OtpInput
              value={field.value}
              onChange={field.onChange}
              aria-label={t('profile.twoFactor.reauthCode')}
              id={controlProps.id}
              aria-invalid={controlProps['aria-invalid']}
              aria-describedby={controlProps['aria-describedby']}
            />
          )}
        </FormField>
      )}
      {formError ? (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={action === 'disable' ? 'destructive' : 'default'}
          disabled={isSubmitting}
        >
          {submit}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('profile.twoFactor.cancel')}
        </Button>
      </div>
    </form>
  );
}

/** QR code + manual key + first code: confirms the enrolment and returns the recovery codes. */
function SetupPanel({
  secret,
  uri,
  onEnabled,
  onCancel,
  onRestart,
}: {
  secret: string;
  uri: string;
  onEnabled: (codes: readonly string[]) => void;
  onCancel: () => void;
  onRestart: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t pt-4">
      <TwoFactorEnrollment
        secret={secret}
        otpauthUri={uri}
        submitLabel={t('profile.twoFactor.verify')}
        cancelLabel={t('profile.twoFactor.cancel')}
        onCancel={onCancel}
        onVerify={async (code) => {
          try {
            const result = await enable2fa({ code });
            onEnabled(result.recoveryCodes);
          } catch (e) {
            if (hasErrorCode(e, 'CONFLICT')) {
              // The pending enrolment is gone: start again.
              onRestart();
              return;
            }
            throw e;
          }
        }}
      />
    </div>
  );
}

function CodesPanel({
  codes,
  note,
  onDone,
}: {
  codes: readonly string[];
  note: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [confirmed, setConfirmed] = useState(false);
  return (
    <div className="space-y-4 border-t pt-4">
      <p className="text-sm">{note}</p>
      <RecoveryCodes codes={codes} confirmed={confirmed} onConfirmedChange={setConfirmed} />
      <Button type="button" disabled={!confirmed} onClick={onDone}>
        {t('profile.twoFactor.codesDone')}
      </Button>
    </div>
  );
}

export function TwoFactorSection() {
  const { t } = useTranslation();
  const { user, setSessionUser, isAdmin } = useSession();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });

  if (!user) return null;
  const enabled = user.totpEnabled;

  const updateUser = (totpEnabled: boolean) => {
    setSessionUser({ ...user, totpEnabled });
    void queryClient.invalidateQueries({ queryKey: queryKeys.me });
  };

  const idle = mode.kind === 'idle';

  return (
    <Section title={t('profile.twoFactor.title')} description={t('profile.twoFactor.description')}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-medium">
          <span
            aria-hidden="true"
            className={cn(
              'mr-2 inline-block size-2',
              enabled ? 'bg-accent' : 'border-input border',
            )}
          />
          {enabled ? t('profile.twoFactor.statusOn') : t('profile.twoFactor.statusOff')}
        </p>
      </div>

      {mode.kind === 'setup' ? (
        <SetupPanel
          secret={mode.secret}
          uri={mode.uri}
          onCancel={() => setMode({ kind: 'idle' })}
          onRestart={() => setMode({ kind: 'enable' })}
          onEnabled={(codes) => {
            updateUser(true);
            setMode({ kind: 'codes', codes, note: t('profile.twoFactor.codesEnabledNote') });
          }}
        />
      ) : null}

      {mode.kind === 'codes' ? (
        <CodesPanel codes={mode.codes} note={mode.note} onDone={() => setMode({ kind: 'idle' })} />
      ) : null}

      {mode.kind === 'enable' || mode.kind === 'regenerate' || mode.kind === 'disable' ? (
        <ReauthPanel
          action={mode.kind}
          onCancel={() => setMode({ kind: 'idle' })}
          onDone={(next) => {
            setMode(next);
            if (mode.kind === 'disable') {
              updateUser(false);
              notifySuccess(t('profile.twoFactor.disabledDone'));
            }
          }}
        />
      ) : null}

      {idle && !enabled ? (
        <Button type="button" onClick={() => setMode({ kind: 'enable' })}>
          {t('profile.twoFactor.enable')}
        </Button>
      ) : null}

      {idle && enabled ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setMode({ kind: 'regenerate' })}>
              {t('profile.twoFactor.regenerate')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isAdmin}
              aria-describedby={isAdmin ? 'twofactor-admin-note' : undefined}
              onClick={() => setMode({ kind: 'disable' })}
            >
              {t('profile.twoFactor.disable')}
            </Button>
          </div>
          {isAdmin ? (
            <p id="twofactor-admin-note" className="text-muted-foreground text-sm">
              {t('profile.twoFactor.adminRequired')}
            </p>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}
