/** Stages, statuses and records of the CloudiSpace business modules. The lists
 * mirror the check constraints in migration 76. */

export const LEAD_STAGES = [
  'new_lead', 'lead_assigned', 'contact_attempted', 'qualified', 'meeting_scheduled', 'meeting_completed',
  'proposal_submitted', 'negotiation', 'won', 'initial_payment_received', 'project_created',
] as const;
export const LEAD_SIDE_STAGES = ['follow_up_later', 'no_response', 'on_hold', 'lost', 'disqualified', 'cancelled'] as const;
export const ALL_LEAD_STAGES = [...LEAD_STAGES, ...LEAD_SIDE_STAGES] as const;
export type LeadStage = (typeof ALL_LEAD_STAGES)[number];
export const LEAD_SOURCES = ['website', 'referral', 'social', 'ads', 'cold_call', 'email', 'event', 'partner', 'other'] as const;

export const PROJECT_STAGES = [
  'approved', 'awaiting_initial_payment', 'initial_payment_received', 'kickoff_scheduled', 'work_commenced', 'in_progress',
  'internal_review', 'client_review', 'revision_requested', 'work_completed', 'final_payment_pending', 'full_payment_received', 'closed',
  'paused', 'scope_change', 'delayed', 'disputed', 'refund_requested', 'cancelled',
] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export const TASK_STATUSES = ['backlog', 'assigned', 'in_progress', 'blocked', 'internal_review', 'client_review', 'revision', 'completed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contractor', 'intern'] as const;
export const LEAVE_TYPES = ['annual', 'sick', 'unpaid', 'other'] as const;
export const INVOICE_KINDS = ['initial', 'milestone', 'final', 'recurring', 'other'] as const;
export const EXPENSE_CATEGORIES = ['payroll', 'software', 'marketing', 'contractors', 'office', 'tax', 'travel', 'other'] as const;

