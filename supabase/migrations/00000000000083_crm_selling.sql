-- CRM: leads that come in by themselves (web forms, import), follow-up plans,
-- the odds of winning from the company's own history, and results.

insert into public.permissions (key, description, category) values
  ('crm.configure', 'Set up web forms and follow-up plans', 'crm')
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.key = 'crm.configure'
where r.is_system_role and r.name in ('SUPER_ADMIN', 'ADMIN')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.follow_up_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  -- [{"day": 0, "action": "call", "text": "..."}], day counted from the start.
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 20),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.lead_forms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Part of the public address of the form.
  public_key text not null unique default replace(gen_random_uuid()::text, '-', ''),
  name text not null check (char_length(name) between 1 and 120),
  intro text,
  thanks text,
  source text not null default 'website' check (source in ('website', 'referral', 'social', 'ads', 'cold_call', 'email', 'event', 'partner', 'other')),
  -- New leads go to these people in turn.
  owner_ids uuid[] not null default '{}' check (cardinality(owner_ids) <= 100),
  plan_id uuid,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, plan_id) references public.follow_up_plans (organization_id, id) on delete set null (plan_id)
);

-- Which stages a lead went through: the odds are counted from this.
create table public.crm_stage_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  lead_id uuid not null,
  stage text not null,
  entered_at timestamptz not null default now(),
  foreign key (organization_id, lead_id) references public.crm_leads (organization_id, id) on delete cascade
);
create index crm_stage_history_lead_idx on public.crm_stage_history (lead_id, stage);
insert into public.crm_stage_history (organization_id, lead_id, stage, entered_at)
select organization_id, lead_id, replace(split_part(substr(body, 12), ' to ', 1), ' ', '_'), occurred_at
from public.crm_activities where kind = 'stage' and body like 'Moved from %'
union all select organization_id, id, stage, stage_changed_at from public.crm_leads;

alter table public.crm_leads
  add column first_contact_at timestamptz,
  add column form_id uuid,
  add column consent_at timestamptz,
  add column plan_id uuid,
  add column plan_step integer not null default 0 check (plan_step >= 0),
  -- The last ten digits: the same number with and without its country code.
  add column phone_key text generated always as (
    case when length(regexp_replace(phone, '\D', '', 'g')) >= 7 then right(regexp_replace(phone, '\D', '', 'g'), 10) end) stored,
  add foreign key (organization_id, form_id) references public.lead_forms (organization_id, id) on delete set null (form_id),
  add foreign key (organization_id, plan_id) references public.follow_up_plans (organization_id, id) on delete set null (plan_id);
create index crm_leads_phone_idx on public.crm_leads (organization_id, phone_key) where phone_key is not null;
create index crm_leads_email_idx on public.crm_leads (organization_id, email) where email is not null;
create index crm_leads_follow_up_idx on public.crm_leads (organization_id, next_follow_up_at);

-- Known history only; no triggers, so nothing else on the leads changes.
alter table public.crm_leads disable trigger user;
update public.crm_leads l set first_contact_at = a.first from (
  select lead_id, min(occurred_at) as first from public.crm_activities where kind in ('call', 'email', 'meeting') group by lead_id) a
where a.lead_id = l.id;
alter table public.crm_leads enable trigger user;

do $$
declare
  t text;
