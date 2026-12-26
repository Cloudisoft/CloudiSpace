import { z, type ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BusinessMetrics, CloudiTool, CrmLead, Money, Project, Task } from '@cloudios/shared';
import { TASK_PRIORITIES } from '@cloudios/shared';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { rows } from '../lib/userDb.js';
import { searchTerm } from '../lib/resource.js';

/**
 * Everything an agent can do. There is no other way for a model to reach the
 * business: no SQL, no web, no code. Each tool works with the database access
 * of the person who asked (see lib/userDb.ts).
 *
 * risk: read   looks something up
 *       draft  writes a text and keeps it; nothing is sent
 *       low    changes a record; runs by itself only at autonomy level 4
 *       medium changes a record; always waits for a person
 */
export interface ToolContext {
  db: SupabaseClient;
  organizationId: string;
  userId: string;
  runId: string;
}
interface Tool<S extends ZodTypeAny = ZodTypeAny> {
  description: string;
  risk: CloudiTool['risk'];
  /** Any one of these; people without them never get the tool offered. */
  permissions: string[];
  input: S;
  /** For tools that change something: what the person is asked to approve. */
  summary?: (input: z.output<S>, ctx: ToolContext) => Promise<string>;
  run: (input: z.output<S>, ctx: ToolContext) => Promise<unknown>;
}
const tool = <S extends ZodTypeAny>(definition: Tool<S>): Tool => definition as unknown as Tool;

const CRM = ['crm.view', 'crm.view_team', 'crm.view_all'];
const PROJECTS = ['projects.view', 'projects.view_team', 'projects.view_all'];
const TASKS = ['tasks.view', 'tasks.view_team', 'tasks.view_all'];
const OPEN_STAGES = ['new_lead', 'lead_assigned', 'contact_attempted', 'qualified', 'meeting_scheduled', 'meeting_completed', 'proposal_submitted', 'negotiation'];
const LIMIT = 1000;

const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const period = z.object({
  from: z.string().date().optional().describe('First day, YYYY-MM-DD. Default: first day of this month.'),
  to: z.string().date().optional().describe('Last day, YYYY-MM-DD. Default: today.'),
});
const addMoney = (into: Money, currency: string, amount: number) => {
  into[currency] = Math.round(((into[currency] ?? 0) + amount) * 100) / 100;
};

async function metrics(ctx: ToolContext, from?: string, to?: string): Promise<BusinessMetrics> {
  return rows(ctx.db.rpc('business_metrics', { date_from: from ?? `${day().slice(0, 7)}-01`, date_to: to ?? day() }));
}

/** Names of colleagues, which every member may see. */
async function peopleNames(ctx: ToolContext): Promise<Map<string, string>> {
  const { data } = await getSupabaseAdmin().from('users').select('id, full_name, email').eq('organization_id', ctx.organizationId);
  return new Map((data ?? []).map((u) => [u.id as string, (u.full_name || u.email) as string]));
}

async function saveOutput(ctx: ToolContext, kind: string, title: string, body: string, details: Record<string, unknown> = {}) {
  const { data, error } = await getSupabaseAdmin().from('cloudi_outputs')
    .insert({ organization_id: ctx.organizationId, run_id: ctx.runId, requested_by: ctx.userId, kind, title, body, details }).select('id').single();
  if (error) throw error;
  return { saved_as_draft: data.id, note: 'Saved in CloudiSpace, under Drafts. Nothing was sent or published.' };
}

