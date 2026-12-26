import { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Loader2, Lock } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { permissionsFor } from '../lib/navigation';
import { Empty } from './kit';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { LiveMonitorSocketProvider } from '../hooks/useLiveMonitor';
import { preloadAllPages } from '../lib/lazyPage';
import { ApplyEmailNotifier } from './ApplyEmailNotifier';

export function AppShell(): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const { me, hasPermission } = useAuth();
  const needed = permissionsFor(useLocation().pathname);
  const denied = Boolean(me && needed && !needed.some(hasPermission));
  useEffect(() => {
    preloadAllPages();
  }, []);

  return (
    // One shared live-call WebSocket for the whole authenticated app - see
    // useLiveMonitor.tsx's header comment. Every route under here can push-
    // invalidate CDR/Campaigns instantly on a call event, not only while
    // Live Monitor or Dashboard specifically happens to be mounted.
    <LiveMonitorSocketProvider>
      <div className="flex h-screen w-full overflow-hidden bg-ink-50">
        <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar onMenu={() => setMenuOpen(true)} />
          <main className="scroll-fast flex-1 overflow-y-auto">
            <div className="mx-auto max-w-7xl px-4 py-6 sm:px-8 sm:py-8">
              {/* Page-level boundary: a page whose code is still downloading
                  only shows a small spinner in the content area - the
                  sidebar never disappears behind App.tsx's full-screen
                  fallback on navigation. */}
              <Suspense
                fallback={
                  <div className="flex justify-center py-16">
                    <Loader2 className="h-5 w-5 animate-spin text-ink-400" />
                  </div>
                }
              >
                {denied ? <Empty icon={Lock} title="You don't have access to this page" text="Ask an administrator if you need it for your work." /> : <Outlet />}
              </Suspense>
            </div>
          </main>
        </div>
        <ApplyEmailNotifier />
      </div>
    </LiveMonitorSocketProvider>
  );
}
