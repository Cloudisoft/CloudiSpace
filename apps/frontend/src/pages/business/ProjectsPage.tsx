import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FolderKanban, Plus } from 'lucide-react';
import { PROJECT_STAGES, type Client, type Project, type ProjectStage } from '@cloudios/shared';
import { Empty, Facts, Loaded, Modal, PageHeader, RecordForm, selectClass, Status, Table, type Field } from '../../components/kit';
import { Alert, Button, Card, Input } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';
import { describeApiError } from '../../lib/apiClient';
import { day, isPast, words } from '../../lib/format';
import { TaskBoard } from './TasksPage';

const useClients = () => {
  const { hasPermission } = useAuth();
  const allowed = ['crm.view', 'crm.view_team', 'crm.view_all', 'finance.view', 'projects.view_all'].some(hasPermission);
  return (useBusiness<Client[]>('/business/clients', { page_size: 500 }, allowed).data ?? []).map((c) => ({ value: c.id, label: c.name }));
};
const projectFields = (people: Field['options'], clients: Field['options'], p?: Project): Field[] => [
  { name: 'name', label: 'Name', required: true, value: p?.name },
  { name: 'description', label: 'Description', type: 'textarea', value: p?.description },
  { name: 'client_id', label: 'Client', type: 'select', options: clients, none: 'Internal project', half: true, value: p?.client_id },
  { name: 'manager_id', label: 'Project manager', type: 'select', options: people, none: 'Nobody yet', half: true, value: p?.manager_id },
  { name: 'starts_on', label: 'Starts', type: 'date', half: true, value: p?.starts_on },
  { name: 'due_on', label: 'Due', type: 'date', half: true, value: p?.due_on },
];

export function ProjectsPage(): JSX.Element {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [adding, setAdding] = useState(false);
  const { options, nameOf } = usePeople();
  const clients = useClients();
  const projects = useBusiness<Project[]>('/business/projects', { q, stage, page_size: 500 });
  const save = useSave<Project>();
  const add = hasPermission('projects.manage') && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New project</Button>;
  return (
    <div>
      <PageHeader title="Projects">{add}</PageHeader>
      <div className="mb-4 flex flex-wrap gap-3">
        <Input type="search" aria-label="Search projects" placeholder="Search projects" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Stage" className={`${selectClass} !w-56`} value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">All stages</option>{PROJECT_STAGES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
        </select>
      </div>
      <Loaded query={projects} empty={<Empty icon={FolderKanban} title={q || stage ? 'No project matches' : 'No projects yet'} text={q || stage ? 'Change the search or the stage.' : 'Create one here, or from a won lead.'}>{!q && !stage && add}</Empty>}>
        {(rows) => (
          <Table rows={rows} onRow={(p) => navigate(`/projects/${p.id}`)} columns={[
            { label: 'Project', cell: (p) => p.name }, { label: 'Client', cell: (p) => clients.find((c) => c.value === p.client_id)?.label ?? '' }, { label: 'Stage', cell: (p) => <Status value={p.stage} /> },
            { label: 'Manager', cell: (p) => nameOf(p.manager_id) }, { label: 'Due', cell: (p) => <span className={isPast(p.due_on) && p.stage !== 'closed' ? 'text-red-700' : ''}>{day(p.due_on)}</span> },
          ]} />
        )}
      </Loaded>
      {adding && (
        <Modal title="New project" onClose={() => setAdding(false)}>
          <RecordForm submit="Create project" onCancel={() => setAdding(false)} fields={projectFields(options, clients)} onSubmit={async (body) => { const p = await save.mutateAsync({ path: '/business/projects', body }); navigate(`/projects/${p.id}`); }} />
        </Modal>
      )}
    </div>
  );
}

export function ProjectPage(): JSX.Element {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const { options, nameOf } = usePeople();
  const clients = useClients();
  const project = useBusiness<Project>(`/business/projects/${id}`);
  const members = useBusiness<{ id: string; user_id: string }[]>('/business/project-members', { project_id: id });
  const save = useSave();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = (work: Promise<unknown>) => { setError(null); work.catch((e) => setError(describeApiError(e))); };
  const canEdit = hasPermission('projects.manage');
  return (
    <Loaded query={project}>
      {(p) => (
        <div>
          <Link to="/projects" className="text-sm text-royal-700 hover:underline">All projects</Link>
          <PageHeader title={p.name}>{canEdit && <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>}</PageHeader>
          {error && <div className="mb-4" role="alert"><Alert>{error}</Alert></div>}
          <div className="mb-8 grid gap-4 lg:grid-cols-[2fr_1fr]">
            <Card>
              <div className="mb-4 max-w-xs">
                {canEdit ? (
                  <select aria-label="Stage" className={selectClass} value={p.stage} onChange={(e) => act(save.mutateAsync({ method: 'patch', path: `/business/projects/${p.id}`, body: { stage: e.target.value as ProjectStage } }))}>
                    {PROJECT_STAGES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
                  </select>
                ) : <Status value={p.stage} />}
              </div>
              <Facts items={[
                ['Client', clients.find((c) => c.value === p.client_id)?.label], ['Manager', nameOf(p.manager_id)], ['Starts', day(p.starts_on)], ['Due', day(p.due_on)], ['Description', p.description],
                ...(p.crm_lead_id ? [['Started from', <Link key="l" className="text-royal-700 hover:underline" to={`/crm/${p.crm_lead_id}`}>the CRM lead</Link>] as [string, JSX.Element]] : []),
              ]} />
            </Card>
            <Card>
              <h2 className="mb-3 text-base font-semibold text-ink-900">Team</h2>
              <ul className="mb-3 space-y-1.5 text-sm">
                {members.data?.map((m) => (
                  <li key={m.id} className="flex justify-between">{nameOf(m.user_id)}{canEdit && <button type="button" className="text-xs text-ink-500 underline" onClick={() => act(save.mutateAsync({ method: 'delete', path: `/business/project-members/${m.id}` }))}>Remove</button>}</li>
                ))}
                {members.data?.length === 0 && <li className="text-ink-500">Nobody added yet. Members see every task of the project.</li>}
              </ul>
              {canEdit && (
                <select aria-label="Add a team member" className={selectClass} value="" onChange={(e) => act(save.mutateAsync({ path: '/business/project-members', body: { project_id: p.id, user_id: e.target.value } }))}>
                  <option value="">Add someone…</option>
                  {options.filter((o) => !members.data?.some((m) => m.user_id === o.value)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              )}
            </Card>
          </div>
          <TaskBoard title="Tasks" projectId={p.id} />
          {editing && (
            <Modal title="Edit project" onClose={() => setEditing(false)}>
              <RecordForm submit="Save" onCancel={() => setEditing(false)} fields={projectFields(options, clients, p)} onSubmit={async (body) => { await save.mutateAsync({ method: 'patch', path: `/business/projects/${p.id}`, body }); setEditing(false); }} />
            </Modal>
          )}
        </div>
      )}
    </Loaded>
  );
}
