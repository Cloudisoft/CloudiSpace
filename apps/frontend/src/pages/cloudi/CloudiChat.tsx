import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Loader2, Send, Sparkles, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import type { CloudiApproval, CloudiRun } from '@cloudios/shared';
import { Alert, Button } from '../../components/ui';
import { Dawn } from '../../components/Dawn';
import { useAuth } from '../../hooks/useAuth';
import { api, describeApiError } from '../../lib/apiClient';
import { usd } from '../../lib/format';
import { ApprovalCard } from './ApprovalCard';

/** Text a model wrote. No images: fetching one from an address the model
 * chose could carry business data to someone else's server. */
export function ModelText({ text }: { text: string }): JSX.Element {
  return (
    <div className="space-y-3 break-words text-sm leading-relaxed text-ink-900 [&_a]:text-royal-700 [&_a]:underline [&_code]:rounded [&_code]:bg-ink-100 [&_code]:px-1 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:border-ink-200 [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-ink-200 [&_th]:bg-ink-50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_ul]:list-disc [&_ul]:pl-5">
      <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> }}>{text}</Markdown>
    </div>
  );
}

const IDEAS: { text: string; permission?: string }[] = [
  { text: 'Which tasks are overdue, and who has them?' },
  { text: 'Which leads need a follow-up this week?' },
  { text: 'How much did we collect this month compared to the target?', permission: 'finance.view' },
  { text: 'Which projects are at risk of missing their due date?' },
];

export function CloudiChat({ conversationId, onConversation }: { conversationId: string | null; onConversation: (id: string) => void }): JSX.Element {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const runs = useQuery({
    queryKey: ['business', 'cloudi', 'chat', conversationId],
    queryFn: () => api.get<CloudiRun[]>(`/cloudi/runs?conversation_id=${conversationId}&page_size=100`),
    enabled: conversationId !== null,
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'running') ? 1500 : false),
  });
  const turns = (runs.data ?? []).filter((r) => !r.parent_run_id).reverse();
  const working = turns.find((r) => r.status === 'running');
  const finished = turns.filter((r) => r.status !== 'running').length;
  const approvals = useQuery({ queryKey: ['business', 'cloudi', 'approvals', 'chat'], queryFn: () => api.get<CloudiApproval[]>('/cloudi/approvals?status=pending'), enabled: turns.length > 0 });

  // Cloudi can change records, so what is on screen may be out of date.
  useEffect(() => { if (finished) void queryClient.invalidateQueries({ queryKey: ['business'], predicate: (q) => q.queryKey[2] !== 'chat' || q.queryKey[1] !== 'cloudi' }); }, [finished, queryClient]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns.length, finished]);

  const send = async (message: string) => {
    if (!message.trim() || sending || working) return;
    setSending(true);
    setError(null);
    try {
      const started = await api.post<{ conversation_id: string; run_id: string }>('/cloudi/ask', { message, conversation_id: conversationId });
      setText('');
      await queryClient.invalidateQueries({ queryKey: ['business', 'cloudi'] });
      onConversation(started.conversation_id);
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setSending(false);
    }
  };
  const act = (work: Promise<unknown>) => void work.then(() => queryClient.invalidateQueries({ queryKey: ['business', 'cloudi'] })).catch((e) => setError(describeApiError(e)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4" aria-live="polite">
        {turns.length === 0 && !runs.isLoading && (
          <div className="mx-auto max-w-md py-8">
            <div className="relative flex h-44 items-end overflow-hidden rounded-2xl p-5">
              <Dawn sun={0.3} horizon={0.45} radius={1.9} />
              <p className="wide relative text-xl font-bold text-white">Ask about your business</p>
            </div>
            <p className="mt-4 text-sm text-ink-500">Cloudi reads only what you may see, and asks before it changes anything important.</p>
            <ul className="mt-4 space-y-2">
              {IDEAS.filter((i) => !i.permission || hasPermission(i.permission)).map((i) => (
                <li key={i.text}><button type="button" className="w-full rounded-md border border-ink-200 px-3 py-2 text-left text-sm text-ink-800 hover:border-royal-500" onClick={() => void send(i.text)}>{i.text}</button></li>
              ))}
            </ul>
          </div>
        )}
        {turns.map((run) => (
          <div key={run.id} className="space-y-3">
            <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-royal-700 px-3 py-2 text-sm text-white">{run.input}</p>
            {run.status === 'running' && <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="h-4 w-4 animate-spin" /> Working on it <button type="button" className="underline" onClick={() => act(api.post(`/cloudi/runs/${run.id}/cancel`))}>Stop</button></p>}
            {run.output && <ModelText text={run.output} />}
            {run.status === 'failed' && <Alert>{run.error ?? 'This did not work.'}</Alert>}
            {run.status === 'cancelled' && <p className="text-sm text-ink-500">Stopped.</p>}
            {approvals.data?.filter((a) => a.run_id === run.id).map((a) => <ApprovalCard key={a.id} approval={a} />)}
            {run.status === 'completed' && (
              <div className="flex items-center gap-1 text-xs text-ink-500">
                {(['good', 'bad'] as const).map((rating) => (
                  <button key={rating} type="button" aria-label={rating === 'good' ? 'Good answer' : 'Bad answer'} aria-pressed={run.rating === rating} className={`rounded p-1.5 hover:bg-ink-100 ${run.rating === rating ? 'text-royal-700' : ''}`} onClick={() => act(api.post(`/cloudi/runs/${run.id}/rating`, { rating: run.rating === rating ? null : rating }))}>
                    {rating === 'good' ? <ThumbsUp className="h-3.5 w-3.5" /> : <ThumbsDown className="h-3.5 w-3.5" />}
                  </button>
                ))}
                <Link to={`/cloudispace/runs?run=${run.id}`} className="ml-1 hover:underline">What Cloudi did ({usd(run.cost_usd)})</Link>
              </div>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      {(error || runs.error) && <div className="px-4 pb-2" role="alert"><Alert>{error ?? describeApiError(runs.error)}</Alert></div>}
      <form className="flex items-end gap-2 border-t border-ink-200 p-3" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(text); }}>
        <textarea
          rows={2} aria-label="Message to Cloudi" placeholder="Ask Cloudi" value={text} maxLength={10_000} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }}
          className="min-w-0 flex-1 resize-none rounded-md border border-ink-300 px-3 py-2 text-sm text-ink-900 focus:border-royal-500 focus:outline-none focus:ring-1 focus:ring-royal-500"
        />
        <Button type="submit" aria-label="Send" disabled={!text.trim() || sending || Boolean(working)}><Send className="h-4 w-4" /></Button>
      </form>
    </div>
  );
}

/** Cloudi beside any page. */
export function CloudiPanel({ onClose }: { onClose: () => void }): JSX.Element {
  const [conversation, setConversation] = useState<string | null>(null);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  return createPortal(
    <aside aria-label="Cloudi" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-ink-200 bg-white shadow-xl">
      <div className="flex items-center justify-between border-b border-ink-200 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900"><Sparkles className="h-4 w-4 text-gold-600" /> Cloudi</h2>
        <div className="flex items-center gap-2">
          <Link to={conversation ? `/cloudi?c=${conversation}` : '/cloudi'} onClick={onClose} className="text-xs text-ink-500 hover:underline">Open full page</Link>
          <button type="button" aria-label="Close Cloudi" className="rounded p-1 text-ink-500 hover:bg-ink-100" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
      </div>
      <CloudiChat conversationId={conversation} onConversation={setConversation} />
    </aside>,
    document.body,
  );
}
