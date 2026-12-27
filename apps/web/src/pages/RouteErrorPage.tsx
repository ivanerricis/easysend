import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';

/**
 * Shown by the router when a page fails to load or to render. It replaces the whole tree, layouts
 * included, so it uses only what the root providers give. Both ways out load the app again.
 */
export default function RouteErrorPage() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-12">
      <PageHeader
        title={t('common.crash.title')}
        description={<span role="alert">{t('common.crash.description')}</span>}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => window.location.reload()}>
          {t('common.crash.reload')}
        </Button>
        <Button asChild variant="outline">
          <a href="/">{t('common.notFound.home')}</a>
        </Button>
      </div>
    </main>
  );
}
