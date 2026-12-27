import type { TransferSummary } from '@easysend/shared';
import { useTranslation } from 'react-i18next';
import { senderLabel } from './ReceivedFrom';

/** Where a transfer comes from or goes to, in a few words; `null` for a plain link. */
export function useTransferOrigin(): (transfer: TransferSummary) => string | null {
  const { t } = useTranslation();
  return (transfer) =>
    transfer.source === 'received'
      ? t('transfers.received.from', {
          who: senderLabel(transfer, t('transfers.received.anonymous')),
        })
      : transfer.mode === 'email'
        ? `${t('transfers.mode.email')}, ${t('common.units.recipients', { count: transfer.recipientCount })}`
        : null;
}
