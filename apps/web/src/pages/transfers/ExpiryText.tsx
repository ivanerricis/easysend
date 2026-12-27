import type { TransferStatus } from '@easysend/shared';
import { useTranslation } from 'react-i18next';
import { formatRelative } from '@/lib/format';

/** " · expires in 3 days" after a status; nothing where the expiry no longer matters. */
export function ExpiryText({
  status,
  expiresAt,
}: {
  status: TransferStatus;
  expiresAt: number | null;
}) {
  const { t, i18n } = useTranslation();
  if (status !== 'active' && status !== 'expired') return null;
  if (expiresAt === null) return <> · {t('transfers.list.noExpiry')}</>;
  const when = (
    <time dateTime={new Date(expiresAt * 1000).toISOString()}>
      {formatRelative(expiresAt, i18n.language)}
    </time>
  );
  return status === 'expired' ? (
    <> {when}</>
  ) : (
    <>
      {' '}
      · {t('transfers.list.expires')} {when}
    </>
  );
}
