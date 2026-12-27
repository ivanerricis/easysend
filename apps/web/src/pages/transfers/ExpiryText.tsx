import type { TransferStatus } from '@easysend/shared';
import { useTranslation } from 'react-i18next';
import { formatRelative } from '@/lib/format';

/**
 * " · expires in 3 days" after a status; nothing where the expiry no longer matters. `alone` on a
 * line of its own, without the separator.
 */
export function ExpiryText({
  status,
  expiresAt,
  alone = false,
}: {
  status: TransferStatus;
  expiresAt: number | null;
  alone?: boolean;
}) {
  const { t, i18n } = useTranslation();
  if (status !== 'active' && status !== 'expired') return null;
  if (expiresAt === null) return `${alone ? '' : ' · '}${t('transfers.list.noExpiry')}`;
  const when = (
    <time dateTime={new Date(expiresAt * 1000).toISOString()}>
      {formatRelative(expiresAt, i18n.language)}
    </time>
  );
  return status === 'expired' ? (
    <> {when}</>
  ) : (
    <>
      {alone ? '' : ' · '}
      {t('transfers.list.expires')} {when}
    </>
  );
}
