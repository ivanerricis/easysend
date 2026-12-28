import { Share2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsMobile } from '@/hooks/use-mobile';
import { nativeApp } from '@/lib/native-app';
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
  // In the Android app the app opens the share sheet: a WebView has no Web Share.
  const app = nativeApp();
  // Missing in some browsers and outside HTTPS.
  const canShare = phone && (app !== null || typeof navigator.share === 'function');

  const share = async () => {
    if (app) {
      app.send({ type: 'share', url, ...(title ? { title } : {}) });
      return;
    }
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
    <div className="flex flex-col gap-2">
      <Input
        id={id}
        readOnly
        value={url}
        className="bg-muted text-foreground h-12 border-transparent font-mono"
        onFocus={(event) => event.currentTarget.select()}
        {...aria}
      />
      <div className="flex gap-2">
        <CopyButton value={url} variant="default" className="h-12 flex-1">
          {copyLabel}
        </CopyButton>
        {canShare ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-12"
            aria-label={t('common.actions.share')}
            onClick={() => void share()}
          >
            <Share2 aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
