import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { CLIENT_ACCESS_LEVELS, type Client, type ClientAccess, type ClientAccessLevel } from '@cloudios/shared';
import { useBusiness, usePeople, useSave } from '../hooks/useBusiness';
import { describeApiError } from '../lib/apiClient';
import { Loaded, selectClass } from './kit';
import { Alert, Button } from './ui';

const LevelOptions = () => <>{CLIENT_ACCESS_LEVELS.map((l) => <option key={l.level} value={l.level}>{l.label}</option>)}</>;

/** Who was given access to one client, or which clients one person was given.
 * Only for people with the crm.share permission. */
export function ClientAccessList({ clientId, userId }: { clientId?: string; userId?: string }): JSX.Element {
  const access = useBusiness<ClientAccess[]>('/business/client-access', { client_id: clientId, user_id: userId, page_size: 500 });
  const clients = useBusiness<Client[]>('/business/clients', { page_size: 500 }, !clientId);
  const { options: people, nameOf } = usePeople();
  const save = useSave();
  const [picked, setPicked] = useState('');
  const [level, setLevel] = useState<ClientAccessLevel>('view');
  const [error, setError] = useState<string | null>(null);
  const act = async (change: Parameters<typeof save.mutateAsync>[0]) => {
    setError(null);
    try {
      await save.mutateAsync(change);
      return true;
    } catch (e) {
      setError(describeApiError(e));
      return false;
    }
  };
  const all = clientId ? people : (clients.data ?? []).map((c) => ({ value: c.id, label: c.name }));
  const free = all.filter((o) => !access.data?.some((a) => (clientId ? a.user_id : a.client_id) === o.value));
  const what = clientId ? 'person' : 'client';

  return (
    <div>
      <Loaded query={access} empty={<p className="text-sm text-ink-500">{clientId ? 'Nobody was given extra access yet.' : 'No single clients given yet.'}</p>}>
        {(rows) => (
          <ul className="divide-y divide-ink-100">
            {rows.map((a) => {
              const name = clientId ? nameOf(a.user_id) : a.clients.name;
              return (
                <li key={a.id} className="flex items-center gap-2 py-2 text-sm">
                  <span className="min-w-0 flex-1 break-words text-ink-900">{name}</span>
                  <select aria-label={`Access level of ${name}`} className={`${selectClass} !w-24`} value={a.level} disabled={save.isPending}
                    onChange={(e) => void act({ method: 'patch', path: `/business/client-access/${a.id}`, body: { level: e.target.value } })}><LevelOptions /></select>
                  <button type="button" aria-label={`Remove access of ${name}`} className="rounded p-2 text-ink-500 hover:bg-ink-100 hover:text-red-700" disabled={save.isPending}
                    onClick={() => void act({ method: 'delete', path: `/business/client-access/${a.id}` })}><Trash2 className="h-4 w-4" /></button>
                </li>
              );
            })}
          </ul>
        )}
      </Loaded>
      {error && <div className="mt-3" role="alert"><Alert>{error}</Alert></div>}
      <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
        e.preventDefault();
        if (await act({ path: '/business/client-access', body: { client_id: clientId ?? picked, user_id: userId ?? picked, level } })) setPicked('');
      }}>
        <select required aria-label={`Choose a ${what}`} className={`${selectClass} !w-auto min-w-0 flex-1`} value={picked} onChange={(e) => setPicked(e.target.value)}>
          <option value="">Choose a {what}</option>
          {free.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select aria-label="Access level" className={`${selectClass} !w-24`} value={level} onChange={(e) => setLevel(e.target.value as ClientAccessLevel)}><LevelOptions /></select>
        <Button type="submit" disabled={save.isPending}>Give access</Button>
      </form>
      <dl className="mt-4 space-y-1 text-xs text-ink-500">
        {CLIENT_ACCESS_LEVELS.map((l) => <div key={l.level}><dt className="inline font-medium text-ink-700">{l.label}:</dt> <dd className="inline">{l.description}.</dd></div>)}
      </dl>
    </div>
  );
}
