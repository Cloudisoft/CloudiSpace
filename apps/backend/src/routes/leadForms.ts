import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { NotFoundError } from '../lib/errors.js';
import { ok } from '../lib/response.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { rows } from '../lib/userDb.js';
import { schemas } from '../schemas/business.js';

const keyOf = (req: FastifyRequest) => z.string().regex(/^[0-9a-f]{32}$/).safeParse((req.params as { key: string }).key).data;

/** The public side of a web form. It tells a visitor nothing about leads,
 * not even whether we already knew them. */
export async function leadFormRoutes(app: FastifyInstance): Promise<void> {
  const find = async (req: FastifyRequest) => {
    const key = keyOf(req);
    const form = key ? await rows<{ name: string; intro: string | null; thanks: string | null; organizations: { name: string } } | null>(
      getSupabaseAdmin().from('lead_forms').select('name, intro, thanks, organizations(name)').eq('public_key', key).eq('active', true).maybeSingle(),
    ) : null;
    if (!form) throw new NotFoundError('This form is closed.');
    return { key: key!, form };
  };
  app.get('/:key', async (req) => {
    const { form } = await find(req);
    return ok({ name: form.name, intro: form.intro, thanks: form.thanks, organization: form.organizations.name });
  });
  app.post('/:key', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { key } = await find(req);
    const { website, ...entry } = schemas.formEntry.parse(req.body);
    // A bot gets the same answer as everyone else.
    if (!website) await rows(getSupabaseAdmin().rpc('capture_lead', { form_key: key, entry }));
    return ok({ received: true });
  });
}
