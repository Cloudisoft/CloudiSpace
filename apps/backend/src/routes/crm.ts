import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { LEAD_SOURCES, type CrmLead, type CrmResults, type DuplicateLead, type FollowUpPlan, type ImportResult, type TodayList } from '@cloudios/shared';
import { requireAnyPermission, requirePermission } from '../middleware/auth.js';
import { isEmailSuppressed } from '../lib/emailSuppression.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.js';
import { parseLeadCsv, phoneKey } from '../lib/leadImport.js';
import { OPEN_STAGES, rankToday, stageOdds } from '../lib/leadRanking.js';
import { idOf, resource } from '../lib/resource.js';
import { ok } from '../lib/response.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { rows, userDb } from '../lib/userDb.js';
import { schemas } from '../schemas/business.js';
import { uuidSchema } from '../schemas/common.js';
import { escapeHtml } from '../services/emailLayout.js';
import { sendEmail, SmtpSendError, type SmtpSettingsRow } from '../services/smtpProvider.js';

const CRM = ['crm.view', 'crm.view_team', 'crm.view_all'];
type History = { stage: string; decided: number; won: number }[];

/** Selling: what to do today, follow-ups, email, import, forms and results. */
export function crmRoutes(app: FastifyInstance): void {
  resource(app, '/follow-up-plans', {
    table: 'follow_up_plans', order: { column: 'name', ascending: true }, view: CRM,
    create: { schema: schemas.plan.create, permissions: ['crm.configure'] },
    update: { schema: schemas.plan.update, permissions: ['crm.configure'] },
    remove: { permissions: ['crm.configure'] },
  });
  resource(app, '/lead-forms', {
    table: 'lead_forms', order: { column: 'name', ascending: true }, view: ['crm.configure'],
    create: { schema: schemas.leadForm.create, permissions: ['crm.configure'] },
    update: { schema: schemas.leadForm.update, permissions: ['crm.configure'] },
    remove: { permissions: ['crm.configure'] },
  });

  app.get('/crm/today', { preHandler: requireAnyPermission(CRM) }, async (req) => {
    const { owner_id } = z.object({ owner_id: z.union([uuidSchema, z.literal('all')]).optional() }).parse(req.query);
    const db = userDb(req);
    const now = new Date();
    const quiet = new Date(now.getTime() - 2 * 86_400_000).toISOString();
    let query = db.from('crm_leads').select('*, may_edit:may_edit_lead').in('stage', [...OPEN_STAGES, 'follow_up_later', 'no_response', 'on_hold'])
      .or([`next_follow_up_at.lte.${now.toISOString()}`, 'owner_id.is.null',
        `and(next_follow_up_at.is.null,or(first_contact_at.is.null,plan_id.not.is.null,last_activity_at.lte.${quiet},expected_close_on.lt.${now.toISOString().slice(0, 10)}))`].join(','));
    if (owner_id !== 'all') {
      const person = owner_id ?? req.user!.id;
      // Whoever hands out leads also sees those that nobody has.
      query = !owner_id && req.user!.permissions.includes('crm.assign') ? query.or(`owner_id.eq.${person},owner_id.is.null`) : query.eq('owner_id', person);
    }
    const [leads, plans, history] = await Promise.all([
      rows<CrmLead[]>(query.order('value', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(1000)),
      rows<FollowUpPlan[]>(db.from('follow_up_plans').select('*')), rows<History>(db.rpc('crm_stage_odds')),
    ]);
    const items = rankToday(leads.filter((l) => l.may_edit), plans, stageOdds(history), now.getTime());
    return ok({ items: items.slice(0, 50), total: items.length } satisfies TodayList);
  });

  app.get('/crm/results', { preHandler: requireAnyPermission(CRM) }, async (req) => {
    const { from, to } = z.object({ from: z.string().date(), to: z.string().date() }).parse(req.query);
    const db = userDb(req);
    const [result, history] = await Promise.all([
      rows<Omit<CrmResults, 'forecast' | 'odds'> & { open: { stage: string; currency: string; month: string | null; total: number; count: number }[] }>(db.rpc('crm_results', { date_from: from, date_to: to })),
      rows<History>(db.rpc('crm_stage_odds')),
    ]);
    const { open, ...rest } = result;
    const odds = stageOdds(history);
    const forecast = new Map<string, CrmResults['forecast'][number]>();
    for (const part of open) {
      const key = `${part.month ?? '9999'} ${part.currency}`;
      const sum = forecast.get(key) ?? { month: part.month, currency: part.currency, total: 0, likely: 0, count: 0 };
      sum.total += part.total;
      sum.likely += part.total * odds.find((o) => o.stage === part.stage)!.odds;
      sum.count += part.count;
      forecast.set(key, sum);
    }
    return ok({ ...rest, odds, forecast: [...forecast].sort(([a], [b]) => a.localeCompare(b)).map(([, sum]) => ({ ...sum, likely: Math.round(sum.likely) })) } satisfies CrmResults);
  });

  app.post('/crm/duplicates', { preHandler: requirePermission('crm.create') }, async (req) => {
    const { email, phone } = z.object({ email: z.string().max(320).nullish(), phone: z.string().max(40).nullish() }).parse(req.body);
    const key = phoneKey(phone);
    if (!email && !key) return ok([]);
    return ok(await rows<DuplicateLead[]>(userDb(req).rpc('find_duplicate_leads', { emails: email ? [email.trim().toLowerCase()] : [], phones: key ? [key] : [] }).limit(5)));
  });

  app.post('/crm-leads/:id/log', { preHandler: requirePermission('crm.edit') }, async (req) => {
    const { kind, outcome, note, next_follow_up_at } = schemas.logContact.parse(req.body);
    return ok({ next_follow_up_at: await rows<string | null>(userDb(req).rpc('log_contact', { lead: idOf(req), contact_kind: kind, outcome, note: note ?? null, next_at: next_follow_up_at ?? null })) });
  });

  /** One email that this person wrote or checked, to this lead. */
  app.post('/crm-leads/:id/email', { preHandler: requirePermission('crm.edit'), config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { subject, body, next_follow_up_at } = schemas.leadEmail.parse(req.body);
    const db = userDb(req);
    const lead = await rows<{ email: string | null; may_edit: boolean } | null>(db.from('crm_leads').select('email, may_edit:may_edit_lead').eq('id', idOf(req)).maybeSingle());
    if (!lead) throw new NotFoundError();
    if (!lead.may_edit) throw new ForbiddenError('You can only view this lead.');
    if (!lead.email) throw new ValidationError('This lead has no email address.');
    const admin = getSupabaseAdmin();
    const { data: settings, error } = await admin.from('smtp_settings').select('*').eq('organization_id', req.user!.organizationId).maybeSingle();
    if (error) throw error;
    if (!settings) throw new ValidationError('Email is not set up yet. An administrator can do that under Messaging.');
    if (await isEmailSuppressed(admin, req.user!.organizationId, lead.email)) throw new ValidationError('This person asked not to receive email.');
    try {
      await sendEmail(settings as SmtpSettingsRow, {
        to: lead.email, subject: subject.replace(/[\r\n]+/g, ' '), text: body, replyTo: req.user!.email,
        html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.5;white-space:pre-wrap">${escapeHtml(body)}</div>`,
      });
    } catch (e) {
      throw e instanceof SmtpSendError ? new ValidationError(e.message) : e;
    }
    // log_contact adds a few words of its own in front.
    const next = await rows<string | null>(db.rpc('log_contact', { lead: idOf(req), contact_kind: 'email', outcome: 'sent', note: `${subject}\n\n${body}`, next_at: next_follow_up_at ?? null }));
    return ok({ next_follow_up_at: next });
  });

  /** Without commit=1 it only says what would happen. */
  app.post('/crm/import', { preHandler: [requirePermission('crm.create'), requirePermission('crm.assign')] }, async (req) => {
    const options = z.object({
      commit: z.literal('1').optional(), owner_id: uuidSchema.optional(), plan_id: uuidSchema.optional(),
      source: z.enum(LEAD_SOURCES).default('other'), currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
    }).parse(req.query);
    if (!req.isMultipart()) throw new ValidationError('Send the file as an upload.');
    const file = await req.file({ limits: { fileSize: 10 * 1024 * 1024 } });
    if (!file) throw new ValidationError('Choose a file.');
    const data = await file.toBuffer().catch(() => {
      throw new ValidationError('The file is larger than 10 MB.');
    });
    const { columns, rows: found } = parseLeadCsv(data, options);
    const db = userDb(req);

    const errors: ImportResult['errors'] = [];
    let good: Record<string, unknown>[] = [];
    for (const { row, values } of found) {
      const checked = schemas.lead.create.safeParse(values);
      if (checked.success) good.push({ ...checked.data, owner_id: options.owner_id ?? null, plan_id: options.plan_id ?? null });
      else errors.push({ row, message: checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' ') });
    }
    const valid = good.length;
    const emails = new Set<string>();
    const phones = new Set<string>();
    for (let i = 0; i < good.length; i += 500) {
      const part = good.slice(i, i + 500);
      const known = await rows<DuplicateLead[]>(db.rpc('find_duplicate_leads', { emails: part.flatMap((l) => l.email ?? []), phones: part.flatMap((l) => phoneKey(l.phone as string) ?? []) }));
      for (const k of known) {
        if (k.email) emails.add(k.email);
        if (k.phone_key) phones.add(k.phone_key);
      }
    }
    good = good.filter((l) => {
      const phone = phoneKey(l.phone as string);
      if ((l.email && emails.has(l.email as string)) || (phone && phones.has(phone))) return false;
      if (l.email) emails.add(l.email as string);
      if (phone) phones.add(phone);
      return true;
    });

    let created = 0;
    if (options.commit) {
      for (let i = 0; i < good.length; i += 200) {
        try {
          await rows(db.from('crm_leads').insert(good.slice(i, i + 200)));
        } catch (e) {
          if (created === 0 || !(e instanceof Error)) throw e;
          throw new ValidationError(`${created} leads were imported, then it stopped: ${e.message} Import the same file again to add the rest; leads that exist are skipped.`);
        }
        created += Math.min(200, good.length - i);
      }
    }
    return ok({ columns, ready: good.length, duplicates: valid - good.length, failed: errors.length, errors: errors.slice(0, 50), sample: good.slice(0, 5) as ImportResult['sample'], created } satisfies ImportResult);
  });
}
