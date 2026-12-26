import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeAny } from 'zod';
import { z } from 'zod';
import { paginationSchema, uuidSchema } from '../schemas/common.js';
import { NotFoundError } from './errors.js';
import { ok, paginationMeta } from './response.js';
import { dbError, userDb } from './userDb.js';
import { requireAnyPermission } from '../middleware/auth.js';

interface ResourceOptions {
  table: string;
  select?: string;
  /** Columns that may be used as ?column=value (comma for several values). */
  filters?: string[];
  search?: string[];
  order: { column: string; ascending?: boolean };
  /** Any one of these is needed; what each person sees is up to the
   * database policies. Empty: every signed-in member. */
  view: string[];
  create?: { schema: ZodTypeAny; permissions: string[] };
  update?: { schema: ZodTypeAny; permissions: string[] };
  remove?: { permissions: string[] };
}

export const idOf = (req: FastifyRequest): string => uuidSchema.parse((req.params as { id: string }).id);

/** Characters with a meaning in a PostgREST or() filter or a LIKE pattern. */
export const searchTerm = (text: string): string => text.replace(/[%_*,()"\\:]/g, ' ').trim().slice(0, 100);

/** List, read, create, change and delete for one business table, always as
 * the signed-in user (see lib/userDb.ts). */
export function resource(app: FastifyInstance, path: string, options: ResourceOptions): void {
  const select = options.select ?? '*';
  const listSchema = paginationSchema.extend({
    page_size: z.coerce.number().int().min(1).max(500).default(100),
    q: z.string().max(200).optional(),
  });

  app.get(path, { preHandler: requireAnyPermission(options.view) }, async (req) => {
    const raw = req.query as Record<string, string | undefined>;
    const { page, page_size, q } = listSchema.parse(raw);
    let query = userDb(req).from(options.table).select(select, { count: 'exact' });
    for (const column of options.filters ?? []) {
      const value = raw[column];
      if (typeof value !== 'string' || value === '') continue;
      query = value === 'null' ? query.is(column, null) : query.in(column, value.split(','));
    }
    const term = q ? searchTerm(q) : '';
    if (term && options.search) query = query.or(options.search.map((column) => `${column}.ilike.*${term}*`).join(','));
    const from = (page - 1) * page_size;
    const { data, error, count } = await query
      .order(options.order.column, { ascending: options.order.ascending ?? false, nullsFirst: false })
      .order('id')
      .range(from, from + page_size - 1);
    if (error) throw dbError(error);
    return ok(data, { pagination: paginationMeta(page, page_size, count ?? 0) });
  });

  app.get(`${path}/:id`, { preHandler: requireAnyPermission(options.view) }, async (req) => {
    const { data, error } = await userDb(req).from(options.table).select(select).eq('id', idOf(req)).maybeSingle();
    if (error) throw dbError(error);
    if (!data) throw new NotFoundError();
    return ok(data);
  });

  if (options.create) {
    const { schema, permissions } = options.create;
    app.post(path, { preHandler: requireAnyPermission(permissions) }, async (req, reply) => {
      const { data, error } = await userDb(req).from(options.table).insert(schema.parse(req.body)).select(select).single();
      if (error) throw dbError(error);
      return reply.status(201).send(ok(data));
    });
  }

  if (options.update) {
    const { schema, permissions } = options.update;
    app.patch(`${path}/:id`, { preHandler: requireAnyPermission(permissions) }, async (req) => {
      const { data, error } = await userDb(req).from(options.table).update(schema.parse(req.body)).eq('id', idOf(req)).select(select).maybeSingle();
      if (error) throw dbError(error);
      if (!data) throw new NotFoundError('This does not exist, or you are not allowed to change it.');
      return ok(data);
    });
  }

  if (options.remove) {
    app.delete(`${path}/:id`, { preHandler: requireAnyPermission(options.remove.permissions) }, async (req) => {
      const { data, error } = await userDb(req).from(options.table).delete().eq('id', idOf(req)).select('id').maybeSingle();
      if (error) throw dbError(error);
      if (!data) throw new NotFoundError('This does not exist, or you are not allowed to delete it.');
      return ok({ deleted: true });
    });
  }
}
