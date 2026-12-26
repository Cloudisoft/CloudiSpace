import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ListTodo, Plus, Trash2 } from 'lucide-react';
import { TASK_PRIORITIES, TASK_STATUSES, type Project, type Task, type TaskStatus } from '@cloudios/shared';
import { choices, Empty, Facts, Loaded, Modal, PageHeader, RecordForm, selectClass, Status, Table, Tabs, useTab, type Field } from '../../components/kit';
import { Alert, Button, Input } from '../../components/ui';
import { TaskUpdates } from '../../components/TaskUpdates';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';
import { api, describeApiError } from '../../lib/apiClient';
import { day, isPast, words } from '../../lib/format';

const taskFields = (people: Field['options'], projects: Field['options'], canAssign: boolean, me: string | undefined, task?: Task): Field[] => [
  { name: 'title', label: 'Task', required: true, value: task?.title },
  { name: 'description', label: 'Description', type: 'textarea', value: task?.description },
  // An existing task changes hands with "Assign" or "Hand over" instead.
  ...(task ? [] : [canAssign
    ? { name: 'assignee_id', label: 'Assigned to', type: 'select' as const, options: people, none: 'Nobody yet', half: true }
    : { name: 'assignee_id', label: 'Assigned to', type: 'select' as const, options: people?.filter((p) => p.value === me), none: 'Nobody yet', half: true, value: me }]),
  { name: 'project_id', label: 'Project', type: 'select', options: projects, none: 'No project', half: true, value: task?.project_id },
  { name: 'due_on', label: 'Due', type: 'date', half: true, value: task?.due_on },
  { name: 'priority', label: 'Priority', type: 'select', required: true, options: choices(TASK_PRIORITIES), half: true, value: task?.priority ?? 'normal' },
  { name: 'estimate_hours', label: 'Estimated hours', type: 'number', half: true, value: task?.estimate_hours },
  { name: 'reviewer_id', label: 'Reviewer', type: 'select', options: people, none: 'No review needed', half: true, value: task?.reviewer_id, hint: 'Only the reviewer or a global admin can then complete it' },
];

export function TasksPage(): JSX.Element {
  return (
    <div>
      <TaskBoard title="Tasks" />
    </div>
  );
}

