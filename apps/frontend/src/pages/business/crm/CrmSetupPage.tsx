import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, ListChecks, Plus, Trash2 } from 'lucide-react';
import { LEAD_SOURCES, PLAN_ACTIONS, type FollowUpPlan, type LeadForm, type PlanStep } from '@cloudios/shared';
import { choices, Empty, Loaded, Modal, PageHeader, RecordForm, selectClass, Table, Tabs, useTab } from '../../../components/kit';
import { Badge, Button, Input, Label } from '../../../components/ui';

import { useBusiness, usePeople, useSave } from '../../../hooks/useBusiness';
import { words } from '../../../lib/format';

const STARTER: PlanStep[] = [
  { day: 0, action: 'call', text: 'Ask what they need, by when, and who decides.' },
  { day: 1, action: 'email', text: 'Hi {{first_name}},\n\nI tried to call you about your request. When is a good time to talk?\n\n{{my_name}}' },
  { day: 3, action: 'call', text: 'Try a different time of day than the first call.' },
  { day: 7, action: 'email', text: 'Hi {{first_name}},\n\nIs this still on your list for {{company}}? If you tell me what matters most, I can send an offer.\n\n{{my_name}}' },
  { day: 14, action: 'email', text: 'Hi {{first_name}},\n\nI have not heard back, so I will stop here. Reply any time if you want to pick this up.\n\n{{my_name}}' },
];

export function CrmSetupPage(): JSX.Element {
  const [tab, setTab] = useTab(['forms', 'plans'] as const);
  return (
    <div>
      <Link to="/crm" className="text-sm text-royal-700 hover:underline">CRM</Link>
      <PageHeader title="Forms and plans" note="Where leads come in, and what happens with them next." />
      <Tabs tabs={[{ id: 'forms', label: 'Web forms' }, { id: 'plans', label: 'Follow-up plans' }]} current={tab} onChange={setTab} />
      {tab === 'forms' ? <Forms /> : <Plans />}
    </div>
  );
}

function Forms(): JSX.Element {
  const forms = useBusiness<LeadForm[]>('/business/lead-forms');
  const { nameOf } = usePeople();
  const [open, setOpen] = useState<LeadForm | 'new' | null>(null);
  const [share, setShare] = useState<LeadForm | null>(null);
  const add = <Button onClick={() => setOpen('new')}><Plus className="h-4 w-4" /> New form</Button>;
  return (
    <>
      <Loaded query={forms} empty={<Empty icon={ClipboardList} title="No web form yet" text="Put a form on your website, or send its link in ads and messages. Every entry becomes a lead for the next person in turn.">{add}</Empty>}>
        {(rows) => (
          <>
            <div className="mb-4 flex justify-end">{add}</div>
            <Table rows={rows} onRow={setOpen} columns={[
              { label: 'Form', cell: (f) => f.name },
              { label: 'Goes to', cell: (f) => (f.owner_ids.length ? f.owner_ids.map((o) => nameOf(o)).join(', then ') : 'Nobody, a manager assigns') },
              { label: 'State', cell: (f) => <Badge tone={f.active ? 'success' : 'neutral'}>{f.active ? 'Open' : 'Closed'}</Badge> },
              { label: 'Use it', right: true, cell: (f) => <Button variant="secondary" onClick={(e) => { e.stopPropagation(); setShare(f); }}>Get the link</Button> },
            ]} />
          </>
        )}
      </Loaded>
      {open && <FormDialog form={open === 'new' ? null : open} onClose={() => setOpen(null)} onCreated={setShare} />}
      {share && <ShareDialog form={share} onClose={() => setShare(null)} />}
    </>
  );
}

