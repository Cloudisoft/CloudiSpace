/**
 * Full permission catalog from the master spec. Most modules referenced here
 * (campaigns, leads, live_monitor, voices, numbers, messaging, analytics...)
 * are NOT built in Phase 1 — the permission keys are seeded now so future
 * phases can attach real enforcement without another migration.
 */
export const PERMISSIONS = [
  { key: 'dashboard.view', category: 'dashboard', description: 'View the dashboard' },

  { key: 'campaigns.view', category: 'campaigns', description: 'View campaigns' },
  { key: 'campaigns.create', category: 'campaigns', description: 'Create campaigns' },
  { key: 'campaigns.edit', category: 'campaigns', description: 'Edit campaigns' },
  { key: 'campaigns.start', category: 'campaigns', description: 'Start campaigns' },
  { key: 'campaigns.pause', category: 'campaigns', description: 'Pause campaigns' },
  { key: 'campaigns.delete', category: 'campaigns', description: 'Delete campaigns' },

  { key: 'leads.view', category: 'leads', description: 'View leads' },
  { key: 'leads.create', category: 'leads', description: 'Create leads' },
  { key: 'leads.edit', category: 'leads', description: 'Edit leads' },
  { key: 'leads.delete', category: 'leads', description: 'Delete leads' },
  { key: 'leads.import', category: 'leads', description: 'Import leads' },

  { key: 'live_monitor.view', category: 'live_monitor', description: 'View live monitor' },
  { key: 'live_monitor.listen', category: 'live_monitor', description: 'Listen to live calls' },
  { key: 'live_monitor.barge', category: 'live_monitor', description: 'Barge into live calls' },
  { key: 'live_monitor.whisper', category: 'live_monitor', description: 'Whisper to agents on live calls' },

  { key: 'cdr.view', category: 'cdr', description: 'View call detail records' },
  { key: 'cdr.export', category: 'cdr', description: 'Export call detail records' },
  { key: 'cdr.delete', category: 'cdr', description: 'Delete call detail records' },

  { key: 'agents.manage', category: 'agents', description: 'Manage AI agents' },
  { key: 'voices.manage', category: 'voices', description: 'Manage voices' },
  { key: 'numbers.manage', category: 'numbers', description: 'Manage phone numbers (DIDs)' },

  { key: 'users.manage', category: 'users', description: 'Manage organization users' },
  { key: 'settings.manage', category: 'settings', description: 'Manage organization settings' },
  { key: 'messaging.manage', category: 'messaging', description: 'Manage messaging' },
  { key: 'analytics.view', category: 'analytics', description: 'View analytics' },
  { key: 'roles.manage', category: 'roles', description: 'Manage roles and permissions' },
  { key: 'audit.view', category: 'audit', description: 'View audit logs' },

  { key: 'employees.view_all', category: 'people', description: 'View every employee' },
  { key: 'employees.view_team', category: 'people', description: 'View employees they manage' },
  { key: 'employees.manage', category: 'people', description: 'Add and edit employees and departments' },
  { key: 'compensation.view', category: 'people', description: 'View salaries' },
  { key: 'compensation.manage', category: 'people', description: 'Edit salaries' },
  { key: 'documents.view', category: 'people', description: "View every employee's private documents" },
  { key: 'documents.manage', category: 'people', description: 'Add and delete employee documents' },
  { key: 'leave.approve', category: 'people', description: 'Approve leave of people they manage' },
  { key: 'crm.view', category: 'crm', description: 'View own leads' },
  { key: 'crm.view_team', category: 'crm', description: 'View leads of people they manage' },
  { key: 'crm.view_all', category: 'crm', description: 'View every lead and client' },
  { key: 'crm.create', category: 'crm', description: 'Create leads' },
  { key: 'crm.edit', category: 'crm', description: 'Edit leads they can see' },
  { key: 'crm.assign', category: 'crm', description: 'Assign leads to people' },
  { key: 'crm.share', category: 'crm', description: 'Give people access to single clients' },
  { key: 'crm.delete', category: 'crm', description: 'Delete leads' },
  { key: 'projects.view', category: 'projects', description: 'View projects they work on' },
  { key: 'projects.view_team', category: 'projects', description: 'View projects of people they manage' },
  { key: 'projects.view_all', category: 'projects', description: 'View every project' },
  { key: 'projects.manage', category: 'projects', description: 'Create and edit projects they can see' },
  { key: 'tasks.view', category: 'tasks', description: 'View own tasks' },
  { key: 'tasks.view_team', category: 'tasks', description: 'View tasks of people they manage' },
  { key: 'tasks.view_all', category: 'tasks', description: 'View every task' },
  { key: 'tasks.create', category: 'tasks', description: 'Create tasks' },
  { key: 'tasks.assign', category: 'tasks', description: 'Assign tasks to people and change what was agreed' },
  { key: 'tasks.transfer', category: 'tasks', description: 'Hand over own tasks to someone else, with a reason' },
  { key: 'tasks.override', category: 'tasks', description: 'Complete tasks that wait for another reviewer' },
  { key: 'finance.view', category: 'finance', description: 'View invoices, payments, expenses and targets' },
  { key: 'finance.manage', category: 'finance', description: 'Create invoices, payments, expenses and targets' },
  { key: 'cloudi.use', category: 'cloudi', description: 'Ask Cloudi' },
  { key: 'cloudi.manage', category: 'cloudi', description: 'Configure AI agents, models and budget' },
  { key: 'cloudi.approve', category: 'cloudi', description: "Decide on actions other people's agents prepared" },
  { key: 'cloudi.view_logs', category: 'cloudi', description: 'View every AI run and its cost' },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];

export interface Permission {
  id: string;
  key: string;
  description: string;
  category: string;
}
