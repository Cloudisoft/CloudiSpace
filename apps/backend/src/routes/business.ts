import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DOCUMENT_KINDS, type AttentionItem, type EmployeeDocument, type Person, type SearchHit, type TaskFile } from '@cloudios/shared';
import { authenticate, requireAnyPermission, requirePermission } from '../middleware/auth.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.js';
import { normalizePhoneNumber } from '../lib/phone.js';
import { idOf, resource, searchTerm } from '../lib/resource.js';
import { ok } from '../lib/response.js';
import { getStorageAdapter } from '../lib/storage/index.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { rows, userDb } from '../lib/userDb.js';
import { schemas } from '../schemas/business.js';
import { uuidSchema } from '../schemas/common.js';
import { crmRoutes } from './crm.js';
import { isOnDncList } from '../lib/leadHelpers.js';

const CRM = ['crm.view', 'crm.view_team', 'crm.view_all'];
const PROJECTS = ['projects.view', 'projects.view_team', 'projects.view_all'];
const TASKS = ['tasks.view', 'tasks.view_team', 'tasks.view_all'];

const today = () => new Date().toISOString().slice(0, 10);

const DOCUMENT_TYPES = new Set([
  'application/pdf', 'image/png', 'image/jpeg', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const TASK_FILE_TYPES = new Set([
  ...DOCUMENT_TYPES, 'image/webp', 'image/gif', 'image/heic', 'text/plain', 'text/csv', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);
type FileTable = 'employee_documents' | 'task_files';
const fileKey = (table: FileTable, organizationId: string, id: string) => `${table.replace('_', '-')}/${organizationId}/${id}`;

async function storeUpload(req: FastifyRequest, table: FileTable, values: object, types: Set<string>, wrongType: string): Promise<EmployeeDocument | TaskFile> {
  if (!req.isMultipart()) throw new ValidationError('Send the file as an upload.');
  const file = await req.file({ limits: { fileSize: 15 * 1024 * 1024 } });
  if (!file) throw new ValidationError('Choose a file.');
  if (!types.has(file.mimetype)) throw new ValidationError(wrongType);
  const data = await file.toBuffer().catch(() => {
    throw new ValidationError('The file is larger than 15 MB.');
  });
  if (data.length === 0) throw new ValidationError('The file is empty.');
  const db = userDb(req);
  // The row goes first: the database decides whether this is allowed.
  const row = await rows<EmployeeDocument | TaskFile>(
    db.from(table).insert({ ...values, name: file.filename.slice(0, 200) || 'file', mime_type: file.mimetype, size_bytes: data.length }).select('*').single(),
  );
  try {
    await getStorageAdapter().putObject(fileKey(table, req.user!.organizationId, row.id), data, file.mimetype);
  } catch (error) {
    await db.from(table).delete().eq('id', row.id);
    throw error;
  }
  return row;
}
async function sendFile(req: FastifyRequest, reply: FastifyReply, table: FileTable) {
  const row = await rows<EmployeeDocument | TaskFile | null>(userDb(req).from(table).select('*').eq('id', idOf(req)).maybeSingle());
  if (!row) throw new NotFoundError();
  const data = await getStorageAdapter().getObject(fileKey(table, req.user!.organizationId, row.id));
  // Always a download: a file someone uploaded never opens as a page here.
  return reply
    .header('Content-Type', row.mime_type)
    .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`)
    .header('X-Content-Type-Options', 'nosniff')
    .send(data);
}
async function removeFile(req: FastifyRequest, table: FileTable) {
  const id = idOf(req);
  const row = await rows<{ id: string } | null>(userDb(req).from(table).delete().eq('id', id).select('id').maybeSingle());
  if (!row) throw new NotFoundError('This does not exist, or you are not allowed to delete it.');
  await getStorageAdapter().deleteObject(fileKey(table, req.user!.organizationId, id));
  return ok({ deleted: true });
}

export async function businessRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  crmRoutes(app);

  // --- People ---------------------------------------------------------------
  // Names of colleagues, to know who a task or lead belongs to. The database
  // leaves them out for roles that don't share work, such as Marketing.
  app.get('/people', async (req) => ok(await rows<Person[]>(userDb(req).rpc('colleagues'))));
  resource(app, '/departments', {
    table: 'departments', order: { column: 'name', ascending: true }, view: [],
    create: { schema: schemas.department.create, permissions: ['employees.manage'] },
    update: { schema: schemas.department.update, permissions: ['employees.manage'] },
    remove: { permissions: ['employees.manage'] },
  });
  resource(app, '/employees', {
    table: 'employees', order: { column: 'full_name', ascending: true }, view: [],
    filters: ['department_id', 'status', 'manager_id', 'user_id'], search: ['full_name', 'job_title'],
    create: { schema: schemas.employee.create, permissions: ['employees.manage'] },
    update: { schema: schemas.employee.update, permissions: ['employees.manage'] },
    remove: { permissions: ['employees.manage'] },
  });
  resource(app, '/compensation', {
    table: 'employee_compensation', order: { column: 'effective_from' }, view: [], filters: ['employee_id'],
    create: { schema: schemas.compensation.create, permissions: ['compensation.manage'] },
    remove: { permissions: ['compensation.manage'] },
  });
  resource(app, '/leave-requests', {
    table: 'leave_requests', order: { column: 'starts_on' }, view: [], filters: ['employee_id', 'status'],
    create: { schema: schemas.leave.create, permissions: [] },
    update: { schema: schemas.leave.update, permissions: [] },
  });
  resource(app, '/leave-allowances', {
    table: 'leave_allowances', order: { column: 'leave_type', ascending: true }, view: [],
    create: { schema: schemas.allowance.create, permissions: ['employees.manage'] },
    update: { schema: schemas.allowance.update, permissions: ['employees.manage'] },
  });
  resource(app, '/attendance', {
    table: 'attendance', order: { column: 'check_in_at' }, view: [], filters: ['employee_id'],
    create: { schema: schemas.attendance.create, permissions: ['employees.manage'] },
    update: { schema: schemas.attendance.update, permissions: ['employees.manage'] },
    remove: { permissions: ['employees.manage'] },
  });
  /** Clocks the caller in, or out when they are in. */
  app.post('/attendance/clock', async (req) => {
    const db = userDb(req);
    const [me] = await rows<{ id: string }[]>(db.from('employees').select('id').eq('user_id', req.user!.id).neq('status', 'left'));
    if (!me) throw new ValidationError('You have no employee record yet. Ask HR to add you.');
    const [open] = await rows<{ id: string }[]>(db.from('attendance').select('id').eq('employee_id', me.id).is('check_out_at', null));
    const query = open
      ? db.from('attendance').update({ check_out_at: new Date().toISOString() }).eq('id', open.id)
      : db.from('attendance').insert({ employee_id: me.id });
    return ok(await rows(query.select('*').single()));
  });
  resource(app, '/payroll-runs', {
    table: 'payroll_runs', order: { column: 'month' }, view: ['compensation.view'],
    create: { schema: schemas.payrollRun.create, permissions: ['compensation.manage'] },
    update: { schema: schemas.payrollRun.update, permissions: ['compensation.manage'] },
    remove: { permissions: ['compensation.manage'] },
  });
  resource(app, '/payslips', {
    table: 'payslips', select: '*, payroll_runs(month, currency, status)', order: { column: 'created_at' }, view: [], filters: ['payroll_run_id', 'employee_id'],
    update: { schema: schemas.payslip.update, permissions: ['compensation.manage'] },
    remove: { permissions: ['compensation.manage'] },
  });

  resource(app, '/employee-documents', { table: 'employee_documents', order: { column: 'created_at' }, view: [], filters: ['employee_id'] });
  app.post('/employees/:id/documents', { preHandler: requirePermission('documents.manage') }, async (req, reply) => {
    const employeeId = idOf(req);
    const { kind } = z.object({ kind: z.enum(DOCUMENT_KINDS).default('other') }).parse(req.query);
    return reply.status(201).send(ok(await storeUpload(req, 'employee_documents', { employee_id: employeeId, kind }, DOCUMENT_TYPES, 'Upload a PDF, Word document, PNG or JPEG.')));
  });
  app.get('/employee-documents/:id/file', (req, reply) => sendFile(req, reply, 'employee_documents'));
  app.delete('/employee-documents/:id', { preHandler: requirePermission('documents.manage') }, (req) => removeFile(req, 'employee_documents'));

  // --- CRM ------------------------------------------------------------------
  resource(app, '/clients', {
    table: 'clients', select: '*, may_edit:may_edit_client', order: { column: 'name', ascending: true }, view: [...CRM, 'finance.view', 'projects.view_all'],
    filters: ['status', 'owner_id'], search: ['name', 'contact_name'],
    create: { schema: schemas.client.create, permissions: ['crm.create'] },
    update: { schema: schemas.client.update, permissions: ['crm.edit'] },
  });
  // Who was given access to a client. People see their own entries.
  resource(app, '/client-access', {
    table: 'client_access', select: '*, clients(name)', order: { column: 'created_at', ascending: true }, view: [], filters: ['client_id', 'user_id'],
    create: { schema: schemas.clientAccess.create, permissions: ['crm.share'] },
    update: { schema: schemas.clientAccess.update, permissions: ['crm.share'] },
    remove: { permissions: ['crm.share'] },
  });
  resource(app, '/crm-leads', {
    table: 'crm_leads', select: '*, may_edit:may_edit_lead', order: { column: 'last_activity_at' }, view: CRM,
    filters: ['stage', 'owner_id', 'source', 'client_id'], search: ['title', 'contact_name', 'company', 'phone'],
    create: { schema: schemas.lead.create, permissions: ['crm.create'] },
    update: { schema: schemas.lead.update, permissions: ['crm.edit'] },
    remove: { permissions: ['crm.delete'] },
  });
  resource(app, '/crm-activities', {
    table: 'crm_activities', order: { column: 'occurred_at' }, view: CRM, filters: ['lead_id'],
    create: { schema: schemas.activity.create, permissions: ['crm.edit'] },
  });
  /** Makes the lead callable: finds or adds its contact in the AI dialer. */
  app.post('/crm-leads/:id/dialer-contact', { preHandler: [requirePermission('calls.manage'), requirePermission('leads.create')] }, async (req) => {
    const lead = await rows<{ id: string; contact_name: string; email: string | null; phone: string | null; may_edit: boolean } | null>(
      userDb(req).from('crm_leads').select('id, contact_name, email, phone, may_edit:may_edit_lead').eq('id', idOf(req)).maybeSingle(),
    );
    if (!lead) throw new NotFoundError();
    if (!lead.may_edit) throw new ForbiddenError('You can only view this lead.');
    if (!lead.phone) throw new ValidationError('This lead has no phone number.');
    if (!lead.phone.trim().startsWith('+')) throw new ValidationError('Add the country code to the phone number first, for example +91 or +1.');
    const phone = normalizePhoneNumber(lead.phone);
    if (!phone.valid) throw new ValidationError(phone.reason);

    const admin = getSupabaseAdmin();
    const organizationId = req.user!.organizationId;
    const { data: existing, error } = await admin
      .from('leads').select('id, is_dnc, crm_lead_id').eq('organization_id', organizationId).eq('phone_normalized', phone.e164).maybeSingle();
    if (error) throw error;
    if (existing) {
      if (existing.is_dnc) throw new ValidationError('This number is on the Do Not Call list.');
      if (existing.crm_lead_id !== lead.id) {
        const { error: linkError } = await admin.from('leads').update({ crm_lead_id: lead.id }).eq('id', existing.id).eq('organization_id', organizationId);
        if (linkError) throw linkError;
      }
      return ok({ lead_id: existing.id });
    }
    if (await isOnDncList(admin, organizationId, phone.e164)) throw new ValidationError('This number is on the Do Not Call list.');
    const [first, ...rest] = lead.contact_name.split(/\s+/);
    const { data: created, error: createError } = await admin.from('leads').insert({
      organization_id: organizationId, first_name: first, last_name: rest.join(' '), email: lead.email,
      phone_original: lead.phone, phone_normalized: phone.e164, country_code: phone.countryCode, country: phone.countryCode, crm_lead_id: lead.id, status: 'NEW',
    }).select('id').single();
    if (createError) throw createError;
    return ok({ lead_id: created.id });
  });

  // --- Projects and tasks ---------------------------------------------------
  resource(app, '/projects', {
    table: 'projects', select: '*, may_edit:may_edit_project, may_add_tasks', order: { column: 'created_at' }, view: PROJECTS, filters: ['stage', 'client_id', 'manager_id', 'crm_lead_id'], search: ['name'],
    create: { schema: schemas.project.create, permissions: ['projects.manage'] },
    update: { schema: schemas.project.update, permissions: ['projects.manage'] },
  });
  resource(app, '/project-members', {
    table: 'project_members', order: { column: 'created_at', ascending: true }, view: PROJECTS, filters: ['project_id'],
    create: { schema: schemas.projectMember.create, permissions: ['projects.manage'] },
    remove: { permissions: ['projects.manage'] },
  });
  resource(app, '/tasks', {
    table: 'tasks', select: '*, may_edit:may_edit_task, may_comment', order: { column: 'due_on', ascending: true }, view: TASKS,
    filters: ['status', 'assignee_id', 'project_id', 'priority', 'parent_id'], search: ['title'],
    create: { schema: schemas.task.create, permissions: ['tasks.create'] },
    update: { schema: schemas.task.update, permissions: TASKS },
  });
  app.delete('/tasks/:id', { preHandler: requirePermission('tasks.assign') }, async (req) => {
    const id = idOf(req);
    const db = userDb(req);
    const files = await rows<{ id: string }[]>(db.from('task_files').select('id').eq('task_id', id));
    const row = await rows<{ id: string } | null>(db.from('tasks').delete().eq('id', id).select('id').maybeSingle());
    if (!row) throw new NotFoundError('This does not exist, or you are not allowed to delete it.');
    for (const file of files) await getStorageAdapter().deleteObject(fileKey('task_files', req.user!.organizationId, file.id));
    return ok({ deleted: true });
  });
  /** Assign, take back (no person), or hand over with a reason. The database
   * decides which of these the caller may do. */
  app.post('/tasks/:id/assign', { preHandler: requireAnyPermission(['tasks.assign', 'tasks.transfer']) }, async (req) => {
    const { person_id, reason } = schemas.taskAssign.parse(req.body);
    await rows(userDb(req).rpc('assign_task', { task: idOf(req), person: person_id ?? null, why: reason ?? null }));
    return ok({ assigned: true });
  });
  resource(app, '/task-events', { table: 'task_events', order: { column: 'created_at', ascending: true }, view: TASKS, filters: ['task_id'] });
  resource(app, '/task-files', { table: 'task_files', order: { column: 'created_at', ascending: true }, view: TASKS, filters: ['task_id'] });
  app.post('/tasks/:id/files', { preHandler: requireAnyPermission(TASKS) }, async (req, reply) =>
    reply.status(201).send(ok(await storeUpload(req, 'task_files', { task_id: idOf(req) }, TASK_FILE_TYPES, 'Upload a PDF, an image, a text file, or a Word, Excel or PowerPoint file.'))));
  app.get('/task-files/:id/file', { preHandler: requireAnyPermission(TASKS) }, (req, reply) => sendFile(req, reply, 'task_files'));
  app.delete('/task-files/:id', { preHandler: requireAnyPermission(TASKS) }, (req) => removeFile(req, 'task_files'));
  resource(app, '/task-comments', {
    table: 'task_comments', order: { column: 'created_at', ascending: true }, view: TASKS, filters: ['task_id'],
    create: { schema: schemas.taskComment.create, permissions: TASKS },
  });
  resource(app, '/task-dependencies', {
    table: 'task_dependencies', order: { column: 'created_at', ascending: true }, view: TASKS, filters: ['task_id'],
    create: { schema: schemas.taskDependency.create, permissions: ['tasks.assign'] },
    remove: { permissions: ['tasks.assign'] },
  });

  // --- Finance --------------------------------------------------------------
  // Whoever has full access to a client sees its invoices and payments; the
  // database leaves out all others.
  const finance = { view: ['finance.view'], manage: ['finance.manage'] };
  resource(app, '/invoices', {
    table: 'invoices', select: '*, payments(kind, amount)', order: { column: 'created_at' }, view: [...finance.view, ...CRM],
    filters: ['status', 'client_id', 'project_id', 'crm_lead_id'], search: ['number'],
    create: { schema: schemas.invoice.create, permissions: finance.manage },
    update: { schema: schemas.invoice.update, permissions: finance.manage },
  });
  resource(app, '/payments', {
    table: 'payments', order: { column: 'received_on' }, view: [...finance.view, ...CRM], filters: ['invoice_id'],
    create: { schema: schemas.payment.create, permissions: finance.manage },
  });
  resource(app, '/expenses', {
    table: 'expenses', order: { column: 'spent_on' }, view: finance.view, filters: ['category', 'project_id'], search: ['description', 'vendor'],
    create: { schema: schemas.expense.create, permissions: finance.manage },
    update: { schema: schemas.expense.update, permissions: finance.manage },
    remove: { permissions: finance.manage },
  });
  resource(app, '/revenue-targets', {
    table: 'revenue_targets', order: { column: 'month' }, view: finance.view,
    create: { schema: schemas.target.create, permissions: finance.manage },
    update: { schema: schemas.target.update, permissions: finance.manage },
    remove: { permissions: finance.manage },
  });

  // --- Across modules -------------------------------------------------------
  app.get('/metrics', async (req) => {
    const date = z.string().date();
    const query = z.object({
      from: date, to: date, department: uuidSchema.optional(), user: uuidSchema.optional(), client: uuidSchema.optional(), project: uuidSchema.optional(),
    }).refine((v) => v.from <= v.to, 'The period ends before it starts.').parse(req.query);
    return ok(await rows(userDb(req).rpc('business_metrics', {
      date_from: query.from, date_to: query.to, filter_department: query.department ?? null, filter_user: query.user ?? null,
      filter_client: query.client ?? null, filter_project: query.project ?? null,
    })));
  });

  /** What needs this person now: the notification list. */
  app.get('/attention', async (req) => {
    const db = userDb(req);
    const me = req.user!;
    const can = (key: string) => me.permissions.includes(key);
    const soon = new Date(Date.now() + 24 * 3600_000).toISOString();
    const empty = Promise.resolve([] as never[]);
    const [tasks, given, leads, leave, approvals, invoices] = await Promise.all([
      TASKS.some(can)
        ? rows<{ id: string; title: string; due_on: string }[]>(db.from('tasks').select('id, title, due_on').eq('assignee_id', me.id).neq('status', 'completed').lt('due_on', today()).order('due_on').limit(20)) : empty,
      // Work that others gave this person in the last week and that waits to be started.
      TASKS.some(can)
        ? rows<{ task_id: string; created_at: string; tasks: { title: string; due_on: string | null } }[]>(db.from('task_events').select('task_id, created_at, tasks!inner(title, due_on, status, assignee_id)')
          .eq('kind', 'assigned').eq('to_user', me.id).neq('created_by', me.id).eq('tasks.assignee_id', me.id).eq('tasks.status', 'assigned')
          .gte('created_at', new Date(Date.now() - 7 * 24 * 3600_000).toISOString()).order('created_at', { ascending: false }).limit(20)) : empty,
      CRM.some(can)
        ? rows<{ id: string; title: string; next_follow_up_at: string }[]>(db.from('crm_leads').select('id, title, next_follow_up_at').eq('owner_id', me.id).lte('next_follow_up_at', soon).not('stage', 'in', '(won,initial_payment_received,project_created,lost,disqualified,cancelled)').order('next_follow_up_at').limit(20)) : empty,
      can('leave.approve')
        ? rows<{ id: string; starts_on: string; employees: { full_name: string; user_id: string | null } }[]>(db.from('leave_requests').select('id, starts_on, employees!inner(full_name, user_id)').eq('status', 'pending').order('starts_on').limit(20)) : empty,
      can('cloudi.use')
        ? rows<{ id: string; summary: string; created_at: string }[]>(db.from('cloudi_approvals').select('id, summary, created_at').eq('status', 'pending').order('created_at').limit(20)) : empty,
      can('finance.view')
        ? rows<{ id: string; number: string; due_on: string; amount: number; payments: { kind: string; amount: number }[] }[]>(db.from('invoices').select('id, number, due_on, amount, payments(kind, amount)').eq('status', 'issued').lt('due_on', today()).order('due_on').limit(100)) : empty,
    ]);
    const paid = (list: { kind: string; amount: number }[]) => list.reduce((sum, p) => sum + (p.kind === 'refund' ? -p.amount : p.amount), 0);
    const items: AttentionItem[] = [
      ...approvals.map((a) => ({ kind: 'approval' as const, id: a.id, title: a.summary, when: a.created_at, path: '/cloudispace/approvals' })),
      ...tasks.map((t) => ({ kind: 'task_overdue' as const, id: t.id, title: t.title, when: t.due_on, path: `/tasks?task=${t.id}` })),
      ...given.filter((g, i) => given.findIndex((x) => x.task_id === g.task_id) === i && !tasks.some((t) => t.id === g.task_id))
        .map((g) => ({ kind: 'task_assigned' as const, id: g.task_id, title: g.tasks.title, when: g.created_at, path: `/tasks?task=${g.task_id}` })),
      ...leads.map((l) => ({ kind: 'follow_up' as const, id: l.id, title: l.title, when: l.next_follow_up_at, path: `/crm/${l.id}` })),
      ...leave.filter((l) => l.employees.user_id !== me.id).map((l) => ({ kind: 'leave' as const, id: l.id, title: l.employees.full_name, when: l.starts_on, path: '/people?tab=leave' })),
      ...invoices.filter((i) => paid(i.payments) < i.amount).slice(0, 20).map((i) => ({ kind: 'invoice_overdue' as const, id: i.id, title: i.number, when: i.due_on, path: '/finance' })),
    ];
    return ok(items);
  });

  app.get('/search', { preHandler: requireAnyPermission([]) }, async (req) => {
    const { q } = z.object({ q: z.string().max(200) }).parse(req.query);
    const term = searchTerm(q);
    if (term.length < 2) return ok([]);
    const db = userDb(req);
    const like = `*${term}*`;
    const [leads, clients, projects, tasks, employees, invoices] = await Promise.all([
      rows<{ id: string; title: string; contact_name: string }[]>(db.from('crm_leads').select('id, title, contact_name').or(`title.ilike.${like},contact_name.ilike.${like},company.ilike.${like}`).limit(5)),
      rows<{ id: string; name: string; contact_name: string | null }[]>(db.from('clients').select('id, name, contact_name').or(`name.ilike.${like},contact_name.ilike.${like}`).limit(5)),
      rows<{ id: string; name: string; stage: string }[]>(db.from('projects').select('id, name, stage').ilike('name', `%${term}%`).limit(5)),
      rows<{ id: string; title: string; status: string }[]>(db.from('tasks').select('id, title, status').ilike('title', `%${term}%`).limit(5)),
      rows<{ id: string; full_name: string; job_title: string }[]>(db.from('employees').select('id, full_name, job_title').ilike('full_name', `%${term}%`).limit(5)),
      rows<{ id: string; number: string; status: string; client_id: string }[]>(db.from('invoices').select('id, number, status, client_id').ilike('number', `%${term}%`).limit(5)),
    ]);
    const words = (value: string) => value.replace(/_/g, ' ');
    const hits: SearchHit[] = [
      ...leads.map((r) => ({ kind: 'lead' as const, id: r.id, title: r.title, subtitle: r.contact_name, path: `/crm/${r.id}` })),
      ...clients.map((r) => ({ kind: 'client' as const, id: r.id, title: r.name, subtitle: r.contact_name ?? '', path: `/clients/${r.id}` })),
      ...projects.map((r) => ({ kind: 'project' as const, id: r.id, title: r.name, subtitle: words(r.stage), path: `/projects/${r.id}` })),
      ...tasks.map((r) => ({ kind: 'task' as const, id: r.id, title: r.title, subtitle: words(r.status), path: `/tasks?task=${r.id}` })),
      ...employees.map((r) => ({ kind: 'employee' as const, id: r.id, title: r.full_name, subtitle: r.job_title, path: `/people/${r.id}` })),
      ...invoices.map((r) => ({ kind: 'invoice' as const, id: r.id, title: r.number, subtitle: words(r.status), path: req.user!.permissions.includes('finance.view') ? '/finance' : `/clients/${r.client_id}` })),
    ];
    return ok(hits);
  });
}
