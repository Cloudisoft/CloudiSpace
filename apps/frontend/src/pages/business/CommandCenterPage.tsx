import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LEAD_STAGES, type AttentionItem, type BusinessMetrics, type Client, type Department, type Project } from '@cloudios/shared';
import { Link, Navigate } from 'react-router-dom';
import { Loaded, selectClass, Stat } from '../../components/kit';
import { Dawn } from '../../components/Dawn';
import { Card, Label } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople } from '../../hooks/useBusiness';
import { homeFor } from '../../lib/navigation';
import { amount, day, isoDay, money, monthName, words } from '../../lib/format';

const now = new Date();
const PERIODS = {
  month: { label: 'This month', from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)) },
  quarter: { label: 'This quarter', from: isoDay(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)) },
  year: { label: 'This year', from: isoDay(new Date(now.getFullYear(), 0, 1)) },
  days30: { label: 'Last 30 days', from: isoDay(new Date(now.getTime() - 29 * 86_400_000)) },
};

/** Everyone lands here after signing in; roles without business records go on
 * to the first page of their own area. */
export function CommandCenterPage(): JSX.Element {
  const { hasPermission } = useAuth();
  const home = homeFor(hasPermission);
  return home === '/dashboard' ? <CommandCenter /> : <Navigate to={home} replace />;
}

