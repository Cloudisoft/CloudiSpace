import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { E2E, World, type Member } from './helpers.js';

describe.skipIf(!E2E)('task updates and team roles', () => {
  let w: World;
  let owner: Member;
  let manager: Member;
  let anna: Member;
  let ben: Member;
  let hr: Member;
  let marketing: Member;
  let stranger: Member;

  const send = (who: Member, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => w.call(who, method, `/business${path}`, body);
  const newTask = async (by: Member, body: object) => {
    const res = await send(by, 'POST', '/tasks', body);
    expect(res.status, res.message ?? '').toBe(201);
    return res.data.id as string;
  };
  const assign = (who: Member, task: string, person: Member | null, reason?: string) => send(who, 'POST', `/tasks/${task}/assign`, { person_id: person?.id ?? null, reason });
  const upload = async (who: Member, task: string, name = 'plan.pdf', type = 'application/pdf') => {
    const payload = `--x\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n%PDF-1.4 test\r\n--x--\r\n`;
    const res = await w.app.inject({ method: 'POST', url: `/api/v1/business/tasks/${task}/files`, headers: { authorization: `Bearer ${who.token}`, 'content-type': 'multipart/form-data; boundary=x' }, payload });
    const json = res.json() as { data: { id: string }; message: string };
    return { status: res.statusCode, data: json.data, message: json.message };
  };

  beforeAll(async () => {
    w = new World();
    stranger = await w.signup('Stranger');
    owner = await w.signup('Owner');
    manager = await w.invite(owner, 'Manager', 'MANAGER');
    anna = await w.invite(owner, 'Anna', 'AGENT');
    ben = await w.invite(owner, 'Ben', 'AGENT');
    hr = await w.invite(owner, 'Hr', 'HR');
    marketing = await w.invite(owner, 'Mark', 'MARKETING');
  }, 60_000);
  afterAll(() => w?.app.close());

  it('people hand over their own task, with a reason', async () => {
    const task = await newTask(owner, { title: 'Logo', assignee_id: anna.id });
    await send(anna, 'PATCH', `/tasks/${task}`, { status: 'in_progress' });
    expect((await assign(anna, task, ben)).message).toContain('Say why');
    expect((await assign(anna, task, ben, '   ')).message).toContain('Say why');
    expect((await assign(anna, task, null, 'No time')).message).toContain('Choose who');
    expect((await assign(anna, task, stranger, 'No time')).status).toBe(422);
    // Not by changing the record, neither here nor in the database.
    expect((await send(anna, 'PATCH', `/tasks/${task}`, { assignee_id: ben.id })).status).toBe(422);
    expect((await w.direct(anna, 'PATCH', `/tasks?id=eq.${task}`, { assignee_id: ben.id })).status).toBeGreaterThanOrEqual(400);
    // Nor someone else's task.
    expect((await assign(ben, task, ben, 'I want it')).status).toBe(422);
    expect((await assign(stranger, task, stranger, 'Mine')).status).toBe(422);

    expect((await assign(anna, task, ben, 'On leave next week')).status).toBe(200);
    expect((await send(anna, 'GET', `/tasks/${task}`)).status).toBe(404);
    const now = (await send(ben, 'GET', `/tasks/${task}`)).data;
    expect(now).toMatchObject({ assignee_id: ben.id, status: 'assigned' });
    const events = (await send(ben, 'GET', `/task-events?task_id=${task}`)).data;
    expect(events.map((e: any) => [e.kind, e.to_status, e.to_user, e.reason])).toEqual([
      ['assigned', null, anna.id, null], ['status', 'in_progress', null, null], ['assigned', null, ben.id, 'On leave next week'],
    ]);
    expect((await send(ben, 'GET', '/attention')).data).toContainEqual(expect.objectContaining({ kind: 'task_assigned', id: task }));
    // The history can't be written by hand.
    expect((await w.direct(ben, 'POST', '/task_events', { task_id: task, kind: 'status', to_status: 'completed' })).status).toBeGreaterThanOrEqual(400);
    expect((await w.direct(ben, 'DELETE', `/task_events?task_id=eq.${task}`)).status).toBeGreaterThanOrEqual(400);
  });

  it('managers assign and take back; the global admin can do everything', async () => {
    const task = await newTask(manager, { title: 'Copy', assignee_id: anna.id });
    expect((await assign(manager, task, ben)).status).toBe(200);
    expect((await assign(manager, task, null, 'Wait for the client')).status).toBe(200);
    expect((await send(manager, 'GET', `/tasks/${task}`)).data).toMatchObject({ assignee_id: null, status: 'backlog' });
    // A task that someone else set up stays with the manager who took it back.
    const set = await newTask(owner, { title: 'Set up by the owner', assignee_id: manager.id });
    expect((await assign(manager, set, null)).status).toBe(200);
    expect((await send(manager, 'GET', `/tasks/${set}`)).status).toBe(200);
    expect((await send(anna, 'GET', `/tasks/${set}`)).status).toBe(404);
    expect((await assign(manager, set, anna)).status).toBe(200);
    expect((await send(manager, 'GET', `/tasks/${set}`)).status).toBe(404);
    // Work of others that is none of the manager's stays out of reach.
    const other = await newTask(owner, { title: 'Private', assignee_id: ben.id });
    expect((await assign(manager, other, anna)).status).toBe(422);

    const reviewed = await newTask(owner, { title: 'Reviewed', assignee_id: anna.id, reviewer_id: manager.id });
    expect((await send(anna, 'PATCH', `/tasks/${reviewed}`, { status: 'completed' })).message).toContain('reviewer');
    expect((await send(owner, 'PATCH', `/tasks/${reviewed}`, { status: 'completed' })).status).toBe(200);
    expect((await assign(owner, reviewed, ben)).message).toContain('Reopen');
  });

  it('files belong to whoever may see the task', async () => {
    const task = await newTask(owner, { title: 'Files', assignee_id: anna.id });
    const file = await upload(anna, task);
    expect(file.status, file.message).toBe(201);
    expect((await upload(anna, task, 'page.html', 'text/html')).status).toBeGreaterThanOrEqual(400);
    expect((await upload(ben, task)).status).toBe(403);
    expect((await upload(marketing, task)).status).toBeGreaterThanOrEqual(403);
    const get = (who: Member) => w.app.inject({ url: `/api/v1/business/task-files/${file.data.id}/file`, headers: { authorization: `Bearer ${who.token}` } });
    const got = await get(anna);
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-disposition']).toContain('attachment');
    expect((await get(ben)).statusCode).toBe(404);
    expect((await get(stranger)).statusCode).toBe(404);
    expect((await send(ben, 'DELETE', `/task-files/${file.data.id}`)).status).toBe(404);
    expect((await send(anna, 'DELETE', `/task-files/${file.data.id}`)).status).toBe(200);
    await upload(anna, task);
    expect((await send(owner, 'DELETE', `/tasks/${task}`)).status).toBe(200);
  });

  /** Every table of the database this person can read a row of, directly. */
  const readable = async (who: Member) => {
    const spec = await fetch(`${process.env.SUPABASE_URL}/rest/v1/`, { headers: { apikey: process.env.SUPABASE_ANON_KEY!, Authorization: `Bearer ${who.token}` } }).then((r) => r.json()) as { paths: Record<string, unknown> };
    const tables = Object.keys(spec.paths).filter((path) => /^\/[a-z_]+$/.test(path)).map((path) => path.slice(1));
    expect(tables.length).toBeGreaterThan(50);
    const seen: string[] = [];
    for (const table of tables) {
      const res = await w.direct(who, 'GET', `/${table}?limit=5`);
      if (res.status === 200 && res.data.length > 0) seen.push(table);
    }
    return seen.sort();
  };

  it('only a manager or the global admin gives out tasks, also to Marketing and HR', async () => {
    const admin = await w.invite(owner, 'Admin', 'ADMIN');
    for (const who of [admin, anna, marketing, hr]) {
      expect((await send(who, 'POST', '/tasks', { title: 'For Ben', assignee_id: ben.id })).status).toBeGreaterThanOrEqual(400);
      expect((await w.direct(who, 'POST', '/tasks', { title: 'For Ben', assignee_id: ben.id, status: 'assigned' })).status).toBeGreaterThanOrEqual(400);
    }
    for (const by of [owner, manager]) {
      for (const who of [marketing, hr]) {
        const task = await newTask(by, { title: 'Banner', assignee_id: who.id });
        expect((await send(who, 'PATCH', `/tasks/${task}`, { status: 'in_progress' })).status).toBe(200);
        expect((await upload(who, task)).status).toBe(201);
        // They see who gave it to them, and can hand it back with a reason.
        expect((await send(who, 'GET', '/people')).data.map((p: any) => p.id)).toContain(by.id);
        expect((await assign(who, task, by)).message).toContain('Say why');
        expect((await assign(who, task, by, 'Not mine')).status).toBe(200);
        expect((await send(who, 'GET', '/tasks')).data).toEqual([]);
      }
    }
  });

  it('Marketing and HR see their own area only', async () => {
    const lead = await send(owner, 'POST', '/crm-leads', { title: 'Secret deal', contact_name: 'Doe', phone: '+14155550123', value: 10, currency: 'USD' });
    expect(lead.status, lead.message ?? '').toBe(201);
    const won = await send(owner, 'PATCH', `/crm-leads/${lead.data.id}`, { stage: 'won' });
    await send(owner, 'POST', '/invoices', { number: 'INV-1', client_id: won.data.client_id, amount: 10, currency: 'USD', status: 'issued' });
    const employee = await send(owner, 'POST', '/employees', { full_name: 'Anna', job_title: 'Designer', work_email: anna.email, employment_type: 'full_time', joined_on: '2026-01-01' });
    expect(employee.status, employee.message ?? '').toBe(201);
    const paid = await send(owner, 'POST', '/compensation', { employee_id: employee.data.id, annual_amount: 60000, currency: 'USD', effective_from: '2026-01-01' });
    expect(paid.status, paid.message ?? '').toBe(201);
    await w.admin().from('exports').insert([{ organization_id: w.orgId, type: 'cdr_csv', status: 'ready' }, { organization_id: w.orgId, type: 'leads_csv', status: 'ready' }]);

    // Shared by everyone: what the roles are, the company, its leave days.
    const common = ['organization_settings', 'organizations', 'permissions', 'role_permissions', 'roles', 'user_roles', 'users'];
    const optional = ['dispositions', 'departments', 'leave_allowances', 'email_suppressions', 'dnc_entries'];
    const extra = async (who: Member) => (await readable(who)).filter((t) => !common.includes(t) && !optional.includes(t));
    expect(await extra(marketing)).toEqual(['exports']);
    expect(await extra(hr)).toEqual(['employees']);
    for (const who of [marketing, hr]) expect((await w.direct(who, 'GET', '/user_roles')).data).toHaveLength(who === hr ? 7 : 1);
    expect((await w.direct(marketing, 'GET', '/users')).data).toHaveLength(1);
    expect((await send(marketing, 'GET', '/people')).data.map((p: any) => p.id)).toEqual([marketing.id]);

    for (const path of ['/clients', '/crm-leads', '/crm/today', '/follow-up-plans', '/projects', '/invoices', '/expenses', '/payroll-runs']) {
      for (const who of [marketing, hr]) expect((await send(who, 'GET', path)).status, path).toBe(403);
    }
    for (const who of [marketing, hr]) expect((await send(who, 'GET', '/tasks')).data).toEqual([]);
    expect((await send(marketing, 'GET', '/employees')).data).toEqual([]);
    expect((await send(marketing, 'GET', '/search?q=secret')).data).toEqual([]);
    expect((await send(marketing, 'GET', '/attention')).data).toEqual([]);
    for (const path of ['/campaigns', '/leads', '/sms-campaigns', '/email-campaigns']) expect((await w.call(marketing, 'GET', path)).status, path).toBe(200);
    for (const path of ['/cdr', '/users', '/callbacks']) expect((await w.call(marketing, 'GET', path)).status, path).toBe(403);
    expect((await w.call(marketing, 'GET', '/exports')).data.map((x: any) => x.type)).toEqual(['leads_csv']);
    for (const path of ['/campaigns', '/leads', '/exports']) expect((await w.call(hr, 'GET', path)).status, path).toBe(403);

    // Calling hours and limits protect the whole company.
    for (const who of [marketing, anna]) expect((await w.call(who, 'PATCH', '/dialing-settings', {})).status).toBe(403);
    // A campaign's own settings are Marketing's.
    const campaign = await w.call(marketing, 'POST', '/campaigns', { name: 'Spring' });
    expect(campaign.status, campaign.message ?? '').toBeLessThan(300);
    expect((await w.call(marketing, 'POST', `/campaigns/${campaign.data.id}/settings`, {})).status).not.toBe(403);
    expect((await w.call(marketing, 'DELETE', `/campaigns/${campaign.data.id}`)).status).toBe(403);

    // HR does HR, without salaries.
    expect((await send(hr, 'GET', '/employees')).data).toHaveLength(1);
    expect((await send(hr, 'PATCH', `/employees/${employee.data.id}`, { job_title: 'Lead designer' })).status).toBe(200);
    expect((await send(hr, 'GET', '/compensation')).data).toEqual([]);
    expect((await send(hr, 'POST', '/compensation', { employee_id: employee.data.id, annual_amount: 1, currency: 'USD', effective_from: '2026-02-01' })).status).toBe(403);
    // Neither can make themselves something else.
    const admin = ((await w.call(owner, 'GET', '/roles')).data as { id: string; name: string }[]).find((r) => r.name === 'ADMIN')!.id;
    for (const who of [marketing, hr]) {
      expect((await w.call(who, 'PATCH', `/users/${who.id}`, { role_id: admin })).status).toBe(403);
      const direct = await w.direct(who, 'POST', '/user_roles', { user_id: who.id, role_id: admin, organization_id: w.orgId });
      expect(direct.status).toBeGreaterThanOrEqual(400);
    }
  });
});
