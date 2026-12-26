import { useState } from 'react';
import type { CrmResults, ResultRow } from '@cloudios/shared';
import { Loaded, selectClass, Table } from '../../../components/kit';
import { useBusiness, usePeople } from '../../../hooks/useBusiness';
import { amount, count, isoDay, money, monthName, span, words } from '../../../lib/format';

const Section = ({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) => (
  <section><h2 className="text-base font-semibold text-ink-900">{title}</h2>{note && <p className="mt-0.5 max-w-3xl text-sm text-ink-500">{note}</p>}<div className="mt-3">{children}</div></section>
);
const rate = (r: ResultRow) => (r.won + r.lost > 0 ? `${Math.round((100 * r.won) / (r.won + r.lost))}%` : 'None decided');

export function Results(): JSX.Element {
  const [days, setDays] = useState('30');
  const { nameOf } = usePeople();
  const query = useBusiness<CrmResults>('/business/crm/results', { from: isoDay(new Date(Date.now() - (Number(days) - 1) * 86_400_000)), to: isoDay() });
  const table = (rows: ResultRow[], label: string, name: (r: ResultRow) => string) => (
    <Table rows={rows.map((r) => ({ ...r, id: r.key ?? 'none' }))} columns={[
      { label, cell: name }, { label: 'New', right: true, cell: (r) => r.new }, { label: 'Won', right: true, cell: (r) => r.won }, { label: 'Lost', right: true, cell: (r) => r.lost },
      { label: 'Win rate', right: true, cell: rate }, { label: 'Won value', right: true, cell: (r) => money(r.value) },
      { label: 'Time to first contact', right: true, cell: (r) => (r.response_seconds === null ? 'None yet' : span(r.response_seconds)) },
      { label: 'Open, never contacted', right: true, cell: (r) => <span className={r.waiting ? 'font-medium text-red-700' : ''}>{r.waiting}</span> },
    ]} />
  );
  return (
    <Loaded query={query}>
      {(data) => {
        const own = data.odds.filter((o) => o.based_on !== null);
        const month = isoDay().slice(0, 7);
        return (
          <div className="space-y-8">
            <Section title="Forecast" note="Open leads by the month they should close. Likely is their value times the chance of winning at their stage. This is not collected money.">
              {data.forecast.length === 0 ? <p className="text-sm text-ink-500">No open lead has a value yet.</p> : (
                <Table rows={data.forecast.map((f) => ({ ...f, id: `${f.month}${f.currency}` }))} columns={[
                  { label: 'Month', cell: (f) => (f.month === null ? 'No date set' : <>{monthName(f.month)}{f.month < month && <span className="text-red-700"> (date passed)</span>}</>) },
                  { label: 'Leads', right: true, cell: (f) => f.count }, { label: 'Open value', right: true, cell: (f) => amount(f.total, f.currency) },
                  { label: 'Likely', right: true, cell: (f) => <span className="font-semibold">{amount(f.likely, f.currency)}</span> },
                ]} />
              )}
              <p className="mt-3 text-sm text-ink-500">
                Chances: {data.odds.map((o) => `${words(o.stage)} ${Math.round(o.odds * 100)}%`).join(', ')}.{' '}
                {own.length === data.odds.length ? 'All counted from your own leads.' : own.length === 0 ? 'These are starting estimates. From 10 decided leads per stage, your own results replace them.' : `${own.length} of ${data.odds.length} are counted from your own leads, the rest are starting estimates.`}
                {data.open_without_value > 0 && ` ${count(data.open_without_value, 'open lead has', 'open leads have')} no value and ${data.open_without_value === 1 ? 'is' : 'are'} missing here.`}
              </p>
            </Section>
            <label className="block w-48 text-sm text-ink-700">Period<select className={`${selectClass} mt-1`} value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option></select></label>
            <Section title="Where leads come from">{table(data.rows.filter((r) => r.kind === 'source'), 'Source', (r) => words(r.key!))}</Section>
            <Section title="Who wins them">{table(data.rows.filter((r) => r.kind === 'owner'), 'Owner', (r) => nameOf(r.key) ?? 'Not assigned')}</Section>
            <Section title="Why leads were lost">
              {data.lost_reasons.length === 0 ? <p className="text-sm text-ink-500">None were lost in this period.</p> : <ul className="space-y-1 text-sm text-ink-800">{data.lost_reasons.map((r) => <li key={r.reason}><span className="inline-block w-8 font-semibold tabular-nums">{r.count}</span>{words(r.reason)}</li>)}</ul>}
            </Section>
          </div>
        );
      }}
    </Loaded>
  );
}
