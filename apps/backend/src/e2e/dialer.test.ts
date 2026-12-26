import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENT_ROLES } from '@cloudios/shared';
import { E2E, World, type Member } from './helpers.js';

const LISTS = [
  '/me', '/users', '/users/invitations', '/roles', '/permissions', '/audit-logs', '/organizations/me',
  '/lead-lists', '/leads', '/lead-custom-fields', '/dnc', '/agents', '/scripts', '/knowledge-bases', '/voice-providers',
  '/voices', '/phone-number-providers', '/phone-numbers', '/calls', '/campaigns', '/dialing-settings', '/dispositions', '/callbacks', '/queues/summary', '/queues/inbound-routes', '/cdr', '/exports',
  '/webhook-events', '/dashboard', '/dashboard/charts', '/analytics/agents', '/settings/smtp', '/sms-campaigns', '/email-campaigns',
  '/email-suppressions', '/admin/health', '/apply-emails',
];

describe.skipIf(!E2E)('AI dialer on a real database', () => {
  let w: World;
  let owner: Member;
  beforeAll(async () => {
    w = new World();
    owner = await w.signup('Dialer');
  }, 60_000);
  afterAll(() => w?.app.close());

  it('opens every list without a server error', async () => {
    const failed: string[] = [];
    for (const path of LISTS) {
      const res = await w.call(owner, 'GET', path);
      if (res.status !== 200) failed.push(`${path} ${res.status} ${res.message}`);
    }
    expect(failed).toEqual([]);
  });

  it('takes leads, lists, scripts, agents and do-not-call numbers', async () => {
    const list = await w.call(owner, 'POST', '/lead-lists', { name: 'India' });
    expect(list.status, list.message ?? '').toBe(201);
    for (const phone of ['+919812345678', '+14155550123', '+442071838750']) {
      const lead = await w.call(owner, 'POST', '/leads', { phone, first_name: 'Lead', lead_list_id: list.data.id });
      expect(lead.status, `${phone}: ${lead.message}`).toBe(201);
    }
    expect((await w.call(owner, 'POST', '/dnc', { phone: '+14155550123', reason: 'Asked' })).status).toBeLessThan(300);
    const leads = (await w.call(owner, 'GET', '/leads')).data as { phone_normalized: string; is_dnc: boolean }[];
    expect(leads.find((l) => l.phone_normalized === '+14155550123')!.is_dnc).toBe(true);
    const agent = await w.call(owner, 'POST', '/agents', { name: 'Caller', role: AGENT_ROLES[0] });
    expect(agent.status, agent.message ?? '').toBe(201);
    expect((await w.call(owner, 'GET', `/agents/${agent.data.id}`)).status).toBe(200);
  });

  it('writes a finished call to the timeline of the CRM lead', async () => {
    const lead = (await w.call(owner, 'POST', '/business/crm-leads', { title: 'T', contact_name: 'P', phone: '+919812345670' })).data;
    const contact = (await w.call(owner, 'POST', `/business/crm-leads/${lead.id}/dialer-contact`)).data;
    const db = w.admin();
    const must = async (query: PromiseLike<{ data: any; error: unknown }>) => {
      const { data, error } = await query;
      expect(error).toBeNull();
      return data;
    };
    const org = w.orgId;
    const agent = (await w.call(owner, 'POST', '/agents', { name: 'Caller 2', role: AGENT_ROLES[0] })).data;
    const versions = await must(db.from('ai_agent_versions').select('id').eq('agent_id', agent.id).limit(1));
    const versionId = versions[0]?.id
      ?? (await must(db.from('ai_agent_versions').insert({ organization_id: org, agent_id: agent.id, version_number: 1 }).select('id').single())).id;
    const number = await must(db.from('phone_numbers').insert({ organization_id: org, provider_key: 'plivo', phone_number: '+918035551234', status: 'active' }).select('id').single());
    const call = await must(db.from('calls').insert({
      organization_id: org, engine: 'pipecat', ai_agent_id: agent.id, ai_agent_version_id: versionId, lead_id: contact.lead_id, phone_number_id: number.id,
      direction: 'outbound', customer_number: '+919812345670', status: 'in_progress',
    }).select('id').single());
    await must(db.from('calls').update({ status: 'completed', duration_seconds: 42, ended_at: new Date().toISOString() }).eq('id', call.id));
    const timeline = (await w.call(owner, 'GET', `/business/crm-activities?lead_id=${lead.id}`)).data as { kind: string; body: string }[];
    expect(timeline.filter((a) => a.kind === 'call').map((a) => a.body)).toEqual(['AI call completed, 42 seconds']);
  });
});
