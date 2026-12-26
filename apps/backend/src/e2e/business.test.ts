import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { E2E, World, type Member } from './helpers.js';

const today = new Date().toISOString().slice(0, 10);
const month = today.slice(0, 7);

describe.skipIf(!E2E)('business modules on a real database', () => {
  let w: World;
  let owner: Member;
  let manager: Member;
  let anna: Member;
  let ben: Member;
  let stranger: Member;
  const emp: Record<string, string> = {};

  const post = async (who: Member, path: string, body: unknown) => {
    const res = await w.call(who, 'POST', `/business${path}`, body);
    expect(res.status, `${path}: ${res.message}`).toBe(201);
    return res.data;
  };
  const patch = (who: Member, path: string, body: unknown) => w.call(who, 'PATCH', `/business${path}`, body);
  const get = (who: Member, path: string) => w.call(who, 'GET', `/business${path}`);

  beforeAll(async () => {
    w = new World();
    stranger = await w.signup('Stranger');
    owner = await w.signup('Owner');
    manager = await w.invite(owner, 'Manager', 'MANAGER');
    anna = await w.invite(owner, 'Anna', 'AGENT');
    ben = await w.invite(owner, 'Ben', 'AGENT');
    emp.manager = (await post(owner, '/employees', { full_name: 'Manager', work_email: manager.email })).id;
    // Anna reports to the manager, Ben does not.
    emp.anna = (await post(owner, '/employees', { full_name: 'Anna', work_email: anna.email, manager_id: emp.manager })).id;
    emp.ben = (await post(owner, '/employees', { full_name: 'Ben', work_email: ben.email })).id;
  }, 60_000);
  afterAll(() => w?.app.close());

  it('runs from lead to collected revenue', async () => {
    const lead = await post(owner, '/crm-leads', { title: 'New website', contact_name: 'Pat Doe', company: 'Doe Inc', email: 'pat@doe.example', value: 5000, currency: 'USD' });
    expect(lead.stage).toBe('new_lead');
    const assigned = await patch(manager, `/crm-leads/${lead.id}`, { owner_id: anna.id });
    expect(assigned.status).toBe(404); // not visible to the manager yet
    expect((await patch(owner, `/crm-leads/${lead.id}`, { owner_id: anna.id })).data.stage).toBe('lead_assigned');

    expect((await patch(anna, `/crm-leads/${lead.id}`, { stage: 'initial_payment_received' })).status).toBe(422);
    const won = await patch(anna, `/crm-leads/${lead.id}`, { stage: 'won' });
    expect(won.data.client_id).toBeTruthy();
    expect((await patch(anna, `/crm-leads/${lead.id}`, { value: 1 })).status).toBe(422);

    const invoice = await post(owner, '/invoices', { number: 'INV-1', client_id: won.data.client_id, crm_lead_id: lead.id, amount: 5000, currency: 'USD', status: 'issued' });
    await post(owner, '/payments', { invoice_id: invoice.id, amount: 2000, received_on: today });
    const tooMuch = await w.call(owner, 'POST', '/business/payments', { invoice_id: invoice.id, amount: 3001, received_on: today });
    expect(tooMuch.message).toContain('3000');
    expect((await get(anna, `/crm-leads/${lead.id}`)).data.stage).toBe('initial_payment_received');

    const project = await post(owner, '/projects', { name: 'Website', crm_lead_id: lead.id, manager_id: manager.id });
    expect(project.client_id).toBe(won.data.client_id);
    expect((await get(anna, `/crm-leads/${lead.id}`)).data.stage).toBe('project_created');

    const task = await post(manager, '/tasks', { title: 'Design', project_id: project.id, assignee_id: anna.id, checklist: [{ text: 'Logo', done: false }] });
    expect((await patch(anna, `/tasks/${task.id}`, { status: 'completed' })).message).toContain('checklist');
    expect((await patch(anna, `/tasks/${task.id}`, { title: 'Easier' })).status).toBe(422);
    const done = await patch(anna, `/tasks/${task.id}`, { status: 'completed', checklist: [{ text: 'Logo', done: true }], actual_hours: 3 });
    expect(done.data.completed_at).toBeTruthy();

    const { data: m } = await get(owner, `/metrics?from=${month}-01&to=${today}`);
    expect(m.crm.booked).toEqual({ USD: 5000 });
    expect(m.finance.invoiced).toEqual({ USD: 5000 });
    expect(m.finance.collected).toEqual({ USD: 2000 });
    expect(m.finance.outstanding).toEqual({ USD: 3000 });
    expect(m.tasks.completed).toBe(1);

    const timeline = (await get(anna, `/crm-activities?lead_id=${lead.id}`)).data.map((a: { kind: string }) => a.kind);
    expect(timeline).toEqual(expect.arrayContaining(['created', 'assigned', 'stage']));
  });

  it('keeps organizations apart, through the API and straight at the database', async () => {
    const lead = await post(owner, '/crm-leads', { title: 'Secret', contact_name: 'X', phone: '+14155550100' });
    expect((await get(stranger, `/crm-leads/${lead.id}`)).status).toBe(404);
    for (const table of ['crm_leads', 'employees', 'clients', 'projects', 'tasks', 'invoices', 'payments', 'employee_compensation', 'attendance', 'payslips', 'cloudi_runs', 'audit_logs']) {
      const res = await w.direct(stranger, 'GET', `/${table}?select=organization_id&organization_id=eq.${w.orgId}`);
      expect(res.status === 200 ? res.data : [], table).toEqual([]);
    }
    const planted = await w.direct(stranger, 'POST', '/crm_leads', { organization_id: w.orgId, title: 'Planted', contact_name: 'X', phone: '1' });
    expect(planted.data[0]?.organization_id).not.toBe(w.orgId);
    // Nor point at another organization's people.
    expect((await w.call(stranger, 'POST', '/business/tasks', { title: 'T', assignee_id: anna.id })).status).toBe(422);
  });

  it('limits people to their own work and managers to their team', async () => {
    const forAnna = await post(owner, '/tasks', { title: 'For Anna', assignee_id: anna.id });
    const forBen = await post(owner, '/tasks', { title: 'For Ben', assignee_id: ben.id });
    const ids = async (who: Member) => (await get(who, '/tasks')).data.map((t: { id: string }) => t.id);
    expect(await ids(anna)).not.toContain(forBen.id);
    expect(await ids(manager)).toContain(forAnna.id);
    expect(await ids(manager)).not.toContain(forBen.id);
    expect((await w.call(anna, 'POST', '/business/tasks', { title: 'T', assignee_id: ben.id })).status).toBe(422);
    expect((await get(owner, '/invoices')).data).not.toEqual([]);
    expect((await get(anna, '/invoices')).data).toEqual([]);
    expect((await get(anna, `/metrics?from=${today}&to=${today}`)).data.finance).toBeNull();
    expect((await get(anna, '/employees')).data).toHaveLength(1);
    expect((await get(manager, '/employees')).data.map((e: { full_name: string }) => e.full_name).sort()).toEqual(['Anna', 'Manager']);
  });

  it('keeps pay and documents private, also from managers and administrators', async () => {
    await post(owner, '/compensation', { employee_id: emp.anna, annual_amount: 60000, currency: 'USD', effective_from: '2024-01-01' });
    const admin = await w.invite(owner, 'Admin', 'ADMIN');
    for (const who of [manager, ben, admin]) expect((await get(who, `/compensation?employee_id=${emp.anna}`)).data).toEqual([]);
    expect((await get(anna, '/compensation')).data[0].annual_amount).toBe(60000);

    const run = await post(owner, '/payroll-runs', { month, currency: 'USD' });
    const [slip] = (await get(owner, `/payslips?payroll_run_id=${run.id}`)).data;
    expect(slip.base).toBe(5000);
    expect((await get(anna, '/payslips')).data).toEqual([]);
    await patch(owner, `/payslips/${slip.id}`, { deductions: 500 });
    expect((await patch(owner, `/payroll-runs/${run.id}`, { status: 'approved' })).status).toBe(200);
    expect((await get(anna, '/payslips')).data[0].net).toBe(4500);
    expect((await get(ben, '/payslips')).data).toEqual([]);
    expect((await patch(owner, `/payslips/${slip.id}`, { deductions: 0 })).status).toBe(422);
    expect((await patch(owner, `/payroll-runs/${run.id}`, { status: 'paid' })).status).toBe(200);
    expect((await get(owner, '/expenses?category=payroll')).data[0].amount).toBe(5000);

    // The log says that pay changed, never to what.
    const log = await w.admin().from('audit_logs').select('new_value').eq('organization_id', w.orgId).eq('entity_type', 'employee_compensation');
    expect(JSON.stringify(log.data)).not.toContain('60000');
    const seen = (await w.call(admin, 'GET', '/audit-logs?page_size=100')).data.map((l: { entity_type: string }) => l.entity_type);
    expect(seen).not.toContain('employee_compensation');
    expect(seen).toContain('employees');

    // An administrator can't give themselves more.
    const roles = (await w.call(admin, 'GET', '/roles')).data as { id: string; name: string }[];
    expect((await w.call(admin, 'POST', '/roles', { name: 'Sneaky', permission_keys: ['compensation.view'] })).status).toBe(403);
    expect((await w.call(admin, 'PATCH', `/users/${admin.id}`, { role_id: roles.find((r) => r.name === 'SUPER_ADMIN')!.id })).status).toBe(403);
    expect((await w.call(admin, 'PATCH', `/users/${owner.id}`, { role_id: roles.find((r) => r.name === 'VIEWER')!.id })).status).toBe(403);
    expect((await w.direct(admin, 'POST', '/user_roles', { user_id: admin.id, role_id: roles.find((r) => r.name === 'SUPER_ADMIN')!.id, organization_id: w.orgId })).status).toBeGreaterThanOrEqual(400);
  });

  it('stores employee documents for the person and HR only', async () => {
    const boundary = 'x';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="contract.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1\r\n--${boundary}--\r\n`;
    const upload = (who: Member) => w.app.inject({
      method: 'POST', url: `/api/v1/business/employees/${emp.anna}/documents?kind=contract`, payload,
      headers: { authorization: `Bearer ${who.token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect((await upload(manager)).statusCode).toBe(403);
    const { id } = (await upload(owner)).json().data;
    const file = (who: Member) => w.app.inject({ url: `/api/v1/business/employee-documents/${id}/file`, headers: { authorization: `Bearer ${who.token}` } });
    expect((await file(anna)).body).toBe('%PDF-1');
    for (const who of [manager, ben, stranger]) expect((await file(who)).statusCode).toBe(404);
    expect((await w.call(owner, 'DELETE', `/business/employee-documents/${id}`)).status).toBe(200);
  });

  it('handles attendance and leave', async () => {
    const clockedIn = await w.call(anna, 'POST', '/business/attendance/clock');
    expect(clockedIn.data.check_out_at).toBeNull();
    // Nobody can backdate their own time.
    const forged = await w.direct(anna, 'PATCH', `/attendance?id=eq.${clockedIn.data.id}`, { check_in_at: '2020-01-01T00:00:00Z' });
    expect(forged.data[0].check_in_at).not.toContain('2020');
    expect((await w.call(anna, 'POST', '/business/attendance/clock')).data.check_out_at).toBeNull(); // the forged update clocked out, this opens a new entry
    expect((await get(ben, `/attendance?employee_id=${emp.anna}`)).data).toEqual([]);

    const leave = await post(anna, '/leave-requests', { employee_id: emp.anna, leave_type: 'annual', starts_on: '2030-05-01', ends_on: '2030-05-03' });
    expect((await w.call(anna, 'POST', '/business/leave-requests', { employee_id: emp.anna, leave_type: 'sick', starts_on: '2030-05-02', ends_on: '2030-05-02' })).status).toBe(422);
    expect((await patch(anna, `/leave-requests/${leave.id}`, { status: 'approved' })).status).toBe(422);
    expect((await patch(ben, `/leave-requests/${leave.id}`, { status: 'approved' })).status).toBe(404);
    expect((await patch(manager, `/leave-requests/${leave.id}`, { status: 'approved' })).data.status).toBe('approved');
  });

  it('makes a CRM lead callable and brings the call back to its timeline', async () => {
    const lead = await post(owner, '/crm-leads', { title: 'Call me', contact_name: 'Ravi Kumar', phone: '+919876543210' });
    const contact = await w.call(owner, 'POST', `/business/crm-leads/${lead.id}/dialer-contact`);
    expect(contact.status).toBe(200);
    const { data } = await w.admin().from('leads').select('phone_normalized, crm_lead_id, first_name').eq('id', contact.data.lead_id).single();
    expect(data).toEqual({ phone_normalized: '+919876543210', crm_lead_id: lead.id, first_name: 'Ravi' });
    expect((await w.call(owner, 'POST', `/business/crm-leads/${lead.id}/dialer-contact`)).data).toEqual(contact.data);
    const local = await post(owner, '/crm-leads', { title: 'No code', contact_name: 'X', phone: '9876543211' });
    expect((await w.call(owner, 'POST', `/business/crm-leads/${local.id}/dialer-contact`)).message).toContain('country code');
  });

  it('finds records and lists what needs attention', async () => {
    await post(owner, '/tasks', { title: 'Late work', assignee_id: owner.id, due_on: '2024-01-01' });
    expect((await get(owner, '/attention')).data.map((i: { title: string }) => i.title)).toContain('Late work');
    expect((await get(owner, '/search?q=late')).data[0].kind).toBe('task');
    expect((await get(anna, '/search?q=late')).data).toEqual([]);
    expect((await get(owner, `/search?q=${encodeURIComponent('a,b)(%"')}`)).status).toBe(200);
  });
});
