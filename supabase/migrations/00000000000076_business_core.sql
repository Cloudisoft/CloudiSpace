-- CloudiSpace business core: people, CRM, projects, tasks and finance.
--
-- Unlike the dialer tables, the API reads and writes these as the signed-in
-- user (lib/userDb.ts), so the policies and triggers below ARE the
-- authorization, not a second copy of it. Record scope per module:
--   <module>.view_all   every record in the organization
--   <module>.view_team  also records of the people the user manages
--   <module>.view       the user's own records

insert into public.permissions (key, description, category) values
  ('employees.view_all', 'View every employee', 'people'),
  ('employees.view_team', 'View employees they manage', 'people'),
  ('employees.manage', 'Add and edit employees and departments', 'people'),
  ('compensation.view', 'View salaries', 'people'),
  ('compensation.manage', 'Edit salaries', 'people'),
  ('leave.approve', 'Approve leave of people they manage', 'people'),
  ('crm.view', 'View own leads', 'crm'),
  ('crm.view_team', 'View leads of people they manage', 'crm'),
  ('crm.view_all', 'View every lead and client', 'crm'),
  ('crm.create', 'Create leads', 'crm'),
  ('crm.edit', 'Edit leads they can see', 'crm'),
  ('crm.assign', 'Assign leads to people', 'crm'),
  ('crm.delete', 'Delete leads', 'crm'),
  ('projects.view', 'View projects they work on', 'projects'),
  ('projects.view_team', 'View projects of people they manage', 'projects'),
  ('projects.view_all', 'View every project', 'projects'),
  ('projects.manage', 'Create and edit projects they can see', 'projects'),
  ('tasks.view', 'View own tasks', 'tasks'),
  ('tasks.view_team', 'View tasks of people they manage', 'tasks'),
  ('tasks.view_all', 'View every task', 'tasks'),
  ('tasks.create', 'Create tasks', 'tasks'),
  ('tasks.assign', 'Assign tasks to people and change what was agreed', 'tasks'),
  ('finance.view', 'View invoices, payments, expenses and targets', 'finance'),
  ('finance.manage', 'Create invoices, payments, expenses and targets', 'finance')
on conflict (key) do nothing;

-- SUPER_ADMIN: everything. ADMIN: everything except salaries.
-- MANAGER: their own team only, no salaries or company finance.
-- AGENT (employee): their own work.
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on p.category in ('people', 'crm', 'projects', 'tasks', 'finance')
where r.is_system_role and (
  r.name = 'SUPER_ADMIN'
  or (r.name = 'ADMIN' and p.key not like 'compensation.%')
  or (r.name = 'MANAGER' and p.key in (
    'employees.view_team', 'leave.approve',
    'crm.view', 'crm.view_team', 'crm.create', 'crm.edit', 'crm.assign',
    'projects.view', 'projects.view_team', 'projects.manage',
    'tasks.view', 'tasks.view_team', 'tasks.create', 'tasks.assign'))
  or (r.name = 'AGENT' and p.key in (
    'crm.view', 'crm.create', 'crm.edit', 'projects.view', 'tasks.view', 'tasks.create'))
)
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Tables. Composite (organization_id, x_id) foreign keys make it impossible
-- to point at another organization's record.
-- ---------------------------------------------------------------------
alter table public.users add constraint users_org_id_key unique (organization_id, id);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  manager_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name),
  foreign key (organization_id, manager_id) references public.users (organization_id, id) on delete set null (manager_id)
);

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid,
  full_name text not null check (char_length(full_name) between 1 and 200),
  work_email citext not null,
  phone text,
  job_title text not null default '',
  department_id uuid,
  manager_id uuid,
  employment_type text not null default 'full_time' check (employment_type in ('full_time', 'part_time', 'contractor', 'intern')),
  status text not null default 'active' check (status in ('active', 'on_leave', 'left')),
  joined_on date,
  left_on date,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, work_email),
  unique (user_id),
  check (manager_id is null or manager_id <> id),
  foreign key (organization_id, user_id) references public.users (organization_id, id) on delete set null (user_id),
  foreign key (organization_id, department_id) references public.departments (organization_id, id) on delete set null (department_id),
  foreign key (organization_id, manager_id) references public.employees (organization_id, id) on delete set null (manager_id)
);

-- Kept apart from employees so that seeing a person never includes their pay.
create table public.employee_compensation (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null,
  annual_amount numeric(14, 2) not null check (annual_amount >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  effective_from date not null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, effective_from),
  foreign key (organization_id, employee_id) references public.employees (organization_id, id) on delete cascade
);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null,
  leave_type text not null check (leave_type in ('annual', 'sick', 'unpaid', 'other')),
  starts_on date not null,
  ends_on date not null,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on),
  foreign key (organization_id, employee_id) references public.employees (organization_id, id) on delete cascade
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  contact_name text,
  email citext,
  phone text,
  owner_id uuid,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, owner_id) references public.users (organization_id, id) on delete set null (owner_id)
);

