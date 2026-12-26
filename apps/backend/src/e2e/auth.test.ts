import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { E2E, World } from './helpers.js';

describe.runIf(E2E)('signing up and in', () => {
  let world: World;
  beforeAll(() => { world = new World(); });
  const signup = (email: string, company: string) =>
    world.call(null, 'POST', '/auth/signup', { email, password: 'correct-horse-battery', full_name: 'Sam', organization_name: company, timezone: 'UTC' });
  const problem = async (email: string) => (await world.call(null, 'POST', '/auth/login-problem', { email })).data.problem;
  const companies = async (name: string) => (await getSupabaseAdmin().from('organizations').select('id').eq('name', name)).data!.length;

  it('says whether to create an account, open the invitation or reset the password', async () => {
    const owner = await world.signup('Olga');
    expect(await problem(owner.email)).toBe('wrong_password');
    expect(await problem(owner.email.toUpperCase())).toBe('wrong_password');
    expect(await problem('nobody@example.com')).toBe('no_account');
    const roles = (await world.call(owner, 'GET', '/roles')).data as { id: string; name: string }[];
    const email = `inv-${randomUUID().slice(0, 8)}@example.com`;
    expect((await world.call(owner, 'POST', '/users', { email, role_id: roles.find((r) => r.name === 'AGENT')!.id })).status).toBe(201);
    expect(await problem(email)).toBe('invited');
  });

  it('keeps the account when someone signs up again before confirming', async () => {
    const email = `confirm-${randomUUID().slice(0, 8)}@example.com`;
    const company = `Twice ${email}`;
    const first = await signup(email, company);
    expect([first.status, first.data.email_confirmation_required]).toEqual([201, true]);
    const second = await signup(email, company);
    expect([second.status, second.data.user.id, second.data.email_confirmation_required]).toEqual([200, first.data.user.id, true]);
    expect(await companies(company)).toBe(1);
    expect(await problem(email)).toBe('wrong_password');
  });

  it('creates no second company for someone who has an account', async () => {
    const owner = await world.signup('Pia');
    const again = await signup(owner.email, `Again ${owner.email}`);
    expect([again.status, again.message]).toEqual([409, 'You already have an account with this email. Sign in, or reset your password.']);
    expect(await companies(`Again ${owner.email}`)).toBe(0);
  });
});
