import { useState } from 'react';
import { Plus, Receipt, Target, Wallet } from 'lucide-react';
import { EXPENSE_CATEGORIES, INVOICE_KINDS, type Client, type CrmLead, type Expense, type Invoice, type Project, type RevenueTarget } from '@cloudios/shared';
import { choices, Empty, Facts, Loaded, Modal, PageHeader, RecordForm, Status, Table, Tabs, useTab } from '../../components/kit';
import { Alert, Button } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, useSave } from '../../hooks/useBusiness';
import { describeApiError } from '../../lib/apiClient';
import { amount, day, isoDay, isPast, monthName, words } from '../../lib/format';

export const paidOf = (i: Invoice) => i.payments.reduce((sum, p) => sum + (p.kind === 'refund' ? -p.amount : p.amount), 0);
export const stateOf = (i: Invoice) => (i.status !== 'issued' ? i.status : paidOf(i) >= i.amount ? 'paid' : isPast(i.due_on) ? 'overdue' : paidOf(i) > 0 ? 'partly_paid' : 'issued');

export function FinancePage(): JSX.Element {
  const [tab, setTab] = useTab(['invoices', 'expenses', 'targets'] as const);
  return (
    <div>
      <PageHeader title="Finance" note="Only recorded payments count as collected revenue." />
      <Tabs tabs={[{ id: 'invoices', label: 'Invoices and payments' }, { id: 'expenses', label: 'Expenses' }, { id: 'targets', label: 'Revenue targets' }]} current={tab} onChange={setTab} />
      {tab === 'invoices' ? <Invoices /> : tab === 'expenses' ? <Expenses /> : <Targets />}
    </div>
  );
}

