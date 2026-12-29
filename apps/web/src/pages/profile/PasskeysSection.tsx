import {
  PASSKEY_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  TOTP_CODE_REGEX,
  type Passkey,
  type PasskeyCreateOptionsResponse,
} from '@easysend/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useSession } from '@/app/providers/SessionProvider';
import { loadFailed, queryKeys } from '@/app/query';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormErrorSummary } from '@/components/common/FormErrorSummary';
import { FormField, TextField } from '@/components/common/FormField';
import { Notice } from '@/components/common/Notice';
import { OtpInput } from '@/components/common/OtpInput';
import { PasswordInput } from '@/components/common/PasswordInput';
import { Button } from '@/components/ui/button';
import { createPasskey, deletePasskey, getPasskeys, startPasskey } from '@/lib/api/me';
import { errorMessage, hasErrorCode } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { nativeApp } from '@/lib/native-app';
import { notifyError, notifySuccess } from '@/lib/toast';
import {
  PasskeyError,
  createPasskeyOnDevice,
  deviceName,
  forgetPasskeyOnDevice,
  passkeysSupported,
} from '@/lib/webauthn';
import { lockMessage } from './lock-message';
import { Section } from './Section';

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'profile.passkeys.errors.nameRequired')
    .max(PASSKEY_NAME_MAX_LENGTH, 'profile.passkeys.errors.nameTooLong'),
  password: z.string().min(1, 'profile.twoFactor.errors.passwordRequired').max(PASSWORD_MAX_LENGTH),
  code: z.string(),
});
const formWithCodeSchema = formSchema.extend({
  code: z.string().regex(TOTP_CODE_REGEX, { message: 'profile.twoFactor.errors.codeRequired' }),
});
type AddForm = z.infer<typeof formSchema>;

