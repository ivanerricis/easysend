import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { pickedFromInput } from './folders';
import { SHARED_PARAM, clearSharedFiles, takeSharedFiles, type SharedFiles } from './shared-files';
import type { PickedFile } from './types';

/**
 * Hands the files of Android's Share menu to the send page, once it is `ready` for them.
 * `failed`: a share arrived without its files. `discard` deletes their copies on the phone, which
 * also happens when the page goes away.
 */
export function useSharedFiles(ready: boolean, onFiles: (files: PickedFile[]) => void) {
  const [params, setParams] = useSearchParams();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const shared = useRef<SharedFiles | null>(null);

  const discard = useCallback(() => {
    shared.current?.discard();
    shared.current = null;
  }, []);
  useEffect(() => discard, [discard]);

  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    const id = params.get(SHARED_PARAM);
    void (async () => {
      if (id !== null) {
        const found = await takeSharedFiles(id);
        shared.current = found;
        if (found) onFiles(pickedFromInput(found.files, false));
        else setFailed(true);
        // A reload must not look for files that are no longer there.
        setParams({}, { replace: true });
      }
      await clearSharedFiles();
    })();
  }, [ready, params, setParams, onFiles]);

  return { failed, discard };
}