function CommandCenter(): JSX.Element {
  const { me, hasPermission } = useAuth();
  const wide = hasPermission('crm.view_all') || hasPermission('finance.view');
  const team = wide || hasPermission('tasks.view_team');
  const [period, setPeriod] = useState<keyof typeof PERIODS | 'custom'>('month');
  const [from, setFrom] = useState(PERIODS.month.from);
  const [to, setTo] = useState(isoDay());
  const [filter, setFilter] = useState({ department: '', user: '', client: '', project: '' });
  const metrics = useBusiness<BusinessMetrics>('/business/metrics', { from, to, ...filter }, from <= to);
  const attention = useBusiness<AttentionItem[]>('/business/attention');
  const { options: people } = usePeople();
  const departments = useBusiness<Department[]>('/business/departments', undefined, wide);
  const clients = useBusiness<Client[]>('/business/clients', { page_size: 500 }, wide);
  const projects = useBusiness<Project[]>('/business/projects', { page_size: 500 }, wide);

  const picker = (key: keyof typeof filter, label: string, options: { value: string; label: string }[]) => (
    <div className="min-w-36 flex-1">
      <Label htmlFor={`f-${key}`}>{label}</Label>
      <select id={`f-${key}`} className={selectClass} value={filter[key]} onChange={(e) => setFilter({ ...filter, [key]: e.target.value })}>
        <option value="">All</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );

  return (
    <div>
      <Hero metrics={metrics.data} name={me?.user.full_name.split(' ')[0] ?? ''} filtered={Object.values(filter).some(Boolean)} days={`${day(from)} to ${day(to)}`} />
      <Card className="mb-6 flex flex-wrap items-end gap-3 !p-4">
        <div className="min-w-36 flex-1">
          <Label htmlFor="f-period">Period</Label>
          <select
            id="f-period" className={selectClass} value={period}
            onChange={(e) => {
              const next = e.target.value as typeof period;
              setPeriod(next);
              if (next !== 'custom') { setFrom(PERIODS[next].from); setTo(isoDay()); }
            }}
          >
            {Object.entries(PERIODS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
            <option value="custom">Choose dates</option>
          </select>
        </div>
        {period === 'custom' && (
          <>
            <div><Label htmlFor="f-from">From</Label><input id="f-from" type="date" className={selectClass} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></div>
            <div><Label htmlFor="f-to">To</Label><input id="f-to" type="date" className={selectClass} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></div>
          </>
        )}
        {wide && picker('department', 'Department', (departments.data ?? []).map((d) => ({ value: d.id, label: d.name })))}
        {team && picker('user', 'Person', people)}
        {wide && picker('client', 'Client', (clients.data ?? []).map((c) => ({ value: c.id, label: c.name })))}
        {wide && picker('project', 'Project', (projects.data ?? []).map((p) => ({ value: p.id, label: p.name })))}
      </Card>

      <Loaded query={metrics}>
        {(m) => (
          <div className="space-y-8">
            {m.finance && (
              <section>
                <h2 className="mb-3 text-base font-semibold text-ink-900">Money</h2>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  <Stat label="Collected" value={money(m.finance.collected)} note="Money received, less refunds" />
                  <Stat label="Invoiced" value={money(m.finance.invoiced)} />
                  <Stat label="Outstanding, all time" value={money(m.finance.outstanding)} />
                  <Stat label="Overdue" value={money(m.finance.overdue)} bad={Object.keys(m.finance.overdue).length > 0} />
                  <Stat label="Expenses" value={m.finance.expenses ? money(m.finance.expenses) : 'Not split'} note={m.finance.expenses ? undefined : 'Expenses are not kept per person or client'} />
                </div>
                <Collected finance={m.finance} />
              </section>
            )}
            {m.crm && (
              <section>
                <h2 className="mb-3 text-base font-semibold text-ink-900">Sales</h2>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  <Stat label="New leads" value={m.crm.new_leads} />
                  <Stat label="Open leads" value={m.crm.open_leads} />
                  <Stat label="Pipeline" value={money(m.crm.pipeline)} note="Value of open leads, not revenue" />
                  <Stat label="Booked" value={money(m.crm.booked)} note={`${m.crm.won} won, not yet paid`} />
                  <Stat label="Lost" value={m.crm.lost} />
                </div>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  <Breakdown title="Leads by stage" values={m.crm.by_stage} order={LEAD_STAGES} />
                  <Breakdown title="New leads by source" values={m.crm.by_source} />
                </div>
              </section>
            )}
            <section>
              <h2 className="mb-3 text-base font-semibold text-ink-900">Work</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {m.tasks && <Stat label="Open tasks" value={m.tasks.open} note={`${m.tasks.completed} completed in this period`} />}
                {m.tasks && <Stat label="Overdue tasks" value={m.tasks.overdue} bad={m.tasks.overdue > 0} />}
                {m.tasks && <Stat label="Blocked" value={m.tasks.blocked} note={`${m.tasks.in_review} in review`} />}
                {m.projects && <Stat label="Active projects" value={m.projects.active} />}
                {m.projects && <Stat label="Projects past due" value={m.projects.overdue} bad={m.projects.overdue > 0} />}
                {m.people && <Stat label="People" value={m.people.active} note={`${m.people.on_leave_today} on leave today`} />}
              </div>
            </section>
            <section>
              <h2 className="mb-3 text-base font-semibold text-ink-900">Needs your attention</h2>
              <Card className="!p-0">
                <Loaded query={attention} empty={<p className="p-4 text-sm text-ink-500">Nothing right now.</p>}>
                  {(items) => (
                    <ul className="divide-y divide-ink-100">
                      {items.slice(0, 8).map((i) => (
                        <li key={i.kind + i.id}>
                          <Link to={i.path} className="flex justify-between gap-4 px-4 py-3 text-sm hover:bg-ink-50">
                            <span className="truncate font-medium text-ink-900">{i.title}</span>
                            <span className="whitespace-nowrap text-ink-500">{words(i.kind)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Loaded>
              </Card>
            </section>
          </div>
        )}
      </Loaded>
    </div>
  );
}

/** One chart per currency, because amounts in different ones don't add up. */
function Collected({ finance }: { finance: NonNullable<BusinessMetrics['finance']> }): JSX.Element | null {
  const currencies = [...new Set(finance.collected_by_month.map((r) => r.currency))];
  if (currencies.length === 0) return null;
  return (
    <div className="mt-3 grid gap-3 lg:grid-cols-2">
      {currencies.map((currency) => {
        const rows = finance.collected_by_month.filter((r) => r.currency === currency).map((r) => ({ month: monthName(r.month), Collected: r.amount }));
        const target = finance.targets.filter((t) => t.currency === currency).at(-1);
        return (
          <Card key={currency} className="!p-4">
            <h3 className="text-sm font-medium text-ink-800">Collected per month, {currency}</h3>
            {target && <p className="text-xs text-ink-500">Target for {monthName(target.month)}: {amount(target.amount, currency)}</p>}
            <div className="mt-3 h-52">
              <ResponsiveContainer>
                <BarChart data={rows} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid vertical={false} stroke="#EDEBF5" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#655E82' }} />
                  <YAxis tickLine={false} axisLine={false} width={64} tick={{ fontSize: 12, fill: '#655E82' }} tickFormatter={(v: number) => new Intl.NumberFormat(undefined, { notation: 'compact' }).format(v)} />
                  <Tooltip cursor={{ fill: '#F7F6FB' }} formatter={(v) => amount(Number(v), currency)} />
                  <Bar dataKey="Collected" fill="#A50DEB" radius={[4, 4, 0, 0]} maxBarSize={40} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function Breakdown({ title, values, order }: { title: string; values: Record<string, number>; order?: readonly string[] }): JSX.Element {
  const entries = Object.entries(values);
  if (order) entries.sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  else entries.sort(([, a], [, b]) => b - a);
  const max = Math.max(1, ...entries.map(([, n]) => n));
  return (
    <Card className="!p-4">
      <h3 className="mb-3 text-sm font-medium text-ink-800">{title}</h3>
      {entries.length === 0 && <p className="text-sm text-ink-500">No leads in this selection.</p>}
      <ul className="space-y-2">
        {entries.map(([key, n]) => (
          <li key={key} className="grid grid-cols-[9rem_1fr_2.5rem] items-center gap-3 text-sm">
            <span className="truncate text-ink-600">{words(key)}</span>
            <span className="h-2 rounded bg-ink-100"><span className="block h-2 rounded bg-royal-500" style={{ width: `${(n / max) * 100}%` }} /></span>
            <span className="text-right tabular-nums text-ink-900">{n}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The one thing to know first. Where someone may see money and a target is
 * set, the sun stands as high as the target has been reached. */
function Hero({ metrics: m, name, filtered, days }: { metrics: BusinessMetrics | undefined; name: string; filtered: boolean; days: string }): JSX.Element {
  const target = filtered ? undefined : m?.finance?.targets.at(-1);
  const collected = target ? m!.finance!.collected_by_month.find((r) => r.month.slice(0, 7) === target.month.slice(0, 7) && r.currency === target.currency)?.amount ?? 0 : 0;
  let sun = 0.12;
  let figure = '';
  let line = '';
  if (m && target) {
    sun = target.amount > 0 ? collected / target.amount : 1;
    figure = amount(collected, target.currency);
    line = `collected in ${monthName(target.month)}, ${Math.round(sun * 100)}% of the ${amount(target.amount, target.currency)} target`;
  } else if (m?.finance) {
    figure = money(m.finance.collected);
    line = `collected from ${days}`;
  } else if (m?.tasks) {
    const all = m.tasks.open + m.tasks.completed;
    sun = all ? m.tasks.completed / all : 0.12;
    figure = `${m.tasks.completed} of ${all}`;
    line = `tasks completed${m.tasks.overdue ? `, ${m.tasks.overdue} overdue` : ''}`;
  }
  return (
    <header className="relative mb-6 flex min-h-[21rem] flex-col justify-between overflow-hidden rounded-2xl bg-navy-950 p-6 text-white sm:p-9">
      <Dawn sun={sun} sunX={0.74} horizon={0.4} radius={3.2} />
      <h1 className="relative text-lg font-medium">Hello {name}</h1>
      <div className="relative max-w-2xl [text-shadow:0_1px_18px_rgba(10,7,25,0.9)]">
        <p className="wide break-words text-[clamp(2.6rem,7vw,5.75rem)] font-extrabold leading-none tracking-[-0.05em] tabular-nums">{figure || '\u00a0'}</p>
        <p className="mt-3 text-base text-gold-100">{line || '\u00a0'}{m?.finance && !target && !filtered && <> <Link to="/finance?tab=targets" className="underline">Set a target</Link></>}</p>
      </div>
    </header>
  );
}
