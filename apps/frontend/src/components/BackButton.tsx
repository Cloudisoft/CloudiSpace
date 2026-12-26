import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

const FIRST = 'cs:first-page';
/** After signing in, "back" must not lead to the sign-in page. */
export const forgetFirstPage = (): void => sessionStorage.removeItem(FIRST);

/** One page back, but never out of the app. Without an earlier page it leads to the dashboard. */
export function BackButton(): JSX.Element {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // React Router numbers the pages of this tab.
  const here = (window.history.state as { idx?: number } | null)?.idx ?? 0;
  const saved = sessionStorage.getItem(FIRST);
  const first = saved === null || Number(saved) > here ? here : Number(saved);
  if (String(first) !== saved) sessionStorage.setItem(FIRST, String(first));
  const canGoBack = here > first;
  return (
    <button
      type="button" aria-label="Back" title="Back" disabled={!canGoBack && pathname === '/dashboard'}
      onClick={() => (canGoBack ? navigate(-1) : navigate('/dashboard'))}
      className="flex flex-shrink-0 items-center gap-1.5 rounded-md p-2 text-sm font-medium text-white hover:bg-white/10 disabled:pointer-events-none disabled:opacity-40 sm:pr-3"
    >
      <ArrowLeft className="h-5 w-5" /><span className="hidden sm:inline">Back</span>
    </button>
  );
}
