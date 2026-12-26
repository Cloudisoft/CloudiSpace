-- CloudiSpace: AI agents that work with the business data of CloudiSpace.
--
-- Agents never have access of their own. Every tool runs with the database
-- access of the person who asked. The tables that record what happened
-- (runs, steps, approvals, outputs) can only be written by the server, so
-- nobody, and no agent, can edit history or approve something for themselves
-- through the data API.

insert into public.permissions (key, description, category) values
  ('cloudi.use', 'Ask Cloudi', 'cloudi'),
  ('cloudi.manage', 'Configure AI agents, models and budget', 'cloudi'),
  ('cloudi.approve', 'Decide on actions other people''s agents prepared', 'cloudi'),
  ('cloudi.view_logs', 'View every AI run and its cost', 'cloudi')
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.category = 'cloudi'
where r.is_system_role and (r.name in ('SUPER_ADMIN', 'ADMIN') or (r.name in ('MANAGER', 'AGENT') and p.key = 'cloudi.use'))
on conflict do nothing;

create table public.cloudi_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  -- AI stops for the rest of the month once this much was spent.
  monthly_budget_usd numeric(10, 2) not null default 50 check (monthly_budget_usd >= 0),
  updated_at timestamptz not null default now()
);

-- Models and their prices are entered by an administrator: prices change,
-- and a cost computed from a stale built-in price would be wrong.
create table public.cloudi_models (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null check (provider in ('anthropic', 'openai')),
  model text not null check (char_length(model) between 1 and 120),
  input_usd_per_mtok numeric(10, 4) not null check (input_usd_per_mtok >= 0),
  output_usd_per_mtok numeric(10, 4) not null check (output_usd_per_mtok >= 0),
  is_default boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, provider, model)
);
create unique index cloudi_models_one_default on public.cloudi_models (organization_id) where is_default;

create table public.cloudi_agents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '',
  status text not null default 'draft' check (status in ('draft', 'configured', 'testing', 'active', 'paused', 'failed', 'disabled')),
  current_version_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, key)
);

-- Never edited: every change is a new version, and rolling back means
-- pointing the agent at an older one.
create table public.cloudi_agent_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agent_id uuid not null,
  version integer not null,
  instructions text not null check (char_length(instructions) between 1 and 20000),
  tools jsonb not null default '[]' check (jsonb_typeof(tools) = 'array'),
  model_id uuid,
  -- 0 answers, 1 recommends, 2 prepares drafts, 3 proposes actions for
  -- approval, 4 also carries out low-risk actions by itself.
  autonomy_level integer not null default 1 check (autonomy_level between 0 and 4),
  max_cost_usd numeric(8, 4) not null default 0.5 check (max_cost_usd > 0),
  max_steps integer not null default 10 check (max_steps between 1 and 40),
  timeout_seconds integer not null default 240 check (timeout_seconds between 10 and 900),
  max_retries integer not null default 2 check (max_retries between 0 and 5),
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (agent_id, version),
  unique (organization_id, id),
  unique (agent_id, id),
  foreign key (organization_id, agent_id) references public.cloudi_agents (organization_id, id) on delete cascade,
  foreign key (organization_id, model_id) references public.cloudi_models (organization_id, id) on delete set null (model_id)
);
alter table public.cloudi_agents add foreign key (id, current_version_id) references public.cloudi_agent_versions (agent_id, id) on delete set null (current_version_id) deferrable initially deferred;

create table public.cloudi_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  title text not null default 'New conversation',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, created_by) references public.users (organization_id, id) on delete cascade
);

create table public.cloudi_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  conversation_id uuid references public.cloudi_conversations (id) on delete set null,
  parent_run_id uuid references public.cloudi_runs (id) on delete cascade,
  -- Set on the top run of a multi-agent workflow.
  workflow text,
  agent_id uuid references public.cloudi_agents (id) on delete set null,
  agent_version_id uuid references public.cloudi_agent_versions (id) on delete set null,
  label text not null,
  requested_by uuid references public.users (id) on delete set null,
  input text not null,
  output text,
  status text not null default 'running' check (status in ('running', 'completed', 'failed', 'cancelled')),
  error text,
  model text,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  rating text check (rating in ('good', 'bad')),
  rating_note text,
  deadline_at timestamptz not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index cloudi_runs_org_idx on public.cloudi_runs (organization_id, created_at desc);
create index cloudi_runs_parent_idx on public.cloudi_runs (parent_run_id);
create index cloudi_runs_conversation_idx on public.cloudi_runs (conversation_id, created_at);

create table public.cloudi_steps (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_id uuid not null references public.cloudi_runs (id) on delete cascade,
  position integer not null,
  kind text not null check (kind in ('model', 'tool')),
  name text not null,
  input jsonb,
  output jsonb,
  ok boolean not null,
  error text,
  duration_ms integer not null,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now(),
  unique (run_id, position)
);

