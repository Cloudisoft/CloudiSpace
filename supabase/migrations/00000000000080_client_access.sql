-- Access to single client accounts. An administrator gives one person access
-- to one client, on top of what their role already shows them:
--   view  the client, its leads, projects and tasks
--   edit  also change them, as far as the person's role lets them
--   full  also see the client's invoices and payments

insert into public.permissions (key, description, category) values
  ('crm.share', 'Give people access to single clients', 'crm')
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r, public.permissions p
where r.is_system_role and r.name = 'SUPER_ADMIN' and p.key = 'crm.share'
on conflict do nothing;

create table public.client_access (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  client_id uuid not null,
  user_id uuid not null,
  level text not null check (level in ('view', 'edit', 'full')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, user_id),
  foreign key (organization_id, client_id) references public.clients (organization_id, id) on delete cascade,
  foreign key (organization_id, user_id) references public.users (organization_id, id) on delete cascade
);
create index client_access_user_idx on public.client_access (user_id);
create index client_access_org_idx on public.client_access (organization_id);

-- ---------------------------------------------------------------------
-- Questions the policies ask
-- ---------------------------------------------------------------------
create or replace function public.current_user_client_access(client uuid, needed text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from client_access a
    where a.client_id = client and a.user_id = auth.uid() and a.organization_id = current_user_organization_id()
      and case needed when 'view' then true when 'edit' then a.level in ('edit', 'full') when 'full' then a.level = 'full' else false end
  ) and (current_user_has_permission('crm.view') or current_user_has_permission('crm.view_team') or current_user_has_permission('crm.view_all'));
$$;

create or replace function public.current_user_project_access(project uuid, needed text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from projects p where p.id = project and p.client_id is not null and current_user_client_access(p.client_id, needed))
    and (current_user_has_permission('projects.view') or current_user_has_permission('projects.view_team') or current_user_has_permission('projects.view_all'));
$$;

-- Seeing a project is no longer enough to add work to it: someone may only
-- have been given a look at it.
create or replace function public.current_user_works_on(project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from projects p where p.id = project and p.organization_id = current_user_organization_id()
      and current_user_sees('projects', p.manager_id, p.created_by))
    or current_user_in_project(project) or current_user_has_task_in(project) or current_user_project_access(project, 'edit');
$$;

revoke execute on function public.current_user_client_access(uuid, text), public.current_user_project_access(uuid, text), public.current_user_works_on(uuid) from public, anon;
grant execute on function public.current_user_client_access(uuid, text), public.current_user_project_access(uuid, text), public.current_user_works_on(uuid) to authenticated;

-- What the signed-in person may do with a record, readable like a column, so
-- the app only offers what will work. The names differ because Postgres can't
-- tell overloads apart on a row that was just inserted.
create or replace function public.may_edit_client(public.clients) returns boolean language sql stable set search_path = public as $$
  select coalesce(current_user_has_permission('crm.edit') and (current_user_sees('crm', $1.owner_id, $1.created_by) or current_user_client_access($1.id, 'edit')), false);
$$;
create or replace function public.may_edit_lead(public.crm_leads) returns boolean language sql stable set search_path = public as $$
  select coalesce(current_user_has_permission('crm.edit') and (current_user_sees('crm', $1.owner_id, $1.created_by) or current_user_client_access($1.client_id, 'edit')), false);
$$;
create or replace function public.may_edit_project(public.projects) returns boolean language sql stable set search_path = public as $$
  select coalesce(current_user_has_permission('projects.manage') and (current_user_sees('projects', $1.manager_id, $1.created_by) or current_user_project_access($1.id, 'edit')), false);
$$;
create or replace function public.may_add_tasks(public.projects) returns boolean language sql stable set search_path = public as $$
  select coalesce(current_user_has_permission('tasks.create') and current_user_works_on($1.id), false);
$$;
create or replace function public.may_edit_task(public.tasks) returns boolean language sql stable set search_path = public as $$
  select coalesce(current_user_sees('tasks', $1.assignee_id, $1.created_by, $1.reviewer_id)
    or ($1.project_id is not null and current_user_project_access($1.project_id, 'edit')), false);
$$;
create or replace function public.may_comment(public.tasks) returns boolean language sql stable set search_path = public as $$
  select coalesce(may_edit_task($1) or ($1.project_id is not null and current_user_in_project($1.project_id)), false);
$$;
revoke execute on function public.may_edit_client(public.clients), public.may_edit_lead(public.crm_leads), public.may_edit_project(public.projects), public.may_add_tasks(public.projects),
  public.may_edit_task(public.tasks), public.may_comment(public.tasks) from public, anon;
grant execute on function public.may_edit_client(public.clients), public.may_edit_lead(public.crm_leads), public.may_edit_project(public.projects), public.may_add_tasks(public.projects),
  public.may_edit_task(public.tasks), public.may_comment(public.tasks) to authenticated;

-- ---------------------------------------------------------------------
-- Who may give access
-- ---------------------------------------------------------------------
alter table public.client_access enable row level security;
revoke all on public.client_access from anon, authenticated;
grant select, insert, update, delete on public.client_access to authenticated;
grant all on public.client_access to service_role;
create policy tenant on public.client_access as restrictive for all to authenticated
  using (organization_id = (select public.current_user_organization_id()))
  with check (organization_id = (select public.current_user_organization_id()));
create policy read on public.client_access for select to authenticated using (
  user_id = auth.uid() or (select public.current_user_has_permission('crm.share')));
