-- Calls within India go through Plivo; every other country keeps using Vapi
-- (apps/backend/src/services/callRegionRouting.ts).
alter table public.phone_number_providers drop constraint if exists phone_number_providers_key_check;
alter table public.phone_number_providers
  add constraint phone_number_providers_key_check check (key in ('twilio', 'telnyx', 'plivo', 'byon'));

insert into public.phone_number_providers (key, display_name)
values ('plivo', 'Plivo (India)')
on conflict (key) do nothing;

alter table public.webhook_events drop constraint if exists webhook_events_provider_check;
alter table public.webhook_events
  add constraint webhook_events_provider_check check (provider in ('vapi', 'pipecat', 'twilio', 'telnyx', 'plivo'));

-- What a campaign's calls are for. India permits promotional calls only from
-- 140-series numbers and only to people whose consent is on record, so the
-- stricter value is the default.
alter table public.campaigns
  add column if not exists call_purpose text not null default 'promotional'
    check (call_purpose in ('promotional', 'service'));

-- When and how this person agreed to promotional calls. Null = no consent.
alter table public.leads
  add column if not exists marketing_consent_at timestamptz,
  add column if not exists marketing_consent_source text;
alter table public.leads drop constraint if exists leads_marketing_consent_complete;
alter table public.leads
  add constraint leads_marketing_consent_complete
    check ((marketing_consent_at is null) = (marketing_consent_source is null));