/** What share of decided leads was won, from the company's own history. */
async function winRate(ctx: ToolContext) {
  const decided = await rows<{ stage: string; won_at: string | null; value: number | null; currency: string }[]>(
    ctx.db.from('crm_leads').select('stage, won_at, value, currency').or('won_at.not.is.null,stage.in.(lost,disqualified)').limit(LIMIT),
  );
  const won = decided.filter((l) => l.won_at && l.stage !== 'cancelled');
  const averages: Money = {};
  for (const currency of new Set(won.map((l) => l.currency))) {
    const deals = won.filter((l) => l.currency === currency);
    averages[currency] = Math.round(deals.reduce((sum, l) => sum + (l.value ?? 0), 0) / deals.length);
  }
  return {
    decided_leads: decided.length, won: won.length,
    win_rate: decided.length >= 5 ? Math.round((won.length / decided.length) * 100) / 100 : null,
    average_won_value: averages,
    note: decided.length >= 5 ? undefined : 'Fewer than 5 decided leads: too few for a meaningful win rate.',
  };
}

const emailDraft = z.object({ to: z.string().max(300).describe('Recipient name or address, only if known'), subject: z.string().min(1).max(200), body: z.string().min(1).max(10_000) });

export const TOOLS: Record<string, Tool> = {
  get_company_metrics: tool({
    description: 'Key figures for a period: leads, pipeline, booked, invoiced, collected and outstanding money, expenses, targets, tasks, projects and people. An area that is null is not visible to this user; say so instead of guessing. "booked" is won deals, "collected" is money received.',
    risk: 'read', permissions: [], input: period,
    run: ({ from, to }, ctx) => metrics(ctx, from, to),
  }),
  get_sales_pipeline: tool({
    description: 'Open leads by stage with their value, the largest open leads, and the win rate so far.',
    risk: 'read', permissions: CRM, input: z.object({}),
    run: async (_input, ctx) => {
      const [leads, names, history] = await Promise.all([
        rows<CrmLead[]>(ctx.db.from('crm_leads').select('*').in('stage', OPEN_STAGES).order('value', { ascending: false, nullsFirst: false }).limit(LIMIT)),
        peopleNames(ctx), winRate(ctx),
      ]);
      const stages: Record<string, { count: number; value: Money }> = {};
      for (const lead of leads) {
        const entry = (stages[lead.stage] ??= { count: 0, value: {} });
        entry.count += 1;
        if (lead.value) addMoney(entry.value, lead.currency, lead.value);
      }
      return {
        open_leads: leads.length, by_stage: stages, history,
        largest: leads.slice(0, 15).map((l) => ({
          id: l.id, title: l.title, company: l.company, stage: l.stage, value: l.value, currency: l.currency, owner: names.get(l.owner_id ?? '') ?? null,
          days_in_stage: Math.floor((Date.now() - Date.parse(l.stage_changed_at)) / 86_400_000), expected_close_on: l.expected_close_on,
        })),
      };
    },
  }),
  recommend_lead_followups: tool({
    description: 'Open leads that need contact: a follow-up is due, or nothing happened for a week.',
    risk: 'read', permissions: CRM, input: z.object({ quiet_days: z.number().int().min(1).max(90).default(7) }),
    run: async ({ quiet_days }, ctx) => {
      const quiet = new Date(Date.now() - quiet_days * 86_400_000).toISOString();
      const [leads, names] = await Promise.all([
        rows<CrmLead[]>(ctx.db.from('crm_leads').select('*').in('stage', [...OPEN_STAGES, 'follow_up_later', 'no_response'])
          .or(`next_follow_up_at.lte.${new Date().toISOString()},last_activity_at.lte.${quiet}`).order('value', { ascending: false, nullsFirst: false }).limit(30)),
        peopleNames(ctx),
      ]);
      return leads.map((l) => ({
        id: l.id, title: l.title, contact: l.contact_name, company: l.company, stage: l.stage, value: l.value, currency: l.currency,
        owner: names.get(l.owner_id ?? '') ?? null, follow_up_due: l.next_follow_up_at, last_activity: l.last_activity_at, notes: l.notes?.slice(0, 300) ?? null,
      }));
    },
  }),
  get_employee_workload: tool({
    description: 'Open tasks per person: how many, how many are overdue or blocked, and estimated hours left. A measure of load, not of performance.',
    risk: 'read', permissions: TASKS, input: z.object({}),
    run: async (_input, ctx) => {
      const [tasks, names] = await Promise.all([
        rows<Task[]>(ctx.db.from('tasks').select('assignee_id, status, due_on, estimate_hours, actual_hours').neq('status', 'completed').limit(LIMIT)), peopleNames(ctx),
      ]);
      const load = new Map<string, { person_id: string | null; person: string; open: number; overdue: number; blocked: number; hours_left: number; without_estimate: number }>();
      for (const t of tasks) {
        const key = t.assignee_id ?? '';
        const entry = load.get(key) ?? { person_id: t.assignee_id, person: names.get(key) ?? 'Not assigned', open: 0, overdue: 0, blocked: 0, hours_left: 0, without_estimate: 0 };
        entry.open += 1;
        if (t.due_on && t.due_on < day()) entry.overdue += 1;
        if (t.status === 'blocked') entry.blocked += 1;
        if (t.estimate_hours === null) entry.without_estimate += 1;
        else entry.hours_left += Math.max(0, t.estimate_hours - t.actual_hours);
        load.set(key, entry);
      }
      return [...load.values()].sort((a, b) => b.open - a.open);
    },
  }),
  get_project_status: tool({
    description: 'Projects that are not closed, with stage, due date and progress of their tasks.',
    risk: 'read', permissions: PROJECTS, input: z.object({ project_id: z.string().uuid().optional() }),
    run: async ({ project_id }, ctx) => {
      let query = ctx.db.from('projects').select('*').order('due_on', { ascending: true, nullsFirst: false }).limit(50);
      query = project_id ? query.eq('id', project_id) : query.not('stage', 'in', '(closed,cancelled)');
      const projects = await rows<Project[]>(query);
      const [tasks, names] = await Promise.all([
        projects.length ? rows<Task[]>(ctx.db.from('tasks').select('title, project_id, status, due_on, blocked_reason').in('project_id', projects.map((p) => p.id)).limit(LIMIT)) : [],
        peopleNames(ctx),
      ]);
      return projects.map((p) => {
        const own = tasks.filter((t) => t.project_id === p.id);
        const open = own.filter((t) => t.status !== 'completed');
        return {
          id: p.id, name: p.name, stage: p.stage, manager: names.get(p.manager_id ?? '') ?? null, due_on: p.due_on,
          past_due: Boolean(p.due_on && p.due_on < day()), tasks_total: own.length, tasks_done: own.length - open.length,
          overdue_tasks: open.filter((t) => t.due_on && t.due_on < day()).map((t) => t.title).slice(0, 10),
          blocked: open.filter((t) => t.status === 'blocked').map((t) => ({ title: t.title, reason: t.blocked_reason })).slice(0, 10),
        };
      });
    },
  }),
  get_marketing_analytics: tool({
    description: 'Where leads come from and how many of each source were won. Advertising and social media accounts are not connected, so there is no spend, reach or click data.',
    risk: 'read', permissions: CRM, input: period,
    run: async ({ from, to }, ctx) => {
      const first = from ?? day(-90);
      const last = to ?? day();
      const leads = await rows<CrmLead[]>(ctx.db.from('crm_leads').select('source, won_at, stage, value, currency').gte('created_at', first).lte('created_at', `${last}T23:59:59Z`).limit(LIMIT));
      const sources: Record<string, { leads: number; won: number; won_value: Money }> = {};
      for (const l of leads) {
        const entry = (sources[l.source] ??= { leads: 0, won: 0, won_value: {} });
        entry.leads += 1;
        if (l.won_at && l.stage !== 'cancelled') {
          entry.won += 1;
          addMoney(entry.won_value, l.currency, l.value ?? 0);
        }
      }
      return { from: first, to: last, leads: leads.length, sources, not_available: 'Ad spend, reach, clicks and social media figures: no account is connected.' };
    },
  }),
  get_revenue_forecast: tool({
    description: 'What this month has collected, the target, what is still owed on invoices, and what the open pipeline would bring at the win rate so far. A projection, not a promise.',
    risk: 'read', permissions: ['finance.view'], input: z.object({}),
    run: async (_input, ctx) => {
      const [m, history] = await Promise.all([metrics(ctx), winRate(ctx)]);
      const expected: Money = {};
      if (history.win_rate !== null) for (const [currency, value] of Object.entries(m.crm?.pipeline ?? {})) addMoney(expected, currency, value * history.win_rate);
      return {
        month: day().slice(0, 7), collected_so_far: m.finance?.collected, targets: m.finance?.targets, outstanding_invoices: m.finance?.outstanding, overdue_invoices: m.finance?.overdue,
        collected_by_month: m.finance?.collected_by_month, open_pipeline: m.crm?.pipeline ?? null, history,
        pipeline_at_win_rate: history.win_rate === null ? null : expected,
        caution: 'Pipeline value is not revenue. It says nothing about when a deal closes or is paid.',
      };
    },
  }),
  find_records: tool({
    description: 'Finds leads, clients, projects, tasks or colleagues by name and returns their ids, which other tools need.',
    risk: 'read', permissions: [], input: z.object({ type: z.enum(['lead', 'client', 'project', 'task', 'person']), text: z.string().min(1).max(100) }),
    run: async ({ type, text }, ctx) => {
      const term = searchTerm(text);
      if (type === 'person') {
        return [...(await peopleNames(ctx))].filter(([, name]) => name.toLowerCase().includes(term.toLowerCase())).slice(0, 10).map(([id, name]) => ({ id, name }));
      }
      if (type === 'lead') return rows(ctx.db.from('crm_leads').select('id, title, contact_name, company, stage, value, currency, notes').or(`title.ilike.*${term}*,contact_name.ilike.*${term}*,company.ilike.*${term}*`).limit(10));
      if (type === 'client') return rows(ctx.db.from('clients').select('id, name, contact_name, status').ilike('name', `%${term}%`).limit(10));
      if (type === 'project') return rows(ctx.db.from('projects').select('id, name, stage, due_on').ilike('name', `%${term}%`).limit(10));
      return rows(ctx.db.from('tasks').select('id, title, status, due_on, assignee_id, project_id').ilike('title', `%${term}%`).limit(10));
    },
  }),
  draft_email: tool({
    description: 'Saves an email draft for the user to read, change and send themselves. It is never sent from here.',
    risk: 'draft', permissions: [], input: emailDraft,
    run: ({ to, subject, body }, ctx) => saveOutput(ctx, 'email_draft', subject, body, { to }),
  }),
  prepare_proposal: tool({
    description: 'Saves a proposal draft for a lead. Use only facts and prices that are known; mark everything else as "to be confirmed".',
    risk: 'draft', permissions: CRM, input: z.object({ lead_id: z.string().uuid(), title: z.string().min(1).max(200), body: z.string().min(1).max(30_000).describe('The proposal in Markdown') }),
    run: async ({ lead_id, title, body }, ctx) => {
      const lead = await rows<{ id: string } | null>(ctx.db.from('crm_leads').select('id').eq('id', lead_id).maybeSingle());
      if (!lead) throw new Error('That lead does not exist or is not visible to this user.');
      return saveOutput(ctx, 'proposal', title, body, { lead_id });
    },
  }),
  generate_content_calendar: tool({
    description: 'Saves a draft content calendar. Nothing is published.',
    risk: 'draft', permissions: [],
    input: z.object({ title: z.string().min(1).max(200), entries: z.array(z.object({ date: z.string().date(), channel: z.string().max(60), topic: z.string().max(200), text: z.string().max(3000) })).min(1).max(40) }),
    run: ({ title, entries }, ctx) => saveOutput(ctx, 'content_calendar', title, entries.map((e: { date: string; channel: string; topic: string; text: string }) => `### ${e.date} · ${e.channel}\n**${e.topic}**\n\n${e.text}`).join('\n\n'), { entries: entries.length }),
  }),
  prepare_business_strategy: tool({
    description: 'Saves a business plan as a draft in Markdown.',
    risk: 'draft', permissions: [], input: z.object({ title: z.string().min(1).max(200), body: z.string().min(1).max(40_000) }),
    run: ({ title, body }, ctx) => saveOutput(ctx, 'strategy', title, body),
  }),
  create_task: tool({
    description: 'Creates a task. Use find_records first for the ids of people and projects.',
    risk: 'low', permissions: ['tasks.create'],
    input: z.object({
      title: z.string().min(1).max(300), description: z.string().max(5000).optional(), assignee_id: z.string().uuid().optional(), project_id: z.string().uuid().optional(),
      due_on: z.string().date().optional(), priority: z.enum(TASK_PRIORITIES).optional(),
    }),
    summary: async (input, ctx) => {
      const names = input.assignee_id ? await peopleNames(ctx) : null;
      return `Create the task "${input.title}"${names ? ` for ${names.get(input.assignee_id!) ?? 'an unknown person'}` : ''}${input.due_on ? `, due ${input.due_on}` : ''}`;
    },
    run: (input, ctx) => rows(ctx.db.from('tasks').insert(input).select('id, title, status, assignee_id, due_on').single()),
  }),
  assign_task: tool({
    description: 'Gives an existing task to a person.',
    risk: 'medium', permissions: ['tasks.assign'], input: z.object({ task_id: z.string().uuid(), assignee_id: z.string().uuid() }),
    summary: async ({ task_id, assignee_id }, ctx) => {
      const [task, names] = await Promise.all([rows<{ title: string } | null>(ctx.db.from('tasks').select('title').eq('id', task_id).maybeSingle()), peopleNames(ctx)]);
      if (!task) throw new Error('That task does not exist or is not visible to this user.');
      if (!names.has(assignee_id)) throw new Error('That person does not exist.');
      return `Assign "${task.title}" to ${names.get(assignee_id)}`;
    },
    run: async ({ task_id, assignee_id }, ctx) => {
      const task = await rows(ctx.db.from('tasks').update({ assignee_id }).eq('id', task_id).select('id, title, status, assignee_id').maybeSingle());
      if (!task) throw new Error('That task does not exist or may not be changed by this user.');
      return task;
    },
  }),
};

