import { zodResolver } from '@hookform/resolvers/zod';
import {
  CHUNK_SIZE_MB,
  DISK_RESERVE_MAX_MB,
  LOCALES,
  MAX_FILES_PER_TRANSFER_CAP,
  type GeneralSettings,
} from '@easysend/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useAppearance } from '@/app/providers/AppearanceProvider';
import { queryKeys } from '@/app/query';
import { FormErrorSummary } from '@/components/common/FormErrorSummary';
import { SwitchField, TextField } from '@/components/common/FormField';
import { LocaleSelectField } from '@/components/common/LocaleSelectField';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { updateGeneralSettings } from '@/lib/api/settings';
import { errorMessage } from '@/lib/errors';
import { notifySuccess } from '@/lib/toast';

const wholeNumber = (min: number, max: number, error: string) =>
  z
    .string()
    .trim()
    .refine((value) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max, {
      error,
    });

const formSchema = z.object({
  diskReserveMb: wholeNumber(0, DISK_RESERVE_MAX_MB, 'admin.settings.general.errors.reserve'),
  chunkSizeMb: wholeNumber(1, CHUNK_SIZE_MB.max, 'admin.settings.general.errors.chunk'),
  maxFilesPerTransfer: wholeNumber(
    1,
    MAX_FILES_PER_TRANSFER_CAP,
    'admin.settings.general.errors.maxFiles',
  ),
  defaultLocale: z.enum(LOCALES),
  updateCheck: z.boolean(),
});
type FormValues = z.infer<typeof formSchema>;

function toFormValues(settings: GeneralSettings): FormValues {
  return {
    diskReserveMb: String(settings.diskReserveMb),
    chunkSizeMb: String(settings.chunkSizeMb),
    maxFilesPerTransfer: String(settings.maxFilesPerTransfer),
    defaultLocale: settings.defaultLocale,
    updateCheck: settings.updateCheck,
  };
}

export function GeneralSection({ settings }: { settings: GeneralSettings }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { refresh } = useAppearance();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toFormValues(settings),
  });
  const { control, handleSubmit, reset, formState } = form;

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      updateGeneralSettings({
        diskReserveMb: Number(values.diskReserveMb),
        chunkSizeMb: Number(values.chunkSizeMb),
        maxFilesPerTransfer: Number(values.maxFilesPerTransfer),
        defaultLocale: values.defaultLocale,
        updateCheck: values.updateCheck,
      }),
    onSuccess: async (response) => {
      queryClient.setQueryData(queryKeys.admin.settings, response);
      // The update notice follows the setting at once.
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.updates });
      reset(toFormValues(response.general));
      await refresh();
      notifySuccess(t('admin.settings.savedToast'));
    },
    onError: (error) => setFormError(errorMessage(t, error)),
  });

  return (
    <form
      noValidate
      className="form-rows space-y-5"
      onSubmit={(event) =>
        void handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })(event)
      }
    >
      <FormErrorSummary
        errors={formState.errors}
        submitCount={formState.submitCount}
        idPrefix="general"
      />
      {formError ? (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}
      <TextField
        control={control}
        name="diskReserveMb"
        idPrefix="general"
        inputMode="numeric"
        autoComplete="off"
        label={t('admin.settings.general.diskReserve')}
        description={t('admin.settings.general.diskReserveHelp')}
      />
      <TextField
        control={control}
        name="chunkSizeMb"
        idPrefix="general"
        inputMode="numeric"
        autoComplete="off"
        label={t('admin.settings.general.chunkSize')}
        description={t('admin.settings.general.chunkSizeHelp', { max: CHUNK_SIZE_MB.max })}
      />
      <TextField
        control={control}
        name="maxFilesPerTransfer"
        idPrefix="general"
        inputMode="numeric"
        autoComplete="off"
        label={t('admin.settings.general.maxFiles')}
        description={t('admin.settings.general.maxFilesHelp', { max: MAX_FILES_PER_TRANSFER_CAP })}
      />
      <LocaleSelectField
        control={control}
        name="defaultLocale"
        idPrefix="general"
        label={t('admin.settings.general.defaultLocale')}
        description={t('admin.settings.general.defaultLocaleHelp')}
      />
      <SwitchField
        control={control}
        name="updateCheck"
        idPrefix="general"
        label={t('admin.settings.general.updateCheck')}
        description={t('admin.settings.general.updateCheckHelp')}
      />
      <Button type="submit" disabled={mutation.isPending} aria-busy={mutation.isPending}>
        {mutation.isPending ? t('common.actions.saving') : t('common.actions.save')}
      </Button>
    </form>
  );
}