create table public.cloudi_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_id uuid not null references public.cloudi_runs (id) on delete cascade,
  requested_by uuid references public.users (id) on delete set null,
  tool text not null,
  input jsonb not null,
  summary text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'rejected', 'failed')),
  decided_by uuid references public.users (id) on delete set null,
  decided_at timestamptz,
  result jsonb,
  error text,
  created_at timestamptz not null default now()
);
create index cloudi_approvals_org_idx on public.cloudi_approvals (organization_id, status, created_at desc);

-- What agents wrote: drafts and documents. Nothing here has been sent.
create table public.cloudi_outputs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_id uuid references public.cloudi_runs (id) on delete set null,
  requested_by uuid references public.users (id) on delete cascade,
  kind text not null check (kind in ('email_draft', 'proposal', 'content_calendar', 'strategy', 'report')),
  title text not null,
  body text not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array['cloudi_settings', 'cloudi_models', 'cloudi_agents', 'cloudi_agent_versions', 'cloudi_conversations',
    'cloudi_runs', 'cloudi_steps', 'cloudi_approvals', 'cloudi_outputs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy tenant on public.%I as restrictive for all to authenticated
      using (organization_id = (select public.current_user_organization_id()))
      with check (organization_id = (select public.current_user_organization_id()))', t);
  end loop;
end $$;
grant insert, update, delete on public.cloudi_models, public.cloudi_agents to authenticated;
grant insert, update on public.cloudi_settings to authenticated;
grant insert on public.cloudi_agent_versions to authenticated;
grant insert, delete on public.cloudi_conversations to authenticated;

create policy read on public.cloudi_settings for select to authenticated using ((select public.current_user_has_permission('cloudi.use')));
create policy read on public.cloudi_models for select to authenticated using ((select public.current_user_has_permission('cloudi.use')));
create policy read on public.cloudi_agents for select to authenticated using ((select public.current_user_has_permission('cloudi.use')));
create policy read on public.cloudi_agent_versions for select to authenticated using ((select public.current_user_has_permission('cloudi.manage')));
do $$
declare
  t text;
begin
  foreach t in array array['cloudi_settings', 'cloudi_models', 'cloudi_agents', 'cloudi_agent_versions'] loop
    execute format('create policy write on public.%I for all to authenticated using ((select public.current_user_has_permission(''cloudi.manage'')))
      with check ((select public.current_user_has_permission(''cloudi.manage'')))', t);
  end loop;
end $$;
-- Conversations are private, also from administrators.
create policy own on public.cloudi_conversations for all to authenticated
  using (created_by = auth.uid() and (select public.current_user_has_permission('cloudi.use')))
  with check (created_by = auth.uid() and (select public.current_user_has_permission('cloudi.use')));
create policy read on public.cloudi_runs for select to authenticated using (
  requested_by = auth.uid() or (select public.current_user_has_permission('cloudi.view_logs')));
create policy read on public.cloudi_steps for select to authenticated using (exists (select 1 from public.cloudi_runs r where r.id = run_id));
create policy read on public.cloudi_approvals for select to authenticated using (
  requested_by = auth.uid() or (select public.current_user_has_permission('cloudi.approve')));
create policy read on public.cloudi_outputs for select to authenticated using (requested_by = auth.uid());

create trigger a_stamp before insert or update on public.cloudi_models for each row execute function public.stamp_record();
create trigger a_stamp before insert or update on public.cloudi_agents for each row execute function public.stamp_record();
create trigger a_stamp before insert on public.cloudi_agent_versions for each row execute function public.stamp_record();
create trigger a_stamp before insert on public.cloudi_conversations for each row execute function public.stamp_record();
create trigger z_audit after insert or update or delete on public.cloudi_models for each row execute function public.audit_record();
create trigger z_audit after insert or update or delete on public.cloudi_agents for each row execute function public.audit_record();
create trigger z_audit after insert on public.cloudi_agent_versions for each row execute function public.audit_record();

create or replace function public.cloudi_agent_version_number() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform 1 from cloudi_agents where id = new.agent_id for update;
  select coalesce(max(version), 0) + 1 into new.version from cloudi_agent_versions where agent_id = new.agent_id;
  return new;
end $$;
create trigger b_number before insert on public.cloudi_agent_versions for each row execute function public.cloudi_agent_version_number();

create or replace function public.cloudi_agents_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.key := old.key; end if;
  if new.status in ('testing', 'active') and new.current_version_id is null then
    perform reject('Save instructions for this agent before turning it on.');
  end if;
  return new;
end $$;
create trigger b_rules before insert or update on public.cloudi_agents for each row execute function public.cloudi_agents_rules();

-- Spend and quality for the dashboard, limited to the runs the caller may see.
create or replace function public.cloudi_usage(date_from date, date_to date)
returns jsonb language sql stable security invoker set search_path = public as $$
  with r as (
    select * from cloudi_runs where created_at::date between date_from and date_to
  )
  select jsonb_build_object(
    'runs', (select count(*) from r where parent_run_id is null),
    'failed', (select count(*) from r where parent_run_id is null and status = 'failed'),
    'running', (select count(*) from r where parent_run_id is null and status = 'running'),
    'cost_usd', (select coalesce(sum(cost_usd), 0) from r),
    'input_tokens', (select coalesce(sum(input_tokens), 0) from r),
    'output_tokens', (select coalesce(sum(output_tokens), 0) from r),
    'rated_good', (select count(*) from r where rating = 'good'),
    'rated_bad', (select count(*) from r where rating = 'bad'),
    'by_agent', (select coalesce(jsonb_agg(x order by x.cost_usd desc), '[]') from (
      select coalesce(a.name, r.label) as agent, count(*) as runs, count(*) filter (where r.status = 'failed') as failed, sum(r.cost_usd) as cost_usd,
        round(avg(extract(epoch from r.finished_at - r.created_at))::numeric, 1) as avg_seconds
      from r left join cloudi_agents a on a.id = r.agent_id where r.workflow is null group by 1) x),
    'by_day', (select coalesce(jsonb_agg(x order by x.day), '[]') from (
      select created_at::date as day, sum(cost_usd) as cost_usd, count(*) filter (where parent_run_id is null) as runs from r group by 1) x)
  );
$$;
revoke execute on function public.cloudi_usage(date, date) from public, anon;
grant execute on function public.cloudi_usage(date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- First agents, for every existing and new organization
-- ---------------------------------------------------------------------
create or replace function public.seed_cloudi(org uuid) returns void language plpgsql security definer set search_path = public as $$
declare
  a record;
  agent uuid;
  version uuid;
begin
  insert into cloudi_settings (organization_id) values (org) on conflict do nothing;
  for a in select * from (values
    ('cloudi', 'Cloudi', 'Answers business questions, prepares work and asks the right specialist.', 3,
     '["get_company_metrics","get_sales_pipeline","get_employee_workload","get_project_status","get_marketing_analytics","get_revenue_forecast","recommend_lead_followups","find_records","create_task","assign_task","draft_email","prepare_proposal","ask_specialist"]',
     'You are Cloudi, the business assistant of this company. Answer the question first, in plain language, then give the figures it rests on. Use the tools for every fact about the business. For a question that needs deep analysis of one area, ask the specialist for it.'),
    ('sales_analyst', 'Sales analyst', 'Reviews the pipeline, conversion and follow-ups.', 1,
     '["get_company_metrics","get_sales_pipeline","recommend_lead_followups","get_revenue_forecast","find_records"]',
     'You analyse sales. Look at the pipeline, where leads stop moving, which need a follow-up and how win rate and deal size develop. Name the specific leads your advice is about.'),
    ('delivery_analyst', 'Delivery analyst', 'Reviews projects, tasks and team workload.', 1,
     '["get_company_metrics","get_project_status","get_employee_workload","find_records"]',
     'You analyse delivery. Find projects and tasks at risk, blocked work and uneven workload, and say what to do about each. Describe workload, never judge a person''s character or ability.'),
    ('finance_analyst', 'Finance analyst', 'Reviews invoiced, collected and outstanding money.', 1,
     '["get_company_metrics","get_revenue_forecast","find_records"]',
     'You analyse money. Keep pipeline, booked, invoiced and collected apart in every sentence. Point out overdue invoices and the gap to the target.'),
    ('growth_strategist', 'Growth strategist', 'Turns the analysts'' findings into a plan with numbers.', 2,
     '["get_company_metrics","get_sales_pipeline","get_marketing_analytics","get_revenue_forecast","prepare_business_strategy","generate_content_calendar"]',
     'You turn findings into a realistic plan. Start from the company''s own figures, state each assumption as an assumption, and show the arithmetic from the target back to deals, proposals and leads per week. If the target is not realistic in the given time, say so and give the closest one that is.')
  ) as t (key, name, description, autonomy, tools, instructions) loop
    insert into cloudi_agents (organization_id, key, name, description) values (org, a.key, a.name, a.description)
    on conflict (organization_id, key) do nothing returning id into agent;
    if agent is not null then
      insert into cloudi_agent_versions (organization_id, agent_id, instructions, tools, autonomy_level, note)
      values (org, agent, a.instructions, a.tools::jsonb, a.autonomy, 'First version') returning id into version;
      update cloudi_agents set current_version_id = version, status = 'active' where id = agent;
    end if;
    agent := null;
  end loop;
end $$;
revoke execute on function public.seed_cloudi(uuid) from public, anon, authenticated;

create or replace function public.seed_cloudi_on_signup() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform seed_cloudi(new.id);
  return null;
end $$;
create trigger seed_cloudi after insert on public.organizations for each row execute function public.seed_cloudi_on_signup();
select public.seed_cloudi(id) from public.organizations;
