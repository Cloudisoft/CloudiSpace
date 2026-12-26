// A local stand-in for a Supabase project, for tests and for trying the app
// without one: real Postgres and real PostgREST (so row level security is the
// real thing), and just enough of the auth and storage APIs. Never use it for
// real data: passwords are kept in memory in plain text.
//
// Usage: DB_URL=postgresql://postgres@localhost:5432/cloudios_test \
//        POSTGREST_BIN=/path/to/postgrest node scripts/local-supabase.mjs
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import pg from 'pg';

const { DB_URL, POSTGREST_BIN = 'postgrest', PORT = '54321' } = process.env;
if (!DB_URL || !/_test$/.test(new URL(DB_URL).pathname)) throw new Error('DB_URL must point to a database whose name ends in _test.');
const REST_PORT = Number(PORT) + 1;
const SECRET = 'local-test-secret-that-is-at-least-32-characters';

const b64 = (value) => Buffer.from(value).toString('base64url');
const sign = (claims) => {
  const body = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(claims))}`;
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
};
const claimsOf = (token = '') => {
  const [head, body, mac] = token.split('.');
  if (!mac || createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url') !== mac) return null;
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  return !claims.exp || claims.exp > Date.now() / 1000 ? claims : null;
};
// The same in every run, so they can be put in an env file.
export const ANON_KEY = sign({ role: 'anon', iss: 'local' });
export const SERVICE_KEY = sign({ role: 'service_role', iss: 'local' });

const db = new pg.Pool({ connectionString: DB_URL });
const rest = spawn(POSTGREST_BIN, [], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: {
    ...process.env, PGRST_DB_URI: DB_URL, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET,
    PGRST_SERVER_PORT: String(REST_PORT), PGRST_SERVER_HOST: '127.0.0.1', PGRST_DB_MAX_ROWS: '1000', PGRST_LOG_LEVEL: 'crit',
  },
});
rest.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { rest.kill(); process.exit(0); });

const accounts = new Map(); // id -> { id, email, password }
const refresh = new Map();
const files = new Map();
const userView = (a) => ({
  id: a.id, aud: 'authenticated', role: 'authenticated', email: a.email, email_confirmed_at: a.created_at, created_at: a.created_at,
  updated_at: a.created_at, app_metadata: { provider: 'email' }, user_metadata: {}, identities: [{ id: a.id, provider: 'email' }],
});
const sessionFor = (a) => {
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const refresh_token = randomUUID();
  refresh.set(refresh_token, a.id);
  return { access_token: sign({ sub: a.id, role: 'authenticated', aud: 'authenticated', email: a.email, exp: expires_at }), token_type: 'bearer', expires_in: 3600, expires_at, refresh_token, user: userView(a) };
};
const byEmail = (email) => [...accounts.values()].find((a) => a.email === email?.toLowerCase());
async function addAccount({ email, password }) {
  const account = { id: randomUUID(), email: email.toLowerCase(), password, created_at: new Date().toISOString() };
  await db.query('insert into auth.users (id, email) values ($1, $2)', [account.id, account.email]);
  accounts.set(account.id, account);
  return account;
}

async function auth(path, req, body) {
  const claims = claimsOf(req.headers.authorization?.replace('Bearer ', ''));
  const service = claims?.role === 'service_role';
  const me = accounts.get(claims?.sub);
  const bad = (status, msg, error_code = 'error') => [status, { code: status, error_code, msg, message: msg }];
  if (path === '/signup') {
    // Like the hosted service: "confirm-..." addresses must be confirmed first, and a known address gives no error.
    const known = byEmail(body.email);
    if (known && !known.unconfirmed) return [200, { ...userView(known), id: randomUUID(), identities: [] }];
    if (!body.email.startsWith('confirm-')) return [200, sessionFor(await addAccount(body))];
    const account = known ?? await addAccount(body);
    account.unconfirmed = true;
    return [200, { ...userView(account), identities: [{ id: account.id }] }];
  }
  if (path === '/resend') return [200, {}];
  if (path === '/token') {
    const account = body.refresh_token ? accounts.get(refresh.get(body.refresh_token)) : byEmail(body.email);
    if (!account || (!body.refresh_token && account.password !== body.password)) return bad(400, 'Invalid login credentials', 'invalid_credentials');
    if (account.unconfirmed) return bad(400, 'Email not confirmed', 'email_not_confirmed');
    return [200, sessionFor(account)];
  }
  if (path === '/user') {
    if (!me) return bad(401, 'invalid JWT');
    if (req.method === 'PUT' && body.password) me.password = body.password;
    return [200, userView(me)];
  }
  if (path === '/logout' || path === '/recover') return [200, {}];
  if (path.startsWith('/admin/users') && service) {
    const id = path.split('/')[3];
    if (!id) return byEmail(body.email) ? bad(422, 'already registered') : [200, userView(await addAccount(body))];
    const account = accounts.get(id);
    if (!account) return bad(404, 'User not found');
    if (req.method === 'DELETE') { accounts.delete(id); await db.query('delete from auth.users where id = $1', [id]); }
    return [200, userView(account)];
  }
  return bad(404, 'Not part of the local stand-in');
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://local');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*');
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,HEAD');
  if (req.method === 'OPTIONS') return res.end();
  if (url.pathname.startsWith('/rest/v1')) {
    const headers = { ...req.headers, host: `127.0.0.1:${REST_PORT}` };
    const upstream = http.request({ port: REST_PORT, host: '127.0.0.1', method: req.method, path: req.url.slice('/rest/v1'.length) || '/', headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    upstream.on('error', () => res.writeHead(502).end());
    return req.pipe(upstream);
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c)).on('end', async () => {
    const raw = Buffer.concat(chunks);
    const send = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    try {
      if (url.pathname.startsWith('/auth/v1')) {
        const [status, data] = await auth(url.pathname.slice('/auth/v1'.length), req, raw.length ? JSON.parse(raw) : {});
        return send(status, data);
      }
      if (url.pathname.startsWith('/storage/v1')) {
        if (claimsOf(req.headers.authorization?.replace('Bearer ', ''))?.role !== 'service_role') return send(403, { message: 'forbidden' });
        const path = url.pathname.slice('/storage/v1'.length);
        if (path === '/bucket') return send(200, { name: 'app-storage' });
        if (path.startsWith('/object/sign/')) return send(200, { signedURL: `${path}?token=local` });
        const key = path.replace('/object/', '');
        if (req.method === 'GET') return files.has(key) ? res.writeHead(200).end(files.get(key)) : send(404, { message: 'not found' });
        if (req.method === 'DELETE') { for (const p of JSON.parse(raw).prefixes) files.delete(`${key}/${p}`); return send(200, []); }
        files.set(key, raw);
        return send(200, { Key: key, Id: randomUUID() });
      }
      return send(404, {});
    } catch (error) {
      console.error(error);
      return send(500, { message: 'local stand-in failed' });
    }
  });
}).listen(Number(PORT), '127.0.0.1', () => {
  console.log(`SUPABASE_URL=http://127.0.0.1:${PORT}\nSUPABASE_ANON_KEY=${ANON_KEY}\nSUPABASE_SERVICE_ROLE_KEY=${SERVICE_KEY}`);
});
