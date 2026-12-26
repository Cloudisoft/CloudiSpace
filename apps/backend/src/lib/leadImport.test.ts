import { describe, expect, it } from 'vitest';
import { parseLeadCsv, phoneKey, readAmount } from './leadImport.js';

const read = (text: string) => parseLeadCsv(Buffer.from(text), { source: 'other', currency: 'USD' });

describe('parseLeadCsv', () => {
  it('reads an export with first and last names', () => {
    const { columns, rows } = read('\ufeffFirst Name,Last Name,Email,Phone Number,Company Name,Amount,Record ID\nPat,Doe,PAT@doe.com,+1 415 555 0100,Doe Inc,"$12,500.50",7\n,,,,,,\n,,a@b.co,,,,\n');
    expect(columns.at(-1)).toEqual({ header: 'Record ID', field: null });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ row: 2, values: { title: 'Doe Inc', contact_name: 'Pat Doe', email: 'pat@doe.com', value: 12500.5, currency: 'USD', source: 'other' } });
    expect(rows[1]).toMatchObject({ row: 4, values: { contact_name: 'a@b.co', value: null } });
  });
  it('reads Indian amounts and semicolons', () => {
    expect(read('Deal name;Contact;Phone;Value;Currency;Source\nShop;Ravi;9876543210;1,50,000;inr;Cold call').rows[0]!.values)
      .toMatchObject({ title: 'Shop', value: 150000, currency: 'INR', source: 'cold_call' });
  });
  it('says what is wrong with the file', () => {
    expect(() => read('Name,Company\nPat,Doe')).toThrow('No column with an email');
    expect(() => read('Email\n')).toThrow('no rows');
  });
});
it('reads amounts as they are written', () => {
  expect(['$12,500.50', '12.500,50 €', '1,50,000', '900', '7,5', '1.500', 'none'].map(readAmount)).toEqual([12500.5, 12500.5, 150000, 900, 7.5, 1500, null]);
});
it('phoneKey matches a number with and without its country code', () => {
  expect(phoneKey('+91 98765 43210')).toBe(phoneKey('098765-43210'));
  expect(phoneKey('123')).toBeNull();
});
