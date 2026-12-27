import { Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useCopyShareLink } from './useCopyShareLink';

/** Icon button (44 px) of a phone row that copies the link of a transfer or request. */
export function CopyLinkIcon({ url, title }: { url: string; title: string }) {
  const { t } = useTranslation();
  const copy = useCopyShareLink();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={t('transfers.actions.copyLinkIcon', { title })}
      onClick={() => void copy(url)}
    >
      <Copy aria-hidden="true" className="size-5" />
    </Button>
  );
}
