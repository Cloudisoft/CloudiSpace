import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { selectClass } from '../../components/kit';
import { Button, Card } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { dateTime } from '../../lib/format';
import { CloudiChat } from './CloudiChat';

export function CloudiPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const current = params.get('c');
  const open = (id: string | null) => setParams(id ? { c: id } : {});
  const list = useBusiness<{ id: string; title: string; updated_at: string }[]>('/cloudi/conversations', { page_size: 100 });
  return (
    <div className="flex h-[calc(100dvh-7rem)] flex-col gap-4 lg:flex-row">
      <div className="flex flex-shrink-0 gap-2 lg:w-60 lg:flex-col">
        <Button variant="secondary" onClick={() => open(null)}><Plus className="h-4 w-4" /> New chat</Button>
        <select aria-label="Earlier chats" className={`${selectClass} lg:hidden`} value={current ?? ''} onChange={(e) => open(e.target.value || null)}>
          <option value="">Earlier chats</option>{list.data?.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <ul className="hidden min-h-0 flex-1 space-y-0.5 overflow-y-auto lg:block">
          {list.data?.map((c) => (
            <li key={c.id}><button type="button" aria-current={c.id === current} className={`w-full rounded-md px-3 py-2 text-left ${c.id === current ? 'bg-ink-200' : 'hover:bg-ink-100'}`} onClick={() => open(c.id)}><span className="block truncate text-sm text-ink-900">{c.title}</span><span className="text-xs text-ink-500">{dateTime(c.updated_at)}</span></button></li>
          ))}
        </ul>
      </div>
      <Card className="min-h-0 min-w-0 flex-1 !p-0"><h1 className="sr-only">Cloudi</h1><CloudiChat key={current ?? 'new'} conversationId={current} onConversation={open} /></Card>
    </div>
  );
}
