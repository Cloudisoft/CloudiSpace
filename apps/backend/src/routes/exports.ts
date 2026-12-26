/**
 * Export job status/history/download (master spec sections 21/64/65).
 * File generation itself lives in services/cdrExport.ts and, as of
 * Phase 14, services/exportGenerators/*.ts - this module only ever
 * reads `exports` rows and serves the finished file, and is the single
 * source of truth behind the unified "Export History" view across every
 * export type (CDR, leads, SMS messages, email messages): it was never
 * CDR-specific to begin with (it queries `exports` scoped to
 * organization_id only), so Phase 14 only had to add the `type` filter
 * and generalize the filename/content-type-by-extension logic below.
 *
 * An export holds the data it was made from, so seeing and downloading it
 * takes the same permission as making one.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authenticate } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { ok, paginationMeta } from '../lib/response.js';
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../lib/errors.js';
import { uuidSchema } from '../schemas/common.js';
import { listExportsQuerySchema } from '../schemas/cdr.js';
import { getStorageAdapter, StorageObjectNotFoundError } from '../lib/storage/index.js';
import type { ExportType, ExportWithDownload } from '@cloudios/shared';

function withDownloadUrl(row: Record<string, any>): ExportWithDownload {
  return { ...row, download_url: row.status === 'ready' ? `/api/v1/exports/${row.id}/download` : null } as ExportWithDownload;
}

/** Every export type name ends in `_csv` or `_xlsx` - the file extension,
 * content type and download filename prefix all fall out of that
 * uniformly, so a new export type never needs a change here. */
function fileShapeFor(type: ExportType): { extension: 'csv' | 'xlsx'; contentType: string; namePrefix: string } {
  const isXlsx = type.endsWith('_xlsx');
  const namePrefix = type.replace(/_csv$|_xlsx$/, '').replace(/_/g, '-');
  return {
    extension: isXlsx ? 'xlsx' : 'csv',
    contentType: isXlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv',
    namePrefix,
  };
}

/** Same rule as export_permission() in the database. */
const permissionOf = (type: string): string => (type.startsWith('leads') ? 'leads.view' : /^(sms|email)/.test(type) ? 'messaging.manage' : 'cdr.export');
const EXPORT_TYPES: ExportType[] = ['cdr_csv', 'cdr_xlsx', 'leads_csv', 'leads_xlsx', 'sms_messages_csv', 'sms_messages_xlsx', 'email_messages_csv', 'email_messages_xlsx'];
const EXPORT_VIEW_PERMISSIONS = ['cdr.export', 'leads.view', 'messaging.manage'];
const maySee = (req: FastifyRequest, type: string): boolean => req.user!.permissions.includes(permissionOf(type));
function requireAnyExportPermission() {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!req.user) throw new UnauthorizedError();
    if (!EXPORT_VIEW_PERMISSIONS.some((p) => req.user!.permissions.includes(p))) {
      throw new ForbiddenError('You need one of the export permissions (leads, messaging or CDR) to do that.');
    }
  };
}

export async function exportRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireAnyExportPermission());

  // GET /api/v1/exports - unified export history across every export
  // type for this org (spec section 65), optionally filtered by `type`.
  app.get('/', async (req) => {
    const query = listExportsQuerySchema.parse(req.query);
    const supabase = getSupabaseAdmin();
    const orgId = req.user!.organizationId;

    const from = (query.page - 1) * query.page_size;
    const to = from + query.page_size - 1;
    let builder = supabase.from('exports').select('*', { count: 'exact' }).eq('organization_id', orgId).in('type', EXPORT_TYPES.filter((type) => maySee(req, type)));
    if (query.type) builder = builder.eq('type', query.type);
    builder = builder.order('created_at', { ascending: false }).range(from, to);

    const { data, error, count } = await builder;
    if (error) throw error;

    return ok((data ?? []).map(withDownloadUrl), { pagination: paginationMeta(query.page, query.page_size, count ?? 0) });
  });

  // GET /api/v1/exports/:id - poll status + a download link once ready.
  app.get('/:id', async (req) => {
    const { id } = req.params as { id: string };
    uuidSchema.parse(id);
    const supabase = getSupabaseAdmin();
    const orgId = req.user!.organizationId;

    const { data: exportRow, error } = await supabase.from('exports').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!exportRow || exportRow.organization_id !== orgId || !maySee(req, exportRow.type)) throw new NotFoundError('Export not found.');

    return ok(withDownloadUrl(exportRow));
  });

  // GET /api/v1/exports/:id/download - real file bytes.
  app.get('/:id/download', async (req, reply) => {
    const { id } = req.params as { id: string };
    uuidSchema.parse(id);
    const supabase = getSupabaseAdmin();
    const orgId = req.user!.organizationId;

    const { data: exportRow } = await supabase.from('exports').select('*').eq('id', id).maybeSingle();
    if (!exportRow || exportRow.organization_id !== orgId || !maySee(req, exportRow.type)) throw new NotFoundError('Export not found.');
    if (exportRow.status !== 'ready' || !exportRow.file_storage_path) {
      throw new ValidationError('This export is not ready yet.');
    }

    const adapter = getStorageAdapter();
    let buffer: Buffer;
    try {
      buffer = await adapter.getObject(exportRow.file_storage_path);
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) {
        throw new NotFoundError('This export is marked ready but its stored bytes could not be found.');
      }
      throw err;
    }
    const { extension, contentType, namePrefix } = fileShapeFor(exportRow.type as ExportType);
    reply.header('Content-Type', contentType);
    reply.header('Content-Disposition', `attachment; filename="${namePrefix}-export-${id}.${extension}"`);
    return reply.send(buffer);
  });
}
