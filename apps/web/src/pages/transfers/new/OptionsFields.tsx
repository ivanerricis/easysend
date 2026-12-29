import { LINK_PASSWORD_MIN_LENGTH, type ConfigResponse } from '@easysend/shared';
import { Download, Link2, Lock, Mail, Type, X } from 'lucide-react';
import { Controller, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField, TextField, fieldId } from '@/components/common/FormField';
import { PasswordInput } from '@/components/common/PasswordInput';
import { OptionRow } from '@/components/common/OptionRow';
import { SegmentedField } from '@/components/common/SegmentedField';
import { Button } from '@/components/ui/button';
import {
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useIsMobile } from '@/hooks/use-mobile';
import { RecentRecipients } from './RecentRecipients';
import { addAddresses, type TransferFormValues } from './form';

interface OptionsFieldsProps {
  form: UseFormReturn<TransferFormValues>;
  config: ConfigResponse;
  disabled?: boolean;
}

/** Adds the text typed in the recipients input to the list; returns false when it is invalid. */
export function commitRecipientInput(
  form: UseFormReturn<TransferFormValues>,
  t: ReturnType<typeof useTranslation>['t'],
): boolean {
  const text = form.getValues('recipientInput');
  if (!text.trim()) return true;
  const result = addAddresses(form.getValues('recipients'), text, t);
  if (result.error) {
    form.setError('recipients', { type: 'validation', message: result.error });
    return false;
  }
  form.setValue('recipients', result.recipients, { shouldDirty: true });
  form.setValue('recipientInput', '');
  form.clearErrors('recipients');
  return true;
}

