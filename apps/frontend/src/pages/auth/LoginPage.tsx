import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { forgetFirstPage } from '../../components/BackButton';
import { AuthLayout } from '../../components/AuthLayout';
import { Alert, Button, Input, Label } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { api, describeApiError } from '../../lib/apiClient';
import { supabase } from '../../lib/supabaseClient';
import { preloadAllPages } from '../../lib/lazyPage';

export function LoginPage(): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation() as { state?: { email?: string; resetSuccess?: boolean } };
  const { session, me, meError } = useAuth();
  const [email, setEmail] = useState(location.state?.email ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ReactNode>(null);
  const [loading, setLoading] = useState(false);

  // Download the app's pages (dashboard, charts...) while the user is still
  // typing, so signing in lands on a dashboard that's ready to draw.
  useEffect(() => {
    preloadAllPages();
    forgetFirstPage();
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError) {
        if (signInError.code === 'email_not_confirmed') return navigate('/verify-email', { state: { email } });
        if (signInError.code !== 'invalid_credentials') {
          return setError(signInError.status === 429 ? 'Too many attempts. Wait a minute and try again.' : 'Signing in did not work. Check your connection and try again.');
        }
        const { problem } = await api.post<{ problem: 'no_account' | 'invited' | 'wrong_password' }>('/auth/login-problem', { email });
        const link = 'font-semibold underline';
        return setError(
          problem === 'no_account' ? <>There is no account for {email} yet. <Link to="/signup" state={{ email }} className={link}>Create an account</Link></>
            : problem === 'invited' ? <>You were invited, but have not set a password yet. Open the invitation link you received.</>
              : <>The password is wrong. Try again or <Link to="/forgot-password" state={{ email }} className={link}>reset your password</Link></>,
        );
      }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setLoading(false);
    }
  }

  // Someone who is signed in has nothing to do here.
  if (session && me && !meError) return <Navigate to="/dashboard" replace />;

  return (
    <AuthLayout title="Sign in" subtitle="Welcome back to CloudiSpace.">
      <form className="space-y-4" onSubmit={handleSubmit}>
        {location.state?.resetSuccess && !error && <Alert variant="success">Your password was changed. Sign in with the new one.</Alert>}
        {error && <div role="alert"><Alert>{error}</Alert></div>}
        <div>
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/forgot-password" state={{ email }} className="text-xs font-medium text-ink-500 hover:underline">
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? 'Signing in...' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-500">
        Don&apos;t have an account?{' '}
        <Link to="/signup" className="font-medium text-ink-900 hover:underline">
          Create one
        </Link>
      </p>
    </AuthLayout>
  );
}
