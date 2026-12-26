-- HR: attendance, leave allowance, payroll and private employee documents.

insert into public.permissions (key, description, category) values
  ('documents.view', 'View every employee''s private documents', 'people'),
  ('documents.manage', 'Add and delete employee documents', 'people')
on conflict (key) do nothing;
-- Managers do not get these: a document is private to the person and HR.
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.key like 'documents.%'
where r.is_system_role and r.name in ('SUPER_ADMIN', 'ADMIN')
on conflict do nothing;

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null,
  check_in_at timestamptz not null default now(),
  check_out_at timestamptz,
  note text,
  -- True when HR entered or corrected it by hand.
  corrected boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (check_out_at is null or check_out_at > check_in_at),
  foreign key (organization_id, employee_id) references public.employees (organization_id, id) on delete cascade
);
create unique index attendance_one_open on public.attendance (employee_id) where check_out_at is null;
create index attendance_employee_idx on public.attendance (employee_id, check_in_at desc);

create table public.leave_allowances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  leave_type text not null check (leave_type in ('annual', 'sick', 'unpaid', 'other')),
  days_per_year numeric(5, 1) not null check (days_per_year between 0 and 366),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, leave_type)
);

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'draft' check (status in ('draft', 'approved', 'paid')),
  paid_on date,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, month, currency)
);

create table public.payslips (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  payroll_run_id uuid not null,
  employee_id uuid not null,
  base numeric(14, 2) not null check (base >= 0),
  additions numeric(14, 2) not null default 0 check (additions >= 0),
  -- Entered by the person running payroll: tax rules differ per country and
  -- are not calculated here.
  deductions numeric(14, 2) not null default 0 check (deductions >= 0),
  net numeric(14, 2) generated always as (base + additions - deductions) stored check (base + additions - deductions >= 0),
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (payroll_run_id, employee_id),
  foreign key (organization_id, payroll_run_id) references public.payroll_runs (organization_id, id) on delete cascade,
  foreign key (organization_id, employee_id) references public.employees (organization_id, id)
);

create table public.employee_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null,
  kind text not null default 'other' check (kind in ('contract', 'identity', 'tax', 'certificate', 'other')),
  name text not null check (char_length(name) between 1 and 200),
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, employee_id) references public.employees (organization_id, id) on delete cascade
);

do $$
declare
  t text;
begin
  foreach t in array array['attendance', 'leave_allowances', 'payroll_runs', 'payslips', 'employee_documents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create index if not exists %I on public.%I (organization_id)', t || '_org_idx', t);
    execute format('create policy tenant on public.%I as restrictive for all to authenticated
      using (organization_id = (select public.current_user_organization_id()))
      with check (organization_id = (select public.current_user_organization_id()))', t);
    if t <> 'employee_documents' then
      execute format('create trigger a_stamp before insert or update on public.%I for each row execute function public.stamp_record()', t);
    end if;
    -- Pay amounts stay out of the audit log, which more people may read.
    if t <> 'payslips' then
      execute format('create trigger z_audit after insert or update or delete on public.%I for each row execute function public.audit_record()', t);
    end if;
  end loop;
end $$;
revoke update on public.employee_documents from authenticated;
create trigger a_stamp before insert on public.employee_documents for each row execute function public.stamp_record();

-- Whoever can see the employee can see when they were at work.
create policy read on public.attendance for select to authenticated using (exists (select 1 from public.employees e where e.id = employee_id));
create policy own on public.attendance for insert to authenticated with check (exists (select 1 from public.employees e where e.id = employee_id and e.user_id = auth.uid()));
create policy own_out on public.attendance for update to authenticated using (exists (select 1 from public.employees e where e.id = employee_id and e.user_id = auth.uid()));
create policy hr on public.attendance for all to authenticated
  using ((select public.current_user_has_permission('employees.manage'))) with check ((select public.current_user_has_permission('employees.manage')));

create policy read on public.leave_allowances for select to authenticated using (true);
create policy write on public.leave_allowances for all to authenticated
  using ((select public.current_user_has_permission('employees.manage'))) with check ((select public.current_user_has_permission('employees.manage')));

create policy read on public.payroll_runs for select to authenticated using (
  (select public.current_user_has_permission('compensation.view')) or status <> 'draft');
create policy write on public.payroll_runs for all to authenticated
  using ((select public.current_user_has_permission('compensation.manage'))) with check ((select public.current_user_has_permission('compensation.manage')));
-- People see their own payslip once payroll was approved, nobody else's.
create policy read on public.payslips for select to authenticated using (
  (select public.current_user_has_permission('compensation.view'))
  or (exists (select 1 from public.employees e where e.id = employee_id and e.user_id = auth.uid())
    and exists (select 1 from public.payroll_runs r where r.id = payroll_run_id and r.status <> 'draft')));
create policy write on public.payslips for all to authenticated
  using ((select public.current_user_has_permission('compensation.manage'))) with check ((select public.current_user_has_permission('compensation.manage')));

create policy read on public.employee_documents for select to authenticated using (
  (select public.current_user_has_permission('documents.view'))
  or exists (select 1 from public.employees e where e.id = employee_id and e.user_id = auth.uid()));
create policy add on public.employee_documents for insert to authenticated with check ((select public.current_user_has_permission('documents.manage')));
create policy remove on public.employee_documents for delete to authenticated using ((select public.current_user_has_permission('documents.manage')));

create or replace function public.attendance_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if current_user_has_permission('employees.manage')
    and not exists (select 1 from employees where id = new.employee_id and user_id = auth.uid()) then
    new.corrected := true;
    return new;
  end if;
  -- People clock themselves in and out; the clock is the server's.
  if tg_op = 'INSERT' then
    new.check_in_at := now();
    new.check_out_at := null;
    new.corrected := false;
  else
    if old.check_out_at is not null then perform reject('You already clocked out. Ask HR to correct it.'); end if;
    new.employee_id := old.employee_id;
    new.check_in_at := old.check_in_at;
    new.corrected := old.corrected;
    new.check_out_at := greatest(now(), old.check_in_at + interval '1 second');
  end if;
  return new;
end $$;
create trigger b_rules before insert or update on public.attendance for each row execute function public.attendance_rules();

create or replace function public.leave_overlap() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from leave_requests r where r.employee_id = new.employee_id and r.status in ('pending', 'approved')
    and daterange(r.starts_on, r.ends_on, '[]') && daterange(new.starts_on, new.ends_on, '[]')) then
    perform reject('There is already a leave request for some of these days.');
  end if;
  return new;
