import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LEAD_SOURCES, type FollowUpPlan, type ImportResult } from '@cloudios/shared';
import { Modal, selectClass } from '../../../components/kit';
import { Alert, Button, Input, Label } from '../../../components/ui';
import { toQuery, useBusiness, usePeople } from '../../../hooks/useBusiness';
import { api, describeApiError } from '../../../lib/apiClient';
import { count, words } from '../../../lib/format';

/** First shows what a file would bring in, then brings it in. */
export function ImportLeads({ onClose }: { onClose: () => void }): JSX.Element {
  const { options } = usePeople();
  const plans = useBusiness<FollowUpPlan[]>('/business/follow-up-plans');
  const client = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [set, setSet] = useState({ source: 'other', currency: 'USD', owner_id: '', plan_id: '' });
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (commit: boolean) => {
    if (!file) return setError('Choose a file.');
    setBusy(true); setError(null);
    try {
      setResult(await api.upload<ImportResult>(`/business/crm/import${toQuery({ ...set, currency: set.currency.toUpperCase(), commit: commit ? '1' : null })}`, file));
    } catch (e) { setError(describeApiError(e)); }
    if (commit) void client.invalidateQueries({ queryKey: ['business'] });
    setBusy(false);
  };
  // What was checked no longer holds once something changes.
  const change = (key: keyof typeof set) => (e: { target: { value: string } }) => { setSet({ ...set, [key]: e.target.value }); setResult(null); };
  const select = (key: keyof typeof set, label: string, none: string | null, list: { value: string; label: string }[]) => (
    <div><Label htmlFor={`import-${key}`}>{label}</Label><select id={`import-${key}`} className={selectClass} value={set[key]} onChange={change(key)}>{none && <option value="">{none}</option>}{list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
  );
  if (result?.created) {
    return <Modal title="Import leads" onClose={onClose}><Alert variant="success">{count(result.created, 'lead was', 'leads were')} imported.</Alert><div className="mt-5 flex justify-end"><Button onClick={onClose}>Done</Button></div></Modal>;
  }
  return (
    <Modal title="Import leads" onClose={onClose} wide>
      <p className="mb-4 text-sm text-ink-600">Export your contacts or deals from HubSpot, another CRM or a spreadsheet as CSV. The first line has to hold the column names. Leads you already have are skipped.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label htmlFor="import-file">CSV file</Label><input id="import-file" type="file" accept=".csv,text/csv" className="block w-full text-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} /></div>
        {select('owner_id', 'Owner', 'Nobody yet', options)}
        {select('plan_id', 'Follow-up plan', 'None', (plans.data ?? []).map((p) => ({ value: p.id, label: p.name })))}
        {select('source', 'Source, if the file has none', null, LEAD_SOURCES.map((s) => ({ value: s, label: words(s) })))}
        <div><Label htmlFor="import-currency">Currency, if the file has none</Label><Input id="import-currency" maxLength={3} value={set.currency} onChange={change('currency')} /></div>
      </div>
      {result && (
        <div className="mt-5 space-y-3 rounded-md bg-ink-50 p-4 text-sm text-ink-800" role="status">
          <p className="font-semibold">{count(result.ready, 'new lead')}, {result.duplicates} already there or twice in the file, {result.failed} with a mistake</p>
          <p>Used columns: {result.columns.filter((c) => c.field).map((c) => c.header).join(', ')}.{result.columns.some((c) => !c.field) && ` Left out: ${result.columns.filter((c) => !c.field).map((c) => c.header).join(', ')}.`}</p>
          {result.sample.length > 0 && <ul className="list-disc pl-5">{result.sample.map((l, i) => <li key={i}>{[l.contact_name, l.company, l.email, l.phone, l.value && `${l.value} ${l.currency}`].filter(Boolean).join(', ')}</li>)}</ul>}
          {result.errors.length > 0 && <ul className="text-red-700">{result.errors.slice(0, 8).map((e) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul>}
        </div>
      )}
      {error && <div className="mt-4" role="alert"><Alert>{error}</Alert></div>}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        {result && result.ready > 0 ? <Button disabled={busy} onClick={() => run(true)}>Import {count(result.ready, 'lead')}</Button> : <Button disabled={busy} onClick={() => run(false)}>Check file</Button>}
      </div>
    </Modal>
  );
}
