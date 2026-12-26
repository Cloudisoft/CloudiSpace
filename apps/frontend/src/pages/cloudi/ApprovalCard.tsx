import { useState } from 'react';
import type { CloudiApproval } from '@cloudios/shared';
import { Status } from '../../components/kit';
import { Alert, Button, Card } from '../../components/ui';
import { usePeople, useSave } from '../../hooks/useBusiness';
import { describeApiError } from '../../lib/apiClient';
import { dateTime, words } from '../../lib/format';

/** An action Cloudi wants to take, with everything it would send. */
export function ApprovalCard({ approval: a }: { approval: CloudiApproval }): JSX.Element {
  const save = useSave();
  const { nameOf } = usePeople();
  const [error, setError] = useState<string | null>(null);
  const decide = (approve: boolean) => { setError(null); save.mutateAsync({ path: `/cloudi/approvals/${a.id}/decide`, body: { approve } }).catch((e) => setError(describeApiError(e))); };
  return (
    <Card className="!p-4">
      <div className="flex items-start justify-between gap-3"><p className="text-sm font-medium text-ink-900">{a.summary}</p>{a.status !== 'pending' && <Status value={a.status} />}</div>
      <p className="mt-0.5 text-xs text-ink-500">{[nameOf(a.requested_by) && `Asked for by ${nameOf(a.requested_by)}`, dateTime(a.created_at)].filter(Boolean).join(', ')}</p>
      <dl className="mt-3 space-y-1.5 border-t border-ink-100 pt-3 text-sm">
        {Object.entries(a.input).filter(([, v]) => v !== null && v !== '').map(([key, value]) => (
          <div key={key} className="grid grid-cols-[8rem_1fr] gap-3"><dt className="text-ink-500">{words(key)}</dt><dd className="whitespace-pre-wrap break-words text-ink-900">{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd></div>
        ))}
      </dl>
      {(error || a.error) && <div className="mt-3" role="alert"><Alert>{error ?? a.error}</Alert></div>}
      {a.status === 'pending' && <div className="mt-4 flex gap-2"><Button onClick={() => decide(true)} disabled={save.isPending}>Approve</Button><Button variant="secondary" onClick={() => decide(false)} disabled={save.isPending}>Reject</Button></div>}
    </Card>
  );
}
