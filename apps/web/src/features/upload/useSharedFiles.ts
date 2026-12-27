import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { pickedFromInput } from './folders';
import { SHARED_PARAM, clearSharedFiles, takeSharedFiles } from './shared-files';
import type { PickedFile } from './types';

/**
 * Hands the files of Android's Share menu to the send page, once it is `ready` for them.
 * Returns true when a share arrived without its files.
 */
export function useSharedFiles(ready: boolean, onFiles: (files: PickedFile[]) => void): boolean {
  const [params, setParams] = useSearchParams();
  const [failed, setFailed] = useState(false);
  const taken = useRef(false);

  useEffect(() => {
    // Reading removes the files: only once, also when React runs the effect twice.
    if (!ready || taken.current) return;
    taken.current = true;
    if (!params.has(SHARED_PARAM)) {
      void clearSharedFiles();
      return;
    }
    void takeSharedFiles().then((files) => {
      if (files.length > 0) onFiles(pickedFromInput(files, false));
      setFailed(files.length === 0);
      // A reload must not look for files that are no longer there.
      setParams({}, { replace: true });
    });
  }, [ready, params, setParams, onFiles]);

  return failed;
}