function FormDialog({ form, onClose, onCreated }: { form: LeadForm | null; onClose: () => void; onCreated: (form: LeadForm) => void }): JSX.Element {
  const { options } = usePeople();
  const plans = useBusiness<FollowUpPlan[]>('/business/follow-up-plans');
  const save = useSave<LeadForm>();
  const [owners, setOwners] = useState<string[]>(form?.owner_ids ?? []);
  if (!plans.data) return <Modal title="Web form" onClose={onClose}><Loaded query={plans}>{() => null}</Loaded></Modal>;
  return (
    <Modal title={form ? 'Change web form' : 'New web form'} onClose={onClose} wide>
      <fieldset className="mb-5">
        <legend className="text-sm font-medium text-ink-800">New leads go to these people in turn</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {options.map((o) => (
            <label key={o.value} className="flex items-center gap-2 text-sm text-ink-800">
              <input type="checkbox" checked={owners.includes(o.value)} onChange={(e) => setOwners(e.target.checked ? [...owners, o.value] : owners.filter((x) => x !== o.value))} />{o.label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-500">Choose nobody to assign each lead by hand.</p>
      </fieldset>
      <RecordForm submit={form ? 'Save' : 'Create form'} onCancel={onClose} fields={[
        { name: 'name', label: 'Title that visitors see', required: true, value: form?.name, hint: 'For example: Get a quote' },
        { name: 'intro', label: 'Text above the form', type: 'textarea', value: form?.intro },
        { name: 'thanks', label: 'Text after sending', type: 'textarea', value: form?.thanks, hint: 'Empty: "Thank you. We will get back to you soon."' },
        { name: 'source', label: 'Count leads as', type: 'select', required: true, half: true, options: choices(LEAD_SOURCES), value: form?.source ?? 'website' },
        { name: 'plan_id', label: 'Follow-up plan', type: 'select', none: 'None', half: true, options: plans.data.map((p) => ({ value: p.id, label: p.name })), value: form?.plan_id },
        ...(form ? [{ name: 'active', label: 'State', type: 'select' as const, required: true, half: true, options: [{ value: 'yes', label: 'Open' }, { value: 'no', label: 'Closed' }], value: form.active ? 'yes' : 'no' }] : []),
      ]} onSubmit={async ({ active, ...body }) => {
        const saved = await save.mutateAsync({ method: form ? 'patch' : 'post', path: `/business/lead-forms${form ? `/${form.id}` : ''}`, body: { ...body, owner_ids: owners, ...(form && { active: active === 'yes' }) } });
        onClose();
        if (!form) onCreated(saved);
      }} />
    </Modal>
  );
}

function ShareDialog({ form, onClose }: { form: LeadForm; onClose: () => void }): JSX.Element {
  const link = `${window.location.origin}/f/${form.public_key}`;
  const [copied, setCopied] = useState('');
  const field = (id: string, label: string, value: string, hint: string) => (
    <div className="mb-5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2"><Input id={id} readOnly value={value} onFocus={(e) => e.target.select()} />
        <Button variant="secondary" onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(id), () => setCopied(''))}>{copied === id ? 'Copied' : 'Copy'}</Button></div>
      <p className="mt-1 text-xs text-ink-500">{hint}</p>
    </div>
  );
  return (
    <Modal title={form.name} onClose={onClose}>
      {field('form-link', 'Link', link, 'For ads, social profiles and messages')}
      {field('form-embed', 'Code for your website', `<iframe src="${link}" title="${form.name.replace(/[<>"&]/g, '')}" style="width:100%;height:720px;border:0"></iframe>`, 'Paste it where the form should appear')}
      <a href={link} target="_blank" rel="noreferrer" className="text-sm text-royal-700 hover:underline">Open the form</a>
    </Modal>
  );
}

function Plans(): JSX.Element {
  const plans = useBusiness<FollowUpPlan[]>('/business/follow-up-plans');
  const [open, setOpen] = useState<FollowUpPlan | 'new' | null>(null);
  const add = <Button onClick={() => setOpen('new')}><Plus className="h-4 w-4" /> New plan</Button>;
  return (
    <>
      <Loaded query={plans} empty={<Empty icon={ListChecks} title="No follow-up plan yet" text="A plan says when to call or write again until someone answers, with the text ready. Nothing is sent without a person.">{add}</Empty>}>
        {(rows) => (
          <>
            <div className="mb-4 flex justify-end">{add}</div>
            <Table rows={rows} onRow={setOpen} columns={[{ label: 'Plan', cell: (p) => p.name }, { label: 'Steps', cell: (p) => p.steps.map((s) => `Day ${s.day} ${s.action}`).join(', ') }]} />
          </>
        )}
      </Loaded>
      {open && <PlanDialog plan={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PlanDialog({ plan, onClose }: { plan: FollowUpPlan | null; onClose: () => void }): JSX.Element {
  const save = useSave();
  const [steps, setSteps] = useState<PlanStep[]>(plan?.steps ?? STARTER);
  const path = `/business/follow-up-plans${plan ? `/${plan.id}` : ''}`;
  const change = (i: number, part: Partial<PlanStep>) => setSteps(steps.map((s, x) => (x === i ? { ...s, ...part } : s)));
  return (
    <Modal title={plan ? 'Change plan' : 'New follow-up plan'} onClose={onClose} wide>
      <p className="mb-4 text-sm text-ink-600">Each step puts the lead on the Today list with its text. The plan stops when someone answers. {'{{first_name}}'}, {'{{company}}'} and {'{{my_name}}'} are filled in.</p>
      <ol className="mb-4 space-y-4">
        {steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[5rem_1fr_auto] gap-3 rounded-md bg-ink-50 p-3">
            <div><Label htmlFor={`day-${i}`}>Day</Label><Input id={`day-${i}`} type="number" min={0} max={365} value={s.day} onChange={(e) => change(i, { day: Number(e.target.value) })} /></div>
            <div><Label htmlFor={`action-${i}`}>What to do</Label><select id={`action-${i}`} className={selectClass} value={s.action} onChange={(e) => change(i, { action: e.target.value as PlanStep['action'] })}>{PLAN_ACTIONS.map((a) => <option key={a} value={a}>{words(a)}</option>)}</select></div>
            <Button variant="ghost" aria-label={`Remove step ${i + 1}`} disabled={steps.length === 1} className="self-end" onClick={() => setSteps(steps.filter((_, x) => x !== i))}><Trash2 className="h-4 w-4" /></Button>
            <div className="col-span-3"><Label htmlFor={`text-${i}`}>Text or what to say</Label><textarea id={`text-${i}`} rows={3} className={selectClass} value={s.text} onChange={(e) => change(i, { text: e.target.value })} /></div>
          </li>
        ))}
      </ol>
      {steps.length < 20 && <Button variant="secondary" onClick={() => setSteps([...steps, { day: steps.at(-1)!.day + 7, action: 'call', text: '' }])}><Plus className="h-4 w-4" /> Add step</Button>}
      <div className="mt-5">
        <RecordForm submit={plan ? 'Save' : 'Create plan'} onCancel={onClose} fields={[{ name: 'name', label: 'Name of the plan', required: true, value: plan?.name }]}
          onSubmit={async (body) => { await save.mutateAsync({ method: plan ? 'patch' : 'post', path, body: { ...body, steps } }); onClose(); }} />
        {plan && <button type="button" className="mt-3 text-sm text-red-700 underline" onClick={() => window.confirm(`Delete "${plan.name}"? Leads that follow it keep their next follow-up date.`) && save.mutateAsync({ method: 'delete', path }).then(onClose)}>Delete this plan</button>}
      </div>
    </Modal>
  );
}