function Invoices(): JSX.Element {
  const canManage = useAuth().hasPermission('finance.manage');
  const invoices = useBusiness<Invoice[]>('/business/invoices', { page_size: 500 });
  const clients = (useBusiness<Client[]>('/business/clients', { page_size: 500 }).data ?? []).map((c) => ({ value: c.id, label: c.name }));
  const projects = (useBusiness<Project[]>('/business/projects', { page_size: 500 }).data ?? []).map((p) => ({ value: p.id, label: p.name }));
  const leads = (useBusiness<CrmLead[]>('/business/crm-leads', { stage: 'won,initial_payment_received,project_created', page_size: 500 }).data ?? []).map((l) => ({ value: l.id, label: l.title }));
  const save = useSave();
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = invoices.data?.find((i) => i.id === openId);
  const clientOf = (i: Invoice) => clients.find((c) => c.value === i.client_id)?.label ?? '';
  const setStatus = (i: Invoice, status: string) => { setError(null); save.mutateAsync({ method: 'patch', path: `/business/invoices/${i.id}`, body: { status } }).catch((e) => setError(describeApiError(e))); };
  const close = () => { setOpenId(null); setError(null); };
  return (
    <div>
      {canManage && <div className="mb-4 flex justify-end"><Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New invoice</Button></div>}
      <Loaded query={invoices} empty={<Empty icon={Receipt} title="No invoices yet" text="Create an invoice for a client, then record payments on it." />}>
        {(rows) => (
          <Table rows={rows} onRow={(i) => setOpenId(i.id)} columns={[
            { label: 'Invoice', cell: (i) => i.number }, { label: 'Client', cell: clientOf }, { label: 'Status', cell: (i) => <Status value={stateOf(i)} /> }, { label: 'Issued', cell: (i) => day(i.issued_on) }, { label: 'Due', cell: (i) => day(i.due_on) },
            { label: 'Amount', right: true, cell: (i) => amount(i.amount, i.currency) }, { label: 'Collected', right: true, cell: (i) => amount(paidOf(i), i.currency) },
          ]} />
        )}
      </Loaded>
      {adding && (
        <Modal title="New invoice" onClose={() => setAdding(false)}>
          <RecordForm submit="Create invoice" onCancel={() => setAdding(false)}
            fields={[
              { name: 'number', label: 'Number', required: true, half: true }, { name: 'client_id', label: 'Client', type: 'select', options: clients, required: true, half: true },
              { name: 'amount', label: 'Amount', type: 'number', required: true, half: true }, { name: 'currency', label: 'Currency', required: true, half: true, value: 'USD' },
              { name: 'kind', label: 'For', type: 'select', options: choices(INVOICE_KINDS), required: true, half: true, value: 'initial' },
              { name: 'status', label: 'Status', type: 'select', required: true, half: true, value: 'issued', options: [{ value: 'issued', label: 'Issued' }, { value: 'draft', label: 'Draft' }] },
              { name: 'crm_lead_id', label: 'Won lead', type: 'select', options: leads, none: 'None', half: true, hint: 'The first payment moves this lead forward' },
              { name: 'project_id', label: 'Project', type: 'select', options: projects, none: 'None', half: true },
              { name: 'issued_on', label: 'Issued on', type: 'date', half: true, value: isoDay() }, { name: 'due_on', label: 'Due', type: 'date', half: true },
            ]}
            onSubmit={async (body) => { await save.mutateAsync({ path: '/business/invoices', body }); setAdding(false); }} />
        </Modal>
      )}
      {open && (
        <Modal title={`Invoice ${open.number}`} onClose={close}>
          <Facts items={[['Client', clientOf(open)], ['Status', <Status key="s" value={stateOf(open)} />], ['Amount', amount(open.amount, open.currency)], ['Still owed', amount(open.amount - paidOf(open), open.currency)], ['For', words(open.kind)], ['Due', day(open.due_on)]]} />
          {error && <div className="mt-4" role="alert"><Alert>{error}</Alert></div>}
          {canManage && (
            <div className="mt-5 flex gap-2">
              {open.status === 'draft' && <Button onClick={() => setStatus(open, 'issued')}>Mark as issued</Button>}
              {open.status === 'issued' && paidOf(open) === 0 && <Button variant="secondary" onClick={() => window.confirm(`Void invoice ${open.number}? This can't be undone.`) && setStatus(open, 'void')}>Void</Button>}
            </div>
          )}
          {canManage && open.status === 'issued' && (
            <div className="mt-6 border-t border-ink-100 pt-5">
              <h3 className="mb-3 text-sm font-semibold">Record money</h3>
              <RecordForm key={open.payments.length} submit="Record"
                fields={[
                  { name: 'kind', label: 'Type', type: 'select', required: true, half: true, options: choices(['payment', 'refund']), value: 'payment' }, { name: 'amount', label: `Amount in ${open.currency}`, type: 'number', required: true, half: true, value: open.amount - paidOf(open) || '' },
                  { name: 'received_on', label: 'Date', type: 'date', required: true, half: true, value: isoDay() }, { name: 'method', label: 'Method', half: true }, { name: 'reference', label: 'Reference' },
                ]}
                onSubmit={(body) => save.mutateAsync({ path: '/business/payments', body: { ...body, invoice_id: open.id } })} />
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

function Expenses(): JSX.Element {
  const canManage = useAuth().hasPermission('finance.manage');
  const expenses = useBusiness<Expense[]>('/business/expenses', { page_size: 500 });
  const save = useSave();
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const current = editing === 'new' ? null : editing;
  return (
    <div>
      {canManage && <div className="mb-4 flex justify-end"><Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> New expense</Button></div>}
      <Loaded query={expenses} empty={<Empty icon={Wallet} title="No expenses yet" text="A paid payroll is added here by itself." />}>
        {(rows) => <Table rows={rows} onRow={canManage ? setEditing : undefined} columns={[{ label: 'Expense', cell: (e) => e.description }, { label: 'Category', cell: (e) => words(e.category) }, { label: 'Vendor', cell: (e) => e.vendor }, { label: 'Date', cell: (e) => day(e.spent_on) }, { label: 'Amount', right: true, cell: (e) => amount(e.amount, e.currency) }]} />}
      </Loaded>
      {editing && (
        <Modal title={current ? 'Edit expense' : 'New expense'} onClose={() => setEditing(null)}>
          <RecordForm submit="Save" onCancel={() => setEditing(null)}
            fields={[
              { name: 'description', label: 'Description', required: true, value: current?.description }, { name: 'category', label: 'Category', type: 'select', required: true, half: true, options: choices(EXPENSE_CATEGORIES), value: current?.category ?? 'software' },
              { name: 'vendor', label: 'Vendor', half: true, value: current?.vendor }, { name: 'amount', label: 'Amount', type: 'number', required: true, half: true, value: current?.amount }, { name: 'currency', label: 'Currency', required: true, half: true, value: current?.currency ?? 'USD' },
              { name: 'spent_on', label: 'Date', type: 'date', required: true, value: current?.spent_on ?? isoDay() },
            ]}
            onSubmit={async (body) => { await save.mutateAsync(current ? { method: 'patch', path: `/business/expenses/${current.id}`, body } : { path: '/business/expenses', body }); setEditing(null); }} />
          {current && <button type="button" className="mt-3 text-sm text-red-700 underline" onClick={() => window.confirm('Delete this expense for good?') && void save.mutateAsync({ method: 'delete', path: `/business/expenses/${current.id}` }).then(() => setEditing(null))}>Delete expense</button>}
        </Modal>
      )}
    </div>
  );
}

function Targets(): JSX.Element {
  const canManage = useAuth().hasPermission('finance.manage');
  const targets = useBusiness<RevenueTarget[]>('/business/revenue-targets');
  const save = useSave();
  const [adding, setAdding] = useState(false);
  return (
    <div>
      {canManage && <div className="mb-4 flex justify-end"><Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New target</Button></div>}
      <Loaded query={targets} empty={<Empty icon={Target} title="No targets yet" text="Set how much you want to collect in a month. Cloudi and the command center compare against it." />}>
        {(rows) => <Table rows={rows} columns={[{ label: 'Month', cell: (t) => monthName(t.month) }, { label: 'Target', right: true, cell: (t) => amount(t.amount, t.currency) }, ...(canManage ? [{ label: 'Remove', right: true, cell: (t: RevenueTarget) => <button type="button" className="text-sm text-ink-500 underline" onClick={() => void save.mutateAsync({ method: 'delete', path: `/business/revenue-targets/${t.id}` })}>Remove</button> }] : [])]} />}
      </Loaded>
      {adding && (
        <Modal title="New target" onClose={() => setAdding(false)}>
          <RecordForm submit="Save" onCancel={() => setAdding(false)} fields={[{ name: 'month', label: 'Month', type: 'month', required: true, value: isoDay().slice(0, 7) }, { name: 'amount', label: 'Collected revenue', type: 'number', required: true, half: true }, { name: 'currency', label: 'Currency', required: true, half: true, value: 'USD' }]}
            onSubmit={async (body) => { await save.mutateAsync({ path: '/business/revenue-targets', body }); setAdding(false); }} />
        </Modal>
      )}
    </div>
  );
}
