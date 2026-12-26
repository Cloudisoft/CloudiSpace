import { useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Clock, FileDown, UserRound } from 'lucide-react';
import { DOCUMENT_KINDS, LEAVE_TYPES, type Attendance, type Compensation, type Department, type Employee, type EmployeeDocument, type LeaveRequest, type Payslip } from '@cloudios/shared';
import { choices, Empty, Facts, Loaded, Modal, PageHeader, RecordForm, selectClass, Status, Table } from '../../components/kit';
import { Alert, Button, Card } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, useSave } from '../../hooks/useBusiness';
import { api, describeApiError } from '../../lib/apiClient';
import { amount, dateTime, day, isoDay, monthName, words } from '../../lib/format';
import { useQueryClient } from '@tanstack/react-query';
import { employeeFields, hours, LeaveTable, useEmployees } from './PeoplePage';

export function PersonPage(): JSX.Element {
  const { id } = useParams();
  const { me } = useAuth();
  const person = useBusiness<Employee>(`/business/employees/${id}`);
  return (
    <div>
      <Link to="/people" className="text-sm text-royal-700 hover:underline">All employees</Link>
      <Loaded query={person}>{(e) => <Person employee={e} mine={e.user_id === me?.user.id} />}</Loaded>
    </div>
  );
}

/** What everyone sees of themselves: hours, leave, payslips, documents. */
export function MyHrPage(): JSX.Element {
  const { me } = useAuth();
  const own = useBusiness<Employee[]>('/business/employees', { user_id: me?.user.id }, Boolean(me));
  return (
    <Loaded query={own} empty={<><PageHeader title="My HR" /><Empty icon={UserRound} title="You have no employee record yet" text="Ask HR to add you as an employee with the email you sign in with." /></>}>
      {(rows) => <Person employee={rows[0]!} mine />}
    </Loaded>
  );
}

const Section = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section><div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-base font-semibold text-ink-900">{title}</h2>{action}</div>{children}</section>
);
const none = (text: string) => <p className="text-sm text-ink-500">{text}</p>;

