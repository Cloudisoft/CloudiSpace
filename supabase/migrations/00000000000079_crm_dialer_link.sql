-- Connects a CRM lead with its contact in the AI dialer, so that calls show
-- up in the lead's timeline.
alter table public.leads add column crm_lead_id uuid references public.crm_leads (id) on delete set null;
create index leads_crm_lead_idx on public.leads (crm_lead_id) where crm_lead_id is not null;

create or replace function public.call_to_crm_timeline() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into crm_activities (organization_id, lead_id, kind, body, occurred_at, created_by)
  select new.organization_id, l.crm_lead_id, 'call',
    'AI call ' || replace(new.status, '_', ' ')
      || case when coalesce(new.duration_seconds, 0) > 0 then ', ' || new.duration_seconds || ' seconds' else '' end,
    coalesce(new.ended_at, now()), new.created_by
  from leads l join crm_leads c on c.id = l.crm_lead_id and c.organization_id = new.organization_id
  where l.id = new.lead_id;
  return null;
exception when others then
  -- The timeline must never get in the way of a call.
  raise warning 'call_to_crm_timeline: %', sqlerrm;
  return null;
end $$;
create trigger crm_timeline after update of status on public.calls for each row
  when (new.lead_id is not null
    and new.status in ('completed', 'transferred', 'transfer_failed', 'voicemail', 'answering_machine', 'failed', 'dnc')
    and old.status is distinct from new.status
    and old.status not in ('completed', 'transferred', 'transfer_failed', 'voicemail', 'answering_machine', 'failed', 'dnc'))
  execute function public.call_to_crm_timeline();
