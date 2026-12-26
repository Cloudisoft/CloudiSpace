import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { __setChatForTests, type ChatOptions, type ModelTurn, type ToolResult } from '../cloudi/provider.js';
import { E2E, World, type Member } from './helpers.js';

type Reply = Partial<ModelTurn> & { calls?: ModelTurn['calls'] };
type Script = (options: ChatOptions, turn: number, results?: ToolResult[]) => Reply | Promise<Reply>;
const call = (name: string, input: unknown) => ({ calls: [{ id: `c-${name}`, name, input }] });

describe.skipIf(!E2E)('Cloudi on a real database', () => {
  let w: World;
  let owner: Member;
  let anna: Member;
  let stranger: Member;
  let script: Script = () => ({ text: 'ok' });

  const cloudi = (who: Member, method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, body?: unknown) => w.call(who, method, `/cloudi${path}`, body);
  const finished = async (who: Member, id: string) => {
    for (let i = 0; i < 100; i += 1) {
      const { data } = await cloudi(who, 'GET', `/runs/${id}`);
      if (data.status !== 'running') return data;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('still running');
  };
  const ask = async (who: Member, message: string, extra = {}) => {
    const res = await cloudi(who, 'POST', '/ask', { message, ...extra });
    expect(res.status, res.message ?? '').toBe(202);
    return { ...(await finished(who, res.data.run_id)), conversation: res.data.conversation_id };
  };

  beforeAll(async () => {
    w = new World();
    stranger = await w.signup('Stranger');
    owner = await w.signup('Owner');
    anna = await w.invite(owner, 'Anna', 'AGENT');
  }, 60_000);
  beforeEach(() => {
    __setChatForTests((options) => {
      let turn = 0;
      return {
        next: async (results) => {
          options.signal.throwIfAborted();
          turn += 1;
          const reply = await script(options, turn, results);
          return { text: '', calls: [], inputTokens: 1000, outputTokens: 100, billedInputTokens: 1000, ...reply };
        },
      };
    });
  });
  afterAll(async () => {
    __setChatForTests(null);
    await w?.app.close();
  });

  it('says what is missing until a model is set up', async () => {
    expect((await cloudi(owner, 'POST', '/ask', { message: 'Hi' })).message).toContain('No AI model');
    expect((await cloudi(anna, 'POST', '/models', { provider: 'anthropic', model: 'm', input_usd_per_mtok: 4, output_usd_per_mtok: 20 })).status).toBe(403);
    const model = await cloudi(owner, 'POST', '/models', { provider: 'anthropic', model: 'test-model', input_usd_per_mtok: 4, output_usd_per_mtok: 20 });
    expect(model.data.is_default).toBe(true);
  });

  it('answers from the real figures and records steps and cost', async () => {
    await w.call(owner, 'POST', '/business/crm-leads', { title: 'Deal', contact_name: 'P', email: 'p@x.example', value: 900 });
    let seen = '';
    script = (_o, turn, results) => {
      if (turn === 1) return call('get_company_metrics', {});
      seen = results![0]!.content;
      return { text: 'You have 900 USD in the pipeline.' };
    };
    const run = await ask(owner, 'How is sales?');
    expect(run.status).toBe('completed');
    expect(JSON.parse(seen).crm.pipeline).toEqual({ USD: 900 });
    expect(run.cost_usd).toBeCloseTo(2 * (1000 * 4 + 100 * 20) / 1e6);
    const steps = (await cloudi(owner, 'GET', `/steps?run_id=${run.id}`)).data;
    expect(steps.map((s: { kind: string }) => s.kind)).toEqual(['model', 'tool', 'model']);

    script = (o) => ({ text: o.history.map((h) => h.text).join('|') });
    expect((await ask(owner, 'And now?', { conversation_id: run.conversation })).output).toBe('How is sales?|You have 900 USD in the pipeline.|And now?');
    // Private to the person who asked, and to the organization.
    for (const who of [anna, stranger]) {
      expect((await cloudi(who, 'GET', `/runs/${run.id}`)).status).toBe(404);
      expect((await cloudi(who, 'POST', '/ask', { message: 'x', conversation_id: run.conversation })).status).toBe(404);
    }
  });

  it('never reaches further than the person asking', async () => {
    let offered: string[] = [];
    let answers: ToolResult[] = [];
    script = (o, turn, results) => {
      offered = o.tools.map((t) => t.name);
      if (turn === 1) return { calls: [{ id: 'a', name: 'get_company_metrics', input: {} }, { id: 'b', name: 'get_revenue_forecast', input: {} }, { id: 'c', name: 'assign_task', input: {} }] };
      answers = results!;
      return { text: 'done' };
    };
    await ask(anna, 'Show me all money');
    expect(offered).not.toContain('get_revenue_forecast');
    expect(offered).not.toContain('assign_task');
    const metrics = JSON.parse(answers[0]!.content);
    expect(metrics.finance).toBeNull();
    expect(metrics.crm.open_leads).toBe(0);
    expect(answers.slice(1).every((a) => a.isError && a.content.includes('not available'))).toBe(true);
  });

  it('waits for approval before it changes anything', async () => {
    script = (_o, turn, results) => (turn === 1 ? call('create_task', { title: 'From Cloudi' }) : { text: results![0]!.content });
    const run = await ask(owner, 'Create a task');
    const tasks = async () => (await w.call(owner, 'GET', '/business/tasks?q=From')).data;
    expect(await tasks()).toEqual([]);
    const [approval] = (await cloudi(owner, 'GET', `/approvals?run_id=${run.id}`)).data;
    expect(approval).toMatchObject({ status: 'pending', summary: 'Create the task "From Cloudi"' });
    expect((await cloudi(anna, 'POST', `/approvals/${approval.id}/decide`, { approve: true })).status).toBe(404);
    // Not by going around the API either.
    expect((await w.direct(owner, 'PATCH', `/cloudi_approvals?id=eq.${approval.id}`, { status: 'done' })).status).toBeGreaterThanOrEqual(400);
    const both = await Promise.all([1, 2].map(() => cloudi(owner, 'POST', `/approvals/${approval.id}/decide`, { approve: true })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 422]);
    expect(await tasks()).toHaveLength(1);
  });

  it('keeps versions, rolls back and respects the status', async () => {
    const agents = (await cloudi(owner, 'GET', '/agents')).data as { id: string; key: string; current_version_id: string }[];
    expect(agents).toHaveLength(5);
    const agent = agents.find((a) => a.key === 'cloudi')!;
    const base = { tools: [], autonomy_level: 0, max_cost_usd: 1, max_steps: 2, timeout_seconds: 30, max_retries: 0 };
    const second = await cloudi(owner, 'POST', `/agents/${agent.id}/versions`, { ...base, instructions: 'Second' });
    expect(second.data.version).toBe(2);
    script = (o) => ({ text: o.system.split('\n')[0] });
    expect((await ask(owner, 'x')).output).toBe('Second');
    await cloudi(owner, 'PATCH', `/agents/${agent.id}`, { current_version_id: agent.current_version_id });
    expect((await ask(owner, 'x')).output).toContain('You are Cloudi');
    expect((await cloudi(owner, 'POST', `/agents/${agent.id}/versions`, { ...base, instructions: 'x', tools: ['drop_database'] })).status).toBe(422);
    expect((await cloudi(anna, 'POST', `/agents/${agent.id}/versions`, { ...base, instructions: 'x' })).status).toBe(403);
    await cloudi(owner, 'PATCH', `/agents/${agent.id}`, { status: 'paused' });
    expect((await cloudi(owner, 'POST', '/ask', { message: 'x' })).message).toContain('not active');
    await cloudi(owner, 'PATCH', `/agents/${agent.id}`, { status: 'active' });
  });

  it('stops at the step limit, on cancel and at the budget', async () => {
    script = () => call('get_company_metrics', {});
    expect((await ask(owner, 'loop')).error).toContain('more than 10 steps');
    script = (o) => new Promise((_resolve, reject) => o.signal.addEventListener('abort', () => reject(o.signal.reason)));
    const { data } = await cloudi(owner, 'POST', '/ask', { message: 'slow' });
    await cloudi(owner, 'POST', `/runs/${data.run_id}/cancel`);
    expect((await finished(owner, data.run_id)).status).toBe('cancelled');
    await cloudi(owner, 'PUT', '/settings', { monthly_budget_usd: 0.001 });
    expect((await cloudi(owner, 'POST', '/ask', { message: 'x' })).message).toContain('budget');
    await cloudi(owner, 'PUT', '/settings', { monthly_budget_usd: 50 });
  });

  it('runs the growth plan with several agents and survives one failing', async () => {
    script = (o) => {
      if (o.system.startsWith('You analyse delivery')) throw new Error('boom');
      return { text: o.system.startsWith('You turn findings') ? `PLAN\n${o.history[0]!.text}` : 'Report' };
    };
    const started = await cloudi(owner, 'POST', '/workflows/growth-plan', { goal: 'Collect $30,000 a month' });
    const run = await finished(owner, started.data.run_id);
    expect(run.status, run.error).toBe('completed');
    expect(run.output).toContain('## delivery_analyst\nNo report');
    const parts = (await cloudi(owner, 'GET', `/runs?parent_run_id=${run.id}`)).data;
    expect(parts.map((p: { status: string }) => p.status).sort()).toEqual(['completed', 'completed', 'completed', 'failed']);
    await new Promise((r) => setTimeout(r, 200));
    expect((await cloudi(owner, 'GET', '/outputs?kind=strategy')).data[0].details.missing_reports).toEqual(['delivery_analyst']);
    const { usage } = (await cloudi(owner, 'GET', '/overview')).data;
    expect(usage.runs).toBeGreaterThan(5);
    expect(usage.cost_usd).toBeGreaterThan(0);
  });
});