function Recipients({
  form,
  disabled,
}: {
  form: UseFormReturn<TransferFormValues>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const phone = useIsMobile();
  const id = fieldId('recipients');
  const recipients = useWatch({ control: form.control, name: 'recipients' });
  const error = form.formState.errors.recipients?.message;
  const describedBy = [`${id}-description`, error ? `${id}-error` : undefined]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="space-y-2">
      <FieldLabel htmlFor={id} className="text-sm font-medium">
        {t('transfers.new.recipients')}
      </FieldLabel>
      <div className="flex gap-2">
        <Controller
          control={form.control}
          name="recipientInput"
          render={({ field }) => (
            <Input
              {...field}
              id={id}
              type="text"
              inputMode="email"
              autoComplete="off"
              disabled={disabled}
              placeholder={t('transfers.new.recipientsPlaceholder')}
              aria-invalid={Boolean(error)}
              aria-describedby={describedBy}
              onPaste={(event) => {
                // A pasted list (commas, spaces or one address per line) becomes several chips.
                const text = event.clipboardData.getData('text');
                if (!/[\s,;]/.test(text.trim())) return;
                event.preventDefault();
                const current = form.getValues('recipientInput');
                form.setValue('recipientInput', `${current} ${text}`.trim());
                commitRecipientInput(form, t);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ',') {
                  event.preventDefault();
                  commitRecipientInput(form, t);
                }
              }}
            />
          )}
        />
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => commitRecipientInput(form, t)}
        >
          {t('common.actions.add')}
        </Button>
      </div>
      <FieldDescription id={`${id}-description`}>
        {t(phone ? 'transfers.new.recipientsHintShort' : 'transfers.new.recipientsHint')}
      </FieldDescription>
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      <RecentRecipients form={form} disabled={disabled} />
      {recipients.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t('transfers.new.recipientsList')}>
          {recipients.map((email) => (
            <li
              key={email}
              className="border-border bg-muted flex items-center gap-1 rounded-md border py-0.5 pl-2 text-sm"
            >
              <span className="break-all">{email}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={t('transfers.new.removeRecipient', { email })}
                onClick={() =>
                  form.setValue(
                    'recipients',
                    recipients.filter((r) => r !== email),
                    { shouldDirty: true },
                  )
                }
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const HEADING = 'text-base font-semibold';

/** Mode, recipients and expiry, then the optional settings in rows that open on request. */
export function OptionsFields({ form, config, disabled }: OptionsFieldsProps) {
  const { t } = useTranslation();
  const { control } = form;
  const [mode, title, message, password, maxDownloads] = useWatch({
    control,
    name: ['mode', 'title', 'message', 'password', 'maxDownloads'],
  });
  const { limits } = config;
  const titleField = (
    <TextField
      control={control}
      name="title"
      label={t('transfers.new.title')}
      optional
      maxLength={limits.maxTitleLength}
      disabled={disabled}
      autoComplete="off"
    />
  );
  const messageField = (
    <FormField
      control={control}
      name="message"
      label={t('transfers.new.message')}
      description={t(
        mode === 'email' ? 'transfers.new.messageHintEmail' : 'transfers.new.messageHintLink',
      )}
      optional
    >
      {({ field, controlProps }) => (
        <Textarea
          {...field}
          {...controlProps}
          rows={3}
          maxLength={limits.maxMessageLength}
          disabled={disabled}
        />
      )}
    </FormField>
  );
  const passwordField = (
    <FormField
      control={control}
      name="password"
      label={t('transfers.new.password')}
      description={t('transfers.new.passwordHint', { min: LINK_PASSWORD_MIN_LENGTH })}
      optional
    >
      {({ field, controlProps }) => (
        <PasswordInput
          {...field}
          {...controlProps}
          autoComplete="new-password"
          disabled={disabled}
        />
      )}
    </FormField>
  );
  const maxDownloadsField = (
    <FormField
      control={control}
      name="maxDownloads"
      label={t('transfers.new.maxDownloads')}
      description={t('transfers.new.maxDownloadsHint')}
      optional
    >
      {({ field, controlProps }) => (
        <Input
          {...field}
          {...controlProps}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          disabled={disabled}
          className="font-mono"
        />
      )}
    </FormField>
  );

  const { errors } = form.formState;
  return (
    <div className="space-y-7">
      <div className="space-y-4">
        <Controller
          control={control}
          name="mode"
          render={({ field }) => (
            <FieldSet className="min-w-0">
              <FieldLegend className={HEADING}>{t('transfers.new.mode')}</FieldLegend>
              <SegmentedField
                id="mode"
                name={field.name}
                value={field.value}
                onValueChange={(value) => {
                  field.onChange(value);
                  form.clearErrors('recipients');
                }}
                disabled={disabled}
                options={(['link', 'email'] as const).map((value) => ({
                  value,
                  name: t(`transfers.new.mode_${value}`),
                  label: (
                    <>
                      {value === 'link' ? (
                        <Link2 className="size-4.5" />
                      ) : (
                        <Mail className="size-4.5" />
                      )}
                      {t(`transfers.new.modeShort_${value}`)}
                    </>
                  ),
                }))}
              />
            </FieldSet>
          )}
        />
        {mode === 'email' ? <Recipients form={form} disabled={disabled} /> : null}
      </div>
      <Controller
        control={control}
        name="expiresIn"
        render={({ field }) => (
          <FieldSet className="min-w-0">
            <FieldLegend className={HEADING}>{t('transfers.new.expiry')}</FieldLegend>
            <SegmentedField
              id="expiry"
              name={field.name}
              value={field.value}
              onValueChange={field.onChange}
              disabled={disabled}
              options={config.expiryOptions.map((option) => ({
                value: option.key,
                label: t(`transfers.expiryShort.${option.key}`),
              }))}
            />
          </FieldSet>
        )}
      />
      <section aria-labelledby="options-heading">
        <h2 id="options-heading" className={HEADING}>
          {t('transfers.new.options')}
        </h2>
        <OptionRow
          icon={Type}
          label={t('transfers.new.titleAndMessage')}
          value={title.trim() || message.trim() || t('transfers.new.noText')}
          invalid={Boolean(errors.title ?? errors.message)}
        >
          {titleField}
          {messageField}
        </OptionRow>
        <OptionRow
          icon={Lock}
          label={t('transfers.new.password')}
          value={t(password ? 'transfers.new.passwordSet' : 'transfers.new.noPassword')}
          invalid={Boolean(errors.password)}
        >
          {passwordField}
        </OptionRow>
        <OptionRow
          icon={Download}
          label={t('transfers.new.maxDownloads')}
          value={maxDownloads.trim() || t('transfers.new.noLimit')}
          invalid={Boolean(errors.maxDownloads)}
        >
          {maxDownloadsField}
        </OptionRow>
      </section>
    </div>
  );
}
