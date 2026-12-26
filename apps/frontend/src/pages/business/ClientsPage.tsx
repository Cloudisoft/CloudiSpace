import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Building2, Plus } from 'lucide-react';
import type { Client, CrmLead, Invoice, Project } from '@cloudios/shared';
import { ClientAccessList } from '../../components/ClientAccess';
import { choices, Empty, Facts, Loaded, Modal, PageHeader, RecordForm, Status, Table, type Field } from '../../components/kit';
import { Button, Card, Input } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';
import { amount, day } from '../../lib/format';
import { paidOf, stateOf } from './FinancePage';

const clientFields = (people: Field['options'], c?: Client): Field[] => [
  { name: 'name', label: 'Name', required: true, value: c?.name }, { name: 'contact_name', label: 'Contact', value: c?.contact_name },
  { name: 'email', label: 'Email', type: 'email', half: true, value: c?.email }, { name: 'phone', label: 'Phone', type: 'tel', half: true, value: c?.phone },
  { name: 'owner_id', label: 'Owner', type: 'select', options: people, half: true, value: c?.owner_id },
  { name: 'status', label: 'Status', type: 'select', required: true, options: choices(['active', 'inactive']), half: true, value: c?.status ?? 'active' },
];

export function ClientsPage(): JSX.Element {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [adding, setAdding] = useState(false);
  const { options, nameOf } = usePeople();
  const clients = useBusiness<Client[]>('/business/clients', { q, page_size: 500 });
  const save = useSave<Client>();
  return (
    <div>
      <PageHeader title="Clients" note="A won lead becomes a client by itself. You can also add one here.">
        {hasPermission('crm.create') && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New client</Button>}
      </PageHeader>
      <Input type="search" aria-label="Search clients" placeholder="Search" className="mb-4 max-w-xs" value={q} onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })} />
      <Loaded query={clients} empty={<Empty icon={Building2} title={q ? 'No client matches' : 'No clients yet'} text={q ? 'Try another name.' : 'Win a lead or add a client.'} />}>
        {(rows) => (
          <Table rows={rows} onRow={(c) => navigate(`/clients/${c.id}`)} columns={[
            { label: 'Client', cell: (c) => c.name }, { label: 'Contact', cell: (c) => c.contact_name }, { label: 'Email', cell: (c) => c.email }, { label: 'Phone', cell: (c) => c.phone },
            { label: 'Owner', cell: (c) => nameOf(c.owner_id) }, { label: 'Status', cell: (c) => <Status value={c.status} /> },
          ]} />
        )}
      </Loaded>
      {adding && (
        <Modal title="New client" onClose={() => setAdding(false)}>
          <RecordForm submit="Save" onCancel={() => setAdding(false)} fields={clientFields(options)}
            onSubmit={async (body) => { const c = await save.mutateAsync({ path: '/business/clients', body }); navigate(`/clients/${c.id}`); }} />
        </Modal>
      )}
    </div>
  );
}

export function ClientPage(): JSX.Element {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const { options, nameOf } = usePeople();
  const [editing, setEditing] = useState(false);
  const save = useSave();
  const any = (module: string) => ['view', 'view_team', 'view_all'].some((scope) => hasPermission(`${module}.${scope}`));
  const client = useBusiness<Client>(`/business/clients/${id}`);
  const leads = useBusiness<CrmLead[]>('/business/crm-leads', { client_id: id, page_size: 500 }, any('crm'));
  const projects = useBusiness<Project[]>('/business/projects', { client_id: id, page_size: 500 }, any('projects'));
  const invoices = useBusiness<Invoice[]>('/business/invoices', { client_id: id, page_size: 500 }, any('crm') || hasPermission('finance.view'));
  return (
    <Loaded query={client}>
      {(c) => (
        <div>
          <Link to="/clients" className="text-sm text-royal-700 hover:underline">All clients</Link>
          <PageHeader title={c.name}>{c.may_edit && <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>}</PageHeader>
          <div className="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
            <div className="min-w-0 space-y-6">
              <Card>
                <Facts items={[
                  ['Contact', c.contact_name], ['Status', <Status key="s" value={c.status} />], ['Email', c.email && <a className="text-royal-700 hover:underline" href={`mailto:${c.email}`}>{c.email}</a>],
                  ['Phone', c.phone], ['Owner', nameOf(c.owner_id)], ['Client since', day(c.created_at)],
                ]} />
              </Card>
              {(leads.data?.length ?? 0) > 0 && (
                <section>
                  <h2 className="mb-2 text-base font-semibold text-ink-900">Leads</h2>
                  <Table rows={leads.data!} onRow={(l) => navigate(`/crm/${l.id}`)} columns={[
                    { label: 'Lead', cell: (l) => l.title }, { label: 'Stage', cell: (l) => <Status value={l.stage} /> }, { label: 'Value', right: true, cell: (l) => (l.value ? amount(l.value, l.currency) : '') },
                  ]} />
                </section>
              )}
              {(projects.data?.length ?? 0) > 0 && (
                <section>
                  <h2 className="mb-2 text-base font-semibold text-ink-900">Projects</h2>
                  <Table rows={projects.data!} onRow={(p) => navigate(`/projects/${p.id}`)} columns={[
                    { label: 'Project', cell: (p) => p.name }, { label: 'Stage', cell: (p) => <Status value={p.stage} /> }, { label: 'Due', cell: (p) => day(p.due_on) },
                  ]} />
                </section>
              )}
              {(invoices.data?.length ?? 0) > 0 && (
                <section>
                  <h2 className="mb-2 text-base font-semibold text-ink-900">Invoices</h2>
                  <Table rows={invoices.data!} columns={[
                    { label: 'Invoice', cell: (i) => i.number }, { label: 'Status', cell: (i) => <Status value={stateOf(i)} /> }, { label: 'Amount', right: true, cell: (i) => amount(i.amount, i.currency) },
                    { label: 'Received', right: true, cell: (i) => amount(paidOf(i), i.currency) },
                  ]} />
                </section>
              )}
            </div>
            {hasPermission('crm.share') && (
              <Card>
                <h2 className="text-base font-semibold text-ink-900">Who else has access</h2>
                <p className="mb-3 mt-1 text-sm text-ink-500">On top of the owner, their managers, and roles that see every client.</p>
                <ClientAccessList clientId={c.id} />
              </Card>
            )}
          </div>
          {editing && (
            <Modal title="Edit client" onClose={() => setEditing(false)}>
              <RecordForm submit="Save" onCancel={() => setEditing(false)} fields={clientFields(options, c)}
                onSubmit={async (body) => { await save.mutateAsync({ method: 'patch', path: `/business/clients/${c.id}`, body }); setEditing(false); }} />
            </Modal>
          )}
        </div>
      )}
    </Loaded>
  );
}
