import type { DownloadFile } from '@easysend/shared';
import { Download } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/PageHeader';
import { FileTree } from '@/components/files/FileTree';
import { ActionBar } from '@/components/layout/ActionBar';
import { PublicCard } from '@/components/layout/PublicLayout';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { displayPath } from '@/features/upload/folders';
import { downloadFileUrl, downloadZipUrl } from '@/lib/api/downloads';
import { formatBytes } from '@/lib/format';

interface PhoneTransferViewProps {
  token: string;
  sender: string;
  title: string;
  message: string | null;
  availability: string;
  /** Warning about the last downloads. */
  warning: ReactNode;
  files: readonly DownloadFile[];
  totalBytes: number;
  maxDownloads: number | null;
  remaining: number | null;
  selected: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  onSelectAll: (on: boolean) => void;
  onStarted: () => void;
  announcement: string;
}

/** Download page on phones: one icon per file and "Download all" always within reach. */
export function PhoneTransferView({
  token,
  sender,
  title,
  message,
  availability,
  warning,
  files,
  totalBytes,
  maxDownloads,
  remaining,
  selected,
  onToggle,
  onSelectAll,
  onStarted,
  announcement,
}: PhoneTransferViewProps) {
  const { t, i18n } = useTranslation();
  const [selecting, setSelecting] = useState(false);
  const locale = i18n.language;
  const selection = files.map((file) => selected.has(file.id));
  const chosen = files.filter((file) => selected.has(file.id));
  const all = chosen.length === files.length;
  const caption = remaining !== null && maxDownloads !== null && remaining > 0;

  return (
    <PublicCard width="wide">
      <p className="text-muted-foreground mb-1 text-sm">{t('download.sentBy', { name: sender })}</p>
      <PageHeader title={title} className="mb-2" />
      {message ? (
        <section aria-label={t('download.messageLabel')} className="mb-2">
          <p className="text-base break-words whitespace-pre-wrap">{message}</p>
        </section>
      ) : null}
      <p className="text-muted-foreground mb-4 text-sm">{availability}</p>
      {warning}

      <section aria-labelledby="download-files-heading">
        <div className="mt-6 flex min-h-11 items-center justify-between gap-3 border-b">
          <h2 id="download-files-heading" className="text-base font-semibold">
            {t('common.units.files', { count: files.length })}
          </h2>
          {files.length > 1 ? (
            <Button
              type="button"
              variant="link"
              className="px-0 underline underline-offset-4"
              onClick={() => {
                if (selecting) onSelectAll(false);
                setSelecting(!selecting);
              }}
            >
              {selecting ? t('common.actions.cancel') : t('download.files.select')}
            </Button>
          ) : null}
        </div>
        {selecting ? (
          <div className="flex items-center gap-3 border-b">
            <Checkbox
              id="download-select-all"
              checked={all ? true : chosen.length > 0 ? 'indeterminate' : false}
              onCheckedChange={(checked) => onSelectAll(checked === true)}
            />
            <Label htmlFor="download-select-all" className="min-h-13 flex-1 text-base font-normal">
              {t('download.files.selectAll')}
            </Label>
          </div>
        ) : null}

        <FileTree
          files={files}
          fileRowClassName="flex min-h-14 items-center gap-3 py-1.5"
          renderFile={(file, folder) => {
            const size = formatBytes(file.sizeBytes, locale);
            const checkId = `download-file-${file.id}`;
            const text = (
              <>
                <span className="block text-base leading-snug [overflow-wrap:anywhere]">
                  {file.name}
                </span>
                <span className="text-muted-foreground block text-sm [overflow-wrap:anywhere]">
                  {folder ? `${folder} · ` : ''}
                  {size}
                </span>
              </>
            );
            return selecting ? (
              <>
                <Checkbox
                  id={checkId}
                  checked={selected.has(file.id)}
                  onCheckedChange={(checked) => onToggle(file.id, checked === true)}
                  aria-label={t('download.files.selectFile', {
                    name: displayPath(file.path, file.name),
                  })}
                />
                <Label
                  htmlFor={checkId}
                  aria-hidden="true"
                  className="block min-h-11 min-w-0 flex-1 font-normal"
                >
                  {text}
                </Label>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1">{text}</span>
                <Button asChild variant="ghost" size="icon" className="-mr-3" onClick={onStarted}>
                  <a
                    href={downloadFileUrl(token, file.id)}
                    download
                    aria-label={t('download.files.downloadNamed', {
                      name: displayPath(file.path, file.name),
                      size,
                    })}
                  >
                    <Download aria-hidden="true" className="size-5" />
                  </a>
                </Button>
              </>
            );
          }}
        />
      </section>

      <p className="text-muted-foreground mt-6 text-sm">{t('download.attachmentNote')}</p>
      <p role="status" className="text-sm font-medium">
        {announcement}
      </p>

      <ActionBar tall={caption}>
        {selecting && chosen.length === 0 ? (
          <Button type="button" disabled>
            {t('download.files.chooseSome')}
          </Button>
        ) : (
          <Button asChild onClick={onStarted}>
            <a href={downloadZipUrl(token, selecting ? selection : undefined)} download>
              <Download aria-hidden="true" />
              {selecting
                ? t('download.zip.some', { count: chosen.length })
                : t('download.zip.allShort')}
              <span className="text-sm font-normal tabular-nums">
                {formatBytes(
                  selecting ? chosen.reduce((sum, file) => sum + file.sizeBytes, 0) : totalBytes,
                  locale,
                )}
              </span>
            </a>
          </Button>
        )}
        {caption ? (
          <p className="text-muted-foreground text-center text-sm">
            {t('download.remaining', { count: remaining, max: maxDownloads })}
          </p>
        ) : null}
      </ActionBar>
    </PublicCard>
  );
}
