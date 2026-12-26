import type { FastifyInstance } from 'fastify';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { ok, paginationMeta } from '../lib/response.js';
import { listAuditLogsQuerySchema } from '../schemas/audit.js';

const AUDIT_MODULE_PERMISSION: Record<string, string> = {
  invoices: 'finance.view',
  payments: 'finance.view',
  expenses: 'finance.view',
  revenue_targets: 'finance.view',
  crm_leads: 'crm.view_all',
  clients: 'crm.view_all',
  projects: 'projects.view_all',
  project_members: 'projects.view_all',
  tasks: 'tasks.view_all',
  task_files: 'tasks.view_all',
  employees: 'employees.view_all',
  departments: 'employees.view_all',
  leave_requests: 'employees.view_all',
  attendance: 'employees.view_all',
  leave_allowances: 'employees.view_all',
  employee_compensation: 'compensation.view',
  payroll_runs: 'compensation.view',
  employee_documents: 'documents.view',
};

export async function auditLogRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/',
    { preHandler: [authenticate, requirePermission('audit.view')] },
    async (req) => {
      const query = listAuditLogsQuerySchema.parse(req.query);
      const supabase = getSupabaseAdmin();
      const orgId = req.user!.organizationId;

      let builder = supabase
        .from('audit_logs')
        .select('id, organization_id, user_id, action, entity_type, entity_id, old_value, new_value, ip_address, created_at', {
          count: 'exact',
        })
        .eq('organization_id', orgId);

      // Reading the log must not reveal records of modules the caller can't
      // see in full (same rule as the audit_logs_module database policy).
      const hidden = Object.entries(AUDIT_MODULE_PERMISSION)
        .filter(([, key]) => !req.user!.permissions.includes(key))
        .map(([entity]) => entity);
      if (hidden.length > 0) builder = builder.not('entity_type', 'in', `(${hidden.join(',')})`);

      if (query.user_id) builder = builder.eq('user_id', query.user_id);
      if (query.action) builder = builder.eq('action', query.action);
      if (query.from) builder = builder.gte('created_at', query.from);
      if (query.to) builder = builder.lte('created_at', query.to);

      const from = (query.page - 1) * query.page_size;
      const to = from + query.page_size - 1;
      builder = builder.order('created_at', { ascending: false }).range(from, to);

      const { data, error, count } = await builder;
      if (error) throw error;

      return ok(data ?? [], { pagination: paginationMeta(query.page, query.page_size, count ?? 0) });
    },
  );
}