function Person({ employee: e, mine }: { employee: Employee; mine: boolean }): JSX.Element {
  const { hasPermission } = useAuth();
  const manage = hasPermission('employees.manage');
  const pay = hasPermission('compensation.view');
  const managePay = hasPermission('compensation.manage');
  const docs = hasPermission('documents.view') || mine;
  const manageDocs = hasPermission('documents.manage');
  const departments = (useBusiness<Department[]>('/business/departments').data ?? []).map((d) => ({ value: d.id, label: d.name }));
  const { nameOf, options } = useEmployees();
  const filter = { employee_id: e.id, page_size: 50 };
  const compensation = useBusiness<Compensation[]>('/business/compensation', filter, pay || mine);
  const payslips = useBusiness<Payslip[]>('/business/payslips', filter, pay || mine);
  const documents = useBusiness<EmployeeDocument[]>('/business/employee-documents', filter, docs);
  const leave = useBusiness<LeaveRequest[]>('/business/leave-requests', filter);
  const attendance = useBusiness<Attendance[]>('/business/attendance', { employee_id: e.id, page_size: 14 });
  const save = useSave();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<'edit' | 'salary' | 'leave' | 'document' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<string>('contract');
  const [uploading, setUploading] = useState(false);
  const close = () => { setOpen(null); setError(null); };
  const act = (work: Promise<unknown>) => { setError(null); work.catch((err) => setError(describeApiError(err))); };
  const working = attendance.data?.find((a) => !a.check_out_at);

  const upload = async () => {
    const chosen = file.current?.files?.[0];
    if (!chosen) return setError('Choose a file.');
    setUploading(true);
    setError(null);
    try {
      await api.upload(`/business/employees/${e.id}/documents?kind=${kind}`, chosen);
      await queryClient.invalidateQueries({ queryKey: ['business'] });
      close();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setUploading(false);
    }
  };
  const download = async (d: EmployeeDocument) => {
    const url = URL.createObjectURL(await api.getBlob(`/business/employee-documents/${d.id}/file`));
    const link = document.createElement('a');
    link.href = url;
    link.download = d.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div>
      <PageHeader title={e.full_name} note={e.job_title}>
        {mine && <Button onClick={() => act(save.mutateAsync({ path: '/business/attendance/clock' }))} disabled={save.isPending || attendance.isLoading}><Clock className="h-4 w-4" /> {working ? 'Clock out' : 'Clock in'}</Button>}
        {manage && <Button variant="secondary" onClick={() => setOpen('edit')}>Edit</Button>}
      </PageHeader>
      {error && !open && <div className="mb-4" role="alert"><Alert>{error}</Alert></div>}
      <div className="space-y-8">
        <Card><Facts items={[
          ['Work email', e.work_email], ['Phone', e.phone], ['Department', departments.find((d) => d.value === e.department_id)?.label], ['Reports to', nameOf(e.manager_id)],
          ['Employment', words(e.employment_type)], ['Status', <Status key="s" value={e.status} />], ['Joined', day(e.joined_on)], ['User account', e.user_id ? 'Linked' : 'No login with this email yet'],
        ]} /></Card>
        <Section title="Leave" action={(mine || manage) && <Button variant="secondary" onClick={() => setOpen('leave')}>Request leave</Button>}>
          <Loaded query={leave} empty={none('No leave requests.')}>{(rows) => <LeaveTable rows={rows} mine={mine} />}</Loaded>
        </Section>
        <Section title="Attendance">
          <Loaded query={attendance} empty={none('No entries yet.')}>
            {(rows) => <Table rows={rows} columns={[{ label: 'In', cell: (a) => dateTime(a.check_in_at) }, { label: 'Out', cell: (a) => (a.check_out_at ? dateTime(a.check_out_at) : 'Working now') }, { label: 'Time', right: true, cell: hours }]} />}
          </Loaded>
        </Section>
        {(pay || mine) && (
          <Section title="Pay" action={managePay && <Button variant="secondary" onClick={() => setOpen('salary')}>Set salary</Button>}>
            <div className="space-y-4">
              <Loaded query={compensation} empty={none('No salary recorded.')}>
                {(rows) => <Table rows={rows} columns={[{ label: 'From', cell: (c) => day(c.effective_from) }, { label: 'Note', cell: (c) => c.note }, { label: 'Per year', right: true, cell: (c) => amount(c.annual_amount, c.currency) }]} />}
              </Loaded>
              <Loaded query={payslips} empty={none('No payslips yet.')}>
                {(rows) => <Table rows={rows} columns={[{ label: 'Payslip', cell: (s) => (s.payroll_runs ? monthName(s.payroll_runs.month) : '') }, { label: 'Status', cell: (s) => s.payroll_runs && <Status value={s.payroll_runs.status} /> },
                  { label: 'Base', right: true, cell: (s) => amount(s.base, s.payroll_runs?.currency ?? '') }, { label: 'Additions', right: true, cell: (s) => amount(s.additions, s.payroll_runs?.currency ?? '') }, { label: 'Deductions', right: true, cell: (s) => amount(s.deductions, s.payroll_runs?.currency ?? '') }, { label: 'Net', right: true, cell: (s) => amount(s.net, s.payroll_runs?.currency ?? '') }]} />}
              </Loaded>
            </div>
          </Section>
        )}
        {docs && (
          <Section title="Documents" action={manageDocs && <Button variant="secondary" onClick={() => setOpen('document')}>Upload</Button>}>
            <Loaded query={documents} empty={none('No documents.')}>
              {(rows) => <Table rows={rows} columns={[{ label: 'Name', cell: (d) => d.name }, { label: 'Kind', cell: (d) => words(d.kind) }, { label: 'Added', cell: (d) => day(d.created_at) }, { label: 'Actions', right: true, cell: (d) => (
                <span className="flex justify-end gap-2"><Button variant="ghost" aria-label={`Download ${d.name}`} onClick={() => act(download(d))}><FileDown className="h-4 w-4" /></Button>
                  {manageDocs && <Button variant="ghost" onClick={() => window.confirm(`Delete "${d.name}" for good?`) && act(save.mutateAsync({ method: 'delete', path: `/business/employee-documents/${d.id}` }))}>Delete</Button>}</span>
              ) }]} />}
            </Loaded>
          </Section>
        )}
      </div>
      {open === 'edit' && <Modal title="Edit employee" onClose={close} wide><RecordForm submit="Save" onCancel={close} fields={employeeFields(departments, options, e)} onSubmit={async (body) => { await save.mutateAsync({ method: 'patch', path: `/business/employees/${e.id}`, body }); close(); }} /></Modal>}
      {open === 'salary' && <Modal title="Set salary" onClose={close}><RecordForm submit="Save" onCancel={close}
        fields={[{ name: 'annual_amount', label: 'Per year', type: 'number', required: true, half: true, value: compensation.data?.[0]?.annual_amount }, { name: 'currency', label: 'Currency', required: true, half: true, value: compensation.data?.[0]?.currency ?? 'USD' }, { name: 'effective_from', label: 'From', type: 'date', required: true, value: isoDay(), hint: 'Earlier salaries stay in the history' }, { name: 'note', label: 'Note' }]}
        onSubmit={async (body) => { await save.mutateAsync({ path: '/business/compensation', body: { ...body, employee_id: e.id } }); close(); }} /></Modal>}
      {open === 'leave' && <Modal title="Request leave" onClose={close}><RecordForm submit="Send request" onCancel={close}
        fields={[{ name: 'leave_type', label: 'Type', type: 'select', required: true, options: choices(LEAVE_TYPES), value: 'annual' }, { name: 'starts_on', label: 'First day', type: 'date', required: true, half: true }, { name: 'ends_on', label: 'Last day', type: 'date', required: true, half: true }, { name: 'reason', label: 'Reason', type: 'textarea' }]}
        onSubmit={async (body) => { await save.mutateAsync({ path: '/business/leave-requests', body: { ...body, employee_id: e.id } }); close(); }} /></Modal>}
      {open === 'document' && (
        <Modal title="Upload document" onClose={close}>
          <div className="space-y-4">
            <select aria-label="Kind" className={selectClass} value={kind} onChange={(ev) => setKind(ev.target.value)}>{choices(DOCUMENT_KINDS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            <input ref={file} type="file" aria-label="File" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" className="block w-full text-sm" />
            <p className="text-xs text-ink-500">PDF, Word, PNG or JPEG, up to 15 MB. Only {e.full_name} and people with access to documents can open it.</p>
            {error && <div role="alert"><Alert>{error}</Alert></div>}
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Cancel</Button><Button onClick={() => void upload()} disabled={uploading}>{uploading ? 'Uploading…' : 'Upload'}</Button></div>
          </div>
        </Modal>
      )}
    </div>
  );
}
