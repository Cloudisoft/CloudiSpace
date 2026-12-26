import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, Menu, Search, Sparkles } from 'lucide-react';
import type { AttentionItem, SearchHit } from '@cloudios/shared';
import { useAuth } from '../hooks/useAuth';
import { api } from '../lib/apiClient';
import { dateTime, day, words } from '../lib/format';
import { BackButton } from './BackButton';
import { CloudiPanel } from '../pages/cloudi/CloudiChat';

const KIND: Record<AttentionItem['kind'], string> = {
  approval: 'Cloudi waits for your approval', task_assigned: 'Task assigned to you', task_overdue: 'Task overdue', follow_up: 'Follow-up due', leave: 'Leave request to decide', invoice_overdue: 'Invoice overdue',
};

export function TopBar({ onMenu }: { onMenu: () => void }): JSX.Element {
  const { hasPermission, me } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState<'search' | 'bell' | null>(null);
  const [cloudi, setCloudi] = useState(false);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(null); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const hits = useQuery({ queryKey: ['business', 'search', term], queryFn: () => api.get<SearchHit[]>(`/business/search?q=${encodeURIComponent(term)}`), enabled: term.length >= 2 });
  const attention = useQuery({ queryKey: ['business', 'attention'], queryFn: () => api.get<AttentionItem[]>('/business/attention'), enabled: !!me, refetchInterval: 60_000 });
  const count = attention.data?.length ?? 0;
  const go = (path: string) => { setOpen(null); setText(''); navigate(path); };

  return (
    <header
      ref={root} onKeyDown={(e) => e.key === 'Escape' && setOpen(null)}
      className="relative z-20 flex h-14 flex-shrink-0 items-center gap-2 border-b border-white/10 bg-navy-900 px-4 text-white sm:gap-3 sm:px-8"
    >
      <button type="button" aria-label="Open menu" className="rounded p-2 text-ink-300 hover:bg-white/10 lg:hidden" onClick={onMenu}><Menu className="h-5 w-5" /></button>
      <BackButton />
      <div className="relative min-w-0 max-w-md flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-300" />
        <input
          type="search" aria-label="Search" placeholder="Search" value={text}
          onChange={(e) => { setText(e.target.value); setOpen('search'); }} onFocus={() => setOpen('search')}
          className="w-full rounded-md border border-white/15 bg-white/10 py-1.5 pl-9 pr-3 text-sm text-white placeholder:text-ink-300 focus:border-gold-500 focus:outline-none"
        />
        {open === 'search' && term.length >= 2 && (
          <div className="absolute left-0 right-0 top-full mt-1 max-h-96 overflow-y-auto rounded-md border border-ink-200 bg-white py-1 text-ink-900 shadow-lg">
            {hits.isError && <p className="px-3 py-2 text-sm text-red-700">Search failed. Try again.</p>}
            {hits.isLoading && <p className="px-3 py-2 text-sm text-ink-500">Searching…</p>}
            {hits.data?.length === 0 && <p className="px-3 py-2 text-sm text-ink-500">Nothing found for “{term}”.</p>}
            {hits.data?.map((hit) => (
              <button key={hit.kind + hit.id} type="button" className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left hover:bg-ink-50" onClick={() => go(hit.path)}>
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{hit.title}</span><span className="block truncate text-xs text-ink-500">{hit.subtitle}</span></span>
                <span className="text-xs text-ink-400">{words(hit.kind)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <div className="relative">
          <button
            type="button" aria-expanded={open === 'bell'} aria-label={count ? `${count} things need your attention` : 'Nothing needs your attention'}
            className="relative rounded p-2 text-ink-300 hover:bg-white/10 hover:text-white" onClick={() => setOpen(open === 'bell' ? null : 'bell')}
          >
            <Bell className="h-5 w-5" />
            {count > 0 && <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-gold-500 px-1 text-center text-[10px] font-bold leading-4 text-navy-900">{count > 99 ? '99+' : count}</span>}
          </button>
          {open === 'bell' && (
            <div className="absolute right-0 top-full mt-1 max-h-[70vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-ink-200 bg-white py-1 text-ink-900 shadow-lg">
              {count === 0 && <p className="px-3 py-4 text-center text-sm text-ink-500">{attention.isError ? 'Could not load this list.' : 'Nothing needs your attention.'}</p>}
              {attention.data?.map((item) => (
                <Link key={item.kind + item.id} to={item.path} className="block px-3 py-2 hover:bg-ink-50" onClick={() => setOpen(null)}>
                  <span className="block truncate text-sm font-medium">{item.title}</span>
                  <span className="block text-xs text-ink-500">{KIND[item.kind]}{item.when && ` · ${item.when.length === 10 ? day(item.when) : dateTime(item.when)}`}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
        {hasPermission('cloudi.use') && (
          <button
            type="button" onClick={() => setCloudi(true)}
            className="flex items-center gap-2 rounded-md bg-gradient-to-r from-flame-500 to-gold-500 px-3 py-1.5 text-sm font-semibold text-navy-950 hover:brightness-105"
          >
            <Sparkles className="h-4 w-4" /><span className="hidden sm:inline">Ask Cloudi</span>
          </button>
        )}
      </div>
      {cloudi && <CloudiPanel onClose={() => setCloudi(false)} />}
    </header>
  );
}
