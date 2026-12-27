import { useTranslation } from 'react-i18next';
import { useSession } from '@/app/providers/SessionProvider';
import { notifyError } from '@/lib/toast';

/** Logs out and reports a failure; `RequireAuth` alone goes to the login (two redirects bounce). */
export function useLogout(): () => Promise<void> {
  const { t } = useTranslation();
  const { logout } = useSession();
  return async () => {
    try {
      await logout();
    } catch {
      notifyError(t('common.userMenu.logoutFailed'));
    }
  };
}
