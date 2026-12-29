import type { CreateSubmissionRequest } from '@easysend/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useParams } from 'react-router';
import { queryKeys } from '@/app/query';
import { PageHeader } from '@/components/common/PageHeader';
import { RequestId } from '@/components/common/RequestId';
import { LoadingState } from '@/components/common/States';
import { UnlockCard } from '@/components/common/UnlockCard';
import { PublicCard } from '@/components/layout/PublicLayout';
import { Button } from '@/components/ui/button';
import { useNativeUploadSession } from '@/features/upload/useNativeUploadSession';
import { nativeAppForRequests } from '@/lib/native-app';
import { isApiError } from '@/lib/api/client';
import { getRequestInfo, unlockRequest } from '@/lib/api/submissions';
import { formatDateTime, formatRelative } from '@/lib/format';
import { SubmitUpload, SubmitView } from './SubmitView';

function errorStateKey(error: unknown): string {
  if (!isApiError(error)) return 'generic';
  switch (error.code) {
    case 'REQUEST_NOT_FOUND':
      return 'notFound';
    case 'REQUEST_EXPIRED':
      return 'expired';
    case 'REQUEST_REVOKED':
      return 'revoked';
    case 'REQUEST_SUSPENDED':
      return 'suspended';
    case 'REQUEST_FULL':
      return 'full';
    case 'RATE_LIMITED':
      return 'rateLimited';
    default:
      return 'generic';
  }
}

/** The link may still be good: the same question can get another answer later. */
function isTemporary(error: unknown): boolean {
  return ['rateLimited', 'generic'].includes(errorStateKey(error));
}

/** Full-page state with its own h1 (not found, expired, revoked, suspended, full, rate limit, generic). */
function ErrorView({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  const key = errorStateKey(error);
  const retryable = isTemporary(error);
  const requestId = isApiError(error) ? error.requestId : undefined;
  return (
    <PublicCard width="default">
      <PageHeader title={t(`submit.states.${key}.title`)} />
      <p className="text-muted-foreground text-sm">{t(`submit.states.${key}.description`)}</p>
      {key === 'generic' ? <RequestId requestId={requestId} className="mt-3" /> : null}
      {retryable ? (
        <Button type="button" variant="outline" className="mt-6" onClick={onRetry}>
          {t('common.actions.retry')}
        </Button>
      ) : null}
    </PublicCard>
  );
}

/** Public page of an upload request: anyone with the link can send files to its owner. */
export default function SubmitPage() {
  const { t, i18n } = useTranslation();
  const { token = '' } = useParams();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: queryKeys.submitRequest(token),
    queryFn: ({ signal }) => getRequestInfo(token, signal),
    enabled: token !== '',
    retry: false,
    staleTime: 0,
    // An answer that arrives by itself could replace a running upload or its confirmation.
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  const refetch = () => queryClient.invalidateQueries({ queryKey: queryKeys.submitRequest(token) });

  // Here and not in the form: the upload of the app outlives the page, and the link may be locked,
  // full or closed when the person comes back to see how it went.
  const [app] = useState(nativeAppForRequests);
  const native = useNativeUploadSession<CreateSubmissionRequest>(app, {
    request: token,
    // The link may be closed: the page says it once the error is dismissed.
    onEvent: (event) => {
      if (event.type === 'error') void refetch();
    },
  });
  const uploading = native.state.phase !== 'idle';

  if (uploading && query.data?.locked !== false) {
    return (
      <PublicCard width="wide">
        <PageHeader title={t('submit.title')} className="mb-4" />
        <SubmitUpload session={native} app={app} onMore={() => void refetch()} />
      </PublicCard>
    );
  }

  // Reading an open request again can fail for a moment: the upload on the page must stay visible.
  const isOpen = query.data?.locked === false;
  if (query.isError && !uploading && !(isOpen && isTemporary(query.error))) {
    return <ErrorView error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (!query.data) {
    return (
      <PublicCard width="default">
        <PageHeader title={t('submit.title')} />
        <LoadingState label={t('submit.loading')} variant="skeleton" />
      </PublicCard>
    );
  }
  if (query.data.locked) {
    const { expiresAt } = query.data;
    return (
      <UnlockCard
        title={t('submit.locked.title')}
        description={t('submit.locked.description')}
        expiresLabel={
          expiresAt === null
            ? t('submit.expiresNever')
            : t('submit.expires', {
                date: formatDateTime(expiresAt, i18n.language),
                relative: formatRelative(expiresAt, i18n.language),
              })
        }
        unlock={(password) => unlockRequest(token, { password })}
        onUnlocked={refetch}
      />
    );
  }
  return <SubmitView token={token} info={query.data} app={app} native={native} />;
}
