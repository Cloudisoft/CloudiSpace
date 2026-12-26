import { useState } from 'react';
import { Mail, Phone, PenLine } from 'lucide-react';
import type { CrmLead, PlanStep } from '@cloudios/shared';
import { Modal, RecordForm } from '../../../components/kit';
import { Button } from '../../../components/ui';
import { useAuth } from '../../../hooks/useAuth';
import { useSave } from '../../../hooks/useBusiness';
import { words } from '../../../lib/format';

/** Fills in {{first_name}}, {{company}} and {{my_name}} of a prepared text. */
export const fillText = (text: string, lead: CrmLead, myName: string): string => {
  const values: Record<string, string> = { first_name: lead.contact_name.split(/\s+/)[0]!, company: lead.company ?? lead.contact_name, my_name: myName };
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, key: string) => values[key] ?? all);
};

const NEXT = { name: 'next_follow_up_at', label: 'Next follow-up', type: 'datetime' as const };

/** Call, email and write down what came of it, for one lead. */
export function ContactButtons({ lead, step, compact }: { lead: CrmLead; step: PlanStep | null; compact?: boolean }): JSX.Element {
  const { me } = useAuth();
  const save = useSave();
  const [open, setOpen] = useState<'log' | 'email' | null>(null);
  const close = () => setOpen(null);
  const text = step ? fillText(step.text, lead, me?.user.full_name ?? '') : '';
  const wait = lead.plan_id ? 'Empty: the follow-up plan decides' : 'Empty: tomorrow after no answer, in 3 days after a message';
  const size = compact ? '!px-3 !py-1.5' : '';
  return (
    <>
      {lead.phone && (
        <a href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${lead.contact_name}`} onClick={() => setOpen('log')}
          className={`inline-flex items-center gap-2 rounded-md border border-ink-300 bg-white px-4 py-2 text-sm font-semibold text-ink-900 hover:bg-ink-50 ${size}`}><Phone className="h-4 w-4" /> Call</a>
      )}
      {lead.email && <Button variant="secondary" className={size} aria-label={`Email ${lead.contact_name}`} onClick={() => setOpen('email')}><Mail className="h-4 w-4" /> Email</Button>}
      <Button className={size} aria-label={`Log contact with ${lead.contact_name}`} onClick={() => setOpen('log')}><PenLine className="h-4 w-4" /> Log contact</Button>
      {open === 'log' && (
        <Modal title={`Contact with ${lead.contact_name}`} onClose={close}>
          {step && text && <div className="mb-4 rounded-md bg-ink-50 p-3 text-sm"><p className="text-xs text-ink-500">From the plan: {words(step.action).toLowerCase()}</p><p className="mt-1 whitespace-pre-wrap text-ink-900">{text}</p></div>}
          <RecordForm submit="Save" onCancel={close} fields={[
            { name: 'what', label: 'What happened', type: 'select', required: true, value: step?.action === 'message' ? 'message' : step?.action === 'meeting' ? 'meeting' : lead.phone ? 'no_answer' : 'message', options: [
              { value: 'no_answer', label: 'Called, no answer' }, { value: 'reached', label: 'Called and talked' }, { value: 'message', label: 'Sent a message' },
              { value: 'replied', label: 'They replied to a message' }, { value: 'meeting', label: 'Met' },
            ] },
            { name: 'note', label: 'Note', type: 'textarea' }, { ...NEXT, hint: `${wait}. After a conversation, choose the next step yourself.` },
          ]} onSubmit={async ({ what, ...body }) => {
            const [kind, outcome] = ({ no_answer: ['call', 'no_answer'], reached: ['call', 'reached'], message: ['email', 'sent'], replied: ['email', 'reached'], meeting: ['meeting', 'reached'] } as Record<string, string[]>)[what]!;
            await save.mutateAsync({ path: `/business/crm-leads/${lead.id}/log`, body: { ...body, kind, outcome } });
            close();
          }} />
        </Modal>
      )}
      {open === 'email' && (
        <Modal title={`Email to ${lead.email}`} onClose={close} wide>
          <RecordForm submit="Send email" onCancel={close} fields={[
            { name: 'subject', label: 'Subject', required: true, value: lead.title },
            { name: 'body', label: 'Text', type: 'textarea', required: true, value: step && step.action !== 'call' ? text : `Hi ${fillText('{{first_name}}', lead, '')},\n\n\n\n${me?.user.full_name ?? ''}` },
            { ...NEXT, hint: wait },
          ]} onSubmit={async (body) => { await save.mutateAsync({ path: `/business/crm-leads/${lead.id}/email`, body }); close(); }} />
        </Modal>
      )}
    </>
  );
}