function AddPanel({ onAdded, onCancel }: { onAdded: () => void; onCancel: () => void }) {
  const { t, i18n } = useTranslation();
  const withCode = useSession().user?.totpEnabled ?? false;
  const [message, setMessage] = useState<string | null>(null);
  /** Password and code accepted: from here on only the device is asked, and it can be asked again. */
  const [options, setOptions] = useState<PasskeyCreateOptionsResponse | null>(null);
  const {
    control,
    handleSubmit,
    setError,
    setFocus,
    formState: { errors, submitCount, isSubmitting },
  } = useForm<AddForm>({
    resolver: zodResolver(withCode ? formWithCodeSchema : formSchema),
    defaultValues: { name: deviceName(), password: '', code: '' },
  });

  // The button that opened the form is gone.
  useEffect(() => setFocus('name'), [setFocus]);

  const onSubmit = handleSubmit(async ({ name, password, code }) => {
    setMessage(null);
    try {
      const accepted = options ?? (await startPasskey({ password, ...(withCode ? { code } : {}) }));
      setOptions(accepted);
      const credential = await createPasskeyOnDevice(accepted);
      try {
        await createPasskey({ name, credential });
      } catch (error) {
        // The device has saved it already, for nothing. After a network error it may be valid.
        if (hasErrorCode(error, 'PASSKEY_INVALID')) {
          forgetPasskeyOnDevice({ rpId: accepted.rp.id, credentialId: credential.id });
        }
        setOptions(null);
        throw error;
      }
      onAdded();
    } catch (error) {
      if (error instanceof PasskeyError) {
        setMessage(
          {
            cancelled: t('profile.passkeys.cancelled'),
            duplicate: t('profile.passkeys.duplicate'),
            address: t('common.passkeys.wrongAddress'),
            none: t('common.passkeys.failed'),
            unavailable: t('common.passkeys.noScreenLock'),
            other: t('common.passkeys.failed'),
          }[error.failure],
        );
      } else if (hasErrorCode(error, 'PASSWORD_INCORRECT')) {
        setError('password', { message: errorMessage(t, error) });
        setFocus('password');
      } else if (hasErrorCode(error, 'INVALID_TOTP_CODE')) {
        setError('code', { message: errorMessage(t, error) });
      } else if (hasErrorCode(error, 'RATE_LIMITED', 'ACCOUNT_LOCKED')) {
        setMessage(lockMessage(t, i18n.language, error));
      } else {
        setMessage(errorMessage(t, error));
      }
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
      <p className="text-muted-foreground text-sm">
        {t(nativeApp() ? 'profile.passkeys.addHelpApp' : 'profile.passkeys.addHelp')}
      </p>
      <FormErrorSummary errors={errors} submitCount={submitCount} idPrefix="passkey" />
      <TextField
        control={control}
        name="name"
        idPrefix="passkey"
        label={t('profile.passkeys.name')}
        description={t('profile.passkeys.nameHelp')}
        autoComplete="off"
      />
      {options ? null : (
        <FormField
          control={control}
          name="password"
          idPrefix="passkey"
          label={t('profile.twoFactor.reauthPassword')}
        >
          {({ field, controlProps }) => (
            <PasswordInput autoComplete="current-password" {...field} {...controlProps} />
          )}
        </FormField>
      )}
      {withCode && !options ? (
        <FormField
          control={control}
          name="code"
          idPrefix="passkey"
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
      ) : null}
      {message ? <Notice tone="error">{message}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
          {isSubmitting
            ? t('profile.passkeys.waiting')
            : t(options ? 'common.actions.retry' : 'common.actions.continue')}
        </Button>
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onCancel}>
          {t('common.actions.cancel')}
        </Button>
      </div>
    </form>
  );
}

/** Passkeys of the user: list, add, remove. Adding needs a browser that has them. */
export function PasskeysSection() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Passkey | null>(null);
  /** Remove button that opened the confirmation. */
  const opener = useRef<HTMLButtonElement>(null);
  /** Holds the focus when the control that had it goes away (form closed, passkey removed). */
  const content = useRef<HTMLDivElement>(null);
  const query = useQuery({ queryKey: queryKeys.passkeys, queryFn: getPasskeys });
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.passkeys });
  const date = (seconds: number) => formatDate(seconds, i18n.language);

  return (
    <Section title={t('profile.passkeys.title')} description={t('profile.passkeys.description')}>
      <div ref={content} tabIndex={-1} className="space-y-4 outline-none">
        {loadFailed(query) ? <Notice tone="error">{errorMessage(t, query.error)}</Notice> : null}
        {query.data && query.data.items.length > 0 ? (
          <ul className="divide-y border-y">
            {query.data.items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{item.name}</p>
                  <p className="text-muted-foreground text-sm">
                    {t('profile.passkeys.added', { date: date(item.createdAt) })}
                    {' · '}
                    {item.lastUsedAt === null
                      ? t('profile.passkeys.neverUsed')
                      : t('profile.passkeys.lastUsed', { date: date(item.lastUsedAt) })}
                  </p>
                  {item.usable ? null : (
                    <p className="text-destructive text-sm">
                      {t('profile.passkeys.otherAddress', { address: item.rpId })}
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('profile.passkeys.remove', { name: item.name })}
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    setRemoving(item);
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        {adding ? (
          <AddPanel
            onCancel={() => {
              setAdding(false);
              content.current?.focus();
            }}
            onAdded={() => {
              setAdding(false);
              content.current?.focus();
              notifySuccess(t('profile.passkeys.addedDone'));
              void refresh();
            }}
          />
        ) : null}
        {query.data && !query.data.available ? (
          <p className="text-muted-foreground text-sm">{t('errors.PASSKEY_UNAVAILABLE')}</p>
        ) : !passkeysSupported() ? (
          <p className="text-muted-foreground text-sm">
            {t(nativeApp() ? 'profile.passkeys.unsupportedApp' : 'profile.passkeys.unsupported')}
          </p>
        ) : query.data && !adding ? (
          <Button type="button" variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            {t('profile.passkeys.add')}
          </Button>
        ) : null}
      </div>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t('profile.passkeys.removeTitle')}
        description={t('profile.passkeys.removeBody', { name: removing?.name ?? '' })}
        confirmLabel={t('common.actions.remove')}
        destructive
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const button = opener.current;
          (button?.isConnected ? button : content.current)?.focus();
        }}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await deletePasskey(removing.id);
          } catch (error) {
            // Removed from another page in the meantime: that is what was wanted.
            if (!hasErrorCode(error, 'NOT_FOUND')) {
              notifyError(errorMessage(t, error));
              throw error;
            }
          }
          forgetPasskeyOnDevice(removing);
          notifySuccess(t('profile.passkeys.removedDone'));
          await refresh();
        }}
      />
    </Section>
  );
}
