import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, CalendarDays, Contact, Plus } from 'lucide-react';
import { EMPLOYMENT_TYPES, LEAVE_TYPES, type Attendance, type Department, type Employee, type LeaveAllowance, type LeaveRequest, type PayrollRun, type Payslip } from '@cloudios/shared';
import { choices, Empty, Loaded, Modal, PageHeader, RecordForm, selectClass, Status, Table, Tabs, useTab, type Field } from '../../components/kit';
import { Alert, Button, Card, Input } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';
import { describeApiError } from '../../lib/apiClient';
import { amount, dateTime, day, isoDay, monthName, words } from '../../lib/format';

export const useEmployees = (enabled = true) => {
  const query = useBusiness<Employee[]>('/business/employees', { page_size: 500 }, enabled);
  const nameOf = (id: string | null) => query.data?.find((e) => e.id === id)?.full_name ?? '';
  return { query, nameOf, options: (query.data ?? []).map((e) => ({ value: e.id, label: e.full_name })) };
};
export const employeeFields = (departments: Field['options'], managers: Field['options'], e?: Employee): Field[] => [
  { name: 'full_name', label: 'Full name', required: true, half: true, value: e?.full_name },
  { name: 'job_title', label: 'Job title', required: true, half: true, value: e?.job_title },
  { name: 'work_email', label: 'Work email', type: 'email', required: true, half: true, value: e?.work_email, hint: 'A login with the same email is linked by itself' },
  { name: 'phone', label: 'Phone', type: 'tel', half: true, value: e?.phone },
  { name: 'department_id', label: 'Department', type: 'select', options: departments, none: 'None', half: true, value: e?.department_id },
  { name: 'manager_id', label: 'Reports to', type: 'select', options: managers?.filter((m) => m.value !== e?.id), none: 'Nobody', half: true, value: e?.manager_id },
  { name: 'employment_type', label: 'Employment', type: 'select', required: true, options: choices(EMPLOYMENT_TYPES), half: true, value: e?.employment_type ?? 'full_time' },
  { name: 'status', label: 'Status', type: 'select', required: true, options: choices(['active', 'on_leave', 'left']), half: true, value: e?.status ?? 'active' },
  { name: 'joined_on', label: 'Joined', type: 'date', half: true, value: e?.joined_on },
  ...(e ? [{ name: 'left_on', label: 'Left', type: 'date' as const, half: true, value: e.left_on }] : []),
];

export function PeoplePage(): JSX.Element {
  const { hasPermission } = useAuth();
  const all = hasPermission('employees.view_all');
  const pay = hasPermission('compensation.view');
  const tabs = [
    { id: 'employees', label: 'Employees' }, { id: 'leave', label: 'Leave' }, { id: 'attendance', label: 'Attendance' },
    ...(all ? [{ id: 'departments', label: 'Departments' }] : []), ...(pay ? [{ id: 'payroll', label: 'Payroll' }] : []),
  ];
  const [tab, setTab] = useTab(tabs.map((t) => t.id));
  return (
    <div>
      <PageHeader title="HR" note={all ? undefined : 'The people you manage.'} />
      <Tabs tabs={tabs} current={tab} onChange={setTab} />
      {tab === 'employees' && <Employees />}
      {tab === 'leave' && <Leave />}
      {tab === 'attendance' && <AttendanceList />}
      {tab === 'departments' && <Departments />}
      {tab === 'payroll' && <Payroll />}
    </div>
  );
}

const useDepartments = () => useBusiness<Department[]>('/business/departments');

function Employees(): JSX.Element {
  const navigate = useNavigate();
  const canManage = useAuth().hasPermission('employees.manage');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('active,on_leave');
  const [adding, setAdding] = useState(false);
  const list = useBusiness<Employee[]>('/business/employees', { q, status, page_size: 500 });
  const { nameOf, options } = useEmployees();
  const departments = (useDepartments().data ?? []).map((d) => ({ value: d.id, label: d.name }));
  const save = useSave<Employee>();
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input type="search" aria-label="Search employees" placeholder="Search name or job title" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Status" className={`${selectClass} !w-44`} value={status} onChange={(e) => setStatus(e.target.value)}><option value="active,on_leave">Current</option><option value="left">Left</option></select>
        {canManage && <Button className="ml-auto" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New employee</Button>}
      </div>
      <Loaded query={list} empty={<Empty icon={Contact} title={q ? 'Nobody matches' : 'Nobody here yet'} text={q ? 'Try another name.' : 'Employees show up here once they are added.'} />}>
        {(rows) => (
          <Table rows={rows} onRow={(e) => navigate(`/people/${e.id}`)} columns={[
            { label: 'Name', cell: (e) => e.full_name }, { label: 'Job title', cell: (e) => e.job_title }, { label: 'Department', cell: (e) => departments.find((d) => d.value === e.department_id)?.label ?? '' },
            { label: 'Reports to', cell: (e) => nameOf(e.manager_id) }, { label: 'Status', cell: (e) => <Status value={e.status} /> },
          ]} />
        )}
      </Loaded>
      {adding && (
        <Modal title="New employee" onClose={() => setAdding(false)} wide>
          <RecordForm submit="Add employee" onCancel={() => setAdding(false)} fields={employeeFields(departments, options)} onSubmit={async (body) => { const e = await save.mutateAsync({ path: '/business/employees', body }); navigate(`/people/${e.id}`); }} />
        </Modal>
      )}
    </div>
  );
}

