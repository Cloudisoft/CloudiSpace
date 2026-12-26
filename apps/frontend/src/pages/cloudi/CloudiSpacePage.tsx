import { useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bot, Copy, FileText, ShieldCheck } from 'lucide-react';
import { AGENT_STATUSES, type CloudiAgent, type CloudiAgentVersion, type CloudiApproval, type CloudiModel, type CloudiOutput, type CloudiOverview, type CloudiRun, type CloudiStep, type CloudiTool } from '@cloudios/shared';
import { choices, Empty, Facts, Loaded, Modal, PageHeader, RecordForm, selectClass, Stat, Status, Table, Tabs } from '../../components/kit';
import { Alert, Button, Card, Input, Label } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';
import { api, describeApiError } from '../../lib/apiClient';
import { dateTime, usd, words } from '../../lib/format';
import { ApprovalCard } from './ApprovalCard';
import { ModelText } from './CloudiChat';

export function CloudiSpacePage(): JSX.Element {
  const { tab = 'overview' } = useParams();
  const navigate = useNavigate();
  const manage = useAuth().hasPermission('cloudi.manage');
  const tabs = [
    { id: 'overview', label: 'Overview' }, { id: 'approvals', label: 'Approvals' }, { id: 'growth', label: 'Growth plan' }, { id: 'drafts', label: 'Drafts' }, { id: 'runs', label: 'Activity' }, { id: 'agents', label: 'Agents' },
    ...(manage ? [{ id: 'settings', label: 'Models and budget' }] : []),
  ];
  const current = tabs.some((t) => t.id === tab) ? tab : 'overview';
  return (
    <div>
      <PageHeader title="AI agents" note="What your agents may do, what they did and what it cost." />
      <Tabs tabs={tabs} current={current} onChange={(t) => navigate(t === 'overview' ? '/cloudispace' : `/cloudispace/${t}`)} />
      {current === 'overview' && <Overview />}
      {current === 'approvals' && <Approvals />}
      {current === 'growth' && <Growth />}
      {current === 'drafts' && <Drafts />}
      {current === 'runs' && <Runs />}
      {current === 'agents' && <Agents manage={manage} />}
      {current === 'settings' && <Settings />}
    </div>
  );
}

