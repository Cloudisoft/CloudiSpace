import type { Money } from '@cloudios/shared';

/** initial_payment_received -> Initial payment received */
export const words = (value: string): string => {
  const text = value.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const ROLES: Record<string, string> = { SUPER_ADMIN: 'Global admin', AGENT: 'Employee', HR: 'HR' };
/** What the built-in roles are for, for whoever hands them out. */
export const ROLE_NOTES: Record<string, string> = {
  SUPER_ADMIN: 'Everything, including salaries, giving access to clients and completing any task.',
  ADMIN: 'Everything except salaries, payroll, giving access to single clients and assigning tasks.',
  MANAGER: 'Own work and the work of their team. Assigns tasks and takes them back. No salaries or finance.',
  AGENT: 'Own work and own HR record only. Can hand over own tasks with a reason.',
  HR: 'Employees, documents, attendance and leave. Own tasks. No salaries, CRM, finance or marketing.',
  MARKETING: 'Campaigns, contact lists, messaging and their results, and own tasks. Nothing else.',
  VIEWER: 'Reads the dialer. No CRM, HR or finance.',
};
export const roleName = (name: string): string => ROLES[name] ?? (name === name.toUpperCase() ? words(name.toLowerCase()) : name);

export const amount = (value: number, currency: string): string => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: Number.isInteger(value) ? 0 : 2 }).format(value);
  } catch {
    return `${value} ${currency}`;
  }
};
/** One amount per currency; they are never added up. */
export const money = (value: Money | null | undefined): string => {
  const parts = Object.entries(value ?? {}).map(([currency, sum]) => amount(sum, currency));
  return parts.length ? parts.join(' + ') : '0';
};
export const usd = (value: number): string => `$${value.toFixed(value !== 0 && value < 1 ? 4 : 2)}`;

/** "2026-05-01" is a calendar day, not midnight in London. */
export const day = (value: string | null | undefined): string => {
  if (!value) return '';
  const date = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
export const dateTime = (value: string | null | undefined): string =>
  value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
export const monthName = (value: string): string => new Date(`${value.slice(0, 7)}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

/** A length of time in its largest unit: 5 minutes, 3 hours, 12 days. */
export const span = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return 'less than a minute';
  const [n, unit] = s < 3600 ? [Math.round(s / 60), 'minute'] : s < 172_800 ? [Math.round(s / 3600), 'hour'] : [Math.round(s / 86_400), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
};

export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (date = new Date()): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
/** Value of a datetime-local input for a stored timestamp. */
export const localInput = (value: string | null | undefined): string => {
  if (!value) return '';
  const date = new Date(value);
  return `${isoDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
export const isPast = (value: string | null | undefined): boolean => Boolean(value && value.slice(0, 10) < isoDay());
