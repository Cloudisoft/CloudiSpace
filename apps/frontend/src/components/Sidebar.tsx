import { useState, useRef, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Settings, User as UserIcon } from 'lucide-react';
import clsx from 'clsx';
import { NAV_GROUPS } from '../lib/navigation';
import { roleName } from '../lib/format';
import { Brand } from './Brand';
import { useAuth } from '../hooks/useAuth';

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  const { me, signOut, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const initial = (me?.user.full_name || me?.user.email || '?').trim().charAt(0).toUpperCase();
  const roleLabel = me?.roles[0] ? roleName(me.roles[0].name) : '';

  return (
    <>
    {open && <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 bg-navy-950/60 lg:hidden" onClick={onClose} />}
    <aside
      onClick={(e) => (e.target as HTMLElement).closest('a') && onClose()}
      className={clsx(
        'fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-shrink-0 flex-col transition-transform lg:static lg:visible lg:translate-x-0',
        !open && 'invisible -translate-x-full',
        'border-r border-white/10 bg-navy-900 text-white',
      )}
    >
      <div className="relative overflow-hidden px-5 pb-7 pt-5">
        <div aria-hidden="true" className="absolute left-1/2 top-full h-[600px] w-[600px] -translate-x-1/2 -translate-y-3 rounded-full border-t border-gold-300 bg-navy-900 shadow-[0_-1px_10px_#F26B2A,0_-6px_34px_#6D45D9]" />
        <Brand className="relative text-[1.45rem]" />
      </div>

      <nav className="scroll-fast flex-1 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((item) => !item.permissions || item.permissions.some(hasPermission));
          if (items.length === 0) return null;
          return (
            <div key={group.label} className="mb-5">
              {group.label && <p className="mb-1.5 px-3 text-xs font-medium text-ink-400">{group.label}</p>}
              <ul className="space-y-0.5">
                {items.map((item) => (
                  <li key={item.id}>
                    <NavLink
                      to={item.path}
                      className={({ isActive }) =>
                        clsx(
                          'flex select-none items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors duration-100',
                          isActive ? 'bg-white/10 font-semibold text-white [&_svg]:text-gold-400' : 'text-ink-300 hover:bg-white/10 hover:text-white',
                        )
                      }
                    >
                      <item.icon className="h-4 w-4 flex-shrink-0" strokeWidth={2} />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="relative border-t border-white/10 p-3" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors duration-100 hover:bg-white/10"
        >
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-gold-500 text-sm font-semibold text-navy-900">
            {initial}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">
              {me?.user.full_name || me?.user.email || 'Loading...'}
            </p>
            <p className="truncate text-xs capitalize text-ink-300">{roleLabel.toLowerCase()}</p>
          </div>
          <ChevronDown className="h-4 w-4 flex-shrink-0 text-ink-300" />
        </button>

        {menuOpen && (
          <div className="absolute bottom-full left-3 right-3 mb-2 overflow-hidden rounded-md border border-ink-200 bg-white shadow-lg">
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 hover:bg-ink-100"
              onClick={() => {
                setMenuOpen(false);
                navigate('/settings/profile');
              }}
            >
              <UserIcon className="h-4 w-4" /> Profile
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 hover:bg-ink-100"
              onClick={() => {
                setMenuOpen(false);
                navigate('/settings');
              }}
            >
              <Settings className="h-4 w-4" /> Settings
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-ink-200 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
              onClick={async () => {
                setMenuOpen(false);
                await signOut();
                navigate('/login');
              }}
            >
              <LogOut className="h-4 w-4" /> Logout
            </button>
          </div>
        )}
      </div>
    </aside>
    </>
  );
}
