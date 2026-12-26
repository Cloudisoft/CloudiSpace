import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../index.js';
import { getSupabaseAdmin } from '../lib/supabase.js';

/** These tests need scripts/local-supabase.mjs; see docs/DEVELOPMENT.md. */
export const E2E = process.env.E2E === '1';

export interface Member {
  id: string;
  token: string;
  email: string;
}
export interface Reply<T = any> {
  status: number;
  data: T;
  message: string | null;
}
const PASSWORD = 'correct-horse-battery';

export class World {
  app: FastifyInstance = buildApp();
  orgId = '';

  async call<T = any>(member: Member | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<Reply<T>> {
    const res = await this.app.inject({
      method, url: `/api/v1${path}`, remoteAddress: `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
      headers: member ? { authorization: `Bearer ${member.token}` } : {}, ...(body !== undefined && { payload: body as object }),
    });
    const json = res.json();
    return { status: res.statusCode, data: json.data, message: json.message };
  }
  async signup(name: string): Promise<Member> {
    const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
    const res = await this.call(null, 'POST', '/auth/signup', { email, password: PASSWORD, full_name: name, organization_name: `${name} Ltd`, timezone: 'UTC' });
    if (res.status >= 300) throw new Error(`signup: ${res.status} ${res.message}`);
    const member = await this.signIn(email);
    this.orgId = (await this.call(member, 'GET', '/me')).data.organization.id;
    return member;
  }
  /** Adds someone through the real invitation flow. */
  async invite(by: Member, name: string, role: string): Promise<Member> {
    const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
    const roles = (await this.call(by, 'GET', '/roles')).data as { id: string; name: string }[];
    const invited = await this.call(by, 'POST', '/users', { email, role_id: roles.find((r) => r.name === role)!.id });
    if (invited.status !== 201) throw new Error(`invite: ${invited.status} ${invited.message}`);
    const token = new URL(invited.data.invite_url).searchParams.get('token');
    const accepted = await this.call(null, 'POST', '/auth/accept-invitation', { token, password: PASSWORD, full_name: name });
    if (accepted.status >= 300) throw new Error(`accept: ${accepted.status} ${accepted.message}`);
    return this.signIn(email);
  }
  private async signIn(email: string): Promise<Member> {
    const res = await fetch(`${process.env.SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: 'POST', body: JSON.stringify({ email, password: PASSWORD }) });
    const session = (await res.json()) as { access_token: string; user: { id: string } };
    return { id: session.user.id, token: session.access_token, email };
  }
  /** Straight to the database API, the way a browser with the public key could. */
  async direct(member: Member, method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
    const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1${path}`, {
      method, headers: { apikey: process.env.SUPABASE_ANON_KEY!, Authorization: `Bearer ${member.token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  }
  admin = () => getSupabaseAdmin();
}