/** Requests with the decisions the viewer may take. */
export function LeaveTable({ rows, nameOf, mine }: { rows: LeaveRequest[]; nameOf?: (id: string) => string; mine?: boolean }): JSX.Element {
  const { hasPermission } = useAuth();
  const save = useSave();
  const [error, setError] = useState<string | null>(null);
  const decide = (l: LeaveRequest, status: string) => { setError(null); save.mutateAsync({ method: 'patch', path: `/business/leave-requests/${l.id}`, body: { status } }).catch((e) => setError(describeApiError(e))); };
  const days = (l: LeaveRequest) => Math.round((Date.parse(l.ends_on) - Date.parse(l.starts_on)) / 86_400_000) + 1;
  return (
    <div>
      {error && <div className="mb-3" role="alert"><Alert>{error}</Alert></div>}
      <Table rows={rows} columns={[
        ...(nameOf ? [{ label: 'Employee', cell: (l: LeaveRequest) => nameOf(l.employee_id) }] : []),
        { label: 'Type', cell: (l) => words(l.leave_type) }, { label: 'From', cell: (l) => day(l.starts_on) }, { label: 'To', cell: (l) => day(l.ends_on) }, { label: 'Days', right: true, cell: days },
        { label: 'Reason', cell: (l) => l.reason }, { label: 'Status', cell: (l) => <Status value={l.status} /> },
        { label: 'Decision', right: true, cell: (l) => l.status === 'pending' && (mine
          ? <Button variant="ghost" onClick={() => decide(l, 'cancelled')}>Cancel request</Button>
          : hasPermission('leave.approve') && <span className="flex justify-end gap-2"><Button variant="secondary" onClick={() => decide(l, 'approved')}>Approve</Button><Button variant="ghost" onClick={() => decide(l, 'rejected')}>Reject</Button></span>) },
      ]} />
    </div>
  );
}

function Leave(): JSX.Element {
  const canManage = useAuth().hasPermission('employees.manage');
  const [status, setStatus] = useState('pending');
  const requests = useBusiness<LeaveRequest[]>('/business/leave-requests', { status, page_size: 500 });
  const { nameOf } = useEmployees();
  const allowances = useBusiness<LeaveAllowance[]>('/business/leave-allowances');
  const save = useSave();
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-8">
      <section>
        <select aria-label="Status" className={`${selectClass} mb-4 !w-44`} value={status} onChange={(e) => setStatus(e.target.value)}><option value="pending">To decide</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="">All</option></select>
        <Loaded query={requests} empty={<Empty icon={CalendarDays} title={status === 'pending' ? 'Nothing to decide' : 'No requests'} text="People ask for leave under My HR." />}>{(rows) => <LeaveTable rows={rows} nameOf={nameOf} />}</Loaded>
      </section>
      <section>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-semibold text-ink-900">Days per year</h2>{canManage && <Button variant="secondary" onClick={() => setAdding(true)}>Set an allowance</Button>}</div>
        <Loaded query={allowances} empty={<p className="text-sm text-ink-500">No limits set. Requests are not checked against a number of days.</p>}>
          {(rows) => <Table rows={rows} columns={[{ label: 'Type', cell: (a) => words(a.leave_type) }, { label: 'Days', right: true, cell: (a) => a.days_per_year }]} />}
        </Loaded>
      </section>
      {adding && (
        <Modal title="Days per year" onClose={() => setAdding(false)}>
          <RecordForm submit="Save" onCancel={() => setAdding(false)} fields={[{ name: 'leave_type', label: 'Type', type: 'select', required: true, options: choices(LEAVE_TYPES), value: 'annual', half: true }, { name: 'days_per_year', label: 'Days', type: 'number', required: true, half: true }]}
            onSubmit={async (body) => {
              const existing = allowances.data?.find((a) => a.leave_type === body.leave_type);
              await save.mutateAsync(existing ? { method: 'patch', path: `/business/leave-allowances/${existing.id}`, body: { days_per_year: body.days_per_year } } : { path: '/business/leave-allowances', body });
              setAdding(false);
            }} />
        </Modal>
      )}
    </div>
  );
}

