import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { E2E, World, type Member } from './helpers.js';

const today = new Date().toISOString().slice(0, 10);

describe.skipIf(!E2E)('access to single clients', () => {
  let w: World;
  let owner: Member;
  let admin: Member;
  let manager: Member;
  let anna: Member;
  let viewer: Member;
  let stranger: Member;
  const id: Record<string, string> = {};

  const send = (who: Member, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => w.call(who, method, `/business${path}`, body);
  const post = async (who: Member, path: string, body: unknown) => {
    const res = await send(who, 'POST', path, body);
    expect(res.status, `${path}: ${res.message}`).toBe(201);
    return res.data;
  };
  const give = (who: Member, level: string, client = id.client) => send(owner, 'POST', '/client-access', { client_id: client, user_id: who.id, level });

  beforeAll(async () => {
    w = new World();
    stranger = await w.signup('Stranger');
    owner = await w.signup('Owner');
    admin = await w.invite(owner, 'Admin', 'ADMIN');
    manager = await w.invite(owner, 'Manager', 'MANAGER');
    anna = await w.invite(owner, 'Anna', 'AGENT');
    viewer = await w.invite(owner, 'Viewer', 'VIEWER');
    for (const [key, name] of [['', 'Doe'], ['other', 'Other']] as const) {
      const lead = await post(owner, '/crm-leads', { title: `${name} website`, contact_name: name, phone: '+14155550123', value: 1000, currency: 'USD' });
      const won = await send(owner, 'PATCH', `/crm-leads/${lead.id}`, { stage: 'won' });
      id[`${key}lead`] = lead.id;
      id[`${key}client`] = won.data.client_id;
      id[`${key}project`] = (await post(owner, '/projects', { name: `${name} project`, crm_lead_id: lead.id })).id;
      id[`${key}task`] = (await post(owner, '/tasks', { title: `${name} task`, project_id: id[`${key}project`] })).id;
      const invoice = await post(owner, '/invoices', { number: `INV-${name}`, client_id: won.data.client_id, amount: 1000, currency: 'USD', status: 'issued' });
      await post(owner, '/payments', { invoice_id: invoice.id, amount: 400, received_on: today });
    }
  }, 60_000);
  afterAll(() => w?.app.close());

  const everything = async (who: Member) => {
    const names: string[] = [];
    for (const path of ['/clients', '/crm-leads', '/projects', '/tasks', '/invoices', '/payments']) names.push(...(await send(who, 'GET', path)).data.map(() => path));
    return names;
  };

  it('only the global admin can give access, and never more than they have', async () => {
    const body = { client_id: id.client, user_id: anna.id, level: 'full' };
    for (const who of [admin, manager, anna]) {
      expect((await send(who, 'POST', '/client-access', body)).status).toBe(403);
      expect((await w.direct(who, 'POST', '/client_access', body)).status).toBeGreaterThanOrEqual(400);
    }
    expect((await w.direct(stranger, 'POST', '/client_access', body)).status).toBeGreaterThanOrEqual(400);
    expect((await send(owner, 'GET', '/client-access')).data).toEqual([]);
    expect((await give(viewer, 'view')).message).toContain('role');
    expect((await give(stranger, 'view')).status).toBe(422);

    // A role of one's own that may share, but not see invoices.
    const role = await w.call(owner, 'POST', '/roles', { name: 'Account lead', permission_keys: ['crm.view', 'crm.view_all', 'crm.edit', 'crm.share'] });
    expect(role.status, role.message ?? '').toBe(201);
    const lead = await w.invite(owner, 'Lead', 'Account lead');
    expect((await send(lead, 'POST', '/client-access', body)).message).toContain('more access than you have');
    const given = await post(lead, '/client-access', { ...body, level: 'view' });
    expect((await send(lead, 'PATCH', `/client-access/${given.id}`, { level: 'full' })).status).toBe(422);
    expect((await send(lead, 'DELETE', `/client-access/${given.id}`)).status).toBe(200);
  });

  it('view: sees that client and nothing else, and changes nothing', async () => {
    for (const who of [anna, manager]) {
      expect(await everything(who)).toEqual([]);
      expect((await give(who, 'view')).status).toBe(201);
      expect(await everything(who)).toEqual(['/clients', '/crm-leads', '/projects', '/tasks']);
      expect((await send(who, 'GET', `/clients/${id.otherclient}`)).status).toBe(404);
      const client = await send(who, 'GET', `/clients/${id.client}`);
      expect(client.data).toMatchObject({ name: 'Doe', may_edit: false });
      expect((await send(who, 'GET', `/projects/${id.project}`)).data).toMatchObject({ may_edit: false, may_add_tasks: false });
      expect((await send(who, 'GET', `/tasks/${id.task}`)).data).toMatchObject({ may_edit: false, may_comment: false });

      const refused = [
        send(who, 'PATCH', `/clients/${id.client}`, { name: 'Hacked' }),
        send(who, 'PATCH', `/crm-leads/${id.lead}`, { title: 'Hacked' }),
        send(who, 'POST', '/crm-activities', { lead_id: id.lead, kind: 'note', body: 'Hacked' }),
        send(who, 'PATCH', `/projects/${id.project}`, { name: 'Hacked' }),
        send(who, 'POST', '/project-members', { project_id: id.project, user_id: who.id }),
        send(who, 'POST', '/tasks', { title: 'Hacked', project_id: id.project }),
        send(who, 'PATCH', `/tasks/${id.task}`, { status: 'in_progress' }),
        send(who, 'POST', '/task-comments', { task_id: id.task, body: 'Hacked' }),
      ];
      for (const [i, res] of (await Promise.all(refused)).entries()) expect([403, 404], `attempt ${i}: ${res.status}`).toContain(res.status);
      for (const [table, row, body] of [['clients', id.client, { name: 'Hacked' }], ['crm_leads', id.lead, { title: 'Hacked' }], ['projects', id.project, { name: 'Hacked' }], ['tasks', id.task, { title: 'Hacked' }]] as const) {
        expect((await w.direct(who, 'PATCH', `/${table}?id=eq.${row}`, body)).data ?? [], table).toEqual([]);
      }
      expect((await w.direct(who, 'POST', '/crm_activities', { lead_id: id.lead, kind: 'note', body: 'Hacked' })).status).toBe(403);
      expect((await w.direct(who, 'POST', '/task_comments', { task_id: id.task, body: 'Hacked' })).status).toBe(403);
      // Nor raise one's own level.
      expect((await w.direct(who, 'PATCH', `/client_access?user_id=eq.${who.id}`, { level: 'full' })).data ?? []).toEqual([]);
    }
    expect((await send(manager, 'POST', `/crm-leads/${id.lead}/dialer-contact`, {})).status).toBe(403);
  });

  it('edit: may change what the role allows, still without invoices', async () => {
    for (const who of [anna, manager]) {
      const [mine] = (await send(owner, 'GET', `/client-access?user_id=${who.id}`)).data;
      expect((await send(owner, 'PATCH', `/client-access/${mine.id}`, { level: 'edit' })).data.clients.name).toBe('Doe');
      expect((await send(who, 'PATCH', `/clients/${id.client}`, { phone: '+14155550199' })).status).toBe(200);
      expect((await send(who, 'PATCH', `/crm-leads/${id.lead}`, { notes: 'Checked' })).status).toBe(200);
      await post(who, '/crm-activities', { lead_id: id.lead, kind: 'note', body: 'Called' });
      await post(who, '/tasks', { title: 'Next step', project_id: id.project });
      await post(who, '/task-comments', { task_id: id.task, body: 'On it' });
      expect((await send(who, 'GET', '/invoices')).data).toEqual([]);
      expect((await send(who, 'PATCH', `/clients/${id.otherclient}`, { name: 'Hacked' })).status).toBe(404);
    }
    // Managing projects comes with the role.
    expect((await send(manager, 'PATCH', `/projects/${id.project}`, { due_on: today })).status).toBe(200);
    expect((await send(anna, 'PATCH', `/projects/${id.project}`, { due_on: today })).status).toBe(403);
  });

  it('full: sees the invoices of that client only, and loses everything when it ends', async () => {
    const [mine] = (await send(owner, 'GET', `/client-access?user_id=${manager.id}`)).data;
    await send(owner, 'PATCH', `/client-access/${mine.id}`, { level: 'full' });
    expect((await send(manager, 'GET', '/invoices')).data.map((i: { number: string }) => i.number)).toEqual(['INV-Doe']);
    expect((await send(manager, 'GET', '/payments')).data).toHaveLength(1);
    expect((await w.direct(manager, 'GET', '/invoices?select=number')).data).toEqual([{ number: 'INV-Doe' }]);
    expect((await send(manager, 'POST', '/invoices', { number: 'X', client_id: id.client, amount: 1, currency: 'USD' })).status).toBe(403);
    expect((await w.direct(manager, 'PATCH', '/invoices?number=eq.INV-Doe', { amount: 1 })).data ?? []).toEqual([]);
    expect((await send(manager, 'GET', '/expenses')).status).toBe(403);
    expect((await send(manager, 'GET', `/metrics?from=${today}&to=${today}`)).data.finance).toBeNull();

    await send(owner, 'DELETE', `/client-access/${mine.id}`);
    expect((await send(manager, 'GET', '/invoices')).data).toEqual([]);
    expect((await send(manager, 'GET', `/clients/${id.client}`)).status).toBe(404);

    const log = await w.admin().from('audit_logs').select('action').eq('organization_id', w.orgId).eq('entity_type', 'client_access');
    expect((log.data ?? []).map((l) => l.action)).toEqual(expect.arrayContaining(['client_access.insert', 'client_access.update', 'client_access.delete']));
  });
});
