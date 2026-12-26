import { z } from 'zod';
import {
  ALL_LEAD_STAGES, EMPLOYMENT_TYPES, EXPENSE_CATEGORIES, INVOICE_KINDS, LEAD_SOURCES, LEAVE_TYPES, PLAN_ACTIONS, PROJECT_STAGES, TASK_PRIORITIES, TASK_STATUSES,
} from '@cloudios/shared';
import { emailSchema, uuidSchema } from './common.js';

const text = (max: number) => z.string().trim().max(max);
const name = (max = 200) => z.string().trim().min(1, 'This is required.').max(max);
const optional = (max: number) => text(max).nullish().transform((v) => (v === '' ? null : v));
const id = uuidSchema.nullish();
const date = z.string().date('Must be a date.');
const amount = z.number().positive('Must be more than 0.').max(999_999_999_999);
const currency = z.string().regex(/^[A-Z]{3}$/, 'Must be a three-letter currency code.');
const email = z.union([emailSchema, z.literal('').transform(() => null)]).nullish();
/** The first of a month, given as "2026-01" or a full date. */
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])(-01)?$/, 'Must be a month.').transform((v) => `${v.slice(0, 7)}-01`);

/** An update is any part of the create fields, but never nothing. */
const partial = <T extends z.ZodRawShape>(schema: z.ZodObject<T>) =>
  schema.partial().refine((value) => Object.values(value).some((v) => v !== undefined), 'Nothing to change.');

const department = z.object({ name: name(120), manager_id: id });
const employee = z.object({
  full_name: name(),
  work_email: emailSchema,
  phone: optional(40),
  job_title: text(120).optional(),
  department_id: id,
  manager_id: id,
  employment_type: z.enum(EMPLOYMENT_TYPES).optional(),
  status: z.enum(['active', 'on_leave', 'left']).optional(),
  joined_on: date.nullish(),
  left_on: date.nullish(),
});
const accessLevel = z.enum(['view', 'edit', 'full']);
const client = z.object({
  name: name(), contact_name: optional(200), email, phone: optional(40), owner_id: id, status: z.enum(['active', 'inactive']).optional(),
});
const lead = z.object({
  title: name(),
  contact_name: name(),
  company: optional(200),
  email,
  phone: optional(40),
  source: z.enum(LEAD_SOURCES).optional(),
  service: optional(200),
  value: z.number().nonnegative().max(999_999_999_999).nullish(),
  currency: currency.optional(),
  owner_id: id,
  expected_close_on: date.nullish(),
  next_follow_up_at: z.string().datetime({ offset: true }).nullish(),
  notes: optional(5000),
  plan_id: id,
});
const plan = z.object({
  name: name(120),
  steps: z.array(z.object({ day: z.number().int().min(0).max(365), action: z.enum(PLAN_ACTIONS), text: text(4000) })).min(1, 'Add a step.').max(20)
    .refine((steps) => steps.every((s, i) => i === 0 || s.day > steps[i - 1]!.day), 'Each step has to be on a later day than the one before.'),
});
const leadForm = z.object({
  name: name(120), intro: optional(500), thanks: optional(500), source: z.enum(LEAD_SOURCES).optional(),
  owner_ids: z.array(uuidSchema).max(100).optional(), plan_id: id, active: z.boolean().optional(),
});
const project = z.object({
  name: name(), description: optional(5000), client_id: id, manager_id: id, starts_on: date.nullish(), due_on: date.nullish(),
});
const task = z.object({
  title: name(300),
  description: optional(10000),
  project_id: id,
  parent_id: id,
  assignee_id: id,
  reviewer_id: id,
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  due_on: date.nullish(),
  estimate_hours: z.number().nonnegative().max(9999).nullish(),
  checklist: z.array(z.object({ text: name(300), done: z.boolean() })).max(100).optional(),
});
const invoice = z.object({
  number: name(60),
  client_id: uuidSchema,
  project_id: id,
  crm_lead_id: id,
  kind: z.enum(INVOICE_KINDS).optional(),
  amount,
  currency,
  status: z.enum(['draft', 'issued']).optional(),
  issued_on: date.nullish(),
  due_on: date.nullish(),
  notes: optional(5000),
});
const expense = z.object({
  description: name(300), category: z.enum(EXPENSE_CATEGORIES).optional(), vendor: optional(200), project_id: id, amount, currency, spent_on: date,
});
const compensation = z.object({ employee_id: uuidSchema, annual_amount: z.number().nonnegative().max(999_999_999_999), currency, effective_from: date, note: optional(500) });