end $$;
create trigger b_overlap before insert on public.leave_requests for each row execute function public.leave_overlap();

create or replace function public.payroll_rules() returns trigger language plpgsql security definer set search_path = public as $$
declare
  total numeric;
begin
  if tg_op = 'INSERT' then
    new.status := 'draft';
    new.paid_on := null;
    return new;
  end if;
  if (new.month, new.currency) is distinct from (old.month, old.currency) then perform reject('Create a new payroll for another month.'); end if;
  if new.status is distinct from old.status then
    if not ((old.status = 'draft' and new.status = 'approved') or (old.status = 'approved' and new.status in ('draft', 'paid'))) then
      perform reject('A payroll goes from draft to approved to paid.');
    end if;
    if new.status = 'approved' and not exists (select 1 from payslips where payroll_run_id = new.id) then
      perform reject('This payroll has no payslips.');
    end if;
    if new.status = 'paid' then
      new.paid_on := coalesce(new.paid_on, current_date);
      select sum(base + additions) into total from payslips where payroll_run_id = new.id;
      if total > 0 then
        insert into expenses (organization_id, description, category, amount, currency, spent_on, created_by)
        values (new.organization_id, 'Payroll ' || to_char(new.month, 'YYYY-MM'), 'payroll', total, new.currency, new.paid_on, auth.uid());
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger b_rules before insert or update on public.payroll_runs for each row execute function public.payroll_rules();

-- A new payroll starts with a payslip for everyone who worked that month
-- and has a salary in its currency.
create or replace function public.payroll_fill() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into payslips (organization_id, payroll_run_id, employee_id, base, created_by)
  select new.organization_id, new.id, e.id, round(c.annual_amount / 12, 2), auth.uid()
  from employees e
  join lateral (
    select annual_amount, currency from employee_compensation c
    where c.employee_id = e.id and c.effective_from <= (new.month + interval '1 month - 1 day')::date
    order by effective_from desc limit 1
  ) c on c.currency = new.currency
  where e.organization_id = new.organization_id
    and (e.joined_on is null or e.joined_on < (new.month + interval '1 month')::date)
    and (e.status <> 'left' or e.left_on >= new.month);
  return null;
end $$;
create trigger c_fill after insert on public.payroll_runs for each row execute function public.payroll_fill();

create or replace function public.payslips_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from payroll_runs where id = coalesce(new.payroll_run_id, old.payroll_run_id) and status <> 'draft') then
    perform reject('This payroll is approved. Set it back to draft to change payslips.');
  end if;
  return coalesce(new, old);
end $$;
create trigger b_rules before insert or update or delete on public.payslips for each row execute function public.payslips_rules();

create or replace function public.payroll_no_delete() returns trigger language plpgsql as $$
begin
  if old.status <> 'draft' and exists (select 1 from public.organizations where id = old.organization_id) then
    perform public.reject('Only a draft payroll can be deleted.');
  end if;
  return old;
end $$;
create trigger b_delete before delete on public.payroll_runs for each row execute function public.payroll_no_delete();

create or replace function public.audit_log_permission(entity text) returns text language sql immutable as $$
  select case
    when entity in ('invoices', 'payments', 'expenses', 'revenue_targets') then 'finance.view'
    when entity in ('crm_leads', 'clients') then 'crm.view_all'
    when entity in ('projects', 'project_members') then 'projects.view_all'
    when entity = 'tasks' then 'tasks.view_all'
    when entity in ('employees', 'departments', 'leave_requests', 'attendance', 'leave_allowances') then 'employees.view_all'
    when entity in ('employee_compensation', 'payroll_runs') then 'compensation.view'
    when entity = 'employee_documents' then 'documents.view'
    else 'audit.view'
  end;
$$;