interface Base {
  id: string;
  created_by: string | null;
  created_at: string;
}
export interface Person {
  id: string;
  full_name: string;
  /** Whether their role can open tasks. */
  takes_tasks: boolean;
}
export interface Department extends Base {
  name: string;
  manager_id: string | null;
}
export interface Employee extends Base {
  user_id: string | null;
  full_name: string;
  work_email: string;
  phone: string | null;
  job_title: string;
  department_id: string | null;
  manager_id: string | null;
  employment_type: (typeof EMPLOYMENT_TYPES)[number];
  status: 'active' | 'on_leave' | 'left';
  joined_on: string | null;
  left_on: string | null;
}
export interface Compensation extends Base {
  employee_id: string;
  annual_amount: number;
  currency: string;
  effective_from: string;
  note: string | null;
}
export interface LeaveRequest extends Base {
  employee_id: string;
  leave_type: (typeof LEAVE_TYPES)[number];
  starts_on: string;
  ends_on: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
}
export interface Attendance extends Base {
  employee_id: string;
  check_in_at: string;
  check_out_at: string | null;
  note: string | null;
  corrected: boolean;
}
export interface LeaveAllowance extends Base {
  leave_type: (typeof LEAVE_TYPES)[number];
  days_per_year: number;
}
export interface PayrollRun extends Base {
  month: string;
  currency: string;
  status: 'draft' | 'approved' | 'paid';
  paid_on: string | null;
}
export interface Payslip extends Base {
  payroll_run_id: string;
  employee_id: string;
  base: number;
  additions: number;
  deductions: number;
  net: number;
  note: string | null;
  payroll_runs?: Pick<PayrollRun, 'month' | 'currency' | 'status'>;
}
export const DOCUMENT_KINDS = ['contract', 'identity', 'tax', 'certificate', 'other'] as const;
export interface EmployeeDocument extends Base {
  employee_id: string;
  kind: (typeof DOCUMENT_KINDS)[number];
  name: string;
  mime_type: string;
  size_bytes: number;
}
export interface Client extends Base {
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  owner_id: string | null;
  status: 'active' | 'inactive';
  may_edit: boolean;
}
/** What someone was given for one client, on top of their role. */
export const CLIENT_ACCESS_LEVELS = [
  { level: 'view', label: 'View', description: 'See the client, its leads, projects and tasks' },
  { level: 'edit', label: 'Edit', description: 'Also change them, as far as their role allows' },
  { level: 'full', label: 'Full', description: 'Also see its invoices and payments' },
] as const;
export type ClientAccessLevel = (typeof CLIENT_ACCESS_LEVELS)[number]['level'];
export interface ClientAccess extends Base {
  client_id: string;
  user_id: string;
  level: ClientAccessLevel;
  clients: { name: string };
}
export interface CrmLead extends Base {
  title: string;
  contact_name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  source: (typeof LEAD_SOURCES)[number];
  service: string | null;
  value: number | null;
  currency: string;
  stage: LeadStage;
  stage_changed_at: string;
  lost_reason: string | null;
  owner_id: string | null;
  client_id: string | null;
  expected_close_on: string | null;
  next_follow_up_at: string | null;
  last_activity_at: string;
  won_at: string | null;
  notes: string | null;
  first_contact_at: string | null;
  form_id: string | null;
  /** When the person agreed, in a web form, to be called or messaged. */
  consent_at: string | null;
  plan_id: string | null;
  plan_step: number;
  may_edit: boolean;
}
export const PLAN_ACTIONS = ['call', 'email', 'message', 'meeting'] as const;
export interface PlanStep {
  /** Counted from the start of the plan. */
  day: number;
  action: (typeof PLAN_ACTIONS)[number];
  text: string;
}
export interface FollowUpPlan extends Base {
  name: string;
  steps: PlanStep[];
}
export interface LeadForm extends Base {
  public_key: string;
  name: string;
  intro: string | null;
  thanks: string | null;
  source: (typeof LEAD_SOURCES)[number];
  owner_ids: string[];
  plan_id: string | null;
  active: boolean;
}
/** Why a lead is on the list of today. */
export type TodayReason = 'unassigned' | 'new' | 'follow_up' | 'close_date' | 'plan_done' | 'no_next_step';
export interface TodayItem {
  lead: CrmLead;
  reason: TodayReason;
  /** Since when it waits. */
  since: string;
  score: number;
  /** Chance of winning, 0 to 1. */
  odds: number;
  step: PlanStep | null;
}
export interface TodayList {
  items: TodayItem[];
  total: number;
}
export interface ResultRow {
  kind: 'owner' | 'source';
  key: string | null;
  new: number;
  won: number;
  lost: number;
  open: number;
  waiting: number;
  response_seconds: number | null;
  value: Money;
}
export interface StageOdds {
  stage: LeadStage;
  odds: number;
  /** Decided leads it is counted from; null while it is still an estimate. */
  based_on: number | null;
}
export interface CrmResults {
  rows: ResultRow[];
  lost_reasons: { reason: string; count: number }[];
  forecast: { month: string | null; currency: string; total: number; likely: number; count: number }[];
  odds: StageOdds[];
  open_without_value: number;
}
export interface DuplicateLead {
  /** Null when the lead belongs to someone whose leads you can't see. */
  id: string | null;
  title: string | null;
  stage: LeadStage | null;
  owner_name: string | null;
  email: string | null;
  phone_key: string | null;
}
export interface ImportResult {
  columns: { header: string; field: string | null }[];
  ready: number;
  duplicates: number;
  failed: number;
  /** The first of them. */
  errors: { row: number; message: string }[];
  sample: Partial<CrmLead>[];
  created: number;
}
export interface CrmActivity extends Base {
  lead_id: string;
  kind: 'note' | 'call' | 'email' | 'meeting' | 'created' | 'assigned' | 'stage';
  body: string;
  occurred_at: string;
}
export interface Project extends Base {
  name: string;
  description: string | null;
  client_id: string | null;
  crm_lead_id: string | null;
  manager_id: string | null;
  stage: ProjectStage;
  starts_on: string | null;
  due_on: string | null;
  may_edit: boolean;
  may_add_tasks: boolean;
}
export interface Task extends Base {
  title: string;
  description: string | null;
  project_id: string | null;
  parent_id: string | null;
  assignee_id: string | null;
  reviewer_id: string | null;
  status: TaskStatus;
  priority: (typeof TASK_PRIORITIES)[number];
  due_on: string | null;
  estimate_hours: number | null;
  actual_hours: number;
  blocked_reason: string | null;
  checklist: { text: string; done: boolean }[];
  evidence: string | null;
  completed_at: string | null;
  may_edit: boolean;
  may_comment: boolean;
}
export interface TaskComment extends Base {
  task_id: string;
  body: string;
}
export interface TaskFile extends Base {
  task_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
}
/** Written by the database when a task moves or changes hands. */
export interface TaskEvent extends Base {
  task_id: string;
  kind: 'status' | 'assigned';
  from_status: TaskStatus | null;
  to_status: TaskStatus | null;
  from_user: string | null;
  to_user: string | null;
  reason: string | null;
}
export interface Invoice extends Base {
  number: string;
  client_id: string;
  project_id: string | null;
  crm_lead_id: string | null;
  kind: (typeof INVOICE_KINDS)[number];
  amount: number;
  currency: string;
  status: 'draft' | 'issued' | 'void';
  issued_on: string | null;
  due_on: string | null;
  notes: string | null;
  payments: { kind: 'payment' | 'refund'; amount: number }[];
}
export interface Expense extends Base {
  description: string;
  category: (typeof EXPENSE_CATEGORIES)[number];
  vendor: string | null;
  project_id: string | null;
  amount: number;
  currency: string;
  spent_on: string;
}
export interface RevenueTarget extends Base {
  month: string;
  amount: number;
  currency: string;
}

