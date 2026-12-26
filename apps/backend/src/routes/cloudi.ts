import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AGENT_STATUSES, type CloudiOverview, type CloudiRun, type CloudiUsage } from '@cloudios/shared';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { cancelRun, closeAbandonedRuns, decideApproval, monthSpend, startAgent, startGrowthPlan, type Asker } from '../cloudi/engine.js';
import { providerReady } from '../cloudi/provider.js';
import { toolCatalog } from '../cloudi/tools.js';
import { NotFoundError, ValidationError } from '../lib/errors.js';
import { idOf, resource } from '../lib/resource.js';
import { ok } from '../lib/response.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { bearerToken, rows, userDb } from '../lib/userDb.js';
import { uuidSchema } from '../schemas/common.js';

const asker = (req: FastifyRequest): Asker => ({ user: req.user!, token: bearerToken(req) });
const price = z.number().nonnegative().max(10_000);
const modelSchema = z.object({ provider: z.enum(['anthropic', 'openai']), model: z.string().trim().min(1).max(120), input_usd_per_mtok: price, output_usd_per_mtok: price });
const agentText = { name: z.string().trim().min(1).max(80), description: z.string().trim().max(500) };
const knownTools = new Set(toolCatalog().map((t) => t.name));
const versionSchema = z.object({
  instructions: z.string().trim().min(1).max(20_000),
  tools: z.array(z.string().refine((t) => knownTools.has(t), 'This tool does not exist.')).max(50),
  model_id: uuidSchema.nullish(),
  autonomy_level: z.number().int().min(0).max(4),
  max_cost_usd: z.number().positive().max(100),
  max_steps: z.number().int().min(1).max(40),
  timeout_seconds: z.number().int().min(10).max(900),
  max_retries: z.number().int().min(0).max(5),
  note: z.string().trim().max(500).nullish(),
});
/** Starting work costs money, so it has its own, lower limit. */
const COSTLY = { rateLimit: { max: 20, timeWindow: '1 minute' } };

/** Runs go on after the response. Their failure is stored on the run. */
const inBackground = (done: Promise<unknown>) => void done.catch(() => undefined);