/** Used for all tasks and, with a project, for the tasks of that project. */
export function TaskBoard({ title, projectId, canAdd = true }: { title: string; projectId?: string; canAdd?: boolean }): JSX.Element {
  const { hasPermission, me } = useAuth();
  const userId = me?.user.id;
  const [params, setParams] = useSearchParams();
  const openId = params.get('task');
  const [view, setView] = useTab(['board', 'list', 'done'] as const, 'view');
  const [q, setQ] = useState('');
  const wide = hasPermission('tasks.view_all') || hasPermission('tasks.view_team');
  const [who, setWho] = useState('');
  const [adding, setAdding] = useState(false);
  const { options, taskOptions, nameOf } = usePeople();
  const save = useSave();
  const [error, setError] = useState<string | null>(null);
  const [blocking, setBlocking] = useState<Task | null>(null);
  const open = TASK_STATUSES.filter((s) => s !== 'completed');
  const tasks = useBusiness<Task[]>('/business/tasks', { q, assignee_id: who, project_id: projectId, status: view === 'done' ? 'completed' : open.join(','), page_size: 500 });
  const projects = useBusiness<Project[]>('/business/projects', { page_size: 500 }, hasPermission('projects.view') || hasPermission('projects.view_all'));
  const projectOptions = (projects.data ?? []).map((p) => ({ value: p.id, label: p.name }));
  const addable = (projects.data ?? []).filter((p) => p.may_add_tasks).map((p) => ({ value: p.id, label: p.name }));
  const show = (id: string | null) => setParams((old) => { const next = new URLSearchParams(old); if (id) next.set('task', id); else next.delete('task'); return next; }, { replace: true });

  const move = async (task: Task, status: TaskStatus) => {
    setError(null);
    if (status === task.status) return;
    if (status === 'blocked') return setBlocking(task);
    await save.mutateAsync({ method: 'patch', path: `/business/tasks/${task.id}`, body: { status } }).catch((e) => setError(`${task.title}: ${describeApiError(e)}`));
  };
  const statusPicker = (task: Task) => !task.may_edit ? <Status value={task.status} /> : (
    <select aria-label={`Status of ${task.title}`} className="mt-2 w-full rounded border border-ink-200 bg-white px-1.5 py-1 text-xs text-ink-700" value={task.status} onChange={(e) => void move(task, e.target.value as TaskStatus)}>
      {TASK_STATUSES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
    </select>
  );
  const add = canAdd && hasPermission('tasks.create') && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New task</Button>;

  return (
    <div>
      {projectId ? <div className="mb-4 flex items-center justify-between"><h2 className="text-base font-semibold text-ink-900">{title}</h2>{add}</div> : <PageHeader title={title}>{add}</PageHeader>}
      <div className="mb-4 flex flex-wrap gap-3">
        <Input type="search" aria-label="Search tasks" placeholder="Search tasks" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
        {wide && (
          <select aria-label="Assigned to" className={`${selectClass} !w-52`} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone</option>{userId && <option value={userId}>Me</option>}<option value="null">Not assigned</option>
            {options.filter((o) => o.value !== userId).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
      </div>
      <Tabs tabs={[{ id: 'board', label: 'Board' }, { id: 'list', label: 'List' }, { id: 'done', label: 'Completed' }]} current={view} onChange={setView} />
      {error && <div className="mb-4" role="alert"><Alert>{error}</Alert></div>}
      <Loaded query={tasks} empty={<Empty icon={ListTodo} title={q || who ? 'No task matches' : view === 'done' ? 'Nothing completed yet' : 'No open tasks'} text={q || who ? 'Change the search or the person.' : 'Tasks you may see show up here.'}>{!q && !who && view !== 'done' && add}</Empty>}>
        {(rows) => view === 'board' ? (
          <div className="flex gap-3 overflow-x-auto pb-4">
            {open.map((status) => {
              const cards = rows.filter((t) => t.status === status);
              return (
                <section key={status} aria-label={words(status)} className="w-60 flex-shrink-0 rounded-lg bg-ink-100 p-2" onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { const task = rows.find((t) => t.id === e.dataTransfer.getData('text/plain')); if (task) void move(task, status); }}>
                  <div className="flex items-baseline justify-between px-1 pb-2 pt-1"><h3 className="text-sm font-medium text-ink-800">{words(status)}</h3><span className="text-xs text-ink-500">{cards.length}</span></div>
                  <ul className="min-h-16 space-y-2">
                    {cards.map((t) => (
                      <li key={t.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)} className="rounded-md border border-ink-200 bg-white p-3 shadow-sm">
                        <button type="button" className="block w-full text-left text-sm font-medium text-ink-900 hover:underline" onClick={() => show(t.id)}>{t.title}</button>
                        <p className="mt-1 text-xs text-ink-500">{nameOf(t.assignee_id) ?? 'Not assigned'}</p>
                        <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                          <span className={isPast(t.due_on) ? 'text-red-700' : 'text-ink-500'}>{t.due_on ? `Due ${day(t.due_on)}` : ''}</span>
                          {t.priority !== 'normal' && <Status value={t.priority} />}
                        </div>
                        {t.blocked_reason && <p className="mt-1 text-xs text-red-700">{t.blocked_reason}</p>}
                        {statusPicker(t)}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <Table rows={rows} onRow={(t) => show(t.id)} columns={[
            { label: 'Task', cell: (t) => t.title }, { label: 'Status', cell: (t) => <Status value={t.status} /> }, { label: 'Assigned to', cell: (t) => nameOf(t.assignee_id) ?? 'Not assigned' },
            { label: 'Project', cell: (t) => projectOptions.find((p) => p.value === t.project_id)?.label ?? '' },
            { label: view === 'done' ? 'Completed' : 'Due', cell: (t) => (view === 'done' ? day(t.completed_at) : <span className={isPast(t.due_on) ? 'text-red-700' : ''}>{day(t.due_on)}</span>) },
            { label: 'Hours', right: true, cell: (t) => `${t.actual_hours}${t.estimate_hours !== null ? ` of ${t.estimate_hours}` : ''}` },
          ]} />
        )}
      </Loaded>
      {adding && (
        <Modal title="New task" onClose={() => setAdding(false)}>
          <RecordForm submit="Create task" onCancel={() => setAdding(false)} fields={taskFields(taskOptions, addable, hasPermission('tasks.assign'), userId).map((f) => (f.name === 'project_id' && projectId ? { ...f, value: projectId } : f))}
            onSubmit={async (body) => { await save.mutateAsync({ path: '/business/tasks', body }); setAdding(false); }} />
        </Modal>
      )}
      {blocking && (
        <Modal title={`What blocks "${blocking.title}"?`} onClose={() => setBlocking(null)}>
          <RecordForm submit="Mark as blocked" onCancel={() => setBlocking(null)} fields={[{ name: 'blocked_reason', label: 'Reason', type: 'textarea', required: true }]}
            onSubmit={async (body) => { await save.mutateAsync({ method: 'patch', path: `/business/tasks/${blocking.id}`, body: { ...body, status: 'blocked' } }); setBlocking(null); }} />
        </Modal>
      )}
      {openId && <TaskDialog id={openId} onClose={() => show(null)} projects={projectOptions} />}
    </div>
  );
}

function TaskDialog({ id, onClose, projects }: { id: string; onClose: () => void; projects: { value: string; label: string }[] }): JSX.Element {
  const { hasPermission, me } = useAuth();
  const { taskOptions, nameOf } = usePeople();
  const task = useBusiness<Task>(`/business/tasks/${id}`);
  const links = useBusiness<{ id: string; depends_on_id: string }[]>('/business/task-dependencies', { task_id: id });
  const siblings = useBusiness<Task[]>('/business/tasks', { project_id: task.data?.project_id, page_size: 500 }, Boolean(task.data));
  const save = useSave();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [item, setItem] = useState('');
  const [error, setError] = useState<string | null>(null);
  const patch = (body: unknown) => save.mutateAsync({ method: 'patch', path: `/business/tasks/${id}`, body });
  const act = (work: Promise<unknown>) => { setError(null); work.catch((e) => setError(describeApiError(e))); };
  // Ticks show at once, while they are being saved.
  const saving = save.isPending ? (save.variables?.body as Partial<Task> | undefined)?.checklist : undefined;
  const canAssign = hasPermission('tasks.assign') && Boolean(task.data?.may_comment);
  const titleOf = (taskId: string) => siblings.data?.find((t) => t.id === taskId)?.title ?? 'Another task';

  return (
    <Modal title="Task" onClose={onClose} wide>
      <Loaded query={task}>
        {(t) => moving ? (
          <RecordForm submit={canAssign ? 'Save' : 'Hand over'} onCancel={() => setMoving(false)} fields={[
            { name: 'person_id', label: canAssign ? `Assign "${t.title}" to` : `Hand over "${t.title}" to`, type: 'select', required: !canAssign, options: taskOptions.filter((o) => canAssign || o.value !== t.assignee_id), none: canAssign ? 'Nobody, back to the backlog' : 'Choose a person', value: canAssign ? t.assignee_id : undefined },
            { name: 'reason', label: 'Reason', type: 'textarea', required: !canAssign, hint: 'Everyone on this task can read it' },
          ]} onSubmit={async (body) => {
            await save.mutateAsync({ path: `/business/tasks/${id}/assign`, body });
            // It can be out of sight now that someone else has it.
            if (await api.get(`/business/tasks/${id}`).catch(() => null)) setMoving(false); else onClose();
          }} />
        ) : editing ? (
          <RecordForm submit="Save" onCancel={() => setEditing(false)} fields={taskFields(taskOptions, projects, canAssign, me?.user.id, t)} onSubmit={async (body) => { await patch(body); setEditing(false); }} />
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="text-lg font-semibold">{t.title}</h3><div className="mt-1 flex gap-2"><Status value={t.status} /><Status value={t.priority} /></div></div>
              <div className="flex gap-2">
                {t.may_edit && t.status !== 'completed' && <Button onClick={() => act(patch({ status: 'completed' }))} disabled={save.isPending}>Complete</Button>}
                {t.may_edit && t.status !== 'completed' && (canAssign || (hasPermission('tasks.transfer') && t.assignee_id === me?.user.id)) && <Button variant="secondary" onClick={() => setMoving(true)}>{canAssign ? (t.assignee_id ? 'Reassign' : 'Assign') : 'Hand over'}</Button>}
                {t.may_edit && (canAssign || t.created_by === me?.user.id) && <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>}
                {canAssign && t.may_edit && <Button variant="ghost" aria-label="Delete task" onClick={() => window.confirm(`Delete "${t.title}" for good?`) && act(save.mutateAsync({ method: 'delete', path: `/business/tasks/${id}` }).then(onClose))}><Trash2 className="h-4 w-4" /></Button>}
              </div>
            </div>
            {error && <div role="alert"><Alert>{error}</Alert></div>}
            <Facts items={[
              ['Assigned to', nameOf(t.assignee_id)], ['Reviewer', nameOf(t.reviewer_id)], ['Due', day(t.due_on)], ['Project', projects.find((p) => p.value === t.project_id)?.label],
              ['Description', t.description], ...(t.blocked_reason ? [['Blocked by', t.blocked_reason] as [string, string]] : []),
            ]} />
            <TaskUpdates task={t} canAssign={canAssign} nameOf={nameOf} />
            <section>
              <h4 className="mb-2 text-sm font-semibold">Checklist</h4>
              <ul className="space-y-1.5">
                {(saving ?? t.checklist).map((c, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm">
                    <label className="flex flex-1 items-center gap-2"><input type="checkbox" className="h-4 w-4 rounded border-ink-300" checked={c.done} disabled={!t.may_edit} onChange={() => act(patch({ checklist: t.checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) }))} />{c.text}</label>
                    {t.may_edit && <button type="button" aria-label={`Remove ${c.text}`} className="p-1 text-ink-400 hover:text-red-700" onClick={() => act(patch({ checklist: t.checklist.filter((_, j) => j !== i) }))}><Trash2 className="h-3.5 w-3.5" /></button>}
                  </li>
                ))}
              </ul>
              {t.may_edit && <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (item.trim()) { act(patch({ checklist: [...t.checklist, { text: item.trim(), done: false }] })); setItem(''); } }}>
                <Input aria-label="New checklist item" placeholder="Add an item" value={item} onChange={(e) => setItem(e.target.value)} /><Button type="submit" variant="secondary">Add</Button>
              </form>}
            </section>
            {(canAssign || (links.data?.length ?? 0) > 0) && (
              <section>
                <h4 className="mb-2 text-sm font-semibold">Has to wait for</h4>
                <ul className="mb-2 space-y-1 text-sm">
                  {links.data?.map((l) => (
                    <li key={l.id} className="flex items-center justify-between">{titleOf(l.depends_on_id)}{canAssign && <button type="button" className="text-xs text-ink-500 underline" onClick={() => act(save.mutateAsync({ method: 'delete', path: `/business/task-dependencies/${l.id}` }))}>Remove</button>}</li>
                  ))}
                </ul>
                {canAssign && (
                  <select aria-label="Add a task it waits for" className={selectClass} value="" onChange={(e) => act(save.mutateAsync({ path: '/business/task-dependencies', body: { task_id: id, depends_on_id: e.target.value } }))}>
                    <option value="">Add a task…</option>
                    {siblings.data?.filter((s) => s.id !== id && !links.data?.some((l) => l.depends_on_id === s.id)).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                  </select>
                )}
              </section>
            )}
            <section>
              <h4 className="mb-2 text-sm font-semibold">Work done</h4>
              {!t.may_edit ? <Facts items={[['Hours spent', t.actual_hours], ['Result or link', t.evidence]]} /> : <RecordForm key={`${t.actual_hours}${t.evidence}`} submit="Save" fields={[
                { name: 'actual_hours', label: 'Hours spent', type: 'number', required: true, half: true, value: t.actual_hours, hint: t.estimate_hours !== null ? `Estimated: ${t.estimate_hours}` : undefined },
                { name: 'evidence', label: 'Result or link', half: true, value: t.evidence },
              ]} onSubmit={patch} />}
            </section>
          </div>
        )}
      </Loaded>
    </Modal>
  );
}