create table public.crm_leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  contact_name text not null check (char_length(contact_name) between 1 and 200),
  company text,
  email citext,
  phone text,
  source text not null default 'other' check (source in ('website', 'referral', 'social', 'ads', 'cold_call', 'email', 'event', 'partner', 'other')),
  service text,
  value numeric(14, 2) check (value >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  stage text not null default 'new_lead' check (stage in (
    'new_lead', 'lead_assigned', 'contact_attempted', 'qualified', 'meeting_scheduled', 'meeting_completed',
    'proposal_submitted', 'negotiation', 'won', 'initial_payment_received', 'project_created',
    'lost', 'disqualified', 'on_hold', 'follow_up_later', 'no_response', 'cancelled')),
  stage_changed_at timestamptz not null default now(),
  lost_reason text,
  owner_id uuid,
  client_id uuid,
  expected_close_on date,
  next_follow_up_at timestamptz,
  last_activity_at timestamptz not null default now(),
  won_at timestamptz,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  check (email is not null or phone is not null),
  foreign key (organization_id, owner_id) references public.users (organization_id, id) on delete set null (owner_id),
  foreign key (organization_id, client_id) references public.clients (organization_id, id) on delete set null (client_id)
);
create index crm_leads_org_stage_idx on public.crm_leads (organization_id, stage);
create index crm_leads_owner_idx on public.crm_leads (owner_id);

create table public.crm_activities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  lead_id uuid not null,
  kind text not null check (kind in ('note', 'call', 'email', 'meeting', 'created', 'assigned', 'stage')),
  body text not null check (char_length(body) between 1 and 5000),
  occurred_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, lead_id) references public.crm_leads (organization_id, id) on delete cascade
);
create index crm_activities_lead_idx on public.crm_activities (lead_id, occurred_at desc);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  description text,
  client_id uuid,
  crm_lead_id uuid,
  manager_id uuid,
  stage text not null default 'approved' check (stage in (
    'approved', 'awaiting_initial_payment', 'initial_payment_received', 'kickoff_scheduled', 'work_commenced', 'in_progress',
    'internal_review', 'client_review', 'revision_requested', 'work_completed', 'final_payment_pending', 'full_payment_received', 'closed',
    'paused', 'scope_change', 'delayed', 'disputed', 'refund_requested', 'cancelled')),
  stage_changed_at timestamptz not null default now(),
  starts_on date,
  due_on date,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, client_id) references public.clients (organization_id, id) on delete set null (client_id),
  foreign key (organization_id, crm_lead_id) references public.crm_leads (organization_id, id) on delete set null (crm_lead_id),
  foreign key (organization_id, manager_id) references public.users (organization_id, id) on delete set null (manager_id)
);

create table public.project_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  project_id uuid not null,
  user_id uuid not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (project_id, user_id),
  foreign key (organization_id, project_id) references public.projects (organization_id, id) on delete cascade,
  foreign key (organization_id, user_id) references public.users (organization_id, id) on delete cascade
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 300),
  description text,
  project_id uuid,
  parent_id uuid,
  assignee_id uuid,
  reviewer_id uuid,
  status text not null default 'backlog' check (status in (
    'backlog', 'assigned', 'in_progress', 'blocked', 'internal_review', 'client_review', 'revision', 'completed')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  due_on date,
  estimate_hours numeric(8, 2) check (estimate_hours >= 0),
  actual_hours numeric(8, 2) not null default 0 check (actual_hours >= 0),
  blocked_reason text,
  -- [{ "text": string, "done": boolean }]
  checklist jsonb not null default '[]' check (jsonb_typeof(checklist) = 'array'),
  -- Links or notes that show the work was done.
  evidence text,
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, project_id) references public.projects (organization_id, id) on delete cascade,
  foreign key (organization_id, parent_id) references public.tasks (organization_id, id) on delete cascade,
  foreign key (organization_id, assignee_id) references public.users (organization_id, id) on delete set null (assignee_id),
  foreign key (organization_id, reviewer_id) references public.users (organization_id, id) on delete set null (reviewer_id)
);
create index tasks_org_status_idx on public.tasks (organization_id, status);
create index tasks_assignee_idx on public.tasks (assignee_id);

create table public.task_dependencies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  task_id uuid not null,
  depends_on_id uuid not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (task_id, depends_on_id),
  check (task_id <> depends_on_id),
  foreign key (organization_id, task_id) references public.tasks (organization_id, id) on delete cascade,
  foreign key (organization_id, depends_on_id) references public.tasks (organization_id, id) on delete cascade
);

create table public.task_comments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  task_id uuid not null,
  body text not null check (char_length(body) between 1 and 5000),
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, task_id) references public.tasks (organization_id, id) on delete cascade
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  number text not null check (char_length(number) between 1 and 60),
  client_id uuid not null,
  project_id uuid,
  crm_lead_id uuid,
  kind text not null default 'other' check (kind in ('initial', 'milestone', 'final', 'recurring', 'other')),
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'draft' check (status in ('draft', 'issued', 'void')),
  issued_on date,
  due_on date,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, number),
  check (status <> 'issued' or issued_on is not null),
  foreign key (organization_id, client_id) references public.clients (organization_id, id),
  foreign key (organization_id, project_id) references public.projects (organization_id, id) on delete set null (project_id),
  foreign key (organization_id, crm_lead_id) references public.crm_leads (organization_id, id) on delete set null (crm_lead_id)
);

-- Append-only: money received is corrected with a refund, never edited.
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  invoice_id uuid not null,
  kind text not null default 'payment' check (kind in ('payment', 'refund')),
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null,
  received_on date not null check (received_on <= current_date + 1),
  method text,
  reference text,
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, invoice_id) references public.invoices (organization_id, id)
);
create index payments_org_date_idx on public.payments (organization_id, received_on);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  description text not null check (char_length(description) between 1 and 300),
  category text not null default 'other' check (category in ('payroll', 'software', 'marketing', 'contractors', 'office', 'tax', 'travel', 'other')),
  vendor text,
  project_id uuid,
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  spent_on date not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, project_id) references public.projects (organization_id, id) on delete set null (project_id)
);

create table public.revenue_targets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, month, currency)
);

