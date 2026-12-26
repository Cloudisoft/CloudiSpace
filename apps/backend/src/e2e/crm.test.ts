import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import nodemailer from 'nodemailer';
import { __setSmtpTransportForTests } from '../services/smtpProvider.js';
import { E2E, World, type Member } from './helpers.js';

describe.skipIf(!E2E)('selling', () => {
  let w: World;
  let owner: Member;
  let manager: Member;
  let anna: Member;
  let ben: Member;
  let stranger: Member;
  let n = 0;

  const send = (who: Member | null, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => w.call(who, method, `/business${path}`, body);
  const make = async (by: Member, body: object = {}) => {
    n += 1;
    const res = await send(by, 'POST', '/crm-leads', { title: `Lead ${n}`, contact_name: `Contact ${n}`, email: `c${n}@example.com`, ...body });
    expect(res.status, res.message ?? '').toBe(201);
    return res.data.id as string;
  };
  const get = async (who: Member, id: string) => (await send(who, 'GET', `/crm-leads/${id}`)).data;
  const days = (iso: string) => Math.round((Date.parse(iso) - Date.now()) / 86_400_000) + 0;
  const importCsv = async (who: Member, text: string, query = '') => {
    const payload = `--x\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n${text}\r\n--x--\r\n`;
    const res = await w.app.inject({ method: 'POST', url: `/api/v1/business/crm/import${query}`, headers: { authorization: `Bearer ${who.token}`, 'content-type': 'multipart/form-data; boundary=x' }, payload });
    const json = res.json() as any;
    return { status: res.statusCode, data: json.data, message: json.message };
  };

  beforeAll(async () => {
    w = new World();
    stranger = await w.signup('Stranger');
    owner = await w.signup('Owner');
    manager = await w.invite(owner, 'Manager', 'MANAGER');
    anna = await w.invite(owner, 'Anna', 'AGENT');
    ben = await w.invite(owner, 'Ben', 'AGENT');
  }, 60_000);
  afterAll(() => {
    __setSmtpTransportForTests(null);
    return w?.app.close();
  });

  it('a follow-up plan sets the next step until someone answers', async () => {
    const steps = [{ day: 0, action: 'call', text: 'Introduce yourself' }, { day: 2, action: 'email', text: 'Hi {{first_name}}' }, { day: 7, action: 'call', text: '' }];
    expect((await send(anna, 'POST', '/follow-up-plans', { name: 'New', steps })).status).toBe(403);
    expect((await w.direct(anna, 'POST', '/follow_up_plans', { name: 'New', steps })).status).toBeGreaterThanOrEqual(400);
    expect((await send(owner, 'POST', '/follow-up-plans', { name: 'New', steps: [steps[1], steps[0]] })).status).toBeGreaterThanOrEqual(400);
    const plan = await send(owner, 'POST', '/follow-up-plans', { name: 'New', steps });
    expect(plan.status, plan.message ?? '').toBe(201);

    const id = await make(anna, { plan_id: plan.data.id });
    let lead = await get(anna, id);
    expect(days(lead.next_follow_up_at)).toBe(0);
    expect(lead.first_contact_at).toBeNull();
    const today = (await send(anna, 'GET', '/crm/today')).data;
    expect(today.items.find((i: any) => i.lead.id === id)).toMatchObject({ reason: 'new', step: { action: 'call', text: 'Introduce yourself' } });

    expect((await send(anna, 'POST', `/crm-leads/${id}/log`, { kind: 'call', outcome: 'no_answer' })).status).toBe(200);
    lead = await get(anna, id);
    expect(lead).toMatchObject({ stage: 'contact_attempted', plan_step: 1 });
    expect(days(lead.next_follow_up_at)).toBe(2);
    expect(lead.first_contact_at).not.toBeNull();
    // Planned for later, so not on today's list.
    expect((await send(anna, 'GET', '/crm/today')).data.items.some((i: any) => i.lead.id === id)).toBe(false);
    await send(anna, 'POST', `/crm-leads/${id}/log`, { kind: 'email', outcome: 'sent' });
    expect(days((await get(anna, id)).next_follow_up_at)).toBe(5);
    await send(anna, 'POST', `/crm-leads/${id}/log`, { kind: 'call', outcome: 'no_answer' });
    expect((await send(anna, 'GET', '/crm/today')).data.items.find((i: any) => i.lead.id === id)).toMatchObject({ reason: 'plan_done' });
    await send(anna, 'POST', `/crm-leads/${id}/log`, { kind: 'call', outcome: 'reached', note: 'Wants an offer', next_follow_up_at: new Date(Date.now() + 86_400_000).toISOString() });
    expect(await get(anna, id)).toMatchObject({ plan_id: null });
    expect((await send(anna, 'GET', `/crm-activities?lead_id=${id}`)).data.map((a: any) => a.body)).toContain('Reached: Wants an offer');

    // Someone else's lead, and facts that can't be written by hand.
    expect((await send(ben, 'POST', `/crm-leads/${id}/log`, { kind: 'call', outcome: 'reached' })).status).toBe(422);
    const before = (await get(anna, id)).first_contact_at;
    await w.direct(anna, 'PATCH', `/crm_leads?id=eq.${id}`, { first_contact_at: '2020-01-01T00:00:00Z', consent_at: '2020-01-01T00:00:00Z' });
    expect(await get(anna, id)).toMatchObject({ first_contact_at: before, consent_at: null });
    // A closed lead needs nobody.
    await send(anna, 'PATCH', `/crm-leads/${id}`, { stage: 'lost', lost_reason: 'Too expensive' });
    expect(await get(anna, id)).toMatchObject({ next_follow_up_at: null });
  });

  it('web forms bring in leads, in turn, once per person', async () => {
    expect((await send(manager, 'POST', '/lead-forms', { name: 'Site' })).status).toBe(403);
    expect((await send(owner, 'POST', '/lead-forms', { name: 'Site', owner_ids: [stranger.id] })).status).toBe(422);
    const form = await send(owner, 'POST', '/lead-forms', { name: 'Site', owner_ids: [anna.id, ben.id] });
    expect(form.status, form.message ?? '').toBe(201);
    const url = `/public/lead-forms/${form.data.public_key}`;
    expect((await w.call(null, 'GET', url)).data).toEqual({ name: 'Site', intro: null, thanks: null, organization: 'Owner Ltd' });
    const fill = (body: object) => w.call(null, 'POST', url, body);

    expect((await fill({ contact_name: 'Nobody' })).status).toBeGreaterThanOrEqual(400);
    for (const name of ['One', 'Two', 'Three', 'Four']) expect((await fill({ contact_name: name, email: `${name}@form.example`, message: 'Call me', consent: true })).data).toEqual({ received: true });
    const leads = async () => (await send(owner, 'GET', '/crm-leads?q=Site')).data as any[];
    const all = await leads();
    expect(all).toHaveLength(4);
    expect(all.filter((l) => l.owner_id === anna.id)).toHaveLength(2);
    expect(all.filter((l) => l.owner_id === ben.id)).toHaveLength(2);
    expect(all[0]).toMatchObject({ stage: 'lead_assigned', source: 'website', notes: 'Call me', created_by: null });
    expect(all[0].consent_at).not.toBeNull();

    // The same person again adds to the lead that exists; a bot adds nothing.
    await fill({ contact_name: 'One', email: 'ONE@form.example', message: 'Hello?' });
    await fill({ contact_name: 'Bot', email: 'bot@form.example', website: 'http://spam' });
    expect(await leads()).toHaveLength(4);
    const one = all.find((l) => l.contact_name === 'One');
    expect((await send(owner, 'GET', `/crm-activities?lead_id=${one.id}`)).data.map((a: any) => a.body)).toContain('Filled in "Site" again: Hello?');
    // A client who asks again is a new lead, for the person who won them.
    await send(owner, 'PATCH', `/crm-leads/${one.id}`, { value: 500 });
    expect((await send(owner, 'PATCH', `/crm-leads/${one.id}`, { stage: 'won' })).status).toBe(200);
    await fill({ contact_name: 'One', email: 'one@form.example' });
    const again = await leads();
    expect(again).toHaveLength(5);
    expect(again.filter((l) => l.email === 'one@form.example' && l.owner_id === one.owner_id)).toHaveLength(2);

    // Nobody but the backend adds leads this way, and a closed form is closed.
    expect((await w.direct(anna, 'POST', '/rpc/capture_lead', { form_key: form.data.public_key, entry: {} })).status).toBeGreaterThanOrEqual(400);
    expect((await w.direct(anna, 'GET', '/lead_forms')).data).toEqual([]);
    await send(owner, 'PATCH', `/lead-forms/${form.data.id}`, { active: false });
    expect((await fill({ contact_name: 'Late', email: 'late@form.example' })).status).toBe(404);
    expect((await w.call(null, 'GET', '/public/lead-forms/x')).status).toBe(404);
  });

  it('finds duplicates without showing the leads of others', async () => {
    const id = await make(anna, { title: 'Secret', email: 'dup@example.com', phone: '+91 98765 43210' });
    const find = async (who: Member, body: object) => (await send(who, 'POST', '/crm/duplicates', body)).data;
    expect(await find(anna, { phone: '098765 43210' })).toMatchObject([{ id, title: 'Secret' }]);
    expect(await find(ben, { email: 'DUP@example.com' })).toEqual([{ id: null, title: null, stage: null, owner_name: 'Anna', email: 'dup@example.com', phone_key: null }]);
    expect(await find(stranger, { email: 'dup@example.com' })).toEqual([]);
    expect(await find(anna, { email: 'new@example.com' })).toEqual([]);
  });

  it('imports a file once', async () => {
    const csv = 'First Name,Last Name,Email,Phone,Company,Amount\nPat,Doe,pat@imp.example,,Doe Inc,"1,200"\nPat,Again,pat@imp.example,,,\nNo,Contact,,,,\nDup,Licate,,9876543210,,\nRavi,K,ravi@imp.example,+919812345678,,';
    for (const who of [anna, ben]) expect((await importCsv(who, csv)).status).toBe(403);
    const seen = await importCsv(manager, csv);
    expect(seen.data, seen.message).toMatchObject({ ready: 2, duplicates: 2, created: 0, errors: [{ row: 4 }] });
    expect((await importCsv(manager, csv, `?commit=1&owner_id=${stranger.id}`)).status).toBeGreaterThanOrEqual(400);
    const done = await importCsv(manager, csv, `?commit=1&source=event&owner_id=${anna.id}`);
    expect(done.data, done.message).toMatchObject({ created: 2 });
    expect((await send(anna, 'GET', '/crm-leads?q=Doe Inc')).data).toMatchObject([{ contact_name: 'Pat Doe', value: 1200, source: 'event', stage: 'lead_assigned' }]);
    expect((await importCsv(manager, csv, '?commit=1')).data).toMatchObject({ created: 0, duplicates: 4 });
  });

  it('sends an email and writes it down', async () => {
    const id = await make(anna, { email: 'mail@example.com' });
    const mail = { subject: 'Offer', body: 'Hi <b>you</b>' };
    expect((await send(anna, 'POST', `/crm-leads/${id}/email`, mail)).message).toContain('not set up');
    const { error } = await w.admin().from('smtp_settings').insert({ organization_id: w.orgId, host: 'x', port: 587, username: 'u', encrypted_password: {}, encryption: 'tls', from_name: 'Us', from_email: 'us@example.com' });
    expect(error).toBeNull();
    const sent: any[] = [];
    __setSmtpTransportForTests(Object.assign(nodemailer.createTransport({ jsonTransport: true }), { sendMail: async (m: any) => { sent.push(m); return { messageId: '1' }; } }) as never);
    expect((await send(ben, 'POST', `/crm-leads/${id}/email`, mail)).status).toBe(404);
    const res = await send(anna, 'POST', `/crm-leads/${id}/email`, mail);
    expect(res.status, res.message ?? '').toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'mail@example.com', subject: 'Offer', replyTo: anna.email });
    expect(sent[0].html).toContain('&lt;b&gt;');
    expect(days((await get(anna, id)).next_follow_up_at)).toBe(3);
    await w.admin().from('email_suppressions').insert({ organization_id: w.orgId, email: 'mail@example.com' });
    expect((await send(anna, 'POST', `/crm-leads/${id}/email`, mail)).message).toContain('asked not to');
    expect(sent).toHaveLength(1);
  });

  it('results and forecast cover what each person may see', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const id = await make(ben, { value: 1000, expected_close_on: '2030-03-05' });
    await send(ben, 'PATCH', `/crm-leads/${id}`, { stage: 'negotiation' });
    const results = async (who: Member) => (await send(who, 'GET', `/crm/results?from=${day}&to=${day}`)).data;
    const own = await results(ben);
    expect(own.forecast).toContainEqual({ month: '2030-03', currency: 'USD', total: 1000, likely: 800, count: 1 });
    expect(own.rows.filter((r: any) => r.kind === 'owner').map((r: any) => r.key)).toEqual([ben.id]);
    const all = await results(owner);
    expect(all.rows.filter((r: any) => r.kind === 'owner').map((r: any) => r.key)).toEqual(expect.arrayContaining([anna.id, ben.id]));
    expect(all.lost_reasons).toContainEqual({ reason: 'too expensive', count: 1 });
    expect(all.rows.some((r: any) => r.kind === 'source' && r.value.USD === 500)).toBe(true);
    expect((await results(stranger)).rows).toEqual([]);
    expect((await w.direct(ben, 'GET', '/crm_stage_history')).status).toBeGreaterThanOrEqual(400);

    // Everyone's list is their own; whoever sees all can ask for all.
    const today = async (who: Member, q = '') => (await send(who, 'GET', `/crm/today${q}`)).data.items as any[];
    expect((await today(ben, '?owner_id=all')).every((i) => i.lead.owner_id === ben.id)).toBe(true);
    expect(new Set((await today(owner, '?owner_id=all')).map((i) => i.lead.owner_id)).size).toBeGreaterThan(1);
  });
});
