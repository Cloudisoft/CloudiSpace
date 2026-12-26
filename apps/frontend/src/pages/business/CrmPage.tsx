import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Handshake, Plus, Upload } from 'lucide-react';
import { ALL_LEAD_STAGES, LEAD_SIDE_STAGES, LEAD_SOURCES, LEAD_STAGES, type CrmLead, type DuplicateLead, type FollowUpPlan, type LeadStage } from '@cloudios/shared';
import { choices, Empty, Loaded, Modal, PageHeader, RecordForm, selectClass, Status, Table, Tabs, useTab, type Field } from '../../components/kit';
import { Alert, Button, Input } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';
import { api, describeApiError } from '../../lib/apiClient';
import { ImportLeads } from './crm/ImportLeads';
import { Results } from './crm/Results';
import { Today } from './crm/Today';
import { amount, day, isPast, money, words } from '../../lib/format';

export const leadFields = (people: { value: string; label: string }[], canAssign: boolean, plans: FollowUpPlan[], lead?: CrmLead): Field[] => [
  { name: 'title', label: 'What is it about', required: true, value: lead?.title, hint: 'For example: website for Doe Inc' },
  { name: 'contact_name', label: 'Contact', required: true, half: true, value: lead?.contact_name },
  { name: 'company', label: 'Company', half: true, value: lead?.company },
  { name: 'email', label: 'Email', type: 'email', half: true, value: lead?.email },
  { name: 'phone', label: 'Phone', type: 'tel', half: true, value: lead?.phone, hint: 'With country code, so the AI dialer can call it' },
  { name: 'value', label: 'Value', type: 'number', half: true, value: lead?.value },
  { name: 'currency', label: 'Currency', required: true, half: true, value: lead?.currency ?? 'USD', hint: 'Three letters, like USD or INR' },
  { name: 'source', label: 'Source', type: 'select', options: choices(LEAD_SOURCES), required: true, half: true, value: lead?.source ?? 'website' },
  { name: 'service', label: 'Service', half: true, value: lead?.service },
  ...(canAssign ? [{ name: 'owner_id', label: 'Owner', type: 'select' as const, options: people, none: 'Nobody yet', half: true, value: lead?.owner_id }] : []),
  { name: 'expected_close_on', label: 'Expected to close', type: 'date', half: true, value: lead?.expected_close_on },
  { name: 'next_follow_up_at', label: 'Next follow-up', type: 'datetime', half: true, value: lead?.next_follow_up_at },
  ...(plans.length ? [{ name: 'plan_id', label: 'Follow-up plan', type: 'select' as const, options: plans.map((p) => ({ value: p.id, label: p.name })), none: 'None', half: true, value: lead?.plan_id, hint: 'A new plan sets the next follow-up' }] : []),
  { name: 'notes', label: 'Notes', type: 'textarea', value: lead?.notes },
];

/** Moves a lead and asks for the reason when the stage needs one. */
export function useMoveLead() {
  const save = useSave<CrmLead>();
  const [asking, setAsking] = useState<{ lead: CrmLead; stage: LeadStage } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const move = async (lead: CrmLead, stage: LeadStage) => {
    setError(null);
    if (stage === lead.stage) return;
    if (stage === 'lost' || stage === 'disqualified') return setAsking({ lead, stage });
    await save.mutateAsync({ method: 'patch', path: `/business/crm-leads/${lead.id}`, body: { stage } }).catch((e) => setError(`${lead.title}: ${describeApiError(e)}`));
  };
  const dialog = asking && (
    <Modal title={`${words(asking.stage)}: ${asking.lead.title}`} onClose={() => setAsking(null)}>
      <RecordForm
        fields={[{ name: 'lost_reason', label: 'Why', type: 'textarea', required: true }]} submit="Save" onCancel={() => setAsking(null)}
        onSubmit={async (v) => { await save.mutateAsync({ method: 'patch', path: `/business/crm-leads/${asking.lead.id}`, body: { ...v, stage: asking.stage } }); setAsking(null); }}
      />
    </Modal>
  );
  return { move, dialog, error, busy: save.isPending };
}