export const schemas = {
  department: { create: department, update: partial(department) },
  employee: { create: employee, update: partial(employee) },
  compensation: { create: compensation },
  leave: {
    create: z.object({ employee_id: uuidSchema, leave_type: z.enum(LEAVE_TYPES), starts_on: date, ends_on: date, reason: optional(1000) })
      .refine((v) => v.ends_on >= v.starts_on, { message: 'The last day is before the first day.', path: ['ends_on'] }),
    update: z.object({ status: z.enum(['approved', 'rejected', 'cancelled']) }),
  },
  allowance: { create: z.object({ leave_type: z.enum(LEAVE_TYPES), days_per_year: z.number().min(0).max(366) }), update: z.object({ days_per_year: z.number().min(0).max(366) }) },
  attendance: {
    create: z.object({ employee_id: uuidSchema, check_in_at: z.string().datetime({ offset: true }), check_out_at: z.string().datetime({ offset: true }).nullish(), note: optional(500) }),
    update: z.object({ check_in_at: z.string().datetime({ offset: true }).optional(), check_out_at: z.string().datetime({ offset: true }).nullish(), note: optional(500) }),
  },
  payrollRun: { create: z.object({ month, currency }), update: z.object({ status: z.enum(['draft', 'approved', 'paid']), paid_on: date.optional() }) },
  payslip: { update: z.object({ additions: z.number().nonnegative().optional(), deductions: z.number().nonnegative().optional(), note: optional(500) }) },
  client: { create: client, update: partial(client) },
  clientAccess: { create: z.object({ client_id: uuidSchema, user_id: uuidSchema, level: accessLevel }), update: z.object({ level: accessLevel }) },
  lead: {
    create: lead.refine((v) => v.email || v.phone, { message: 'Enter an email address or a phone number.', path: ['email'] }),
    update: partial(lead.extend({ stage: z.enum(ALL_LEAD_STAGES), lost_reason: optional(1000) })),
  },
  plan: { create: plan, update: partial(plan) },
  leadForm: { create: leadForm, update: partial(leadForm) },
  logContact: z.object({
    kind: z.enum(['call', 'email', 'meeting']), outcome: z.enum(['reached', 'no_answer', 'sent']), note: optional(4000),
    next_follow_up_at: z.string().datetime({ offset: true }).nullish(),
  }),
  leadEmail: z.object({ subject: name(300), body: name(4500), next_follow_up_at: z.string().datetime({ offset: true }).nullish() }),
  /** What a visitor of a web form may send. */
  formEntry: z.object({
    contact_name: name(200), email, phone: optional(40), company: optional(200), message: optional(4000), consent: z.boolean().optional(),
    // Hidden from people; only bots fill it in.
    website: z.string().max(500).optional(),
  }).refine((v) => v.email || v.phone, { message: 'Enter an email address or a phone number.', path: ['email'] })
    .refine((v) => !v.phone || v.phone.replace(/\D/g, '').length >= 7, { message: 'Enter the whole phone number.', path: ['phone'] }),
  activity: { create: z.object({ lead_id: uuidSchema, kind: z.enum(['note', 'call', 'email', 'meeting']), body: name(5000), occurred_at: z.string().datetime({ offset: true }).optional() }) },
  project: { create: project.extend({ crm_lead_id: id }), update: partial(project.extend({ stage: z.enum(PROJECT_STAGES) })) },
  projectMember: { create: z.object({ project_id: uuidSchema, user_id: uuidSchema }) },
  task: {
    create: task,
    update: partial(task.extend({ actual_hours: z.number().nonnegative().max(9999), blocked_reason: optional(1000), evidence: optional(5000) })),
  },
  taskComment: { create: z.object({ task_id: uuidSchema, body: name(5000) }) },
  taskAssign: z.object({ person_id: id, reason: optional(1000) }),
  taskDependency: { create: z.object({ task_id: uuidSchema, depends_on_id: uuidSchema }) },
  invoice: { create: invoice, update: partial(invoice.extend({ status: z.enum(['draft', 'issued', 'void']) })) },
  payment: {
    create: z.object({
      invoice_id: uuidSchema, kind: z.enum(['payment', 'refund']).default('payment'), amount, received_on: date, method: optional(60), reference: optional(200),
      // Set from the invoice by the database.
    }).transform((v) => ({ ...v, currency: '' })),
  },
  expense: { create: expense, update: partial(expense) },
  target: { create: z.object({ month, amount, currency }), update: z.object({ amount }) },
};
