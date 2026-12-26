import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PhoneCall } from 'lucide-react';
import { ALL_LEAD_STAGES, CALL_PURPOSES, type CrmActivity, type CrmLead, type FollowUpPlan, type LeadStage, type Project } from '@cloudios/shared';
import { choices, Facts, Loaded, Modal, PageHeader, RecordForm, selectClass, Status } from '../../components/kit';
import { Alert, Button, Card } from '../../components/ui';
import { useAgents } from '../../hooks/useAgents';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';
import { usePhoneNumbers } from '../../hooks/usePhoneNumbers';
import { api, describeApiError } from '../../lib/apiClient';
import { amount, dateTime, day, words } from '../../lib/format';
import { ContactButtons } from './crm/contact';
import { leadFields, useMoveLead } from './CrmPage';

export function CrmLeadPage(): JSX.Element {
  const { id } = useParams();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const { options, nameOf } = usePeople();
  const lead = useBusiness<CrmLead>(`/business/crm-leads/${id}`);
  const activities = useBusiness<CrmActivity[]>('/business/crm-activities', { lead_id: id });
  const canProjects = ['projects.view', 'projects.view_team', 'projects.view_all'].some(hasPermission);
  const projects = useBusiness<Project[]>('/business/projects', { crm_lead_id: id }, canProjects);
  const plans = useBusiness<FollowUpPlan[]>('/business/follow-up-plans');
  const save = useSave<{ id: string }>();
  const { move, dialog, error } = useMoveLead();
  const [open, setOpen] = useState<'edit' | 'project' | 'call' | 'delete' | null>(null);
  const [called, setCalled] = useState(false);
  const close = () => setOpen(null);

  return (
    <Loaded query={lead}>
      {(l) => {
        const canEdit = l.may_edit;
        const plan = plans.data?.find((p) => p.id === l.plan_id);
        const step = plan?.steps[l.plan_step] ?? null;
        const canStartProject = canEdit && hasPermission('projects.manage') && ['won', 'initial_payment_received'].includes(l.stage);
        return (
          <div>
            <Link to="/crm" className="text-sm text-royal-700 hover:underline">All leads</Link>
            <PageHeader title={l.title} note={[l.contact_name, l.company].filter(Boolean).join(', ')}>
              {canEdit && <ContactButtons lead={l} step={step} />}
              {canEdit && l.phone && hasPermission('calls.manage') && hasPermission('leads.create') && <Button variant="secondary" onClick={() => setOpen('call')}><PhoneCall className="h-4 w-4" /> Call with AI</Button>}
              {canStartProject && <Button onClick={() => setOpen('project')}>Create project</Button>}
              {canEdit && <Button variant="secondary" onClick={() => setOpen('edit')}>Edit</Button>}
              {canEdit && hasPermission('crm.delete') && <Button variant="ghost" onClick={() => setOpen('delete')}>Delete</Button>}
            </PageHeader>
            {error && <div className="mb-4" role="alert"><Alert>{error}</Alert></div>}
            {called && <div className="mb-4" role="status"><Alert variant="success">The call was placed. Its result appears in the timeline when it ends.</Alert></div>}
            <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
              <div className="space-y-6">
                <Card>
                  <div className="mb-4 flex items-center justify-between gap-3">
                    {canEdit ? (
                      <select aria-label="Stage" className={selectClass} value={l.stage} onChange={(e) => void move(l, e.target.value as LeadStage)}>
                        {ALL_LEAD_STAGES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
                      </select>
                    ) : <Status value={l.stage} />}
                    <span className="whitespace-nowrap text-xs text-ink-500">since {day(l.stage_changed_at)}</span>
                  </div>
                  <Facts items={[
                    ...(l.client_id ? [['Client', <Link key="c" className="text-royal-700 hover:underline" to={`/clients/${l.client_id}`}>Open the client</Link>] as [string, JSX.Element]] : []),
                    ['Value', l.value ? amount(l.value, l.currency) : null], ['Owner', nameOf(l.owner_id)],
                    ['Email', l.email && <a className="text-royal-700 hover:underline" href={`mailto:${l.email}`}>{l.email}</a>], ['Phone', l.phone],
                    ['Source', words(l.source)], ['Service', l.service], ['Expected to close', day(l.expected_close_on)], ['Next follow-up', dateTime(l.next_follow_up_at)],
                    ...(plan ? [['Follow-up plan', `${plan.name}, ${step ? `next: ${step.action} (step ${l.plan_step + 1} of ${plan.steps.length})` : 'finished'}`] as [string, string]] : []),
                    ...(l.form_id ? [['May be called and messaged', l.consent_at ? `Agreed on ${day(l.consent_at)}` : 'Not agreed in the form'] as [string, string]] : []),
                    ...(l.lost_reason ? [['Reason', l.lost_reason] as [string, string]] : []), ['Notes', l.notes],
                  ]} />
                </Card>
                {projects.data?.map((p) => (
                  <Card key={p.id} className="flex items-center justify-between !p-4"><Link className="text-sm font-medium text-royal-700 hover:underline" to={`/projects/${p.id}`}>{p.name}</Link><Status value={p.stage} /></Card>
                ))}
              </div>
              <Card>
                <h2 className="mb-4 text-base font-semibold text-ink-900">Timeline</h2>
                {canEdit && (
                  <div className="mb-6 border-b border-ink-100 pb-6">
                    <RecordForm key={activities.data?.length} submit="Add note"
                      fields={[{ name: 'body', label: 'Note', type: 'textarea', required: true }]}
                      onSubmit={(body) => save.mutateAsync({ path: '/business/crm-activities', body: { ...body, kind: 'note', lead_id: l.id } })} />
                  </div>
                )}
                <Loaded query={activities} empty={<p className="text-sm text-ink-500">Nothing yet.</p>}>
                  {(rows) => (
                    <ol className="space-y-4">
                      {rows.map((a) => (
                        <li key={a.id} className="border-l-2 border-ink-200 pl-4">
                          <p className="whitespace-pre-wrap break-words text-sm text-ink-900">{a.body}</p>
                          <p className="mt-0.5 text-xs text-ink-500">{[words(a.kind), nameOf(a.created_by), dateTime(a.occurred_at)].filter(Boolean).join(' · ')}</p>
                        </li>
                      ))}
                    </ol>
                  )}
                </Loaded>
              </Card>
            </div>
            {open === 'edit' && (
              <Modal title="Edit lead" onClose={close} wide>
                <RecordForm fields={leadFields(options, hasPermission('crm.assign'), plans.data ?? [], l)} submit="Save" onCancel={close}
                  onSubmit={async (body) => { await save.mutateAsync({ method: 'patch', path: `/business/crm-leads/${l.id}`, body }); close(); }} />
              </Modal>
            )}
            {open === 'project' && (
              <Modal title="Create project" onClose={close}>
                <RecordForm submit="Create project" onCancel={close}
                  fields={[{ name: 'name', label: 'Name', required: true, value: l.title }, { name: 'manager_id', label: 'Project manager', type: 'select', options, half: true }, { name: 'due_on', label: 'Due', type: 'date', half: true }]}
                  onSubmit={async (body) => { const p = await save.mutateAsync({ path: '/business/projects', body: { ...body, crm_lead_id: l.id } }); navigate(`/projects/${p.id}`); }} />
              </Modal>
            )}
            {open === 'call' && <CallDialog lead={l} onClose={close} onCalled={() => { setCalled(true); close(); }} />}
            {open === 'delete' && (
              <Modal title={`Delete "${l.title}"?`} onClose={close}>
                <p className="mb-2 text-sm text-ink-700">The lead and its timeline are deleted for good. To keep the history, set the stage to Lost instead.</p>
                <RecordForm fields={[]} submit="Delete lead" onCancel={close} onSubmit={async () => { await save.mutateAsync({ method: 'delete', path: `/business/crm-leads/${l.id}` }); navigate('/crm'); }} />
              </Modal>
            )}
            {dialog}
          </div>
        );
      }}
    </Loaded>
  );
}

function CallDialog({ lead, onClose, onCalled }: { lead: CrmLead; onClose: () => void; onCalled: () => void }): JSX.Element {
  const agents = useAgents(1, 100, undefined, 'active');
  const numbers = usePhoneNumbers();
  const error = agents.error ?? numbers.error;
  const agentOptions = (agents.data?.data ?? []).map((a) => ({ value: a.id, label: a.name }));
  const numberOptions = (numbers.data?.data ?? []).filter((n) => n.status === 'active').map((n) => ({ value: n.id, label: n.friendly_name ? `${n.friendly_name} (${n.phone_number})` : n.phone_number }));
  return (
    <Modal title={`Call ${lead.contact_name}`} onClose={onClose}>
      {error ? <Alert>{describeApiError(error)}</Alert> : agents.isLoading || numbers.isLoading ? <p className="text-sm text-ink-500">Loading…</p> : agentOptions.length === 0 || numberOptions.length === 0 ? (
        <Alert variant="info">
          To call, you need an active voice agent and a phone number. Set them up under <Link className="underline" to="/ai-agents">Voice agents</Link> and <Link className="underline" to="/dids">Phone numbers</Link>.
        </Alert>
      ) : (
        <RecordForm submit={`Call ${lead.phone}`} onCancel={onClose}
          fields={[
            { name: 'agent_id', label: 'Voice agent', type: 'select', required: true, options: agentOptions, value: agentOptions[0]!.value },
            { name: 'phone_number_id', label: 'Call from', type: 'select', required: true, options: numberOptions, value: numberOptions[0]!.value, hint: 'Calls to India go out through a Plivo Indian number, others through Vapi.' },
            { name: 'call_purpose', label: 'Purpose', type: 'select', required: true, options: choices(CALL_PURPOSES), value: 'service', hint: 'Sales calls are promotional. In India they need the consent of the person, and they are only placed from 10:00 to 21:00.' },
          ]}
          onSubmit={async (body) => {
            const contact = await api.post<{ lead_id: string }>(`/business/crm-leads/${lead.id}/dialer-contact`, {});
            await api.post('/calls', { ...body, lead_id: contact.lead_id });
            onCalled();
          }} />
      )}
    </Modal>
  );
}