-- ---------------------------------------------------------------------
-- Who can see what
-- ---------------------------------------------------------------------
-- True when the signed-in user manages this person: they are anywhere above
-- them in the reporting line, or manage their department.
create or replace function public.current_user_manages(target_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with recursive chain as (
    select e.id, e.manager_id, e.department_id, e.organization_id, 1 as depth
    from employees e
    where e.user_id = target_user and e.organization_id = current_user_organization_id()
    union all
    select m.id, m.manager_id, null::uuid, m.organization_id, c.depth + 1
    from chain c join employees m on m.id = c.manager_id
    where c.depth < 20
  )
  select exists (
    select 1 from chain c join employees e on e.id = c.id where c.depth > 1 and e.user_id = auth.uid()
  ) or exists (
    select 1 from chain c join departments d on d.id = c.department_id where d.manager_id = auth.uid()
  );
$$;

create or replace function public.current_user_sees(module text, variadic people uuid[])
returns boolean language sql stable security definer set search_path = public as $$
  select current_user_has_permission(module || '.view_all')
    or (current_user_has_permission(module || '.view') and auth.uid() = any (people))
    or (current_user_has_permission(module || '.view_team')
        and exists (select 1 from unnest(people) p where p is not null and current_user_manages(p)));
$$;

create or replace function public.current_user_in_project(project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select current_user_has_permission('projects.view') and (
    exists (select 1 from project_members m where m.project_id = project and m.user_id = auth.uid())
    or exists (select 1 from projects p where p.id = project and p.manager_id = auth.uid()));
$$;

-- Whoever has a task in a project can see the project, not its other tasks.
create or replace function public.current_user_has_task_in(project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select current_user_has_permission('projects.view')
    and exists (select 1 from tasks t where t.project_id = project and auth.uid() in (t.assignee_id, t.reviewer_id));
$$;

-- Users granted access by policies need to run these; nobody else does.
revoke execute on function public.current_user_manages(uuid), public.current_user_sees(text, uuid[]), public.current_user_in_project(uuid), public.current_user_has_task_in(uuid) from public, anon;
grant execute on function public.current_user_manages(uuid), public.current_user_sees(text, uuid[]), public.current_user_in_project(uuid),
  public.current_user_has_task_in(uuid), public.current_user_organization_id(), public.current_user_has_permission(text) to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['departments', 'employees', 'employee_compensation', 'leave_requests', 'clients', 'crm_leads', 'crm_activities',
    'projects', 'project_members', 'tasks', 'task_dependencies', 'task_comments', 'invoices', 'payments', 'expenses', 'revenue_targets'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create index if not exists %I on public.%I (organization_id)', t || '_org_idx', t);
    -- Applies to every command on top of the policies below.
    execute format('create policy tenant on public.%I as restrictive for all to authenticated
      using (organization_id = (select public.current_user_organization_id()))
      with check (organization_id = (select public.current_user_organization_id()))', t);
  end loop;
end $$;
revoke update, delete on public.payments, public.crm_activities from authenticated;

create policy read on public.departments for select to authenticated using (true);
create policy write on public.departments for all to authenticated
  using ((select public.current_user_has_permission('employees.manage')))
  with check ((select public.current_user_has_permission('employees.manage')));

create policy read on public.employees for select to authenticated using (
  user_id = auth.uid()
  or (select public.current_user_has_permission('employees.view_all'))
  or ((select public.current_user_has_permission('employees.view_team')) and public.current_user_manages(user_id)));
create policy write on public.employees for all to authenticated
  using ((select public.current_user_has_permission('employees.manage')))
  with check ((select public.current_user_has_permission('employees.manage')));

create policy read on public.employee_compensation for select to authenticated using (
  (select public.current_user_has_permission('compensation.view'))
  or exists (select 1 from public.employees e where e.id = employee_id and e.user_id = auth.uid()));
create policy write on public.employee_compensation for all to authenticated
  using ((select public.current_user_has_permission('compensation.manage')))
  with check ((select public.current_user_has_permission('compensation.manage')));

-- Whoever can see the employee can see their leave dates.
create policy read on public.leave_requests for select to authenticated using (
  exists (select 1 from public.employees e where e.id = employee_id));
create policy request on public.leave_requests for insert to authenticated with check (
  status = 'pending' and exists (select 1 from public.employees e where e.id = employee_id and e.user_id = auth.uid()));
create policy decide on public.leave_requests for update to authenticated using (
  exists (select 1 from public.employees e where e.id = employee_id));

create policy read on public.clients for select to authenticated using (
  public.current_user_sees('crm', owner_id, created_by)
  or (select public.current_user_has_permission('finance.view'))
  or (select public.current_user_has_permission('projects.view_all')));
create policy add on public.clients for insert to authenticated with check ((select public.current_user_has_permission('crm.create')));
create policy edit on public.clients for update to authenticated
  using ((select public.current_user_has_permission('crm.edit')) and public.current_user_sees('crm', owner_id, created_by));

create policy read on public.crm_leads for select to authenticated using (public.current_user_sees('crm', owner_id, created_by));
create policy add on public.crm_leads for insert to authenticated with check ((select public.current_user_has_permission('crm.create')));
create policy edit on public.crm_leads for update to authenticated
  using ((select public.current_user_has_permission('crm.edit')) and public.current_user_sees('crm', owner_id, created_by));
create policy remove on public.crm_leads for delete to authenticated
  using ((select public.current_user_has_permission('crm.delete')) and public.current_user_sees('crm', owner_id, created_by));

create policy read on public.crm_activities for select to authenticated using (
  exists (select 1 from public.crm_leads l where l.id = lead_id));
create policy add on public.crm_activities for insert to authenticated with check (
  (select public.current_user_has_permission('crm.edit')) and kind in ('note', 'call', 'email', 'meeting')
  and exists (select 1 from public.crm_leads l where l.id = lead_id));

create policy read on public.projects for select to authenticated using (
  public.current_user_sees('projects', manager_id, created_by) or public.current_user_in_project(id) or public.current_user_has_task_in(id));
create policy add on public.projects for insert to authenticated with check ((select public.current_user_has_permission('projects.manage')));
create policy edit on public.projects for update to authenticated
  using ((select public.current_user_has_permission('projects.manage')) and public.current_user_sees('projects', manager_id, created_by));

create policy read on public.project_members for select to authenticated using (
  exists (select 1 from public.projects p where p.id = project_id));
create policy write on public.project_members for all to authenticated
  using ((select public.current_user_has_permission('projects.manage')) and exists (
    select 1 from public.projects p where p.id = project_id and public.current_user_sees('projects', p.manager_id, p.created_by)))
  with check ((select public.current_user_has_permission('projects.manage')) and exists (
    select 1 from public.projects p where p.id = project_id and public.current_user_sees('projects', p.manager_id, p.created_by)));

create policy read on public.tasks for select to authenticated using (
  public.current_user_sees('tasks', assignee_id, created_by, reviewer_id)
  or (project_id is not null and public.current_user_in_project(project_id)));
create policy add on public.tasks for insert to authenticated with check (
  (select public.current_user_has_permission('tasks.create'))
  and (project_id is null or exists (select 1 from public.projects p where p.id = project_id)));
create policy edit on public.tasks for update to authenticated
  using (public.current_user_sees('tasks', assignee_id, created_by, reviewer_id))
  with check (project_id is null or exists (select 1 from public.projects p where p.id = project_id));
create policy remove on public.tasks for delete to authenticated using (
  (select public.current_user_has_permission('tasks.assign')) and public.current_user_sees('tasks', assignee_id, created_by, reviewer_id));

create policy read on public.task_dependencies for select to authenticated using (exists (select 1 from public.tasks t where t.id = task_id));
create policy write on public.task_dependencies for all to authenticated
  using ((select public.current_user_has_permission('tasks.assign')) and exists (select 1 from public.tasks t where t.id = task_id))
  with check ((select public.current_user_has_permission('tasks.assign'))
    and exists (select 1 from public.tasks t where t.id = task_id) and exists (select 1 from public.tasks t where t.id = depends_on_id));

create policy read on public.task_comments for select to authenticated using (exists (select 1 from public.tasks t where t.id = task_id));
create policy add on public.task_comments for insert to authenticated with check (exists (select 1 from public.tasks t where t.id = task_id));

do $$
declare
  t text;
begin
  foreach t in array array['invoices', 'payments', 'expenses', 'revenue_targets'] loop
    execute format('create policy read on public.%I for select to authenticated using ((select public.current_user_has_permission(''finance.view'')))', t);
    execute format('create policy write on public.%I for all to authenticated using ((select public.current_user_has_permission(''finance.manage'')))
      with check ((select public.current_user_has_permission(''finance.manage'')))', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Rules every write follows
-- ---------------------------------------------------------------------
-- Fills in, and then freezes, who and which organization a record belongs to.
create or replace function public.stamp_record() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.organization_id := current_user_organization_id();
      new.created_by := auth.uid();
    end if;
  else
    new.organization_id := old.organization_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end $$;

create or replace function public.reject(message text) returns void language plpgsql as $$
begin
  raise exception using message = message, errcode = 'P0001';
end $$;

-- True for the service role and migrations, which have no signed-in user.
create or replace function public.may(perm text) returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is null or current_user_has_permission(perm);
$$;

create or replace function public.employees_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.manager_id is not null and exists (
    with recursive up as (
      select id, manager_id, 1 as depth from employees where id = new.manager_id
      union all
      select e.id, e.manager_id, up.depth + 1 from up join employees e on e.id = up.manager_id where up.depth < 50
    ) select 1 from up where id = new.id
  ) then
    perform reject('This would make the person their own manager.');
  end if;
  -- A person and their login belong together when the email is the same.
  if new.user_id is null and tg_op = 'INSERT' then
    select u.id into new.user_id from users u
    where u.organization_id = new.organization_id and lower(u.email::text) = lower(new.work_email::text)
      and not exists (select 1 from employees e where e.user_id = u.id);
  end if;
  return new;
end $$;

create or replace function public.link_employee_on_signup() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update employees set user_id = new.id
  where organization_id = new.organization_id and user_id is null and lower(work_email::text) = lower(new.email::text);
  return null;
end $$;
create trigger link_employee after insert on public.users for each row execute function public.link_employee_on_signup();

create or replace function public.leave_rules() returns trigger language plpgsql security definer set search_path = public as $$
declare
  owner uuid;
begin
  if auth.uid() is null then return new; end if;
  if (new.employee_id, new.leave_type, new.starts_on, new.ends_on) is distinct from (old.employee_id, old.leave_type, old.starts_on, old.ends_on) then
    perform reject('A leave request can''t be changed. Cancel it and make a new one.');
  end if;
  if new.status is distinct from old.status then
    select user_id into owner from employees where id = old.employee_id;
    if old.status <> 'pending' and not (old.status = 'approved' and new.status = 'cancelled') then
      perform reject('This leave request has already been decided.');
    end if;
    if new.status = 'cancelled' then
      if owner is distinct from auth.uid() then perform reject('Only the person who asked can cancel their leave.'); end if;
    elsif owner = auth.uid() then
      perform reject('You can''t decide your own leave.');
    elsif not (current_user_has_permission('leave.approve')
      and (current_user_manages(owner) or current_user_has_permission('employees.manage'))) then
      perform reject('Only this person''s manager can decide their leave.');
    end if;
    new.decided_by := auth.uid();
    new.decided_at := now();
  end if;
  return new;
end $$;

create or replace function public.crm_leads_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.stage not in ('new_lead', 'lead_assigned') then perform reject('A lead starts as a new lead.'); end if;
    if new.owner_id is not null and new.owner_id is distinct from auth.uid() and not may('crm.assign') then
      perform reject('You can only create leads for yourself.');
    end if;
    new.stage := case when new.owner_id is null then 'new_lead' else 'lead_assigned' end;
    new.client_id := null;
    new.won_at := null;
    return new;
  end if;

  if new.owner_id is distinct from old.owner_id then
    if not may('crm.assign') then perform reject('You are not allowed to reassign leads.'); end if;
    if new.owner_id is not null and new.stage = 'new_lead' then new.stage := 'lead_assigned'; end if;
  end if;

  if new.stage is distinct from old.stage then
    new.stage_changed_at := now();
    new.last_activity_at := now();
    if new.stage = 'lead_assigned' and new.owner_id is null then perform reject('Assign the lead to someone first.'); end if;
    if new.stage in ('lost', 'disqualified') and coalesce(trim(new.lost_reason), '') = '' then
      perform reject('Say why the lead was lost or disqualified.');
    end if;
    if old.stage in ('won', 'initial_payment_received', 'project_created') and new.stage not in ('initial_payment_received', 'project_created', 'cancelled') then
      perform reject('A won lead can only be cancelled.');
    end if;
    if new.stage = 'won' then
      if coalesce(new.value, 0) <= 0 then perform reject('Enter the agreed value before marking the lead as won.'); end if;
      new.won_at := now();
      if new.client_id is null then
        insert into clients (organization_id, name, contact_name, email, phone, owner_id, created_by)
        values (new.organization_id, coalesce(nullif(trim(new.company), ''), new.contact_name), new.contact_name, new.email, new.phone, new.owner_id, auth.uid())
        returning id into new.client_id;
      end if;
    end if;
    -- These two stages report facts, so the fact has to exist.
    if new.stage = 'initial_payment_received' and not exists (
      select 1 from payments p join invoices i on i.id = p.invoice_id where i.crm_lead_id = new.id and p.kind = 'payment') then
      perform reject('Record the client''s payment in Finance first. The lead then moves here by itself.');
    end if;
    if new.stage = 'project_created' and not exists (select 1 from projects where crm_lead_id = new.id) then
      perform reject('Create the project from this lead first. The lead then moves here by itself.');
    end if;
  elsif new.won_at is distinct from old.won_at then
    new.won_at := old.won_at;
  end if;

  if old.won_at is not null and (new.value, new.currency) is distinct from (old.value, old.currency) and not may('finance.manage') then
    perform reject('The value of a won lead can only be changed by Finance.');
  end if;
  return new;
end $$;

create or replace function public.crm_leads_timeline() returns trigger language plpgsql security definer set search_path = public as $$
declare
  who text;
begin
  if tg_op = 'INSERT' then
    insert into crm_activities (organization_id, lead_id, kind, body, created_by) values (new.organization_id, new.id, 'created', 'Lead created', new.created_by);
  end if;
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    select full_name into who from users where id = new.owner_id;
    insert into crm_activities (organization_id, lead_id, kind, body, created_by) values (new.organization_id, new.id, 'assigned', 'Assigned to ' || who, auth.uid());
  end if;
  if tg_op = 'UPDATE' and new.stage is distinct from old.stage then
    insert into crm_activities (organization_id, lead_id, kind, body, created_by)
    values (new.organization_id, new.id, 'stage',
      'Moved from ' || replace(old.stage, '_', ' ') || ' to ' || replace(new.stage, '_', ' ')
        || case when new.stage in ('lost', 'disqualified') then ': ' || new.lost_reason else '' end, auth.uid());
  end if;
  return null;
end $$;

create or replace function public.crm_activity_touch() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update crm_leads set last_activity_at = greatest(last_activity_at, new.occurred_at) where id = new.lead_id and new.kind in ('note', 'call', 'email', 'meeting');
  return null;
end $$;

create or replace function public.projects_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.crm_lead_id is not null then
    if not exists (select 1 from crm_leads where id = new.crm_lead_id and organization_id = new.organization_id
      and stage in ('won', 'initial_payment_received') and (auth.uid() is null or current_user_sees('crm', owner_id, created_by))) then
      perform reject('Only a won lead without a project can become a project.');
    end if;
    select client_id into new.client_id from crm_leads where id = new.crm_lead_id;
  end if;
  if tg_op = 'UPDATE' then
    if new.stage is distinct from old.stage then new.stage_changed_at := now(); end if;
    new.crm_lead_id := old.crm_lead_id;
  end if;
  return new;
end $$;

create or replace function public.projects_advance_lead() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update crm_leads set stage = 'project_created' where id = new.crm_lead_id;
  return null;
end $$;

create or replace function public.tasks_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.assignee_id is not null and new.assignee_id is distinct from auth.uid() and not may('tasks.assign') then
      perform reject('You can only create tasks for yourself.');
    end if;
    if new.assignee_id is not null and new.status = 'backlog' then new.status := 'assigned'; end if;
    if new.status not in ('backlog', 'assigned', 'in_progress') then perform reject('A new task can''t start in that status.'); end if;
    new.completed_at := null;
  else
    -- The person doing a task reports progress; changing what was agreed
    -- takes the person who set it up or someone who may assign work.
    if (new.title, new.description, new.project_id, new.parent_id, new.reviewer_id, new.due_on, new.estimate_hours, new.priority)
        is distinct from (old.title, old.description, old.project_id, old.parent_id, old.reviewer_id, old.due_on, old.estimate_hours, old.priority)
      and old.created_by is distinct from auth.uid() and not may('tasks.assign') then
      perform reject('Only the person who created this task or a manager can change that.');
    end if;
    if new.assignee_id is distinct from old.assignee_id then
      if not may('tasks.assign') then perform reject('You are not allowed to reassign tasks.'); end if;
      if new.assignee_id is not null and new.status = 'backlog' then new.status := 'assigned'; end if;
    end if;
  end if;

  if new.status <> 'backlog' and new.assignee_id is null then perform reject('Assign the task to someone first.'); end if;
  if new.status = 'blocked' and coalesce(trim(new.blocked_reason), '') = '' then perform reject('Say what is blocking the task.'); end if;
  if new.status <> 'blocked' then new.blocked_reason := null; end if;

  if tg_op = 'UPDATE' and new.status = 'completed' and old.status <> 'completed' then
    if exists (select 1 from jsonb_array_elements(new.checklist) item where coalesce(item ->> 'done', 'false') <> 'true') then
      perform reject('Finish the checklist before completing the task.');
    end if;
    if exists (select 1 from task_dependencies d join tasks t on t.id = d.depends_on_id where d.task_id = new.id and t.status <> 'completed') then
      perform reject('This task depends on another one that is not completed yet.');
    end if;
    if exists (select 1 from tasks where parent_id = new.id and status <> 'completed') then
      perform reject('Complete the subtasks first.');
    end if;
    if new.reviewer_id is not null and new.reviewer_id is distinct from auth.uid() and auth.uid() is not null then
      perform reject('Only the reviewer can complete this task. Move it to internal review instead.');
    end if;
    new.completed_at := now();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  elsif tg_op = 'UPDATE' then
    new.completed_at := old.completed_at;
  end if;
  return new;
end $$;

create or replace function public.task_dependencies_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (
    with recursive down as (
      select depends_on_id as id from task_dependencies where task_id = new.depends_on_id
      union
      select d.depends_on_id from down join task_dependencies d on d.task_id = down.id
    ) select 1 from down where id = new.task_id
  ) then
    perform reject('These tasks would wait for each other.');
  end if;
  return new;
end $$;

create or replace function public.invoices_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'void' then perform reject('A new invoice can''t be void.'); end if;
  else
    if old.status = 'void' then perform reject('A void invoice can''t be changed.'); end if;
    if old.status = 'issued' then
      if new.status = 'draft' then perform reject('An issued invoice can''t go back to draft. Void it instead.'); end if;
      if (new.number, new.client_id, new.amount, new.currency, new.issued_on) is distinct from (old.number, old.client_id, old.amount, old.currency, old.issued_on) then
        perform reject('An issued invoice can''t be changed. Void it and issue a new one.');
      end if;
      if new.status = 'void' and (select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) from payments where invoice_id = old.id) <> 0 then
        perform reject('This invoice has payments. Refund them before voiding it.');
      end if;
    end if;
  end if;
  if new.status = 'issued' and new.issued_on is null then new.issued_on := current_date; end if;
  return new;
end $$;

create or replace function public.payments_rules() returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv invoices;
  paid numeric;
begin
  -- Locked so that two payments at the same moment can't overpay it.
  select * into inv from invoices where id = new.invoice_id and organization_id = new.organization_id for update;
  if inv.id is null then perform reject('That invoice does not exist.'); end if;
  if inv.status <> 'issued' then perform reject('Issue the invoice before recording a payment.'); end if;
  new.currency := inv.currency;
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) into paid from payments where invoice_id = inv.id;
  if new.kind = 'payment' and paid + new.amount > inv.amount then
    perform reject(format('This is more than the %s %s still owed.', inv.amount - paid, inv.currency));
  end if;
  if new.kind = 'refund' and new.amount > paid then perform reject('A refund can''t be more than was paid.'); end if;
  return new;
end $$;

create or replace function public.payments_advance_lead() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'payment' then
    update crm_leads l set stage = 'initial_payment_received' from invoices i where i.id = new.invoice_id and l.id = i.crm_lead_id and l.stage = 'won';
  end if;
  return null;
end $$;

-- What changed, by whom. Pay amounts are never copied into the log, because
-- more people may read the log than may see salaries.
create or replace function public.audit_record() returns trigger language plpgsql security definer set search_path = public as $$
declare
  before jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  after jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  skip text[] := array['updated_at', 'organization_id', 'created_at', 'last_activity_at'];
  row_data jsonb := coalesce(after, before);
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(key, value) into before from jsonb_each(before) where value is distinct from after -> key and key <> all (skip);
    select jsonb_object_agg(key, value) into after from jsonb_each(after) where key in (select jsonb_object_keys(before));
    if before is null then return null; end if;
  end if;
  if tg_table_name = 'employee_compensation' then
    before := null;
    after := jsonb_build_object('employee_id', row_data -> 'employee_id', 'effective_from', row_data -> 'effective_from');
  end if;
  insert into audit_logs (organization_id, user_id, action, entity_type, entity_id, old_value, new_value)
  select (row_data ->> 'organization_id')::uuid, auth.uid(), tg_table_name || '.' || lower(tg_op), tg_table_name, (row_data ->> 'id')::uuid, before, after
  -- Nothing to log against while the organization itself is being deleted.
  where exists (select 1 from organizations where id = (row_data ->> 'organization_id')::uuid);
  return null;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array['departments', 'employees', 'employee_compensation', 'leave_requests', 'clients', 'crm_leads',
    'projects', 'tasks', 'invoices', 'expenses', 'revenue_targets'] loop
    execute format('create trigger a_stamp before insert or update on public.%I for each row execute function public.stamp_record()', t);
  end loop;
  foreach t in array array['crm_activities', 'project_members', 'task_dependencies', 'task_comments', 'payments'] loop
    execute format('create trigger a_stamp before insert on public.%I for each row execute function public.stamp_record()', t);
  end loop;
  foreach t in array array['departments', 'employees', 'employee_compensation', 'leave_requests', 'clients', 'crm_leads', 'projects', 'project_members',
    'tasks', 'invoices', 'payments', 'expenses', 'revenue_targets'] loop
    execute format('create trigger z_audit after insert or update or delete on public.%I for each row execute function public.audit_record()', t);
  end loop;
end $$;

create trigger b_rules before insert or update on public.employees for each row execute function public.employees_rules();
create trigger b_rules before update on public.leave_requests for each row execute function public.leave_rules();
create trigger b_rules before insert or update on public.crm_leads for each row execute function public.crm_leads_rules();
create trigger c_timeline after insert or update on public.crm_leads for each row execute function public.crm_leads_timeline();
create trigger c_touch after insert on public.crm_activities for each row execute function public.crm_activity_touch();
create trigger b_rules before insert or update on public.projects for each row execute function public.projects_rules();
create trigger c_advance after insert on public.projects for each row when (new.crm_lead_id is not null) execute function public.projects_advance_lead();
create trigger b_rules before insert or update on public.tasks for each row execute function public.tasks_rules();
create trigger b_rules before insert on public.task_dependencies for each row execute function public.task_dependencies_rules();
create trigger b_rules before insert or update on public.invoices for each row execute function public.invoices_rules();
create trigger b_rules before insert on public.payments for each row execute function public.payments_rules();
create trigger c_advance after insert on public.payments for each row execute function public.payments_advance_lead();

-- ---------------------------------------------------------------------
-- Command center numbers. Runs as the caller, so every figure covers exactly
-- the records that person may see. A figure they may not see at all is null,
-- never 0. Money is always listed per currency and never added across them.
-- ---------------------------------------------------------------------
create or replace function public.business_metrics(
  date_from date, date_to date,
  filter_department uuid default null, filter_user uuid default null, filter_client uuid default null, filter_project uuid default null)
returns jsonb language sql stable security invoker set search_path = public as $$
  with
  people as (
    select user_id from employees where user_id is not null and (filter_department is null or department_id = filter_department)
  ),
  leads as (
    select * from crm_leads l
    where (filter_user is null or l.owner_id = filter_user)
      and (filter_department is null or l.owner_id in (select user_id from people))
      and (filter_client is null or l.client_id = filter_client)
      and (filter_project is null or l.id = (select crm_lead_id from projects where id = filter_project))
  ),
  inv as (
    select i.* from invoices i
    where i.status = 'issued'
      and (filter_client is null or i.client_id = filter_client)
      and (filter_project is null or i.project_id = filter_project)
      and ((filter_user is null and filter_department is null) or i.crm_lead_id in (select id from leads))
  ),
  paid as (
    select p.*, case p.kind when 'payment' then p.amount else -p.amount end as net from payments p where p.invoice_id in (select id from inv)
  ),
  owed as (
    select i.currency, i.due_on, i.amount - coalesce((select sum(net) from paid where invoice_id = i.id), 0) as amount from inv i
  ),
  work as (
    select * from tasks t
    where (filter_user is null or t.assignee_id = filter_user)
      and (filter_department is null or t.assignee_id in (select user_id from people))
      and (filter_project is null or t.project_id = filter_project)
      and (filter_client is null or t.project_id in (select id from projects where client_id = filter_client))
  ),
  proj as (
    select * from projects p
    where (filter_project is null or p.id = filter_project) and (filter_client is null or p.client_id = filter_client)
      and (filter_user is null or p.manager_id = filter_user)
      and (filter_department is null or p.manager_id in (select user_id from people))
  ),
  open_stages(stage) as (values ('new_lead'), ('lead_assigned'), ('contact_attempted'), ('qualified'), ('meeting_scheduled'), ('meeting_completed'), ('proposal_submitted'), ('negotiation')),
  can as (
    select current_user_has_permission('crm.view') or current_user_has_permission('crm.view_all') as crm,
      current_user_has_permission('finance.view') as finance,
      current_user_has_permission('tasks.view') or current_user_has_permission('tasks.view_all') as tasks,
      current_user_has_permission('projects.view') or current_user_has_permission('projects.view_all') as projects,
      current_user_has_permission('employees.view_all') or current_user_has_permission('employees.view_team') as people
  )
  select jsonb_build_object(
    'from', date_from, 'to', date_to,
    'crm', case when can.crm then jsonb_build_object(
      'new_leads', (select count(*) from leads where created_at::date between date_from and date_to),
      'open_leads', (select count(*) from leads where stage in (select stage from open_stages)),
      'won', (select count(*) from leads where won_at::date between date_from and date_to and stage <> 'cancelled'),
      'lost', (select count(*) from leads where stage in ('lost', 'disqualified') and stage_changed_at::date between date_from and date_to),
      'pipeline', (select coalesce(jsonb_object_agg(currency, total), '{}') from (select currency, sum(value) total from leads where stage in (select stage from open_stages) and value > 0 group by currency) x),
      'booked', (select coalesce(jsonb_object_agg(currency, total), '{}') from (select currency, sum(value) total from leads where won_at::date between date_from and date_to and stage <> 'cancelled' group by currency) x),
      'by_stage', (select coalesce(jsonb_object_agg(stage, n), '{}') from (select stage, count(*) n from leads group by stage) x),
      'by_source', (select coalesce(jsonb_object_agg(source, n), '{}') from (select source, count(*) n from leads where created_at::date between date_from and date_to group by source) x)
    ) end,
    'finance', case when can.finance then jsonb_build_object(
      'invoiced', (select coalesce(jsonb_object_agg(currency, total), '{}') from (select currency, sum(amount) total from inv where issued_on between date_from and date_to group by currency) x),
      'collected', (select coalesce(jsonb_object_agg(currency, total), '{}') from (select currency, sum(net) total from paid where received_on between date_from and date_to group by currency) x),
      'outstanding', (select coalesce(jsonb_object_agg(currency, total), '{}') from (select currency, sum(amount) total from owed where amount > 0 group by currency) x),
      'overdue', (select coalesce(jsonb_object_agg(currency, total), '{}') from (select currency, sum(amount) total from owed where amount > 0 and due_on < current_date group by currency) x),
      'expenses', case when filter_user is null and filter_department is null and filter_client is null then
        (select coalesce(jsonb_object_agg(currency, total), '{}') from (select currency, sum(amount) total from expenses where spent_on between date_from and date_to and (filter_project is null or project_id = filter_project) group by currency) x) end,
      'collected_by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', month, 'currency', currency, 'amount', total) order by month), '[]') from (
        select to_char(received_on, 'YYYY-MM') as month, currency, sum(net) total from paid
        where received_on >= date_trunc('month', date_to) - interval '11 months' and received_on <= date_to group by 1, 2) x),
      'targets', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(month, 'YYYY-MM'), 'currency', currency, 'amount', amount) order by month), '[]')
        from revenue_targets where month between date_trunc('month', date_from) and date_to)
    ) end,
    'tasks', case when can.tasks then jsonb_build_object(
      'open', (select count(*) from work where status <> 'completed'),
      'overdue', (select count(*) from work where status <> 'completed' and due_on < current_date),
      'blocked', (select count(*) from work where status = 'blocked'),
      'in_review', (select count(*) from work where status in ('internal_review', 'client_review')),
      'completed', (select count(*) from work where completed_at::date between date_from and date_to)
    ) end,
    'projects', case when can.projects then jsonb_build_object(
      'active', (select count(*) from proj where stage not in ('closed', 'cancelled', 'full_payment_received')),
      'overdue', (select count(*) from proj where stage not in ('closed', 'cancelled', 'full_payment_received', 'work_completed', 'final_payment_pending') and due_on < current_date),
      'by_stage', (select coalesce(jsonb_object_agg(stage, n), '{}') from (select stage, count(*) n from proj group by stage) x)
    ) end,
    'people', case when can.people then jsonb_build_object(
      'active', (select count(*) from employees where status <> 'left' and (filter_department is null or department_id = filter_department) and (filter_user is null or user_id = filter_user)),
      'on_leave_today', (select count(distinct r.employee_id) from leave_requests r join employees e on e.id = r.employee_id
        where r.status = 'approved' and current_date between r.starts_on and r.ends_on and (filter_department is null or e.department_id = filter_department) and (filter_user is null or e.user_id = filter_user))
    ) end
  ) from can;