export function CrmPage(): JSX.Element {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const [view, setView] = useTab(['today', 'board', 'list', 'closed', 'results'] as const, 'view');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [adding, setAdding] = useState(false);
  const { options, nameOf } = usePeople();
  const save = useSave<CrmLead>();
  const plans = useBusiness<FollowUpPlan[]>('/business/follow-up-plans');
  const [importing, setImporting] = useState(false);
  const [same, setSame] = useState<{ body: object; found: DuplicateLead[] } | null>(null);
  const wide = hasPermission('crm.view_all') || hasPermission('crm.view_team');
  const { move, dialog, error } = useMoveLead();
  const stages = view === 'closed' ? LEAD_SIDE_STAGES : LEAD_STAGES;
  const leads = useBusiness<CrmLead[]>('/business/crm-leads', { q, owner_id: owner, stage: stages.join(','), page_size: 500 }, view !== 'today' && view !== 'results');
  const create = async (body: object) => { const lead = await save.mutateAsync({ path: '/business/crm-leads', body }); navigate(`/crm/${lead.id}`); };
  const add = hasPermission('crm.create') && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New lead</Button>;

  return (
    <div>
      <PageHeader title="CRM" note="Every lead from first contact to a started project.">
        {hasPermission('crm.configure') && <Link to="/crm/setup" className="px-2 text-sm font-medium text-royal-700 hover:underline">Forms and plans</Link>}
        {hasPermission('crm.create') && hasPermission('crm.assign') && <Button variant="secondary" onClick={() => setImporting(true)}><Upload className="h-4 w-4" /> Import</Button>}
        {add}
      </PageHeader>
      {view !== 'results' && <div className="mb-4 flex flex-wrap gap-3">
        {view !== 'today' && <Input type="search" aria-label="Search leads" placeholder="Search title, contact, company or phone" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />}
        {wide && (
          <select aria-label="Owner" className={`${selectClass} !w-52`} value={owner} onChange={(e) => setOwner(e.target.value)}>
            {view === 'today' ? <><option value="">Mine and unassigned</option><option value="all">Everyone</option></> : <><option value="">All owners</option><option value="null">Not assigned</option></>}
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
      </div>}
      <Tabs tabs={[{ id: 'today', label: 'Today' }, { id: 'board', label: 'Board' }, { id: 'list', label: 'List' }, { id: 'closed', label: 'Lost and on hold' }, { id: 'results', label: 'Results' }]} current={view} onChange={(v) => { if ((v === 'today') !== (view === 'today')) setOwner(''); setView(v); }} />
      {error && <div className="mb-4" role="alert"><Alert>{error}</Alert></div>}
      {view === 'today' ? <Today owner={owner} /> : view === 'results' ? <Results /> : <Loaded query={leads} empty={<Empty icon={Handshake} title={q || owner ? 'No lead matches' : view === 'closed' ? 'Nothing lost or on hold' : 'No leads yet'} text={q || owner ? 'Change the search or the owner.' : 'New leads show up here.'}>{!q && !owner && view !== 'closed' && add}</Empty>}>
        {(rows) => view === 'board' ? (
          <div className="flex gap-3 overflow-x-auto pb-4">
            {LEAD_STAGES.map((stage) => {
              const cards = rows.filter((l) => l.stage === stage);
              const total: Record<string, number> = {};
              for (const l of cards) if (l.value) total[l.currency] = (total[l.currency] ?? 0) + l.value;
              return (
                <section
                  key={stage} aria-label={words(stage)} className="flex w-64 flex-shrink-0 flex-col rounded-lg bg-ink-100 p-2"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { const lead = rows.find((l) => l.id === e.dataTransfer.getData('text/plain')); if (lead) void move(lead, stage); }}
                >
                  <div className="flex items-baseline justify-between px-1 pb-2 pt-1">
                    <h2 className="text-sm font-medium text-ink-800">{words(stage)}</h2><span className="text-xs text-ink-500">{cards.length}</span>
                  </div>
                  {Object.keys(total).length > 0 && <p className="px-1 pb-2 text-xs text-ink-500">{money(total)}</p>}
                  <ul className="min-h-16 space-y-2">
                    {cards.map((l) => (
                      <li key={l.id} draggable={l.may_edit} onDragStart={(e) => e.dataTransfer.setData('text/plain', l.id)} className="rounded-md border border-ink-200 bg-white p-3 shadow-sm">
                        <button type="button" className="block w-full text-left text-sm font-medium text-ink-900 hover:underline" onClick={() => navigate(`/crm/${l.id}`)}>{l.title}</button>
                        <p className="mt-0.5 truncate text-xs text-ink-500">{l.contact_name}{l.company && `, ${l.company}`}</p>
                        <div className="mt-2 flex justify-between gap-2 text-xs"><span className="font-medium text-ink-800">{l.value ? amount(l.value, l.currency) : ''}</span><span className="truncate text-ink-500">{nameOf(l.owner_id) ?? 'Not assigned'}</span></div>
                        {l.next_follow_up_at && <p className={`mt-1 text-xs ${isPast(l.next_follow_up_at) ? 'text-red-700' : 'text-ink-500'}`}>Follow up {day(l.next_follow_up_at)}</p>}
                        {l.may_edit && (
                          <select aria-label={`Stage of ${l.title}`} className="mt-2 w-full rounded border border-ink-200 bg-white px-1.5 py-1 text-xs text-ink-700" value={l.stage} onChange={(e) => void move(l, e.target.value as LeadStage)}>
                            {ALL_LEAD_STAGES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
                          </select>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <Table rows={rows} onRow={(l) => navigate(`/crm/${l.id}`)} columns={[
            { label: 'Lead', cell: (l) => l.title },
            { label: 'Contact', cell: (l) => [l.contact_name, l.company].filter(Boolean).join(', ') },
            { label: 'Stage', cell: (l) => <Status value={l.stage} /> },
            ...(view === 'closed' ? [{ label: 'Reason', cell: (l: CrmLead) => l.lost_reason ?? '' }] : [{ label: 'Follow-up', cell: (l: CrmLead) => day(l.next_follow_up_at) }]),
            { label: 'Owner', cell: (l) => nameOf(l.owner_id) ?? 'Not assigned' },
            { label: 'Value', right: true, cell: (l) => (l.value ? amount(l.value, l.currency) : '') },
          ]} />
        )}
      </Loaded>}
      {importing && <ImportLeads onClose={() => setImporting(false)} />}
      {adding && (
        <Modal title="New lead" onClose={() => setAdding(false)} wide>
          <RecordForm fields={leadFields(options, hasPermission('crm.assign'), plans.data ?? [])} submit="Create lead" onCancel={() => setAdding(false)}
            onSubmit={async (body) => {
              const found = await api.post<DuplicateLead[]>('/business/crm/duplicates', { email: body.email, phone: body.phone });
              if (found.length > 0) return setSame({ body, found });
              await create(body);
            }} />
        </Modal>
      )}
      {same && (
        <Modal title="You may already have this lead" onClose={() => setSame(null)}>
          <ul className="space-y-2 text-sm text-ink-800">
            {same.found.map((d, i) => (
              <li key={d.id ?? i}>{d.id ? <><Link className="font-medium text-royal-700 hover:underline" to={`/crm/${d.id}`}>{d.title}</Link>, {words(d.stage!).toLowerCase()}, {d.owner_name ?? 'not assigned'}</> : `${d.owner_name ?? 'Someone else'} already works with this contact.`}</li>
            ))}
          </ul>
          <RecordForm fields={[]} submit="Create anyway" onCancel={() => setSame(null)} onSubmit={() => create(same.body)} />
        </Modal>
      )}
      {dialog}
    </div>
  );
}
