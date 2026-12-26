import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { useAuth } from '../../hooks/useAuth';

const TABS = [
  { path: '/settings/organization', label: 'Organization', permission: 'settings.manage' },
  { path: '/settings/profile', label: 'Profile', permission: null },
  { path: '/settings/security', label: 'Security', permission: null },
  { path: '/settings/users', label: 'Users', permission: 'users.manage' },
  { path: '/settings/roles', label: 'Roles', permission: 'roles.manage' },
  { path: '/settings/compliance', label: 'Compliance', permission: 'leads.view' },
  { path: '/settings/integrations', label: 'Integrations', permission: 'agents.manage' },
  { path: '/settings/webhook-events', label: 'Webhook Events', permission: 'webhooks.manage' },
  { path: '/settings/exports', label: 'Export History', permission: 'leads.view' },
  { path: '/settings/system-health', label: 'System Health', permission: 'settings.manage' },
];

export function SettingsLayout(): JSX.Element {
  const { hasPermission } = useAuth();
  const { pathname } = useLocation();
  const visibleTabs = TABS.filter((t) => !t.permission || hasPermission(t.permission));
  const current = TABS.find((t) => pathname.startsWith(t.path));
  if (!current || !visibleTabs.includes(current)) return <Navigate to={visibleTabs[0]!.path} replace />;

  return (
    <div>
      <h1 className="text-2xl font-semibold text-ink-900">Settings</h1>
      <div className="mt-6 flex gap-6 overflow-x-auto border-b border-ink-200">
        {visibleTabs.map((tab) => (
          <NavLink
            key={tab.path}
            to={tab.path}
            className={({ isActive }) =>
              clsx(
                'whitespace-nowrap border-b-2 pb-3 text-sm font-medium transition-colors',
                isActive ? 'border-gold-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-800',
              )
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </div>
      <div className="mt-6">
        <Outlet />
      </div>
    </div>
  );
}