function Overview(): JSX.Element {
  const overview = useBusiness<CloudiOverview>('/cloudi/overview');
  const manage = useAuth().hasPermission('cloudi.manage');
  return (
    <Loaded query={overview}>
      {(o) => (
        <div className="space-y-6">
          {!o.providers.anthropic && !o.providers.openai && <Alert variant="info">Cloudi can't answer yet: no AI provider key is set on the server.{manage && ' Set ANTHROPIC_API_KEY or OPENAI_API_KEY there, then add the model under Models and budget.'}</Alert>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Spent this month" value={usd(o.month_cost_usd)} note={`Limit ${usd(o.monthly_budget_usd)}`} bad={o.month_cost_usd >= o.monthly_budget_usd} />
            <Stat label="Runs in 30 days" value={o.usage.runs} note={`${o.usage.failed} failed, ${o.usage.running} running`} />
            <Stat label="Waiting for approval" value={o.pending_approvals} />
            <Stat label="Rated answers" value={`${o.usage.rated_good} good, ${o.usage.rated_bad} bad`} />
          </div>
          <section>
            <h2 className="mb-3 text-base font-semibold text-ink-900">Agents in the last 30 days</h2>
            {o.usage.by_agent.length === 0 ? <p className="text-sm text-ink-500">No runs yet.</p> : (
              <Table rows={o.usage.by_agent.map((a) => ({ ...a, id: a.agent }))} columns={[{ label: 'Agent', cell: (a) => a.agent }, { label: 'Runs', right: true, cell: (a) => a.runs }, { label: 'Failed', right: true, cell: (a) => a.failed }, { label: 'Average time', right: true, cell: (a) => (a.avg_seconds === null ? '' : `${Math.round(a.avg_seconds)} s`) }, { label: 'Cost', right: true, cell: (a) => usd(a.cost_usd) }]} />
            )}
          </section>
        </div>
      )}
    </Loaded>
  );
}

function Approvals(): JSX.Element {
  const [pending, setPending] = useState(true);
  const list = useBusiness<CloudiApproval[]>('/cloudi/approvals', { status: pending ? 'pending' : 'running,done,rejected,failed' });
  return (
    <div>
      <select aria-label="Show" className={`${selectClass} mb-4 !w-44`} value={String(pending)} onChange={(e) => setPending(e.target.value === 'true')}><option value="true">To decide</option><option value="false">Decided</option></select>
      <Loaded query={list} empty={<Empty icon={ShieldCheck} title={pending ? 'Nothing to approve' : 'Nothing decided yet'} text="When an agent wants to change something, it waits here until you decide." />}>
        {(rows) => <div className="grid gap-3 lg:grid-cols-2">{rows.map((a) => <ApprovalCard key={a.id} approval={a} />)}</div>}
      </Loaded>
    </div>
  );
}

function Growth(): JSX.Element {
  const save = useSave<{ run_id: string }>();
  const [, setParams] = useSearchParams();
  const runs = useBusiness<CloudiRun[]>('/cloudi/runs', { workflow: 'growth_plan', page_size: 50 });
  const plans = { ...runs, data: runs.data?.filter((r) => !r.parent_run_id) };
  return (
    <div className="space-y-6">
      <Card>
        <p className="mb-4 max-w-2xl text-sm text-ink-600">Sales, delivery and finance agents each check your real numbers. A strategist then turns their findings into a plan. It uses your data only, and says what is missing. This takes a few minutes and costs money.</p>
        <RecordForm submit="Create plan" fields={[{ name: 'goal', label: 'Your goal', required: true, value: 'Reach $30,000 collected revenue per month' }]} onSubmit={async (body) => { const { run_id } = await save.mutateAsync({ path: '/cloudi/workflows/growth-plan', body }); setParams({ run: run_id }); }} />
      </Card>
      <Loaded query={plans} empty={<p className="text-sm text-ink-500">No plans yet.</p>}>{(rows) => <RunTable rows={rows} />}</Loaded>
    </div>
  );
}

function RunTable({ rows }: { rows: CloudiRun[] }): JSX.Element {
  const [params, setParams] = useSearchParams();
  const { nameOf } = usePeople();
  const openId = params.get('run');
  return (
    <>
      <Table rows={rows} onRow={(r) => setParams({ run: r.id })} columns={[
        { label: 'Request', cell: (r) => <span className="line-clamp-1">{r.input}</span> }, { label: 'Agent', cell: (r) => r.label }, { label: 'By', cell: (r) => nameOf(r.requested_by) }, { label: 'Status', cell: (r) => <Status value={r.status} /> }, { label: 'Started', cell: (r) => dateTime(r.created_at) }, { label: 'Cost', right: true, cell: (r) => usd(r.cost_usd) },
      ]} />
      {openId && <RunDialog id={openId} onClose={() => setParams({})} />}
    </>
  );
}

function RunDialog({ id, onClose }: { id: string; onClose: () => void }): JSX.Element {
  const { me } = useAuth();
  const [shown, setShown] = useState(id);
  const save = useSave();
  const live = (run?: CloudiRun) => (run?.status === 'running' ? 2000 : false);
  const run = useQuery({ queryKey: ['business', 'cloudi', 'run', shown], queryFn: () => api.get<CloudiRun>(`/cloudi/runs/${shown}`), refetchInterval: (q) => live(q.state.data) });
  const details = useQuery({
    queryKey: ['business', 'cloudi', 'run-details', shown],
    queryFn: async () => ({ steps: await api.get<CloudiStep[]>(`/cloudi/steps?run_id=${shown}&page_size=200`), children: await api.get<CloudiRun[]>(`/cloudi/runs?parent_run_id=${shown}`) }),
    refetchInterval: live(run.data),
  });
  return (
    <Modal title="What happened" onClose={onClose} wide>
      <Loaded query={run}>
        {(r) => (
          <div className="space-y-5">
            {shown !== id && <button type="button" className="text-sm text-royal-700 hover:underline" onClick={() => setShown(id)}>Back to the whole run</button>}
            <Facts items={[['Request', r.input], ['Status', <Status key="s" value={r.status} />], ['Agent', r.label], ['Model', r.model], ['Cost', usd(r.cost_usd)], ['Tokens', `${r.input_tokens.toLocaleString()} in, ${r.output_tokens.toLocaleString()} out`]]} />
            {r.status === 'running' && r.requested_by === me?.user.id && <Button variant="secondary" onClick={() => void save.mutateAsync({ path: `/cloudi/runs/${r.id}/cancel` }).catch(() => undefined)}>Stop</Button>}
            {r.error && <Alert>{r.error}</Alert>}
            {r.output && <section><h3 className="mb-2 text-sm font-semibold">Answer</h3><ModelText text={r.output} /></section>}
            {(details.data?.children.length ?? 0) > 0 && (
              <section><h3 className="mb-2 text-sm font-semibold">Agents involved</h3><Table rows={details.data!.children} onRow={(c) => setShown(c.id)} columns={[{ label: 'Agent', cell: (c) => c.label }, { label: 'Status', cell: (c) => <Status value={c.status} /> }, { label: 'Cost', right: true, cell: (c) => usd(c.cost_usd) }]} /></section>
            )}
            {(details.data?.steps.length ?? 0) > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold">Steps</h3>
                <ol className="space-y-2">
                  {details.data!.steps.map((s) => (
                    <li key={s.id} className="rounded-md border border-ink-200 px-3 py-2 text-sm">
                      <details>
                        <summary className="cursor-pointer">{s.kind === 'model' ? 'Thinking' : words(s.name)} <span className="text-xs text-ink-500">{(s.duration_ms / 1000).toFixed(1)} s{s.cost_usd > 0 && `, ${usd(s.cost_usd)}`}</span>{!s.ok && <span className="text-red-700"> {s.error ?? 'failed'}</span>}</summary>
                        <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-ink-50 p-2 text-xs">{JSON.stringify({ input: s.input, output: s.output }, null, 2)}</pre>
                      </details>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )}
      </Loaded>
    </Modal>
  );
}

function Runs(): JSX.Element {
  const runs = useBusiness<CloudiRun[]>('/cloudi/runs', { page_size: 100 });
  return <Loaded query={runs} empty={<Empty icon={Bot} title="No activity yet" text="Every question and every step of an agent is recorded here." />}>{(rows) => <RunTable rows={rows} />}</Loaded>;
}

function Drafts(): JSX.Element {
  const list = useBusiness<CloudiOutput[]>('/cloudi/outputs', { page_size: 100 });
  const [open, setOpen] = useState<CloudiOutput | null>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <Loaded query={list} empty={<Empty icon={FileText} title="No drafts yet" text="Emails, proposals and plans that Cloudi writes are kept here. Nothing is sent or published by itself." />}>
        {(rows) => <Table rows={rows} onRow={(o) => { setCopied(false); setOpen(o); }} columns={[{ label: 'Title', cell: (o) => o.title }, { label: 'Kind', cell: (o) => words(o.kind) }, { label: 'Written', cell: (o) => dateTime(o.created_at) }]} />}
      </Loaded>
      {open && (
        <Modal title={open.title} onClose={() => setOpen(null)} wide>
          <div className="mb-4 flex justify-end"><Button variant="secondary" onClick={() => void navigator.clipboard.writeText(open.body).then(() => setCopied(true))}><Copy className="h-4 w-4" /> {copied ? 'Copied' : 'Copy text'}</Button></div>
          <ModelText text={open.body} />
        </Modal>
      )}
    </div>
  );
}

function Agents({ manage }: { manage: boolean }): JSX.Element {
  const agents = useBusiness<CloudiAgent[]>('/cloudi/agents');
  const [openId, setOpenId] = useState<string | null>(null);
  const open = agents.data?.find((a) => a.id === openId);
  return (
    <div>
      <Loaded query={agents} empty={<Empty icon={Bot} title="No agents" text="Agents show up here." />}>
        {(rows) => <Table rows={rows} onRow={manage ? (a) => setOpenId(a.id) : undefined} columns={[{ label: 'Agent', cell: (a) => a.name }, { label: 'What it does', cell: (a) => a.description }, { label: 'Status', cell: (a) => <Status value={a.status} /> }]} />}
      </Loaded>
      {open && <AgentDialog agent={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

const LEVELS = ['Answers only', 'Reads and recommends', 'Also writes drafts', 'Also acts, after approval', 'Low-risk actions without approval'];

function AgentDialog({ agent, onClose }: { agent: CloudiAgent; onClose: () => void }): JSX.Element {
  const versions = useBusiness<CloudiAgentVersion[]>('/cloudi/agent-versions', { agent_id: agent.id, page_size: 100 });
  const save = useSave();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (body: unknown) => { setError(null); save.mutateAsync({ method: 'patch', path: `/cloudi/agents/${agent.id}`, body }).catch((e) => setError(describeApiError(e))); };
  return (
    <Modal title={agent.name} onClose={onClose} wide>
      {error && <div className="mb-4" role="alert"><Alert>{error}</Alert></div>}
      <Loaded query={versions}>
        {(rows) => {
          const current = rows.find((v) => v.id === agent.current_version_id);
          if (editing || !current) return <VersionForm agent={agent} from={current} onDone={() => setEditing(false)} />;
          return (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="w-48"><Label htmlFor="agent-status">Status</Label><select id="agent-status" className={selectClass} value={agent.status} onChange={(e) => patch({ status: e.target.value })}>{choices(AGENT_STATUSES).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
                <Button onClick={() => setEditing(true)}>Change</Button>
              </div>
              <Facts items={[
                ['Autonomy', LEVELS[current.autonomy_level]], ['Most it may cost per run', usd(current.max_cost_usd)], ['Steps and time', `${current.max_steps} steps, ${current.max_retries} retries, ${current.timeout_seconds} seconds`], ['Tools', current.tools.map(words).join(', ')], ['Instructions', current.instructions],
              ]} />
              <section>
                <h3 className="mb-2 text-sm font-semibold">Versions</h3>
                <Table rows={rows} columns={[{ label: 'Version', cell: (v) => v.version }, { label: 'Note', cell: (v) => v.note }, { label: 'Saved', cell: (v) => dateTime(v.created_at) }, { label: 'Use', right: true, cell: (v) => (v.id === current.id ? 'In use' : <Button variant="ghost" onClick={() => patch({ current_version_id: v.id })}>Use this version</Button>) }]} />
              </section>
            </div>
          );
        }}
      </Loaded>
    </Modal>
  );
}

function VersionForm({ agent, from, onDone }: { agent: CloudiAgent; from?: CloudiAgentVersion; onDone: () => void }): JSX.Element {
  const tools = useBusiness<CloudiTool[]>('/cloudi/tools');
  const models = useBusiness<CloudiModel[]>('/cloudi/models');
  const save = useSave();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    instructions: from?.instructions ?? '', tools: from?.tools ?? [], model_id: from?.model_id ?? '', autonomy_level: from?.autonomy_level ?? 1, note: '',
    max_cost_usd: from?.max_cost_usd ?? 0.5, max_steps: from?.max_steps ?? 10, timeout_seconds: from?.timeout_seconds ?? 180, max_retries: from?.max_retries ?? 2,
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const number = (key: 'max_cost_usd' | 'max_steps' | 'timeout_seconds' | 'max_retries', label: string) => (
    <div><Label htmlFor={`v-${key}`}>{label}</Label><Input id={`v-${key}`} type="number" step="any" min={0} required value={form[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /></div>
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await save.mutateAsync({ path: `/cloudi/agents/${agent.id}/versions`, body: { ...form, model_id: form.model_id || null } });
      onDone();
    } catch (err) {
      setError(describeApiError(err));
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div><Label htmlFor="v-instructions">Instructions</Label><textarea id="v-instructions" rows={10} required className={selectClass} value={form.instructions} onChange={(e) => set({ instructions: e.target.value })} /></div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-700">Tools</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {tools.data?.map((t) => (
            <label key={t.name} className="flex gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={form.tools.includes(t.name)} onChange={(e) => set({ tools: e.target.checked ? [...form.tools, t.name] : form.tools.filter((x) => x !== t.name) })} /><span>{words(t.name)}<span className="block text-xs text-ink-500">{t.risk === 'read' ? 'Reads' : t.risk === 'draft' ? 'Writes a draft' : 'Changes records'}</span></span></label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label htmlFor="v-level">Autonomy</Label><select id="v-level" className={selectClass} value={form.autonomy_level} onChange={(e) => set({ autonomy_level: Number(e.target.value) })}>{LEVELS.map((l, i) => <option key={l} value={i}>{i}: {l}</option>)}</select></div>
        <div><Label htmlFor="v-model">Model</Label><select id="v-model" className={selectClass} value={form.model_id} onChange={(e) => set({ model_id: e.target.value })}><option value="">The default model</option>{models.data?.map((m) => <option key={m.id} value={m.id}>{m.model}</option>)}</select></div>
        {number('max_cost_usd', 'Most it may cost per run, in USD')}{number('max_steps', 'Most steps')}{number('timeout_seconds', 'Time limit in seconds')}{number('max_retries', 'Retries when the AI provider fails')}
      </div>
      <div><Label htmlFor="v-note">What changed (optional)</Label><Input id="v-note" value={form.note} onChange={(e) => set({ note: e.target.value })} /></div>
      {error && <div role="alert"><Alert>{error}</Alert></div>}
      <div className="flex justify-end gap-2">{from && <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>}<Button type="submit" disabled={save.isPending}>Save as new version</Button></div>
    </form>
  );
}

function Settings(): JSX.Element {
  const models = useBusiness<CloudiModel[]>('/cloudi/models');
  const overview = useBusiness<CloudiOverview>('/cloudi/overview');
  const save = useSave();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState(false);
  const act = (work: Promise<unknown>) => { setError(null); work.catch((e) => setError(describeApiError(e))); };
  return (
    <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
      <section>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-semibold text-ink-900">Models</h2><Button variant="secondary" onClick={() => setAdding(true)}>Add model</Button></div>
        {error && <div className="mb-3" role="alert"><Alert>{error}</Alert></div>}
        <Loaded query={models} empty={<p className="text-sm text-ink-500">No model yet. Add one with its prices from your provider's price list, so costs are counted correctly.</p>}>
          {(rows) => <Table rows={rows} columns={[
            { label: 'Model', cell: (m) => m.model }, { label: 'Provider', cell: (m) => <>{words(m.provider)}{overview.data && !overview.data.providers[m.provider] && <span className="block text-xs text-red-700">No key on the server</span>}</> },
            { label: 'USD per million tokens', right: true, cell: (m) => `${m.input_usd_per_mtok} in, ${m.output_usd_per_mtok} out` },
            { label: 'Actions', right: true, cell: (m) => <span className="flex items-center justify-end gap-2">{m.is_default ? 'Default' : <Button variant="ghost" onClick={() => act(save.mutateAsync({ method: 'patch', path: `/cloudi/models/${m.id}`, body: { is_default: true } }))}>Make default</Button>}<Button variant="ghost" onClick={() => window.confirm(`Remove ${m.model}?`) && act(save.mutateAsync({ method: 'delete', path: `/cloudi/models/${m.id}` }))}>Remove</Button></span> },
          ]} />}
        </Loaded>
      </section>
      <section>
        <h2 className="mb-3 text-base font-semibold text-ink-900">Budget</h2>
        <Card><Loaded query={overview}>{(o) => (
          <>
            <RecordForm key={o.monthly_budget_usd} submit="Save" fields={[{ name: 'monthly_budget_usd', label: 'Most to spend per month, in USD', type: 'number', required: true, value: o.monthly_budget_usd, hint: `Spent so far: ${usd(o.month_cost_usd)}. When the limit is reached, agents stop until next month.` }]} onSubmit={async (body) => { await save.mutateAsync({ method: 'put', path: '/cloudi/settings', body }); setSaved(true); }} />
            {saved && <p className="mt-2 text-sm text-green-700" role="status">Saved.</p>}
          </>
        )}</Loaded></Card>
      </section>
      {adding && (
        <Modal title="Add model" onClose={() => setAdding(false)}>
          <RecordForm submit="Add" onCancel={() => setAdding(false)} fields={[
            { name: 'provider', label: 'Provider', type: 'select', required: true, options: [{ value: 'anthropic', label: 'Anthropic' }, { value: 'openai', label: 'OpenAI' }], value: 'anthropic' }, { name: 'model', label: 'Model ID', required: true, hint: "Exactly as in the provider's documentation" },
            { name: 'input_usd_per_mtok', label: 'USD per million input tokens', type: 'number', required: true, half: true }, { name: 'output_usd_per_mtok', label: 'USD per million output tokens', type: 'number', required: true, half: true },
          ]} onSubmit={async (body) => { await save.mutateAsync({ path: '/cloudi/models', body }); setAdding(false); }} />
        </Modal>
      )}
    </div>
  );
}
