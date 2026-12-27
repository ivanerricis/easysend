import { Share } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsMobile } from '@/hooks/use-mobile';
import { notifyError } from '@/lib/toast';

interface LinkPanelProps {
  id: string;
  url: string;
  copyLabel: string;
  /** Title offered to the app that receives the link. */
  title?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

/** A link to give to someone: the address, "Copy" and, on phones, the system share sheet. */
export function LinkPanel({ id, url, copyLabel, title, ...aria }: LinkPanelProps) {
  const { t } = useTranslation();
  const phone = useIsMobile();
  // Missing in some browsers and outside HTTPS.
  const canShare = phone && typeof navigator.share === 'function';

  const share = async () => {
    try {
      await navigator.share(title ? { title, url } : { url });
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        notifyError(t('common.actions.shareFailed'));
      }
    }
  };

  return (
    <div className="flex flex-col gap-2 sm:flex-row max-md:flex-col">
      <Input
        id={id}
        readOnly
        value={url}
        className="max-md:bg-muted font-mono max-md:h-12 max-md:border-transparent"
        onFocus={(event) => event.currentTarget.select()}
        {...aria}
      />
      <div className="flex gap-2">
        <CopyButton
          value={url}
          variant={phone ? 'default' : 'outline'}
          className="max-md:h-12 max-md:flex-1 max-sm:flex-1"
        >
          {copyLabel}
        </CopyButton>
        {canShare ? (
          <Button type="button" variant="outline" className="h-12" onClick={() => void share()}>
            <Share aria-hidden="true" />
            {t('common.actions.share')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