begin
  foreach t in array array['follow_up_plans', 'lead_forms', 'crm_stage_history'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create index %I on public.%I (organization_id)', t || '_org_idx', t);
    execute format('create policy tenant on public.%I as restrictive for all to authenticated
      using (organization_id = (select public.current_user_organization_id()))
      with check (organization_id = (select public.current_user_organization_id()))', t);
    if t <> 'crm_stage_history' then
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
      execute format('create policy write on public.%I for all to authenticated
        using ((select public.current_user_has_permission(''crm.configure'')))
        with check ((select public.current_user_has_permission(''crm.configure'')))', t);
      execute format('create trigger a_stamp before insert or update on public.%I for each row execute function public.stamp_record()', t);
      execute format('create trigger z_audit after insert or update or delete on public.%I for each row execute function public.audit_record()', t);
    end if;
  end loop;
end $$;
create policy read on public.follow_up_plans for select to authenticated using (
  (select public.current_user_has_permission('crm.view')) or (select public.current_user_has_permission('crm.view_team')) or (select public.current_user_has_permission('crm.view_all')));

create or replace function public.lead_forms_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from unnest(new.owner_ids) o where not exists (
    select 1 from users u where u.id = o and u.organization_id = new.organization_id and person_may(u.id, array['crm.view', 'crm.view_all']))) then
    perform reject('Choose people of your company who can open the CRM.');
  end if;
  if tg_op = 'UPDATE' then new.public_key := old.public_key; end if;
  return new;
end $$;
create trigger b_rules before insert or update on public.lead_forms for each row execute function public.lead_forms_rules();

create or replace function public.audit_log_permission(entity text) returns text language sql immutable as $$
  select case
    when entity in ('invoices', 'payments', 'expenses', 'revenue_targets') then 'finance.view'
    when entity in ('crm_leads', 'clients', 'client_access', 'lead_forms', 'follow_up_plans') then 'crm.view_all'
    when entity in ('projects', 'project_members') then 'projects.view_all'
    when entity in ('tasks', 'task_files') then 'tasks.view_all'
    when entity in ('employees', 'departments', 'leave_requests', 'attendance', 'leave_allowances') then 'employees.view_all'
    when entity in ('employee_compensation', 'payroll_runs') then 'compensation.view'
    when entity = 'employee_documents' then 'documents.view'
    else 'audit.view'
  end;
$$;

-- ---------------------------------------------------------------------
-- What the database keeps up to date by itself
-- ---------------------------------------------------------------------
-- A lead that an employee adds is theirs; whoever hands out leads may leave it open.
create or replace function public.crm_leads_owner() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is null and auth.uid() is not null and not may('crm.assign') then new.owner_id := auth.uid(); end if;
  return new;
end $$;
create trigger a_owner before insert on public.crm_leads for each row execute function public.crm_leads_owner();
update public.crm_leads l set owner_id = l.created_by, stage = case when stage = 'new_lead' then 'lead_assigned' else stage end
where l.owner_id is null and exists (select 1 from public.users u where u.id = l.created_by and u.organization_id = l.organization_id and u.status = 'active')
  and not public.person_may(l.created_by, array['crm.assign']);

create or replace function public.crm_leads_selling() returns trigger language plpgsql security definer set search_path = public as $$
declare
  first_day integer;
begin
  if auth.uid() is not null and pg_trigger_depth() = 1 then
    -- Facts, not something to fill in.
    if tg_op = 'INSERT' then
      new.first_contact_at := null; new.form_id := null; new.consent_at := null;
    else
      new.first_contact_at := old.first_contact_at; new.form_id := old.form_id; new.consent_at := old.consent_at;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.stage is distinct from old.stage and new.first_contact_at is null
    and new.stage in ('contact_attempted', 'qualified', 'meeting_scheduled', 'meeting_completed', 'proposal_submitted', 'negotiation', 'won') then
    new.first_contact_at := now();
  end if;
  if new.plan_id is not null and (tg_op = 'INSERT' or new.plan_id is distinct from old.plan_id) then
    new.plan_step := 0;
    select (steps -> 0 ->> 'day')::integer into first_day from follow_up_plans where id = new.plan_id and organization_id = new.organization_id;
    new.next_follow_up_at := now() + make_interval(days => coalesce(first_day, 0));
  end if;
  if new.stage in ('won', 'initial_payment_received', 'project_created', 'lost', 'disqualified', 'cancelled')
    and (tg_op = 'INSERT' or new.stage is distinct from old.stage) then
    new.plan_id := null;
    new.next_follow_up_at := null;
  end if;
  return new;
end $$;
create trigger b_selling before insert or update on public.crm_leads for each row execute function public.crm_leads_selling();

create or replace function public.crm_leads_stage_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    insert into crm_stage_history (organization_id, lead_id, stage) values (new.organization_id, new.id, new.stage);
  end if;
  return null;
end $$;
create trigger c_stage_history after insert or update on public.crm_leads for each row execute function public.crm_leads_stage_history();

create or replace function public.crm_activity_touch() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update crm_leads set last_activity_at = greatest(last_activity_at, new.occurred_at),
    first_contact_at = case when new.kind = 'note' then first_contact_at else least(first_contact_at, greatest(new.occurred_at, created_at)) end
  where id = new.lead_id and new.kind in ('note', 'call', 'email', 'meeting');
  return null;
end $$;

/* Writes down one contact and plans the next one. Runs as the caller, so it
   reaches only leads they may change. */
create or replace function public.log_contact(lead uuid, contact_kind text, outcome text, note text default null, next_at timestamptz default null)
returns timestamptz language plpgsql security invoker set search_path = public as $$
declare
  l crm_leads;
  plan jsonb;
  step integer;
  following timestamptz := next_at;
begin
  if outcome not in ('reached', 'no_answer', 'sent') or contact_kind not in ('call', 'email', 'meeting') then perform reject('Choose what happened.'); end if;
  select * into l from crm_leads where id = lead;
  if not found or not may_edit_lead(l) then perform reject('This lead does not exist, or you can''t change it.'); end if;
  insert into crm_activities (organization_id, lead_id, kind, body) values (l.organization_id, lead, contact_kind,
    concat_ws(': ', case outcome when 'reached' then 'Reached' when 'no_answer' then 'No answer' else 'Sent' end, nullif(trim(note), '')));

  step := l.plan_step;
  if l.plan_id is not null and outcome <> 'reached' then
    select steps into plan from follow_up_plans where id = l.plan_id;
    step := least(l.plan_step + 1, coalesce(jsonb_array_length(plan), l.plan_step + 1));
    if following is null and step < jsonb_array_length(plan) then
      following := now() + make_interval(days => greatest(1, (plan -> step ->> 'day')::integer - (plan -> (step - 1) ->> 'day')::integer));
    end if;
  elsif following is null and outcome = 'no_answer' then
    following := now() + interval '1 day';
  elsif following is null and outcome = 'sent' then
    following := now() + interval '3 days';
  end if;
  update crm_leads set
    stage = case when stage in ('new_lead', 'lead_assigned') then 'contact_attempted' else stage end,
    -- A real conversation ends the plan; from here a person decides.
    plan_id = case when outcome = 'reached' then null else plan_id end,
    plan_step = step, next_follow_up_at = following
  where id = lead;
  return following;
end $$;
revoke execute on function public.log_contact(uuid, text, text, text, timestamptz) from public, anon;
grant execute on function public.log_contact(uuid, text, text, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- Duplicates. Also finds leads of others, so two people don't work on the
-- same contact, but then says only who has it.
-- ---------------------------------------------------------------------
create or replace function public.find_duplicate_leads(emails text[], phones text[])
returns table (id uuid, title text, stage text, owner_name text, email text, phone_key text)
language sql stable security definer set search_path = public as $$
  select case when seen then l.id end, case when seen then l.title end, case when seen then l.stage end,
    (select coalesce(nullif(u.full_name, ''), u.email) from users u where u.id = l.owner_id),
    case when lower(l.email::text) = any (select lower(e) from unnest(emails) e) then lower(l.email::text) end,
    case when l.phone_key = any (phones) then l.phone_key end
  from (select x.*, current_user_sees('crm', x.owner_id, x.created_by) as seen from crm_leads x
    where x.organization_id = current_user_organization_id() and current_user_has_permission('crm.create')
      and x.stage not in ('lost', 'disqualified', 'cancelled')
      and (x.email = any (emails::citext[]) or x.phone_key = any (phones))) l
  limit 5000;
$$;
revoke execute on function public.find_duplicate_leads(text[], text[]) from public, anon;
grant execute on function public.find_duplicate_leads(text[], text[]) to authenticated;

-- ---------------------------------------------------------------------
-- A web form was filled in. Only the backend may call this.
-- ---------------------------------------------------------------------
create or replace function public.capture_lead(form_key text, entry jsonb) returns void language plpgsql security definer set search_path = public as $$
declare
  f lead_forms;
  known crm_leads;
  person uuid;
  who text := left(trim(entry ->> 'contact_name'), 200);
  mail text := nullif(lower(trim(entry ->> 'email')), '');
  tel text := nullif(left(trim(entry ->> 'phone'), 40), '');
  message text := nullif(left(trim(entry ->> 'message'), 4000), '');
  agreed timestamptz := case when entry ->> 'consent' = 'true' then now() end;
  digits text := regexp_replace(coalesce(tel, ''), '\D', '', 'g');
begin
  -- The lock makes people take turns even when two leads come in at once.
  select * into f from lead_forms where public_key = form_key and active for update;
  if not found then perform reject('This form is closed.'); end if;
  if (select count(*) from crm_leads where form_id = f.id and created_at > now() - interval '1 hour') >= 300 then
    perform reject('Too many requests right now. Please try again later.');
  end if;

  select * into known from crm_leads where organization_id = f.organization_id and stage not in ('won', 'initial_payment_received', 'project_created', 'lost', 'disqualified', 'cancelled')
    and (email = mail::citext or (length(digits) >= 7 and phone_key = right(digits, 10))) order by created_at desc limit 1;
  if found then
    insert into crm_activities (organization_id, lead_id, kind, body) values (f.organization_id, known.id, 'note',
      left('Filled in "' || f.name || '" again' || coalesce(': ' || message, ''), 5000));
    update crm_leads set consent_at = coalesce(consent_at, agreed), next_follow_up_at = now() where id = known.id;
    return;
  end if;

  -- A client who asks again goes to the person who won them.
  select l.owner_id into person from crm_leads l join users u on u.id = l.owner_id and u.status = 'active'
  where l.organization_id = f.organization_id and l.won_at is not null and (l.email = mail::citext or (length(digits) >= 7 and l.phone_key = right(digits, 10)))
  order by l.won_at desc limit 1;
  if person is null then
    select o into person from unnest(f.owner_ids) o join users u on u.id = o and u.organization_id = f.organization_id and u.status = 'active'
    order by (select max(l.created_at) from crm_leads l where l.owner_id = o and l.form_id is not null) nulls first, o limit 1;
  end if;
  insert into crm_leads (organization_id, title, contact_name, company, email, phone, source, owner_id, notes, form_id, consent_at, plan_id, next_follow_up_at)
  values (f.organization_id, left(f.name || ': ' || coalesce(nullif(trim(entry ->> 'company'), ''), who), 200), who, nullif(left(trim(entry ->> 'company'), 200), ''),
    mail, tel, f.source, person, message, f.id, agreed, f.plan_id, now());
end $$;
revoke execute on function public.capture_lead(text, jsonb) from public, anon, authenticated;
grant execute on function public.capture_lead(text, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- Odds and results
-- ---------------------------------------------------------------------
/* Of the leads that were once in a stage and are decided now: how many were
   won. Totals of the whole company, without a single name. */
create or replace function public.crm_stage_odds() returns table (stage text, decided bigint, won bigint) language sql stable security definer set search_path = public as $$
  select h.stage, count(distinct l.id), count(distinct l.id) filter (where l.won_at is not null)
  from crm_leads l join crm_stage_history h on h.lead_id = l.id
  where l.organization_id = current_user_organization_id() and l.stage <> 'cancelled' and (l.won_at is not null or l.stage in ('lost', 'disqualified'))
    and h.stage in ('new_lead', 'lead_assigned', 'contact_attempted', 'qualified', 'meeting_scheduled', 'meeting_completed', 'proposal_submitted', 'negotiation')
    and (current_user_has_permission('crm.view') or current_user_has_permission('crm.view_team') or current_user_has_permission('crm.view_all'))
  group by h.stage;
$$;
revoke execute on function public.crm_stage_odds() from public, anon;
grant execute on function public.crm_stage_odds() to authenticated;

/* Results of a period, for the leads the caller can see. Money is listed per
   currency and never added across them. */
create or replace function public.crm_results(date_from date, date_to date) returns jsonb language sql stable security invoker set search_path = public as $$
  with leads as (
    select *, created_at::date between date_from and date_to as is_new,
      won_at::date between date_from and date_to and stage <> 'cancelled' as is_won,
      stage in ('lost', 'disqualified') and stage_changed_at::date between date_from and date_to as is_lost,
      stage in ('new_lead', 'lead_assigned', 'contact_attempted', 'qualified', 'meeting_scheduled', 'meeting_completed', 'proposal_submitted', 'negotiation') as is_open
    from crm_leads
  ),
  grouped as (
    select g.kind, g.key, count(*) filter (where is_new) as new, count(*) filter (where is_won) as won, count(*) filter (where is_lost) as lost,
      count(*) filter (where is_open) as open, count(*) filter (where is_open and first_contact_at is null) as waiting,
      percentile_cont(0.5) within group (order by extract(epoch from first_contact_at - created_at)) filter (where is_new and first_contact_at is not null) as response_seconds
    from leads l cross join lateral (values ('owner', l.owner_id::text), ('source', l.source)) g (kind, key) group by 1, 2
  ),
  earned as (
    select g.kind, g.key, l.currency, sum(l.value) as total
    from leads l cross join lateral (values ('owner', l.owner_id::text), ('source', l.source)) g (kind, key) where is_won and l.value > 0 group by 1, 2, 3
  )
  select jsonb_build_object(
    'rows', (select coalesce(jsonb_agg(to_jsonb(g) || jsonb_build_object('value',
      (select coalesce(jsonb_object_agg(e.currency, e.total), '{}') from earned e where e.kind = g.kind and e.key is not distinct from g.key)) order by g.won desc, g.new desc), '[]')
      from grouped g where g.new + g.won + g.lost + g.open > 0),
    'lost_reasons', (select coalesce(jsonb_agg(x), '[]') from (
      select lower(trim(lost_reason)) as reason, count(*) as count from leads where is_lost and trim(lost_reason) <> '' group by 1 order by 2 desc, 1 limit 8) x),
    'open', (select coalesce(jsonb_agg(x), '[]') from (
      select stage, currency, to_char(expected_close_on, 'YYYY-MM') as month, sum(value) as total, count(*) as count from leads where is_open and value > 0 group by 1, 2, 3) x),
    'open_without_value', (select count(*) from leads where is_open and coalesce(value, 0) = 0)
  );
$$;
revoke execute on function public.crm_results(date, date) from public, anon;
grant execute on function public.crm_results(date, date) to authenticated;
