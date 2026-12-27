import { FileUp, FolderUp, Plus, UploadCloud } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { pickedFromInput, startCollectDrop, type NativePicker } from '@/features/upload/folders';
import { useIsMobile } from '@/hooks/use-mobile';
import type { PickedFile } from '@/features/upload/types';
import { cn } from '@/lib/utils';

/** Unreadable paths written out in the warning; the count covers them all. */
const MAX_LISTED = 5;

interface DropzoneProps {
  onFiles: (files: PickedFile[]) => void;
  disabled?: boolean;
  /** Id of the element describing the zone (limits, errors). */
  describedBy?: string | undefined;
  invalid?: boolean;
  /** Id of the "Choose files" button, so the page can focus it after a failed submit. */
  buttonId?: string;
  /** Once something is chosen the area shrinks: one row, or two "add more" buttons on phones. */
  hasFiles?: boolean;
  /** Inside the Android app: its picker replaces the inputs, and nothing can be dropped. */
  nativePick?: NativePicker | undefined;
}

/**
 * Drag & drop area (files and folders) plus real "Choose files" and "Choose folder" buttons
 * (the buttons are the keyboard and assistive-technology path; dropping is only a shortcut).
 */
export function Dropzone({
  onFiles,
  disabled,
  describedBy,
  invalid,
  buttonId,
  hasFiles: filled = false,
  nativePick,
}: DropzoneProps) {
  const { t } = useTranslation();
  const phone = useIsMobile();
  const compact = phone && filled;
  const row = !phone && filled;
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [unreadable, setUnreadable] = useState<string[]>([]);

  const report = (files: PickedFile[], failed: string[] = []) => {
    setUnreadable(failed);
    if (files.length > 0) onFiles(files);
  };

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
  // A dropped file has no id the app knows.
  const noDrop = disabled || nativePick !== undefined;

  const choose = (kind: 'files' | 'folder') => {
    if (nativePick) {
      void nativePick(kind).then((result) => report(result.files, result.unreadable));
    } else {
      (kind === 'files' ? inputRef : folderRef).current?.click();
    }
  };

  return (
    <div
      onDragEnter={(event) => {
        if (noDrop || !hasFiles(event)) return;
        event.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (noDrop || !hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        depth.current = 0;
        setDragging(false);
        if (noDrop) return;
        // Entries are read before the first await: the browser clears the event data afterwards.
        void startCollectDrop(event.dataTransfer).then((result) =>
          report(result.files, result.unreadable),
        );
      }}
      className={cn(
        'flex items-center gap-3',
        row ? 'flex-wrap gap-x-4' : 'flex-col text-center',
        !compact && 'rounded-lg border-2 border-dashed transition-colors',
        !compact && (row ? 'p-5' : 'px-4 py-8 md:py-16'),
        dragging ? 'border-primary bg-primary/5' : 'border-input',
        invalid && !dragging && 'border-destructive',
      )}
    >
      {compact ? null : <UploadCloud aria-hidden="true" className="size-7 shrink-0" />}
      {/* Nothing can be dragged with a finger. */}
      {phone || nativePick ? null : (
        <p className={cn('text-[0.9375rem]', row ? 'min-w-40 flex-1' : 'font-medium')}>
          {dragging
            ? t('transfers.new.dropActive')
            : t(row ? 'transfers.new.dropMore' : 'transfers.new.dropHint')}
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        name="files"
        multiple
        hidden
        data-testid="file-input"
        tabIndex={-1}
        onChange={(event) => {
          const files = pickedFromInput(event.target.files, false);
          event.target.value = ''; // the same file can be picked again after removing it
          report(files);
        }}
      />
      <input
        ref={folderRef}
        type="file"
        name="folder"
        multiple
        hidden
        data-testid="folder-input"
        tabIndex={-1}
        {...{ webkitdirectory: '' }}
        onChange={(event) => {
          const files = pickedFromInput(event.target.files, true);
          event.target.value = '';
          report(files);
        }}
      />
      <div
        className={
          compact ? 'grid w-full grid-cols-2 gap-2' : 'flex flex-wrap justify-center gap-2'
        }
      >
        <Button
          id={buttonId}
          type="button"
          variant={phone && !filled ? 'default' : 'outline'}
          disabled={disabled}
          aria-describedby={describedBy}
          onClick={() => choose('files')}
        >
          {compact ? <Plus aria-hidden="true" /> : <FileUp aria-hidden="true" />}
          {compact ? t('transfers.new.moreFiles') : t('transfers.new.chooseFiles')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          aria-describedby={describedBy}
          onClick={() => choose('folder')}
        >
          <FolderUp aria-hidden="true" />
          {compact ? t('transfers.new.moreFolder') : t('transfers.new.chooseFolder')}
        </Button>
      </div>
      {unreadable.length > 0 ? (
        <p role="alert" className="text-destructive w-full text-sm break-words">
          {t('transfers.new.unreadable', { count: unreadable.length })}{' '}
          {unreadable.slice(0, MAX_LISTED).join(', ')}
          {unreadable.length > MAX_LISTED ? '…' : ''}
        </p>
      ) : null}
    </div>
  );
}
