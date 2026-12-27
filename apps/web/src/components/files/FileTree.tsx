import { ChevronDown, Folder } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  TREE_EXPAND_LIMIT,
  buildFileTree,
  type FolderNode,
  type TreeFile,
} from './tree';

interface FileTreeProps<T extends TreeFile & { id: string }> {
  files: readonly T[];
  /**
   * Content of the row of one file (name, size, actions); the tree wraps it in a list item.
   * `folder` is its sub-folder, to write in the row.
   */
  renderFile: (file: T, folder?: string) => ReactNode;
  /** Class names of a file row. */
  fileRowClassName?: string;
  /** Expand every folder at first (default: only when there are at most 50 files). */
  defaultOpen?: boolean;
  className?: string;
}

/** Every file below a folder, with its path from there (sub-folders after the files). */
function flatten<T extends TreeFile>(
  folder: FolderNode<T>,
  root = folder.path,
): { file: T; folder: string }[] {
  const own = folder.children.flatMap((node) =>
    node.type === 'file' ? [{ file: node.file, folder: folder.path.slice(root.length + 1) }] : [],
  );
  const below = folder.children.flatMap((node) =>
    node.type === 'folder' ? flatten(node, root) : [],
  );
  return [...own, ...below];
}

/**
 * Files grouped by folder path in collapsible folders. Folder rows show the number of files and
 * their total size; file rows come from `renderFile` so each page keeps its own actions. Only
 * the first level folds: deeper folders are a path in the row, which stays readable at any width.
 */
export function FileTree<T extends TreeFile & { id: string }>({
  files,
  renderFile,
  fileRowClassName,
  defaultOpen,
  className,
}: FileTreeProps<T>) {
  const { t, i18n } = useTranslation();
  const tree = useMemo(() => buildFileTree(files), [files]);
  const open = defaultOpen ?? files.length <= TREE_EXPAND_LIMIT;

  return (
      <ul className={className}>
        {tree.map((node) =>
          node.type === 'file' ? (
            <li key={node.file.id} className={cn('border-b', fileRowClassName)}>
              {renderFile(node.file)}
            </li>
          ) : (
            <li key={`folder:${node.path}`}>
              <Collapsible defaultOpen={open} className="group/folder">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    data-testid="folder-row"
                    className="flex hover:bg-muted/40 min-h-13 w-full items-center gap-3 border-b py-2 text-left"
                  >
                    <Folder aria-hidden="true" className="size-5 shrink-0" />
                    <span className="min-w-0 flex-1 text-base font-semibold md:text-[0.9375rem] [overflow-wrap:anywhere]">
                      {node.name}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-sm">
                      {t('common.units.files', { count: node.fileCount })} ·{' '}
                      {formatBytes(node.totalBytes, i18n.language)}
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className="size-4.5 shrink-0 transition-transform group-data-[state=open]/folder:rotate-180 motion-reduce:transition-none"
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul className="pl-8">
                    {flatten(node).map(({ file, folder }) => (
                      <li key={file.id} className={cn('border-b', fileRowClassName)}>
                        {renderFile(file, folder)}
                      </li>
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            </li>
          ),
        )}
      </ul>
  );
}

  return renderNodes(tree, false);
}
