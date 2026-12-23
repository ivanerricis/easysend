import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';

/**
 * Asks before leaving the page of a running upload: leaving stops it (see `useUploadSession`).
 * Closing the tab is covered by `beforeunload` there.
 */
export function LeaveUploadGuard({ active }: { active: boolean }) {
  const { t } = useTranslation();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      active && currentLocation.pathname !== nextLocation.pathname,
  );

  // The dialog also closes after a confirmation: resetting then would undo `proceed`, which for the
  // back button is still waiting for the browser.
  const leaving = useRef(false);

  // The upload ended while the question was open: stay, the result is on this page.
  useEffect(() => {
    if (!active && blocker.state === 'blocked') blocker.reset();
  }, [active, blocker]);

  return (
    <ConfirmDialog
      open={active && blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open && !leaving.current && blocker.state === 'blocked') blocker.reset();
      }}
      title={t('transfers.progress.leaveTitle')}
      description={t('transfers.progress.leaveDescription')}
      confirmLabel={t('transfers.progress.leaveConfirm')}
      cancelLabel={t('transfers.progress.leaveStay')}
      destructive
      onConfirm={() => {
        leaving.current = true;
        blocker.proceed?.();
      }}
    />
  );
}