export async function cloudiRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requirePermission('cloudi.use'));

  app.get('/overview', async (req) => {
    const organizationId = req.user!.organizationId;
    await closeAbandonedRuns(organizationId);
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    const db = userDb(req);
    const [usage, month, pending] = await Promise.all([
      rows<CloudiUsage>(db.rpc('cloudi_usage', { date_from: from, date_to: to })),
      monthSpend(organizationId),
      rows<{ id: string }[]>(db.from('cloudi_approvals').select('id').eq('status', 'pending').limit(1000)),
    ]);
    const overview: CloudiOverview = {
      usage, month_cost_usd: month.spent, monthly_budget_usd: month.budget, pending_approvals: pending.length,
      providers: { anthropic: providerReady('anthropic'), openai: providerReady('openai') },
    };
    return ok(overview);
  });
  app.put('/settings', { preHandler: requirePermission('cloudi.manage') }, async (req) => {
    const body = z.object({ monthly_budget_usd: z.number().nonnegative().max(1_000_000) }).parse(req.body);
    return ok(await rows(userDb(req).from('cloudi_settings').upsert({ organization_id: req.user!.organizationId, ...body, updated_at: new Date().toISOString() }).select('*').single()));
  });

  // --- Models, agents and versions -------------------------------------------
  resource(app, '/models', { table: 'cloudi_models', order: { column: 'created_at', ascending: true }, view: [], remove: { permissions: ['cloudi.manage'] } });
  app.post('/models', { preHandler: requirePermission('cloudi.manage') }, async (req, reply) => {
    const body = modelSchema.parse(req.body);
    const db = userDb(req);
    const existing = await rows<{ id: string }[]>(db.from('cloudi_models').select('id').limit(1));
    return reply.status(201).send(ok(await rows(db.from('cloudi_models').insert({ ...body, is_default: existing.length === 0 }).select('*').single())));
  });
  app.patch('/models/:id', { preHandler: requirePermission('cloudi.manage') }, async (req) => {
    const body = z.object({ input_usd_per_mtok: price.optional(), output_usd_per_mtok: price.optional(), is_default: z.literal(true).optional() }).parse(req.body);
    const db = userDb(req);
    const id = idOf(req);
    const model = await rows<{ id: string } | null>(db.from('cloudi_models').select('id').eq('id', id).maybeSingle());
    if (!model) throw new NotFoundError();
    if (body.is_default) await rows(db.from('cloudi_models').update({ is_default: false }).eq('is_default', true).neq('id', id));
    return ok(await rows(db.from('cloudi_models').update(body).eq('id', id).select('*').single()));
  });

  app.get('/tools', async () => ok(toolCatalog()));
  resource(app, '/agents', {
    table: 'cloudi_agents', order: { column: 'created_at', ascending: true }, view: [], filters: ['status'],
    create: { schema: z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use lower-case letters, digits and _.'), name: agentText.name, description: agentText.description.default('') }), permissions: ['cloudi.manage'] },
    update: {
      schema: z.object({ name: agentText.name.optional(), description: agentText.description.optional(), status: z.enum(AGENT_STATUSES).optional(), current_version_id: uuidSchema.optional() }),
      permissions: ['cloudi.manage'],
    },
  });
  resource(app, '/agent-versions', { table: 'cloudi_agent_versions', order: { column: 'version' }, view: ['cloudi.manage'], filters: ['agent_id'] });
  /** Saves new instructions as a version and makes it the current one. */
  app.post('/agents/:id/versions', { preHandler: requirePermission('cloudi.manage') }, async (req, reply) => {
    const id = idOf(req);
    const db = userDb(req);
    const version = await rows<{ id: string }>(db.from('cloudi_agent_versions').insert({ ...versionSchema.parse(req.body), agent_id: id }).select('*').single());
    await rows(db.from('cloudi_agents').update({ current_version_id: version.id }).eq('id', id));
    await rows(db.from('cloudi_agents').update({ status: 'configured' }).eq('id', id).eq('status', 'draft'));
    return reply.status(201).send(ok(version));
  });

  // --- Conversations and runs -------------------------------------------------
  resource(app, '/conversations', { table: 'cloudi_conversations', order: { column: 'updated_at' }, view: [], remove: { permissions: [] } });
  app.post('/ask', { config: COSTLY }, async (req, reply) => {
    const body = z.object({ message: z.string().trim().min(1).max(10_000), conversation_id: uuidSchema.nullish(), agent: z.string().max(40).default('cloudi') }).parse(req.body);
    const db = userDb(req);
    let conversationId = body.conversation_id ?? null;
    let history: { role: 'user' | 'assistant'; text: string }[] = [];
    if (conversationId) {
      // Conversations are private: this only finds the caller's own.
      const own = await rows<{ id: string } | null>(db.from('cloudi_conversations').select('id').eq('id', conversationId).maybeSingle());
      if (!own) throw new NotFoundError('That conversation does not exist.');
      await closeAbandonedRuns(req.user!.organizationId);
      const past = await rows<CloudiRun[]>(db.from('cloudi_runs').select('input, output, status').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(10));
      if (past.some((r) => r.status === 'running')) throw new ValidationError('Cloudi is still working on your last message.');
      history = past.reverse().filter((r) => r.output).flatMap((r) => [{ role: 'user' as const, text: r.input }, { role: 'assistant' as const, text: r.output! }]);
    } else {
      conversationId = (await rows<{ id: string }>(db.from('cloudi_conversations').insert({ title: body.message.slice(0, 80) }).select('id').single())).id;
    }
    const { runId, done } = await startAgent({
      asker: asker(req), key: body.agent, input: body.message, history, conversationId, allowTesting: req.user!.permissions.includes('cloudi.manage'),
    });
    inBackground(done);
    await getSupabaseAdmin().from('cloudi_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId);
    return reply.status(202).send(ok({ conversation_id: conversationId, run_id: runId }));
  });
  app.post('/workflows/growth-plan', { config: COSTLY }, async (req, reply) => {
    const { goal } = z.object({ goal: z.string().trim().min(5).max(1000) }).parse(req.body);
    const { runId, done } = await startGrowthPlan(asker(req), goal);
    inBackground(done);
    return reply.status(202).send(ok({ run_id: runId }));
  });

  resource(app, '/runs', { table: 'cloudi_runs', order: { column: 'created_at' }, view: [], filters: ['conversation_id', 'parent_run_id', 'status', 'agent_id', 'workflow'] });
  resource(app, '/steps', { table: 'cloudi_steps', order: { column: 'position', ascending: true }, view: [], filters: ['run_id'] });
  const ownRun = async (req: FastifyRequest) => {
    const run = await rows<CloudiRun | null>(userDb(req).from('cloudi_runs').select('*').eq('id', idOf(req)).eq('requested_by', req.user!.id).maybeSingle());
    if (!run) throw new NotFoundError();
    return run;
  };
  app.post('/runs/:id/cancel', async (req) => {
    const run = await ownRun(req);
    if (run.status !== 'running') throw new ValidationError('This is already finished.');
    await cancelRun(req.user!.organizationId, run.id);
    return ok({ cancelled: true });
  });
  app.post('/runs/:id/rating', async (req) => {
    const body = z.object({ rating: z.enum(['good', 'bad']).nullable(), note: z.string().trim().max(1000).nullish() }).parse(req.body);
    const run = await ownRun(req);
    const { error } = await getSupabaseAdmin().from('cloudi_runs').update({ rating: body.rating, rating_note: body.note ?? null }).eq('id', run.id);
    if (error) throw error;
    return ok({ saved: true });
  });

  // --- Approvals and drafts ---------------------------------------------------
  resource(app, '/approvals', { table: 'cloudi_approvals', order: { column: 'created_at' }, view: [], filters: ['status', 'run_id'] });
  app.post('/approvals/:id/decide', async (req) => {
    const { approve } = z.object({ approve: z.boolean() }).parse(req.body);
    await decideApproval(asker(req), idOf(req), approve);
    return ok({ decided: true });
  });
  resource(app, '/outputs', { table: 'cloudi_outputs', order: { column: 'created_at' }, view: [], filters: ['kind', 'run_id'] });
}