/** Amounts by currency code. They are never added up across currencies. */
export type Money = Record<string, number>;

/** null: the caller may not see this area at all. */
export interface BusinessMetrics {
  from: string;
  to: string;
  crm: {
    new_leads: number; open_leads: number; won: number; lost: number;
    pipeline: Money; booked: Money; by_stage: Record<string, number>; by_source: Record<string, number>;
  } | null;
  finance: {
    invoiced: Money; collected: Money; outstanding: Money; overdue: Money; expenses: Money | null;
    collected_by_month: { month: string; currency: string; amount: number }[];
    targets: { month: string; currency: string; amount: number }[];
  } | null;
  tasks: { open: number; overdue: number; blocked: number; in_review: number; completed: number } | null;
  projects: { active: number; overdue: number; by_stage: Record<string, number> } | null;
  people: { active: number; on_leave_today: number } | null;
}

export interface AttentionItem {
  kind: 'task_assigned' | 'task_overdue' | 'follow_up' | 'leave' | 'approval' | 'invoice_overdue';
  id: string;
  title: string;
  when: string | null;
  path: string;
}
export interface SearchHit {
  kind: 'lead' | 'client' | 'project' | 'task' | 'employee' | 'invoice';
  id: string;
  title: string;
  subtitle: string;
  path: string;
}

// --- CloudiSpace -----------------------------------------------------------
export const AGENT_STATUSES = ['draft', 'configured', 'testing', 'active', 'paused', 'failed', 'disabled'] as const;
export interface CloudiModel extends Base {
  provider: 'anthropic' | 'openai';
  model: string;
  input_usd_per_mtok: number;
  output_usd_per_mtok: number;
  is_default: boolean;
}
export interface CloudiAgent extends Base {
  key: string;
  name: string;
  description: string;
  status: (typeof AGENT_STATUSES)[number];
  current_version_id: string | null;
  updated_at: string;
}
export interface CloudiAgentVersion extends Base {
  agent_id: string;
  version: number;
  instructions: string;
  tools: string[];
  model_id: string | null;
  autonomy_level: number;
  max_cost_usd: number;
  max_steps: number;
  timeout_seconds: number;
  max_retries: number;
  note: string | null;
}
export interface CloudiTool {
  name: string;
  description: string;
  risk: 'read' | 'draft' | 'low' | 'medium';
}
export interface CloudiRun {
  id: string;
  conversation_id: string | null;
  parent_run_id: string | null;
  workflow: string | null;
  agent_id: string | null;
  label: string;
  requested_by: string | null;
  input: string;
  output: string | null;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  error: string | null;
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  rating: 'good' | 'bad' | null;
  rating_note: string | null;
  created_at: string;
  finished_at: string | null;
}
export interface CloudiStep {
  id: string;
  run_id: string;
  position: number;
  kind: 'model' | 'tool';
  name: string;
  input: unknown;
  output: unknown;
  ok: boolean;
  error: string | null;
  duration_ms: number;
  cost_usd: number;
}
export interface CloudiApproval {
  id: string;
  run_id: string;
  requested_by: string | null;
  tool: string;
  input: Record<string, unknown>;
  summary: string;
  status: 'pending' | 'running' | 'done' | 'rejected' | 'failed';
  decided_by: string | null;
  decided_at: string | null;
  error: string | null;
  created_at: string;
}
export interface CloudiOutput {
  id: string;
  run_id: string | null;
  kind: 'email_draft' | 'proposal' | 'content_calendar' | 'strategy' | 'report';
  title: string;
  body: string;
  details: Record<string, unknown>;
  created_at: string;
}
export interface CloudiUsage {
  runs: number; failed: number; running: number; cost_usd: number; input_tokens: number; output_tokens: number;
  rated_good: number; rated_bad: number;
  by_agent: { agent: string; runs: number; failed: number; cost_usd: number; avg_seconds: number | null }[];
  by_day: { day: string; cost_usd: number; runs: number }[];
}
export interface CloudiOverview {
  usage: CloudiUsage;
  month_cost_usd: number;
  monthly_budget_usd: number;
  providers: { anthropic: boolean; openai: boolean };
  pending_approvals: number;
}