export const hours = (a: Attendance): string => {
  const minutes = Math.round((Date.parse(a.check_out_at ?? new Date().toISOString()) - Date.parse(a.check_in_at)) / 60_000);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
function AttendanceList(): JSX.Element {
  const canManage = useAuth().hasPermission('employees.manage');
  const [employee, setEmployee] = useState('');
  const list = useBusiness<Attendance[]>('/business/attendance', { employee_id: employee, page_size: 200 });
  const { nameOf, options } = useEmployees();
  const save = useSave();
  const [editing, setEditing] = useState<Attendance | 'new' | null>(null);
  const current = editing === 'new' ? null : editing;
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-3">
        <select aria-label="Employee" className={`${selectClass} !w-56`} value={employee} onChange={(e) => setEmployee(e.target.value)}><option value="">Everyone</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        {canManage && <Button variant="secondary" className="ml-auto" onClick={() => setEditing('new')}>Add missing entry</Button>}
      </div>
      <Loaded query={list} empty={<Empty icon={CalendarDays} title="No attendance yet" text="People clock in and out under My HR." />}>
        {(rows) => <Table rows={rows} onRow={canManage ? setEditing : undefined} columns={[
          { label: 'Employee', cell: (a) => nameOf(a.employee_id) }, { label: 'In', cell: (a) => dateTime(a.check_in_at) }, { label: 'Out', cell: (a) => (a.check_out_at ? dateTime(a.check_out_at) : 'Working now') },
          { label: 'Time', right: true, cell: hours }, { label: 'Note', cell: (a) => [a.corrected && 'Corrected by HR', a.note].filter(Boolean).join(': ') },
        ]} />}
      </Loaded>
      {editing && (
        <Modal title={current ? `Correct entry of ${nameOf(current.employee_id)}` : 'Add missing entry'} onClose={() => setEditing(null)}>
          <RecordForm submit="Save" onCancel={() => setEditing(null)} fields={[
            ...(current ? [] : [{ name: 'employee_id', label: 'Employee', type: 'select' as const, required: true, options }]),
            { name: 'check_in_at', label: 'In', type: 'datetime', required: true, half: true, value: current?.check_in_at }, { name: 'check_out_at', label: 'Out', type: 'datetime', half: true, value: current?.check_out_at }, { name: 'note', label: 'Note', value: current?.note },
          ]} onSubmit={async (body) => { await save.mutateAsync(current ? { method: 'patch', path: `/business/attendance/${current.id}`, body } : { path: '/business/attendance', body }); setEditing(null); }} />
        </Modal>
      )}
    </div>
  );
}

function Departments(): JSX.Element {
  const canManage = useAuth().hasPermission('employees.manage');
  const list = useDepartments();
  const { options, nameOf } = usePeople();
  const { query } = useEmployees();
  const save = useSave();
  const [editing, setEditing] = useState<Department | 'new' | null>(null);
  const current = editing === 'new' ? null : editing;
  return (
    <div>
      {canManage && <div className="mb-4 flex justify-end"><Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> New department</Button></div>}
      <Loaded query={list} empty={<Empty icon={Contact} title="No departments yet" text="The head of a department sees the work of everyone in it." />}>
        {(rows) => <Table rows={rows} onRow={canManage ? setEditing : undefined} columns={[{ label: 'Department', cell: (d) => d.name }, { label: 'Head', cell: (d) => nameOf(d.manager_id) }, { label: 'People', right: true, cell: (d) => query.data?.filter((e) => e.department_id === d.id && e.status !== 'left').length ?? '' }]} />}
      </Loaded>
      {editing && (
        <Modal title={current ? 'Edit department' : 'New department'} onClose={() => setEditing(null)}>
          <RecordForm submit="Save" onCancel={() => setEditing(null)} fields={[{ name: 'name', label: 'Name', required: true, value: current?.name }, { name: 'manager_id', label: 'Head', type: 'select', options, none: 'Nobody', value: current?.manager_id, hint: 'Sees the work of everyone in the department. Needs a user account.' }]}
            onSubmit={async (body) => { await save.mutateAsync(current ? { method: 'patch', path: `/business/departments/${current.id}`, body } : { path: '/business/departments', body }); setEditing(null); }} />
        </Modal>
      )}
    </div>
  );
}