$$;
revoke execute on function public.business_metrics(date, date, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.business_metrics(date, date, uuid, uuid, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Tightening of existing objects
-- ---------------------------------------------------------------------
-- A deactivated account loses access at once, even with a token that is
-- still valid.
create or replace function public.current_user_organization_id()
returns uuid language sql security definer stable set search_path = public as $$
  select organization_id from public.users where id = auth.uid() and status = 'active';
$$;

-- Nobody can hand out a permission they do not hold themselves, e.g. an
-- administrator without salary access can't create one with it.
create or replace function public.no_escalation() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and exists (
    select 1 from role_permissions rp join permissions p on p.id = rp.permission_id
    where (rp.role_id = new.role_id) and not current_user_has_permission(p.key)
  ) then
    perform reject('You can''t give someone a permission you don''t have.');
  end if;
  return new;
end $$;
create trigger no_escalation before insert or update on public.user_roles for each row execute function public.no_escalation();
create trigger no_escalation after insert or update on public.role_permissions for each row execute function public.no_escalation();

-- The log is written by the server only.
drop policy if exists audit_logs_insert on public.audit_logs;

-- Reading the log must not reveal records of modules the reader can't see
-- in full.
create or replace function public.audit_log_permission(entity text) returns text language sql immutable as $$
  select case
    when entity in ('invoices', 'payments', 'expenses', 'revenue_targets') then 'finance.view'
    when entity in ('crm_leads', 'clients') then 'crm.view_all'
    when entity in ('projects', 'project_members') then 'projects.view_all'
    when entity = 'tasks' then 'tasks.view_all'
    when entity in ('employees', 'departments', 'leave_requests') then 'employees.view_all'
    when entity = 'employee_compensation' then 'compensation.view'
    else 'audit.view'
  end;
$$;
create policy audit_logs_module on public.audit_logs as restrictive for select to authenticated
  using (public.current_user_has_permission(public.audit_log_permission(entity_type)));
