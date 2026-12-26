import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Paperclip, X } from 'lucide-react';
import { TASK_STATUSES, type Task, type TaskComment, type TaskEvent, type TaskFile, type TaskStatus } from '@cloudios/shared';
import { useAuth } from '../hooks/useAuth';
import { useBusiness, useSave } from '../hooks/useBusiness';
import { api, describeApiError, downloadFile } from '../lib/apiClient';
import { dateTime, words } from '../lib/format';
import { selectClass } from './kit';
import { Alert, Button, Label } from './ui';

const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,image/png,image/jpeg,image/webp,image/gif,image/heic';
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Everything that happened on a task, and one form to add to it: a note,
 * files, a new status, or all three at once. */
export function TaskUpdates({ task, canAssign, nameOf }: { task: Task; canAssign: boolean; nameOf: (id: string | null) => string | null }): JSX.Element {
  const { me } = useAuth();
  const queryClient = useQueryClient();
  const save = useSave();
  const notes = useBusiness<TaskComment[]>('/business/task-comments', { task_id: task.id, page_size: 500 });
  const files = useBusiness<TaskFile[]>('/business/task-files', { task_id: task.id, page_size: 500 });
  const events = useBusiness<TaskEvent[]>('/business/task-events', { task_id: task.id, page_size: 500 });
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<TaskStatus | ''>('');
  const [chosen, setChosen] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const failed = notes.isError || files.isError || events.isError;

  const eventText = (e: TaskEvent) =>
    e.kind === 'status' ? `Status: ${words(e.from_status ?? '')} to ${words(e.to_status ?? '')}`
      : !e.to_user ? `Taken back from ${nameOf(e.from_user) ?? 'nobody'}`
      : e.from_user === e.created_by ? `Handed over to ${nameOf(e.to_user)}`
      : `Assigned to ${nameOf(e.to_user)}`;
  const log = [
    ...(notes.data ?? []).map((n) => ({ id: n.id, at: n.created_at, by: n.created_by, show: <p className="whitespace-pre-wrap break-words text-ink-900">{n.body}</p> })),
    ...(events.data ?? []).map((e) => ({ id: e.id, at: e.created_at, by: e.created_by, show: <><p className="text-ink-700">{eventText(e)}</p>{e.reason && <p className="whitespace-pre-wrap break-words text-ink-900">{e.reason}</p>}</> })),
    ...(files.data ?? []).map((f) => ({
      id: f.id, at: f.created_at, by: f.created_by, show: (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" className="flex min-w-0 items-center gap-1.5 font-medium text-royal-700 underline" onClick={() => downloadFile(`/business/task-files/${f.id}/file`, f.name).catch((e) => setError(describeApiError(e)))}>
            <Paperclip className="h-3.5 w-3.5 flex-shrink-0" /><span className="break-all text-left">{f.name}</span>
          </button>
          <span className="text-xs text-ink-500">{size(f.size_bytes)}</span>
          {((canAssign && task.may_edit) || (f.created_by === me?.user.id && task.may_comment)) && (
            <button type="button" aria-label={`Delete ${f.name}`} className="text-xs text-ink-500 underline hover:text-red-700"
              onClick={() => window.confirm(`Delete "${f.name}" for good?`) && save.mutateAsync({ method: 'delete', path: `/business/task-files/${f.id}` }).catch((e) => setError(describeApiError(e)))}>Delete</button>
          )}
        </p>
      ),
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));

  const post = async (event: FormEvent) => {
    event.preventDefault();
    const text = note.trim();
    setError(null);
    if (!text && !status && chosen.length === 0) return setError('Write a note, add a file or choose a status.');
    if (status === 'blocked' && !text) return setError('Write in the note what is blocking the task.');
    setBusy(true);
    try {
      // What was saved leaves the form, so trying again repeats nothing. The
      // status goes first: it is the part that can be refused.
      if (status) {
        await api.patch(`/business/tasks/${task.id}`, { status, ...(status === 'blocked' && { blocked_reason: text }) });
        setStatus('');
        if (status === 'blocked') setNote('');
      }
      for (const [index, file] of chosen.entries()) {
        await api.upload(`/business/tasks/${task.id}/files`, file).catch((e) => { throw new Error(`${file.name}: ${describeApiError(e)}`); });
        setChosen(chosen.slice(index + 1));
      }
      if (text && status !== 'blocked') {
        await api.post('/business/task-comments', { task_id: task.id, body: text });
        setNote('');
      }
    } catch (e) {
      setError(e instanceof Error && e.name === 'Error' ? e.message : describeApiError(e));
    } finally {
      setBusy(false);
      await queryClient.invalidateQueries({ queryKey: ['business'] });
    }
  };

  return (
    <section>
      <h4 className="mb-2 text-sm font-semibold">Updates</h4>
      {task.may_comment && (
        <form onSubmit={(e) => void post(e)} className="mb-5 space-y-3 rounded-lg border border-ink-200 bg-ink-50 p-3">
          <div>
            <Label htmlFor="update-note">Note</Label>
            <textarea id="update-note" rows={3} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-md border border-ink-300 bg-white px-3 py-2 text-sm focus:border-royal-500 focus:outline-none focus:ring-1 focus:ring-royal-500" />
          </div>
          {chosen.length > 0 && (
            <ul className="space-y-1 text-sm">
              {chosen.map((f, i) => (
                <li key={`${f.name}${i}`} className="flex items-center gap-2"><Paperclip className="h-3.5 w-3.5 text-ink-500" /><span className="min-w-0 break-all">{f.name}</span><span className="whitespace-nowrap text-xs text-ink-500">{size(f.size)}</span>
                  <button type="button" aria-label={`Leave out ${f.name}`} className="p-1 text-ink-500 hover:text-red-700" onClick={() => setChosen(chosen.filter((_, j) => j !== i))}><X className="h-3.5 w-3.5" /></button></li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {task.may_edit && (
              <select aria-label="New status" className={`${selectClass} !w-auto`} value={status} onChange={(e) => setStatus(e.target.value as TaskStatus | '')}>
                <option value="">Keep status: {words(task.status)}</option>
                {TASK_STATUSES.filter((s) => s !== task.status).map((s) => <option key={s} value={s}>{words(s)}</option>)}
              </select>
            )}
            <input ref={picker} type="file" multiple accept={ACCEPT} aria-label="Files for this update" className="sr-only" tabIndex={-1} onChange={(e) => { setChosen([...chosen, ...Array.from(e.target.files ?? [])]); e.target.value = ''; }} />
            <Button type="button" variant="secondary" onClick={() => picker.current?.click()}><Paperclip className="h-4 w-4" /> Add files</Button>
            <Button type="submit" className="ml-auto" disabled={busy}>{busy ? 'Posting…' : 'Post update'}</Button>
          </div>
          {error && <div role="alert"><Alert>{error}</Alert></div>}
        </form>
      )}
      {error && !task.may_comment && <div className="mb-3" role="alert"><Alert>{error}</Alert></div>}
      {failed && <p className="mb-3 text-sm text-red-700">Some updates could not be loaded.</p>}
      {!failed && log.length === 0 && <p className="text-sm text-ink-500">No updates yet.</p>}
      <ul className="space-y-3">
        {log.map((entry) => (
          <li key={entry.id} className="text-sm">{entry.show}<p className="mt-0.5 text-xs text-ink-500">{nameOf(entry.by) ?? 'System'}, {dateTime(entry.at)}</p></li>
        ))}
      </ul>
    </section>
  );
}
