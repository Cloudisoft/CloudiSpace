import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { AuthLayout } from '../../components/AuthLayout';
import { FullScreenSpinner } from '../../components/FullScreenSpinner';
import { Alert, Button } from '../../components/ui';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../hooks/useAuth';

export function VerifyEmailPendingPage(): JSX.Element {
  const location = useLocation() as { state?: { email?: string } };
  const navigate = useNavigate();
  const email = location.state?.email;
  const { session, sessionLoading } = useAuth();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [expired] = useState(() => window.location.hash.includes('error'));

  const resend = async () => {
    const { error } = await supabase.auth.resend({ type: 'signup', email: email!, options: { emailRedirectTo: `${window.location.origin}/verify-email` } });
    setNote(error
      ? { ok: false, text: error.status === 429 ? 'Too many emails were sent. Wait a while, then try again.' : 'The email could not be sent. Try again later.' }
      : { ok: true, text: 'Sent. Look in the spam folder too.' });
  };

  // Supabase returns the verified session in the URL fragment. The shared
  // client consumes it (detectSessionInUrl), then AuthProvider publishes it.
  // Move verified users straight into the protected app instead of leaving
  // them stranded on the informational "check your email" screen.
  useEffect(() => {
    if (!sessionLoading && session) {
      navigate('/dashboard', { replace: true });
    }
  }, [session, sessionLoading, navigate]);

  if (sessionLoading || session) return <FullScreenSpinner />;

  return (
    <AuthLayout title="Check your email">
      <div className="flex flex-col items-center text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gold-100">
          <MailCheck className="h-6 w-6 text-gold-700" />
        </div>
        {expired && <p className="mt-4 text-sm font-medium text-red-700">This link has expired or was already used. Try to sign in. If your email is not confirmed yet, you can get a new link there.</p>}
        {!expired && <p className="mt-4 text-sm text-ink-600">
          We sent a verification link{email ? <> to <strong>{email}</strong></> : ''}. Click it to
          activate your account, then sign in.
        </p>}
        {email && <Button variant="secondary" className="mt-5" onClick={resend}>Send the email again</Button>}
        {note && <div className="mt-4 w-full" role="status"><Alert variant={note.ok ? 'success' : 'error'}>{note.text}</Alert></div>}
      </div>
      <p className="mt-6 text-center text-sm text-ink-500">
        <Link to="/login" state={{ email }} className="font-medium text-ink-900 hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
