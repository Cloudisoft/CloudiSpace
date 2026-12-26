import { parse } from 'csv-parse/sync';
import { LEAD_SOURCES } from '@cloudios/shared';
import { ValidationError } from './errors.js';

/** Column names of common CRM and contact exports, HubSpot's included. */
const NAMES: Record<string, string[]> = {
  first_name: ['first name', 'firstname', 'given name'],
  last_name: ['last name', 'lastname', 'surname', 'family name'],
  contact_name: ['contact name', 'contact', 'name', 'full name', 'associated contact', 'person'],
  title: ['title', 'deal name', 'lead', 'deal', 'opportunity', 'opportunity name', 'lead title'],
  company: ['company', 'company name', 'organization', 'organisation', 'account', 'account name', 'associated company'],
  email: ['email', 'email address', 'e mail', 'work email'],
  phone: ['phone', 'phone number', 'mobile', 'mobile phone number', 'mobile phone', 'telephone', 'contact number'],
  value: ['value', 'amount', 'deal value', 'deal amount', 'price', 'expected revenue'],
  currency: ['currency', 'deal currency'],
  source: ['source', 'lead source', 'original source'],
  service: ['service', 'product', 'interest'],
  expected_close_on: ['close date', 'expected close', 'expected close date', 'expected to close'],
  notes: ['notes', 'note', 'description', 'comments', 'message'],
};
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** $12,500.50, 1,50,000 and 12.500,50 all mean what they say: only one or two
 * digits after the last separator are cents. */
export function readAmount(text: string): number | null {
  const digits = text.replace(/[^\d.,-]/g, '');
  if (!/\d/.test(digits)) return null;
  const cents = digits.match(/[.,](\d{1,2})$/)?.[1];
  const whole = (cents ? digits.slice(0, -cents.length - 1) : digits).replace(/[.,]/g, '');
  return Number(`${whole || '0'}.${cents ?? '0'}`);
}
export const MOST_ROWS = 5000;

export interface ParsedImport {
  columns: { header: string; field: string | null }[];
  /** Row number as a spreadsheet shows it. */
  rows: { row: number; values: Record<string, unknown> }[];
}

export function parseLeadCsv(file: Buffer, defaults: { source: string; currency: string }): ParsedImport {
  let table: string[][];
  try {
    // The separator is whichever the line of column names uses most.
    const first = file.toString('utf8', 0, 4000).split(/\r?\n/)[0]!;
    const delimiter = [',', ';', '\t'].reduce((best, c) => (first.split(c).length > first.split(best).length ? c : best));
    table = parse(file, { bom: true, delimiter, relax_column_count: true, trim: true });
  } catch {
    throw new ValidationError('This file could not be read. Save it as CSV and try again.');
  }
  const [header, ...body] = table;
  if (!header || body.length === 0) throw new ValidationError('The file has no rows. The first line has to hold the column names.');
  if (body.length > MOST_ROWS) throw new ValidationError(`Import at most ${MOST_ROWS} rows at a time.`);
  const used = new Set<string>();
  const columns = header.map((text) => {
    const field = Object.keys(NAMES).find((key) => NAMES[key]!.includes(plain(text)) && !used.has(key)) ?? null;
    if (field) used.add(field);
    return { header: text, field };
  });
  if (!used.has('email') && !used.has('phone')) throw new ValidationError('No column with an email address or a phone number was found. Name one "Email" or "Phone".');

  const rows = body.flatMap((cells, i) => {
    if (cells.every((c) => c === '')) return [];
    const get = (field: string) => cells[columns.findIndex((c) => c.field === field)] ?? '';
    const person = get('contact_name') || [get('first_name'), get('last_name')].filter(Boolean).join(' ') || get('company') || get('email') || get('phone');
    const source = plain(get('source')).replace(/ /g, '_');
    const date = get('expected_close_on').match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    return [{
      row: i + 2,
      values: {
        title: get('title') || get('company') || person, contact_name: person, company: get('company'), email: get('email').toLowerCase(), phone: get('phone'),
        value: readAmount(get('value')), currency: get('currency').toUpperCase() || defaults.currency,
        source: (LEAD_SOURCES as readonly string[]).includes(source) ? source : defaults.source,
        service: get('service'), expected_close_on: date ?? null, notes: get('notes'),
      },
    }];
  });
  return { columns, rows };
}
export const phoneKey = (phone: string | null | undefined): string | null => {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 7 ? digits.slice(-10) : null;
};