/** Handled by the engine itself, because it starts another agent. */
export const ASK_SPECIALIST = {
  name: 'ask_specialist',
  description: 'Asks a specialist agent one question and returns its answer. Give it all the context it needs.',
  input: z.object({ agent: z.string().min(1).max(40).describe('The key of the agent'), question: z.string().min(1).max(4000) }),
};

export const jsonSchema = (schema: ZodTypeAny): Record<string, unknown> => {
  const { $schema: _ignored, ...rest } = zodToJsonSchema(schema, { $refStrategy: 'none' }) as Record<string, unknown>;
  return rest;
};

/** Whether an agent at this autonomy level may use tools of this risk at all. */
export const levelAllows = (level: number, risk: CloudiTool['risk']): boolean => (risk === 'read' ? true : risk === 'draft' ? level >= 2 : level >= 3);
/** Whether it may do so without asking a person first. */
export const runsAlone = (level: number, risk: CloudiTool['risk']): boolean => risk === 'read' || risk === 'draft' || (risk === 'low' && level >= 4);

export const mayUse = (permissions: string[], needed: string[]): boolean => needed.length === 0 || needed.some((key) => permissions.includes(key));

export const toolCatalog = (): CloudiTool[] => [
  ...Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, risk: t.risk })),
  { name: ASK_SPECIALIST.name, description: ASK_SPECIALIST.description, risk: 'read' },
];
