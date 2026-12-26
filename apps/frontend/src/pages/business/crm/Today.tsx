import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import type { TodayItem, TodayList } from '@cloudios/shared';
import { Empty, Loaded, Status } from '../../../components/kit';
import { useAuth } from '../../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../../hooks/useBusiness';
import { amount, day, span } from '../../../lib/format';
import { ContactButtons } from './contact';

const why = ({ reason, since }: TodayItem): string => {
  const ago = span((Date.now() - Date.parse(since)) / 1000);
  switch (reason) {
    case 'unassigned': return `Nobody has this lead, for ${ago}`;
    case 'new': return `New, waiting for a first contact for ${ago}`;
    case 'follow_up': return `Follow-up due ${ago} ago`;
    case 'close_date': return `Expected to close on ${day(since)}, still open`;
    case 'plan_done': return 'The follow-up plan ran out without an answer. Try something else or close it.';
    case 'no_next_step': return `No next step, quiet for ${ago}`;
  }
};

/** Whom to contact now, the most worthwhile first. */
export function Today({ owner }: { owner: string }): JSX.Element {
  const { hasPermission } = useAuth();
  const { options, nameOf } = usePeople();
  const save = useSave();
  const list = useBusiness<TodayList>('/business/crm/today', { owner_id: owner });
  return (
    <Loaded query={list}>
      {({ items, total }) => items.length === 0 ? (
        <Empty icon={CheckCircle2} title="Nobody is waiting" text="New leads and due follow-ups show up here." />
      ) : (
        <>
          <p className="mb-3 text-sm text-ink-500">
            {total === 1 ? '1 lead needs someone' : `${total} leads need someone`}{total > items.length && `, the first ${items.length} are shown`}. Sorted by urgency, chance of winning and value.
          </p>
          <ol className="divide-y divide-ink-100 overflow-hidden rounded-lg border border-ink-200 bg-white">
            {items.map((item) => (
              <li key={item.lead.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4">
                <div className="min-w-0 flex-1 basis-72">
                  <Link to={`/crm/${item.lead.id}`} className="font-medium text-ink-900 hover:underline">{item.lead.title}</Link>
                  <p className="truncate text-sm text-ink-500">{[item.lead.contact_name, item.lead.company !== item.lead.title && item.lead.company, owner && nameOf(item.lead.owner_id)].filter(Boolean).join(', ')}</p>
                  <p className={`mt-1 text-sm ${['new', 'unassigned', 'follow_up'].includes(item.reason) ? 'font-medium text-red-700' : 'text-ink-700'}`}>{why(item)}</p>
                </div>
                <div className="w-36 text-sm">
                  <p className="font-semibold tabular-nums text-ink-900">{item.lead.value ? amount(item.lead.value, item.lead.currency) : 'No value yet'}</p>
                  <p className="text-xs text-ink-500">{Math.round(item.odds * 100)}% chance</p>
                  <div className="mt-1"><Status value={item.lead.stage} /></div>
                </div>
                <div className="flex flex-wrap gap-2 md:w-80 md:justify-end">
                  {!item.lead.owner_id && hasPermission('crm.assign') ? (
                    <select aria-label={`Give ${item.lead.title} to`} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-sm" value="" disabled={save.isPending}
                      onChange={(e) => save.mutate({ method: 'patch', path: `/business/crm-leads/${item.lead.id}`, body: { owner_id: e.target.value } })}>
                      <option value="">Give to</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : <ContactButtons lead={item.lead} step={item.step} compact />}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </Loaded>
  );
}
