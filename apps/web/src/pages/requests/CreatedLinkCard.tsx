import type { UploadRequestDetail } from '@easysend/shared';
import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LinkPanel } from '@/components/common/LinkPanel';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

/**
 * The link of a request that was just created, kept in the page (not in a toast) until the user
 * dismisses it, so it can be copied at any time.
 */
export function CreatedLinkCard({
  request,
  onDismiss,
}: {
  request: UploadRequestDetail;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Alert role="status" className="mb-6">
      <CheckCircle2 aria-hidden="true" />
      <AlertTitle>{t('requests.created.title')}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>{t('requests.created.description')}</p>
        {request.shareUrl ? (
          <LinkPanel
            id="created-share-url"
            url={request.shareUrl}
            copyLabel={t('requests.created.copy')}
            title={request.title}
            aria-label={t('requests.created.link')}
          />
        ) : (
          <p>{t('requests.created.noLink')}</p>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
          {t('requests.created.dismiss')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
