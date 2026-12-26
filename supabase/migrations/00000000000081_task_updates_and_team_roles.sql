-- Task updates (files, a history, handing work over with a reason) and two
-- roles that see their own area only: HR and Marketing.

-- ---------------------------------------------------------------------
-- Rights and roles
-- ---------------------------------------------------------------------
insert into public.permissions (key, description, category) values
  ('tasks.transfer', 'Hand over own tasks to someone else, with a reason', 'tasks'),
  ('tasks.override', 'Complete tasks that wait for another reviewer', 'tasks')
on conflict (key) do nothing;

insert into public.roles (organization_id, name, is_system_role)
select null, r.name, true from (values ('HR'), ('MARKETING')) r (name)
where not exists (select 1 from public.roles x where x.is_system_role and x.name = r.name);

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on
  (p.key = 'tasks.transfer' and r.name in ('SUPER_ADMIN', 'ADMIN', 'MANAGER', 'AGENT'))
  or (p.key = 'tasks.override' and r.name = 'SUPER_ADMIN')
  -- No salaries: those stay with the global admin.
  or (r.name = 'HR' and p.key in ('employees.view_all', 'employees.manage', 'documents.view', 'documents.manage', 'leave.approve'))
  or (r.name = 'MARKETING' and p.key in (
    'campaigns.view', 'campaigns.create', 'campaigns.edit', 'campaigns.start', 'campaigns.pause',
    'leads.view', 'leads.create', 'leads.edit', 'leads.import', 'messaging.manage', 'analytics.view'))
where r.is_system_role
on conflict do nothing;

create or replace function public.person_may(person uuid, needed text[]) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from user_roles ur join role_permissions rp on rp.role_id = ur.role_id join permissions p on p.id = rp.permission_id
    where ur.user_id = person and p.key = any (needed));
$$;
revoke execute on function public.person_may(uuid, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Who may see the list of colleagues: people whose work is shared with
-- others. The rest see themselves and their own manager.
-- ---------------------------------------------------------------------
create or replace function public.current_user_sees_colleagues() returns boolean language sql stable security definer set search_path = public as $$
  select person_may(auth.uid(), array['users.manage', 'employees.view_all', 'employees.view_team', 'crm.view', 'crm.view_team', 'crm.view_all',
    'projects.view', 'projects.view_team', 'projects.view_all', 'tasks.view', 'tasks.view_team', 'tasks.view_all', 'finance.view']);
$$;
revoke execute on function public.current_user_sees_colleagues() from public, anon;
grant execute on function public.current_user_sees_colleagues() to authenticated;

drop policy users_select on public.users;
create policy users_select on public.users for select using (
  organization_id = public.current_user_organization_id() and (id = auth.uid() or (select public.current_user_sees_colleagues())));
drop policy user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles for select using (
  organization_id = public.current_user_organization_id() and (user_id = auth.uid() or (select public.current_user_sees_colleagues())));

/* Names for "assigned to" and the like. takes_tasks: whether the person's
   role can open tasks at all. */
create or replace function public.colleagues() returns table (id uuid, full_name text, takes_tasks boolean)
language sql stable security definer set search_path = public as $$
  select u.id, coalesce(nullif(u.full_name, ''), u.email), person_may(u.id, array['tasks.view', 'tasks.view_team', 'tasks.view_all'])
  from users u
  where u.organization_id = current_user_organization_id() and u.status = 'active'
    and (current_user_sees_colleagues() or u.id = auth.uid()
      or u.id = (select e.manager_id from employees e where e.user_id = auth.uid() and e.organization_id = u.organization_id limit 1))
  order by 2;
$$;
revoke execute on function public.colleagues() from public, anon;
grant execute on function public.colleagues() to authenticated;

-- An export holds the data it was made from, so it takes the same right.
create or replace function public.export_permission(export_type text) returns text language sql immutable as $$
  select case when export_type like 'leads%' then 'leads.view' when export_type like 'sms%' or export_type like 'email%' then 'messaging.manage' else 'cdr.export' end;
$$;
drop policy exports_select on public.exports;
create policy exports_select on public.exports for select using (
  organization_id = public.current_user_organization_id() and public.current_user_has_permission(public.export_permission(type)));

-- ---------------------------------------------------------------------
-- Files on a task, and its history
-- ---------------------------------------------------------------------
create table public.task_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  task_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, task_id) references public.tasks (organization_id, id) on delete cascade
);
create index task_files_task_idx on public.task_files (task_id);

