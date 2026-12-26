-- Newer Supabase projects no longer open new tables to signed-in users by themselves.
-- State it here, so that every project behaves the same. Row level security still decides about each row.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on
  public.ai_agent_improvements, public.ai_agent_versions, public.ai_agents, public.analytics_daily_agent,
  public.analytics_daily_campaign, public.analytics_daily_org, public.analytics_hourly_org,
  public.apply_link_emails, public.audit_logs, public.call_dispositions, public.call_evaluations,
  public.call_events, public.call_recordings, public.call_summaries, public.call_transcript_segments,
  public.call_transcripts, public.callbacks, public.caller_id_pool, public.caller_id_reputation_summary,
  public.calls, public.campaign_lead_skip_log, public.campaign_leads, public.campaign_phone_numbers,
  public.campaign_settings, public.campaign_versions, public.campaigns, public.dialing_settings,
  public.dispositions, public.dnc_entries, public.email_campaigns, public.email_messages,
  public.email_suppressions, public.exports, public.import_job_rows, public.import_jobs,
  public.knowledge_bases, public.knowledge_chunks, public.knowledge_documents, public.lead_custom_fields,
  public.lead_list_members, public.lead_lists, public.leads, public.organization_settings,
  public.organizations, public.permissions, public.phone_number_providers, public.phone_numbers,
  public.role_permissions, public.roles, public.scripts, public.sms_campaigns, public.sms_messages,
  public.user_invitations, public.user_roles, public.users, public.voice_providers, public.voices
to authenticated;

-- Saved provider keys and internal queues are for the backend only.
revoke all on
  public.phone_number_provider_credentials, public.smtp_settings, public.vapi_credentials,
  public.voice_provider_credentials, public.webhook_events, public.webhook_failures, public.worker_leases
from authenticated;

-- Without signing in, nobody reaches a table directly.
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

notify pgrst, 'reload schema';
