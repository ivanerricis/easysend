import { MAX_RECIPIENTS } from '@easysend/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { queryKeys } from '@/app/query';
import { fieldId } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { forgetRecipient, getRecentRecipients } from '@/lib/api/me';
import type { TransferFormValues } from './form';

/** Suggestions on screen; typing in the field looks through all of them. */
const MAX_SHOWN = 3;

/** Addresses used before, one tap away. Nothing on screen without any. */
export function RecentRecipients({
  form,
  disabled,
}: {
  form: UseFormReturn<TransferFormValues>;
  disabled?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const phone = useIsMobile();
  const queryClient = useQueryClient();
  const [recipients, input] = useWatch({
    control: form.control,
    name: ['recipients', 'recipientInput'],
  });
  const query = useQuery({ queryKey: queryKeys.recipients, queryFn: getRecentRecipients });
  const forget = useMutation({
    mutationFn: forgetRecipient,
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.recipients }),
  });

  const typed = input.trim().toLowerCase();
  const chosen = new Set(recipients.map((email) => email.toLowerCase()));
  const shown = (query.data?.items ?? [])
    .filter((email) => email.includes(typed) && !chosen.has(email) && email !== forget.variables)
    .slice(0, MAX_SHOWN);
  if (shown.length === 0 || recipients.length >= MAX_RECIPIENTS) return null;

  // The button that had the focus goes away: the field is where the person goes on. Not on a
  // phone, where the keyboard would cover the other suggestions.
  const focusInput = () => {
    if (!phone) document.getElementById(fieldId('recipients'))?.focus();
  };
  return (
    // Contained: a long address is cut short instead of making the form wider than the phone.
    <ul
      className="flex flex-wrap gap-2 contain-inline-size"
      aria-label={t('transfers.new.recentRecipients')}
    >
      {shown.map((email) => (
        <li key={email} className="flex max-w-full items-center rounded-md border">
          <Button
            type="button"
            variant="ghost"
            className="min-w-0 shrink px-2 text-sm font-normal"
            disabled={disabled}
            onClick={() => {
              form.setValue('recipients', [...recipients, email], { shouldDirty: true });
              form.setValue('recipientInput', '');
              form.clearErrors('recipients');
              focusInput();
            }}
          >
            <Plus aria-hidden="true" />
            <span className="truncate">{email}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            disabled={disabled}
            aria-label={t('transfers.new.forgetRecipient', { email })}
            onClick={() => {
              forget.mutate(email);
              focusInput();
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  );
}