-- Written by the database when a task changes; nobody edits it.
create table public.task_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  task_id uuid not null,
  kind text not null check (kind in ('status', 'assigned')),
  from_status text,
  to_status text,
  from_user uuid,
  to_user uuid,
  reason text,
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id, task_id) references public.tasks (organization_id, id) on delete cascade
);
create index task_events_task_idx on public.task_events (task_id);
create index task_events_to_user_idx on public.task_events (to_user, created_at);

do $$
declare
  t text;
begin
  foreach t in array array['task_files', 'task_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create index %I on public.%I (organization_id)', t || '_org_idx', t);
    execute format('create policy tenant on public.%I as restrictive for all to authenticated
      using (organization_id = (select public.current_user_organization_id()))
      with check (organization_id = (select public.current_user_organization_id()))', t);
    execute format('create policy read on public.%I for select to authenticated using (exists (select 1 from public.tasks t where t.id = task_id))', t);
  end loop;
end $$;
grant insert, delete on public.task_files to authenticated;
create policy add on public.task_files for insert to authenticated with check (
  exists (select 1 from public.tasks t where t.id = task_id and public.may_comment(t)));
-- One's own file, or any file for someone who assigns work.
create policy remove on public.task_files for delete to authenticated using (
  exists (select 1 from public.tasks t where t.id = task_id and (
    (task_files.created_by = auth.uid() and public.may_comment(t))
    or ((select public.current_user_has_permission('tasks.assign')) and public.may_edit_task(t)))));
create trigger a_stamp before insert on public.task_files for each row execute function public.stamp_record();
create trigger z_audit after insert or delete on public.task_files for each row execute function public.audit_record();

create or replace function public.audit_log_permission(entity text) returns text language sql immutable as $$
  select case
    when entity in ('invoices', 'payments', 'expenses', 'revenue_targets') then 'finance.view'
    when entity in ('crm_leads', 'clients', 'client_access') then 'crm.view_all'
    when entity in ('projects', 'project_members') then 'projects.view_all'
    when entity in ('tasks', 'task_files') then 'tasks.view_all'
    when entity in ('employees', 'departments', 'leave_requests', 'attendance', 'leave_allowances') then 'employees.view_all'
    when entity in ('employee_compensation', 'payroll_runs') then 'compensation.view'
    when entity = 'employee_documents' then 'documents.view'
    else 'audit.view'
  end;
$$;

-- Whoever takes a task back looks after it until someone else gets it.
-- Without this it would be out of a manager's sight the moment they do.
alter table public.tasks add column returned_by uuid;
create or replace function public.may_edit_task(public.tasks) returns boolean language sql stable set search_path = public as $$
  select coalesce(current_user_sees('tasks', $1.assignee_id, $1.created_by, $1.reviewer_id, $1.returned_by)
    or ($1.project_id is not null and current_user_project_access($1.project_id, 'edit')), false);
$$;
alter policy read on public.tasks using (
  public.current_user_sees('tasks', assignee_id, created_by, reviewer_id, returned_by)
  or (project_id is not null and public.current_user_in_project(project_id)));
alter policy edit on public.tasks using (public.current_user_sees('tasks', assignee_id, created_by, reviewer_id, returned_by));
alter policy remove on public.tasks using (
  (select public.current_user_has_permission('tasks.assign')) and public.current_user_sees('tasks', assignee_id, created_by, reviewer_id, returned_by));

create or replace function public.tasks_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.assignee_id is not null and new.assignee_id is distinct from new.created_by then
      insert into task_events (organization_id, task_id, kind, to_user, created_by) values (new.organization_id, new.id, 'assigned', new.assignee_id, new.created_by);
    end if;
  elsif new.assignee_id is distinct from old.assignee_id then
    insert into task_events (organization_id, task_id, kind, from_user, to_user, reason, created_by)
    values (new.organization_id, new.id, 'assigned', old.assignee_id, new.assignee_id, nullif(current_setting('cloudispace.reason', true), ''), auth.uid());
  elsif new.status is distinct from old.status then
    insert into task_events (organization_id, task_id, kind, from_status, to_status, reason, created_by)
    values (new.organization_id, new.id, 'status', old.status, new.status, new.blocked_reason, auth.uid());
  end if;
  return null;
end $$;
create trigger c_history after insert or update on public.tasks for each row execute function public.tasks_history();

create or replace function public.tasks_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.assignee_id is not null and new.assignee_id is distinct from auth.uid() and not may('tasks.assign') then
      perform reject('You can only create tasks for yourself.');
    end if;
    if new.assignee_id is not null and new.status = 'backlog' then new.status := 'assigned'; end if;
    if new.status not in ('backlog', 'assigned', 'in_progress') then perform reject('A new task can''t start in that status.'); end if;
    new.completed_at := null;
    new.returned_by := null;
  else
    new.returned_by := case when new.assignee_id is not null then null when old.assignee_id is not null then auth.uid() else old.returned_by end;
    -- The person doing a task reports progress; changing what was agreed
    -- takes the person who set it up or someone who may assign work.
    if (new.title, new.description, new.project_id, new.parent_id, new.reviewer_id, new.due_on, new.estimate_hours, new.priority)
        is distinct from (old.title, old.description, old.project_id, old.parent_id, old.reviewer_id, old.due_on, old.estimate_hours, old.priority)
      and old.created_by is distinct from auth.uid() and not may('tasks.assign') then
      perform reject('Only the person who created this task or a manager can change that.');
    end if;
    if new.assignee_id is distinct from old.assignee_id then
      -- Handing over goes through assign_task(), which checks the reason.
      if not may('tasks.assign') and current_setting('cloudispace.handover', true) is distinct from new.id::text then
        perform reject('You are not allowed to reassign tasks.');
      end if;
      if old.status = 'completed' and new.status = 'completed' then perform reject('This task is completed. Reopen it first.'); end if;
      if new.assignee_id is null then new.status := 'backlog';
      elsif new.status = 'backlog' then new.status := 'assigned'; end if;
    end if;
  end if;
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
    and not person_may(new.assignee_id, array['tasks.view', 'tasks.view_team', 'tasks.view_all']) then
    perform reject('This person''s role can''t open tasks. Choose someone else.');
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
    if new.reviewer_id is not null and new.reviewer_id is distinct from auth.uid() and not may('tasks.override') then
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

/* Gives a task to someone else, or with no person takes it back.
   - Who assigns work (tasks.assign) may do both, for every task they can edit.
   - Everyone else may only hand over a task that is theirs, with a reason.
   It runs with the owner's rights because the task can leave the caller's
   sight, so every check is made here. */
create or replace function public.assign_task(task uuid, person uuid, why text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  t tasks;
  note text := nullif(trim(why), '');
begin
  if auth.uid() is null then perform reject('Sign in first.'); end if;
  select * into t from tasks where id = task and organization_id = current_user_organization_id() for update;
  if not found or not may_edit_task(t) then perform reject('This task does not exist, or you can''t change it.'); end if;
  if not current_user_has_permission('tasks.assign') then
    if not current_user_has_permission('tasks.transfer') or t.assignee_id is distinct from auth.uid() then
      perform reject('You can only hand over tasks that are assigned to you.');
    end if;
    if person is null then perform reject('Choose who takes over the task.'); end if;
    if note is null then perform reject('Say why you are handing the task over.'); end if;
  end if;
  if char_length(note) > 1000 then perform reject('Keep the reason under 1000 characters.'); end if;
  if person is not distinct from t.assignee_id then perform reject('The task is already with this person.'); end if;
  if person is not null and not exists (select 1 from users where id = person and organization_id = t.organization_id and status = 'active') then
    perform reject('This person does not work here.');
  end if;
  perform set_config('cloudispace.handover', task::text, true), set_config('cloudispace.reason', coalesce(note, ''), true);
  -- Whoever takes over has not started yet.
  update tasks set assignee_id = person, status = case when status = 'in_progress' then 'assigned' else status end where id = task;
  perform set_config('cloudispace.handover', '', true), set_config('cloudispace.reason', '', true);
end $$;
revoke execute on function public.assign_task(uuid, uuid, text) from public, anon;
grant execute on function public.assign_task(uuid, uuid, text) to authenticated;