create policy write on public.client_access for all to authenticated
  using ((select public.current_user_has_permission('crm.share')))
  with check ((select public.current_user_has_permission('crm.share')));

create or replace function public.client_access_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.client_id := old.client_id;
    new.user_id := old.user_id;
  end if;
  -- Nobody can give what they don't have.
  if not may('crm.view_all') or (new.level <> 'view' and not may('crm.edit')) or (new.level = 'full' and not may('finance.view')) then
    perform reject('You can''t give someone more access than you have.');
  end if;
  if not exists (
    select 1 from user_roles ur join role_permissions rp on rp.role_id = ur.role_id join permissions p on p.id = rp.permission_id
    where ur.user_id = new.user_id and p.key in ('crm.view', 'crm.view_team', 'crm.view_all')) then
    perform reject('This person''s role can''t open clients. Change their role first.');
  end if;
  return new;
end $$;
create trigger a_stamp before insert or update on public.client_access for each row execute function public.stamp_record();
create trigger b_rules before insert or update on public.client_access for each row execute function public.client_access_rules();
create trigger z_audit after insert or update or delete on public.client_access for each row execute function public.audit_record();

-- ---------------------------------------------------------------------
-- What the access opens. Policies add up, so these come on top of the
-- existing ones.
-- ---------------------------------------------------------------------
create policy shared_read on public.clients for select to authenticated using (public.current_user_client_access(id, 'view'));
create policy shared_edit on public.clients for update to authenticated
  using ((select public.current_user_has_permission('crm.edit')) and public.current_user_client_access(id, 'edit'));

create policy shared_read on public.crm_leads for select to authenticated using (client_id is not null and public.current_user_client_access(client_id, 'view'));
create policy shared_edit on public.crm_leads for update to authenticated
  using ((select public.current_user_has_permission('crm.edit')) and client_id is not null and public.current_user_client_access(client_id, 'edit'));

create policy shared_read on public.projects for select to authenticated using (client_id is not null and public.current_user_project_access(id, 'view'));
create policy shared_edit on public.projects for update to authenticated
  using ((select public.current_user_has_permission('projects.manage')) and client_id is not null and public.current_user_client_access(client_id, 'edit'));
create policy shared_write on public.project_members for all to authenticated
  using ((select public.current_user_has_permission('projects.manage')) and public.current_user_project_access(project_id, 'edit'))
  with check ((select public.current_user_has_permission('projects.manage')) and public.current_user_project_access(project_id, 'edit'));

create policy shared_read on public.tasks for select to authenticated using (project_id is not null and public.current_user_project_access(project_id, 'view'));
create policy shared_edit on public.tasks for update to authenticated
  using (project_id is not null and public.current_user_project_access(project_id, 'edit'));

create policy shared_read on public.invoices for select to authenticated using (public.current_user_client_access(client_id, 'full'));
create policy shared_read on public.payments for select to authenticated using (
  exists (select 1 from public.invoices i where i.id = invoice_id and public.current_user_client_access(i.client_id, 'full')));

-- These used to accept anyone who could see the record.
drop policy add on public.crm_activities;
create policy add on public.crm_activities for insert to authenticated with check (
  kind in ('note', 'call', 'email', 'meeting') and exists (select 1 from public.crm_leads l where l.id = lead_id and public.may_edit_lead(l)));
drop policy add on public.tasks;
create policy add on public.tasks for insert to authenticated with check (
  (select public.current_user_has_permission('tasks.create')) and (project_id is null or public.current_user_works_on(project_id)));
drop policy edit on public.tasks;
create policy edit on public.tasks for update to authenticated
  using (public.current_user_sees('tasks', assignee_id, created_by, reviewer_id))
  with check (project_id is null or public.current_user_works_on(project_id));
drop policy add on public.task_comments;
create policy add on public.task_comments for insert to authenticated with check (
  exists (select 1 from public.tasks t where t.id = task_id and public.may_comment(t)));
drop policy write on public.task_dependencies;
create policy write on public.task_dependencies for all to authenticated
  using ((select public.current_user_has_permission('tasks.assign')) and exists (select 1 from public.tasks t where t.id = task_id and public.may_comment(t)))
  with check ((select public.current_user_has_permission('tasks.assign'))
    and exists (select 1 from public.tasks t where t.id = task_id and public.may_comment(t)) and exists (select 1 from public.tasks t where t.id = depends_on_id));

-- Someone who may edit the client can also start the project of its lead.
create or replace function public.projects_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.crm_lead_id is not null then
    if not exists (select 1 from crm_leads where id = new.crm_lead_id and organization_id = new.organization_id
      and stage in ('won', 'initial_payment_received')
      and (auth.uid() is null or current_user_sees('crm', owner_id, created_by) or current_user_client_access(client_id, 'edit'))) then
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

create or replace function public.audit_log_permission(entity text) returns text language sql immutable as $$
  select case
    when entity in ('invoices', 'payments', 'expenses', 'revenue_targets') then 'finance.view'
    when entity in ('crm_leads', 'clients', 'client_access') then 'crm.view_all'
    when entity in ('projects', 'project_members') then 'projects.view_all'
    when entity = 'tasks' then 'tasks.view_all'
    when entity in ('employees', 'departments', 'leave_requests', 'attendance', 'leave_allowances') then 'employees.view_all'
    when entity in ('employee_compensation', 'payroll_runs') then 'compensation.view'
    when entity = 'employee_documents' then 'documents.view'
    else 'audit.view'
  end;
$$;
