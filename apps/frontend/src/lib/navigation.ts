import {
  LayoutDashboard,
  Building2,
  Contact,
  FolderKanban,
  Handshake,
  ListTodo,
  Sparkles,
  UserRound,
  Wallet,
  Megaphone,
  Settings2,
  PhoneCall,
  Headphones,
  UserPlus,
  ListChecks,
  Tag,
  FileText,
  BarChart3,
  Bot,
  Mic,
  Phone,
  Route,
  ListOrdered,
  Users,
  MessageSquare,
  MailCheck,
  Settings,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  /** Shown to people with any one of these. The server decides on every
   * request; this only keeps the menu free of pages that would be empty. */
  permissions?: string[];
}
export interface NavGroup {
  label: string;
  items: NavItem[];
}

const scoped = (module: string) => [`${module}.view`, `${module}.view_team`, `${module}.view_all`];

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Business',
    items: [
      { id: 'dashboard', label: 'Command center', path: '/dashboard', icon: LayoutDashboard, permissions: [...scoped('crm'), ...scoped('projects'), 'tasks.view_team', 'tasks.view_all', 'finance.view', 'employees.view_team', 'employees.view_all'] },
      { id: 'crm', label: 'CRM', path: '/crm', icon: Handshake, permissions: scoped('crm') },
      { id: 'clients', label: 'Clients', path: '/clients', icon: Building2, permissions: [...scoped('crm'), 'finance.view'] },
      { id: 'projects', label: 'Projects', path: '/projects', icon: FolderKanban, permissions: scoped('projects') },
      { id: 'tasks', label: 'Tasks', path: '/tasks', icon: ListTodo, permissions: scoped('tasks') },
      { id: 'finance', label: 'Finance', path: '/finance', icon: Wallet, permissions: ['finance.view'] },
    ],
  },
  {
    label: 'People',
    items: [
      { id: 'my-hr', label: 'My HR', path: '/me', icon: UserRound },
      { id: 'people', label: 'HR', path: '/people', icon: Contact, permissions: ['employees.view_team', 'employees.view_all'] },
      { id: 'users', label: 'User accounts', path: '/users', icon: Users, permissions: ['users.manage'] },
    ],
  },
  {
    label: 'AI',
    items: [
      { id: 'cloudi', label: 'Cloudi', path: '/cloudi', icon: Sparkles, permissions: ['cloudi.use'] },
      { id: 'cloudispace', label: 'AI agents', path: '/cloudispace', icon: Bot, permissions: ['cloudi.use'] },
    ],
  },
  {
    label: 'AI dialer',
    items: [
      { id: 'dialer', label: 'Overview', path: '/dialer', icon: BarChart3, permissions: ['analytics.view'] },
      { id: 'campaigns', label: 'Campaigns', path: '/campaigns', icon: Megaphone, permissions: ['campaigns.view'] },
      { id: 'live-monitor', label: 'Live Monitor', path: '/live-monitor', icon: Headphones, permissions: ['live_monitor.view'] },
      { id: 'callbacks', label: 'Callbacks', path: '/callbacks', icon: PhoneCall, permissions: ['callbacks.manage'] },
      { id: 'leads', label: 'Contacts', path: '/leads', icon: UserPlus, permissions: ['leads.view'] },
      { id: 'lead-lists', label: 'Contact lists', path: '/lead-lists', icon: ListChecks, permissions: ['leads.view'] },
      { id: 'cdr', label: 'Call records', path: '/cdr', icon: FileText, permissions: ['cdr.view'] },
      { id: 'analytics', label: 'Analytics', path: '/analytics', icon: BarChart3, permissions: ['analytics.view'] },
      { id: 'ai-agents', label: 'Voice agents', path: '/ai-agents', icon: Bot, permissions: ['agents.manage'] },
      { id: 'voices', label: 'Voices', path: '/voices', icon: Mic, permissions: ['voices.manage'] },
      { id: 'dids', label: 'Phone numbers', path: '/dids', icon: Phone, permissions: ['numbers.manage'] },
      { id: 'inbound-routes', label: 'Inbound routes', path: '/inbound-routes', icon: Route, permissions: ['numbers.manage'] },
      { id: 'queues', label: 'Queues', path: '/queues', icon: ListOrdered, permissions: ['live_monitor.view'] },
      { id: 'dispositions', label: 'Dispositions', path: '/dispositions', icon: Tag, permissions: ['campaigns.view'] },
      { id: 'dialing-settings', label: 'Dialing settings', path: '/dialing-settings', icon: Settings2, permissions: ['calls.manage'] },
      { id: 'messaging', label: 'Messaging', path: '/messaging', icon: MessageSquare, permissions: ['messaging.manage'] },
      { id: 'apply-emails', label: 'Apply emails', path: '/apply-emails', icon: MailCheck, permissions: ['leads.view'] },
    ],
  },
  { label: '', items: [{ id: 'settings', label: 'Settings', path: '/settings', icon: Settings }] },
];

/** What the page at this address needs, if it needs anything. */
export const permissionsFor = (pathname: string): string[] | undefined => {
  // Sends people on to their own start page.
  if (pathname === '/dashboard') return undefined;
  // One's own record is linked to from elsewhere as /people/:id.
  if (pathname.startsWith('/people/')) return undefined;
  return NAV_GROUPS.flatMap((g) => g.items).find((i) => pathname === i.path || pathname.startsWith(`${i.path}/`))?.permissions;
};

/** Where someone starts: the command center, or the first page of their area. */
export const homeFor = (may: (permission: string) => boolean): string => NAV_GROUPS.flatMap((g) => g.items).find((i) => i.permissions?.some(may))?.path ?? '/me';
