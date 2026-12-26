import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Label } from '../components/ui';
import { selectClass } from '../components/kit';
import { api, describeApiError } from '../lib/apiClient';

/** A company's own form for visitors, also shown inside their website. */
export function PublicFormPage(): JSX.Element {
  const { key } = useParams();
  const path = `/public/lead-forms/${key}`;
  const form = useQuery({ queryKey: ['public-form', key], retry: false, queryFn: () => api.get<{ name: string; intro: string | null; thanks: string | null; organization: string }>(path) });
  const [state, setState] = useState<'open' | 'busy' | 'sent'>('open');
  const [error, setError] = useState<string | null>(null);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { consent, ...values } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (!values.email && !values.phone) return setError('Enter an email address or a phone number, so we can reach you.');
    setState('busy'); setError(null);
    try { await api.post(path, { ...values, consent: consent === 'on' }); setState('sent'); } catch (err) { setError(describeApiError(err)); setState('open'); }
  };
  const field = (name: string, label: string, type: string, autoComplete: string, required = false) => (
    <div><Label htmlFor={name}>{label}</Label><Input id={name} name={name} type={type} autoComplete={autoComplete} required={required} maxLength={200} /></div>
  );
  return (
    <main className="flex min-h-screen justify-center bg-white px-5 py-10">
      <div className="w-full max-w-lg">
        {form.error ? <Alert variant="info">{describeApiError(form.error)}</Alert> : !form.data ? <p className="text-sm text-ink-500" role="status">Loading…</p> : (
          <>
            <p className="text-sm text-ink-500">{form.data.organization}</p>
            <h1 className="wide mt-1 text-2xl font-bold text-ink-900">{form.data.name}</h1>
            {state === 'sent' ? <p className="mt-6 whitespace-pre-wrap text-base text-ink-800" role="status">{form.data.thanks || 'Thank you. We will get back to you soon.'}</p> : (
              <form onSubmit={send} className="mt-3 space-y-4">
                {form.data.intro && <p className="whitespace-pre-wrap text-sm text-ink-700">{form.data.intro}</p>}
                {field('contact_name', 'Your name', 'text', 'name', true)}
                {field('email', 'Email', 'email', 'email')}
                {field('phone', 'Phone, with country code', 'tel', 'tel')}
                {field('company', 'Company', 'text', 'organization')}
                <div><Label htmlFor="message">What do you need?</Label><textarea id="message" name="message" rows={4} maxLength={4000} className={selectClass} /></div>
                <div className="hidden" aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
                <label className="flex items-start gap-2 text-sm text-ink-700"><input type="checkbox" name="consent" className="mt-1" />{form.data.organization} may call and message me about this request.</label>
                {error && <div role="alert"><Alert>{error}</Alert></div>}
                <Button type="submit" className="w-full" disabled={state === 'busy'}>Send</Button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  );
}