function Payroll(): JSX.Element {
  const canManage = useAuth().hasPermission('compensation.manage');
  const runs = useBusiness<PayrollRun[]>('/business/payroll-runs');
  const save = useSave<PayrollRun>();
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const run = runs.data?.find((r) => r.id === openId);
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-ink-500">A new run takes each salary from the employee's compensation. Taxes are not calculated: enter them as deductions.</p>
        {canManage && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New payroll</Button>}
      </div>
      <Loaded query={runs} empty={<Empty icon={Banknote} title="No payroll yet" text="Set the compensation of your employees first, then create a run for a month." />}>
        {(rows) => <Table rows={rows} onRow={(r) => setOpenId(r.id)} columns={[{ label: 'Month', cell: (r) => monthName(r.month) }, { label: 'Currency', cell: (r) => r.currency }, { label: 'Status', cell: (r) => <Status value={r.status} /> }, { label: 'Paid on', cell: (r) => day(r.paid_on) }]} />}
      </Loaded>
      {adding && (
        <Modal title="New payroll" onClose={() => setAdding(false)}>
          <RecordForm submit="Create payroll" onCancel={() => setAdding(false)} fields={[{ name: 'month', label: 'Month', type: 'month', required: true, half: true, value: isoDay().slice(0, 7) }, { name: 'currency', label: 'Currency', required: true, half: true, value: 'USD', hint: 'Covers everyone paid in this currency' }]}
            onSubmit={async (body) => { const r = await save.mutateAsync({ path: '/business/payroll-runs', body }); setAdding(false); setOpenId(r.id); }} />
        </Modal>
      )}
      {run && <RunDialog run={run} canManage={canManage} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function RunDialog({ run, canManage, onClose }: { run: PayrollRun; canManage: boolean; onClose: () => void }): JSX.Element {
  const slips = useBusiness<Payslip[]>('/business/payslips', { payroll_run_id: run.id, page_size: 500 });
  const { nameOf } = useEmployees();
  const save = useSave();
  const [editing, setEditing] = useState<Payslip | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = (work: Promise<unknown>) => { setError(null); work.catch((e) => setError(describeApiError(e))); };
  const setStatus = (body: unknown) => act(save.mutateAsync({ method: 'patch', path: `/business/payroll-runs/${run.id}`, body }));
  const total = (slips.data ?? []).reduce((sum, s) => sum + s.net, 0);
  return (
    <Modal title={`Payroll ${monthName(run.month)}, ${run.currency}`} onClose={onClose} wide>
      {editing ? (
        <RecordForm submit="Save payslip" onCancel={() => setEditing(null)} fields={[
          { name: 'additions', label: 'Additions', type: 'number', required: true, half: true, value: editing.additions, hint: 'Bonus, reimbursement' }, { name: 'deductions', label: 'Deductions', type: 'number', required: true, half: true, value: editing.deductions, hint: 'Tax, insurance, unpaid leave' }, { name: 'note', label: 'Note', value: editing.note },
        ]} onSubmit={async (body) => { await save.mutateAsync({ method: 'patch', path: `/business/payslips/${editing.id}`, body }); setEditing(null); }} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3"><Status value={run.status} /><span className="text-sm text-ink-700">Total to pay: <strong>{amount(total, run.currency)}</strong></span></div>
          {error && <div className="mb-3" role="alert"><Alert>{error}</Alert></div>}
          <Loaded query={slips} empty={<Card><p className="text-sm text-ink-500">Nobody has a salary in {run.currency} for this month. Set it on the employee's page, delete this run and create it again.</p></Card>}>
            {(rows) => <Table rows={rows} onRow={canManage && run.status === 'draft' ? setEditing : undefined} columns={[
              { label: 'Employee', cell: (s) => nameOf(s.employee_id) }, { label: 'Base', right: true, cell: (s) => amount(s.base, run.currency) }, { label: 'Additions', right: true, cell: (s) => amount(s.additions, run.currency) },
              { label: 'Deductions', right: true, cell: (s) => amount(s.deductions, run.currency) }, { label: 'Net', right: true, cell: (s) => amount(s.net, run.currency) },
            ]} />}
          </Loaded>
          {canManage && (
            <div className="mt-5 flex justify-end gap-2">
              {run.status === 'draft' && <Button variant="ghost" onClick={() => window.confirm('Delete this payroll and its payslips?') && act(save.mutateAsync({ method: 'delete', path: `/business/payroll-runs/${run.id}` }).then(onClose))}>Delete</Button>}
              {run.status === 'draft' && <Button onClick={() => setStatus({ status: 'approved' })}>Approve</Button>}
              {run.status === 'approved' && <Button variant="secondary" onClick={() => setStatus({ status: 'draft' })}>Back to draft</Button>}
              {run.status === 'approved' && <Button onClick={() => window.confirm('Mark as paid? This adds the cost before deductions to your expenses and can\'t be undone. No money is sent.') && setStatus({ status: 'paid', paid_on: isoDay() })}>Mark as paid</Button>}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
