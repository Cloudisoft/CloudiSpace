import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { Loader2, X, type LucideIcon } from 'lucide-react';
import { describeApiError } from '../lib/apiClient';
import { localInput, words } from '../lib/format';
import { Alert, Badge, Button, Card, Input, Label } from './ui';

export const selectClass =
  'w-full rounded-md border border-ink-300 bg-white px-3 py-2 text-sm text-ink-900 focus:border-royal-500 focus:outline-none focus:ring-1 focus:ring-royal-500';

export function PageHeader({ title, note, children }: { title: string; note?: string; children?: ReactNode }): JSX.Element {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="wide text-2xl font-bold text-ink-900">{title}</h1>
        {note && <p className="mt-1 max-w-2xl text-sm text-ink-500">{note}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Loading, failed and empty states around a list or record. */
export function Loaded<T>({ query, empty, children }: {
  query: { data: T | undefined; isLoading: boolean; error: unknown; refetch: () => unknown };
  empty?: ReactNode;
  children: (data: T) => ReactNode;
}): JSX.Element {
  if (query.data === undefined && query.error) {
    return (
      <Alert>
        {describeApiError(query.error)}{' '}
        <button type="button" className="font-semibold underline" onClick={() => query.refetch()}>Try again</button>
      </Alert>
    );
  }
  if (query.data === undefined) {
    return (
      <div className="flex justify-center py-12" role="status" aria-label="Loading">
        <Loader2 className="h-5 w-5 animate-spin text-ink-400" />
      </div>
    );
  }
  if (empty && Array.isArray(query.data) && query.data.length === 0) return <>{empty}</>;
  return <>{children(query.data)}</>;
}

export function Empty({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children?: ReactNode }): JSX.Element {
  return (
    <Card className="flex flex-col items-center py-14 text-center">
      <Icon className="h-9 w-9 text-ink-300" />
      <p className="mt-3 text-sm font-medium text-ink-800">{title}</p>
      <p className="mt-1 max-w-md text-sm text-ink-500">{text}</p>
      {children && <div className="mt-4">{children}</div>}
    </Card>
  );
}

/** Tabs whose choice is in the address, so it survives reload and links. */
export function useTab<T extends string>(tabs: readonly T[], name = 'tab'): [T, (tab: T) => void] {
  const [params, setParams] = useSearchParams();
  const wanted = params.get(name) as T | null;
  const current = wanted && tabs.includes(wanted) ? wanted : tabs[0]!;
  return [current, (tab) => setParams((old) => { const next = new URLSearchParams(old); next.set(name, tab); return next; }, { replace: true })];
}
export function Tabs<T extends string>({ tabs, current, onChange }: { tabs: { id: T; label: string }[]; current: T; onChange: (tab: T) => void }): JSX.Element {
  return (
    <div className="mb-5 flex gap-1 overflow-x-auto border-b border-ink-200" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id} type="button" role="tab" aria-selected={tab.id === current} onClick={() => onChange(tab.id)}
          className={clsx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium',
            tab.id === current ? 'border-royal-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-800')}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export interface Column<T> {
  label: string;
  cell: (row: T) => ReactNode;
  right?: boolean;
}
export function Table<T extends { id: string }>({ rows, columns, onRow }: { rows: T[]; columns: Column<T>[]; onRow?: (row: T) => void }): JSX.Element {
  return (
    <Card className="overflow-x-auto !p-0">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-ink-200 text-left text-xs text-ink-500">
            {columns.map((c) => <th key={c.label} className={clsx('whitespace-nowrap px-4 py-2.5 font-medium', c.right && 'text-right')}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={clsx('border-b border-ink-100 last:border-0', onRow && 'cursor-pointer hover:bg-ink-50')} onClick={onRow && (() => onRow(row))}>
              {columns.map((c, i) => (
                <td key={c.label} className={clsx('px-4 py-3 align-middle text-ink-800', c.right && 'whitespace-nowrap text-right tabular-nums')}>
                  {i === 0 && onRow ? (
                    <button type="button" className="text-left font-medium text-ink-900 hover:underline" onClick={(e) => { e.stopPropagation(); onRow(row); }}>{c.cell(row)}</button>
                  ) : c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

const GOOD = ['won', 'completed', 'approved', 'active', 'paid', 'full_payment_received', 'closed', 'done', 'initial_payment_received', 'project_created', 'work_completed'];
const BAD = ['lost', 'disqualified', 'cancelled', 'blocked', 'rejected', 'failed', 'disputed', 'void', 'refund_requested', 'urgent', 'overdue'];
const WARN = ['pending', 'on_hold', 'no_response', 'follow_up_later', 'delayed', 'paused', 'final_payment_pending', 'awaiting_initial_payment', 'revision', 'revision_requested', 'on_leave', 'testing', 'high', 'partly_paid'];
export function Status({ value }: { value: string }): JSX.Element {
  const tone = GOOD.includes(value) ? 'success' : BAD.includes(value) ? 'danger' : WARN.includes(value) ? 'warning' : 'neutral';
  return <Badge tone={tone}><span className="whitespace-nowrap normal-case">{words(value)}</span></Badge>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={clsx('m-auto max-h-[90vh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg p-0 text-ink-900 shadow-xl backdrop:bg-navy-950/50', wide ? 'max-w-3xl' : 'max-w-xl')}
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink-200 bg-white px-5 py-3.5">
        <h2 id={titleId} className="text-base font-semibold">{title}</h2>
        <button type="button" aria-label="Close" className="rounded p-1 text-ink-500 hover:bg-ink-100" onClick={onClose}><X className="h-4 w-4" /></button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'month' | 'datetime' | 'textarea' | 'select';
  options?: { value: string; label: string }[];
  required?: boolean;
  /** Text of the empty choice of a select. */
  none?: string;
  hint?: string;
  half?: boolean;
  value?: string | number | null;
}
export const choices = (values: readonly string[]) => values.map((value) => ({ value, label: words(value) }));

/** A form from a list of fields. Empty fields are sent as null, numbers as
 * numbers and times with their time zone. */
export function RecordForm({ fields, submit, onSubmit, onCancel }: {
  fields: Field[];
  submit: string;
  onSubmit: (values: Record<string, any>) => Promise<unknown>;
  onCancel?: () => void;
}): JSX.Element {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const values: Record<string, any> = {};
    for (const field of fields) {
      const raw = String(data.get(field.name) ?? '').trim();
      if (raw === '') values[field.name] = field.required ? '' : null;
      else values[field.name] = field.type === 'number' ? Number(raw) : field.type === 'datetime' ? new Date(raw).toISOString() : field.name === 'currency' ? raw.toUpperCase() : raw;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
    } catch (err) {
      setError(describeApiError(err));
      setBusy(false);
      return;
    }
    setBusy(false);
  }
  return (
    <form onSubmit={handle}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {fields.map((field) => {
          const props = { id: `${id}-${field.name}`, name: field.name, required: field.required, 'aria-describedby': field.hint ? `${id}-${field.name}-hint` : undefined };
          const start = field.type === 'datetime' ? localInput(field.value as string | null) : field.value ?? '';
          return (
            <div key={field.name} className={field.half ? '' : 'sm:col-span-2'}>
              <Label htmlFor={props.id}>{field.label}{!field.required && <span className="font-normal text-ink-400"> (optional)</span>}</Label>
              {field.type === 'textarea' ? (
                <textarea {...props} rows={4} defaultValue={start} className={selectClass} />
              ) : field.type === 'select' ? (
                <select {...props} defaultValue={start} className={selectClass}>
                  {(!field.required || start === '') && <option value="">{field.none ?? 'Choose'}</option>}
                  {field.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <Input {...props} type={field.type === 'datetime' ? 'datetime-local' : field.type ?? 'text'} step={field.type === 'number' ? 'any' : undefined} min={field.type === 'number' ? 0 : undefined} defaultValue={start} />
              )}
              {field.hint && <p id={`${id}-${field.name}-hint`} className="mt-1 text-xs text-ink-500">{field.hint}</p>}
            </div>
          );
        })}
      </div>
      {error && <div className="mt-4" role="alert"><Alert>{error}</Alert></div>}
      <div className="mt-5 flex justify-end gap-2">
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{submit}</Button>
      </div>
    </form>
  );
}

/** Label and value pairs of a record. */
export function Facts({ items }: { items: [string, ReactNode][] }): JSX.Element {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-ink-500">{label}</dt>
          <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink-900">{value || <span className="text-ink-400">Not set</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Stat({ label, value, note, bad }: { label: string; value: ReactNode; note?: ReactNode; bad?: boolean }): JSX.Element {
  return (
    <Card className="!p-4">
      <p className="text-xs text-ink-500">{label}</p>
      <p className={clsx('mt-1 break-words text-xl font-semibold tabular-nums', bad ? 'text-red-700' : 'text-ink-900')}>{value}</p>
      {note && <p className="mt-1 text-xs text-ink-500">{note}</p>}
    </Card>
  );
}
